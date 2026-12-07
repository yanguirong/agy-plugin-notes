import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { PLUGIN_DISPLAY_NAME, PLUGIN_VERSION } from '../shared/constants';
import { createPanelVisibilityMonitor } from './components/panel-visibility';

export interface LaunchArgs {
  view?: 'wall' | 'kanban' | 'calendar';
  noteId?: string;
  lane?: string;
  search?: string;
  workspace?: string;
}

export interface AssetData {
  dataUrl: string;
  mimeType: string;
  size: number;
}

export interface HostCaps {
  message: boolean;
  updateModelContext: boolean;
  openLinks: boolean;
}

type Theme = 'light' | 'dark';

const RPC_TOOL = 'notes_app_rpc';
const MAX_IN_FLIGHT = 3;
const POLL_MS = 2500;

const search = new URLSearchParams(window.location.search);
/** Browser harness: `dist/app.html?preview=1[&theme=light]` served next to a `/__preview_rpc` proxy. */
export const isPreview = search.get('preview') === '1';

function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

/** FIFO limiter: AGY rejects more than 4 concurrent `callServerTool` per view. */
class Limiter {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly max: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            this.active -= 1;
            this.queue.shift()?.();
          });
      };
      if (this.active < this.max) start();
      else this.queue.push(start);
    });
  }
}

function textOf(result: any): string {
  const block = Array.isArray(result?.content) ? result.content.find((c: any) => c?.type === 'text') : null;
  return typeof block?.text === 'string' ? block.text : '';
}

function unwrap(value: any): any {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'ok' in value) {
    if (value.ok === false && ('error' in value || 'message' in value) && !('result' in value)) {
      throw new Error(String(value.error ?? value.message ?? '操作失败'));
    }
    if ('result' in value) return value.result;
  }
  return value;
}

function fromToolResult(result: any): any {
  const isToolResult = result && typeof result === 'object' && ('structuredContent' in result || Array.isArray(result.content));
  if (!isToolResult) return unwrap(result);
  if (result.isError) {
    const msg = textOf(result) || result.structuredContent?.error || '操作失败';
    throw new Error(String(msg).replace(/^Error:\s*/u, ''));
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) return unwrap(result.structuredContent);
  const text = textOf(result);
  if (!text) return null;
  try {
    return unwrap(JSON.parse(text));
  } catch {
    return text;
  }
}

