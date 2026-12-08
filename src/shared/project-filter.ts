import { NO_WORKSPACE_VALUE, isNoWorkspace } from './constants';
import type { AgyProjectOption, NoteRecord } from './types';

export const PROJECT_FILTER_ALL = '';
export const PROJECT_FILTER_NONE = NO_WORKSPACE_VALUE;

export interface ProjectFilterOption {
  /** Stable normalized key (primary workspace path key). */
  value: string;
  /** Disambiguated display label. */
  label: string;
  /** Raw OS workspace path suitable for pre-filling new notes/tasks. */
  workspacePath: string;
  /** Known Antigravity project ID when backed by `AgyProjectOption`. */
  projectId?: string;
  /** Whether this workspace maps to a project currently registered in Antigravity. */
  registered: boolean;
  /** Normalized workspace keys (primary + any worktree environments). */
  matchKeys: string[];
  /** Number of notes in the active scope matching this project. */
  count: number;
}

export function normalizeWorkspacePathKey(raw: string | undefined | null): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let decoded = trimmed;
  if (/^file:\/\//iu.test(decoded)) {
    decoded = decoded.replace(/^file:\/\//iu, '');
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      decoded = decoded.replace(/%3A/giu, ':');
    }
    if (/^\/+[A-Za-z]:/u.test(decoded)) {
      decoded = decoded.replace(/^\/+(?=[A-Za-z]:)/u, '');
    }
  } else if (/%[0-9A-Fa-f]{2}/u.test(decoded)) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Keep literal path characters
    }
  }

  const slashNormalized = decoded.replace(/\\/gu, '/').replace(/\/+/gu, '/');
  const clean = slashNormalized === '/' ? '/' : slashNormalized.replace(/\/+$/u, '');
  return clean.toLowerCase();
}

function leafFolderName(rawPath: string): string {
  const parts = rawPath.replace(/[\\/]+$/u, '').split(/[\\/]/u).filter(Boolean);
  return parts[parts.length - 1] || rawPath;
}

function parentAndLeafLabel(rawPath: string): string {
  const parts = rawPath.replace(/[\\/]+$/u, '').split(/[\\/]/u).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  }
  return parts[parts.length - 1] || rawPath;
}

interface MutableProjectEntry {
  value: string;
  baseName: string;
  workspacePath: string;
  projectId?: string;
  registered: boolean;
  matchKeys: string[];
  count: number;
}

function findMatchingEntry(
  note: NoteRecord,
  entries: readonly MutableProjectEntry[],
): MutableProjectEntry | null {
  if (isNoWorkspace(note.workspace)) return null;
  const pid = note.projectId?.trim();
  if (pid) {
    const byId = entries.find((e) => e.projectId === pid);
    if (byId) return byId;
  }

  const noteKey = normalizeWorkspacePathKey(note.workspace);
  if (!noteKey) return null;

  for (const entry of entries) {
    if (entry.matchKeys.includes(noteKey)) return entry;
  }

  let bestAncestor: MutableProjectEntry | null = null;
  for (const entry of entries) {
    if (entry.value && entry.value !== '/' && noteKey.startsWith(`${entry.value}/`)) {
      if (!bestAncestor || entry.value.length > bestAncestor.value.length) {
        bestAncestor = entry;
      }
    }
  }
  return bestAncestor;
}

export function buildProjectFilterOptions(
  projects: readonly AgyProjectOption[],
  notes: readonly NoteRecord[],
  inScope: (note: NoteRecord) => boolean = (n) => !n.archived,
): {
  options: ProjectFilterOption[];
  totalCount: number;
  unboundCount: number;
} {
  const entries: MutableProjectEntry[] = [];
  const byValue = new Map<string, MutableProjectEntry>();

  for (const proj of projects) {
    const rawWs = (proj.workspacePath || '').trim();
    const key = normalizeWorkspacePathKey(rawWs);
    if (!key || byValue.has(key)) continue;

    const matchKeys = [key];
    for (const env of proj.environments ?? []) {
      const envKey = normalizeWorkspacePathKey(env.workspacePath);
      if (envKey && !matchKeys.includes(envKey)) matchKeys.push(envKey);
    }

    const entry: MutableProjectEntry = {
      value: key,
      baseName: leafFolderName(rawWs) || proj.name?.trim() || rawWs,
      workspacePath: rawWs,
      projectId: proj.projectId || proj.id || undefined,
      registered: true,
      matchKeys,
      count: 0,
    };
    entries.push(entry);
    byValue.set(key, entry);
  }

  let totalCount = 0;
  let unboundCount = 0;

  for (const note of notes) {
    const scoped = inScope(note);
    if (scoped) totalCount += 1;

    const matched = findMatchingEntry(note, entries);
    if (matched) {
      if (scoped) matched.count += 1;
      continue;
    }

    const rawWs = note.workspace?.trim() ?? '';
    const noteKey = isNoWorkspace(rawWs) ? '' : normalizeWorkspacePathKey(rawWs);
    if (noteKey) {
      let extra = byValue.get(noteKey);
      if (!extra) {
        extra = {
          value: noteKey,
          baseName: leafFolderName(rawWs),
          workspacePath: rawWs,
          projectId: note.projectId?.trim() || undefined,
          registered: false,
          matchKeys: [noteKey],
          count: 0,
        };
        entries.push(extra);
        byValue.set(noteKey, extra);
      }
      if (scoped) extra.count += 1;
    } else if (scoped) {
      unboundCount += 1;
    }
  }

  const baseCounts = new Map<string, number>();
  for (const e of entries) {
    const k = e.baseName.toLowerCase();
    baseCounts.set(k, (baseCounts.get(k) ?? 0) + 1);
  }

  const labelDrafts = entries.map((e) => ({
    entry: e,
    label:
      (baseCounts.get(e.baseName.toLowerCase()) ?? 0) > 1
        ? parentAndLeafLabel(e.workspacePath)
        : e.baseName,
  }));

  const draftCounts = new Map<string, number>();
  for (const d of labelDrafts) {
    const k = d.label.toLowerCase();
    draftCounts.set(k, (draftCounts.get(k) ?? 0) + 1);
  }

  const options: ProjectFilterOption[] = labelDrafts.map(({ entry, label }) => ({
    value: entry.value,
    label: (draftCounts.get(label.toLowerCase()) ?? 0) > 1 ? entry.workspacePath : label,
    workspacePath: entry.workspacePath,
    ...(entry.projectId ? { projectId: entry.projectId } : {}),
    registered: entry.registered,
    matchKeys: entry.matchKeys,
    count: entry.count,
  }));

  options.sort(
    (a, b) =>
      Number(b.count > 0) - Number(a.count > 0) || a.label.localeCompare(b.label, 'zh-CN'),
  );

  return { options, totalCount, unboundCount };
}

