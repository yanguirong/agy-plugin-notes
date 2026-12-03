import path from 'node:path';
import {
  DEFAULT_WEBDAV_INTERVAL_MIN,
  DEFAULT_WEBDAV_KEEP,
  DEFAULT_WEBDAV_PATH,
  TASK_STATUSES,
  normalizeNoteColor,
} from '../shared/constants';
import type {
  NoteRecord,
  NotesWebdavConfig,
  WebdavSnapshotItem,
  WebdavStatus,
} from '../shared/types';
import { readJsonSafe, writeJsonAtomic } from './data-dir';
import type { NoteStore } from './note-store';
import { toPublicSettings } from './note-store';

export const WEBDAV_BACKUP_SCHEMA = 'notes-backup';
export const WEBDAV_PAYLOAD_VERSION = 1;
const REQUEST_TIMEOUT_MS = 20_000;
const BACKUP_NAME_RE = /^notes-\d{8}-\d{6}(?:-\d+)?\.json$/u;

export interface NotesBackupPayload {
  schema: typeof WEBDAV_BACKUP_SCHEMA;
  version: typeof WEBDAV_PAYLOAD_VERSION;
  exportedAt: number;
  notes: NoteRecord[];
}

interface WebdavMetaFile {
  version: 1;
  lastBackupAt: number | null;
  lastBackupName: string | null;
  lastBackupOk: boolean | null;
  lastBackupError: string | null;
  watermark: number | null;
  lastRestoreAt: number | null;
  lastRestoreName: string | null;
  lastRestoreOk: boolean | null;
}

function emptyMeta(): WebdavMetaFile {
  return {
    version: 1,
    lastBackupAt: null,
    lastBackupName: null,
    lastBackupOk: null,
    lastBackupError: null,
    watermark: null,
    lastRestoreAt: null,
    lastRestoreName: null,
    lastRestoreOk: null,
  };
}

function normalizeDir(dir: string): string {
  const trimmed = dir.trim().replace(/^\/+/u, '').replace(/\/+$/u, '');
  return trimmed === '' ? '' : `${trimmed}/`;
}

function normalizeBase(url: string): string {
  const trimmed = url.trim();
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function backupFileName(at: number = Date.now()): string {
  const d = new Date(at);
  return (
    'notes-' +
    d.getFullYear() +
    pad2(d.getMonth() + 1) +
    pad2(d.getDate()) +
    '-' +
    pad2(d.getHours()) +
    pad2(d.getMinutes()) +
    pad2(d.getSeconds()) +
    '.json'
  );
}

export function isBackupFileName(name: string): boolean {
  return BACKUP_NAME_RE.test(name);
}

export function uniqueBackupName(base: string, existing: ReadonlySet<string>): string {
  if (!existing.has(base)) return base;
  let index = 2;
  let candidate = base.replace(/\.json$/u, `-${index}.json`);
  while (existing.has(candidate)) {
    index += 1;
    candidate = base.replace(/\.json$/u, `-${index}.json`);
  }
  return candidate;
}

function parseBackupSortKey(name: string): { ts: string; seq: number } {
  const body = name.slice(6, name.length - 5);
  const ts = body.slice(0, 15);
  const rest = body.slice(15);
  return {
    ts,
    seq: rest === '' ? 0 : Number.parseInt(rest.replace(/^-/u, ''), 10) || 0,
  };
}

export function compareSnapshotNamesDesc(a: string, b: string): number {
  const ka = parseBackupSortKey(a);
  const kb = parseBackupSortKey(b);
  if (ka.ts !== kb.ts) return ka.ts < kb.ts ? 1 : -1;
  return kb.seq - ka.seq;
}

export function parseHrefs(xml: string): string[] {
  const hrefs: string[] = [];
  const re = /<(?:[a-zA-Z0-9_]*:)?href\s*>([\s\S]*?)<\/(?:[a-zA-Z0-9_]*:)?href\s*>/giu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    hrefs.push(
      match[1]
        .trim()
        .replace(/&amp;/gu, '&')
        .replace(/&lt;/gu, '<')
        .replace(/&gt;/gu, '>')
        .replace(/&quot;/gu, '"')
        .replace(/&#39;/gu, "'"),
    );
  }
  return hrefs;
}

export function maxUpdatedAt(notes: readonly NoteRecord[]): number {
  let max = 0;
  for (const n of notes) {
    if (n.updatedAt > max) max = n.updatedAt;
  }
  return max;
}

export function validateBackupPayload(raw: unknown): NotesBackupPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('备份文件不是 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== WEBDAV_BACKUP_SCHEMA) {
    throw new Error('不是 plugin-notes 备份文件（schema 不符）');
  }
  if (obj.version !== WEBDAV_PAYLOAD_VERSION) {
    throw new Error(`备份版本不兼容（${String(obj.version)}，期望 1）`);
  }
  if (typeof obj.exportedAt !== 'number') {
    throw new Error('备份文件缺导出时间');
  }
  if (!Array.isArray(obj.notes)) {
    throw new Error('备份文件缺 notes 数组');
  }

  const validStatuses = new Set<string>(TASK_STATUSES);
  const validatedNotes: NoteRecord[] = [];
  for (const entry of obj.notes) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('备份内便签形状非法');
    }
    const r = entry as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id.length === 0) throw new Error('备份内便签缺 id');
    if (typeof r.title !== 'string') throw new Error('备份内便签缺 title');
    if (typeof r.text !== 'string') throw new Error('备份内便签缺 text');
    if (typeof r.pinned !== 'boolean') throw new Error('备份内便签 pinned 非法');
    if (typeof r.archived !== 'boolean') throw new Error('备份内便签 archived 非法');
    if (typeof r.createdAt !== 'number' || typeof r.updatedAt !== 'number') {
      throw new Error('备份内便签时间戳非法');
    }
    if (r.lane !== undefined) {
      const lane = r.lane as Record<string, unknown>;
      if (!lane || typeof lane !== 'object' || typeof lane.status !== 'string' || !validStatuses.has(lane.status)) {
        throw new Error('备份内便签 lane 非法');
      }
    }
    validatedNotes.push({
      ...(r as unknown as NoteRecord),
      color: normalizeNoteColor(r.color),
      origin: r.origin === 'agent' ? 'agent' : 'user',
    });
  }

  return {
    schema: WEBDAV_BACKUP_SCHEMA,
    version: WEBDAV_PAYLOAD_VERSION,
    exportedAt: obj.exportedAt,
    notes: validatedNotes,
  };
}

