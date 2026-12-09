import type { NoteColor, NoteRecord, TaskStatus } from '../shared/types';
import { NO_WORKSPACE_VALUE, PLUGIN_DISPLAY_NAME } from '../shared/constants';
import {
  collectDueReminderItems,
  computeNextDueReminderWakeup,
  isReminderStateValidForNote,
} from '../shared/due-reminder';
import {
  PROJECT_FILTER_ALL,
  PROJECT_FILTER_NONE,
  buildProjectFilterOptions,
  resolveDefaultTaskWorkspace,
  resolveWorkspaceFilterInput,
} from '../shared/project-filter';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Columns3,
  Folder,
  FolderX,
  HelpCircle,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import logoUrl from '../../assets/logo.svg';
import { copyTextToClipboard, resolveNoteCopyText } from './components/clipboard';
import { DueReminderBanner } from './components/DueReminderBanner';
import { fmtSnoozeTime, folderNameOf } from './components/format';
import { prefersReducedMotion, useCountBump, useDialogFocus, useDismiss, useNow, usePresence } from './components/motion';
import { COLOR_META } from './components/tokens';
import { UpdateBanner } from './components/UpdateBanner';
import { hasPendingUpdateNotice } from './components/updateFormat';
import { errorText, useBoard } from './components/useBoard';
import {
  clearViewFilter,
  createInitialViewFilters,
  filterAndSortNotesForView,
  isViewFiltered,
  patchViewFilter,
  resolveLaunchTargetView,
  toggleViewColor,
  type BoardView,
  type ViewFilterMap,
} from './components/view-filters';
import { EditorPageDialog, type NotesEditorBridge } from './editor/EditorPageDialog';
import { bridge } from './mcp-bridge';
import { CalendarView } from './views/CalendarView';
import { KanbanView, type KanbanHandlers } from './views/KanbanView';
import { PaperWallView } from './views/PaperWallView';
import { SettingsDialog } from './views/SettingsDialog';

type View = BoardView;

interface EditorState {
  open: boolean;
  mode: 'create' | 'edit';
  note: NoteRecord | null;
  draft?: {
    title?: string;
    text?: string;
    color?: NoteColor;
    taskOn?: boolean;
    taskStatus?: TaskStatus;
    taskSheetOpen?: boolean;
    workspace?: string;
  };
}

const VIEW_TABS: ReadonlyArray<{ id: View; label: string; Icon: typeof LayoutGrid }> = [
  { id: 'wall', label: '纸卡墙', Icon: LayoutGrid },
  { id: 'kanban', label: '看板', Icon: Columns3 },
  { id: 'calendar', label: '日历', Icon: Calendar },
];

const SHORTCUTS: ReadonlyArray<[string, ReadonlyArray<string>]> = [
  ['全局搜索（便签板）', ['Ctrl+K', '/']],
  ['保存（不关闭）', ['Ctrl+S']],
  ['保存并关闭', ['Ctrl+Enter']],
  ['编辑停顿 ~1 秒', ['自动保存']],
  ['插入/编辑链接（编辑）', ['Ctrl+K']],
  ['打开链接（编辑）', ['Ctrl+左键']],
  ['关闭浮层', ['Esc']],
];

function DeleteConfirm({ note, onCancel, onConfirm }: { note: NoteRecord | null; onCancel(): void; onConfirm(): void }) {
  const { mounted, state } = usePresence(Boolean(note), 180);
  const lastNoteRef = useRef<NoteRecord | null>(null);
  if (note) lastNoteRef.current = note;
  const displayNote = note ?? lastNoteRef.current;

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, Boolean(note));

  const downOnBackdrop = useRef(false);
  useEffect(() => {
    if (!note) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [note, onCancel]);

  if (!mounted || !displayNote) return null;
  return (
    <div
      className="overlay"
      style={{ zIndex: 350 }}
      data-state={state}
      role="alertdialog"
      aria-modal="true"
      aria-label="确认删除便签"
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onCancel();
        downOnBackdrop.current = false;
      }}
    >
      <div ref={dialogRef} className="dialog" style={{ width: 'min(380px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <header className="dialogHead">
          <h2>删除便签</h2>
          <div className="spacer" />
          <button type="button" className="iconBtn" aria-label="取消" onClick={onCancel}>
            <X size={16} />
          </button>
        </header>
        <div className="dialogBody" style={{ paddingTop: 12 }}>
          <div className="dangerNote">
            <AlertTriangle size={15} style={{ flex: 'none', marginTop: 1 }} />
            <span>删除后无法恢复，确定永久删除「{displayNote.title || '无标题'}」？</span>
          </div>
        </div>
        <footer className="dialogFoot">
          <div className="spacer" />
          <button type="button" className="btn" autoFocus onClick={onCancel}>
            取消
          </button>
          <button type="button" className="btn dangerSolid" onClick={onConfirm}>
            确认删除
          </button>
        </footer>
      </div>
    </div>
  );
}

