import {
  DEFAULT_NOTE_COLOR,
  NOTE_COLORS,
  NOTE_ORIGINS,
  SCHEDULE_MODES,
  TASK_LANES,
  TASK_STATUSES,
  type AgyModelTier,
  type NoteColor,
  type NoteOrigin,
  type ScheduleMode,
  type TaskStatus,
} from './constants';

export {
  DEFAULT_NOTE_COLOR,
  NOTE_COLORS,
  NOTE_ORIGINS,
  SCHEDULE_MODES,
  TASK_LANES,
  TASK_STATUSES,
  type AgyModelTier,
  type NoteColor,
  type NoteOrigin,
  type ScheduleMode,
  type TaskStatus,
};

export interface NoteRun {
  startedAt: number;
  finishedAt?: number;
  ok?: boolean;
  summary?: string;
  by?: 'user' | 'schedule';
  conversationId?: string;
}

export interface NoteModelSelection {
  provider?: string;
  model: string;
  reasoningEffort?: string;
}

export interface NoteLane {
  status: TaskStatus;
  run?: NoteRun;
  runs?: NoteRun[];
  model?: string | NoteModelSelection;
  agentPreset?: string;
  environmentId?: string;
}

export interface NoteSchedule {
  enabled: boolean;
  mode: ScheduleMode;
  at?: number;
  everyMin?: number;
  time?: string;
  weekdays?: number[];
  monthDay?: number;
  endAt?: number;
  nextAt: number;
  lastFiredAt?: number;
  lastResult?: string;
  failureStreak?: number;
  runCount?: number;
}

