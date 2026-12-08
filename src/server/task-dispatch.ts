import { randomUUID } from 'node:crypto';
import {
  AGY_MODEL_TIERS,
  NOTE_ASSET_PREFIX,
  NOTE_FILE_PREFIX,
  TASK_DISPATCH_MARK,
  isNoWorkspace,
} from '../shared/constants';
import type { NoteModelSelection, NoteRecord, NotesSettings, TaskLease } from '../shared/types';
import type { LsClient } from './ls-client';
import type { ProjectResolver } from './project-resolver';

export interface AssetPathResolverLike {
  resolveAssetPath(refOrFileName: string): string | null;
}

export interface NoteStoreForDispatchLike {
  get(id: string): NoteRecord | undefined;
  getSettings(): Promise<NotesSettings> | NotesSettings;
  getLease(noteId: string): TaskLease | undefined;
  grantTaskLease(
    noteId: string,
    sessionId: string,
    by?: 'user' | 'schedule',
  ): Promise<NoteRecord | undefined>;
  rollbackTaskExecute(noteId: string, snapshot: NoteRecord): Promise<void>;
}

export interface ResolvedNoteAttachment {
  kind: 'image' | 'file';
  ref: string;
  absPath: string;
}

export function extractNoteAssetRefs(
  text: string,
  assetStore?: AssetPathResolverLike,
): ResolvedNoteAttachment[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: ResolvedNoteAttachment[] = [];
  const pattern = /\b(notes-asset:[0-9a-fA-F-]+\.[a-zA-Z0-9]+|notes-file:[0-9a-fA-F-]+\.[a-zA-Z0-9]+)/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const ref = match[1];
    if (seen.has(ref)) continue;
    seen.add(ref);
    const absPath = assetStore?.resolveAssetPath(ref) ?? null;
    if (!absPath) continue;
    out.push({
      kind: ref.startsWith(NOTE_ASSET_PREFIX) ? 'image' : 'file',
      ref: ref.startsWith(NOTE_FILE_PREFIX) || ref.startsWith(NOTE_ASSET_PREFIX) ? ref : ref,
      absPath,
    });
  }
  return out;
}

export function resolveAgyDispatchModel(
  laneModel: string | NoteModelSelection | undefined,
  defaultModel: string | undefined,
): string | undefined {
  if (typeof laneModel === 'string' && laneModel.trim()) {
    return laneModel.trim();
  }
  if (laneModel && typeof laneModel === 'object' && typeof laneModel.model === 'string') {
    const provider = (laneModel.provider || '').toLowerCase();
    const m = laneModel.model.trim();
    if (
      (AGY_MODEL_TIERS as readonly string[]).includes(m) ||
      provider === 'antigravity' ||
      provider === 'google' ||
      /^(?:gemini|claude|gpt-oss|MODEL_)/iu.test(m)
    ) {
      return m;
    }
  }
  const fallback = String(defaultModel || '').trim();
  return fallback || undefined;
}

export function buildTaskDispatchMessage(input: {
  noteId: string;
  title: string;
  workspace?: string;
  attachments?: ResolvedNoteAttachment[];
}): string {
  const title = input.title?.trim() || '无标题';
  const lines: string[] = [
    `${TASK_DISPATCH_MARK} ${title}`,
    '',
    `【任务执行】请执行便签「${title}」（id: ${input.noteId}）中描述的任务。`,
  ];

  const trimmedWorkspace = input.workspace?.trim() || '';
  const hasWorkspace = Boolean(trimmedWorkspace) && !isNoWorkspace(trimmedWorkspace);
  if (hasWorkspace) {
    lines.push(`目标工作区路径：\`${trimmedWorkspace}\``);
  } else {
    lines.push('执行环境：无工作区（No Project，不绑定具体项目目录）');
  }

  lines.push(
    '',
    '执行协议（必须遵守）：',
    `1. 先调用 MCP 工具 \`notes_get\`（参数 \`{"note_id": "${input.noteId}"}\`）读取完整便签正文与历史执行摘要。`,
    hasWorkspace
      ? '2. 在目标工作区完成便签要求的分析、实现或检查工作（切勿使用 `notes_update` 修改便签标题、正文或颜色）。'
      : '2. 按便签要求完成分析、检索、撰写或检查工作（本次会话未绑定具体工作区；切勿使用 `notes_update` 修改便签标题、正文或颜色）。',
    `3. 任务结束时，必须调用 \`notes_task_report\`（参数 \`{"note_id": "${input.noteId}", "ok": true, "summary": "..."}\`；若遇到阻塞失败则传 \`"ok": false\` 并说明原因）写入执行结果并释放执行租约。`,
  );

  if (input.attachments && input.attachments.length > 0) {
    lines.push('', '【便签内嵌图片/附件本地路径（可直接用 `read_file` 工具读取查看）】');
    for (const item of input.attachments) {
      const tag = item.kind === 'image' ? '图片' : '附件';
      lines.push(`- [${tag}] \`${item.ref}\` -> \`${item.absPath.replace(/\\/gu, '/')}\``);
    }
  }

  return lines.join('\n');
}

