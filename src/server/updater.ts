import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { PLUGIN_NAME } from '../shared/constants';
import type { UpdateInstallState } from '../shared/types';
import { readJsonSyncSafe, writeJsonAtomic } from './data-dir';
import {
  checkForUpdates,
  compareVersions,
  DEFAULT_GITHUB_URL,
  type FetchLike,
  type UpdateCheckOutcome,
} from './updates';

const MANAGED_RUNTIME_ITEMS = [
  'plugin.json',
  'mcp_config.json',
  'README.md',
  'LICENSE',
  'assets',
  'skills',
  'dist',
] as const;

const REQUIRED_RUNTIME_FILES = [
  'plugin.json',
  'mcp_config.json',
  'dist/mcp-server.mjs',
  'dist/app.html',
] as const;

const MAX_ZIP_BYTES = 32 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const IN_PROGRESS_TIMEOUT_MS = 180_000;
const TERMINAL_STALE_MS = 600_000;

export interface ExtractedZipEntry {
  relPath: string;
  data: Buffer;
  sha256: string;
}

export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isSafeRelativeEntry(relPath: string): boolean {
  if (!relPath || relPath.length > 240) return false;
  if (relPath.includes('\\') || relPath.includes(':') || relPath.startsWith('/')) return false;
  const parts = relPath.split('/');
  return parts.every(
    (part) =>
      Boolean(part) &&
      part !== '.' &&
      part !== '..' &&
      !/[ .]$/.test(part) &&
      !/[\x00-\x1f<>"|?*]/.test(part) &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
  );
}

/**
 * Parse and validate a standard ZIP archive purely with Node built-in `node:zlib`
 * (no external `unzip` or PowerShell process).
 */
export function parseAndValidateZip(
  zipBytes: Buffer,
  expectedVersion?: string,
  currentVersion?: string,
): { version: string; entries: ExtractedZipEntry[] } {
  if (zipBytes.length < 22 || zipBytes[0] !== 0x50 || zipBytes[1] !== 0x4b) {
    throw new Error('更新包格式无效（非有效 ZIP 文件）');
  }

  let eocdOffset = -1;
  const minScan = Math.max(0, zipBytes.length - 22 - 65535);
  for (let i = zipBytes.length - 22; i >= minScan; i -= 1) {
    if (zipBytes.readUInt32LE(i) === 0x06054b50) {
      const commentLen = zipBytes.readUInt16LE(i + 20);
      if (i + 22 + commentLen === zipBytes.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('更新包结构损坏（缺少中央目录结尾）');
  }

  const totalEntries = zipBytes.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBytes.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBytes.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ZIP_ENTRIES || cdOffset + cdSize > eocdOffset) {
    throw new Error('更新包目录超出限制或已损坏');
  }

  const rawFiles: Array<{ rawPath: string; data: Buffer }> = [];
  let totalUncompressed = 0;
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (pos + 46 > cdOffset + cdSize || zipBytes.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('更新包中央目录损坏');
    }
    const method = zipBytes.readUInt16LE(pos + 10);
    const crc = zipBytes.readUInt32LE(pos + 16);
    const compSize = zipBytes.readUInt32LE(pos + 20);
    const uncompSize = zipBytes.readUInt32LE(pos + 24);
    const nameLen = zipBytes.readUInt16LE(pos + 28);
    const extraLen = zipBytes.readUInt16LE(pos + 30);
    const commentLen = zipBytes.readUInt16LE(pos + 32);
    const externalAttr = zipBytes.readUInt32LE(pos + 38);
    const localOffset = zipBytes.readUInt32LE(pos + 42);

    const rawName = zipBytes.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    const unixType = (externalAttr >>> 16) & 0o170000;
    if (unixType === 0o120000) {
      throw new Error('更新包包含非法符号链接');
    }

    if (rawName.endsWith('/')) continue;
    if (!isSafeRelativeEntry(rawName)) {
      throw new Error(`更新包包含非法路径: ${rawName}`);
    }

    if (localOffset + 30 > cdOffset || zipBytes.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`更新包条目头损坏: ${rawName}`);
    }
    const lhNameLen = zipBytes.readUInt16LE(localOffset + 26);
    const lhExtraLen = zipBytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > cdOffset) {
      throw new Error(`更新包数据越界: ${rawName}`);
    }

    totalUncompressed += uncompSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('更新包解压后体积超出限制');
    }

    const compressed = zipBytes.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      data = inflateRawSync(compressed, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
    } else {
      throw new Error(`不支持的 ZIP 压缩算法 (${method})`);
    }

    if (data.length !== uncompSize || crc32(data) !== crc) {
      throw new Error(`更新包文件校验失败: ${rawName}`);
    }
    rawFiles.push({ rawPath: rawName, data });
  }

  if (rawFiles.length === 0) {
    throw new Error('更新包为空');
  }

  // Strip single top-level wrapper folder (e.g. `agy-plugin-notes/`) if present
  const hasFlatManifest = rawFiles.some((f) => f.rawPath === 'plugin.json');
  let prefix = '';
  if (!hasFlatManifest) {
    const firstSeg = rawFiles[0].rawPath.split('/')[0];
    if (
      firstSeg &&
      rawFiles.every((f) => f.rawPath.startsWith(`${firstSeg}/`)) &&
      rawFiles.some((f) => f.rawPath === `${firstSeg}/plugin.json`)
    ) {
      prefix = `${firstSeg}/`;
    }
  }

  const seenLower = new Set<string>();
  const entries: ExtractedZipEntry[] = [];
  for (const file of rawFiles) {
    const relPath = prefix ? file.rawPath.slice(prefix.length) : file.rawPath;
    if (!isSafeRelativeEntry(relPath)) {
      throw new Error(`更新包包含无效路径: ${relPath}`);
    }
    const lower = relPath.toLowerCase();
    if (seenLower.has(lower)) {
      throw new Error(`更新包包含重复文件: ${relPath}`);
    }
    seenLower.add(lower);
    entries.push({
      relPath,
      data: file.data,
      sha256: sha256Hex(file.data),
    });
  }

  for (const req of REQUIRED_RUNTIME_FILES) {
    if (!seenLower.has(req.toLowerCase())) {
      throw new Error(`更新包缺少必需文件: ${req}`);
    }
  }

  const manifestEntry = entries.find((e) => e.relPath === 'plugin.json');
  let manifest: Record<string, any>;
  try {
    manifest = JSON.parse(manifestEntry!.data.toString('utf8')) as Record<string, any>;
  } catch {
    throw new Error('更新包 plugin.json 格式无效');
  }

  if (manifest?.name !== PLUGIN_NAME) {
    throw new Error('更新包插件标识不匹配');
  }
  const version = typeof manifest?.version === 'string' ? manifest.version.trim().replace(/^v/i, '') : '';
  if (!version || compareVersions(version, '0.0.0') === null) {
    throw new Error('更新包版本号无效');
  }
  if (expectedVersion && compareVersions(version, expectedVersion) !== 0) {
    throw new Error(`更新包版本 (${version}) 与目标版本 (${expectedVersion}) 不一致`);
  }
  if (currentVersion && (compareVersions(version, currentVersion) ?? -1) <= 0) {
    throw new Error(`更新包版本 (${version}) 不高于当前版本 (${currentVersion})，已拒绝降级`);
  }

  return { version, entries };
}

