import type { NoteColor, NoteRecord } from '../../shared/types';
import {
  PROJECT_FILTER_ALL,
  matchesProjectFilter,
  type ProjectFilterOption,
} from '../../shared/project-filter';
import { matchesQuery } from './format';

export type BoardView = 'wall' | 'kanban' | 'calendar';

export interface ViewFilterState {
  query: string;
  colors: NoteColor[];
  projectFilter: string;
}

export type ViewFilterMap = Record<BoardView, ViewFilterState>;

export function createEmptyViewFilter(): ViewFilterState {
  return {
    query: '',
    colors: [],
    projectFilter: PROJECT_FILTER_ALL,
  };
}

export function createInitialViewFilters(): ViewFilterMap {
  return {
    wall: createEmptyViewFilter(),
    kanban: createEmptyViewFilter(),
    calendar: createEmptyViewFilter(),
  };
}

export function patchViewFilter(
  map: ViewFilterMap,
  view: BoardView,
  patch: Partial<ViewFilterState>,
): ViewFilterMap {
  return {
    ...map,
    [view]: { ...map[view], ...patch },
  };
}

export function clearViewFilter(map: ViewFilterMap, view: BoardView): ViewFilterMap {
  return {
    ...map,
    [view]: createEmptyViewFilter(),
  };
}

export function toggleViewColor(
  map: ViewFilterMap,
  view: BoardView,
  color: NoteColor,
): ViewFilterMap {
  const prev = map[view].colors;
  const colors = prev.includes(color) ? prev.filter((c) => c !== color) : [...prev, color];
  return patchViewFilter(map, view, { colors });
}

export function isViewFiltered(filter: ViewFilterState): boolean {
  return filter.query.trim().length > 0 || filter.colors.length > 0 || Boolean(filter.projectFilter);
}

export function resolveLaunchTargetView(
  currentView: BoardView,
  args: { view?: BoardView; lane?: string },
): BoardView {
  if (args.view) return args.view;
  if (args.lane) return 'kanban';
  return currentView;
}

export function filterAndSortNotesForView(
  notes: readonly NoteRecord[],
  filter: ViewFilterState,
  projectOptions: readonly ProjectFilterOption[],
  scope?: (note: NoteRecord) => boolean,
): NoteRecord[] {
  const list = notes.filter((n) => {
    if (scope && !scope(n)) return false;
    if (filter.colors.length && !filter.colors.includes(n.color)) return false;
    if (!matchesProjectFilter(n, filter.projectFilter, projectOptions)) return false;
    return matchesQuery(n.title, n.text, filter.query);
  });
  return list.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}
