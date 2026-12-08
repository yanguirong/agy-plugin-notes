import type {
  AgyModelOption,
  AgyProjectOption,
  NoteColor,
  NoteRecord,
  NoteSchedule,
  TaskStatus,
} from '../../shared/types';
import { NO_WORKSPACE_VALUE, isNoWorkspace, normalizeModelIdentifier } from '../../shared/constants';
import {
  isWorkspaceRegistered,
  resolveDefaultTaskWorkspace,
  resolveProjectIdForWorkspace,
  resolveWorkspaceSelectState,
} from '../../shared/project-filter';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRightCircle,
  Copy,
  Folder,
  FolderX,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Save,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { copyTextToClipboard, resolveNoteCopyText } from '../components/clipboard';
import { DatePicker } from '../components/DateTimePicker';
import { closeTopFloatingPicker } from '../components/FloatingPopover';
import { dueTone, fmtDate, fmtDueChip, fmtDueTitle, fmtTime, folderNameOf } from '../components/format';
import { useDialogFocus, useDismiss, usePresence } from '../components/motion';
import { COLOR_META, colorMeta } from '../components/tokens';
import { ConfirmDialog } from './ConfirmDialog';
import { ImageLightbox } from './ImageLightbox';
import type { LightboxSession } from './lightbox-utils';
import { NoteEditor } from './NoteEditor';
import { TaskSheet, describeSchedule } from './TaskSheet';
import { nextFireAt } from '../components/schedule';
import './editor.css';

export interface NotesEditorBridge {
  saveImage(dataBase64: string, mimeType: string): Promise<{ ref: string; fileName: string; dataUrl: string }>;
  saveFile(dataBase64: string, fileName: string, mimeType?: string): Promise<{ ref: string; fileName: string; displayName: string }>;
  getAsset(ref: string): Promise<{ dataUrl: string; mimeType: string; size: number } | null>;
  openFile(ref: string, displayName?: string): Promise<void>;
  openExternal?(url: string): Promise<void> | void;
  hostCapabilities?: { message?: boolean; updateModelContext?: boolean };
  attachContext?(markdown: string): Promise<void>;
  sendToChat?(prompt: string): Promise<void>;
}

export interface EditorPageDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  note?: NoteRecord | null;
  initialDraft?: {
    title?: string;
    text?: string;
    color?: NoteColor;
    taskOn?: boolean;
    taskStatus?: TaskStatus;
    taskSheetOpen?: boolean;
    workspace?: string;
  };
  defaultTitle: string;
  defaultModel?: string;
  defaultReminderTime?: string;
  projects: AgyProjectOption[];
  models?: AgyModelOption[];
  bridge: NotesEditorBridge;
  onSave: (input: { id?: string; data: any; close: boolean }) => Promise<NoteRecord>;
  onClose: () => void;
  onDispatch?: (noteId: string) => Promise<void>;
  onResetTask?: (noteId: string) => Promise<void>;
}

interface DraftSignatureInput {
  title: string;
  body: string;
  color: NoteColor;
  taskOn: boolean;
  taskStatus: TaskStatus;
  workspace: string;
  dueAt: number | null;
  dueHasTime: boolean;
  modelValue: string;
  schedule: NoteSchedule | undefined;
}

function buildSignature(d: DraftSignatureInput): string {
  return JSON.stringify([
    d.title.trim(),
    d.body,
    d.color,
    d.taskOn,
    d.taskStatus,
    d.workspace.trim(),
    d.dueAt,
    d.dueHasTime,
    d.modelValue,
    d.schedule ?? null,
  ]);
}

