import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { MODEL_FALLBACK_OPTIONS } from '../shared/constants';
import type { AgyModelOption } from '../shared/types';

const execFileAsync = promisify(execFile);

const DISCOVERY_COOLDOWN_MS = 4_000;

export interface LsEndpoint {
  addr: string;
  baseUrl: string;
  csrfToken: string;
  pid?: number;
  isDynamic: boolean;
}

export interface RawAgyProjectResource {
  folderUri?: string;
  gitFolder?: {
    folderUri?: string;
    defaultBranch?: string;
  };
}

export interface RawAgyEnvironment {
  id?: string;
  name?: string;
  resources?: {
    resources?: RawAgyProjectResource[];
  };
}

export interface RawAgyProject {
  id: string;
  name?: string;
  projectResources?: {
    resources?: RawAgyProjectResource[];
  };
  environments?: {
    environments?: RawAgyEnvironment[];
  };
  sidecar?: {
    sidecarId?: string;
  };
  isWorkspaceOnly?: boolean;
}

export interface CreateConversationRequest {
  projectId?: string;
  environmentId?: string;
  title?: string;
  model?: string;
  tags?: string[];
  prompt?: Array<{ text: string }>;
}

export interface AgyConversation {
  id: string;
  metadata?: {
    createTime?: string;
    projectId?: string;
    environmentId?: string;
    parentConversationId?: string;
    rootConversationId?: string;
    tags?: string[];
  };
  annotations?: {
    title?: string;
    tags?: string[];
    archived?: boolean;
    pinned?: boolean;
    starred?: boolean;
  };
  state?: {
    summary?: string;
    runState?: 'RUN_STATE_IDLE' | 'RUN_STATE_RUNNING' | 'RUN_STATE_CANCELLING' | string;
    updateTime?: string;
  };
}

export interface LsClientOptions {
  env?: NodeJS.ProcessEnv;
  ppid?: number;
  platform?: NodeJS.Platform;
  geminiDir?: string;
  daemonDirs?: string[];
  fetchFn?: typeof fetch;
  isPidAliveFn?: (pid: number) => boolean;
  execCmdFn?: (file: string, args: string[], timeoutMs?: number) => Promise<string>;
}

export class LsHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly bodyText: string = '',
  ) {
    super(message);
    this.name = 'LsHttpError';
  }
}

export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';
  }
}

async function defaultExecCmd(file: string, args: string[], timeoutMs = 5_000): Promise<string> {
  const { stdout } = await execFileAsync(file, args, {
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
  return String(stdout || '');
}

export function resolveDefaultDaemonDirs(geminiDir?: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const base = geminiDir || env.ANTIGRAVITY_GEMINI_DIR?.trim() || path.join(homedir(), '.gemini');
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR?.trim() ? path.join(env.ANTIGRAVITY_APP_DATA_DIR.trim(), 'daemon') : '',
    path.join(base, 'antigravity', 'daemon'),
    path.join(base, 'antigravity-cli', 'daemon'),
    path.join(base, 'antigravity-ide', 'daemon'),
  ].filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const dir of candidates) {
    const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(dir);
    }
  }
  return out;
}

