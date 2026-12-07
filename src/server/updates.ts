import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PLUGIN_DISPLAY_NAME, PLUGIN_NAME, PLUGIN_VERSION } from '../shared/constants';
import type { UpdateCheckStatus, UpdateInstallState, UpdateNotice } from '../shared/types';
import { getFileMtimeMs, readJsonSafe, writeJsonAtomic } from './data-dir';

export const DEFAULT_GITHUB_URL = 'https://github.com/yanguirong/agy-plugin-notes';
export const DEFAULT_UPDATE_CHECK_TTL_MS = 12 * 60 * 60 * 1000;
export const DEFAULT_BOOT_UPDATE_MIN_AGE_MS = 60 * 60 * 1000;
const RATE_LIMIT_RETRY_MS = 3_600_000;
const MAX_RELEASE_JSON_BYTES = 1024 * 1024;
const MAX_NOTES_CHARS = 12_000;

export function computeUpdateSignature(
  notice: UpdateNotice,
  install: UpdateInstallState,
): string {
  return [
    notice.status,
    notice.version,
    notice.dismissedVersion,
    notice.checkedAtMs,
    notice.canInstall ? '1' : '0',
    install.status,
    install.version ?? '',
    install.error ?? '',
  ].join('|');
}

export interface PluginManifestInfo {
  name: string;
  displayName: string;
  version: string;
  githubUrl: string;
}

export interface UpdateAssetInfo {
  name: string;
  url: string;
  sha256?: string;
  checksumUrl?: string;
}

export interface UpdateCheckOutcome {
  status: UpdateCheckStatus;
  currentVersion: string;
  version?: string;
  releaseUrl?: string;
  notes?: string;
  canInstall?: boolean;
  asset?: UpdateAssetInfo;
  githubUrl: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface PersistedLatest {
  status: 'available' | 'current';
  version: string;
  releaseUrl: string;
  notes: string;
  canInstall: boolean;
}

interface PersistedCheckState {
  checkedAtMs: number;
  rateLimitedUntilMs: number;
  dismissedVersion: string;
  latest: PersistedLatest | null;
}

function normalizeGithubUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('git+https://')) {
    trimmed = trimmed.slice('git+'.length);
  }
  const repo = parseGithubRepo(trimmed);
  return repo ? `https://github.com/${repo.owner}/${repo.repo}` : trimmed;
}

export function readPluginManifestInfo(pluginRoot: string): PluginManifestInfo {
  const readJson = (fileName: string): Record<string, any> | null => {
    const filePath = path.join(pluginRoot, fileName);
    if (!existsSync(filePath)) return null;
    try {
      return JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, any>;
    } catch {
      return null;
    }
  };

  const manifest = readJson('plugin.json');
  const pkg = readJson('package.json');

  const rawVersion =
    (typeof manifest?.version === 'string' && manifest.version.trim()) ||
    (typeof pkg?.version === 'string' && pkg.version.trim()) ||
    PLUGIN_VERSION;

  const version = rawVersion.replace(/^v/i, '');
  const rawRepo =
    (typeof manifest?.homepage === 'string' && manifest.homepage) ||
    (typeof manifest?.repository?.url === 'string' && manifest.repository.url) ||
    (typeof pkg?.repository?.url === 'string' && pkg.repository.url) ||
    DEFAULT_GITHUB_URL;

  const githubUrl = normalizeGithubUrl(rawRepo) || DEFAULT_GITHUB_URL;
  const displayName =
    (typeof manifest?.displayName === 'string' && manifest.displayName.trim()) ||
    PLUGIN_DISPLAY_NAME;

  return {
    name: typeof manifest?.name === 'string' && manifest.name.trim() ? manifest.name.trim() : PLUGIN_NAME,
    displayName,
    version,
    githubUrl,
  };
}