export type TaskDispatchFailureReason =
  | 'missing'
  | 'busy'
  | 'no-dispatch'
  | 'missing-workspace'
  | 'unregistered-workspace'
  | 'dispatch-failed';

export type TaskDispatchResult =
  | {
      ok: true;
      conversationId: string;
      projectId?: string;
      environmentId?: string;
      note: NoteRecord;
    }
  | {
      ok: false;
      reason: TaskDispatchFailureReason;
      error?: string;
    };

export interface TaskDispatcher {
  executeTask(noteId: string, by?: 'user' | 'schedule'): Promise<TaskDispatchResult>;
}

export function createTaskDispatcher(deps: {
  noteStore: NoteStoreForDispatchLike;
  assetStore?: AssetPathResolverLike;
  lsClient?: LsClient | null;
  projectResolver: ProjectResolver;
}): TaskDispatcher {
  const { noteStore, assetStore, lsClient, projectResolver } = deps;

  async function executeTask(
    noteId: string,
    by: 'user' | 'schedule' = 'user',
  ): Promise<TaskDispatchResult> {
    const current = noteStore.get(noteId);
    if (!current) {
      return { ok: false, reason: 'missing', error: `便签 ${noteId} 不存在` };
    }
    if (current.archived || !current.lane || noteStore.getLease(noteId)) {
      return { ok: false, reason: 'busy', error: '任务正在执行中或不可派发' };
    }
    if (!lsClient) {
      return { ok: false, reason: 'no-dispatch', error: '未连接到 Antigravity Language Server' };
    }
    const workspace = current.workspace?.trim() || '';
    if (!workspace) {
      return { ok: false, reason: 'missing-workspace', error: '任务必须先选择工作区或设为「无工作区」才能执行' };
    }
    const noWorkspace = isNoWorkspace(workspace);

    const endpoint = await lsClient.getEndpoint().catch(() => null);
    if (!endpoint) {
      return { ok: false, reason: 'no-dispatch', error: '无法发现本地 Antigravity 服务端口' };
    }

    const snapshot: NoteRecord = structuredClone(current);

    let binding: { projectId?: string; environmentId?: string; workspacePath: string } = {
      workspacePath: '',
    };
    if (!noWorkspace) {
      try {
        binding = await projectResolver.resolveWorkspaceToProject(
          workspace,
          current.projectId,
          current.lane.environmentId,
        );
        if (!binding.projectId) {
          binding = await projectResolver.resolveWorkspaceToProject(
            workspace,
            current.projectId,
            current.lane.environmentId,
            { forceRefresh: true },
          );
        }
      } catch (err: any) {
        return {
          ok: false,
          reason: 'dispatch-failed',
          error: err?.message || '解析工作空间对应项目失败',
        };
      }

      if (!binding.projectId) {
        const displayWs = binding.workspacePath || workspace;
        return {
          ok: false,
          reason: 'unregistered-workspace',
          error: `工作区「${displayWs}」尚未添加到 Antigravity Projects，请先在 Antigravity 中打开该目录作为项目，或改选已有工作区`,
        };
      }
    }

    const settings = await noteStore.getSettings();
    const model = resolveAgyDispatchModel(current.lane.model, settings?.defaultModel);
    const attachments = extractNoteAssetRefs(current.text, assetStore);
    const title = current.title?.trim() || settings?.defaultTitle || '新便签';
    const promptText = buildTaskDispatchMessage({
      noteId: current.id,
      title,
      workspace: noWorkspace ? undefined : binding.workspacePath || workspace,
      attachments,
    });

    // Phase 1: Grant provisional lease BEFORE calling CreateConversation so no race exists
    // if the spawned agent calls notes_task_* on its very first step.
    const provisionalSessionId = `pending:${randomUUID()}`;
    try {
      await noteStore.grantTaskLease(noteId, provisionalSessionId, by);
    } catch (err: any) {
      return {
        ok: false,
        reason: 'busy',
        error: err?.message || '获取任务执行租约失败',
      };
    }

    // Phase 2: Create conversation & submit initial prompt in target AGY project
    try {
      const conv = await lsClient.createConversation({
        projectId: binding.projectId,
        environmentId: binding.environmentId,
        title: `${TASK_DISPATCH_MARK} ${title}`,
        model,
        tags: ['agy-plugin-notes', `note:${current.id}`],
        prompt: [{ text: promptText }],
      });

      // Re-bind lease sessionId to actual conversationId if lease is still ours
      const updated = (await noteStore.grantTaskLease(noteId, conv.id, by)) ?? noteStore.get(noteId)!;
      return {
        ok: true,
        conversationId: conv.id,
        projectId: binding.projectId,
        environmentId: binding.environmentId,
        note: updated,
      };
    } catch (err: any) {
      await noteStore.rollbackTaskExecute(noteId, snapshot).catch(() => {});
      return {
        ok: false,
        reason: 'dispatch-failed',
        error: err?.message || '创建后台执行会话失败',
      };
    }
  }

  return { executeTask };
}