export function resolveNoteProjectKey(
  note: NoteRecord,
  options: readonly ProjectFilterOption[],
): string {
  const rawWs = note.workspace?.trim();
  if (isNoWorkspace(rawWs)) return PROJECT_FILTER_NONE;
  const pid = note.projectId?.trim();
  if (!pid && !rawWs) return PROJECT_FILTER_NONE;

  if (pid) {
    const byId = options.find((opt) => opt.projectId === pid);
    if (byId) return byId.value;
  }

  const noteKey = normalizeWorkspacePathKey(rawWs);
  if (!noteKey) return PROJECT_FILTER_NONE;

  for (const opt of options) {
    if (opt.matchKeys.includes(noteKey)) return opt.value;
  }

  let bestAncestor: ProjectFilterOption | null = null;
  for (const opt of options) {
    if (opt.value && opt.value !== '/' && noteKey.startsWith(`${opt.value}/`)) {
      if (!bestAncestor || opt.value.length > bestAncestor.value.length) {
        bestAncestor = opt;
      }
    }
  }
  if (bestAncestor) return bestAncestor.value;

  return noteKey;
}

export function matchesProjectFilter(
  note: NoteRecord,
  filterValue: string,
  options: readonly ProjectFilterOption[],
): boolean {
  if (!filterValue) return true;
  return resolveNoteProjectKey(note, options) === filterValue;
}

export function resolveWorkspaceFilterInput(
  rawInput: string | undefined | null,
  options: readonly ProjectFilterOption[],
): string {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) return PROJECT_FILTER_ALL;
  if (trimmed === PROJECT_FILTER_NONE) return PROJECT_FILTER_NONE;

  const exactId = options.find((opt) => opt.value === trimmed || opt.projectId === trimmed);
  if (exactId) return exactId.value;

  const inputKey = normalizeWorkspacePathKey(trimmed);
  for (const opt of options) {
    if (opt.matchKeys.includes(inputKey)) return opt.value;
  }

  let bestAncestor: ProjectFilterOption | null = null;
  for (const opt of options) {
    if (opt.value && opt.value !== '/' && inputKey.startsWith(`${opt.value}/`)) {
      if (!bestAncestor || opt.value.length > bestAncestor.value.length) {
        bestAncestor = opt;
      }
    }
  }
  if (bestAncestor) return bestAncestor.value;

  const lower = trimmed.toLowerCase();
  const byName = options.find(
    (opt) =>
      opt.label.toLowerCase() === lower ||
      leafFolderName(opt.workspacePath).toLowerCase() === lower,
  );
  if (byName) return byName.value;

  return inputKey;
}

export interface WorkspaceSelectOption {
  path: string;
  label: string;
  projectId?: string;
  /** True when the workspace is not matched to any registered Antigravity project. */
  unregistered?: boolean;
}

export interface WorkspaceSelectState {
  options: WorkspaceSelectOption[];
  selectedValue: string;
}

/**
 * Builds deduplicated workspace options for editor pickers and resolves the exact
 * `<option value>` string matching `currentWorkspace`.
 *
 * Invariant: whenever `currentWorkspace.trim()` is non-empty, `selectedValue` is
 * non-empty and exists verbatim as an `opt.path` in `options`, so `<select value={selectedValue}>`
 * can never fall back to the empty placeholder due to casing/slash/URI differences.
 */