export interface NoteRecord {
  id: string;
  title: string;
  text: string;
  pinned: boolean;
  archived: boolean;
  color: NoteColor;
  origin: NoteOrigin;
  lane?: NoteLane;
  dueAt?: number;
  dueHasTime?: boolean;
  schedule?: NoteSchedule;
  workspace?: string;
  projectId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TaskLease {
  noteId: string;
  sessionId: string;
  grantedAt: number;
  by?: 'user' | 'schedule';
  projectId?: string;
}

export interface NoteCreateInput {
  id?: string;
  title?: string;
  text?: string;
  pinned?: boolean;
  archived?: boolean;
  color?: NoteColor;
  origin?: NoteOrigin;
  lane?: NoteLane;
  laneStatus?: TaskStatus;
  dueAt?: number;
  dueHasTime?: boolean;
  schedule?: NoteSchedule;
  workspace?: string;
  projectId?: string;
}

export interface NoteUpdateInput {
  title?: string;
  text?: string;
  pinned?: boolean;
  archived?: boolean;
  color?: NoteColor;
  lane?: (Partial<NoteLane> & { clear?: boolean }) | null;
  dueAt?: number | null;
  dueHasTime?: boolean | null;
  schedule?: NoteSchedule | null;
  workspace?: string | null;
  projectId?: string | null;
}

export interface AgyProjectEnvironment {
  id: string;
  name: string;
  workspacePath: string;
  folderUri?: string;
}

export interface AgyProjectOption {
  id: string;
  projectId: string;
  name: string;
  workspacePath: string;
  folderUri?: string;
  gitBranch?: string;
  environments?: AgyProjectEnvironment[];
}

export interface AgyModelOption {
  id: string;
  label: string;
  tagTitle?: string;
  remainingFraction?: number;
  isRecommended?: boolean;
  supportsImages?: boolean;
}

export interface NotesWebdavConfig {
  enabled: boolean;
  url: string;
  username: string;
  password?: string;
  path: string;
  intervalMin: number;
  keep: number;
}

export interface NotesWebdavPublicConfig {
  enabled: boolean;
  url: string;
  username: string;
  hasPassword: boolean;
  path: string;
  intervalMin: number;
  keep: number;
}

export interface WebdavSnapshotItem {
  name: string;
  size?: number;
  lastModified?: number;
}

export interface WebdavStatus {
  config: NotesWebdavPublicConfig;
  lastBackupAt?: number | null;
  lastBackupName?: string | null;
  lastBackupError?: string | null;
  lastRestoreAt?: number | null;
  lastRestoreName?: string | null;
  watermark?: number;
}

export type UpdateCheckStatus =
  | 'idle'
  | 'available'
  | 'current'
  | 'unconfigured'
  | 'invalid-config'
  | 'no-release'
  | 'rate-limited'
  | 'unsupported-release'
  | 'error';

export type UpdateInstallStatus =
  | 'idle'
  | 'preparing'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'completed'
  | 'failed'
  | 'rolled-back';

export interface UpdateNotice {
  status: UpdateCheckStatus;
  currentVersion: string;
  version: string;
  releaseUrl: string;
  notes: string;
  canInstall: boolean;
  dismissedVersion: string;
  checkedAtMs: number;
  cached: boolean;
  githubUrl: string;
  checkStatus?: UpdateCheckStatus;
}

export interface UpdateInstallState {
  status: UpdateInstallStatus;
  version?: string;
  previousVersion?: string;
  error?: string;
  at?: number;
  restartRequired?: boolean;
  uiChanged?: boolean;
  metadataChanged?: boolean;
}

export interface ReloadServerResult {
  ok: boolean;
  scheduled: boolean;
  delayMs?: number;
  previousVersion: string;
  targetVersion?: string;
  uiChanged?: boolean;
  metadataChanged?: boolean;
  fallbackRequired?: boolean;
  error?: string;
}

export interface NotesDueReminderConfig {
  inAppEnabled: boolean;
  desktopEnabled: boolean;
  defaultTime: string;
}

export interface NoteDueReminderRecord {
  dueKey: string;
  lastDesktopDay?: string;
  lastDesktopAt?: number;
  dismissedDay?: string;
  snoozedUntil?: number;
}

export type DueReminderStateMap = Record<string, NoteDueReminderRecord>;

export interface NotesSettings {
  defaultTitle: string;
  defaultModel: string;
  webdav: NotesWebdavConfig;
  dueReminder: NotesDueReminderConfig;
  dshImportedAt?: number | null;
  autoCheckUpdates: boolean;
  autoInstallUpdates: boolean;
}

export interface NotesPublicSettings {
  defaultTitle: string;
  defaultModel: string;
  webdav: NotesWebdavPublicConfig;
  dueReminder: NotesDueReminderConfig;
  dshImportedAt?: number | null;
  autoCheckUpdates: boolean;
  autoInstallUpdates: boolean;
}

export interface DshDetectResult {
  available: boolean;
  dshHome: string;
  noteCount: number;
  assetCount: number;
  alreadyImportedCount: number;
}

export interface DshImportResult {
  imported: number;
  updated: number;
  copiedAssets: number;
  total: number;
  unmatchedWorkspaces?: string[];
}

export interface SchedulerRuntimeStatus {
  isLeader: boolean;
  activeRunCount: number;
  lastTickAt?: number | null;
}

export interface BootstrapPayload {
  revision: number;
  notes: NoteRecord[];
  settings: NotesPublicSettings;
  webdavStatus: WebdavStatus;
  projects: AgyProjectOption[];
  models: AgyModelOption[];
  dshStatus: DshDetectResult;
  schedulerStatus: SchedulerRuntimeStatus;
  updateNotice: UpdateNotice;
  updateInstall: UpdateInstallState;
  updateSignature?: string;
  lastReloadError?: string;
  dueReminders: DueReminderStateMap;
  dueReminderRevision?: number;
}

export interface PollPayload {
  changed: boolean;
  revision: number;
  notes?: NoteRecord[];
  settings?: NotesPublicSettings;
  webdavStatus?: WebdavStatus;
  schedulerStatus?: SchedulerRuntimeStatus;
  updateSignature?: string;
  updateNotice?: UpdateNotice;
  updateInstall?: UpdateInstallState;
  dueReminders?: DueReminderStateMap;
  dueReminderRevision?: number;
}

export type NotesAppRpcAction =
  | 'bootstrap'
  | 'poll'
  | 'create_note'
  | 'update_note'
  | 'delete_note'
  | 'move_lane'
  | 'dispatch_note'
  | 'reset_task'
  | 'save_image'
  | 'save_file'
  | 'get_asset'
  | 'open_file'
  | 'list_projects'
  | 'list_models'
  | 'update_settings'
  | 'webdav_test'
  | 'webdav_backup'
  | 'webdav_list'
  | 'webdav_restore'
  | 'dsh_detect'
  | 'dsh_import'
  | 'update_check'
  | 'update_dismiss'
  | 'update_install'
  | 'update_status'
  | 'reload_server'
  | 'due_reminder_dismiss'
  | 'due_reminder_snooze'
  | 'due_reminder_test';