export interface WebdavSync {
  getStatus(): Promise<WebdavStatus>;
  testConnection(override?: Partial<NotesWebdavConfig>): Promise<{ ok: true; snapshotCount: number }>;
  backupNow(): Promise<{ ok: true; snapshot: string; fileName: string; name: string } | { ok: false; reason: string }>;
  listBackups(
    override?: Partial<NotesWebdavConfig>,
  ): Promise<{ ok: true; files: string[]; snapshots: WebdavSnapshotItem[] } | { ok: false; reason: string }>;
  restore(
    target: string,
    override?: Partial<NotesWebdavConfig>,
  ): Promise<{ ok: true; restored: number; from: string } | { ok: false; reason: string }>;
  checkAutomatic(): Promise<void>;
}

export function createWebdavSync(deps: { dataDir: string; noteStore: NoteStore }): WebdavSync {
  const metaPath = path.join(path.resolve(deps.dataDir), 'webdav-meta.json');

  async function readMeta(): Promise<WebdavMetaFile> {
    const raw = await readJsonSafe<Partial<WebdavMetaFile>>(metaPath, {});
    return { ...emptyMeta(), ...raw, version: 1 };
  }

  async function writeMeta(next: WebdavMetaFile): Promise<void> {
    await writeJsonAtomic(metaPath, next);
  }

  function validateConfig(cfg: NotesWebdavConfig, requireEnabled: boolean): string | null {
    if (requireEnabled && !cfg.enabled) return 'WebDAV 未启用';
    if (!/^https?:\/\//iu.test(cfg.url.trim())) return '服务器地址须为 http(s):// 完整 URL';
    if (cfg.username.trim() === '') return '缺少账号';
    if (!cfg.password) return '缺少应用密码';
    return null;
  }

  async function dav(
    cfg: NotesWebdavConfig,
    method: string,
    relative: string,
    body?: string,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const auth = `Basic ${Buffer.from(`${cfg.username}:${cfg.password ?? ''}`, 'utf8').toString('base64')}`;
    const res = await fetch(normalizeBase(cfg.url) + relative, {
      method,
      headers: {
        Authorization: auth,
        ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
        ...extraHeaders,
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return res;
  }

  async function ensureRemoteDir(cfg: NotesWebdavConfig): Promise<void> {
    const dir = normalizeDir(cfg.path);
    if (dir === '') return;
    let acc = '';
    for (const seg of dir.split('/').filter(Boolean)) {
      acc += `${seg}/`;
      const res = await dav(cfg, 'MKCOL', acc);
      if (!(res.ok || res.status === 301 || res.status === 302 || res.status === 405)) {
        throw new Error(`创建远端目录失败（${acc}，HTTP ${res.status}）`);
      }
    }
  }

  async function remoteSnapshotNames(cfg: NotesWebdavConfig): Promise<string[]> {
    const dir = normalizeDir(cfg.path);
    let res = await dav(cfg, 'PROPFIND', dir, undefined, { Depth: '1' });
    if (!res.ok && (res.status === 404 || res.status === 409)) {
      await ensureRemoteDir(cfg);
      res = await dav(cfg, 'PROPFIND', dir, undefined, { Depth: '1' });
    }
    if (!res.ok) {
      throw new Error(`列取远端目录失败（HTTP ${res.status}）`);
    }
    const xml = await res.text();
    return parseHrefs(xml)
      .map((href) => decodeURIComponent(href.split('/').pop() ?? ''))
      .filter((name) => isBackupFileName(name))
      .sort(compareSnapshotNamesDesc);
  }

  async function putSnapshot(cfg: NotesWebdavConfig, notes: NoteRecord[]): Promise<string> {
    const existing = new Set(await remoteSnapshotNames(cfg));
    const name = uniqueBackupName(backupFileName(), existing);
    const payload: NotesBackupPayload = {
      schema: WEBDAV_BACKUP_SCHEMA,
      version: WEBDAV_PAYLOAD_VERSION,
      exportedAt: Date.now(),
      notes,
    };
    const dir = normalizeDir(cfg.path);
    let res = await dav(cfg, 'PUT', dir + name, JSON.stringify(payload));
    if (!res.ok && (res.status === 404 || res.status === 409)) {
      await ensureRemoteDir(cfg);
      res = await dav(cfg, 'PUT', dir + name, JSON.stringify(payload));
    }
    if (!res.ok) {
      throw new Error(`上传备份失败（HTTP ${res.status}）`);
    }
    return name;
  }

  async function pruneOld(cfg: NotesWebdavConfig, justUploaded: string): Promise<void> {
    const keep = Math.max(1, Math.floor(cfg.keep) || 1);
    const dir = normalizeDir(cfg.path);
    const all = (await remoteSnapshotNames(cfg)).filter((n) => n !== justUploaded);
    const toDelete = all.slice(Math.max(0, keep - 1));
    for (const name of toDelete) {
      try {
        await dav(cfg, 'DELETE', dir + name);
      } catch {
        /* ignore non-fatal prune error */
      }
    }
  }

  async function getStatus(): Promise<WebdavStatus> {
    const settings = await deps.noteStore.getSettings();
    const meta = await readMeta();
    return {
      config: toPublicSettings(settings).webdav,
      lastBackupAt: meta.lastBackupAt,
      lastBackupName: meta.lastBackupName,
      lastBackupError: meta.lastBackupError,
      lastRestoreAt: meta.lastRestoreAt,
      lastRestoreName: meta.lastRestoreName,
      watermark: meta.watermark ?? 0,
    };
  }

  async function resolveConfig(override?: Partial<NotesWebdavConfig>): Promise<NotesWebdavConfig> {
    const stored = (await deps.noteStore.getSettings()).webdav;
    if (!override) return stored;
    return {
      enabled: override.enabled ?? stored.enabled,
      url: (override.url ?? stored.url).trim(),
      username: (override.username ?? stored.username).trim(),
      password: override.password && override.password !== '' ? override.password : stored.password,
      path: override.path ?? stored.path ?? DEFAULT_WEBDAV_PATH,
      intervalMin: override.intervalMin ?? stored.intervalMin ?? DEFAULT_WEBDAV_INTERVAL_MIN,
      keep: override.keep ?? stored.keep ?? DEFAULT_WEBDAV_KEEP,
    };
  }

  async function testConnection(override?: Partial<NotesWebdavConfig>): Promise<{ ok: true; snapshotCount: number }> {
    const cfg = await resolveConfig(override);
    const invalid = validateConfig(cfg, false);
    if (invalid) throw new Error(invalid);
    const files = await remoteSnapshotNames(cfg);
    return { ok: true, snapshotCount: files.length };
  }

  async function backupNow(): Promise<
    { ok: true; snapshot: string; fileName: string; name: string } | { ok: false; reason: string }
  > {
    const meta = await readMeta();
    const fail = async (reason: string) => {
      await writeMeta({
        ...meta,
        lastBackupAt: Date.now(),
        lastBackupOk: false,
        lastBackupError: reason,
      });
      return { ok: false as const, reason };
    };

    const cfg = (await deps.noteStore.getSettings()).webdav;
    const invalid = validateConfig(cfg, true);
    if (invalid) return fail(invalid);

    try {
      const notes = await deps.noteStore.list();
      const name = await putSnapshot(cfg, notes);
      await pruneOld(cfg, name);
      await writeMeta({
        ...meta,
        lastBackupAt: Date.now(),
        lastBackupName: name,
        lastBackupOk: true,
        lastBackupError: null,
        watermark: maxUpdatedAt(notes),
      });
      return { ok: true, snapshot: name, fileName: name, name };
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  }

  async function listBackups(
    override?: Partial<NotesWebdavConfig>,
  ): Promise<{ ok: true; files: string[]; snapshots: WebdavSnapshotItem[] } | { ok: false; reason: string }> {
    const cfg = await resolveConfig(override);
    const invalid = validateConfig(cfg, false);
    if (invalid) return { ok: false, reason: invalid };
    try {
      const files = await remoteSnapshotNames(cfg);
      return {
        ok: true,
        files,
        snapshots: files.map((name) => ({ name })),
      };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  async function restore(
    target: string,
    override?: Partial<NotesWebdavConfig>,
  ): Promise<{ ok: true; restored: number; from: string } | { ok: false; reason: string }> {
    const cfg = await resolveConfig(override);
    const invalid = validateConfig(cfg, false);
    if (invalid) return { ok: false, reason: invalid };

    const meta = await readMeta();
    try {
      const files = await remoteSnapshotNames(cfg);
      if (files.length === 0) return { ok: false, reason: '远端没有可用快照' };
      const chosen = target === 'latest' ? files[0] : files.find((f) => f === target);
      if (!chosen) return { ok: false, reason: `找不到快照 ${target}` };

      // Safety backup before destructive restore (matches DSH behavior)
      const existing = new Set(files);
      const safetyName = uniqueBackupName(backupFileName(), existing);
      const currentNotes = await deps.noteStore.list();
      const safetyPayload: NotesBackupPayload = {
        schema: WEBDAV_BACKUP_SCHEMA,
        version: WEBDAV_PAYLOAD_VERSION,
        exportedAt: Date.now(),
        notes: currentNotes,
      };
      const safetyRes = await dav(cfg, 'PUT', normalizeDir(cfg.path) + safetyName, JSON.stringify(safetyPayload));
      if (!safetyRes.ok) {
        return { ok: false, reason: `恢复前自动备份失败（HTTP ${safetyRes.status}）` };
      }

      const getRes = await dav(cfg, 'GET', normalizeDir(cfg.path) + chosen);
      if (!getRes.ok) {
        throw new Error(`下载快照失败（HTTP ${getRes.status}）`);
      }
      const parsed = validateBackupPayload(JSON.parse(await getRes.text()));
      await deps.noteStore.replaceAll(parsed.notes);

      await writeMeta({
        ...meta,
        lastBackupAt: Date.now(),
        lastBackupName: safetyName,
        lastBackupOk: true,
        lastBackupError: null,
        lastRestoreAt: Date.now(),
        lastRestoreName: chosen,
        lastRestoreOk: true,
        watermark: maxUpdatedAt(parsed.notes),
      });
      return { ok: true, restored: parsed.notes.length, from: chosen };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeMeta({
        ...meta,
        lastRestoreAt: Date.now(),
        lastRestoreName: null,
        lastRestoreOk: false,
      });
      return { ok: false, reason: message };
    }
  }

  async function checkAutomatic(): Promise<void> {
    const cfg = (await deps.noteStore.getSettings()).webdav;
    if (validateConfig(cfg, true) !== null) return;
    const meta = await readMeta();
    const now = Date.now();
    const intervalMs = Math.max(1, cfg.intervalMin) * 60_000;
    if (meta.lastBackupAt !== null && now - meta.lastBackupAt < intervalMs) return;

    const latest = maxUpdatedAt(await deps.noteStore.list());
    if (latest <= (meta.watermark ?? 0)) return;
    await backupNow();
  }

  return {
    getStatus,
    testConnection,
    backupNow,
    listBackups,
    restore,
    checkAutomatic,
  };
}
