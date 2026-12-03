import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PLUGIN_NAME } from '../shared/constants';

export const USER_DATA_DIR_NAME = '.agy-plugin-notes';
const CORE_DATA_FILES = ['notes.json', 'settings.json', 'webdav-meta.json'] as const;

function normalizePathKey(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Resolve the canonical user data directory for agy-plugin-notes.
 * Priority:
 * 1. `process.env.AGY_NOTES_DATA_DIR` (isolated test/preview/custom override)
 * 2. `~/.agy-plugin-notes` (decoupled from AGY plugin install & `plugin_data` uninstall lifecycle)
 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const override = env.AGY_NOTES_DATA_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(home, USER_DATA_DIR_NAME);
}

/**
 * Return legacy data directories used before decoupling from Antigravity's
 * uninstall-managed `plugin_data` directory, ordered from highest to lowest priority.
 */
export function resolveLegacyDataDirs(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string[] {
  const rawCandidates = [
    path.join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_NAME),
    env.PLUGIN_DATA?.trim() ? path.resolve(env.PLUGIN_DATA.trim()) : '',
    path.join(home, '.gemini', 'config', 'plugins', PLUGIN_NAME, '.data'),
  ].filter(Boolean);

  const seen = new Set<string>();
  const dirs: string[] = [];
  for (const candidate of rawCandidates) {
    const resolved = path.resolve(candidate);
    const key = normalizePathKey(resolved);
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(resolved);
    }
  }
  return dirs;
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(src: string, dest: string): Promise<void> {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await rename(src, dest);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (!code || !RETRYABLE_RENAME_CODES.has(code) || attempt === maxAttempts) {
        throw error;
      }
      await sleep(25 * attempt);
    }
  }
}

async function fsyncDirectory(dirPath: string): Promise<void> {
  if (process.platform === 'win32') return;
  const handle = await open(dirPath, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Atomically write text to `filePath` via sibling `.tmp` + `fsync` + `rename`
 * with short Windows `EPERM`/`EACCES`/`EBUSY` backoff retries.
 */
export async function writeTextAtomic(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    const handle = await open(tmpPath, 'wx', 0o600);
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tmpPath, filePath);
    await fsyncDirectory(dir).catch(() => undefined);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Atomically serialize `data` as pretty-printed JSON and replace `filePath`.
 */
export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  await writeTextAtomic(filePath, payload);
}

/**
 * Safely read and parse a JSON file, returning `fallback` when missing or invalid.
 */
export async function readJsonSafe<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(filePath, 'utf8');
    if (raw.trim() === '') return fallback;
    return JSON.parse(raw) as T;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return fallback;
    return fallback;
  }
}

/**
 * Return file `mtimeMs` or `0` if the file does not exist.
 */
export async function getFileMtimeMs(filePath: string): Promise<number> {
  try {
    const info = await stat(filePath);
    return info.mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Synchronously read and parse a JSON file, returning `fallback` when missing or invalid.
 */
export function readJsonSyncSafe<T>(filePath: string, fallback: T): T {
  try {
    const raw = readFileSync(filePath, 'utf8');
    if (raw.trim() === '') return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Synchronously return file `mtimeMs` or `0` if the file does not exist.
 */
export function getFileMtimeMsSync(filePath: string): number {
  try {
    return statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

async function hasPersistedUserData(dirPath: string): Promise<boolean> {
  if (!existsSync(dirPath)) return false;
  for (const fileName of CORE_DATA_FILES) {
    if (existsSync(path.join(dirPath, fileName))) return true;
  }
  const assetsDir = path.join(dirPath, 'assets');
  if (!existsSync(assetsDir)) return false;
  try {
    const entries = await readdir(assetsDir, { withFileTypes: true });
    return entries.some((entry) => entry.isFile());
  } catch {
    return false;
  }
}

async function copyFileAtomicIfMissing(srcPath: string, destPath: string): Promise<boolean> {
  if (!existsSync(srcPath) || existsSync(destPath)) return false;
  const dir = path.dirname(destPath);
  await mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(destPath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    await copyFile(srcPath, tmpPath);
    await renameWithRetry(tmpPath, destPath);
    await fsyncDirectory(dir).catch(() => undefined);
    return true;
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return false;
    throw error;
  }
}

export interface LegacyMigrationResult {
  migratedFrom: string | null;
  copiedFiles: number;
}

/**
 * Copy persisted notes, settings, WebDAV state, and attachments from the first
 * populated legacy directory into `targetDir` when `targetDir` has no user data yet.
 * Never deletes legacy data or copies runtime `scheduler.lock` files.
 */
export async function migrateLegacyDataDirIfNeeded(options: {
  targetDir: string;
  legacyDirs: readonly string[];
}): Promise<LegacyMigrationResult> {
  const targetDir = path.resolve(options.targetDir);
  if (await hasPersistedUserData(targetDir)) {
    return { migratedFrom: null, copiedFiles: 0 };
  }

  const targetKey = normalizePathKey(targetDir);
  for (const candidate of options.legacyDirs) {
    const legacyDir = path.resolve(candidate);
    if (normalizePathKey(legacyDir) === targetKey) continue;
    if (!(await hasPersistedUserData(legacyDir))) continue;

    await mkdir(targetDir, { recursive: true });
    let copiedFiles = 0;

    for (const fileName of CORE_DATA_FILES) {
      if (await copyFileAtomicIfMissing(path.join(legacyDir, fileName), path.join(targetDir, fileName))) {
        copiedFiles += 1;
      }
    }

    const legacyAssetsDir = path.join(legacyDir, 'assets');
    if (existsSync(legacyAssetsDir)) {
      const targetAssetsDir = path.join(targetDir, 'assets');
      const entries = await readdir(legacyAssetsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (await copyFileAtomicIfMissing(path.join(legacyAssetsDir, entry.name), path.join(targetAssetsDir, entry.name))) {
          copiedFiles += 1;
        }
      }
    }

    return { migratedFrom: legacyDir, copiedFiles };
  }

  return { migratedFrom: null, copiedFiles: 0 };
}
