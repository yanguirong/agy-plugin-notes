import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  MAX_NOTE_FILE_BYTES,
  MAX_NOTE_IMAGE_BYTES,
  NOTE_ASSET_PREFIX,
  NOTE_FILE_PREFIX,
} from '../shared/constants';

const execFileAsync = promisify(execFile);

const IMAGE_FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpe?g|webp|gif|svg)$/iu;
const ATTACHMENT_FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,10}$/iu;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/u;

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  zip: 'application/zip',
};

const MIME_TO_IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

function stripDataUrlPrefix(input: string): { base64: string; mimeType?: string } {
  const trimmed = input.trim();
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/iu.exec(trimmed);
  if (match) {
    return {
      mimeType: match[1].toLowerCase(),
      base64: match[2].replace(/\s+/gu, ''),
    };
  }
  return { base64: trimmed.replace(/\s+/gu, '') };
}

function decodeBase64Strict(rawBase64: string, maxBytes: number): Buffer {
  const clean = rawBase64.replace(/\s+/gu, '');
  if (clean.length === 0 || clean.length % 4 !== 0 || !BASE64_RE.test(clean)) {
    throw new Error('文件数据不是合法 base64');
  }
  const bytes = Buffer.from(clean, 'base64');
  if (bytes.byteLength === 0) {
    throw new Error('文件数据为空');
  }
  if (bytes.byteLength > maxBytes) {
    throw new Error(`文件超过上限（${Math.round(maxBytes / 1024 / 1024)} MiB）`);
  }
  return bytes;
}

function extensionOfFileName(name: string): string {
  const base = path.basename(name.trim());
  const dot = base.lastIndexOf('.');
  if (dot < 0) return 'bin';
  const ext = base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/gu, '');
  return ext === '' ? 'bin' : ext.slice(0, 10);
}

function sanitizeOpenFileName(name: string, ext: string): string {
  const leaf = (name.split(/[\\/]/u).pop() ?? '').trim();
  const cleaned = [...leaf]
    .filter((ch) => (ch.codePointAt(0) ?? 0) >= 32 && !'<>:"/\\|?*'.includes(ch))
    .join('')
    .trim();
  if (cleaned === '') return ext ? `attachment.${ext}` : 'attachment';
  if (ext && !cleaned.includes('.')) return `${cleaned}.${ext}`;
  return cleaned;
}

export function extractAssetFileName(refOrFileName: string): { kind: 'image' | 'file'; fileName: string } | null {
  const trimmed = refOrFileName.trim();
  if (trimmed.startsWith(NOTE_ASSET_PREFIX)) {
    const fileName = trimmed.slice(NOTE_ASSET_PREFIX.length);
    return IMAGE_FILE_RE.test(fileName) ? { kind: 'image', fileName } : null;
  }
  if (trimmed.startsWith(NOTE_FILE_PREFIX)) {
    const fileName = trimmed.slice(NOTE_FILE_PREFIX.length);
    return ATTACHMENT_FILE_RE.test(fileName) ? { kind: 'file', fileName } : null;
  }
  if (IMAGE_FILE_RE.test(trimmed)) return { kind: 'image', fileName: trimmed };
  if (ATTACHMENT_FILE_RE.test(trimmed)) return { kind: 'file', fileName: trimmed };
  return null;
}

export function mimeTypeForFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  const ext = fileName.slice(dot + 1).toLowerCase();
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

export function extractAssetRefsFromText(text: string): string[] {
  const refs = new Set<string>();
  const re = /(?:notes-asset|notes-file):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,10}/giu;
  for (const match of text.matchAll(re)) {
    refs.add(match[0]);
  }
  return [...refs];
}

interface InlineImageMatch {
  start: number;
  end: number;
  mimeType: string;
  base64: string;
}

