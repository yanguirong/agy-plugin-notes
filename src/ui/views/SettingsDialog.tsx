import type {
  AgyModelOption,
  DshDetectResult,
  NotesPublicSettings,
  UpdateInstallState,
  UpdateNotice,
  WebdavSnapshotItem,
  WebdavStatus,
} from '../../shared/types';
import { DEFAULT_NOTE_TITLE, PLUGIN_DISPLAY_NAME, PLUGIN_VERSION } from '../../shared/constants';
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Download,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Wifi,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TimePicker } from '../components/DateTimePicker';
import { closeTopFloatingPicker } from '../components/FloatingPopover';
import { fmtFull, folderNameOf } from '../components/format';
import { ModelPicker } from '../components/ModelPicker';
import { useDialogFocus, usePresence } from '../components/motion';
import { HOST_DEFAULT_MODEL_LABEL } from '../components/tokens';
import {
  INSTALL_PROGRESS_LABELS,
  compareSemver,
  hasPendingUpdateNotice,
  isInstallInFlight,
  isValidHttpsUrl,
  RELOAD_FALLBACK_HINT,
  renderReleaseNotesMarkdown,
  type ServerReloadState,
} from '../components/updateFormat';
import type { BoardApi } from '../components/useBoard';
import { errorText } from '../components/useBoard';
import { ConfirmDialog } from '../editor/ConfirmDialog';
import { bridge } from '../mcp-bridge';

type Tab = 'general' | 'webdav' | 'about';
type TabDir = 'forward' | 'backward' | 'none';

const TAB_ORDER: Record<Tab, number> = { general: 0, webdav: 1, about: 2 };

export interface SettingsDialogProps {
  open: boolean;
  settings: NotesPublicSettings;
  webdavStatus: WebdavStatus | null;
  models: AgyModelOption[];
  dsh: DshDetectResult | null;
  updateNotice: UpdateNotice | null;
  updateInstall: UpdateInstallState;
  serverReload: ServerReloadState;
  hasRunningTasks: boolean;
  initialTab?: Tab;
  expandNotesOnOpen?: boolean;
  api: BoardApi;
  onClose(): void;
  onToast(msg: string, tone?: 'ok' | 'err'): void;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(n) || min));

function normalizeSnapList(raw: any): WebdavSnapshotItem[] {
  const arr = Array.isArray(raw) ? raw : raw?.snapshots ?? raw?.items ?? [];
  return arr
    .map((item: any) => (typeof item === 'string' ? { name: item } : item))
    .filter((item: any): item is WebdavSnapshotItem => Boolean(item?.name));
}

