import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_NOTE_TITLE, isNoWorkspace, isTaskStatus, normalizeNoteColor } from '../shared/constants';
import type { DshDetectResult, DshImportResult, NoteLane, NoteRecord } from '../shared/types';
import type { AssetStore } from './asset-store';
import type { NoteStore } from './note-store';
import { settleRun, withRunHistory } from './schedule';

export function resolveDshHome(dshHome?: string, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  if (dshHome && dshHome.trim()) return path.resolve(dshHome.trim());
  const fromEnv = env.DSH_HOME?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(home, '.dsh');
}

function normalizeDshRecord(raw: unknown): NoteRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id.trim()) return null;
  if (typeof r.text !== 'string') return null;

  const now = Date.now();
  let lane: NoteLane | undefined;
  if (r.lane && typeof r.lane === 'object' && !Array.isArray(r.lane)) {
    const l = r.lane as Record<string, unknown>;
    if (isTaskStatus(l.status)) {
      lane = {
        status: l.status,
        ...(l.run && typeof l.run === 'object' ? { run: l.run as NoteLane['run'] } : {}),
        ...(Array.isArray(l.runs) ? { runs: l.runs as NoteLane['runs'] } : {}),
        ...(l.model !== undefined ? { model: l.model as NoteLane['model'] } : {}),
        ...(typeof l.agentPreset === 'string' && l.agentPreset.trim() ? { agentPreset: l.agentPreset.trim() } : {}),
      };
      // Do not import an orphaned 'running' lease without a live session
      if (lane.status === 'running') {
        if (lane.run && lane.run.finishedAt === undefined) {
          lane = withRunHistory({
            ...settleRun(lane, false, '导入时重置未完成执行', now),
            status: 'todo',
          });
        } else {
          lane = { ...lane, status: 'todo' };
        }
      }
    }
  }

  return {
    id: r.id,
    title: typeof r.title === 'string' && r.title !== '' ? r.title : DEFAULT_NOTE_TITLE,
    text: r.text,
    pinned: Boolean(r.pinned),
    archived: Boolean(r.archived),
    color: normalizeNoteColor(r.color),
    origin: r.origin === 'agent' ? 'agent' : 'user',
    ...(lane ? { lane } : {}),
    ...(typeof r.dueAt === 'number' && Number.isFinite(r.dueAt) ? { dueAt: r.dueAt } : {}),
    ...(lane && r.schedule && typeof r.schedule === 'object' ? { schedule: r.schedule as NoteRecord['schedule'] } : {}),
    ...(typeof r.workspace === 'string' && r.workspace.trim() ? { workspace: r.workspace.trim() } : {}),
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : now,
  };
}

async function readDshNoteRecords(root: string): Promise<NoteRecord[]> {
  const perRecordDir = path.join(root, 'storages', 'notes', 'notes');
  if (existsSync(perRecordDir)) {
    const entries = await readdir(perRecordDir, { withFileTypes: true });
    const records: NoteRecord[] = [];
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(await readFile(path.join(perRecordDir, ent.name), 'utf8')) as {
          version?: unknown;
          record?: unknown;
        };
        if (parsed && parsed.version === 1 && parsed.record) {
          const clean = normalizeDshRecord(parsed.record);
          if (clean) records.push(clean);
        }
      } catch {
        /* ignore malformed per-record file */
      }
    }
    return records;
  }

  // Legacy whole-unit fallback: $DSH_HOME/storages/notes.json
  const legacyFile = path.join(root, 'storages', 'notes.json');
  if (existsSync(legacyFile)) {
    try {
      const parsed = JSON.parse(await readFile(legacyFile, 'utf8')) as {
        unit?: { name?: string; version?: number };
        tables?: { notes?: Record<string, unknown> };
      };
      if (parsed?.unit?.name === 'notes' && parsed?.unit?.version === 1 && parsed?.tables?.notes) {
        const records: NoteRecord[] = [];
        for (const raw of Object.values(parsed.tables.notes)) {
          const clean = normalizeDshRecord(raw);
          if (clean) records.push(clean);
        }
        return records;
      }
    } catch {
      /* ignore malformed legacy file */
    }
  }

  return [];
}

async function listDshAssetFiles(root: string): Promise<string[]> {
  const assetsDir = path.join(root, 'notes-assets');
  if (!existsSync(assetsDir)) return [];
  try {
    const entries = await readdir(assetsDir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
}

export async function detectDshNotes(noteStore: NoteStore, dshHome?: string): Promise<DshDetectResult> {
  const root = resolveDshHome(dshHome);
  if (!existsSync(root)) {
    return {
      available: false,
      dshHome: root,
      noteCount: 0,
      assetCount: 0,
      alreadyImportedCount: 0,
    };
  }

  const [dshNotes, dshAssets, currentNotes] = await Promise.all([
    readDshNoteRecords(root),
    listDshAssetFiles(root),
    noteStore.list(),
  ]);

  const currentIds = new Set(currentNotes.map((n) => n.id));
  let alreadyImportedCount = 0;
  for (const n of dshNotes) {
    if (currentIds.has(n.id)) alreadyImportedCount += 1;
  }

  return {
    available: dshNotes.length > 0 || dshAssets.length > 0,
    dshHome: root,
    noteCount: dshNotes.length,
    assetCount: dshAssets.length,
    alreadyImportedCount,
  };
}

export async function importFromDsh(deps: {
  noteStore: NoteStore;
  assetStore: AssetStore;
  dshHome?: string;
  resolveProjectId?: (workspacePath: string) => Promise<string | undefined>;
}): Promise<DshImportResult> {
  const root = resolveDshHome(deps.dshHome);
  if (!existsSync(root)) {
    return { imported: 0, updated: 0, copiedAssets: 0, total: 0 };
  }

  const [rawRecords, assetFiles] = await Promise.all([
    readDshNoteRecords(root),
    listDshAssetFiles(root),
  ]);

  const enrichedRecords: NoteRecord[] = [];
  const unmatchedSeen = new Set<string>();
  const unmatchedWorkspaces: string[] = [];
  for (const rec of rawRecords) {
    if (rec.workspace && !isNoWorkspace(rec.workspace) && !rec.projectId && deps.resolveProjectId) {
      const projectId = await deps.resolveProjectId(rec.workspace).catch(() => undefined);
      if (projectId) {
        enrichedRecords.push({ ...rec, projectId });
      } else {
        const key = rec.workspace.toLowerCase();
        if (!unmatchedSeen.has(key)) {
          unmatchedSeen.add(key);
          unmatchedWorkspaces.push(rec.workspace);
        }
        enrichedRecords.push(rec);
      }
    } else {
      enrichedRecords.push(rec);
    }
  }

  const { imported, updated } = await deps.noteStore.upsertImportedNotes(enrichedRecords);

  const dshAssetsDir = path.join(root, 'notes-assets');
  let copiedAssets = 0;
  for (const fileName of assetFiles) {
    const copied = await deps.assetStore.copyRawAssetFile(path.join(dshAssetsDir, fileName), fileName);
    if (copied) copiedAssets += 1;
  }

  await deps.noteStore.updateSettings({ dshImportedAt: Date.now() });

  return {
    imported,
    updated,
    copiedAssets,
    total: enrichedRecords.length,
    ...(unmatchedWorkspaces.length > 0 ? { unmatchedWorkspaces } : {}),
  };
}