export default function App() {
  const { state, api } = useBoard();
  const [view, setView] = useState<View>('wall');
  const [visited, setVisited] = useState<Record<View, boolean>>({ wall: true, kanban: false, calendar: false });
  const [viewDir, setViewDir] = useState<'forward' | 'backward' | 'none'>('none');
  const wallLayerRef = useRef<HTMLDivElement | null>(null);
  const kanbanLayerRef = useRef<HTMLDivElement | null>(null);
  const calLayerRef = useRef<HTMLDivElement | null>(null);
  const viewAnimRef = useRef<Animation | null>(null);
  const [viewFilters, setViewFilters] = useState<ViewFilterMap>(() => createInitialViewFilters());
  const currentFilter = viewFilters[view];
  const { query, colors, projectFilter } = currentFilter;
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  const [projectOpen, setProjectOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'webdav' | 'about'>('general');
  const [settingsExpandNotes, setSettingsExpandNotes] = useState(false);
  const [ackedUpdateVersion, setAckedUpdateVersion] = useState('');
  const [importing, setImporting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NoteRecord | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err'; key: number } | null>(null);
  const [pendingNoteId, setPendingNoteId] = useState<string | null>(null);
  const [pendingWorkspace, setPendingWorkspace] = useState<{ view: View; workspace: string } | null>(null);
  const [editor, setEditor] = useState<EditorState>({ open: false, mode: 'create', note: null });

  const searchRef = useRef<HTMLInputElement | null>(null);
  const projectFilterRef = useDismiss<HTMLDivElement>(projectOpen, () => setProjectOpen(false));
  const helpRef = useDismiss<HTMLDivElement>(helpOpen, () => setHelpOpen(false));
  const toastTimer = useRef(0);
  const toastSeq = useRef(0);
  const lastToastRef = useRef<{ text: string; tone: 'ok' | 'err'; key: number } | null>(null);
  const lastErrorRef = useRef<string | null>(null);

  if (toast) lastToastRef.current = toast;
  if (state.error) lastErrorRef.current = state.error;

  const projectPresence = usePresence(projectOpen, 160);
  const helpPresence = usePresence(helpOpen, 160);
  const toastPresence = usePresence(Boolean(toast), 180);
  const bannerPresence = usePresence(Boolean(state.error), 200);

  const switchView = useCallback(
    (next: View) => {
      if (next === viewRef.current) return;
      const curIdx = VIEW_TABS.findIndex((t) => t.id === viewRef.current);
      const nextIdx = VIEW_TABS.findIndex((t) => t.id === next);
      setProjectOpen(false);
      setViewDir(nextIdx > curIdx ? 'forward' : 'backward');
      setVisited((v) => (v[next] ? v : { ...v, [next]: true }));
      setView(next);
    },
    [],
  );

  const setQuery = useCallback(
    (next: string) => setViewFilters((prev) => patchViewFilter(prev, viewRef.current, { query: next })),
    [],
  );
  const setColors = useCallback(
    (next: NoteColor[]) => setViewFilters((prev) => patchViewFilter(prev, viewRef.current, { colors: next })),
    [],
  );
  const setProjectFilter = useCallback(
    (next: string) => setViewFilters((prev) => patchViewFilter(prev, viewRef.current, { projectFilter: next })),
    [],
  );

  useLayoutEffect(() => {
    viewAnimRef.current?.cancel();
    viewAnimRef.current = null;
    if (viewDir === 'none' || prefersReducedMotion()) return;
    const el = view === 'wall' ? wallLayerRef.current : view === 'kanban' ? kanbanLayerRef.current : calLayerRef.current;
    if (!el) return;
    const dx = viewDir === 'forward' ? 12 : -12;
    el.style.willChange = 'transform, opacity';
    const anim = el.animate(
      [
        { opacity: 0, transform: `translate3d(${dx}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    const clear = () => {
      el.style.willChange = '';
    };
    anim.onfinish = clear;
    anim.oncancel = clear;
    viewAnimRef.current = anim;
    return () => {
      anim.cancel();
      clear();
      viewAnimRef.current = null;
    };
  }, [view, viewDir]);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    window.clearTimeout(toastTimer.current);
    toastSeq.current += 1;
    setToast({ text, tone, key: toastSeq.current });
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const hasPendingUpdate = useMemo(() => hasPendingUpdateNotice(state.updateNotice), [state.updateNotice]);
  const prevInstallStatusRef = useRef(state.updateInstall.status);
  useEffect(() => {
    const prev = prevInstallStatusRef.current;
    const cur = state.updateInstall.status;
    prevInstallStatusRef.current = cur;
    if (
      prev !== 'completed' &&
      cur === 'completed' &&
      state.settings.autoInstallUpdates &&
      state.updateInstall.version &&
      settingsOpen
    ) {
      showToast(`已自动更新至 v${state.updateInstall.version}，可在「关于」页立即重载服务`);
    }
  }, [state.updateInstall.status, state.updateInstall.version, state.settings.autoInstallUpdates, settingsOpen, showToast]);

  // Tick every 1s only while a task is actively running; pass 60s-quantized minuteNow to static views.
  const hasRunning = useMemo(() => state.notes.some((n) => !n.archived && n.lane?.status === 'running'), [state.notes]);
  const now = useNow(hasRunning ? 1000 : 60_000);
  const minuteNow = Math.floor(now / 60_000) * 60_000;

  // Event-driven clock for due reminders: wakes up at the exact millisecond of the next due trigger
  // instead of waiting for the 60s quantized `minuteNow` interval.
  const [reminderNow, setReminderNow] = useState(() => Date.now());
  useEffect(() => {
    const syncNow = () => setReminderNow(Date.now());
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', syncNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', syncNow);
    };
  }, []);

  useEffect(() => {
    setReminderNow(Date.now());
  }, [state.notes, state.dueReminders, state.settings.dueReminder]);

  useEffect(() => {
    const cur = Date.now();
    const nextAt = computeNextDueReminderWakeup(
      state.notes,
      state.dueReminders,
      state.settings.dueReminder,
      cur,
      'inApp',
    );
    if (nextAt === null) return;
    // Cap timer at 1h so system sleep/DST transitions re-sync cleanly; +20ms guards early firing.
    const delay = Math.min(Math.max(0, nextAt - cur) + 20, 3_600_000);
    const t = window.setTimeout(() => setReminderNow(Date.now()), delay);
    return () => window.clearTimeout(t);
  }, [state.notes, state.dueReminders, state.settings.dueReminder, reminderNow]);

  const allProjectOptions = useMemo(
    () => buildProjectFilterOptions(state.projects, state.notes).options,
    [state.projects, state.notes],
  );

  const projectFilterData = useMemo(
    () =>
      buildProjectFilterOptions(
        state.projects,
        state.notes,
        view === 'wall'
          ? (n) => !n.archived && !n.lane
          : view === 'kanban'
            ? (n) => !n.archived && Boolean(n.lane)
            : (n) => !n.archived,
      ),
    [state.projects, state.notes, view],
  );

  const unboundFilterLabel = view === 'kanban' ? '无工作区' : '未关联项目';

  const activeProjectOption = useMemo(
    () => projectFilterData.options.find((o) => o.value === projectFilter) ?? null,
    [projectFilterData.options, projectFilter],
  );

  const activeProjectLabel = useMemo(() => {
    if (!projectFilter) return '全部项目';
    if (projectFilter === PROJECT_FILTER_NONE) return unboundFilterLabel;
    return activeProjectOption?.label ?? (folderNameOf(projectFilter) || projectFilter);
  }, [projectFilter, activeProjectOption, unboundFilterLabel]);

  // Sync host launch arguments (`open_notes_board` or `?view=...`).
  useEffect(() => {
    return bridge.onLaunch((args) => {
      const targetView = resolveLaunchTargetView(viewRef.current, args);
      if (targetView !== viewRef.current) switchView(targetView);
      if (typeof args.search === 'string') {
        setViewFilters((prev) => patchViewFilter(prev, targetView, { query: args.search! }));
      }
      if (typeof args.workspace === 'string') {
        setPendingWorkspace({ view: targetView, workspace: args.workspace });
      }
      if (args.noteId) setPendingNoteId(args.noteId);
    });
  }, [switchView]);

  useEffect(() => {
    if (!pendingWorkspace || state.loading) return;
    const resolved = resolveWorkspaceFilterInput(pendingWorkspace.workspace, allProjectOptions);
    setViewFilters((prev) => patchViewFilter(prev, pendingWorkspace.view, { projectFilter: resolved }));
    setPendingWorkspace(null);
  }, [pendingWorkspace, state.loading, allProjectOptions]);

  useEffect(() => {
    if (!pendingNoteId || state.loading) return;
    const target = state.notes.find((n) => n.id === pendingNoteId);
    setPendingNoteId(null);
    if (target) setEditor({ open: true, mode: 'edit', note: target });
  }, [pendingNoteId, state.loading, state.notes]);

  // Global search shortcuts: `/` (outside inputs) and `Ctrl/Cmd+K`.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editor.open || settingsOpen || deleteTarget) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === '/') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !(e.target as HTMLElement | null)?.isContentEditable) {
          e.preventDefault();
          searchRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor.open, settingsOpen, deleteTarget]);

  const wallFilteredNotes = useMemo(
    () => filterAndSortNotesForView(state.notes, viewFilters.wall, allProjectOptions, (n) => !n.lane),
    [state.notes, viewFilters.wall, allProjectOptions],
  );
  const kanbanFilteredNotes = useMemo(
    () => filterAndSortNotesForView(state.notes, viewFilters.kanban, allProjectOptions, (n) => Boolean(n.lane)),
    [state.notes, viewFilters.kanban, allProjectOptions],
  );
  const calendarFilteredNotes = useMemo(
    () => filterAndSortNotesForView(state.notes, viewFilters.calendar, allProjectOptions),
    [state.notes, viewFilters.calendar, allProjectOptions],
  );

  const activeTotal = useMemo(() => state.notes.filter((n) => !n.archived).length, [state.notes]);
  const allActiveWallCount = useMemo(
    () => state.notes.filter((n) => !n.archived && !n.lane).length,
    [state.notes],
  );
  const allWallTotalCount = useMemo(() => state.notes.filter((n) => !n.lane).length, [state.notes]);
  const allActiveTasksCount = useMemo(
    () => state.notes.filter((n) => !n.archived && Boolean(n.lane)).length,
    [state.notes],
  );
  const allArchivedTasksCount = useMemo(
    () => state.notes.filter((n) => n.archived && Boolean(n.lane)).length,
    [state.notes],
  );
  const headerCount =
    view === 'wall' ? allActiveWallCount : view === 'kanban' ? allActiveTasksCount : activeTotal;
  const headerCountTitle =
    view === 'wall' ? '活跃便签数' : view === 'kanban' ? '活跃任务数' : '活跃条目数';
  const activeBump = useCountBump(headerCount);
  const wallNotes = useMemo(() => wallFilteredNotes.filter((n) => !n.archived), [wallFilteredNotes]);
  const wallArchivedNotes = useMemo(() => wallFilteredNotes.filter((n) => n.archived), [wallFilteredNotes]);
  const taskNotes = useMemo(() => kanbanFilteredNotes.filter((n) => !n.archived), [kanbanFilteredNotes]);
  const taskArchivedNotes = useMemo(() => kanbanFilteredNotes.filter((n) => n.archived), [kanbanFilteredNotes]);
  const dueReminderItems = useMemo(
    () =>
      collectDueReminderItems(
        state.notes,
        state.dueReminders,
        state.settings.dueReminder,
        reminderNow,
        'inApp',
      ),
    [state.notes, state.dueReminders, state.settings.dueReminder, reminderNow],
  );
  const snoozedUntilById = useMemo(() => {
    const out: Record<string, number> = {};
    for (const n of state.notes) {
      if (n.archived || n.lane?.status === 'done') continue;
      const rec = state.dueReminders[n.id];
      if (
        isReminderStateValidForNote(rec, n) &&
        typeof rec?.snoozedUntil === 'number' &&
        rec.snoozedUntil > reminderNow
      ) {
        out[n.id] = rec.snoozedUntil;
      }
    }
    return out;
  }, [state.notes, state.dueReminders, reminderNow]);

  // Keep open/closing edit target synced without nulling it out during the 200ms exit fade.
  const liveEditorNote = useMemo(
    () => (editor.mode === 'edit' && editor.note ? state.notes.find((n) => n.id === editor.note!.id) ?? editor.note : null),
    [editor.mode, editor.note, state.notes],
  );

  const openCreate = useCallback(
    (taskStatus?: TaskStatus) => {
      void api.refreshProjects();
      void api.refreshModels();
      const filteredWorkspace =
        projectFilter === PROJECT_FILTER_NONE
          ? taskStatus
            ? NO_WORKSPACE_VALUE
            : ''
          : projectFilter
            ? activeProjectOption?.workspacePath ?? ''
            : '';
      setEditor({
        open: true,
        mode: 'create',
        note: null,
        draft: taskStatus
          ? {
              taskOn: true,
              taskStatus,
              taskSheetOpen: true,
              workspace: resolveDefaultTaskWorkspace(state.projects, filteredWorkspace),
            }
          : filteredWorkspace
            ? { workspace: filteredWorkspace }
            : undefined,
      });
    },
    [api, projectFilter, activeProjectOption, state.projects],
  );

  const openEdit = useCallback(
    (note: NoteRecord) => {
      void api.refreshProjects();
      void api.refreshModels();
      setEditor({ open: true, mode: 'edit', note });
    },
    [api],
  );

  const handlers: KanbanHandlers = useMemo(
    () => ({
      open: openEdit,
      copy: async (n) => {
        const hasBody = n.text.trim().length > 0;
        const content = resolveNoteCopyText(n);
        if (!content) {
          showToast('便签暂无可复制内容', 'err');
          return false;
        }
        const ok = await copyTextToClipboard(content);
        showToast(
          ok ? (hasBody ? '已复制正文' : '已复制标题') : '复制失败，请打开便签手动复制',
          ok ? 'ok' : 'err',
        );
        return ok;
      },
      togglePin: (n) => void api.updateNote(n.id, { pinned: !n.pinned }),
      toggleArchive: (n) => void api.updateNote(n.id, { archived: !n.archived }),
      remove: (n) => setDeleteTarget(n),
      move: (n, status) => void api.moveLane(n.id, status),
      dispatch: async (n) => {
        try {
          await api.dispatch(n.id, { silent: true });
        } catch (e) {
          showToast(errorText(e), 'err');
          throw e;
        }
      },
      reset: async (n) => {
        try {
          await api.resetTask(n.id, { silent: true });
          showToast('已重置为待办');
        } catch (e) {
          showToast(errorText(e), 'err');
          throw e;
        }
      },
      setDue: (n, dueAt, dueHasTime) =>
        void api.updateNote(n.id, { dueAt, dueHasTime: dueAt ? Boolean(dueHasTime) : null }),
      toggleSchedule: (n) => {
        if (!n.schedule) return;
        void api.updateNote(n.id, { schedule: { ...n.schedule, enabled: !n.schedule.enabled } });
      },
      createInLane: (status) => openCreate(status),
    }),
    [api, openEdit, openCreate, showToast],
  );

  const editorBridge: NotesEditorBridge = useMemo(
    () => ({
      async saveImage(dataBase64, mimeType) {
        const r = await bridge.rpc<any>('save_image', { dataBase64, mimeType });
        const ref = String(r.ref ?? (r.fileName ? `notes-asset:${r.fileName}` : ''));
        const dataUrl = String(r.dataUrl ?? `data:${mimeType};base64,${dataBase64}`);
        if (ref) bridge.primeAsset(ref, { dataUrl, mimeType, size: 0 });
        return { ref, fileName: String(r.fileName ?? ''), dataUrl };
      },
      async saveFile(dataBase64, fileName, mimeType) {
        const r = await bridge.rpc<any>('save_file', { dataBase64, fileName, mimeType });
        return {
          ref: String(r.ref ?? (r.fileName ? `notes-file:${r.fileName}` : '')),
          fileName: String(r.fileName ?? ''),
          displayName: String(r.displayName ?? fileName),
        };
      },
      getAsset: (ref) => bridge.getAsset(ref),
      async openFile(ref, displayName) {
        await bridge.rpc('open_file', { ref, displayName });
      },
      openExternal: (url) => bridge.openExternal(url),
      hostCapabilities: { message: bridge.caps.message, updateModelContext: bridge.caps.updateModelContext },
      attachContext: bridge.caps.updateModelContext ? (md) => bridge.attachContext(md) : undefined,
      sendToChat: bridge.caps.message ? (prompt) => bridge.sendToChat(prompt) : undefined,
    }),
    [],
  );

  const handleSaveEditor = useCallback(
    async ({ id, data, close }: { id?: string; data: any; close: boolean }) => {
      const prev = id ? state.notes.find((n) => n.id === id) : undefined;
      const saved = id ? await api.saveNote(id, data) : await api.createNote(data);
      if (close) setEditor((e) => (e.open ? { ...e, open: false } : e));
      if (prev) {
        if (!prev.lane && saved.lane) showToast('已移入「看板」');
        else if (prev.lane && !saved.lane) showToast('已移回「纸卡墙」');
      } else if (close) {
        if (saved.lane && view === 'wall') showToast('已创建并移入「看板」');
        else if (!saved.lane && view === 'kanban') showToast('已创建并放入「纸卡墙」');
      }
      return saved;
    },
    [api, state.notes, view, showToast],
  );

  const handleImportDsh = useCallback(async () => {
    setImporting(true);
    try {
      const r = await api.importDsh();
      const unmatched = r.unmatchedWorkspaces ?? [];
      const unmatchedHint =
        unmatched.length > 0
          ? `；${unmatched.slice(0, 2).map(folderNameOf).join('、')}${unmatched.length > 2 ? ` 等 ${unmatched.length} 个工作区` : ''} 尚未添加到 Antigravity`
          : '';
      showToast(`已导入 ${r.imported} 条便签，复制 ${r.copiedAssets} 个附件${unmatchedHint}`);
    } catch (e) {
      showToast(errorText(e), 'err');
    } finally {
      setImporting(false);
    }
  }, [api, showToast]);

  const handleRefresh = useCallback(async () => {
    if (reloading) return;
    setReloading(true);
    try {
      await Promise.all([api.reload({ forceProjects: true }), new Promise((r) => window.setTimeout(r, 450))]);
    } finally {
      setReloading(false);
    }
  }, [api, reloading]);

  const toggleColor = useCallback((c: NoteColor) => {
    setViewFilters((prev) => toggleViewColor(prev, viewRef.current, c));
  }, []);

  const clearWallFilters = useCallback(() => {
    setViewFilters((prev) => clearViewFilter(prev, 'wall'));
  }, []);

  const clearKanbanFilters = useCallback(() => {
    setViewFilters((prev) => clearViewFilter(prev, 'kanban'));
  }, []);

  const tabIndex = Math.max(0, VIEW_TABS.findIndex((t) => t.id === view));
  const isWallFiltered = isViewFiltered(viewFilters.wall);
  const isKanbanFiltered = isViewFiltered(viewFilters.kanban);
  const displayToast = toast ?? lastToastRef.current;
  const displayError = state.error ?? lastErrorRef.current;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <img className="brandMark" src={logoUrl} alt="" />
          <h1>{PLUGIN_DISPLAY_NAME}</h1>
          <span className={activeBump ? 'pill is-bump' : 'pill'} title={headerCountTitle}>
            {headerCount}
          </span>
        </div>
        <div className="spacer" />
        <div className="topActions">
          <button
            type="button"
            className="iconBtn"
            title={hasPendingUpdate ? `设置（发现新版本 v${state.updateNotice?.version}）` : '设置'}
            aria-label="设置"
            onClick={() => {
              void api.refreshModels();
              setSettingsTab('general');
              setSettingsExpandNotes(false);
              setSettingsOpen(true);
            }}
          >
            <Settings size={15} />
            {hasPendingUpdate ? <span className="iconBadgeDot" aria-hidden="true" /> : null}
          </button>
          <button
            type="button"
            className={reloading ? 'iconBtn is-busy' : 'iconBtn'}
            title="刷新"
            aria-label="刷新"
            aria-busy={reloading}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={15} className={state.loading || reloading ? 'spin' : undefined} />
          </button>
          <div className="popoverAnchor" ref={helpRef}>
            <button
              type="button"
              className="iconBtn"
              title="快捷键"
              aria-label="快捷键"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen((o) => !o)}
            >
              <HelpCircle size={15} />
            </button>
            {helpPresence.mounted ? (
              <div className="popover shortcutsPopover" data-state={helpPresence.state} role="dialog" aria-label="快捷键">
                <div className="shortcuts">
                  {SHORTCUTS.map(([label, keys]) => (
                    <div key={label} style={{ display: 'contents' }}>
                      <span className="shortcutLabel">{label}</span>
                      <span className="shortcutKeys">
                        {keys.map((k, idx) => (
                          <span key={k} style={{ display: 'contents' }}>
                            {idx > 0 ? <span className="shortcutSep">或</span> : null}
                            <kbd>{k}</kbd>
                          </span>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="视图切换" style={{ ['--tab-index' as string]: tabIndex }}>
          <div className="tabIndicator" aria-hidden="true" />
          {VIEW_TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              className="tab"
              aria-selected={view === id}
              onClick={() => switchView(id)}
            >
              <Icon size={13} />
              {label}
            </button>
          ))}
        </div>

        <div className="search">
          <Search size={13} />
          <input
            ref={searchRef}
            id="notes-search-input"
            name="search"
            type="search"
            value={query}
            placeholder="搜索标题或正文…"
            aria-label="搜索便签"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
          {query ? (
            <button type="button" className="iconBtn sm" aria-label="清空搜索" onClick={() => setQuery('')}>
              <X size={12} />
            </button>
          ) : (
            <kbd aria-hidden="true">/</kbd>
          )}
        </div>

        <div className="popoverAnchor projectFilter" ref={projectFilterRef}>
          <div className="projectFilterControl" data-active={Boolean(projectFilter)} data-open={projectOpen}>
            <button
              type="button"
              className="projectFilterBtn"
              aria-haspopup="listbox"
              aria-expanded={projectOpen}
              title={activeProjectOption?.workspacePath ?? activeProjectLabel}
              onClick={() => {
                setProjectOpen((open) => {
                  const next = !open;
                  if (next) void api.refreshProjects();
                  return next;
                });
              }}
            >
              {projectFilter === PROJECT_FILTER_NONE ? (
                <FolderX size={13} aria-hidden="true" />
              ) : (
                <Folder size={13} aria-hidden="true" />
              )}
              <span className="projectFilterLabel">{activeProjectLabel}</span>
              {!projectFilter ? (
                <ChevronDown size={13} className="projectChevron" aria-hidden="true" />
              ) : null}
            </button>
            {projectFilter ? (
              <button
                type="button"
                className="projectClearBtn"
                aria-label="清除项目筛选"
                title="清除项目筛选"
                onClick={() => {
                  setProjectFilter(PROJECT_FILTER_ALL);
                  setProjectOpen(false);
                }}
              >
                <X size={12} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {projectPresence.mounted ? (
            <div
              className="popover projectPopover"
              data-state={projectPresence.state}
              role="listbox"
              aria-label="按项目筛选"
            >
              <div className="projectPopoverList">
                <button
                  type="button"
                  role="option"
                  aria-selected={projectFilter === PROJECT_FILTER_ALL}
                  className="projectOption"
                  onClick={() => {
                    setProjectFilter(PROJECT_FILTER_ALL);
                    setProjectOpen(false);
                  }}
                >
                  <Folder size={13} aria-hidden="true" className="projectOptionIcon" />
                  <span className="projectOptionName">全部项目</span>
                  <span className="projectOptionCount">{projectFilterData.totalCount}</span>
                  <Check
                    size={13}
                    aria-hidden="true"
                    className="projectOptionCheck"
                    data-visible={projectFilter === PROJECT_FILTER_ALL}
                  />
                </button>
                <div className="projectPopoverSep" role="separator" />
                <button
                  type="button"
                  role="option"
                  aria-selected={projectFilter === PROJECT_FILTER_NONE}
                  className="projectOption"
                  data-empty={projectFilterData.unboundCount === 0}
                  onClick={() => {
                    setProjectFilter(PROJECT_FILTER_NONE);
                    setProjectOpen(false);
                  }}
                >
                  <FolderX size={13} aria-hidden="true" className="projectOptionIcon is-muted" />
                  <span className="projectOptionName">{unboundFilterLabel}</span>
                  <span className="projectOptionCount">{projectFilterData.unboundCount}</span>
                  <Check
                    size={13}
                    aria-hidden="true"
                    className="projectOptionCheck"
                    data-visible={projectFilter === PROJECT_FILTER_NONE}
                  />
                </button>
                {projectFilterData.options.length > 0 ? (
                  <>
                    <div className="projectPopoverSep" role="separator" />
                    {projectFilterData.options.map((opt) => {
                      const selected = projectFilter === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className="projectOption"
                          data-empty={opt.count === 0}
                          title={
                            opt.registered
                              ? opt.workspacePath
                              : `${opt.workspacePath}（尚未添加到 Antigravity Projects）`
                          }
                          onClick={() => {
                            setProjectFilter(opt.value);
                            setProjectOpen(false);
                          }}
                        >
                          {opt.registered ? (
                            <Folder size={13} aria-hidden="true" className="projectOptionIcon" />
                          ) : (
                            <AlertTriangle size={13} aria-hidden="true" className="projectOptionIcon is-warn" />
                          )}
                          <span className="projectOptionName">{opt.label}</span>
                          {!opt.registered ? <span className="projectOptionHint">未添加</span> : null}
                          <span className="projectOptionCount">{opt.count}</span>
                          <Check size={13} aria-hidden="true" className="projectOptionCheck" data-visible={selected} />
                        </button>
                      );
                    })}
                  </>
                ) : (
                  <div className="projectEmptyHint">暂无已识别项目</div>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="iconBtn filterBtn"
          title="按颜色筛选"
          aria-label="按颜色筛选"
          aria-pressed={filterOpen || colors.length > 0}
          onClick={() => setFilterOpen((o) => !o)}
        >
          <SlidersHorizontal size={14} />
          {colors.length > 0 ? <span className="filterBadge">{colors.length}</span> : null}
        </button>

        <div className="spacer" />

        <button
          type="button"
          className="btn primary"
          onClick={() => (view === 'kanban' ? openCreate('todo') : openCreate())}
        >
          <Plus size={14} strokeWidth={2.4} />
          {view === 'kanban' ? '新建任务' : '新建便签'}
        </button>
      </div>

      <div className="colorRow" data-open={filterOpen}>
        <div>
          <div className="colorChips" role="group" aria-label="颜色筛选">
            {COLOR_META.map((c) => {
              const active = colors.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  className="colorChip"
                  title={c.label}
                  aria-label={c.label}
                  aria-pressed={active}
                  data-dim={colors.length > 0 && !active}
                  style={{ ['--paper' as string]: c.paper, ['--ring' as string]: c.ring }}
                  onClick={() => toggleColor(c.id)}
                />
              );
            })}
            {colors.length > 0 ? (
              <button type="button" className="btn sm ghost" onClick={() => setColors([])}>
                全部
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {bannerPresence.mounted && displayError ? (
        <div className="bannerWrap" data-open={bannerPresence.state === 'open'}>
          <div>
            <div className="banner" role="alert">
              <AlertTriangle size={14} />
              <span>{displayError}</span>
              <button type="button" className="iconBtn sm" aria-label="关闭错误提示" onClick={api.clearError}>
                <X size={13} />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <main className="viewport">
        {state.loading && state.notes.length === 0 ? (
          <div className="skeletonGrid" aria-busy="true" aria-label="加载中">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton" />
            ))}
          </div>
        ) : (
          <>
            {visited.wall ? (
              <div ref={wallLayerRef} className="viewLayer" hidden={view !== 'wall'}>
                <PaperWallView
                  notes={wallNotes}
                  archived={wallArchivedNotes}
                  totalCount={allWallTotalCount}
                  filtered={isWallFiltered}
                  now={minuteNow}
                  snoozedUntilById={snoozedUntilById}
                  projects={state.projects}
                  active={view === 'wall'}
                  handlers={handlers}
                  dsh={state.dsh}
                  importing={importing}
                  onCreate={() => openCreate()}
                  onImport={handleImportDsh}
                  onClearFilter={clearWallFilters}
                />
              </div>
            ) : null}
            {visited.kanban ? (
              <div ref={kanbanLayerRef} className="viewLayer" hidden={view !== 'kanban'}>
                <KanbanView
                  notes={taskNotes}
                  archived={taskArchivedNotes}
                  totalTaskCount={allActiveTasksCount}
                  totalArchivedCount={allArchivedTasksCount}
                  filtered={isKanbanFiltered}
                  now={now}
                  minuteNow={minuteNow}
                  defaultReminderTime={state.settings.dueReminder.defaultTime}
                  snoozedUntilById={snoozedUntilById}
                  projects={state.projects}
                  active={view === 'kanban'}
                  handlers={handlers}
                  onClearFilter={clearKanbanFilters}
                />
              </div>
            ) : null}
            {visited.calendar ? (
              <div ref={calLayerRef} className="viewLayer" hidden={view !== 'calendar'}>
                <CalendarView notes={calendarFilteredNotes} now={minuteNow} onOpen={openEdit} />
              </div>
            ) : null}
          </>
        )}
      </main>

      <EditorPageDialog
        open={editor.open}
        mode={editor.mode}
        note={liveEditorNote}
        initialDraft={editor.draft}
        defaultTitle={state.settings.defaultTitle}
        defaultModel={state.settings.defaultModel}
        defaultReminderTime={state.settings.dueReminder.defaultTime}
        projects={state.projects}
        models={state.models}
        bridge={editorBridge}
        onSave={handleSaveEditor}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        onDispatch={(id) => api.dispatch(id, { silent: true })}
        onResetTask={(id) => api.resetTask(id, { silent: true })}
      />

      <SettingsDialog
        open={settingsOpen}
        settings={state.settings}
        webdavStatus={state.webdavStatus}
        models={state.models}
        dsh={state.dsh}
        updateNotice={state.updateNotice}
        updateInstall={state.updateInstall}
        serverReload={state.serverReload}
        hasRunningTasks={hasRunning}
        initialTab={settingsTab}
        expandNotesOnOpen={settingsExpandNotes}
        api={api}
        onClose={() => setSettingsOpen(false)}
        onToast={showToast}
      />

      <div className="floatingNoticeStack">
        <DueReminderBanner
          items={dueReminderItems}
          defaultReminderTime={state.settings.dueReminder.defaultTime}
          settingsOpen={settingsOpen}
          onOpenNote={openEdit}
          onOpenCalendar={() => switchView('calendar')}
          onSnooze={(ids, durationMs) => {
            const targetAt = Date.now() + durationMs;
            void api
              .snoozeDueReminders(ids, durationMs)
              .then(() => showToast(`已推迟至 ${fmtSnoozeTime(targetAt, Date.now())} 再提醒`))
              .catch((e) => showToast(errorText(e), 'err'));
          }}
          onDismiss={(ids) =>
            void api
              .dismissDueReminders(ids)
              .catch((e) => showToast(errorText(e), 'err'))
          }
        />
        <UpdateBanner
          notice={state.updateNotice}
          install={state.updateInstall}
          serverReload={state.serverReload}
          autoInstallEnabled={state.settings.autoInstallUpdates}
          hasRunningTasks={hasRunning}
          editorOpen={editor.open}
          settingsOpen={settingsOpen}
          ackedVersion={ackedUpdateVersion}
          onAckCompleted={(ver) => setAckedUpdateVersion(ver)}
          onDismiss={(ver) => void api.dismissUpdate(ver)}
          onOpenNotes={() => {
            setSettingsTab('about');
            setSettingsExpandNotes(true);
            setSettingsOpen(true);
          }}
          onInstall={(ver) => void api.installUpdate(ver, { auto: false }).catch((e) => showToast(errorText(e), 'err'))}
          onReloadServer={() => void api.reloadServer()}
          onDismissReload={api.clearServerReload}
          onOpenRelease={(href) => void bridge.openExternal(href)}
        />
      </div>

      <DeleteConfirm
        note={deleteTarget}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) void api.deleteNote(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />

      {toastPresence.mounted && displayToast ? (
        <div key={displayToast.key} className="toast" data-state={toastPresence.state} data-tone={displayToast.tone} role="status">
          {displayToast.tone === 'err' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
          <span>{displayToast.text}</span>
        </div>
      ) : null}
    </div>
  );
}
