import type { ReactNode } from 'react';
import type { BootstrapPayload, ReloadServerResult, UpdateInstallState, UpdateNotice } from '../../shared/types';

export interface ServerReloadState {
  phase: 'idle' | 'reloading' | 'reloaded' | 'failed';
  version?: string;
  message?: string;
}

export const RELOAD_FALLBACK_HINT = '请重启客户端或在插件管理页停用后重新启用';
const RELOAD_BACKOFF_MS = [900, 700, 900, 1100, 1400, 1800, 2000];

export function formatReloadSuccess(version: string, uiChanged?: boolean, metadataChanged?: boolean): string {
  const label = version ? `v${version.replace(/^v/i, '')}` : '新版本';
  const uiPart = uiChanged !== false ? '，关闭并重开便签面板即可加载新版界面' : '';
  const metaPart = metadataChanged ? `；本次含插件元数据变更，完全刷新${RELOAD_FALLBACK_HINT}` : '';
  return `后端已重载至 ${label}${uiPart}${metaPart}`;
}

export function formatReloadFailure(detail?: string): string {
  const clean = String(detail || '').trim();
  if (/插件管理页|重启客户端|进行中的任务|正在安装中/.test(clean)) return clean;
  return clean ? `未能自动重载后端服务（${clean}），${RELOAD_FALLBACK_HINT}` : `未能自动重载后端服务，${RELOAD_FALLBACK_HINT}`;
}

export async function runServerReload(
  opts: { targetVersion?: string; previousVersion?: string; uiChanged?: boolean; metadataChanged?: boolean },
  deps: {
    callReload: (payload: { targetVersion?: string }) => Promise<ReloadServerResult>;
    bootstrap: () => Promise<BootstrapPayload>;
    sleep?: (ms: number) => Promise<void>;
    backoffMs?: readonly number[];
  },
): Promise<{ state: ServerReloadState; snapshot?: BootstrapPayload }> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let res: ReloadServerResult;
  try {
    res = await deps.callReload(opts.targetVersion ? { targetVersion: opts.targetVersion } : {});
  } catch (err) {
    return { state: { phase: 'failed', version: opts.targetVersion, message: formatReloadFailure(err instanceof Error ? err.message : String(err ?? '')) } };
  }
  if (!res?.ok || !res.scheduled) {
    return { state: { phase: 'failed', version: res?.targetVersion || opts.targetVersion, message: formatReloadFailure(res?.error) } };
  }

  const target = String(res.targetVersion || opts.targetVersion || '').replace(/^v/i, '');
  const prev = String(res.previousVersion || opts.previousVersion || '').replace(/^v/i, '');
  const uiChanged = res.uiChanged ?? opts.uiChanged;
  const metadataChanged = res.metadataChanged ?? opts.metadataChanged;
  let lastOldVer = '';
  let lastErr = '';

  for (const ms of deps.backoffMs ?? RELOAD_BACKOFF_MS) {
    await sleep(ms);
    try {
      const snap = await deps.bootstrap();
      if (snap?.lastReloadError) {
        return { snapshot: snap, state: { phase: 'failed', version: target || undefined, message: formatReloadFailure(snap.lastReloadError) } };
      }
      const active = String(snap?.updateNotice?.currentVersion || '').replace(/^v/i, '');
      const switched = target
        ? Boolean(active && (compareSemver(active, target) ?? -1) >= 0)
        : Boolean(active && active !== prev);
      if (switched) {
        return { snapshot: snap, state: { phase: 'reloaded', version: active || target, message: formatReloadSuccess(active || target, uiChanged, metadataChanged) } };
      }
      lastOldVer = active;
      lastErr = '';
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err ?? '');
    }
  }
  return {
    state: {
      phase: 'failed',
      version: target || undefined,
      message: formatReloadFailure(lastOldVer ? `后端版本仍为 v${lastOldVer}` : lastErr || '重新连接超时'),
    },
  };
}

