import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDefaultTaskWorkspace } from '../src/shared/project-filter.ts';
import {
  formatSelectedModelParts,
  groupModelOptions,
  identifyModelBrand,
  parseModelVariant,
} from '../src/ui/components/model-groups.ts';

test('resolveDefaultTaskWorkspace: never silently picks first project when multiple projects exist', () => {
  const projects = [
    { id: 'p-agent', projectId: 'p-agent', name: 'agent', workspacePath: 'D:\\Projects\\agent' },
    { id: 'p-notes', projectId: 'p-notes', name: 'agy-plugin-notes', workspacePath: 'D:\\Projects\\agy-plugin-notes' },
    { id: 'p-js', projectId: 'p-js', name: 'JS', workspacePath: 'D:\\Projects\\JS' },
  ];

  // No project filter -> empty string (user chooses intentionally instead of getting `agent`)
  assert.equal(resolveDefaultTaskWorkspace(projects, ''), '');
  assert.equal(resolveDefaultTaskWorkspace(projects, null), '');
  assert.equal(resolveDefaultTaskWorkspace(projects, undefined), '');

  // Active project filter -> pre-fills canonical project workspacePath
  assert.equal(
    resolveDefaultTaskWorkspace(projects, 'd:/Projects/agy-plugin-notes/'),
    'D:\\Projects\\agy-plugin-notes',
  );
  assert.equal(
    resolveDefaultTaskWorkspace(projects, 'D:\\Projects\\JS'),
    'D:\\Projects\\JS',
  );
});

test('resolveDefaultTaskWorkspace: auto-fills only when exactly one unique project exists', () => {
  assert.equal(resolveDefaultTaskWorkspace([], ''), '');

  const single = [
    { id: 'p-only', projectId: 'p-only', name: 'solo', workspacePath: 'D:\\Projects\\solo' },
  ];
  assert.equal(resolveDefaultTaskWorkspace(single, ''), 'D:\\Projects\\solo');

  // Duplicate entries resolving to the same normalized path still count as 1 unique project
  const dupSingle = [
    { id: 'p-1', projectId: 'p-1', name: 'solo', workspacePath: 'D:\\Projects\\solo' },
    { id: 'p-2', projectId: 'p-2', name: 'solo', workspacePath: 'd:/Projects/solo/' },
  ];
  assert.equal(resolveDefaultTaskWorkspace(dupSingle, ''), 'D:\\Projects\\solo');
});

test('model-groups: groups realistic AGY catalog into families with sorted effort submenus', () => {
  const models = [
    { id: 'g4-neon-high', label: 'Gemini 4 Neon (High)', tagTitle: 'New', isRecommended: true },
    { id: 'g4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)', tagTitle: 'New' },
    { id: 'g4-neon-med', label: 'Gemini 4 Neon (Medium)', tagTitle: 'New' },
    { id: 'g4-neon-low', label: 'Gemini 4 Neon (Low)', tagTitle: 'New' },
    { id: 'orch-neon', label: 'Orchestrator (Neon)', tagTitle: 'New' },
    { id: 'orch-carbon', label: 'Orchestrator (Carbon)', tagTitle: 'New' },
    { id: 'orch-argon', label: 'Orchestrator (Argon)', tagTitle: 'New' },
    { id: 'claude-opus-low', label: 'Claude Opus 5.5 (Low)', tagTitle: 'New' },
    { id: 'claude-opus-med', label: 'Claude Opus 5.5 (Medium)', tagTitle: 'New' },
    { id: 'claude-opus-high', label: 'Claude Opus 5.5 (High)', tagTitle: 'New' },
  ];

  const groups = groupModelOptions(models);
  // Single-ID Orchestrator presets are intentionally hidden from the picker
  assert.deepEqual(
    groups.map((g) => g.family),
    ['Gemini 4 Neon', 'Claude Opus 5.5'],
  );

  // Gemini 4 Neon: effort submenu sorted Low -> Medium -> High -> Extra High
  const neon = groups[0];
  assert.equal(neon.brand, 'gemini');
  assert.equal(neon.variantKind, 'effort');
  assert.equal(neon.hasSubmenu, true);
  assert.deepEqual(
    neon.options.map((o) => o.variantLabel),
    ['Low', 'Medium', 'High', 'Extra High'],
  );
  // Preferred preview follows isRecommended (High)
  assert.equal(neon.defaultOption.option.id, 'g4-neon-high');

  // Claude Opus 5.5: defaults preview to Medium when no isRecommended flag
  const opus = groups[1];
  assert.equal(opus.brand, 'claude');
  assert.equal(opus.variantKind, 'effort');
  assert.deepEqual(
    opus.options.map((o) => o.variantLabel),
    ['Low', 'Medium', 'High'],
  );
  assert.equal(opus.defaultOption.option.id, 'claude-opus-med');
});

test('model-groups: single-option models and fallback tiers stay single-level without empty submenus', () => {
  const models = [
    { id: 'flash_lite', label: 'Flash Lite' },
    { id: 'flash', label: 'Flash' },
    { id: 'pro', label: 'Pro' },
    { id: 'claude-46', label: 'Claude Sonnet 4.6 (Thinking)' },
    { id: 'gpt-5', label: 'GPT-5 (High)' },
  ];

  const groups = groupModelOptions(models);
  assert.equal(groups.length, 5);
  for (const g of groups) {
    assert.equal(g.hasSubmenu, false, `${g.family} should not open a 1-item submenu`);
  }
  assert.equal(groups[0].brand, 'gemini');
  assert.equal(groups[1].brand, 'gemini');
  assert.equal(groups[2].brand, 'gemini');
  assert.equal(groups[3].brand, 'claude');
  assert.equal(groups[4].brand, 'openai');
});

test('model-groups: identifyModelBrand, parseModelVariant, and formatSelectedModelParts', () => {
  assert.equal(identifyModelBrand('custom-model', 'My Custom LLM'), 'generic');
  assert.equal(identifyModelBrand('o3-mini', 'o3 (High)'), 'openai');
  assert.equal(identifyModelBrand('orch-neon', 'Orchestrator (Neon)'), 'orchestrator');

  const parsed = parseModelVariant({ id: 'g4-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' });
  assert.equal(parsed.family, 'Gemini 4 Hydrogen');
  assert.equal(parsed.item.variantLabel, 'Extra High');
  assert.equal(parsed.item.isEffort, true);

  const catalog = [{ id: 'g4-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' }];
  assert.deepEqual(formatSelectedModelParts('g4-xhigh', catalog), {
    brand: 'gemini',
    family: 'Gemini 4 Hydrogen',
    variant: 'Extra High',
  });
  assert.deepEqual(formatSelectedModelParts('legacy-unknown-id', catalog), {
    brand: 'generic',
    family: 'legacy-unknown-id',
    variant: '',
  });
  assert.equal(formatSelectedModelParts('', catalog), null);
});