export function SettingsDialog({
  open,
  settings,
  webdavStatus,
  models,
  dsh,
  updateNotice,
  updateInstall,
  serverReload,
  hasRunningTasks,
  initialTab = 'general',
  expandNotesOnOpen = false,
  api,
  onClose,
  onToast,
}: SettingsDialogProps) {
  const { mounted, state } = usePresence(open, 200);
  const [tab, setTab] = useState<Tab>('general');
  const [tabDir, setTabDir] = useState<TabDir>('none');

  // General form
  const [defaultTitle, setDefaultTitle] = useState(settings.defaultTitle);
  const [defaultModel, setDefaultModel] = useState(settings.defaultModel);
  const [inAppReminder, setInAppReminder] = useState(settings.dueReminder.inAppEnabled);
  const [desktopReminder, setDesktopReminder] = useState(settings.dueReminder.desktopEnabled);
  const [reminderTime, setReminderTime] = useState(settings.dueReminder.defaultTime);
  const [testingNotify, setTestingNotify] = useState(false);
  const [savingGeneral, setSavingGeneral] = useState(false);

  // About / updates
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [savingAutoToggle, setSavingAutoToggle] = useState(false);

  // DSH import
  const [detecting, setDetecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const lastImportNoteRef = useRef<{ tone: 'ok' | 'err'; text: string } | null>(null);
  if (importNote) lastImportNoteRef.current = importNote;
  const importMsgPresence = usePresence(Boolean(importNote), 180);

  // WebDAV form
  const [enabled, setEnabled] = useState(settings.webdav.enabled);
  const [url, setUrl] = useState(settings.webdav.url);
  const [path, setPath] = useState(settings.webdav.path);
  const [username, setUsername] = useState(settings.webdav.username);
  const [password, setPassword] = useState('');
  const [intervalMin, setIntervalMin] = useState(settings.webdav.intervalMin);
  const [keep, setKeep] = useState(settings.webdav.keep);

  const [testing, setTesting] = useState(false);
  const [savingAction, setSavingAction] = useState<'save' | 'backup' | null>(null);
  const [davMsg, setDavMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const lastDavMsgRef = useRef<{ tone: 'ok' | 'err'; text: string } | null>(null);
  if (davMsg) lastDavMsgRef.current = davMsg;
  const davMsgPresence = usePresence(Boolean(davMsg), 180);

  // Restore drawer
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [loadingSnaps, setLoadingSnaps] = useState(false);
  const [snaps, setSnaps] = useState<WebdavSnapshotItem[]>([]);
  const [picked, setPicked] = useState('');
  const [armed, setArmed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const restorePresence = usePresence(restoreOpen, 240);
  const armedPresence = usePresence(armed, 180);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, open);

  const prevOpenRef = useRef(false);
  const downOnBackdrop = useRef(false);
  const segTabsRef = useRef<HTMLDivElement | null>(null);
  const genBtnRef = useRef<HTMLButtonElement | null>(null);
  const davBtnRef = useRef<HTMLButtonElement | null>(null);
  const aboutBtnRef = useRef<HTMLButtonElement | null>(null);

  const generalDirty =
    (defaultTitle.trim() || DEFAULT_NOTE_TITLE) !== (settings.defaultTitle.trim() || DEFAULT_NOTE_TITLE) ||
    defaultModel !== settings.defaultModel ||
    inAppReminder !== settings.dueReminder.inAppEnabled ||
    desktopReminder !== settings.dueReminder.desktopEnabled ||
    reminderTime !== settings.dueReminder.defaultTime;
  const webdavDirty =
    enabled !== settings.webdav.enabled ||
    url.trim() !== settings.webdav.url.trim() ||
    path.trim() !== settings.webdav.path.trim() ||
    username.trim() !== settings.webdav.username.trim() ||
    password !== '' ||
    clamp(intervalMin, 1, 1440) !== settings.webdav.intervalMin ||
    clamp(keep, 1, 99) !== settings.webdav.keep;
  const isDirty = generalDirty || webdavDirty;

  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const requestClose = () => {
    if (isDirtyRef.current) {
      setDirtyConfirmOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) {
      if (!open) setDirtyConfirmOpen(false);
      return;
    }
    setDefaultTitle(settings.defaultTitle);
    setDefaultModel(settings.defaultModel);
    setInAppReminder(settings.dueReminder.inAppEnabled);
    setDesktopReminder(settings.dueReminder.desktopEnabled);
    setReminderTime(settings.dueReminder.defaultTime);
    setEnabled(settings.webdav.enabled);
    setUrl(settings.webdav.url);
    setPath(settings.webdav.path);
    setUsername(settings.webdav.username);
    setPassword('');
    setIntervalMin(settings.webdav.intervalMin);
    setKeep(settings.webdav.keep);
    setDavMsg(null);
    setImportNote(null);
    setRestoreOpen(false);
    setArmed(false);
    setDirtyConfirmOpen(false);
    setTab(initialTab);
    setNotesExpanded(expandNotesOnOpen);
    setTabDir('none');
  }, [open, settings, initialTab, expandNotesOnOpen]);

  useEffect(() => {
    if (!open || dirtyConfirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (closeTopFloatingPicker(e)) return;
        if (isDirtyRef.current) setDirtyConfirmOpen(true);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, dirtyConfirmOpen, onClose]);

  const aboutHasUpdate = hasPendingUpdateNotice(updateNotice);

  useLayoutEffect(() => {
    const wrap = segTabsRef.current;
    const btn =
      tab === 'general' ? genBtnRef.current : tab === 'webdav' ? davBtnRef.current : aboutBtnRef.current;
    if (!wrap || !btn) return;
    const update = () => {
      wrap.style.setProperty('--seg-x', `${btn.offsetLeft}px`);
      wrap.style.setProperty('--seg-w', `${btn.offsetWidth}px`);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [tab, mounted, generalDirty, webdavDirty, aboutHasUpdate]);

  if (!mounted) return null;

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setTabDir(TAB_ORDER[next] > TAB_ORDER[tab] ? 'forward' : 'backward');
    setTab(next);
  };

  const runCheckUpdate = async () => {
    if (checkingUpdate || isInstallInFlight(updateInstall) || serverReload.phase === 'reloading') return;
    setCheckingUpdate(true);
    try {
      await api.checkUpdates({ force: true, auto: false });
    } catch (e) {
      onToast(errorText(e), 'err');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const runInstallUpdate = async () => {
    if (
      checkingUpdate ||
      isInstallInFlight(updateInstall) ||
      serverReload.phase === 'reloading' ||
      !updateNotice?.canInstall ||
      !updateNotice.version
    ) {
      return;
    }
    try {
      await api.installUpdate(updateNotice.version, { auto: false });
    } catch (e) {
      onToast(errorText(e), 'err');
    }
  };

  const runReloadServer = () => {
    if (!checkingUpdate && !isInstallInFlight(updateInstall) && serverReload.phase !== 'reloading' && !hasRunningTasks && !isDirty) {
      void api.reloadServer();
    }
  };

  const toggleUpdateSetting = async (key: 'autoCheckUpdates' | 'autoInstallUpdates', value: boolean) => {
    if (savingAutoToggle) return;
    setSavingAutoToggle(true);
    try {
      await api.updateSettings({ [key]: value });
      if (key === 'autoCheckUpdates' && value) {
        void api.checkUpdates({ force: false, auto: true }).catch(() => undefined);
      }
    } catch (e) {
      onToast(errorText(e), 'err');
    } finally {
      setSavingAutoToggle(false);
    }
  };

  const webdavPatch = () => {
    const w: Record<string, unknown> = {
      enabled,
      url: url.trim(),
      path: path.trim(),
      username: username.trim(),
      intervalMin: clamp(intervalMin, 1, 1440),
      keep: clamp(keep, 1, 99),
    };
    if (password) w.password = password;
    return w;
  };

  const saveGeneral = async () => {
    setSavingGeneral(true);
    try {
      const nextTitle = defaultTitle.trim() || DEFAULT_NOTE_TITLE;
      await api.updateSettings({
        defaultTitle: nextTitle,
        defaultModel,
        dueReminder: {
          inAppEnabled: inAppReminder,
          desktopEnabled: desktopReminder,
          defaultTime: reminderTime,
        },
      });
      setDefaultTitle(nextTitle);
      onToast('基础设置已保存');
    } catch (e) {
      onToast(errorText(e), 'err');
    } finally {
      setSavingGeneral(false);
    }
  };

  const runTestDesktopNotify = async () => {
    if (testingNotify) return;
    setTestingNotify(true);
    try {
      await api.testDesktopNotification();
      onToast('已发送系统桌面测试通知');
    } catch (e) {
      onToast(errorText(e), 'err');
    } finally {
      setTestingNotify(false);
    }
  };

  const runDetect = async () => {
    setDetecting(true);
    setImportNote(null);
    try {
      await api.detectDsh();
    } catch (e) {
      setImportNote({ tone: 'err', text: errorText(e) });
    } finally {
      setDetecting(false);
    }
  };

  const runImport = async () => {
    setImporting(true);
    setImportNote(null);
    try {
      const r = await api.importDsh();
      const unmatched = r.unmatchedWorkspaces ?? [];
      const unmatchedHint =
        unmatched.length > 0
          ? `；${unmatched.slice(0, 2).map(folderNameOf).join('、')}${unmatched.length > 2 ? ` 等 ${unmatched.length} 个工作区` : ''} 尚未添加到 Antigravity Projects`
          : '';
      const msg = `已导入 ${r.imported} 条，更新 ${r.updated} 条，复制 ${r.copiedAssets} 个附件${unmatchedHint}`;
      setImportNote({ tone: 'ok', text: msg });
      onToast(msg);
    } catch (e) {
      setImportNote({ tone: 'err', text: errorText(e) });
    } finally {
      setImporting(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setDavMsg(null);
    try {
      const r = await bridge.rpc<any>('webdav_test', { webdav: webdavPatch() });
      const count = typeof r?.snapshotCount === 'number' ? `（远端 ${r.snapshotCount} 份快照）` : '';
      setDavMsg({ tone: 'ok', text: `连接成功${count}` });
    } catch (e) {
      setDavMsg({ tone: 'err', text: errorText(e) });
    } finally {
      setTesting(false);
    }
  };

  const saveWebdav = async (andBackup: boolean) => {
    setSavingAction(andBackup && enabled ? 'backup' : 'save');
    setDavMsg(null);
    try {
      await api.updateSettings({ webdav: webdavPatch() });
      setPassword('');
      if (andBackup && enabled) {
        const b = await bridge.rpc<any>('webdav_backup');
        const name = b?.fileName ?? b?.name ?? '';
        const text = name ? `已备份：${name}` : '备份完成';
        setDavMsg({ tone: 'ok', text });
        onToast(text);
        await api.reload();
      } else {
        setDavMsg({ tone: 'ok', text: 'WebDAV 配置已保存' });
        onToast('WebDAV 配置已保存');
      }
    } catch (e) {
      setDavMsg({ tone: 'err', text: errorText(e) });
    } finally {
      setSavingAction(null);
    }
  };

  const openRestore = async () => {
    if (restoreOpen) {
      setRestoreOpen(false);
      setArmed(false);
      return;
    }
    setRestoreOpen(true);
    setArmed(false);
    setLoadingSnaps(true);
    setDavMsg(null);
    try {
      const r = await bridge.rpc<any>('webdav_list', { webdav: webdavPatch() });
      const list = normalizeSnapList(r);
      setSnaps(list);
      setPicked(list[0]?.name ?? '');
    } catch (e) {
      setDavMsg({ tone: 'err', text: errorText(e) });
      setSnaps([]);
    } finally {
      setLoadingSnaps(false);
    }
  };

  const confirmRestore = async () => {
    if (!picked) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setRestoring(true);
    setDavMsg(null);
    try {
      await bridge.rpc('webdav_restore', { target: picked, webdav: webdavPatch() });
      await api.reload();
      setArmed(false);
      setRestoreOpen(false);
      setDavMsg({ tone: 'ok', text: `已恢复快照：${picked}` });
      onToast(`已恢复快照：${picked}`);
    } catch (e) {
      setDavMsg({ tone: 'err', text: errorText(e) });
    } finally {
      setRestoring(false);
    }
  };

  const titleOverridden = defaultTitle.trim() !== '' && defaultTitle.trim() !== DEFAULT_NOTE_TITLE;
  const displayImportNote = importNote ?? lastImportNoteRef.current;
  const displayDavMsg = davMsg ?? lastDavMsgRef.current;
  const savingDav = savingAction !== null;

  const currentVersion = updateNotice?.currentVersion || PLUGIN_VERSION;
  const githubUrl = updateNotice?.githubUrl || '';
  const staleCompleted =
    updateInstall.status === 'completed' &&
    Boolean(updateInstall.version) &&
    (compareSemver(currentVersion, updateInstall.version!) ?? -1) >= 0;
  const effectiveInstall: UpdateInstallState = staleCompleted ? { status: 'idle' } : updateInstall;
  const installing = isInstallInFlight(effectiveInstall);
  const hasInstallStatus = effectiveInstall.status !== 'idle';
  const isAvailable = updateNotice?.status === 'available';
  const reloadPhase = serverReload.phase;
  const reloadingServer = reloadPhase === 'reloading';
  const reloadBlockedReason = hasRunningTasks
    ? '当前有进行中的任务，请等待完成后再重载'
    : isDirty
      ? '有未保存的设置，请先保存或放弃修改后再重载'
      : '';
  const showReloadStatus = reloadPhase !== 'idle';

  const checkStatusMessages: Record<string, string> = {
    unconfigured: '尚未配置 GitHub 仓库地址',
    'invalid-config': 'GitHub 仓库地址格式无效',
    'no-release': '仓库暂未发布正式版本',
    current: '已是最新版本',
    available: `发现新版本 v${updateNotice?.version || ''}`,
    'rate-limited': 'GitHub 请求过于频繁，请稍后再试',
    'unsupported-release': '当前最新版本为草稿或预发布版',
    error: '检查失败，请稍后重试',
  };

  const displayCheckStatus = updateNotice?.checkStatus || updateNotice?.status || 'idle';
  const showAboutStatusLine =
    showReloadStatus || hasInstallStatus || (updateNotice && displayCheckStatus !== 'idle' && displayCheckStatus !== 'current');
  const aboutStatusTone = showReloadStatus
    ? reloadPhase === 'reloaded' ? 'ok' : reloadPhase === 'failed' ? 'err' : undefined
    : effectiveInstall.status === 'completed'
      ? reloadBlockedReason ? undefined : 'ok'
      : effectiveInstall.status === 'failed' ||
          effectiveInstall.status === 'rolled-back' ||
          (!hasInstallStatus && !['available', 'current', 'idle'].includes(displayCheckStatus))
        ? 'err'
        : undefined;
  const aboutStatusText = showReloadStatus
    ? reloadPhase === 'reloading'
      ? '正在重启智能便签后端服务并验证新版本生效…'
      : serverReload.message || ''
    : hasInstallStatus
      ? effectiveInstall.status === 'completed'
        ? reloadBlockedReason
          ? `更新已安装（${reloadBlockedReason}）`
          : effectiveInstall.metadataChanged
            ? `更新已安装，点击「立即重载服务」生效后端；本次含插件元数据变更，完全刷新${RELOAD_FALLBACK_HINT}`
            : INSTALL_PROGRESS_LABELS.completed
        : `${INSTALL_PROGRESS_LABELS[effectiveInstall.status] || '更新处理中'}${
            (effectiveInstall.status === 'failed' || effectiveInstall.status === 'rolled-back') && effectiveInstall.error
              ? `（${effectiveInstall.error}）`
              : ''
          }`
      : checkStatusMessages[displayCheckStatus] || checkStatusMessages.error;

  return (
    <>
      <div
        className="overlay"
        data-state={state}
        role="dialog"
        aria-modal="true"
        aria-label="便签设置"
        onPointerDown={(e) => {
          downOnBackdrop.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (downOnBackdrop.current && e.target === e.currentTarget) requestClose();
          downOnBackdrop.current = false;
        }}
      >
        <div ref={dialogRef} className="dialog" onClick={(e) => e.stopPropagation()}>
          <header className="dialogHead">
            <h2>设置</h2>
            <div className="segTabs" role="tablist" ref={segTabsRef}>
              <div className="segIndicator" aria-hidden="true" />
              <button
                ref={genBtnRef}
                type="button"
                role="tab"
                aria-selected={tab === 'general'}
                title={generalDirty ? '基础设置尚未保存' : undefined}
                onClick={() => switchTab('general')}
              >
                基础
                {generalDirty ? <span className="tabDirtyDot" aria-label="未保存" /> : null}
              </button>
              <button
                ref={davBtnRef}
                type="button"
                role="tab"
                aria-selected={tab === 'webdav'}
                title={webdavDirty ? 'WebDAV 设置尚未保存' : undefined}
                onClick={() => switchTab('webdav')}
              >
                WebDAV 备份
                {webdavDirty ? <span className="tabDirtyDot" aria-label="未保存" /> : null}
              </button>
              <button
                ref={aboutBtnRef}
                type="button"
                role="tab"
                aria-selected={tab === 'about'}
                title={aboutHasUpdate ? `发现新版本 v${updateNotice?.version}` : undefined}
                onClick={() => switchTab('about')}
              >
                关于
                {aboutHasUpdate ? (
                  <span className="tabUpdateDot" aria-label="有可用更新" />
                ) : null}
              </button>
            </div>
            <div className="spacer" />
            <button type="button" className="iconBtn" aria-label="关闭" onClick={requestClose}>
              <X size={16} />
            </button>
          </header>

        <div className="dialogBody">
          {tab === 'general' ? (
            <div className="form settingsPane" key="general" data-dir={tabDir}>
              <div className="formGrid">
                <div className="formRow">
                  <label htmlFor="s-def-title">
                    默认标题
                    {titleOverridden ? <span className="pill">已覆盖</span> : null}
                  </label>
                  <input
                    id="s-def-title"
                    className="field"
                    value={defaultTitle}
                    placeholder={DEFAULT_NOTE_TITLE}
                    onChange={(e) => setDefaultTitle(e.target.value)}
                  />
                </div>
                <div className="formRow">
                  <label htmlFor="s-def-model">默认派发模型</label>
                  <ModelPicker
                    id="s-def-model"
                    size="md"
                    ariaLabel="默认派发模型"
                    title="新建或未单独指定模型的任务将使用此模型；选择「跟随宿主默认」时由 Antigravity 宿主决定"
                    value={defaultModel}
                    models={models}
                    defaultOptionLabel={HOST_DEFAULT_MODEL_LABEL}
                    onChange={(next) => setDefaultModel(next)}
                  />
                </div>
              </div>

              <section className="sectionCard" aria-label="到期提醒">
                <header className="sectionHead">
                  <BellRing size={15} style={{ color: 'var(--label-2)' }} aria-hidden="true" />
                  <h3>到期提醒</h3>
                </header>

                <div className="reminderSettingList">
                  <div className="reminderSettingRow">
                    <div className="reminderSettingInfo">
                      <span className="reminderSettingTitle">应用内右下角浮卡</span>
                      <span className="reminderSettingDesc">打开面板时集中展示当日到期与逾期项，支持稍后 1 小时或今日忽略</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={inAppReminder}
                      aria-label="开启应用内右下角到期提醒"
                      className="switch"
                      onClick={() => setInAppReminder((v) => !v)}
                    />
                  </div>

                  <div className="reminderSettingRow">
                    <div className="reminderSettingInfo">
                      <span className="reminderSettingTitle">系统原生桌面通知</span>
                      <span className="reminderSettingDesc">离开便签面板或切出 Antigravity 时自动推送桌面通知（应用内浮卡可见时不重复弹窗）</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={desktopReminder}
                      aria-label="开启系统原生桌面通知"
                      className="switch"
                      onClick={() => setDesktopReminder((v) => !v)}
                    />
                  </div>

                  <div className="reminderSettingRow">
                    <div className="reminderSettingInfo">
                      <span className="reminderSettingTitle">默认提醒时刻</span>
                      <span className="reminderSettingDesc">未单独设置具体时分的截止日期（及跨天逾期续报）在此时间点触发</span>
                    </div>
                    <div className="reminderTimePickerWrap">
                      <TimePicker
                        ariaLabel="默认提醒时刻"
                        value={reminderTime}
                        onChange={(next) => setReminderTime(next)}
                      />
                    </div>
                  </div>
                </div>

                <div className="reminderTestRow">
                  <button
                    type="button"
                    className="btn sm"
                    disabled={testingNotify}
                    onClick={() => void runTestDesktopNotify()}
                  >
                    {testingNotify ? (
                      <Loader2 size={13} className="spin" aria-hidden="true" />
                    ) : (
                      <BellRing size={13} aria-hidden="true" />
                    )}
                    {testingNotify ? '发送中…' : '发送测试通知'}
                  </button>
                  <small className="reminderTestHint">
                    若未弹出，请检查系统通知权限或专注助手（免打扰）设置
                  </small>
                </div>
              </section>

              <section className="sectionCard" aria-label="从 DSH (DeepSeek Harness) 导入便签">
                <header className="sectionHead">
                  <h3>从 DSH (DeepSeek Harness) 导入便签</h3>
                  <div className="spacer" />
                  <button
                    type="button"
                    className="iconBtn sm"
                    title="重新检测 ~/.dsh"
                    aria-label="重新检测 DSH"
                    disabled={detecting}
                    onClick={runDetect}
                  >
                    <RefreshCw size={13} className={detecting ? 'spin' : undefined} />
                  </button>
                </header>

                {dsh ? (
                  <>
                    <div className="statRow">
                      <div className="stat">
                        <b>{dsh.noteCount}</b>
                        <span>检测到便签</span>
                      </div>
                      <div className="stat">
                        <b>{dsh.assetCount}</b>
                        <span>附件资源</span>
                      </div>
                      {dsh.alreadyImportedCount > 0 ? (
                        <div className="stat">
                          <b>{dsh.alreadyImportedCount}</b>
                          <span>已导入</span>
                        </div>
                      ) : null}
                    </div>
                    {dsh.dshHome ? (
                      <div className="mono" title={dsh.dshHome}>
                        {dsh.dshHome}
                      </div>
                    ) : null}
                    {importMsgPresence.mounted && displayImportNote ? (
                      <div className="sCollapse" data-open={importMsgPresence.state === 'open'}>
                        <div>
                          <div className="statusLine" data-tone={displayImportNote.tone}>
                            {displayImportNote.tone === 'ok' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                            <span>{displayImportNote.text}</span>
                          </div>
                        </div>
                      </div>
                    ) : null}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className="btn importCta"
                        disabled={!dsh.available || dsh.noteCount === 0 || importing}
                        onClick={runImport}
                      >
                        <Download size={14} className={importing ? 'spin' : undefined} />
                        {importing
                          ? '正在导入…'
                          : dsh.available && dsh.noteCount > 0
                            ? `一键导入（${dsh.noteCount} 条）`
                            : '未检测到 DSH 便签'}
                      </button>
                      {settings.dshImportedAt ? (
                        <small style={{ color: 'var(--label-3)', marginLeft: 'auto' }}>
                          上次导入 {fmtFull(settings.dshImportedAt)}
                        </small>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <div className="statusLine">正在检测…</div>
                )}
              </section>
            </div>
          ) : tab === 'webdav' ? (
            <div className="form settingsPane" key="webdav" data-dir={tabDir}>
              <section className="sectionCard">
                <header className="sectionHead">
                  <Cloud size={15} style={{ color: 'var(--label-2)' }} />
                  <h3>自动同步备份</h3>
                  <div className="spacer" />
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label="启用 WebDAV 备份"
                    className="switch"
                    onClick={() => setEnabled((v) => !v)}
                  />
                </header>

                <div className="formGrid">
                  <div className="formRow">
                    <label htmlFor="wd-url">服务器地址</label>
                    <input
                      id="wd-url"
                      className="field"
                      value={url}
                      placeholder="https://dav.example.com/dav/"
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </div>
                  <div className="formRow">
                    <label htmlFor="wd-path">远端目录</label>
                    <input
                      id="wd-path"
                      className="field"
                      value={path}
                      placeholder="agy/notes/"
                      onChange={(e) => setPath(e.target.value)}
                    />
                  </div>
                  <div className="formRow">
                    <label htmlFor="wd-user">账号</label>
                    <input id="wd-user" className="field" value={username} onChange={(e) => setUsername(e.target.value)} />
                  </div>
                  <div className="formRow">
                    <label htmlFor="wd-pass">应用密码</label>
                    <input
                      id="wd-pass"
                      type="password"
                      className="field"
                      value={password}
                      placeholder={settings.webdav.hasPassword ? '已保存（留空保留原密码）' : ''}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <div className="formRow">
                    <label htmlFor="wd-int">检查间隔（分钟）</label>
                    <input
                      id="wd-int"
                      type="number"
                      min={1}
                      max={1440}
                      className="field"
                      value={intervalMin}
                      onChange={(e) => setIntervalMin(Number(e.target.value))}
                    />
                  </div>
                  <div className="formRow">
                    <label htmlFor="wd-keep">保留份数</label>
                    <input
                      id="wd-keep"
                      type="number"
                      min={1}
                      max={99}
                      className="field"
                      value={keep}
                      onChange={(e) => setKeep(Number(e.target.value))}
                    />
                  </div>
                </div>

                {webdavStatus && (webdavStatus.lastBackupAt || webdavStatus.lastBackupError || webdavStatus.lastRestoreAt) ? (
                  <div style={{ display: 'grid', gap: 4 }}>
                    {webdavStatus.lastBackupAt ? (
                      <div className="statusLine">
                        <span>
                          上次备份 {fmtFull(webdavStatus.lastBackupAt)}
                          {webdavStatus.lastBackupName ? ` · ${webdavStatus.lastBackupName}` : ''}
                        </span>
                      </div>
                    ) : null}
                    {webdavStatus.lastBackupError ? (
                      <div className="statusLine" data-tone="err">
                        <AlertTriangle size={13} />
                        <span>{webdavStatus.lastBackupError}</span>
                      </div>
                    ) : null}
                    {webdavStatus.lastRestoreAt ? (
                      <div className="statusLine">
                        <span>
                          最近恢复 {fmtFull(webdavStatus.lastRestoreAt)}
                          {webdavStatus.lastRestoreName ? ` · ${webdavStatus.lastRestoreName}` : ''}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {davMsgPresence.mounted && displayDavMsg ? (
                <div className="sCollapse" data-open={davMsgPresence.state === 'open'}>
                  <div>
                    <div className="statusLine" data-tone={displayDavMsg.tone}>
                      {displayDavMsg.tone === 'ok' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                      <span>{displayDavMsg.text}</span>
                    </div>
                  </div>
                </div>
              ) : null}

              {restorePresence.mounted ? (
                <div className="sCollapse" data-open={restorePresence.state === 'open'}>
                  <div>
                    <section className="sectionCard" aria-label="从云端快照恢复">
                      <header className="sectionHead">
                        <h3>选择快照</h3>
                        <div className="spacer" />
                        <button
                          type="button"
                          className="iconBtn sm"
                          aria-label="关闭恢复列表"
                          onClick={() => {
                            setRestoreOpen(false);
                            setArmed(false);
                          }}
                        >
                          <X size={13} />
                        </button>
                      </header>
                      {loadingSnaps ? (
                        <div className="statusLine">
                          <Loader2 size={13} className="spin" />
                          <span>加载快照列表…</span>
                        </div>
                      ) : snaps.length === 0 ? (
                        <div className="statusLine">远端暂无快照</div>
                      ) : (
                        <>
                          <div className="snapList" role="listbox" aria-label="云端快照">
                            {snaps.map((s) => (
                              <button
                                key={s.name}
                                type="button"
                                role="option"
                                aria-selected={picked === s.name}
                                className="snapRow"
                                onClick={() => {
                                  setPicked(s.name);
                                  setArmed(false);
                                }}
                              >
                                <span className="radio" />
                                <span>{s.name}</span>
                              </button>
                            ))}
                          </div>
                          {armedPresence.mounted ? (
                            <div className="sCollapse" data-open={armedPresence.state === 'open'}>
                              <div>
                                <div className="dangerNote" role="alert">
                                  <AlertTriangle size={15} style={{ flex: 'none', marginTop: 1 }} />
                                  <span>恢复将整体覆盖当前便签（引擎会先自动备份当前状态）；仅选中的那份生效。</span>
                                </div>
                              </div>
                            </div>
                          ) : null}
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                            {armed ? (
                              <button type="button" className="btn ghost" onClick={() => setArmed(false)}>
                                取消
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className={armed ? 'btn dangerSolid' : 'btn'}
                              disabled={!picked || restoring}
                              onClick={confirmRestore}
                            >
                              {restoring ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />}
                              {restoring ? '恢复中…' : armed ? '再次点击确认恢复' : '恢复所选快照'}
                            </button>
                          </div>
                        </>
                      )}
                    </section>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="form settingsPane" key="about" data-dir={tabDir}>
              <section className="sectionCard" aria-label="版本与更新">
                <div className="aboutHeadRow">
                  <div className="aboutIdentity">
                    {isValidHttpsUrl(githubUrl) ? (
                      <button
                        type="button"
                        className="aboutLinkTitle"
                        title="在 GitHub 查看项目"
                        onClick={() => void bridge.openExternal(githubUrl)}
                      >
                        <span>{PLUGIN_DISPLAY_NAME}</span>
                        <ExternalLink size={13} aria-hidden="true" />
                      </button>
                    ) : (
                      <strong className="aboutTitleText">{PLUGIN_DISPLAY_NAME}</strong>
                    )}
                    <span className="pill">v{currentVersion}</span>
                  </div>
                  <div className="spacer" />
                  <div className="aboutActions">
                    {reloadingServer ? (
                      <button type="button" className="btn sm primary" disabled>
                        <Loader2 size={13} className="spin" aria-hidden="true" />
                        <span>正在重载服务…</span>
                      </button>
                    ) : installing ? (
                      <button type="button" className="btn sm primary" disabled>
                        <Loader2 size={13} className="spin" aria-hidden="true" />
                        <span>{INSTALL_PROGRESS_LABELS[effectiveInstall.status] || '正在更新…'}</span>
                      </button>
                    ) : effectiveInstall.status === 'completed' ? (
                      <button
                        type="button"
                        className="btn sm primary"
                        disabled={Boolean(reloadBlockedReason)}
                        title={reloadBlockedReason || '立即重载智能便签 MCP 后端服务'}
                        onClick={() => void runReloadServer()}
                      >
                        <RefreshCw size={13} aria-hidden="true" />
                        <span>{reloadPhase === 'failed' ? '重试重载' : '立即重载服务'}</span>
                      </button>
                    ) : isAvailable ? (
                      updateNotice?.canInstall ? (
                        <button
                          type="button"
                          className="btn sm primary"
                          disabled={checkingUpdate}
                          onClick={() => void runInstallUpdate()}
                        >
                          {effectiveInstall.status === 'failed' || effectiveInstall.status === 'rolled-back' ? (
                            <RefreshCw size={13} aria-hidden="true" />
                          ) : (
                            <Download size={13} aria-hidden="true" />
                          )}
                          <span>
                            {effectiveInstall.status === 'failed' || effectiveInstall.status === 'rolled-back'
                              ? '重试更新'
                              : `更新至 v${updateNotice.version}`}
                          </span>
                        </button>
                      ) : isValidHttpsUrl(updateNotice?.releaseUrl) ? (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => void bridge.openExternal(updateNotice!.releaseUrl)}
                        >
                          <span>打开发布页</span>
                          <ExternalLink size={12} aria-hidden="true" />
                        </button>
                      ) : (
                        <button type="button" className="btn sm" disabled>
                          打开发布页
                        </button>
                      )
                    ) : checkingUpdate ? (
                      <button type="button" className="btn sm" disabled>
                        <Loader2 size={13} className="spin" aria-hidden="true" />
                        <span>正在检查…</span>
                      </button>
                    ) : updateNotice?.status === 'current' ? (
                      <button
                        type="button"
                        className="btn sm aboutOkBtn"
                        title="点击重新检查"
                        onClick={() => void runCheckUpdate()}
                      >
                        <Check size={13} aria-hidden="true" />
                        <span>已是最新</span>
                      </button>
                    ) : (
                      <button type="button" className="btn sm" onClick={() => void runCheckUpdate()}>
                        <RefreshCw size={13} aria-hidden="true" />
                        <span>{updateNotice && updateNotice.status !== 'idle' ? '重新检查' : '检查更新'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {showAboutStatusLine ? (
                  <div className="statusLine" data-tone={aboutStatusTone} role="status">
                    <span>{aboutStatusText}</span>
                    {!showReloadStatus && !hasInstallStatus && isAvailable && isValidHttpsUrl(updateNotice?.releaseUrl) ? (
                      <button
                        type="button"
                        className="aboutInlineLink"
                        onClick={() => void bridge.openExternal(updateNotice!.releaseUrl)}
                      >
                        <span>发布页</span>
                        <ExternalLink size={11} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {isAvailable && updateNotice?.notes ? (
                  <div className="releaseNotesCard">
                    <button
                      type="button"
                      className="releaseNotesToggle"
                      aria-expanded={notesExpanded}
                      onClick={() => setNotesExpanded((v) => !v)}
                    >
                      <span>更新说明</span>
                      <ChevronDown size={14} className={notesExpanded ? 'is-open' : undefined} aria-hidden="true" />
                    </button>
                    <div className="sCollapse" data-open={notesExpanded}>
                      <div>
                        <div className="releaseNotesScroll">
                          {renderReleaseNotesMarkdown(updateNotice.notes, (href) => {
                            void bridge.openExternal(href);
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </section>

              <section className="sectionCard" aria-label="自动更新设置">
                <div className="aboutSwitchRow">
                  <div className="aboutSwitchLabel">
                    <span>启动时自动检查更新</span>
                    <span
                      className="infoTip"
                      title="启动时（距上次检查超过 1 小时）或每 12 小时自动检查一次 GitHub Releases 新版本"
                      aria-label="启动时（距上次检查超过 1 小时）或每 12 小时自动检查一次 GitHub Releases 新版本"
                    >
                      <Info size={13} aria-hidden="true" />
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.autoCheckUpdates}
                    aria-label="启动时自动检查更新"
                    className="switch"
                    disabled={savingAutoToggle}
                    onClick={() => void toggleUpdateSetting('autoCheckUpdates', !settings.autoCheckUpdates)}
                  />
                </div>

                <div className="sCollapse" data-open={settings.autoCheckUpdates}>
                  <div>
                    <div className="aboutSwitchRow aboutSwitchDivider">
                      <div className="aboutSwitchLabel">
                        <span>空闲时自动更新</span>
                        <span
                          className="infoTip"
                          title="默认关闭。开启后在无运行中任务时自动校验并安装同大版本更新"
                          aria-label="默认关闭。开启后在无运行中任务时自动校验并安装同大版本更新"
                        >
                          <Info size={13} aria-hidden="true" />
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.autoInstallUpdates}
                        aria-label="空闲时自动更新"
                        className="switch"
                        disabled={savingAutoToggle}
                        onClick={() => void toggleUpdateSetting('autoInstallUpdates', !settings.autoInstallUpdates)}
                      />
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>

        {tab !== 'about' ? (
          <footer className="dialogFoot">
            {tab === 'general' ? (
              <>
                <div className="spacer" />
                <button type="button" className="btn primary" disabled={savingGeneral} onClick={saveGeneral}>
                  {savingGeneral ? <Loader2 size={13} className="spin" /> : null}
                  {savingGeneral ? '保存中…' : '保存基础设置'}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn" disabled={testing || !url.trim()} onClick={testConnection}>
                  {testing ? <Loader2 size={13} className="spin" /> : <Wifi size={13} />}
                  {testing ? '测试中…' : '测试连接'}
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-expanded={restoreOpen}
                  disabled={!url.trim() || loadingSnaps}
                  onClick={openRestore}
                >
                  {loadingSnaps ? <Loader2 size={13} className="spin" /> : null}
                  恢复…
                </button>
                <div className="spacer" />
                {enabled ? (
                  <>
                    <button type="button" className="btn" disabled={savingDav} onClick={() => saveWebdav(false)}>
                      {savingAction === 'save' ? <Loader2 size={13} className="spin" /> : null}
                      {savingAction === 'save' ? '保存中…' : '仅保存'}
                    </button>
                    <button type="button" className="btn primary" disabled={savingDav} onClick={() => saveWebdav(true)}>
                      {savingAction === 'backup' ? <Loader2 size={13} className="spin" /> : null}
                      {savingAction === 'backup' ? '备份中…' : '保存并备份'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn primary" disabled={savingDav} onClick={() => saveWebdav(false)}>
                    {savingAction === 'save' ? <Loader2 size={13} className="spin" /> : null}
                    {savingAction === 'save' ? '保存中…' : '保存配置'}
                  </button>
                )}
              </>
            )}
          </footer>
        ) : null}
      </div>
      </div>

      <ConfirmDialog
        open={dirtyConfirmOpen}
        title="设置尚未保存"
        description="关闭将放弃当前未保存的修改。是否放弃并关闭？"
        confirmLabel="放弃并关闭"
        cancelLabel="继续编辑"
        danger
        onConfirm={() => {
          setDirtyConfirmOpen(false);
          onClose();
        }}
        onCancel={() => setDirtyConfirmOpen(false)}
      />
    </>
  );
}
