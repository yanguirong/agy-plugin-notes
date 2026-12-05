import { X } from 'lucide-react';
import { useRef } from 'react';
import type { UpdateInstallState, UpdateNotice } from '../../shared/types';
import { usePresence } from './motion';
import {
  extractUpdateSummary,
  hasPendingUpdateNotice,
  INSTALL_PROGRESS_LABELS,
  isInstallInFlight,
  isValidHttpsUrl,
} from './updateFormat';

export interface UpdateBannerProps {
  notice: UpdateNotice | null;
  install: UpdateInstallState;
  autoInstallEnabled: boolean;
  settingsOpen: boolean;
  ackedVersion: string;
  onAckCompleted(version: string): void;
  onDismiss(version: string): void;
  onOpenNotes(): void;
  onInstall(version: string): void;
  onOpenRelease(url: string): void;
}

export function UpdateBanner({
  notice,
  install,
  autoInstallEnabled,
  settingsOpen,
  ackedVersion,
  onAckCompleted,
  onDismiss,
  onOpenNotes,
  onInstall,
  onOpenRelease,
}: UpdateBannerProps) {
  const hasPending = hasPendingUpdateNotice(notice);
  const inFlight = isInstallInFlight(install);
  const isTerminal = install.status === 'completed' || install.status === 'failed' || install.status === 'rolled-back';
  const completedAcked = install.status === 'completed' && Boolean(install.version) && ackedVersion === install.version;

  const visible = Boolean(
    !settingsOpen &&
      !completedAcked &&
      !autoInstallEnabled &&
      (hasPending || inFlight || (isTerminal && Boolean(install.version))),
  );

  const { mounted, state } = usePresence(visible, 200);
  const lastPropsRef = useRef({ notice, install });
  if (visible) {
    lastPropsRef.current = { notice, install };
  }

  const displayNotice = visible ? notice : lastPropsRef.current.notice;
  const displayInstall = visible ? install : lastPropsRef.current.install;

  if (!mounted) return null;

  const targetVer = displayNotice?.version || displayInstall.version || '';
  const currentVer = displayNotice?.currentVersion || displayInstall.previousVersion || '';
  const instStatus = displayInstall.status || 'idle';
  const isActiveProgress = isInstallInFlight(displayInstall);

  const dotTone =
    instStatus === 'completed'
      ? 'ok'
      : instStatus === 'failed' || instStatus === 'rolled-back'
        ? 'err'
        : 'idle';

  const title =
    instStatus === 'completed'
      ? '智能便签更新完成'
      : isActiveProgress
        ? '正在更新智能便签'
        : instStatus === 'failed' || instStatus === 'rolled-back'
          ? '更新未能完成'
          : '发现新版本';

  let bodyText = '';
  if (isActiveProgress || instStatus === 'completed') {
    bodyText = INSTALL_PROGRESS_LABELS[instStatus] || '';
  } else if (instStatus === 'failed' || instStatus === 'rolled-back') {
    const base = INSTALL_PROGRESS_LABELS[instStatus] || '更新失败';
    bodyText = displayInstall.error ? `${base}（${displayInstall.error}）` : base;
  } else {
    bodyText =
      extractUpdateSummary(displayNotice?.notes) ||
      '包含新特性与稳定性修复，支持一键校验安装。';
  }

  return (
    <aside
      className="updateBanner"
      data-state={state}
      role="status"
      aria-live="polite"
      aria-label="插件更新提醒"
    >
      <header className="noticeHead">
        <div className="updateBannerTitle">
          <span className="updateBannerDot" data-tone={dotTone} aria-hidden="true" />
          <span>{title}</span>
          {targetVer ? (
            <span className="updateVerPill">
              {currentVer ? `v${currentVer} → v${targetVer}` : `v${targetVer}`}
            </span>
          ) : null}
        </div>
        {!isActiveProgress && instStatus !== 'completed' && targetVer ? (
          <button
            type="button"
            className="noticeCloseBtn"
            aria-label="忽略此版本"
            title="忽略此版本"
            onClick={() => onDismiss(targetVer)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        ) : null}
      </header>

      <p className="updateBannerBody">{bodyText}</p>

      <div className="updateBannerActions">
        {!isActiveProgress && instStatus !== 'completed' ? (
          <>
            {targetVer ? (
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => onDismiss(targetVer)}
              >
                忽略此版本
              </button>
            ) : null}
            <button type="button" className="btn sm" onClick={onOpenNotes}>
              更新说明
            </button>
            {displayNotice?.canInstall && targetVer ? (
              <button
                type="button"
                className="btn sm primary"
                onClick={() => onInstall(targetVer)}
              >
                {instStatus === 'failed' || instStatus === 'rolled-back' ? '重试更新' : '立即更新'}
              </button>
            ) : isValidHttpsUrl(displayNotice?.releaseUrl) ? (
              <button
                type="button"
                className="btn sm primary"
                onClick={() => onOpenRelease(displayNotice!.releaseUrl)}
              >
                查看发布页
              </button>
            ) : null}
          </>
        ) : instStatus === 'completed' ? (
          <button
            type="button"
            className="btn sm"
            onClick={() => onAckCompleted(targetVer)}
          >
            知道了
          </button>
        ) : null}
      </div>
    </aside>
  );
}
