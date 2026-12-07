import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProjectFilterOptions, resolveDefaultTaskWorkspace } from '../src/shared/project-filter.ts';
import { resolveNoteCopyText } from '../src/ui/components/clipboard.ts';
import {
  formatSelectedModelParts,
  groupModelOptions,
  identifyModelBrand,
  parseModelVariant,
} from '../src/ui/components/model-groups.ts';
import {
  clearViewFilter,
  createInitialViewFilters,
  filterAndSortNotesForView,
  isViewFiltered,
  patchViewFilter,
  resolveLaunchTargetView,
  toggleViewColor,
} from '../src/ui/components/view-filters.ts';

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

test('resolveNoteCopyText: preserves raw Markdown body verbatim and falls back to trimmed title', () => {
  const promptBody = '请扮演资深架构师：\n- 先给结论\n- 再给权衡\n\n```ts\nconst x = 1;\n```';
  assert.equal(resolveNoteCopyText({ title: '代码评审提示词', text: promptBody }), promptBody);
  assert.equal(resolveNoteCopyText({ title: '  仅标题备忘  ', text: '   \n\t ' }), '仅标题备忘');
  assert.equal(resolveNoteCopyText({ title: '', text: '' }), '');
});

test('buildProjectFilterOptions: Paper Wall scope excludes Kanban tasks while keeping project counts accurate', () => {
  const projects = [
    { id: 'p-a', projectId: 'p-a', name: 'alpha', workspacePath: 'D:\\Projects\\alpha' },
    { id: 'p-b', projectId: 'p-b', name: 'beta', workspacePath: 'D:\\Projects\\beta' },
  ];
  const notes = [
    { id: 'n1', title: 'Prompt A', text: 'p', pinned: false, archived: false, color: 'yellow', origin: 'user', workspace: 'D:\\Projects\\alpha', createdAt: 1, updatedAt: 1 },
    { id: 'n2', title: 'Global Prompt', text: 'p', pinned: false, archived: false, color: 'blue', origin: 'user', createdAt: 2, updatedAt: 2 },
    { id: 't1', title: 'Task Alpha', text: 't', pinned: false, archived: false, color: 'green', origin: 'user', workspace: 'D:\\Projects\\alpha', lane: { status: 'todo' }, createdAt: 3, updatedAt: 3 },
    { id: 't2', title: 'Task Beta', text: 't', pinned: false, archived: false, color: 'pink', origin: 'user', workspace: 'D:\\Projects\\beta', lane: { status: 'done' }, createdAt: 4, updatedAt: 4 },
    { id: 'n3', title: 'Archived Prompt', text: 'p', pinned: false, archived: true, color: 'gray', origin: 'user', workspace: 'D:\\Projects\\beta', createdAt: 5, updatedAt: 5 },
  ];

  const wallScope = buildProjectFilterOptions(projects, notes, (n) => !n.archived && !n.lane);
  assert.equal(wallScope.totalCount, 2);
  assert.equal(wallScope.unboundCount, 1);
  assert.equal(wallScope.options.find((o) => o.projectId === 'p-a')?.count, 1);
  assert.equal(wallScope.options.find((o) => o.projectId === 'p-b')?.count, 0);

  const kanbanScope = buildProjectFilterOptions(projects, notes, (n) => !n.archived && Boolean(n.lane));
  assert.equal(kanbanScope.totalCount, 2);
  assert.equal(kanbanScope.unboundCount, 0);
  assert.equal(kanbanScope.options.find((o) => o.projectId === 'p-a')?.count, 1);
  assert.equal(kanbanScope.options.find((o) => o.projectId === 'p-b')?.count, 1);
});

