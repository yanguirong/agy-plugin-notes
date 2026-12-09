export const PLUGIN_NAME = 'agy-plugin-notes';
export const PLUGIN_DISPLAY_NAME = '智能便签';
export const PLUGIN_VERSION = '0.2.2';
export const MCP_SERVER_NAME = `${PLUGIN_NAME}_notes`;
export const SERVER_RELOAD_DELAY_MS = 200;

export const APP_RESOURCE_URI = 'ui://agy-plugin-notes/app.html';
export const APP_MIME_TYPE = 'text/html;profile=mcp-app';

export const NOTE_COLORS = ['yellow', 'blue', 'green', 'pink', 'purple', 'gray'] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const DEFAULT_NOTE_COLOR: NoteColor = 'yellow';

export const NOTE_COLOR_PALETTE: ReadonlyArray<{
  id: NoteColor;
  label: string;
  paper: string;
  ring: string;
}> = [
  { id: 'yellow', label: '黄', paper: '#FFF1A6', ring: '#E3B341' },
  { id: 'blue', label: '蓝', paper: '#BBD8F7', ring: '#5A8FD6' },
  { id: 'green', label: '绿', paper: '#C3E6B0', ring: '#6DAE52' },
  { id: 'pink', label: '粉', paper: '#F9C6D6', ring: '#D9799A' },
  { id: 'purple', label: '紫', paper: '#D9C6F5', ring: '#9B6FD6' },
  { id: 'gray', label: '灰', paper: '#E2E2E2', ring: '#9A9A9A' },
] as const;

export const NOTE_ORIGINS = ['user', 'agent'] as const;
export type NoteOrigin = (typeof NOTE_ORIGINS)[number];

export const TASK_STATUSES = ['backlog', 'todo', 'running', 'done', 'failed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_LANES: ReadonlyArray<{ status: TaskStatus; label: string }> = [
  { status: 'backlog', label: '待规划' },
  { status: 'todo', label: '待办' },
  { status: 'running', label: '进行中' },
  { status: 'done', label: '已完成' },
  { status: 'failed', label: '已失败' },
] as const;

export const SCHEDULE_MODES = ['once', 'interval', 'daily', 'weekly', 'monthly'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];

export const DEFAULT_NOTE_TITLE = '新便签';
export const TASK_DISPATCH_MARK = '⇲';
export const NO_WORKSPACE_VALUE = '__none__';
export const NO_WORKSPACE_LABEL = '无工作区';

export const MAX_NOTE_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_NOTE_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_RUN_HISTORY = 30;

export const SCHEDULE_TICK_MS = 30_000;
export const SCHEDULE_RETRY_MS = 300_000;
export const SCHEDULE_OVERDUE_MS = 7_200_000;
export const SCHEDULE_MAX_FAILURES = 3;
export const SCHEDULE_RUN_TIMEOUT_MS = 1_800_000;
export const CALENDAR_SEARCH_DAYS = 400;

export const NOTE_ASSET_PREFIX = 'notes-asset:';
export const NOTE_FILE_PREFIX = 'notes-file:';

export const DEFAULT_WEBDAV_PATH = 'dsh/notes/';
export const DEFAULT_WEBDAV_INTERVAL_MIN = 30;
export const DEFAULT_WEBDAV_KEEP = 10;

export const DEFAULT_DUE_REMINDER_TIME = '09:00';
export const DUE_REMINDER_SNOOZE_MS = 60 * 60 * 1000;

export const AGY_MODEL_TIERS = ['flash_lite', 'flash', 'pro'] as const;
export type AgyModelTier = (typeof AGY_MODEL_TIERS)[number];

export const MODEL_FALLBACK_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'flash_lite', label: 'Flash Lite' },
  { id: 'flash', label: 'Flash' },
  { id: 'pro', label: 'Pro' },
] as const;

export function normalizeNoteColor(value: unknown): NoteColor {
  return typeof value === 'string' && (NOTE_COLORS as readonly string[]).includes(value)
    ? (value as NoteColor)
    : DEFAULT_NOTE_COLOR;
}

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value);
}

export function isNoWorkspace(value: unknown): boolean {
  return typeof value === 'string' && value.trim() === NO_WORKSPACE_VALUE;
}

export function normalizeModelIdentifier(
  model: string | { provider?: string; model?: string } | null | undefined,
): string {
  if (!model) return '';
  if (typeof model === 'string') return model.trim();
  if (typeof model === 'object' && typeof model.model === 'string') {
    return model.model.trim();
  }
  return '';
}