class NotesBridge {
  private app: App | null = null;
  private readonly limiter = new Limiter(MAX_IN_FLIGHT);
  private readonly assets = new Map<string, Promise<AssetData | null>>();
  private readonly launchListeners = new Set<(args: LaunchArgs) => void>();
  private readonly panelVisibility = createPanelVisibilityMonitor();
  private pendingLaunch: LaunchArgs | null = null;
  private readyPromise: Promise<void> | null = null;
  readonly clientId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `ui-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  caps: HostCaps = { message: false, updateModelContext: false, openLinks: false };

  isPanelVisible(): boolean {
    return this.panelVisibility.isVisible();
  }

  onPanelVisibilityChange(fn: (visible: boolean) => void): () => void {
    return this.panelVisibility.subscribe(fn);
  }

  connect(): Promise<void> {
    this.readyPromise ??= this.doConnect();
    return this.readyPromise;
  }

  private async doConnect() {
    if (isPreview) {
      setTheme(search.get('theme') === 'light' ? 'light' : 'dark');
      const view = search.get('view');
      const workspace = search.get('workspace');
      const q = search.get('search');
      this.emitLaunch({
        ...(view === 'wall' || view === 'kanban' || view === 'calendar' ? { view } : {}),
        ...(workspace !== null ? { workspace } : {}),
        ...(q !== null ? { search: q } : {}),
      });
      return;
    }
    const app = new App({ name: PLUGIN_DISPLAY_NAME, version: PLUGIN_VERSION }, {});
    // Handlers must exist before connect() so the initial notifications are not dropped.
    app.ontoolinput = (params: any) => this.emitLaunch((params?.arguments ?? {}) as LaunchArgs);
    app.ontoolresult = (result: any) => {
      const sc = result?.structuredContent;
      if (sc && typeof sc === 'object') this.emitLaunch((sc.launch ?? sc) as LaunchArgs);
    };
    app.onhostcontextchanged = (ctx: any) => this.applyHostContext(ctx);
    await app.connect();
    this.app = app;
    this.applyHostContext(app.getHostContext());
    const caps: any = app.getHostCapabilities() ?? {};
    this.caps = {
      message: Boolean(caps.message),
      updateModelContext: Boolean(caps.updateModelContext),
      openLinks: Boolean(caps.openLinks),
    };
  }

  private applyHostContext(ctx: any) {
    if (!ctx) return;
    if (ctx.theme === 'light' || ctx.theme === 'dark') {
      applyDocumentTheme(ctx.theme);
      setTheme(ctx.theme);
    }
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  }

  private emitLaunch(args: LaunchArgs) {
    const clean: LaunchArgs = {};
    if (args.view === 'wall' || args.view === 'kanban' || args.view === 'calendar') clean.view = args.view;
    if (typeof args.noteId === 'string' && args.noteId) clean.noteId = args.noteId;
    if (typeof args.lane === 'string' && args.lane) clean.lane = args.lane;
    if (typeof args.search === 'string') clean.search = args.search;
    if (typeof args.workspace === 'string') clean.workspace = args.workspace;
    if (!Object.keys(clean).length) return;
    if (!this.launchListeners.size) {
      this.pendingLaunch = { ...this.pendingLaunch, ...clean };
      return;
    }
    this.launchListeners.forEach((fn) => fn(clean));
  }

  onLaunch(fn: (args: LaunchArgs) => void): () => void {
    this.launchListeners.add(fn);
    if (this.pendingLaunch) {
      const p = this.pendingLaunch;
      this.pendingLaunch = null;
      fn(p);
    }
    return () => this.launchListeners.delete(fn);
  }

  rpc<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
    return this.limiter.run(async () => {
      await this.connect();
      if (isPreview) {
        const res = await fetch('/__preview_rpc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, payload }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
        return fromToolResult(body) as T;
      }
      if (!this.app) throw new Error('未连接到 Antigravity');
      const result = await this.app.callServerTool({ name: RPC_TOOL, arguments: { action, payload } });
      return fromToolResult(result) as T;
    });
  }

  getAsset(ref: string): Promise<AssetData | null> {
    const key = ref.trim();
    let hit = this.assets.get(key);
    if (!hit) {
      hit = this.rpc<any>('get_asset', { ref: key })
        .then((r) => (r?.dataUrl ? ({ dataUrl: r.dataUrl, mimeType: r.mimeType ?? '', size: r.size ?? 0 } as AssetData) : null))
        .catch(() => null);
      hit.then((v) => {
        if (!v) this.assets.delete(key); // allow retry of missing / failed assets
      });
      this.assets.set(key, hit);
    }
    return hit;
  }

  primeAsset(ref: string, data: AssetData) {
    this.assets.set(ref.trim(), Promise.resolve(data));
  }

  /** Visibility-aware revision poll; pauses interval while hidden/occluded and reports live painted visibility. */
  startPolling(
    getRevision: () => number,
    onResult: (r: any) => void,
    getUpdateSignature?: () => string,
  ): () => void {
    let timer = 0;
    let busy = false;
    let stopped = false;
    let pendingVisibilitySync: boolean | null = null;
    const tick = async (allowHidden = false, forcedVisible?: boolean) => {
      if (stopped) return;
      const uiVisible = forcedVisible ?? this.panelVisibility.isVisible();
      if (busy) {
        if (allowHidden) pendingVisibilitySync = uiVisible;
        return;
      }
      if (!allowHidden && !uiVisible) return;
      busy = true;
      try {
        onResult(
          await this.rpc('poll', {
            sinceRevision: getRevision(),
            ...(getUpdateSignature ? { sinceUpdateSignature: getUpdateSignature() } : {}),
            uiVisible,
            clientId: this.clientId,
          }),
        );
      } catch {
        /* transient: next tick retries */
      } finally {
        busy = false;
        if (pendingVisibilitySync !== null && !stopped) {
          const nextVis = pendingVisibilitySync;
          pendingVisibilitySync = null;
          void tick(true, nextVis);
        }
      }
    };
    const arm = () => {
      window.clearInterval(timer);
      if (this.panelVisibility.isVisible()) {
        timer = window.setInterval(() => {
          this.panelVisibility.probePaintLiveness();
          void tick(false);
        }, POLL_MS);
      }
    };
    const unsubVisibility = this.panelVisibility.subscribe((visible) => {
      void tick(true, visible);
      arm();
    });
    const onFocus = () => {
      if (this.panelVisibility.isVisible()) void tick(false);
    };
    const onPageHide = () => {
      if (isPreview && typeof navigator.sendBeacon === 'function') {
        try {
          const blob = new Blob(
            [
              JSON.stringify({
                action: 'poll',
                payload: { sinceRevision: getRevision(), uiVisible: false, clientId: this.clientId },
              }),
            ],
            { type: 'application/json' },
          );
          navigator.sendBeacon('/__preview_rpc', blob);
          return;
        } catch {
          /* fall through */
        }
      }
      void tick(true, false);
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onPageHide);
    arm();
    if (this.panelVisibility.isVisible()) void tick(false);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      unsubVisibility();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onPageHide);
    };
  }

  async attachContext(markdown: string) {
    if (!this.app || !this.caps.updateModelContext) return;
    await this.app.updateModelContext({ content: [{ type: 'text', text: markdown }] } as any);
  }

  async sendToChat(text: string) {
    if (!this.app || !this.caps.message) return;
    await this.app.sendMessage({ role: 'user', content: [{ type: 'text', text }] } as any);
  }

  async openExternal(rawUrl: string) {
    let safeUrl = '';
    try {
      const u = new URL(rawUrl);
      if (u.protocol === 'https:' && !u.username && !u.password) {
        safeUrl = u.toString();
      }
    } catch {
      return;
    }
    if (!safeUrl) return;
    if (this.app && this.caps.openLinks) {
      try {
        const res = await this.app.openLink({ url: safeUrl });
        if (!res?.isError) return;
      } catch {
        // fallback below
      }
    }
    try {
      window.open(safeUrl, '_blank', 'noopener,noreferrer');
    } catch {
      // ignore blocked popup
    }
  }
}

export const bridge = new NotesBridge();