export function parseGithubRepo(url: string): { owner: string; repo: string } | null {
  try {
    const value = new URL(url);
    const match = value.pathname.match(/^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
    const repo = match?.[2]?.replace(/\.git$/i, '');
    if (
      value.protocol === 'https:' &&
      value.hostname === 'github.com' &&
      !value.port &&
      !value.username &&
      !value.password &&
      !value.search &&
      !value.hash &&
      match &&
      repo
    ) {
      return { owner: match[1], repo };
    }
  } catch {
    // invalid URL
  }
  return null;
}

export function compareVersions(a: string, b: string): number | null {
  const parse = (value: string) =>
    String(value)
      .trim()
      .match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;

  for (let i = 1; i <= 3; i += 1) {
    const left = BigInt(x[i]);
    const right = BigInt(y[i]);
    if (left !== right) return left > right ? 1 : -1;
  }

  if (!x[4] && !y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;

  const left = x[4].split('.');
  const right = y[4].split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if (left[i] === undefined) return -1;
    if (right[i] === undefined) return 1;
    if (left[i] === right[i]) continue;
    const ln = /^\d+$/.test(left[i]);
    const rn = /^\d+$/.test(right[i]);
    if (ln && rn) return BigInt(left[i]) > BigInt(right[i]) ? 1 : -1;
    if (ln !== rn) return ln ? -1 : 1;
    return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export function isSameMajorVersion(current: string, next: string): boolean {
  const parseMajor = (v: string) =>
    String(v || '')
      .trim()
      .match(/^v?(0|[1-9]\d*)\.\d+\.\d+/)?.[1] ?? null;
  const a = parseMajor(current);
  const b = parseMajor(next);
  return a !== null && b !== null && a === b;
}

export async function checkForUpdates(options: {
  currentVersion: string;
  githubUrl?: string;
  fetcher?: FetchLike;
}): Promise<UpdateCheckOutcome> {
  const { currentVersion, githubUrl = DEFAULT_GITHUB_URL, fetcher = fetch } = options;
  if (!githubUrl.trim()) {
    return { status: 'unconfigured', currentVersion, githubUrl: '' };
  }
  const repo = parseGithubRepo(githubUrl);
  if (!repo) {
    return { status: 'invalid-config', currentVersion, githubUrl };
  }

  const cleanUrl = `https://github.com/${repo.owner}/${repo.repo}`;
  const response = await fetcher(
    `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `${PLUGIN_NAME}/${currentVersion}`,
      },
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    },
  );

  if (response.status === 404) {
    return { status: 'no-release', currentVersion, githubUrl: cleanUrl };
  }
  if (response.status === 403 || response.status === 429) {
    return { status: 'rate-limited', currentVersion, githubUrl: cleanUrl };
  }
  if (!response.ok) {
    throw new Error(`更新服务暂时不可用 (HTTP ${response.status})`);
  }

  const content = await response.text();
  if (Buffer.byteLength(content, 'utf8') > MAX_RELEASE_JSON_BYTES) {
    throw new Error('更新信息过大');
  }

  const release = JSON.parse(content) as Record<string, any>;
  const tagName = typeof release?.tag_name === 'string' ? release.tag_name : '';
  const comparison = compareVersions(tagName, currentVersion);
  if (release?.draft || release?.prerelease || comparison === null) {
    return { status: 'unsupported-release', currentVersion, githubUrl: cleanUrl };
  }

  const version = tagName.replace(/^v/i, '');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const candidateNames = [`${PLUGIN_NAME}-v${version}.zip`, `${PLUGIN_NAME}.zip`];
  const asset = candidateNames
    .map((name) =>
      assets.find((item: any) => item?.name === name && item?.state === 'uploaded'),
    )
    .find(Boolean);

  const checksum = asset
    ? assets.find(
        (item: any) => item?.name === `${asset.name}.sha256` && item?.state === 'uploaded',
      )
    : undefined;

  const base = `https://github.com/${repo.owner}/${repo.repo}/releases/download/${encodeURIComponent(tagName)}/`;
  const digest =
    typeof asset?.digest === 'string'
      ? asset.digest.match(/^sha256:([a-f0-9]{64})$/i)?.[1]?.toLowerCase()
      : undefined;

  const canInstall = Boolean(asset && (digest || checksum));

  return {
    status: comparison > 0 ? 'available' : 'current',
    currentVersion,
    version,
    releaseUrl: `https://github.com/${repo.owner}/${repo.repo}/releases/tag/${encodeURIComponent(tagName)}`,
    notes: typeof release.body === 'string' ? release.body.slice(0, MAX_NOTES_CHARS) : '',
    canInstall,
    asset: asset
      ? {
          name: String(asset.name),
          url: base + encodeURIComponent(String(asset.name)),
          ...(digest ? { sha256: digest } : {}),
          ...(checksum ? { checksumUrl: base + encodeURIComponent(String(checksum.name)) } : {}),
        }
      : undefined,
    githubUrl: cleanUrl,
  };
}

export interface UpdateCheckStore {
  snapshot(currentVersion: string): Promise<UpdateNotice>;
  recordResult(result: UpdateCheckOutcome, currentVersion: string): Promise<UpdateNotice>;
  dismiss(version: string, currentVersion: string): Promise<UpdateNotice>;
  autoCheck(options: {
    currentVersion: string;
    force?: boolean;
    autoEnabled?: boolean;
    onBoot?: boolean;
  }): Promise<UpdateNotice>;
}

export function createUpdateCheckStore(
  dataDir: string,
  options: {
    githubUrl?: string;
    now?: () => number;
    ttlMs?: number;
    bootMinAgeMs?: number;
    check?: (opts: { currentVersion: string; githubUrl: string }) => Promise<UpdateCheckOutcome>;
  } = {},
): UpdateCheckStore {
  const githubUrl = options.githubUrl ?? DEFAULT_GITHUB_URL;
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? DEFAULT_UPDATE_CHECK_TTL_MS;
  const bootMinAgeMs = Math.min(ttlMs, options.bootMinAgeMs ?? DEFAULT_BOOT_UPDATE_MIN_AGE_MS);
  const check =
    options.check ??
    ((opts: { currentVersion: string; githubUrl: string }) => checkForUpdates(opts));
  const filePath = path.join(dataDir, 'update-check.json');
  let queue: Promise<unknown> = Promise.resolve();
  let cachedState: PersistedCheckState | null = null;
  let cachedMtime = -1;

  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  }

  function cloneState(state: PersistedCheckState): PersistedCheckState {
    return {
      checkedAtMs: state.checkedAtMs,
      rateLimitedUntilMs: state.rateLimitedUntilMs,
      dismissedVersion: state.dismissedVersion,
      latest: state.latest ? { ...state.latest } : null,
    };
  }

  async function load(): Promise<PersistedCheckState> {
    const mtime = await getFileMtimeMs(filePath);
    if (cachedState && mtime === cachedMtime) {
      return cloneState(cachedState);
    }
    const parsed = mtime > 0 ? await readJsonSafe<any>(filePath, null) : null;
    if (!parsed || typeof parsed !== 'object') {
      const empty: PersistedCheckState = {
        checkedAtMs: 0,
        rateLimitedUntilMs: 0,
        dismissedVersion: '',
        latest: null,
      };
      cachedState = empty;
      cachedMtime = mtime;
      return cloneState(empty);
    }
    const rawLatest = parsed.latest;
    const latest: PersistedLatest | null =
      rawLatest &&
      typeof rawLatest === 'object' &&
      (rawLatest.status === 'available' || rawLatest.status === 'current')
        ? {
            status: rawLatest.status,
            version: typeof rawLatest.version === 'string' ? rawLatest.version : '',
            releaseUrl: typeof rawLatest.releaseUrl === 'string' ? rawLatest.releaseUrl : '',
            notes: typeof rawLatest.notes === 'string' ? rawLatest.notes.slice(0, MAX_NOTES_CHARS) : '',
            canInstall: Boolean(rawLatest.canInstall),
          }
        : null;
    const next: PersistedCheckState = {
      checkedAtMs: Number.isFinite(parsed.checkedAtMs) ? Number(parsed.checkedAtMs) : 0,
      rateLimitedUntilMs: Number.isFinite(parsed.rateLimitedUntilMs)
        ? Number(parsed.rateLimitedUntilMs)
        : 0,
      dismissedVersion: typeof parsed.dismissedVersion === 'string' ? parsed.dismissedVersion : '',
      latest,
    };
    cachedState = next;
    cachedMtime = mtime;
    return cloneState(next);
  }

  async function save(state: PersistedCheckState): Promise<void> {
    const ok = await writeJsonAtomic(filePath, state)
      .then(() => true)
      .catch(() => false);
    if (ok) {
      cachedState = cloneState(state);
      cachedMtime = await getFileMtimeMs(filePath);
    }
  }

  function compactLatest(result: UpdateCheckOutcome | null | undefined): PersistedLatest | null {
    if (!result || (result.status !== 'available' && result.status !== 'current')) return null;
    return {
      status: result.status,
      version: typeof result.version === 'string' ? result.version : '',
      releaseUrl: typeof result.releaseUrl === 'string' ? result.releaseUrl : '',
      notes: typeof result.notes === 'string' ? result.notes.slice(0, MAX_NOTES_CHARS) : '',
      canInstall: Boolean(result.canInstall),
    };
  }

  function formatReply(
    state: PersistedCheckState,
    currentVersion: string,
    { cached = true, checkStatus }: { cached?: boolean; checkStatus?: UpdateCheckStatus } = {},
  ): UpdateNotice {
    let latest = state.latest;
    if (
      latest?.version &&
      currentVersion &&
      (compareVersions(currentVersion, latest.version) ?? -1) >= 0
    ) {
      latest = { ...latest, status: 'current' };
    }
    const status: UpdateCheckStatus =
      latest?.status === 'available'
        ? 'available'
        : latest?.status === 'current'
          ? 'current'
          : 'idle';
    const dismissedVersion =
      state.dismissedVersion &&
      currentVersion &&
      (compareVersions(currentVersion, state.dismissedVersion) ?? -1) >= 0
        ? ''
        : state.dismissedVersion;

    return {
      status,
      currentVersion,
      version: latest?.version || '',
      releaseUrl: latest?.releaseUrl || '',
      notes: latest?.notes || '',
      canInstall: Boolean(latest?.canInstall && status === 'available'),
      dismissedVersion,
      checkedAtMs: state.checkedAtMs || 0,
      cached,
      githubUrl,
      ...(checkStatus ? { checkStatus } : {}),
    };
  }

  return {
    snapshot(currentVersion: string) {
      return enqueue(async () => formatReply(await load(), currentVersion, { cached: true }));
    },

    recordResult(result: UpdateCheckOutcome, currentVersion: string) {
      return enqueue(async () => {
        const state = await load();
        const nextLatest = compactLatest(result);
        if (nextLatest) {
          state.checkedAtMs = now();
          state.rateLimitedUntilMs = 0;
          state.latest = nextLatest;
        }
        if (
          state.dismissedVersion &&
          currentVersion &&
          (compareVersions(currentVersion, state.dismissedVersion) ?? -1) >= 0
        ) {
          state.dismissedVersion = '';
        }
        await save(state);
        return formatReply(state, currentVersion, {
          cached: false,
          checkStatus: nextLatest ? undefined : result.status,
        });
      });
    },

    dismiss(version: string, currentVersion: string) {
      return enqueue(async () => {
        const state = await load();
        const clean = String(version || '').trim().replace(/^v/i, '');
        state.dismissedVersion = /^\d+\.\d+\.\d+/.test(clean) ? clean : '';
        await save(state);
        return formatReply(state, currentVersion, { cached: true });
      });
    },

    autoCheck({ currentVersion, force = false, autoEnabled = true, onBoot = false }) {
      return enqueue(async () => {
        const state = await load();
        if (
          state.latest?.version &&
          currentVersion &&
          (compareVersions(currentVersion, state.latest.version) ?? -1) >= 0
        ) {
          state.latest = { ...state.latest, status: 'current' };
        }
        if (
          state.dismissedVersion &&
          currentVersion &&
          (compareVersions(currentVersion, state.dismissedVersion) ?? -1) >= 0
        ) {
          state.dismissedVersion = '';
        }

        const ts = now();
        const elapsed = state.checkedAtMs ? ts - state.checkedAtMs : Infinity;
        const rateLimited = state.rateLimitedUntilMs > 0 && ts < state.rateLimitedUntilMs;
        const effectiveTtl = onBoot ? bootMinAgeMs : ttlMs;
        const shouldFetch = Boolean(
          force ||
            (autoEnabled && !rateLimited && (!state.checkedAtMs || elapsed >= effectiveTtl)),
        );
        if (!shouldFetch) {
          return formatReply(state, currentVersion, { cached: true });
        }

        try {
          const result = await check({ currentVersion, githubUrl });
          const nextLatest = compactLatest(result);
          if (nextLatest) {
            state.checkedAtMs = ts;
            state.rateLimitedUntilMs = 0;
            state.latest = nextLatest;
            await save(state);
            return formatReply(state, currentVersion, { cached: false });
          }
          if (result.status === 'rate-limited') {
            state.rateLimitedUntilMs = ts + RATE_LIMIT_RETRY_MS;
            state.checkedAtMs = ts - Math.max(0, ttlMs - RATE_LIMIT_RETRY_MS);
            await save(state);
          }
          return formatReply(state, currentVersion, {
            cached: false,
            checkStatus: result.status,
          });
        } catch {
          return formatReply(state, currentVersion, {
            cached: true,
            checkStatus: 'error',
          });
        }
      });
    },
  };
}