export function parseLsCommandLine(cmdLine: string): {
  port: number | null;
  csrfToken: string;
  isCandidate: boolean;
} {
  const cmd = String(cmdLine || '').trim();
  if (!cmd) return { port: null, csrfToken: '', isCandidate: false };
  const isCandidate = /language_server|(?:^|[\s/\\"'])(?:agy|antigravity-cli)(?:\.exe)?(?:["'\s]|$)/iu.test(cmd);
  const portMatch = cmd.match(
    /--(?:hub[-_]port|http[-_]port|server[-_]port)(?:=|\s+)["']?(\d{1,5})["']?(?=\s|$)/iu,
  );
  const port = portMatch ? Number(portMatch[1]) : null;
  const csrfMatch = cmd.match(/--csrf[-_]token(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/iu);
  const csrfToken = String(csrfMatch?.[1] || csrfMatch?.[2] || csrfMatch?.[3] || '').trim();
  return {
    port: port && port > 0 && port <= 65535 ? port : null,
    csrfToken,
    isCandidate,
  };
}

async function probeCandidate(
  baseUrl: string,
  csrfToken: string,
  fetchFn: typeof fetch,
): Promise<boolean> {
  try {
    const res = await fetchFn(
      `${baseUrl}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': csrfToken,
        },
        body: '{}',
        signal: AbortSignal.timeout(1_500),
      },
    );
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function discoverLsEndpoint(options: LsClientOptions = {}): Promise<LsEndpoint | null> {
  const env = options.env ?? process.env;
  const rawEnvAddr = String(env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  if (rawEnvAddr === 'test.invalid') {
    return null;
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') return null;

  const ppid = options.ppid ?? Number(process.ppid || 0);
  const platform = options.platform ?? process.platform;
  const isPidAlive = options.isPidAliveFn ?? defaultIsPidAlive;
  const execCmd = options.execCmdFn ?? defaultExecCmd;
  const daemonDirs = options.daemonDirs ?? resolveDefaultDaemonDirs(options.geminiDir, env);

  // Tier 0: Explicit environment variables
  const envCsrf = String(env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_SERVER_CSRF_TOKEN || '').trim();
  if (rawEnvAddr && envCsrf) {
    const proto = /^https:\/\//iu.test(rawEnvAddr) ? 'https' : 'http';
    const addr = rawEnvAddr.replace(/^https?:\/\//iu, '').replace(/\/+$/u, '');
    const baseUrl = `${proto}://${addr}`;
    if (await probeCandidate(baseUrl, envCsrf, fetchFn)) {
      return { addr, baseUrl, csrfToken: envCsrf, isDynamic: false };
    }
  }

  // Tier 1: Zero-subprocess daemon descriptor scan (~/.gemini/<product>/daemon/hub_*.json)
  interface DaemonCandidate {
    pid: number;
    httpPort: number;
    csrfToken: string;
    priority: number;
    mtimeMs: number;
  }
  const daemonCandidates: DaemonCandidate[] = [];
  for (const dir of daemonDirs) {
    if (!dir || !existsSync(dir)) continue;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!/^hub_.*\.json$/iu.test(name)) continue;
      const fullPath = path.join(dir, name);
      try {
        const st = statSync(fullPath);
        const parsed = JSON.parse(readFileSync(fullPath, 'utf8'));
        const csrfToken = String(parsed?.csrfToken || parsed?.csrf_token || '').trim();
        const httpPort = Number(parsed?.httpPort || parsed?.port || 0);
        const pid = Number(parsed?.pid || 0);
        if (!csrfToken || !Number.isInteger(httpPort) || httpPort <= 0 || httpPort > 65535) continue;
        if (pid > 0 && !isPidAlive(pid)) continue;
        daemonCandidates.push({
          pid,
          httpPort,
          csrfToken,
          priority: pid > 0 && pid === ppid ? 115 : 95,
          mtimeMs: Number(st.mtimeMs || 0),
        });
      } catch {
        // Ignore transient or malformed daemon files
      }
    }
  }

  daemonCandidates.sort(
    (a, b) => b.priority - a.priority || b.mtimeMs - a.mtimeMs || b.pid - a.pid,
  );

  const probed = new Set<string>();
  for (const cand of daemonCandidates) {
    const key = `${cand.httpPort}:${cand.csrfToken}`;
    if (probed.has(key)) continue;
    probed.add(key);
    const addr = `127.0.0.1:${cand.httpPort}`;
    const baseUrl = `http://${addr}`;
    if (await probeCandidate(baseUrl, cand.csrfToken, fetchFn)) {
      return { addr, baseUrl, csrfToken: cand.csrfToken, pid: cand.pid, isDynamic: true };
    }
  }

  // Tier 2: OS process fallback
  try {
    if (platform === 'win32') {
      const ps =
        "Get-CimInstance Win32_Process -Filter \"Name LIKE 'language_server%' OR Name LIKE 'agy%'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
      const out = (await execCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps])).trim();
      if (out) {
        const parsed = JSON.parse(out);
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const row of rows) {
          const pid = Number(row?.ProcessId || 0);
          const info = parseLsCommandLine(String(row?.CommandLine || ''));
          if (!info.isCandidate || !info.csrfToken || pid <= 0) continue;
          let ports: number[] = info.port ? [info.port] : [];
          if (!ports.length) {
            const portOut = (
              await execCmd('powershell.exe', [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                `Get-NetTCPConnection -OwningProcess ${pid} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort | ConvertTo-Json -Compress`,
              ])
            ).trim();
            if (portOut) {
              const rawP = JSON.parse(portOut);
              ports = (Array.isArray(rawP) ? rawP : [rawP]).map(Number).filter((p) => p > 0 && p <= 65535);
            }
          }
          for (const port of ports) {
            const key = `${port}:${info.csrfToken}`;
            if (probed.has(key)) continue;
            probed.add(key);
            const addr = `127.0.0.1:${port}`;
            const baseUrl = `http://${addr}`;
            if (await probeCandidate(baseUrl, info.csrfToken, fetchFn)) {
              return { addr, baseUrl, csrfToken: info.csrfToken, pid, isDynamic: true };
            }
          }
        }
      }
    }
  } catch {
    // Ignore OS process enumeration errors
  }

  return null;
}