export function compareSemver(a: string, b: string): number | null {
  const pa = String(a || '').replace(/^v/i, '').split(/[-+]/)[0].split('.').map(Number);
  const pb = String(b || '').replace(/^v/i, '').split(/[-+]/)[0].split('.').map(Number);
  if (pa.length < 3 || pb.length < 3 || pa.some(Number.isNaN) || pb.some(Number.isNaN)) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isSameMajor(a: string, b: string): boolean {
  const ma = String(a || '').replace(/^v/i, '').split('.')[0];
  const mb = String(b || '').replace(/^v/i, '').split('.')[0];
  return Boolean(ma && mb && ma === mb);
}

export function isValidHttpsUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function hasPendingUpdateNotice(notice: UpdateNotice | null): boolean {
  if (!notice || notice.status !== 'available' || !notice.version) return false;
  if (notice.version === notice.dismissedVersion) return false;
  return compareSemver(notice.version, notice.currentVersion) === 1;
}

export function isInstallInFlight(install: UpdateInstallState | null): boolean {
  return Boolean(
    install && ['preparing', 'downloading', 'verifying', 'installing'].includes(install.status),
  );
}

export const INSTALL_PROGRESS_LABELS: Record<string, string> = {
  preparing: '正在准备更新…',
  downloading: '正在下载更新包…',
  verifying: '正在校验文件完整性…',
  installing: '正在安装新版本…',
  completed: '更新已安装，可点击「立即重载服务」生效',
  'rolled-back': '更新失败，已自动回滚至当前版本',
  failed: '更新失败，请稍后重试或前往发布页下载',
};

export function extractUpdateSummary(notes: string | undefined): string {
  const lines = String(notes || '').replace(/\r\n?/g, '\n').split('\n');
  let inZh = true;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^##\s+English/i.test(line)) {
      inZh = false;
      continue;
    }
    if (/^##\s+中文/.test(line)) {
      inZh = true;
      continue;
    }
    if (!inZh) continue;
    if (/^[-*+]\s+/.test(line)) {
      const clean = line
        .replace(/^[-*+]\s+/, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
      if (clean) return clean.length > 92 ? `${clean.slice(0, 91)}…` : clean;
    }
  }
  return '';
}

function renderInlineMarkdown(
  src: string,
  prefix: string,
  onOpenExternal: (url: string) => void,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = re.exec(src))) {
    if (match.index > last) nodes.push(src.slice(last, match.index));
    if (match[1] !== undefined) {
      nodes.push(<code key={`${prefix}-c${idx++}`}>{match[1]}</code>);
    } else if (match[2] !== undefined) {
      nodes.push(
        <strong key={`${prefix}-b${idx++}`}>
          {renderInlineMarkdown(match[2], `${prefix}-b${idx}`, onOpenExternal)}
        </strong>,
      );
    } else if (match[3] !== undefined) {
      const href = match[4];
      if (isValidHttpsUrl(href)) {
        nodes.push(
          <a
            key={`${prefix}-a${idx++}`}
            href={href}
            onClick={(e) => {
              e.preventDefault();
              onOpenExternal(href);
            }}
          >
            {match[3]}
          </a>,
        );
      } else {
        nodes.push(match[3]);
      }
    }
    last = re.lastIndex;
  }
  if (last < src.length) nodes.push(src.slice(last));
  return nodes.length ? nodes : [src];
}

export function renderReleaseNotesMarkdown(
  raw: string,
  onOpenExternal: (url: string) => void,
): ReactNode {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let items: Array<{ text: string; subs: string[] }> = [];
  let blockIdx = 0;

  const flushList = () => {
    if (!listType || !items.length) return;
    const ListTag = listType;
    blocks.push(
      <ListTag key={`list-${blockIdx++}`}>
        {items.map((item, idx) => (
          <li key={`li-${blockIdx}-${idx}`}>
            {renderInlineMarkdown(item.text, `li-${blockIdx}-${idx}`, onOpenExternal)}
            {item.subs.length > 0 ? (
              <ul>
                {item.subs.map((sub, si) => (
                  <li key={`s-${blockIdx}-${idx}-${si}`}>
                    {renderInlineMarkdown(sub, `s-${blockIdx}-${idx}-${si}`, onOpenExternal)}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ListTag>,
    );
    listType = null;
    items = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushList();
      blocks.push(<hr key={`hr-${blockIdx++}`} />);
      continue;
    }
    const head = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (head) {
      flushList();
      const HeadingTag = head[1].length <= 2 ? 'h4' : 'h5';
      blocks.push(
        <HeadingTag key={`h-${blockIdx++}`}>
          {renderInlineMarkdown(head[2], `h-${blockIdx}`, onOpenExternal)}
        </HeadingTag>,
      );
      continue;
    }
    const ul = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (ul) {
      if (ul[1].length >= 2 && listType && items.length) {
        items[items.length - 1].subs.push(ul[2]);
        continue;
      }
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      items.push({ text: ul[2], subs: [] });
      continue;
    }
    const ol = line.match(/^(\s*)\d+\.\s+(.+)$/);
    if (ol) {
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      items.push({ text: ol[2], subs: [] });
      continue;
    }
    flushList();
    blocks.push(
      <p key={`p-${blockIdx++}`}>
        {renderInlineMarkdown(trimmed, `p-${blockIdx}`, onOpenExternal)}
      </p>,
    );
  }
  flushList();

  return <div className="releaseNotes">{blocks}</div>;
}