function isAllowedDownloadUrl(rawUrl: string, allowRedirectHosts: boolean): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    if (u.hostname === 'github.com') return true;
    return allowRedirectHosts && u.hostname.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

async function downloadGithubBytes(
  url: string,
  fetcher: FetchLike,
  maxBytes: number,
): Promise<Buffer> {
  if (!isAllowedDownloadUrl(url, false)) {
    throw new Error('更新下载地址无效');
  }
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetcher(url, {
        signal: AbortSignal.timeout(90_000),
        redirect: 'follow',
      });
      if (!response.ok) {
        throw new Error(`下载更新文件失败 (HTTP ${response.status})`);
      }
      if (response.url && !isAllowedDownloadUrl(response.url, true)) {
        throw new Error('更新下载跳转地址无效');
      }
      const ab = await response.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length > maxBytes) {
        throw new Error('更新文件超过大小限制');
      }
      return buf;
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error ?? '');
      if (attempt === 0 && !/地址无效|超过大小限制|HTTP 4\d\d/.test(msg)) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

function assertOwnedChild(rootDir: string, targetPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`路径越界: ${targetPath}`);
  }
  return resolvedTarget;
}

function pruneExtraneous(targetDir: string, referenceDir: string): void {
  if (!existsSync(targetDir) || !existsSync(referenceDir)) return;
  for (const name of readdirSync(targetDir)) {
    const targetChild = path.join(targetDir, name);
    const refChild = path.join(referenceDir, name);
    if (!existsSync(refChild)) {
      rmSync(targetChild, { recursive: true, force: true });
    } else if (lstatSync(targetChild).isDirectory() && lstatSync(refChild).isDirectory()) {
      pruneExtraneous(targetChild, refChild);
    }
  }
}

