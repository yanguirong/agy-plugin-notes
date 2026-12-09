import { Loader2, RefreshCw, X } from 'lucide-react';
import { useRef } from 'react';
import type { UpdateInstallState, UpdateNotice } from '../../shared/types';
import { usePresence } from './motion';
import {
  compareSemver,
  extractUpdateSummary,
  hasPendingUpdateNotice,
  INSTALL_PROGRESS_LABELS,
  isInstallInFlight,
  isValidHttpsUrl,
  RELOAD_FALLBACK_HINT,
  type ServerReloadState,
} from './updateFormat';

export interface UpdateBannerProps {
  notice: UpdateNotice | null;
  install: UpdateInstallState;
  serverReload: ServerReloadState;
  autoInstallEnabled: boolean;
  hasRunningTasks: boolean;
  editorOpen: boolean;
  settingsOpen: boolean;
  ackedVersion: string;
  onAckCompleted(version: string): void;
  onDismiss(version: string): void;
  onOpenNotes(): void;
  onInstall(version: string): void;
  onReloadServer(): void;
  onDismissReload(): void;
  onOpenRelease(url: string): void;
}

export function UpdateBanner({
  notice,
  install,
  serverReload,
  autoInstallEnabled,
  hasRunningTasks,
  editorOpen,
  settingsOpen,
  ackedVersion,
  onAckCompleted,
  onDismiss,
  onOpenNotes,
  onInstall,
  onReloadServer,
  onDismissReload,
  onOpenRelease,
}: UpdateBannerProps) {
  const curVer = notice?.currentVersion || install.previousVersion || '';
  const stale =
    install.status === 'completed' && Boolean(install.version) && Boolean(curVer) && (compareSemver(curVer, install.version!) ?? -1) >= 0;
  const effInstall: UpdateInstallState = stale ? { status: 'idle' } : install;
  const isCompletedReady = effInstall.status === 'completed' && Boolean(effInstall.version) && ackedVersion !== effInstall.version;
  const hasOtherNotice =
    !autoInstallEnabled &&
    (hasPendingUpdateNotice(notice) ||
      isInstallInFlight(effInstall) ||
      ((effInstall.status === 'failed' || effInstall.status === 'rolled-back') && Boolean(effInstall.version)));
  const visible = Boolean(!settingsOpen && (serverReload.phase !== 'idle' || isCompletedReady || hasOtherNotice));

  const { mounted, state } = usePresence(visible, 200);
  const lastRef = useRef({ notice, install: effInstall, serverReload });
  if (visible) lastRef.current = { notice, install: effInstall, serverReload };

  const displayNotice = visible ? notice : lastRef.current.notice;
  const displayInstall = visible ? effInstall : lastRef.current.install;
  const displayReload = visible ? serverReload : lastRef.current.serverReload;
  if (!mounted) return null;

  const reloadPhase = displayReload.phase;
  const targetVer = displayInstall.version || displayReload.version || displayNotice?.version || '';
  const currentVer = displayNotice?.currentVersion || displayInstall.previousVersion || '';
  const instStatus = displayInstall.status || 'idle';
  const isActiveProgress = isInstallInFlight(displayInstall);
  const blocked = hasRunningTasks
    ? '当前有进行中的任务，请等待完成后再重载'
    : editorOpen
      ? '当前正在编辑便签，请保存并关闭后再重载'
      : '';

  const dotTone =
    reloadPhase === 'reloaded' || (reloadPhase === 'idle' && instStatus === 'completed')
      ? 'ok'
      : reloadPhase === 'failed' || (reloadPhase === 'idle' && (instStatus === 'failed' || instStatus === 'rolled-back'))
        ? 'err'
        : 'idle';

  const title =
    reloadPhase === 'reloading'
      ? '正在重载服务'
      : reloadPhase === 'reloaded'
        ? '后端服务已重载'
        : reloadPhase === 'failed'
          ? '未能自动重载服务'
          : instStatus === 'completed'
            ? '智能便签更新完成'
            : isActiveProgress
              ? '正在更新智能便签'
              : instStatus === 'failed' || instStatus === 'rolled-back'
                ? '更新未能完成'
                : '发现新版本';

  const verPill =
    reloadPhase === 'reloaded'
      ? targetVer ? `v${targetVer}` : ''
      : targetVer
        ? currentVer && currentVer !== targetVer ? `v${currentVer} → v${targetVer}` : `v${targetVer}`
        : '';

  let bodyText = '';
  if (reloadPhase === 'reloading') {
    bodyText = '正在重启智能便签后端服务并验证新版本生效…';
  } else if (reloadPhase !== 'idle') {
    bodyText = displayReload.message || '';
  } else if (isActiveProgress) {
    bodyText = INSTALL_PROGRESS_LABELS[instStatus] || '';
  } else if (instStatus === 'completed') {
    bodyText = blocked
      ? `更新已安装，${blocked}`
      : displayInstall.metadataChanged
        ? `更新已安装，点击「立即重载服务」生效后端；本次含插件元数据变更，完全刷新${RELOAD_FALLBACK_HINT}`
        : INSTALL_PROGRESS_LABELS.completed;
  } else if (instStatus === 'failed' || instStatus === 'rolled-back') {
    const base = INSTALL_PROGRESS_LABELS[instStatus] || '更新失败';
    bodyText = displayInstall.error ? `${base}（${displayInstall.error}）` : base;
  } else {
    bodyText = extractUpdateSummary(displayNotice?.notes) || '包含新特性与稳定性修复，支持一键校验安装。';
  }

  return (
    <aside className="updateBanner" data-state={state} role="status" aria-live="polite" aria-label="插件更新提醒">
      <header className="noticeHead">
        <div className="updateBannerTitle">
          <span className="updateBannerDot" data-tone={dotTone} aria-hidden="true" />
          <span>{title}</span>
          {verPill ? <span className="updateVerPill">{verPill}</span> : null}
        </div>
        {reloadPhase === 'idle' && !isActiveProgress && instStatus !== 'completed' && targetVer ? (
          <button type="button" className="noticeCloseBtn" aria-label="忽略此版本" title="忽略此版本" onClick={() => onDismiss(targetVer)}>
            <X size={13} aria-hidden="true" />
          </button>
        ) : null}
      </header>

      <p className="updateBannerBody">{bodyText}</p>

      <div className="updateBannerActions">
        {reloadPhase === 'reloading' ? (
          <button type="button" className="btn sm primary" disabled>
            <Loader2 size={13} className="spin" aria-hidden="true" />
            <span>正在重载服务…</span>
          </button>
        ) : reloadPhase === 'reloaded' ? (
          <button type="button" className="btn sm" onClick={onDismissReload}>知道了</button>
        ) : reloadPhase === 'failed' || instStatus === 'completed' ? (
          <>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => {
                if (reloadPhase !== 'idle') onDismissReload();
                if (targetVer) onAckCompleted(targetVer);
              }}
            >
              {reloadPhase === 'failed' ? '知道了' : '稍后'}
            </button>
            {instStatus === 'completed' ? (
              <button
                type="button"
                className="btn sm primary"
                disabled={Boolean(blocked)}
                title={blocked || '立即重载后端服务'}
                onClick={onReloadServer}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{reloadPhase === 'failed' ? '重试重载' : '立即重载服务'}</span>
              </button>
            ) : null}
          </>
        ) : !isActiveProgress ? (
          <>
            {targetVer ? (
              <button type="button" className="btn sm ghost" onClick={() => onDismiss(targetVer)}>忽略此版本</button>
            ) : null}
            <button type="button" className="btn sm" onClick={onOpenNotes}>更新说明</button>
            {displayNotice?.canInstall && targetVer ? (
              <button type="button" className="btn sm primary" onClick={() => onInstall(targetVer)}>
                {instStatus === 'failed' || instStatus === 'rolled-back' ? '重试更新' : '立即更新'}
              </button>
            ) : isValidHttpsUrl(displayNotice?.releaseUrl) ? (
              <button type="button" className="btn sm primary" onClick={() => onOpenRelease(displayNotice!.releaseUrl)}>
                查看发布页
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </aside>
  );
}