function findInlineImages(text: string): InlineImageMatch[] {
  if (!text.includes('data:image/')) return [];
  const matches: InlineImageMatch[] = [];
  const subtype = 'png|jpeg|jpg|webp|gif|svg\\+xml';
  const dataUrl = `data:image/(${subtype});base64,([A-Za-z0-9+/=\\s]+?)`;
  const patterns = [
    new RegExp(`!\\[[^\\]]*\\]\\(\\s*(${dataUrl})(?=\\s*[)"'])`, 'giu'),
    new RegExp(`<img\\b[^>]*\\bsrc\\s*=\\s*["'](${dataUrl})["']`, 'giu'),
  ];
  for (const re of patterns) {
    for (const match of text.matchAll(re)) {
      const whole = match[0];
      const url = match[1];
      const sub = (match[2] ?? 'png').toLowerCase();
      if (!url) continue;
      const start = (match.index ?? 0) + whole.indexOf(url);
      const b64Offset = url.indexOf('base64,') + 7;
      matches.push({
        start,
        end: start + url.length,
        mimeType: sub === 'svg+xml' ? 'image/svg+xml' : `image/${sub === 'jpg' ? 'jpeg' : sub}`,
        base64: url.slice(b64Offset),
      });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

export interface AssetSaveImageResult {
  ref: string;
  fileName: string;
  dataUrl: string;
  mimeType: string;
  size: number;
}

export interface AssetSaveFileResult {
  ref: string;
  fileName: string;
  displayName: string;
  mimeType: string;
  size: number;
}

export interface AssetReadResult {
  ref: string;
  fileName: string;
  dataUrl: string;
  mimeType: string;
  size: number;
}

export interface AssetStore {
  readonly assetsDir: string;
  prepare(): Promise<void>;
  saveImage(input: { dataBase64: string; mimeType?: string }): Promise<AssetSaveImageResult>;
  saveFile(input: { dataBase64: string; fileName?: string; mimeType?: string }): Promise<AssetSaveFileResult>;
  readAssetAsDataUrl(refOrFileName: string): Promise<AssetReadResult | null>;
  resolveAssetPath(refOrFileName: string): string | null;
  openFileInSystem(refOrFileName: string, displayName?: string): Promise<void>;
  offloadInlineImages(text: string): Promise<{ text: string; changed: boolean; saved: number }>;
  copyRawAssetFile(srcPath: string, fileName: string): Promise<boolean>;
}

export function createAssetStore(assetsDir: string): AssetStore {
  const root = path.resolve(assetsDir);

  async function prepare(): Promise<void> {
    await mkdir(root, { recursive: true });
  }

  async function saveImage(input: { dataBase64: string; mimeType?: string }): Promise<AssetSaveImageResult> {
    const stripped = stripDataUrlPrefix(input.dataBase64);
    const mimeType = (input.mimeType || stripped.mimeType || 'image/png').trim().toLowerCase();
    const ext = MIME_TO_IMAGE_EXT[mimeType];
    if (!ext) {
      throw new Error(`不支持的图片类型：${mimeType}`);
    }
    const bytes = decodeBase64Strict(stripped.base64, MAX_NOTE_IMAGE_BYTES);
    await prepare();
    const fileName = `${randomUUID()}.${ext}`;
    await writeFile(path.join(root, fileName), bytes, { flag: 'wx' });
    const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
    return {
      ref: `${NOTE_ASSET_PREFIX}${fileName}`,
      fileName,
      dataUrl: `data:${normalizedMime};base64,${bytes.toString('base64')}`,
      mimeType: normalizedMime,
      size: bytes.byteLength,
    };
  }

  async function saveFile(input: {
    dataBase64: string;
    fileName?: string;
    mimeType?: string;
  }): Promise<AssetSaveFileResult> {
    const stripped = stripDataUrlPrefix(input.dataBase64);
    const displayName = (input.fileName ?? '').trim() || 'attachment';
    const ext = extensionOfFileName(displayName);
    const bytes = decodeBase64Strict(stripped.base64, MAX_NOTE_FILE_BYTES);
    await prepare();
    const fileName = `${randomUUID()}.${ext}`;
    await writeFile(path.join(root, fileName), bytes, { flag: 'wx' });
    const mimeType = (input.mimeType || stripped.mimeType || mimeTypeForFileName(fileName)).trim().toLowerCase();
    return {
      ref: `${NOTE_FILE_PREFIX}${fileName}`,
      fileName,
      displayName,
      mimeType,
      size: bytes.byteLength,
    };
  }

  function resolveAssetPath(refOrFileName: string): string | null {
    const parsed = extractAssetFileName(refOrFileName);
    if (!parsed) return null;
    return path.join(root, parsed.fileName);
  }

  async function readAssetAsDataUrl(refOrFileName: string): Promise<AssetReadResult | null> {
    const parsed = extractAssetFileName(refOrFileName);
    if (!parsed) return null;
    const fullPath = path.join(root, parsed.fileName);
    try {
      const bytes = await readFile(fullPath);
      const mimeType = mimeTypeForFileName(parsed.fileName);
      return {
        ref: parsed.kind === 'image' ? `${NOTE_ASSET_PREFIX}${parsed.fileName}` : `${NOTE_FILE_PREFIX}${parsed.fileName}`,
        fileName: parsed.fileName,
        dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
        mimeType,
        size: bytes.byteLength,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async function openFileInSystem(refOrFileName: string, displayName?: string): Promise<void> {
    const parsed = extractAssetFileName(refOrFileName);
    if (!parsed) throw new Error('附件引用非法');
    const srcPath = path.join(root, parsed.fileName);
    const ext = extensionOfFileName(parsed.fileName);
    const safeName = sanitizeOpenFileName(displayName ?? '', ext);
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'agy-notes-open-'));
    const targetPath = path.join(tempDir, safeName);
    await copyFile(srcPath, targetPath);

    try {
      if (process.platform === 'win32') {
        await execFileAsync('cmd', ['/c', 'start', '', targetPath], { windowsHide: true });
      } else if (process.platform === 'darwin') {
        await execFileAsync('open', [targetPath]);
      } else {
        await execFileAsync('xdg-open', [targetPath]);
      }
    } catch {
      throw new Error('系统没有可打开该附件的应用');
    }
  }

  async function offloadInlineImages(text: string): Promise<{ text: string; changed: boolean; saved: number }> {
    const matches = findInlineImages(text);
    if (matches.length === 0) return { text, changed: false, saved: 0 };

    const refs: string[] = [];
    for (const m of matches) {
      const saved = await saveImage({ dataBase64: m.base64, mimeType: m.mimeType });
      refs.push(saved.ref);
    }

    let out = text;
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const m = matches[i];
      out = out.slice(0, m.start) + refs[i] + out.slice(m.end);
    }
    return { text: out, changed: true, saved: matches.length };
  }

  async function copyRawAssetFile(srcPath: string, fileName: string): Promise<boolean> {
    if (!IMAGE_FILE_RE.test(fileName) && !ATTACHMENT_FILE_RE.test(fileName)) {
      return false;
    }
    await prepare();
    const destPath = path.join(root, fileName);
    try {
      await copyFile(srcPath, destPath);
      return true;
    } catch {
      return false;
    }
  }

  return {
    assetsDir: root,
    prepare,
    saveImage,
    saveFile,
    readAssetAsDataUrl,
    resolveAssetPath,
    openFileInSystem,
    offloadInlineImages,
    copyRawAssetFile,
  };
}