function backupManagedItems(pluginRoot: string, backupDir: string): string[] {
  const backedUp: string[] = [];
  mkdirSync(backupDir, { recursive: true });
  for (const item of MANAGED_RUNTIME_ITEMS) {
    const src = path.join(pluginRoot, item);
    if (!existsSync(src)) continue;
    const dest = assertOwnedChild(backupDir, path.join(backupDir, item));
    cpSync(src, dest, { recursive: true, force: true });
    backedUp.push(item);
  }
  return backedUp;
}

function restoreManagedItems(pluginRoot: string, backupDir: string, backedUpItems: string[]): void {
  const backedSet = new Set(backedUpItems);
  for (const item of MANAGED_RUNTIME_ITEMS) {
    const target = assertOwnedChild(pluginRoot, path.join(pluginRoot, item));
    if (!backedSet.has(item)) {
      rmSync(target, { recursive: true, force: true });
      continue;
    }
    const backupItem = assertOwnedChild(backupDir, path.join(backupDir, item));
    if (lstatSync(backupItem).isDirectory()) {
      mkdirSync(target, { recursive: true });
      cpSync(backupItem, target, { recursive: true, force: true });
      pruneExtraneous(target, backupItem);
    } else {
      mkdirSync(path.dirname(target), { recursive: true });
      cpSync(backupItem, target, { force: true });
    }
  }
}

function installStagedEntries(
  pluginRoot: string,
  stageDir: string,
  entries: ExtractedZipEntry[],
): void {
  const topManagedDirs = new Set(
    entries.map((e) => e.relPath.split('/')[0]).filter((name) => name === 'assets' || name === 'skills' || name === 'dist'),
  );

  for (const entry of entries) {
    const top = entry.relPath.split('/')[0];
    if (!(MANAGED_RUNTIME_ITEMS as readonly string[]).includes(top)) continue;
    const src = assertOwnedChild(stageDir, path.join(stageDir, entry.relPath));
    const dest = assertOwnedChild(pluginRoot, path.join(pluginRoot, entry.relPath));
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(src, dest, { force: true });
  }

  for (const dirName of topManagedDirs) {
    const stageSub = path.join(stageDir, dirName);
    const targetSub = assertOwnedChild(pluginRoot, path.join(pluginRoot, dirName));
    if (existsSync(stageSub) && existsSync(targetSub)) {
      pruneExtraneous(targetSub, stageSub);
    }
  }

  for (const entry of entries) {
    const top = entry.relPath.split('/')[0];
    if (!(MANAGED_RUNTIME_ITEMS as readonly string[]).includes(top)) continue;
    const dest = assertOwnedChild(pluginRoot, path.join(pluginRoot, entry.relPath));
    const diskBytes = readFileSync(dest);
    if (sha256Hex(diskBytes) !== entry.sha256) {
      throw new Error(`安装后文件校验失败: ${entry.relPath}`);
    }
  }
}

function fileSha(filePath: string): string | null {
  return existsSync(filePath) ? sha256Hex(readFileSync(filePath)) : null;
}

function detectUpdateChanges(pluginRoot: string, entries: ExtractedZipEntry[]) {
  const byPath = new Map(entries.map((e) => [e.relPath, e]));
  const uiChanged = fileSha(path.join(pluginRoot, 'dist', 'app.html')) !== (byPath.get('dist/app.html')?.sha256 ?? null);

  const stripVersion = (raw: Buffer) => {
    const obj = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    delete obj.version;
    return JSON.stringify(obj);
  };
  let metadataChanged =
    fileSha(path.join(pluginRoot, 'mcp_config.json')) !== (byPath.get('mcp_config.json')?.sha256 ?? null);
  if (!metadataChanged) {
    try {
      const oldP = path.join(pluginRoot, 'plugin.json');
      const newE = byPath.get('plugin.json');
      metadataChanged = !existsSync(oldP) || !newE || stripVersion(readFileSync(oldP)) !== stripVersion(newE.data);
    } catch {
      metadataChanged = true;
    }
  }
  if (!metadataChanged) {
    metadataChanged = entries
      .filter((e) => e.relPath.startsWith('skills/'))
      .some((e) => fileSha(path.join(pluginRoot, e.relPath)) !== e.sha256);
  }
  return { uiChanged, metadataChanged };
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code !== 'ESRCH';
  }
}

