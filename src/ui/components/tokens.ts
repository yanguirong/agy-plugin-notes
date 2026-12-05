import {
  AGY_MODEL_TIERS,
  MODEL_FALLBACK_OPTIONS,
  NOTE_COLOR_PALETTE,
  TASK_LANES,
  type NoteColor,
  type TaskStatus,
} from '../../shared/constants';
import type { AgyModelOption } from '../../shared/types';

export interface ColorMeta {
  id: NoteColor;
  label: string;
  paper: string;
  ring: string;
}

export const COLOR_META: readonly ColorMeta[] = NOTE_COLOR_PALETTE;

export function colorMeta(color: string | undefined): ColorMeta {
  return COLOR_META.find((c) => c.id === color) ?? COLOR_META[0];
}

export interface LaneMeta {
  status: TaskStatus;
  label: string;
  dot: string;
}

const LANE_DOTS: Record<TaskStatus, string> = {
  backlog: 'var(--label-3)',
  todo: 'var(--label-2)',
  running: 'var(--business)',
  done: 'var(--success)',
  failed: 'var(--danger)',
};

export const LANES: readonly LaneMeta[] = TASK_LANES.map((l) => ({
  status: l.status,
  label: l.label,
  dot: LANE_DOTS[l.status],
}));

export const laneLabel = (s: TaskStatus | undefined) => LANES.find((l) => l.status === s)?.label ?? '';

const MODEL_LABELS: Record<string, string> = {
  flash_lite: 'Flash Lite',
  flash: 'Flash',
  pro: 'Pro',
};

export const MODEL_OPTIONS = [
  { value: '', label: '默认' },
  ...AGY_MODEL_TIERS.map((m) => ({ value: m, label: MODEL_LABELS[m] ?? m })),
];

export const MODEL_FALLBACK: AgyModelOption[] = MODEL_FALLBACK_OPTIONS.map((m) => ({
  id: m.id,
  label: m.label,
}));

const TAG_ZH: Record<string, string> = {
  new: '新',
  'leaving soon': '即将下线',
  recommended: '推荐',
};

export const HOST_DEFAULT_MODEL_LABEL = '跟随宿主默认';

export function formatModelLabel(m: AgyModelOption): string {
  if (!m.tagTitle) return m.label;
  const tag = TAG_ZH[m.tagTitle.trim().toLowerCase()] ?? m.tagTitle.trim();
  return tag ? `${m.label} [${tag}]` : m.label;
}

export function resolveModelDisplayName(
  modelId: string | undefined,
  models?: ReadonlyArray<AgyModelOption>,
): string {
  const id = (modelId || '').trim();
  if (!id) return '';
  const hit = models?.find((m) => m.id === id);
  if (hit) return hit.label;
  return MODEL_OPTIONS.find((m) => m.value === id)?.label ?? id;
}

export function formatDefaultModelOptionLabel(
  defaultModel: string | undefined,
  models?: ReadonlyArray<AgyModelOption>,
): string {
  const name = resolveModelDisplayName(defaultModel, models);
  return name ? `默认（${name}）` : '默认（跟随宿主）';
}
