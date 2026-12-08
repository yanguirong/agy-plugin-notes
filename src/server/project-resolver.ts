import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isNoWorkspace } from '../shared/constants';
import type { AgyProjectEnvironment, AgyProjectOption } from '../shared/types';
import type { LsClient, RawAgyProject, RawAgyProjectResource } from './ls-client';

const PROJECT_CACHE_TTL_MS = 10_000;
const IGNORED_PROJECT_IDS = new Set(['default-cli-project', 'outside-of-project']);

/**
 * Decodes an Antigravity `file://` URI (e.g. `file:///d%3A/projects/demo-web-app`)
 * or raw filesystem path into a clean OS-native path (`D:\projects\demo-web-app` on win32)
 * so imported DSH `workspace` strings match `project.workspacePath` identically.
 */
export function decodeWorkspaceUriToPath(
  rawUri: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const raw = String(rawUri || '').trim();
  if (!raw) return '';
  let decoded = raw;
  if (/^file:\/\//iu.test(decoded)) {
    decoded = decoded.replace(/^file:\/\//iu, '');
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      decoded = decoded.replace(/%3A/giu, ':');
    }
    if (/^\/+[A-Za-z]:/u.test(decoded)) {
      decoded = decoded.replace(/^\/+(?=[A-Za-z]:)/u, '');
    }
  } else {
    try {
      if (/%[0-9A-Fa-f]{2}/u.test(decoded)) {
        decoded = decodeURIComponent(decoded);
      }
    } catch {
      // Keep literal path characters
    }
  }

  const slashNormalized = decoded.replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (!slashNormalized) return '';

  if (platform === 'win32') {
    const driveMatch = /^([A-Za-z]):(\/.*)?$/u.exec(slashNormalized);
    if (driveMatch) {
      const drive = driveMatch[1].toUpperCase();
      const rest = (driveMatch[2] || '').replace(/\//gu, '\\');
      return rest ? `${drive}:${rest}` : `${drive}:\\`;
    }
    return slashNormalized.replace(/\//gu, '\\');
  }
  return slashNormalized.startsWith('/') ? slashNormalized : `/${slashNormalized}`;
}

export function normalizeWorkspaceCompareKey(
  rawPathOrUri: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const clean = decodeWorkspaceUriToPath(rawPathOrUri, 'linux')
    .replace(/^\/+(?=[A-Za-z]:)/u, '')
    .replace(/\/+$/u, '');
  return platform === 'win32' ? clean.toLowerCase() : clean;
}

export function extractPrimaryResource(
  resources: RawAgyProjectResource[] | undefined,
): { folderUri: string; gitBranch?: string } | null {
  if (!Array.isArray(resources)) return null;
  for (const res of resources) {
    if (res?.gitFolder?.folderUri) {
      return {
        folderUri: res.gitFolder.folderUri,
        gitBranch: res.gitFolder.defaultBranch || undefined,
      };
    }
    if (res?.folderUri) {
      return { folderUri: res.folderUri };
    }
  }
  return null;
}

function leafFolderName(fsPath: string): string {
  const parts = fsPath.replace(/[\\/]+$/u, '').split(/[\\/]/u).filter(Boolean);
  return parts[parts.length - 1] || fsPath;
}

function parentAndLeafName(fsPath: string): string {
  const parts = fsPath.replace(/[\\/]+$/u, '').split(/[\\/]/u).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  }
  return parts[parts.length - 1] || fsPath;
}

export function normalizeRawProject(
  raw: RawAgyProject | null | undefined,
  platform: NodeJS.Platform = process.platform,
): AgyProjectOption | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  if (IGNORED_PROJECT_IDS.has(raw.id)) return null;
  if (raw.sidecar?.sidecarId) return null;

  const primary = extractPrimaryResource(raw.projectResources?.resources);
  if (!primary?.folderUri) return null;

  const workspacePath = decodeWorkspaceUriToPath(primary.folderUri, platform);
  if (!workspacePath) return null;

  const environments: AgyProjectEnvironment[] = [];
  for (const env of raw.environments?.environments ?? []) {
    if (!env?.id) continue;
    const envRes = extractPrimaryResource(env.resources?.resources);
    if (!envRes?.folderUri) continue;
    const envPath = decodeWorkspaceUriToPath(envRes.folderUri, platform);
    if (!envPath) continue;
    environments.push({
      id: env.id,
      name: env.name?.trim() || leafFolderName(envPath),
      workspacePath: envPath,
      folderUri: envRes.folderUri,
    });
  }

  return {
    id: raw.id,
    projectId: raw.id,
    name: raw.name?.trim() || leafFolderName(workspacePath),
    workspacePath,
    folderUri: primary.folderUri,
    ...(primary.gitBranch ? { gitBranch: primary.gitBranch } : {}),
    ...(environments.length > 0 ? { environments } : {}),
  };
}