function EditorSession({
  open,
  mode,
  note,
  initialDraft,
  defaultTitle,
  defaultModel,
  defaultReminderTime = '09:00',
  projects,
  models,
  bridge,
  onSave,
  onClose,
  onDispatch,
  onResetTask,
  overlayState,
}: EditorPageDialogProps & { overlayState: 'open' | 'closed' }) {
  const titleId = useId();
  const [savedNote, setSavedNote] = useState<NoteRecord | null>(note ?? null);
  const currentId = savedNote?.id;
  const effectiveMode: 'create' | 'edit' = currentId ? 'edit' : mode;

  const [title, setTitle] = useState(() => (note ? note.title : initialDraft?.title ?? ''));
  const [body, setBody] = useState(() => (note ? note.text : initialDraft?.text ?? ''));
  const [color, setColor] = useState<NoteColor>(() => (note ? note.color : initialDraft?.color ?? 'yellow'));
  const [taskOn, setTaskOn] = useState<boolean>(() => Boolean(note ? note.lane : initialDraft?.taskOn));
  const [taskStatus, setTaskStatus] = useState<TaskStatus>(
    () => note?.lane?.status ?? initialDraft?.taskStatus ?? 'todo',
  );
  const [workspace, setWorkspace] = useState<string>(
    () => note?.workspace ?? initialDraft?.workspace ?? '',
  );
  const [dueAt, setDueAt] = useState<number | null>(() => note?.dueAt ?? null);
  const [dueHasTime, setDueHasTime] = useState<boolean>(() => Boolean(note?.dueAt && note?.dueHasTime));
  const [modelValue, setModelValue] = useState<string>(() => normalizeModelIdentifier(note?.lane?.model));
  const [schedule, setSchedule] = useState<NoteSchedule | undefined>(() => note?.schedule);
  const [sheetOpen, setSheetOpen] = useState<boolean>(() =>
    Boolean(
      initialDraft?.taskSheetOpen ??
        (note?.lane !== undefined &&
          typeof window !== 'undefined' &&
          !window.matchMedia('(max-width: 820px)').matches),
    ),
  );

  const [saving, setSaving] = useState(false);
  const [autoState, setAutoState] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
  const [autoErrorMsg, setAutoErrorMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [wsPopOpen, setWsPopOpen] = useState(false);
  const [pendingSchedule, setPendingSchedule] = useState<NoteSchedule | undefined>(undefined);
  const [bridgeFeedback, setBridgeFeedback] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [actionBusy, setActionBusy] = useState<'dispatch' | 'reset' | null>(null);

  const wsPopRef = useDismiss<HTMLDivElement>(wsPopOpen, () => setWsPopOpen(false));
  const wsPopPresence = usePresence(wsPopOpen, 150);

  const lastPendingScheduleRef = useRef<NoteSchedule | undefined>(undefined);
  if (pendingSchedule) lastPendingScheduleRef.current = pendingSchedule;
  const confirmSchedule = pendingSchedule ?? lastPendingScheduleRef.current;

  const feedbackTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const feedbackPresence = usePresence(Boolean(bridgeFeedback), 160);
  const lastFeedbackRef = useRef<{ text: string; tone: 'ok' | 'err' } | null>(null);
  if (bridgeFeedback) lastFeedbackRef.current = bridgeFeedback;
  const displayFeedback = bridgeFeedback ?? lastFeedbackRef.current;

  const showBridgeFeedback = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    setBridgeFeedback({ text, tone });
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setBridgeFeedback(null);
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopyEditorContent = useCallback(async () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const hasBody = body.trim().length > 0;
    const content = resolveNoteCopyText({ title, text: body });
    if (!content) {
      setCopyState('failed');
      showBridgeFeedback('暂无可复制内容', 'err');
    } else {
      const ok = await copyTextToClipboard(content);
      setCopyState(ok ? 'copied' : 'failed');
      showBridgeFeedback(ok ? (hasBody ? '已复制正文' : '已复制标题') : '复制失败', ok ? 'ok' : 'err');
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopyState('idle');
    }, 1600);
  }, [body, title, showBridgeFeedback]);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointerDownOnBackdrop = useRef(false);
  const closePopoversRef = useRef<(() => boolean) | null>(null);
  const hasUserEditedRef = useRef(false);
  const [lightboxSession, setLightboxSession] = useState<LightboxSession | null>(null);
  useEffect(() => {
    if (!open) setLightboxSession(null);
  }, [open]);
  const editorBridge = useMemo(
    () => ({
      ...bridge,
      onPreviewImage: (session: LightboxSession) => setLightboxSession(session),
    }),
    [bridge],
  );
  useDialogFocus(stageRef, open);
  const sheetWanted = taskOn && sheetOpen;
  const taskPresence = usePresence(taskOn, 320);
  const sheetState: 'open' | 'closed' = taskPresence.state === 'open' && sheetOpen ? 'open' : 'closed';

  const initialSig = buildSignature({
    title: note ? note.title : initialDraft?.title ?? '',
    body: note ? note.text : initialDraft?.text ?? '',
    color: note ? note.color : initialDraft?.color ?? 'yellow',
    taskOn: Boolean(note ? note.lane : initialDraft?.taskOn),
    taskStatus: note?.lane?.status ?? initialDraft?.taskStatus ?? 'todo',
    workspace: note?.workspace ?? initialDraft?.workspace ?? '',
    dueAt: note?.dueAt ?? null,
    dueHasTime: Boolean(note?.dueAt && note?.dueHasTime),
    modelValue: normalizeModelIdentifier(note?.lane?.model),
    schedule: note?.schedule,
  });

  const savedSigRef = useRef<string>(initialSig);
  const lastAutoSavedAtRef = useRef<number | null>(null);

  const currentSnapshot: DraftSignatureInput = {
    title,
    body,
    color,
    taskOn,
    taskStatus,
    workspace,
    dueAt,
    dueHasTime,
    modelValue,
    schedule,
  };
  const currentSig = buildSignature(currentSnapshot);
  const isDirty = currentSig !== savedSigRef.current;

  const snapshotRef = useRef(currentSnapshot);
  snapshotRef.current = currentSnapshot;
  const savedNoteRef = useRef(savedNote);
  savedNoteRef.current = savedNote;

  const runningLocked = savedNote?.lane?.status === 'running';
  const meta = colorMeta(color);
  const { options: plainWorkspaceOpts, selectedValue: selectedPlainWsValue } = useMemo(
    () => resolveWorkspaceSelectState(projects, workspace),
    [projects, workspace],
  );
  const selectedPlainWsOpt = useMemo(
    () => plainWorkspaceOpts.find((o) => o.path === selectedPlainWsValue) ?? null,
    [plainWorkspaceOpts, selectedPlainWsValue],
  );
  const selectedPlainWsUnregistered = Boolean(selectedPlainWsOpt?.unregistered);
  const selectedPlainWsIsNone = !selectedPlainWsValue || isNoWorkspace(selectedPlainWsValue);
  const selectedPlainWsLabel = useMemo(() => {
    if (selectedPlainWsIsNone) return '无关联项目';
    return selectedPlainWsOpt?.label ?? (folderNameOf(selectedPlainWsValue) || selectedPlainWsValue);
  }, [selectedPlainWsIsNone, selectedPlainWsValue, selectedPlainWsOpt]);

  // Sync external note updates (e.g. background dispatch/settlement while open)
  useEffect(() => {
    if (!note) return;
    const prev = savedNoteRef.current;
    setSavedNote(note);
    if (!prev || prev.id !== note.id) return;

    const prevStatus = prev.lane?.status ?? 'todo';
    const nextStatus = note.lane?.status ?? 'todo';
    const nextSched = note.schedule;
    let syncedStatus = taskStatus;
    let syncedSched = schedule;
    let sigChanged = false;

    if (nextStatus !== prevStatus && (taskStatus === prevStatus || nextStatus === 'running')) {
      syncedStatus = nextStatus;
      setTaskStatus(nextStatus);
      sigChanged = true;
    }
    if (
      JSON.stringify(nextSched ?? null) !== JSON.stringify(prev.schedule ?? null) &&
      JSON.stringify(schedule ?? null) === JSON.stringify(prev.schedule ?? null)
    ) {
      syncedSched = nextSched;
      setSchedule(nextSched);
      sigChanged = true;
    }

    if (sigChanged) {
      try {
        const parsed = JSON.parse(savedSigRef.current);
        parsed[4] = syncedStatus;
        parsed[9] = syncedSched ?? null;
        savedSigRef.current = JSON.stringify(parsed);
      } catch {
        /* ignore */
      }
    }
  }, [note]);

  const buildPayload = useCallback(
    (snap: DraftSignatureInput, existing: NoteRecord | null) => {
      const resolvedTitle = snap.title.trim() || defaultTitle || '新便签';
      const trimmedWs = snap.workspace.trim();
      const isNoneWs = isNoWorkspace(trimmedWs);
      const canonicalWs = !trimmedWs
        ? ''
        : isNoneWs
          ? snap.taskOn
            ? NO_WORKSPACE_VALUE
            : ''
          : resolveWorkspaceSelectState(projects, trimmedWs).selectedValue || trimmedWs;
      const projectId = canonicalWs && !isNoneWs ? resolveProjectIdForWorkspace(projects, canonicalWs) : null;

      const data: Record<string, any> = {
        title: resolvedTitle,
        text: snap.body,
        color: snap.color,
      };

      if (snap.dueAt !== null) {
        data.dueAt = snap.dueAt;
        data.dueHasTime = snap.dueHasTime;
      } else if (existing?.dueAt !== undefined) {
        data.dueAt = null;
        data.dueHasTime = null;
      }

      if (canonicalWs) {
        data.workspace = canonicalWs;
        if (projectId) data.projectId = projectId;
        else if (existing?.projectId !== undefined) data.projectId = null;
      } else if (existing?.workspace !== undefined) {
        data.workspace = null;
        if (existing?.projectId !== undefined) data.projectId = null;
      }

      if (snap.taskOn) {
        const lane: Record<string, any> = {
          ...(existing?.lane ?? {}),
          status: existing?.lane?.status === 'running' ? 'running' : snap.taskStatus,
        };
        if (snap.modelValue) lane.model = snap.modelValue;
        else if (existing?.lane?.model !== undefined) lane.model = '';
        else delete lane.model;
        data.lane = lane;
        if (!existing) data.laneStatus = snap.taskStatus;
        if (snap.schedule) data.schedule = snap.schedule;
        else if (existing?.schedule) data.schedule = null;
      } else {
        if (existing?.lane) data.lane = { clear: true };
        if (existing?.schedule) data.schedule = null;
      }

      return data;
    },
    [defaultTitle, projects],
  );

  // Auto-save debounced engine (only in edit mode, 1200ms debounce, 500ms retry if edited mid-flight)
  const autoTimerRef = useRef<number | null>(null);
  const autoInFlightRef = useRef(false);
  const autoQueuedRef = useRef(false);
  const unmountedRef = useRef(false);
  const closedRef = useRef(false);
  const savingRef = useRef(false);

  const clearAutoTimer = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      unmountedRef.current = true;
      clearAutoTimer();
    };
  }, [clearAutoTimer]);

  useEffect(() => {
    if (!isDirty && autoState === 'pending') {
      clearAutoTimer();
      setAutoState(lastAutoSavedAtRef.current !== null ? 'saved' : 'idle');
    }
  }, [isDirty, autoState, clearAutoTimer]);

  const runAutoSave = useCallback(
    async (force = false) => {
      if (unmountedRef.current || closedRef.current) return;
      const snap = snapshotRef.current;
      const existing = savedNoteRef.current;
      if (!existing) return;
      if (snap.taskOn && !snap.workspace.trim()) {
        if (force) {
          setWorkspaceError(true);
          setSheetOpen(true);
          setErrorMsg('请选择工作区或设为「无工作区」');
        }
        setAutoState(lastAutoSavedAtRef.current !== null && !force ? 'saved' : 'idle');
        return;
      }
      const sigAtStart = buildSignature(snap);
      if (sigAtStart === savedSigRef.current) {
        setAutoState(lastAutoSavedAtRef.current !== null || force ? 'saved' : 'idle');
        return;
      }

      if (autoInFlightRef.current) {
        autoQueuedRef.current = true;
        return;
      }
      autoInFlightRef.current = true;
      setAutoState('saving');
      setAutoErrorMsg(null);
      try {
        const saved = await onSave({
          id: existing.id,
          data: buildPayload(snap, existing),
          close: false,
        });
        if (unmountedRef.current || closedRef.current) return;
        savedSigRef.current = sigAtStart;
        setSavedNote(saved);
        lastAutoSavedAtRef.current = Date.now();
        setAutoState('saved');
        setAutoErrorMsg(null);
        setErrorMsg(null);
      } catch (err) {
        if (!unmountedRef.current && !closedRef.current) {
          const reason = err instanceof Error ? err.message : String(err ?? '保存失败');
          setAutoState('error');
          setAutoErrorMsg(reason);
          if (force) {
            setErrorMsg(reason);
          }
        }
      } finally {
        autoInFlightRef.current = false;
        if (!unmountedRef.current && !closedRef.current && autoQueuedRef.current) {
          autoQueuedRef.current = false;
          clearAutoTimer();
          autoTimerRef.current = window.setTimeout(() => {
            autoTimerRef.current = null;
            void runAutoSave();
          }, 500);
        }
      }
    },
    [onSave, buildPayload, clearAutoTimer],
  );

  const touchAutoSave = useCallback(() => {
    hasUserEditedRef.current = true;
    if (!savedNoteRef.current) return;
    setAutoState('pending');
    clearAutoTimer();
    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null;
      void runAutoSave();
    }, 1200);
  }, [clearAutoTimer, runAutoSave]);

  const handleInitialNormalize = useCallback((normalizedMd: string) => {
    if (hasUserEditedRef.current) return;
    if (snapshotRef.current.body !== normalizedMd) {
      snapshotRef.current = { ...snapshotRef.current, body: normalizedMd };
      setBody(normalizedMd);
    }
    try {
      const parsed = JSON.parse(savedSigRef.current);
      if (Array.isArray(parsed) && parsed[1] !== normalizedMd) {
        parsed[1] = normalizedMd;
        savedSigRef.current = JSON.stringify(parsed);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const performSave = useCallback(
    async (closeAfter: boolean): Promise<boolean> => {
      if (savingRef.current || closedRef.current) return false;
      const snap = snapshotRef.current;
      const existing = savedNoteRef.current;

      // Creating an empty note with empty title & body closes on save-close, or no-ops on Ctrl+S
      if (!existing && !snap.title.trim() && !snap.body.trim() && !snap.taskOn) {
        if (closeAfter) {
          closedRef.current = true;
          onClose();
        }
        return false;
      }

      if (snap.taskOn && !snap.workspace.trim()) {
        setWorkspaceError(true);
        setSheetOpen(true);
        setErrorMsg('请选择工作区或设为「无工作区」');
        return false;
      }

      clearAutoTimer();
      autoQueuedRef.current = false;
      setWorkspaceError(false);
      setErrorMsg(null);
      setAutoErrorMsg(null);
      savingRef.current = true;
      if (closeAfter) {
        setSaving(true);
      } else {
        setAutoState('saving');
      }
      try {
        const sigAtStart = buildSignature(snap);
        const saved = await onSave({
          id: existing?.id,
          data: buildPayload(snap, existing),
          close: closeAfter,
        });
        savedSigRef.current = sigAtStart;
        setSavedNote(saved);
        lastAutoSavedAtRef.current = Date.now();
        if (closeAfter) {
          closedRef.current = true;
          onClose();
          return true;
        }
        setAutoState('saved');
        return true;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err ?? '保存失败');
        if (!closeAfter) {
          setAutoState('error');
          setAutoErrorMsg(reason);
        }
        setErrorMsg(reason);
        if (closeAfter) setSaving(false);
        return false;
      } finally {
        savingRef.current = false;
      }
    },
    [onSave, onClose, buildPayload, clearAutoTimer],
  );

  const requestClose = useCallback(() => {
    if (lightboxSession) {
      setLightboxSession(null);
      return;
    }
    if (closeTopFloatingPicker()) return;
    if (wsPopOpen) {
      setWsPopOpen(false);
      return;
    }
    if (closePopoversRef.current?.()) return;
    if (savingRef.current) return;
    const snap = snapshotRef.current;
    const isEmptyNew = !savedNoteRef.current && !snap.title.trim() && !snap.body.trim() && !snap.taskOn;
    if (isEmptyNew || !isDirty) {
      closedRef.current = true;
      onClose();
      return;
    }
    setDirtyConfirmOpen(true);
  }, [lightboxSession, wsPopOpen, isDirty, onClose]);

  // Global keyboard shortcuts: Ctrl+S, Ctrl+Enter, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (dirtyConfirmOpen || pendingSchedule || resetConfirmOpen || lightboxSession) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        if (savedNoteRef.current) {
          clearAutoTimer();
          autoQueuedRef.current = false;
          void runAutoSave(true);
        } else {
          void performSave(false);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void performSave(true);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (closeTopFloatingPicker(e)) return;
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dirtyConfirmOpen, pendingSchedule, resetConfirmOpen, lightboxSession, clearAutoTimer, runAutoSave, performSave, requestClose]);

  const handleDispatchFromSheet = async () => {
    if (!onDispatch || actionBusy || savingRef.current) return;
    setActionBusy('dispatch');
    try {
      if (isDirty || !savedNoteRef.current) {
        const ok = await performSave(false);
        if (!ok) return;
      }
      const id = savedNoteRef.current?.id;
      if (id) {
        await onDispatch(id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err ?? '派发失败'));
    } finally {
      setActionBusy(null);
    }
  };

  const executeResetFromSheet = async () => {
    if (!onResetTask || !savedNoteRef.current?.id || actionBusy) return;
    setActionBusy('reset');
    try {
      await onResetTask(savedNoteRef.current.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err ?? '重置失败'));
    } finally {
      setActionBusy(null);
    }
  };

  const handleResetFromSheet = () => {
    if (!onResetTask || !savedNoteRef.current?.id || actionBusy) return;
    const lane = savedNoteRef.current.lane;
    const elapsed = lane?.run ? Date.now() - lane.run.startedAt : 0;
    if (lane?.status === 'running' && elapsed <= 30 * 60_000) {
      setResetConfirmOpen(true);
      return;
    }
    void executeResetFromSheet();
  };

  const formatNoteForHost = () => {
    const t = title.trim() || defaultTitle || '便签';
    return `## ${t}\n\n${body}`.trim();
  };

  const canAttach = Boolean(bridge.hostCapabilities?.updateModelContext && bridge.attachContext);
  const canSendToChat = Boolean(bridge.hostCapabilities?.message && bridge.sendToChat);

  const autoLabel =
    autoState === 'pending'
      ? '待保存…'
      : autoState === 'saving'
        ? '保存中…'
        : autoState === 'error'
          ? '自动保存失败'
          : autoState === 'saved'
            ? '已自动保存'
            : '';

  const autoTitle =
    lastAutoSavedAtRef.current !== null
      ? `上次自动保存：${fmtTime(lastAutoSavedAtRef.current)}（Ctrl+S 可立即保存）`
      : '编辑停顿约 1 秒自动保存；Ctrl+S 立即保存——两者都不关闭弹窗';

  return (
    <div
      ref={overlayRef}
      className="neOverlay"
      data-state={overlayState}
      onPointerDown={(e) => {
        pointerDownOnBackdrop.current = e.target === overlayRef.current || e.target === stageRef.current;
      }}
      onClick={(e) => {
        if (
          pointerDownOnBackdrop.current &&
          (e.target === overlayRef.current || e.target === stageRef.current)
        ) {
          requestClose();
        }
        pointerDownOnBackdrop.current = false;
      }}
    >
      <div
        ref={stageRef}
        tabIndex={-1}
        className="neDialogStage"
        data-sheet={sheetWanted ? 'open' : 'closed'}
      >
        <div
          className="nePaper"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          style={{ '--ring': meta.ring } as React.CSSProperties}
          onClick={(e) => e.stopPropagation()}
        >
        {/* Header */}
        <div className="neHead">
          <h2 id={titleId} className="sr-only">
            {effectiveMode === 'create' ? '新建便签' : '编辑便签'}
          </h2>
          <input
            type="text"
            className="neTitleInput"
            autoFocus={mode === 'create'}
            placeholder="标题（留空使用默认标题）"
            value={title}
            readOnly={saving}
            onChange={(e) => {
              setTitle(e.target.value);
              touchAutoSave();
            }}
          />
          <button
            type="button"
            className="neCloseBtn"
            title="关闭 (Esc)"
            aria-label="关闭编辑器"
            onClick={requestClose}
          >
            <X size={16} />
          </button>
        </div>

        {/* Rich Markdown Editor */}
        <NoteEditor
          initialMarkdown={body}
          bridge={editorBridge}
          closePopoversRef={closePopoversRef}
          onInitialNormalize={handleInitialNormalize}
          onError={(msg) => setErrorMsg(msg)}
          onChange={(nextMd) => {
            if (nextMd === snapshotRef.current.body) return;
            setBody(nextMd);
            touchAutoSave();
          }}
        />

        {/* Unified Quiet Footer */}
        <div className="neFoot">
          <div className="neFootLeft">
            <div className="neTaskBar" aria-label="任务状态">
              <label
                className="neTaskSwitchLabel"
                title={
                  runningLocked
                    ? '进行中的任务需先重置后才能移回纸卡墙'
                    : taskOn
                      ? '关闭后保存将移回「纸卡墙」'
                      : '开启后保存将移入「看板」作为开发任务管理'
                }
              >
                <input
                  type="checkbox"
                  role="switch"
                  className="neSwitchInput"
                  checked={taskOn}
                  disabled={runningLocked}
                  onChange={(e) => {
                    if (savingRef.current) return;
                    const checked = e.target.checked;
                    setWsPopOpen(false);
                    setTaskOn(checked);
                    if (checked) {
                      if (!workspace.trim()) {
                        const sole = resolveDefaultTaskWorkspace(projects, '');
                        if (sole) setWorkspace(sole);
                      }
                      setSheetOpen(true);
                    } else {
                      if (isNoWorkspace(workspace)) setWorkspace('');
                      setWorkspaceError(false);
                    }
                    touchAutoSave();
                  }}
                />
                <span className="neSwitchTrack" aria-hidden="true" />
                设为任务
              </label>
              {taskOn && !sheetOpen ? (
                <button
                  type="button"
                  className="neSheetToggle"
                  aria-expanded={false}
                  title="展开任务配置"
                  onClick={() => setSheetOpen(true)}
                >
                  <ChevronRightCircle size={13} />
                  任务配置
                </button>
              ) : !taskOn ? (
                <>
                  {(plainWorkspaceOpts.length > 0 || workspace) ? (
                    <>
                      <span className="neBarSep" aria-hidden="true" />
                      <div className="nePopoverWrap" ref={wsPopRef}>
                        <button
                          type="button"
                          className="neInlineWsBtn"
                          data-set={!selectedPlainWsIsNone}
                          data-open={wsPopOpen}
                          data-warn={selectedPlainWsUnregistered || undefined}
                          aria-haspopup="listbox"
                          aria-expanded={wsPopOpen}
                          title={
                            selectedPlainWsUnregistered
                              ? `${workspace}（尚未添加到 Antigravity Projects）`
                              : selectedPlainWsIsNone
                                ? '选择关联项目（可选）'
                                : workspace
                          }
                          disabled={saving}
                          onClick={() => setWsPopOpen((o) => !o)}
                        >
                          {selectedPlainWsUnregistered ? (
                            <AlertTriangle size={12} aria-hidden="true" className="neInlineWsIcon" />
                          ) : selectedPlainWsIsNone ? (
                            <FolderX size={12} aria-hidden="true" className="neInlineWsIcon" />
                          ) : (
                            <Folder size={12} aria-hidden="true" className="neInlineWsIcon" />
                          )}
                          <span className="neInlineWsLabel">{selectedPlainWsLabel}</span>
                          <ChevronDown size={12} aria-hidden="true" className="neInlineWsCaret" />
                        </button>
                        {wsPopPresence.mounted ? (
                          <div
                            className="nePopover neWsPopover"
                            data-state={wsPopPresence.state}
                            role="listbox"
                            aria-label="关联项目"
                          >
                            <div className="projectPopoverList">
                              <button
                                type="button"
                                role="option"
                                aria-selected={selectedPlainWsIsNone}
                                className="projectOption"
                                onClick={() => {
                                  if (!savingRef.current) {
                                    setWorkspace('');
                                    touchAutoSave();
                                  }
                                  setWsPopOpen(false);
                                }}
                              >
                                <FolderX size={13} aria-hidden="true" className="projectOptionIcon is-muted" />
                                <span className="projectOptionName">无关联项目</span>
                                <Check size={13} aria-hidden="true" className="projectOptionCheck" data-visible={selectedPlainWsIsNone} />
                              </button>
                              {plainWorkspaceOpts.length > 0 ? <div className="projectPopoverSep" role="separator" /> : null}
                              {plainWorkspaceOpts.map((opt) => {
                                const active = selectedPlainWsValue === opt.path;
                                return (
                                  <button
                                    key={opt.path}
                                    type="button"
                                    role="option"
                                    aria-selected={active}
                                    className="projectOption"
                                    title={opt.unregistered ? `${opt.path}（尚未添加到 Antigravity Projects）` : opt.path}
                                    onClick={() => {
                                      if (!savingRef.current) {
                                        setWorkspace(opt.path);
                                        touchAutoSave();
                                      }
                                      setWsPopOpen(false);
                                    }}
                                  >
                                    {opt.unregistered ? (
                                      <AlertTriangle size={13} aria-hidden="true" className="projectOptionIcon is-warn" />
                                    ) : (
                                      <Folder size={13} aria-hidden="true" className="projectOptionIcon" />
                                    )}
                                    <span className="projectOptionName">{opt.label}</span>
                                    {opt.unregistered ? <span className="projectOptionHint">未添加</span> : null}
                                    <Check size={13} aria-hidden="true" className="projectOptionCheck" data-visible={active} />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                  <span className="neBarSep" aria-hidden="true" />
                  <div
                    className="neInlineDueWrap"
                    data-set={Boolean(dueAt)}
                    data-tone={dueAt ? dueTone(dueAt, Date.now(), dueHasTime) : undefined}
                  >
                    <DatePicker
                      ariaLabel="截止日期"
                      value={dueAt}
                      valueMode="start-of-day"
                      optionalTime
                      hasTime={dueHasTime}
                      defaultTime={defaultReminderTime}
                      clearable
                      disabled={saving}
                      onChange={(next, ht) => {
                        if (savingRef.current) return;
                        const nextHasTime = Boolean(next && ht);
                        if ((next ?? null) !== (dueAt ?? null) || nextHasTime !== dueHasTime) {
                          setDueAt(next);
                          setDueHasTime(nextHasTime);
                          touchAutoSave();
                        }
                      }}
                      renderTrigger={({ ref, open: dpOpen, toggle }) => (
                        <button
                          ref={ref}
                          type="button"
                          className="neInlineDueBtn"
                          data-set={Boolean(dueAt)}
                          data-open={dpOpen}
                          aria-haspopup="dialog"
                          aria-expanded={dpOpen}
                          aria-label={dueAt ? `修改截止日期：${fmtDueTitle(dueAt, dueHasTime)}` : '设置截止日期'}
                          title={dueAt ? `截止 ${fmtDueTitle(dueAt, dueHasTime)}` : '设置截止日期（可选）'}
                          disabled={saving}
                          onClick={toggle}
                        >
                          <CalendarDays size={12} aria-hidden="true" className="neInlineDueIcon" />
                          <span className="neInlineWsLabel">
                            {dueAt ? fmtDueChip(dueAt, Date.now(), dueHasTime) : '截止日期'}
                          </span>
                        </button>
                      )}
                    />
                    {dueAt && !saving ? (
                      <button
                        type="button"
                        className="neInlineDueClear"
                        aria-label="清除截止日期"
                        title="清除截止日期"
                        onClick={() => {
                          if (savingRef.current) return;
                          setDueAt(null);
                          setDueHasTime(false);
                          touchAutoSave();
                        }}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>

            {errorMsg ? (
              <span role="alert" className="neStatusErr" title={errorMsg}>
                <AlertTriangle size={12} aria-hidden="true" />
                <span className="neStatusErrText">{errorMsg}</span>
                {autoState === 'error' && savedNote ? (
                  <button
                    type="button"
                    className="neRetryBtn"
                    disabled={saving}
                    onClick={() => void runAutoSave(true)}
                  >
                    重试
                  </button>
                ) : null}
              </span>
            ) : autoLabel ? (
              <span
                role={autoState === 'error' ? 'alert' : 'status'}
                className="neAutoStatus"
                data-auto={autoState}
                title={autoState === 'error' && autoErrorMsg ? `自动保存失败：${autoErrorMsg}` : autoTitle}
              >
                {autoState === 'pending' ? <span className="nePendingDot" aria-hidden="true" /> : null}
                {autoState === 'saving' ? <Loader2 size={12} className="spin" aria-hidden="true" /> : null}
                {autoState === 'saved' ? <Check size={12} aria-hidden="true" /> : null}
                {autoState === 'error' ? <AlertTriangle size={12} aria-hidden="true" /> : null}
                <span className="neAutoStatusText">
                  {autoState === 'error' && autoErrorMsg ? `${autoLabel}：${autoErrorMsg}` : autoLabel}
                </span>
                {autoState === 'error' ? (
                  <button
                    type="button"
                    className="neRetryBtn"
                    disabled={saving}
                    onClick={() => void runAutoSave(true)}
                  >
                    重试
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>

          <div className="neFootActions">
            <div className="neBridgeActions">
              {feedbackPresence.mounted && displayFeedback ? (
                <span
                  className="neBridgeFeedback"
                  data-state={feedbackPresence.state}
                  data-tone={displayFeedback.tone}
                  role="status"
                >
                  {displayFeedback.text}
                </span>
              ) : null}
              <button
                type="button"
                className="iconBtn"
                title={body.trim() ? '复制正文' : '复制标题'}
                aria-label={body.trim() ? '复制正文' : '复制标题'}
                data-copied={copyState === 'copied' || undefined}
                data-failed={copyState === 'failed' || undefined}
                onClick={() => void handleCopyEditorContent()}
              >
                {copyState === 'copied' ? (
                  <Check size={15} strokeWidth={2.5} aria-hidden="true" />
                ) : copyState === 'failed' ? (
                  <X size={15} strokeWidth={2.5} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
              </button>
              {canAttach ? (
                <button
                  type="button"
                  className="iconBtn"
                  title="插入到当前对话上下文"
                  aria-label="插入到当前对话上下文"
                  onClick={() => {
                    void bridge.attachContext?.(formatNoteForHost()).then(() => {
                      showBridgeFeedback('已插入上下文');
                    });
                  }}
                >
                  <Paperclip size={15} aria-hidden="true" />
                </button>
              ) : null}
              {canSendToChat ? (
                <button
                  type="button"
                  className="iconBtn"
                  title="发送到当前对话"
                  aria-label="发送到当前对话"
                  onClick={() => {
                    void bridge.sendToChat?.(formatNoteForHost()).then(() => {
                      showBridgeFeedback('已发送到对话');
                    });
                  }}
                >
                  <MessageSquarePlus size={15} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <button type="button" className="btn ghost" onClick={requestClose}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving}
              title="保存并关闭（Ctrl+Enter；只保存不关闭用 Ctrl+S）"
              onClick={() => void performSave(true)}
            >
              {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>

        {/* Hanging Pastel Color Ribbons */}
        <span role="group" aria-label="便签颜色" className="neRibbons">
          {COLOR_META.map((c) => {
            const active = color === c.id;
            return (
              <button
                key={c.id}
                type="button"
                className="neRibbon"
                title={`${c.label}色便签`}
                aria-label={`设为${c.label}色`}
                aria-pressed={active}
                style={{
                  height: active ? 28 : 18,
                  background: `linear-gradient(180deg, ${c.paper} 45%, transparent)`,
                }}
                onClick={() => {
                  if (savingRef.current) return;
                  setColor(c.id);
                  touchAutoSave();
                }}
              />
            );
          })}
        </span>
      </div>

      {/* Narrow-Screen Sheet Scrim (<= 820px) */}
      <div
        className="neSheetScrim"
        data-open={sheetWanted ? 'true' : 'false'}
        aria-hidden="true"
        onClick={() => setSheetOpen(false)}
      />

      {/* Right Slide-Out Task Sheet (Sibling of .nePaper so .nePaper stays strictly above seam) */}
      {taskPresence.mounted ? (
        <div
          className="neTaskSheetOuter"
          data-state={sheetState}
          onClick={(e) => e.stopPropagation()}
        >
          <TaskSheet
            open={sheetState === 'open'}
            actionBusy={actionBusy}
            runningLocked={runningLocked}
            taskStatus={taskStatus}
            workspace={workspace}
            workspaceError={workspaceError}
            dueAt={dueAt}
            dueHasTime={dueHasTime}
            defaultReminderTime={defaultReminderTime}
            modelValue={modelValue}
            defaultModel={defaultModel}
            schedule={schedule}
            run={savedNote?.lane?.run}
            projects={projects}
            models={models}
            bridge={editorBridge}
            savedNoteId={currentId}
            onStatusChange={(next) => {
              if (savingRef.current) return;
              setTaskStatus(next);
              touchAutoSave();
            }}
            onWorkspaceChange={(next) => {
              if (savingRef.current) return;
              setWorkspace(next);
              if (next.trim()) {
                setWorkspaceError(false);
                setErrorMsg(null);
              }
              touchAutoSave();
            }}
            onDueAtChange={(next, ht) => {
              if (savingRef.current) return;
              setDueAt(next);
              setDueHasTime(Boolean(next && ht));
              touchAutoSave();
            }}
            onModelChange={(next) => {
              if (savingRef.current) return;
              setModelValue(next);
              touchAutoSave();
            }}
            onRequestEnableSchedule={(draft) => {
              if (!savingRef.current) setPendingSchedule(draft);
            }}
            onScheduleChange={(next) => {
              if (savingRef.current) return;
              setSchedule(next);
              touchAutoSave();
            }}
            onCollapse={() => setSheetOpen(false)}
            onDispatch={onDispatch ? () => void handleDispatchFromSheet() : undefined}
            onResetTask={onResetTask ? handleResetFromSheet : undefined}
          />
        </div>
      ) : null}
    </div>

    {/* Schedule Confirmation Modal */}
    {confirmSchedule ? (
      <ConfirmDialog
        open={Boolean(pendingSchedule)}
        title="开启定时执行？"
        description={
          isNoWorkspace(workspace)
            ? '到点自动在无工作区（No Project）新开全局会话执行此便签；便签板关着也照跑。'
            : '到点自动在所选工作区新开会话执行此便签；便签板关着也照跑。'
        }
        accent={meta.ring}
        bullets={[
          `周期：${describeSchedule(confirmSchedule)}${(() => {
            const next = nextFireAt(confirmSchedule, Date.now());
            return next ? `，下次 ${fmtTime(next)}` : '（保存后按当前时刻计算）';
          })()}`,
          `有效期：${confirmSchedule.endAt === undefined ? '长期有效' : `至 ${fmtDate(confirmSchedule.endAt)}，到期自动停用`}`,
          `工作区：${
            !workspace.trim()
              ? '还没选（需选工作区或设为「无工作区」）'
              : isNoWorkspace(workspace)
                ? '无工作区（No Project）'
                : isWorkspaceRegistered(projects, workspace)
                  ? workspace.trim()
                  : `${workspace.trim()}（尚未添加到 Antigravity，到点将无法派发）`
          }`,
          '提示词 = 便签正文；卡片位于「待规划 / 已完成 / 已失败」时不会触发，移回「待办」即恢复',
          '连续失败 3 次自动停用；单次执行超过 30 分钟未收尾按失败处理',
        ]}
        confirmLabel="开启定时"
        onConfirm={() => {
          setSchedule({ ...confirmSchedule, enabled: true });
          setPendingSchedule(undefined);
          touchAutoSave();
        }}
        onCancel={() => setPendingSchedule(undefined)}
      />
    ) : null}

    {/* Dirty Close 3-Action Confirmation Modal */}
    <ConfirmDialog
      open={dirtyConfirmOpen}
      title="便签有改动"
      description={
        effectiveMode === 'edit'
          ? '这次改动还没保存。保存后关闭，还是丢掉它？'
          : '这张便签还没创建。保存后关闭，还是丢掉刚写的内容？'
      }
      accent={meta.ring}
      confirmLabel="保存并关闭"
      extraLabel="放弃改动"
      cancelLabel="继续编辑"
      onConfirm={() => {
        setDirtyConfirmOpen(false);
        void performSave(true);
      }}
      onExtra={() => {
        setDirtyConfirmOpen(false);
        clearAutoTimer();
        autoQueuedRef.current = false;
        closedRef.current = true;
        onClose();
      }}
      onCancel={() => setDirtyConfirmOpen(false)}
    />

    {/* Live Running Task Reset Confirmation Modal */}
    <ConfirmDialog
      open={resetConfirmOpen}
      title="重置进行中的任务？"
      description="将释放看板执行租约并将此任务移回「待办」（不会中止宿主中已发起的后台会话）。"
      accent={meta.ring}
      confirmLabel="确认重置"
      cancelLabel="取消"
      danger
      onConfirm={() => {
        setResetConfirmOpen(false);
        void executeResetFromSheet();
      }}
      onCancel={() => setResetConfirmOpen(false)}
    />

    {/* Unified Image Lightbox (shared by NoteEditor & LaneRunBlock) */}
    <ImageLightbox
      session={lightboxSession}
      getAsset={bridge.getAsset}
      onClose={() => setLightboxSession(null)}
    />
  </div>
  );
}

export function EditorPageDialog(props: EditorPageDialogProps) {
  const { open, mode, note, initialDraft } = props;
  const { mounted, state } = usePresence(open, 200);
  const openCountRef = useRef(0);
  const prevOpenRef = useRef(false);
  const sessionKeyRef = useRef('');
  if (open && !prevOpenRef.current) {
    openCountRef.current += 1;
  }
  if (open || !sessionKeyRef.current) {
    sessionKeyRef.current = `${mode}:${note?.id ?? 'new'}:${initialDraft?.taskStatus ?? ''}:${openCountRef.current}`;
  }
  prevOpenRef.current = open;

  if (!mounted) return null;

  return <EditorSession key={sessionKeyRef.current} {...props} overlayState={state} />;
}
