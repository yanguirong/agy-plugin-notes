import type { AgyModelOption } from '../../shared/types';

export type ModelBrand = 'gemini' | 'claude' | 'openai' | 'orchestrator' | 'generic';

export type ModelVariantKind = 'effort' | 'variant';

export interface ModelVariantItem {
  option: AgyModelOption;
  /** Cleaned display label inside submenu (e.g. `Low`, `Medium`, `High`, `Extra High`, `Neon`). */
  variantLabel: string;
  /** Raw suffix extracted from `(…)`, empty for standalone models. */
  rawVariant: string;
  isEffort: boolean;
  effortRank: number;
  originalIndex: number;
}

export interface ModelGroup {
  key: string;
  family: string;
  brand: ModelBrand;
  variantKind: ModelVariantKind;
  options: ModelVariantItem[];
  /** Preferred preview option when none in this group is currently selected. */
  defaultOption: ModelVariantItem;
  hasSubmenu: boolean;
}

const EFFORT_META: ReadonlyArray<{
  match: RegExp;
  label: string;
  rank: number;
}> = [
  { match: /^(?:none|off)$/iu, label: 'Off', rank: 5 },
  { match: /^(?:minimal|min)$/iu, label: 'Minimal', rank: 10 },
  { match: /^low$/iu, label: 'Low', rank: 20 },
  { match: /^(?:medium|med)$/iu, label: 'Medium', rank: 30 },
  { match: /^high$/iu, label: 'High', rank: 40 },
  { match: /^thinking$/iu, label: 'Thinking', rank: 45 },
  { match: /^(?:xhigh|extra[\s-]?high)$/iu, label: 'Extra High', rank: 50 },
  { match: /^max$/iu, label: 'Max', rank: 60 },
];

export function identifyModelBrand(id: string, label: string): ModelBrand {
  const text = `${label} ${id}`.toLowerCase();
  if (/\borchestrator\b/u.test(text)) return 'orchestrator';
  if (/\bclaude\b|\bopus\b|\bsonnet\b|\bhaiku\b|\banthropic\b/u.test(text)) return 'claude';
  if (/\bgemini\b|\bimagen\b|\bveo\b/u.test(text)) return 'gemini';
  if (/^(?:flash_lite|flash|pro)$/u.test(id.trim().toLowerCase())) return 'gemini';
  if (/\bgpt\b|\bchatgpt\b|\bcodex\b|\bopenai\b|\bo[134](?:[\s-]|$)/u.test(text)) return 'openai';
  return 'generic';
}

export function parseModelVariant(
  option: AgyModelOption,
  originalIndex = 0,
): { family: string; item: ModelVariantItem } {
  const label = (option.label || option.id).trim();
  const m = /^(.+?)\s*\(([^()]+)\)\s*$/u.exec(label);
  const family = m ? m[1].trim() : label;
  const rawVariant = m ? m[2].trim() : '';

  let variantLabel = rawVariant;
  let isEffort = false;
  let effortRank = 100 + originalIndex;

  if (rawVariant) {
    const hit = EFFORT_META.find((e) => e.match.test(rawVariant));
    if (hit) {
      variantLabel = hit.label;
      isEffort = true;
      effortRank = hit.rank;
    }
  }

  return {
    family,
    item: {
      option,
      variantLabel,
      rawVariant,
      isEffort,
      effortRank,
      originalIndex,
    },
  };
}

/**
 * Groups flat `AgyModelOption[]` entries into two-level model families
 * (e.g. `Gemini 4 Neon (Low/Medium/High/XHigh)` -> `Gemini 4 Neon` with effort submenu).
 *
 * - Families with >= 2 variants expose a submenu; effort variants are ordered Low -> Extra High.
 * - Families with non-effort variants (e.g. `Orchestrator (Neon/Carbon/Argon)`) keep API order.
 * - Single-option models stay directly clickable at top level (no redundant 1-item submenu).
 */
export function groupModelOptions(models: readonly AgyModelOption[]): ModelGroup[] {
  const buckets = new Map<
    string,
    {
      family: string;
      brand: ModelBrand;
      items: ModelVariantItem[];
    }
  >();

  models.forEach((option, index) => {
    const brand = identifyModelBrand(option.id, option.label);
    // Hide single-ID Orchestrator presets: ConversationService/CreateConversation
    // only accepts a single model string and does not apply App dual-model Orchestrator Settings.
    if (brand === 'orchestrator') return;
    const { family, item } = parseModelVariant(option, index);
    const key = family.toLowerCase();
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      buckets.set(key, { family, brand, items: [item] });
    }
  });

  const groups: ModelGroup[] = [];
  for (const [key, bucket] of buckets.entries()) {
    const rawItems = bucket.items;
    const effortCount = rawItems.filter((it) => it.isEffort).length;
    const variantKind: ModelVariantKind =
      rawItems.length > 1 && effortCount > 0 && effortCount >= Math.ceil(rawItems.length / 2)
        ? 'effort'
        : 'variant';

    const sortedItems =
      variantKind === 'effort'
        ? [...rawItems].sort((a, b) => a.effortRank - b.effortRank || a.originalIndex - b.originalIndex)
        : rawItems;

    const defaultOption =
      rawItems.find((it) => it.option.isRecommended) ??
      (variantKind === 'effort'
        ? sortedItems.find((it) => it.effortRank === 30) ?? rawItems[0]
        : rawItems[0]);

    groups.push({
      key,
      family: bucket.family,
      brand: bucket.brand,
      variantKind,
      options: sortedItems,
      defaultOption,
      hasSubmenu: sortedItems.length > 1,
    });
  }

  return groups;
}

/**
 * Formats a concise, structured display tuple for trigger buttons.
 */
export function formatSelectedModelParts(
  modelId: string | undefined,
  models?: readonly AgyModelOption[],
): { brand: ModelBrand; family: string; variant: string } | null {
  const id = (modelId ?? '').trim();
  if (!id) return null;
  const hit = models?.find((m) => m.id === id);
  if (!hit) {
    return { brand: identifyModelBrand(id, id), family: id, variant: '' };
  }
  const { family, item } = parseModelVariant(hit, 0);
  return {
    brand: identifyModelBrand(hit.id, hit.label),
    family,
    variant: item.variantLabel,
  };
}