export function readLocalProjectFiles(
  projectsDir: string,
  platform: NodeJS.Platform = process.platform,
): RawAgyProject[] {
  if (!projectsDir || !existsSync(projectsDir)) return [];
  let names: string[] = [];
  try {
    names = readdirSync(projectsDir);
  } catch {
    return [];
  }
  const out: RawAgyProject[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = JSON.parse(readFileSync(path.join(projectsDir, name), 'utf8'));
      if (raw && typeof raw === 'object' && typeof raw.id === 'string') {
        out.push(raw as RawAgyProject);
      }
    } catch {
      // Ignore unreadable project file
    }
  }
  void platform;
  return out;
}

export interface ResolvedProjectBinding {
  projectId?: string;
  environmentId?: string;
  workspacePath: string;
  matchedProject?: AgyProjectOption;
}

export interface ProjectResolver {
  listProjects(opts?: { forceRefresh?: boolean }): Promise<AgyProjectOption[]>;
  resolveWorkspaceToProject(
    workspacePath: string | undefined | null,
    explicitProjectId?: string | null,
    explicitEnvironmentId?: string | null,
    opts?: { forceRefresh?: boolean },
  ): Promise<ResolvedProjectBinding>;
}

export interface ProjectResolverOptions {
  lsClient?: LsClient;
  geminiDir?: string;
  projectsDir?: string;
  platform?: NodeJS.Platform;
}