export interface PluginUpdater {
  getStatus(): UpdateInstallState;
  startUpdate(options: {
    expectedVersion: string;
    fetcher?: FetchLike;
    verifyInstalled?: (opts: { pluginRoot: string; version: string }) => Promise<void> | void;
  }): Promise<UpdateInstallState>;
  waitForIdle(): Promise<void>;
}

export function createPluginUpdater(options: {
  pluginRoot: string;
  dataDir: string;
  bootVersion: string;
  githubUrl?: string;
  checkFn?: (opts: { currentVersion: string; githubUrl: string }) => Promise<UpdateCheckOutcome>;
  fetcher?: FetchLike;
  allowGitRepoOverwrite?: boolean;
}): PluginUpdater {
  const {
    pluginRoot,
    dataDir,
    bootVersion,
    githubUrl = DEFAULT_GITHUB_URL,
    checkFn = (opts) => checkForUpdates({ ...opts, fetcher: options.fetcher }),
    fetcher = fetch,
    allowGitRepoOverwrite = false,
  } = options;

  const updatesDir = path.join(dataDir, 'updates');
  const statePath = path.join(updatesDir, 'update-state.json');
  const lockPath = path.join(updatesDir, 'update.lock');
  let activeJob: Promise<void> | null = null;
  let preparing = false;

  function readState(): UpdateInstallState {
    const parsed = readJsonSyncSafe<UpdateInstallState | null>(statePath, null);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.status !== 'string') {
      return { status: 'idle' };
    }
    const at = Number(parsed.at ?? 0);
    if (
      ['preparing', 'downloading', 'verifying', 'installing'].includes(parsed.status) &&
      at > 0 &&
      Date.now() - at > IN_PROGRESS_TIMEOUT_MS
    ) {
      return { status: 'failed', version: parsed.version, error: '更新超时', at };
    }
    if (
      parsed.status === 'completed' &&
      parsed.version &&
      (compareVersions(bootVersion, parsed.version) ?? -1) >= 0
    ) {
      try {
        unlinkSync(statePath);
      } catch {
        // ignore cleanup error
      }
      return { status: 'idle' };
    }
    if (
      (parsed.status === 'failed' || parsed.status === 'rolled-back') &&
      ((parsed.version && (compareVersions(bootVersion, parsed.version) ?? -1) >= 0) ||
        (at > 0 && Date.now() - at > TERMINAL_STALE_MS))
    ) {
      try {
        unlinkSync(statePath);
      } catch {
        // ignore cleanup error
      }
      return { status: 'idle' };
    }
    return parsed;
  }

  async function writeState(next: UpdateInstallState): Promise<void> {
    await writeJsonAtomic(statePath, { ...next, at: Date.now() }).catch(() => undefined);
  }

  function acquireLock(): string {
    const nonce = randomUUID();
    mkdirSync(updatesDir, { recursive: true });
    let handle: number;
    try {
      handle = openSync(lockPath, 'wx');
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      const prev = readJsonSyncSafe<{ pid?: number } | null>(lockPath, null);
      if (prev?.pid && isPidAlive(prev.pid)) {
        throw new Error('更新正在进行中');
      }
      unlinkSync(lockPath);
      handle = openSync(lockPath, 'wx');
    }
    writeFileSync(handle, JSON.stringify({ pid: process.pid, nonce }));
    closeSync(handle);
    return nonce;
  }

  function releaseLock(nonce: string | undefined): void {
    if (!nonce) return;
    try {
      const prev = readJsonSyncSafe<{ nonce?: string } | null>(lockPath, null);
      if (prev?.nonce === nonce) {
        unlinkSync(lockPath);
      }
    } catch {
      // ignore cleanup error
    }
  }

  return {
    getStatus() {
      return readState();
    },

    async waitForIdle() {
      if (activeJob) {
        await activeJob.catch(() => undefined);
      }
    },

    async startUpdate({ expectedVersion, fetcher: jobFetcher, verifyInstalled }) {
      const current = readState();
      if (
        preparing ||
        activeJob ||
        (['preparing', 'downloading', 'verifying', 'installing'].includes(current.status) &&
          Number(current.at ?? 0) > 0 &&
          Date.now() - Number(current.at ?? 0) < IN_PROGRESS_TIMEOUT_MS)
      ) {
        throw new Error('更新正在进行中');
      }

      if (!allowGitRepoOverwrite && existsSync(path.join(pluginRoot, '.git'))) {
        throw new Error('当前为源码开发目录（含 .git），已禁止覆盖更新，请使用 git pull');
      }

      preparing = true;
      let lockNonce: string | undefined;
      try {
        lockNonce = acquireLock();
        const check = await checkFn({ currentVersion: bootVersion, githubUrl });
        if (check.status !== 'available' || check.version !== expectedVersion) {
          throw new Error('版本信息已变化，请重新检查更新');
        }
        if (!check.canInstall || !check.asset) {
          throw new Error('此版本未提供可校验的安装包');
        }

        const initialState: UpdateInstallState = {
          status: 'preparing',
          version: check.version,
          previousVersion: bootVersion,
          at: Date.now(),
        };
        await writeState(initialState);

        const effectiveFetcher = jobFetcher ?? fetcher;
        const jobId = randomUUID();
        const stageDir = path.join(updatesDir, 'staging', jobId);
        const backupDir = path.join(updatesDir, 'backups', jobId);
        const asset = check.asset;
        const targetVersion = check.version;
        const nonce = lockNonce;
        lockNonce = undefined;

        activeJob = (async () => {
          let backedUpItems: string[] = [];
          let beganReplace = false;
          let rolledBack = false;
          try {
            await writeState({
              status: 'downloading',
              version: targetVersion,
              previousVersion: bootVersion,
            });

            let expectedSha = asset.sha256;
            if (!expectedSha && asset.checksumUrl) {
              const shaBytes = await downloadGithubBytes(asset.checksumUrl, effectiveFetcher, 4096);
              const text = shaBytes.toString('utf8').trim();
              const match = text.match(/^([a-f0-9]{64})\s+\*?([^\r\n]+)$/i);
              if (!match || match[2] !== asset.name) {
                throw new Error('校验文件格式无效或文件名不匹配');
              }
              expectedSha = match[1].toLowerCase();
            }
            if (!/^[a-f0-9]{64}$/.test(expectedSha || '')) {
              throw new Error('安装包缺少 SHA-256 校验信息');
            }

            const zipBytes = await downloadGithubBytes(asset.url, effectiveFetcher, MAX_ZIP_BYTES);

            await writeState({
              status: 'verifying',
              version: targetVersion,
              previousVersion: bootVersion,
            });

            if (sha256Hex(zipBytes) !== expectedSha) {
              throw new Error('安装包 SHA-256 校验失败');
            }

            const parsed = parseAndValidateZip(zipBytes, targetVersion, bootVersion);
            mkdirSync(stageDir, { recursive: true });
            for (const entry of parsed.entries) {
              const dest = assertOwnedChild(stageDir, path.join(stageDir, entry.relPath));
              mkdirSync(path.dirname(dest), { recursive: true });
              writeFileSync(dest, entry.data);
            }

            await writeState({
              status: 'installing',
              version: targetVersion,
              previousVersion: bootVersion,
            });

            const { uiChanged, metadataChanged } = detectUpdateChanges(pluginRoot, parsed.entries);
            backedUpItems = backupManagedItems(pluginRoot, backupDir);
            beganReplace = true;
            installStagedEntries(pluginRoot, stageDir, parsed.entries);
            if (verifyInstalled) {
              await verifyInstalled({ pluginRoot, version: targetVersion });
            }

            await writeState({
              status: 'completed',
              version: targetVersion,
              previousVersion: bootVersion,
              restartRequired: true,
              uiChanged,
              metadataChanged,
            });
          } catch (error) {
            if (beganReplace && existsSync(backupDir)) {
              try {
                restoreManagedItems(pluginRoot, backupDir, backedUpItems);
                rolledBack = true;
              } catch {
                rolledBack = false;
              }
            }
            const errMsg = error instanceof Error ? error.message : String(error ?? '更新失败');
            await writeState({
              status: rolledBack ? 'rolled-back' : 'failed',
              version: targetVersion,
              previousVersion: bootVersion,
              error: errMsg.slice(0, 240),
            });
          } finally {
            releaseLock(nonce);
            rmSync(stageDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
            rmSync(backupDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
            activeJob = null;
          }
        })();

        return initialState;
      } catch (error) {
        releaseLock(lockNonce);
        throw error;
      } finally {
        preparing = false;
      }
    },
  };
}