export function resolveWorkspaceSelectState(
  projects: readonly AgyProjectOption[],
  currentWorkspace: string | undefined | null,
): WorkspaceSelectState {
  const items: Array<{
    path: string;
    name: string;
    projectName: string;
    projectId?: string;
  }> = [];
  const byKey = new Map<string, (typeof items)[number]>();

  for (const p of projects) {
    const wp = (p.workspacePath || '').trim();
    const key = normalizeWorkspacePathKey(wp);
    if (!wp || !key || byKey.has(key)) continue;
    const item = {
      path: wp,
      name: leafFolderName(wp) || p.name?.trim() || wp,
      projectName: p.name?.trim() || '',
      projectId: p.projectId || p.id || undefined,
    };
    byKey.set(key, item);
    items.push(item);
  }

  const cur = (currentWorkspace ?? '').trim();
  let selectedValue = '';

  if (isNoWorkspace(cur)) {
    selectedValue = NO_WORKSPACE_VALUE;
  } else if (cur) {
    const curKey = normalizeWorkspacePathKey(cur);
    let matched = byKey.get(curKey);
    if (!matched && !/[\\/:]/u.test(cur)) {
      const lower = cur.toLowerCase();
      const nameMatches = items.filter(
        (it) => it.name.toLowerCase() === lower || it.projectName.toLowerCase() === lower,
      );
      if (nameMatches.length === 1) {
        matched = nameMatches[0];
      }
    }

    if (matched) {
      selectedValue = matched.path;
    } else {
      const resolvedId = resolveProjectIdForWorkspace(projects, cur) ?? undefined;
      items.push({
        path: cur,
        name: leafFolderName(cur) || cur,
        projectName: '',
        ...(resolvedId ? { projectId: resolvedId } : {}),
      });
      selectedValue = cur;
    }
  }

  const counts = new Map<string, number>();
  for (const it of items) {
    const k = it.name.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }

  const options: WorkspaceSelectOption[] = items.map((it) => ({
    path: it.path,
    label: (counts.get(it.name.toLowerCase()) ?? 0) <= 1 ? it.name : parentAndLeafLabel(it.path),
    ...(it.projectId ? { projectId: it.projectId } : { unregistered: true }),
  }));

  return { options, selectedValue };
}

/**
 * Resolves the default workspace for a newly created task note.
 *
 * - If the user currently has a specific project filter active, pre-fill that workspace.
 * - Else if only one deduplicated project exists overall, pre-fill that unambiguous workspace.
 * - Otherwise leave empty (`''`) so multi-project users intentionally choose a workspace
 *   instead of silently defaulting to whichever project sorts first alphabetically.
 */
export function resolveDefaultTaskWorkspace(
  projects: readonly AgyProjectOption[],
  filteredWorkspace?: string | null,
): string {
  const filtered = (filteredWorkspace ?? '').trim();
  if (filtered) {
    return resolveWorkspaceSelectState(projects, filtered).selectedValue || filtered;
  }
  const { options } = resolveWorkspaceSelectState(projects, '');
  return options.length === 1 ? options[0].path : '';
}

export function resolveProjectIdForWorkspace(
  projects: readonly AgyProjectOption[],
  workspace: string | undefined | null,
): string | null {
  const cur = (workspace ?? '').trim();
  if (!cur || isNoWorkspace(cur)) return null;
  const curKey = normalizeWorkspacePathKey(cur);
  if (!curKey) return null;

  for (const p of projects) {
    const pKey = normalizeWorkspacePathKey(p.workspacePath);
    if (pKey && pKey === curKey) return p.projectId || p.id || null;
  }

  for (const p of projects) {
    for (const env of p.environments ?? []) {
      const envKey = normalizeWorkspacePathKey(env.workspacePath);
      if (envKey && envKey === curKey) return p.projectId || p.id || null;
    }
  }

  let bestAncestor: { id: string; len: number } | null = null;
  for (const p of projects) {
    const pKey = normalizeWorkspacePathKey(p.workspacePath);
    if (pKey && pKey !== '/' && curKey.startsWith(`${pKey}/`)) {
      const id = p.projectId || p.id;
      if (id && (!bestAncestor || pKey.length > bestAncestor.len)) {
        bestAncestor = { id, len: pKey.length };
      }
    }
  }
  if (bestAncestor) return bestAncestor.id;

  if (!/[\\/:]/u.test(cur)) {
    const lower = cur.toLowerCase();
    const matches = projects.filter(
      (p) =>
        (p.name?.trim().toLowerCase() ?? '') === lower ||
        leafFolderName(p.workspacePath || '').toLowerCase() === lower,
    );
    if (matches.length === 1) return matches[0].projectId || matches[0].id || null;
  }

  return null;
}

export function isWorkspaceRegistered(
  projects: readonly AgyProjectOption[],
  workspace: string | undefined | null,
  explicitProjectId?: string | null,
): boolean {
  if (isNoWorkspace(workspace)) return false;
  const pid = explicitProjectId?.trim();
  if (pid && projects.some((p) => (p.projectId || p.id) === pid)) {
    return true;
  }
  return resolveProjectIdForWorkspace(projects, workspace) !== null;
}