export function createProjectResolver(options: ProjectResolverOptions = {}): ProjectResolver {
  const platform = options.platform ?? process.platform;
  const geminiBase =
    options.geminiDir ||
    process.env.ANTIGRAVITY_GEMINI_DIR?.trim() ||
    path.join(homedir(), '.gemini');
  const projectsDir = options.projectsDir || path.join(geminiBase, 'config', 'projects');

  let cachedProjects: AgyProjectOption[] | null = null;
  let cachedAtMs = 0;

  async function listProjects(opts: { forceRefresh?: boolean } = {}): Promise<AgyProjectOption[]> {
    const now = Date.now();
    if (!opts.forceRefresh && cachedProjects && now - cachedAtMs < PROJECT_CACHE_TTL_MS) {
      return cachedProjects;
    }

    const byId = new Map<string, RawAgyProject>();

    // 1. Seed from ~/.gemini/config/projects/*.json (zero-latency & works offline)
    for (const local of readLocalProjectFiles(projectsDir, platform)) {
      byId.set(local.id, local);
    }

    // 2. Overlay live LanguageServerService/ListProjects + ReadProject when available
    if (options.lsClient) {
      try {
        const ids = await options.lsClient.listProjectIds();
        const filteredIds = ids.filter((id) => !IGNORED_PROJECT_IDS.has(id));
        const results = await Promise.allSettled(
          filteredIds.map((id) => options.lsClient!.readProject(id)),
        );
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value?.id) {
            byId.set(r.value.id, r.value);
          }
        }
      } catch {
        // Gracefully fall back to local projects directory when LS is unreachable
      }
    }

    const normalized: AgyProjectOption[] = [];
    for (const raw of byId.values()) {
      const opt = normalizeRawProject(raw, platform);
      if (opt) normalized.push(opt);
    }

    // Disambiguate duplicate display names using parent/leaf
    const nameCounts = new Map<string, number>();
    for (const p of normalized) {
      const k = p.name.toLowerCase();
      nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
    }
    for (const p of normalized) {
      if ((nameCounts.get(p.name.toLowerCase()) ?? 0) > 1) {
        p.name = parentAndLeafName(p.workspacePath);
      }
    }

    normalized.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    cachedProjects = normalized;
    cachedAtMs = Date.now();
    return normalized;
  }

  async function resolveWorkspaceToProject(
    workspacePath: string | undefined | null,
    explicitProjectId?: string | null,
    explicitEnvironmentId?: string | null,
    opts?: { forceRefresh?: boolean },
  ): Promise<ResolvedProjectBinding> {
    const rawTrimmed = workspacePath?.trim() || '';
    if (isNoWorkspace(rawTrimmed)) {
      return { workspacePath: '' };
    }
    const isBareName =
      Boolean(rawTrimmed) && !/^file:\/\//iu.test(rawTrimmed) && !/[\\/:]/u.test(rawTrimmed);
    const cleanWorkspace = rawTrimmed
      ? isBareName
        ? rawTrimmed
        : decodeWorkspaceUriToPath(rawTrimmed, platform)
      : '';
    const projects = await listProjects({ forceRefresh: Boolean(opts?.forceRefresh) });

    if (explicitProjectId) {
      const hit = projects.find((p) => p.id === explicitProjectId);
      if (hit) {
        const validEnv =
          explicitEnvironmentId && hit.environments?.some((e) => e.id === explicitEnvironmentId)
            ? explicitEnvironmentId
            : undefined;
        return {
          projectId: hit.id,
          ...(validEnv ? { environmentId: validEnv } : {}),
          workspacePath: cleanWorkspace || hit.workspacePath,
          matchedProject: hit,
        };
      }
    }

    if (!cleanWorkspace) {
      return { workspacePath: '' };
    }

    const targetKey = normalizeWorkspaceCompareKey(cleanWorkspace, platform);

    // 1. Exact folder match
    for (const proj of projects) {
      if (normalizeWorkspaceCompareKey(proj.workspacePath, platform) === targetKey) {
        return {
          projectId: proj.id,
          workspacePath: proj.workspacePath,
          matchedProject: proj,
        };
      }
    }

    // 2. Exact worktree environment match
    for (const proj of projects) {
      for (const env of proj.environments ?? []) {
        if (normalizeWorkspaceCompareKey(env.workspacePath, platform) === targetKey) {
          return {
            projectId: proj.id,
            environmentId: env.id,
            workspacePath: env.workspacePath,
            matchedProject: proj,
          };
        }
      }
    }

    // 3. Longest ancestor directory match (note workspace is a subfolder inside project root)
    let bestAncestor: { proj: AgyProjectOption; keyLen: number } | null = null;
    for (const proj of projects) {
      const projKey = normalizeWorkspaceCompareKey(proj.workspacePath, platform);
      if (projKey && targetKey.startsWith(`${projKey}/`)) {
        if (!bestAncestor || projKey.length > bestAncestor.keyLen) {
          bestAncestor = { proj, keyLen: projKey.length };
        }
      }
    }
    if (bestAncestor) {
      return {
        projectId: bestAncestor.proj.id,
        workspacePath: cleanWorkspace,
        matchedProject: bestAncestor.proj,
      };
    }

    // 4. Unambiguous single leaf-folder name match
    const targetLeaf = leafFolderName(cleanWorkspace).toLowerCase();
    const leafMatches = projects.filter(
      (p) =>
        p.name.toLowerCase() === targetLeaf ||
        leafFolderName(p.workspacePath).toLowerCase() === targetLeaf,
    );
    if (leafMatches.length === 1) {
      return {
        projectId: leafMatches[0].id,
        workspacePath: isBareName ? leafMatches[0].workspacePath : cleanWorkspace,
        matchedProject: leafMatches[0],
      };
    }

    return { workspacePath: cleanWorkspace };
  }

  return {
    listProjects,
    resolveWorkspaceToProject,
  };
}