test('view-filters: wall, kanban, and calendar keep independent project/query/color filters and isolated clear', () => {
  let filters = createInitialViewFilters();
  assert.equal(isViewFiltered(filters.wall), false);
  assert.equal(isViewFiltered(filters.kanban), false);
  assert.equal(isViewFiltered(filters.calendar), false);

  // Filter kanban to project A + search + color; wall and calendar stay untouched
  filters = patchViewFilter(filters, 'kanban', { projectFilter: 'd:/projects/alpha', query: 'task' });
  filters = toggleViewColor(filters, 'kanban', 'green');
  assert.equal(filters.kanban.projectFilter, 'd:/projects/alpha');
  assert.equal(filters.kanban.query, 'task');
  assert.deepEqual(filters.kanban.colors, ['green']);
  assert.equal(isViewFiltered(filters.kanban), true);
  assert.equal(isViewFiltered(filters.wall), false);
  assert.equal(isViewFiltered(filters.calendar), false);

  // Filter wall separately, then clear wall -> kanban filter must remain intact
  filters = patchViewFilter(filters, 'wall', { query: '提示词' });
  filters = toggleViewColor(filters, 'wall', 'blue');
  assert.equal(isViewFiltered(filters.wall), true);

  filters = clearViewFilter(filters, 'wall');
  assert.equal(isViewFiltered(filters.wall), false);
  assert.equal(filters.kanban.projectFilter, 'd:/projects/alpha');
  assert.equal(filters.kanban.query, 'task');
  assert.deepEqual(filters.kanban.colors, ['green']);

  // Toggle color off removes it only from that view
  filters = toggleViewColor(filters, 'kanban', 'green');
  assert.deepEqual(filters.kanban.colors, []);
});

test('view-filters: filterAndSortNotesForView isolates kanban project filter from wall prompts and calendar', () => {
  const projects = [
    { id: 'p-a', projectId: 'p-a', name: 'alpha', workspacePath: 'D:\\Projects\\alpha' },
    { id: 'p-b', projectId: 'p-b', name: 'beta', workspacePath: 'D:\\Projects\\beta' },
  ];
  const notes = [
    { id: 'w-unbound', title: '通用提示词', text: 'review prompt', pinned: true, archived: false, color: 'yellow', origin: 'user', createdAt: 1, updatedAt: 10 },
    { id: 'w-beta', title: 'Beta 提示词', text: 'beta prompt', pinned: false, archived: false, color: 'blue', origin: 'user', workspace: 'D:\\Projects\\beta', createdAt: 2, updatedAt: 20 },
    { id: 't-alpha', title: 'Alpha 任务', text: 'fix bug', pinned: false, archived: false, color: 'green', origin: 'user', workspace: 'D:\\Projects\\alpha', lane: { status: 'todo' }, createdAt: 3, updatedAt: 30 },
    { id: 't-beta', title: 'Beta 任务', text: 'ship feature', pinned: false, archived: false, color: 'pink', origin: 'user', workspace: 'D:\\Projects\\beta', lane: { status: 'todo' }, createdAt: 4, updatedAt: 40 },
  ];

  const options = buildProjectFilterOptions(projects, notes).options;
  const filters = patchViewFilter(createInitialViewFilters(), 'kanban', { projectFilter: 'd:/projects/alpha' });

  const kanbanResult = filterAndSortNotesForView(notes, filters.kanban, options, (n) => Boolean(n.lane));
  assert.deepEqual(
    kanbanResult.map((n) => n.id),
    ['t-alpha'],
  );

  // Paper Wall remains unfiltered: both unbound and other-project prompts are still visible, pinned first
  const wallResult = filterAndSortNotesForView(notes, filters.wall, options, (n) => !n.lane);
  assert.deepEqual(
    wallResult.map((n) => n.id),
    ['w-unbound', 'w-beta'],
  );

  // Calendar remains unfiltered: all items remain visible so due dates in other projects are not hidden
  const calResult = filterAndSortNotesForView(notes, filters.calendar, options);
  assert.deepEqual(
    calResult.map((n) => n.id),
    ['w-unbound', 't-beta', 't-alpha', 'w-beta'],
  );
});

test('view-filters: resolveLaunchTargetView routes launch filters to the target tab', () => {
  assert.equal(resolveLaunchTargetView('wall', { view: 'kanban' }), 'kanban');
  assert.equal(resolveLaunchTargetView('wall', { lane: 'todo' }), 'kanban');
  assert.equal(resolveLaunchTargetView('kanban', { view: 'calendar', lane: 'todo' }), 'calendar');
  assert.equal(resolveLaunchTargetView('kanban', {}), 'kanban');
});