export interface LsClient {
  getEndpoint(opts?: { force?: boolean }): Promise<LsEndpoint | null>;
  callLanguageServer<T = any>(
    method: string,
    body?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
  callConversationService<T = any>(
    method: string,
    body?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
  listProjectIds(): Promise<string[]>;
  readProject(id: string): Promise<RawAgyProject | null>;
  listAvailableModels(): Promise<AgyModelOption[]>;
  createConversation(req: CreateConversationRequest): Promise<AgyConversation>;
  getConversation(conversationId: string): Promise<AgyConversation | null>;
  refreshMcpServer(serverName: string): Promise<void>;
}

export function createLsClient(options: LsClientOptions = {}): LsClient {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  let current: LsEndpoint | null = null;
  let inFlightDiscovery: Promise<LsEndpoint | null> | null = null;
  let lastAttemptMs = 0;

  // Seed immediately if static env vars exist (unless test.invalid)
  const initAddr = String(env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const initToken = String(env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_SERVER_CSRF_TOKEN || '').trim();
  if (initAddr && initAddr !== 'test.invalid' && initToken) {
    const proto = /^https:\/\//iu.test(initAddr) ? 'https' : 'http';
    const clean = initAddr.replace(/^https?:\/\//iu, '').replace(/\/+$/u, '');
    current = {
      addr: clean,
      baseUrl: `${proto}://${clean}`,
      csrfToken: initToken,
      isDynamic: false,
    };
  }

  async function getEndpoint(opts: { force?: boolean } = {}): Promise<LsEndpoint | null> {
    if (String(env.ANTIGRAVITY_LS_ADDRESS || '').trim() === 'test.invalid') {
      return null;
    }
    if (!opts.force && current?.baseUrl && current.csrfToken) {
      return current;
    }
    if (inFlightDiscovery) {
      return inFlightDiscovery;
    }
    const now = Date.now();
    if (!opts.force && lastAttemptMs > 0 && now - lastAttemptMs < DISCOVERY_COOLDOWN_MS) {
      return current;
    }
    lastAttemptMs = now;
    inFlightDiscovery = discoverLsEndpoint(options)
      .then((found) => {
        if (found) current = found;
        return current;
      })
      .finally(() => {
        inFlightDiscovery = null;
      });
    return inFlightDiscovery;
  }

  async function postConnectJson<T>(
    servicePrefix: string,
    method: string,
    body: Record<string, unknown>,
    isConversationService: boolean,
    timeoutMs: number,
  ): Promise<T> {
    let ep = await getEndpoint({ force: false });
    if (!ep) {
      throw new Error('Antigravity Language Server endpoint unavailable');
    }

    const doFetch = async (target: LsEndpoint): Promise<Response> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (isConversationService) {
        headers['Connect-Protocol-Version'] = '1';
        headers['x-antigravity-csrf-token'] = target.csrfToken;
      } else {
        headers['x-codeium-csrf-token'] = target.csrfToken;
      }
      return fetchFn(`${target.baseUrl}/${servicePrefix}/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    };

    let res: Response;
    const prevKey = `${ep.baseUrl}:${ep.csrfToken}`;
    try {
      res = await doFetch(ep);
    } catch (netErr) {
      const refreshed = await getEndpoint({ force: true });
      if (refreshed && `${refreshed.baseUrl}:${refreshed.csrfToken}` !== prevKey) {
        ep = refreshed;
        res = await doFetch(ep);
      } else {
        throw netErr;
      }
    }

    if (!res.ok && (res.status === 401 || res.status === 403)) {
      const refreshed = await getEndpoint({ force: true });
      if (refreshed && `${refreshed.baseUrl}:${refreshed.csrfToken}` !== prevKey) {
        res = await doFetch(refreshed);
      }
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new LsHttpError(`RPC ${servicePrefix}/${method} failed (${res.status})`, res.status, text);
    }

    return (await res.json()) as T;
  }

  return {
    getEndpoint,

    callLanguageServer<T = any>(method: string, body: Record<string, unknown> = {}, timeoutMs = 5_000) {
      return postConnectJson<T>(
        'exa.language_server_pb.LanguageServerService',
        method,
        body,
        false,
        timeoutMs,
      );
    },

    callConversationService<T = any>(
      method: string,
      body: Record<string, unknown> = {},
      timeoutMs = 10_000,
    ) {
      return postConnectJson<T>(
        'product.v1.ConversationService',
        method,
        body,
        true,
        timeoutMs,
      );
    },

    async listProjectIds(): Promise<string[]> {
      const data = await this.callLanguageServer<{ projectIds?: string[] }>('ListProjects', {});
      return Array.isArray(data?.projectIds) ? data.projectIds.filter(Boolean) : [];
    },

    async readProject(id: string): Promise<RawAgyProject | null> {
      try {
        const data = await this.callLanguageServer<{ project?: RawAgyProject }>('ReadProject', { id });
        return data?.project ?? null;
      } catch (err) {
        if (err instanceof LsHttpError && (err.status === 404 || err.status === 400)) {
          return null;
        }
        throw err;
      }
    },

    async listAvailableModels(): Promise<AgyModelOption[]> {
      try {
        const data = await this.callLanguageServer<{
          userStatus?: {
            cascadeModelConfigData?: {
              clientModelConfigs?: Array<{
                label?: string;
                modelOrAlias?: { model?: string; alias?: string };
                tagTitle?: string;
                quotaInfo?: { remainingFraction?: number };
                isRecommended?: boolean;
                supportsImages?: boolean;
              }>;
            };
          };
        }>('GetUserStatus', {}, 5_000);
        const configs = data?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
        if (!Array.isArray(configs) || configs.length === 0) {
          return MODEL_FALLBACK_OPTIONS.map((m) => ({ ...m }));
        }
        const seen = new Set<string>();
        const out: AgyModelOption[] = [];
        for (const item of configs) {
          const id = String(item?.modelOrAlias?.model || item?.modelOrAlias?.alias || '').trim();
          const label = String(item?.label || id).trim();
          if (!id || seen.has(id)) continue;
          seen.add(id);
          const opt: AgyModelOption = { id, label };
          if (typeof item?.tagTitle === 'string' && item.tagTitle.trim()) {
            opt.tagTitle = item.tagTitle.trim();
          }
          if (
            typeof item?.quotaInfo?.remainingFraction === 'number' &&
            Number.isFinite(item.quotaInfo.remainingFraction)
          ) {
            opt.remainingFraction = item.quotaInfo.remainingFraction;
          }
          if (typeof item?.isRecommended === 'boolean') {
            opt.isRecommended = item.isRecommended;
          }
          if (typeof item?.supportsImages === 'boolean') {
            opt.supportsImages = item.supportsImages;
          }
          out.push(opt);
        }
        return out.length > 0 ? out : MODEL_FALLBACK_OPTIONS.map((m) => ({ ...m }));
      } catch {
        return MODEL_FALLBACK_OPTIONS.map((m) => ({ ...m }));
      }
    },

    async createConversation(req: CreateConversationRequest): Promise<AgyConversation> {
      const payload: Record<string, unknown> = {};
      if (req.projectId) payload.projectId = req.projectId;
      if (req.projectId && req.environmentId) payload.environmentId = req.environmentId;
      if (req.title) payload.title = req.title;
      if (req.model) payload.model = req.model;
      if (req.tags?.length) payload.tags = req.tags;
      if (req.prompt?.length) payload.prompt = req.prompt;

      const data = await this.callConversationService<{ conversation?: AgyConversation }>(
        'CreateConversation',
        payload,
        15_000,
      );
      if (!data?.conversation?.id) {
        throw new Error('CreateConversation returned empty conversation id');
      }
      return data.conversation;
    },

    async getConversation(conversationId: string): Promise<AgyConversation | null> {
      try {
        const data = await this.callConversationService<AgyConversation & { conversation?: AgyConversation }>(
          'GetConversation',
          { conversationId },
          6_000,
        );
        const conv = data?.conversation ?? data;
        return conv?.id ? conv : null;
      } catch (err) {
        if (err instanceof LsHttpError && err.status === 404) {
          return null;
        }
        throw err;
      }
    },

    async refreshMcpServer(serverName: string): Promise<void> {
      await this.callLanguageServer('RefreshMcpServers', { serverName }, 8_000);
    },
  };
}
