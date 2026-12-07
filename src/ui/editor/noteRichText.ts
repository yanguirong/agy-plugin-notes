import { Node, type AnyExtension } from '@tiptap/core';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import StarterKit from '@tiptap/starter-kit';
import dos from 'highlight.js/lib/languages/dos';
import powershell from 'highlight.js/lib/languages/powershell';
import xml from 'highlight.js/lib/languages/xml';
import { common, createLowlight } from 'lowlight';
import { Markdown } from 'tiptap-markdown';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeMdBracketText(value: string): string {
  return value.replace(/[`*\\~[\]_]/g, (ch, idx) =>
    ch === '_' && idx > 0 && idx + 1 < value.length && /\w/.test(value[idx - 1]) && /\w/.test(value[idx + 1])
      ? ch
      : `\\${ch}`,
  );
}

export interface NoteImageMarkdownAttrs {
  src?: string | null;
  alt?: string | null;
  title?: string | null;
  width?: string | null;
}

/**
 * Serializes a note image node back to Markdown, preserving custom percentage width as inline HTML `<img>`.
 */
export function noteImageToMarkdown(attrs: NoteImageMarkdownAttrs): string {
  const src = attrs.src ?? '';
  const alt = attrs.alt ?? '';
  const title = attrs.title ?? '';
  const width = attrs.width && attrs.width.trim() !== '' ? attrs.width.trim() : null;
  if (width) {
    return `<img src="${escapeHtmlAttr(src)}" alt="${escapeHtmlAttr(alt)}" width="${escapeHtmlAttr(width)}"${
      title ? ` title="${escapeHtmlAttr(title)}"` : ''
    } />`;
  }
  const safeSrc = src.replace(/[()]/g, '\\$&');
  return `![${escapeMdBracketText(alt)}](${safeSrc}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''})`;
}

export const NoteImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => element.getAttribute('width'),
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'img[data-note-asset]',
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          return {
            src: dom.getAttribute('data-note-asset'),
            alt: dom.getAttribute('alt'),
            title: dom.getAttribute('title'),
            width: dom.getAttribute('width'),
          };
        },
      },
      {
        tag: 'img[src]',
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const attrs: Record<string, any> = { ...this.options.HTMLAttributes, ...HTMLAttributes };
    if (typeof attrs.src === 'string' && attrs.src.startsWith('notes-asset:')) {
      attrs['data-note-asset'] = attrs.src;
      delete attrs.src;
    }
    return ['img', attrs];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (text: string) => void }, node: { attrs: NoteImageMarkdownAttrs }) {
          state.write(noteImageToMarkdown(node.attrs));
        },
        parse: {
          updateDOM(element: HTMLElement) {
            element.querySelectorAll('img[src^="notes-asset:"]').forEach((img) => {
              const raw = img.getAttribute('src');
              if (raw) {
                img.setAttribute('data-note-asset', raw);
                img.removeAttribute('src');
              }
            });
          },
        },
      },
    };
  },
}).configure({
  inline: true,
  allowBase64: true,
});

export interface NoteFileMarkdownAttrs {
  src?: string | null;
  name?: string | null;
}

export const NoteFile = Node.create({
  name: 'noteFile',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      src: { default: null },
      name: { default: '' },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-note-file]',
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          return {
            src: dom.getAttribute('data-note-file'),
            name: dom.getAttribute('data-note-name') ?? dom.textContent ?? '',
          };
        },
      },
      {
        tag: 'a[href^="notes-file:"]',
        priority: 60,
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          return {
            src: dom.getAttribute('href'),
            name: (dom.textContent ?? '').replace(/^\s*📎\s*/u, '').trim(),
          };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const attrs = node.attrs as NoteFileMarkdownAttrs;
    const name = attrs.name ?? '';
    return ['span', { 'data-note-file': attrs.src ?? '', 'data-note-name': name }, `📎 ${name}`];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (text: string) => void }, node: { attrs: NoteFileMarkdownAttrs }) {
          const src = node.attrs.src ?? '';
          const label = escapeMdBracketText(`📎 ${node.attrs.name ?? ''}`);
          state.write(`[${label}](${src.replace(/[()]/g, '\\$&')})`);
        },
      },
    };
  },
});

const rawLowlight = createLowlight(common);
rawLowlight.register({ powershell, dos, vue: xml });

function isHighlightable(language: string | null | undefined): boolean {
  if (!language) return false;
  try {
    rawLowlight.highlight(language, '');
    return true;
  } catch {
    return false;
  }
}

export const noteLowlight = Object.assign(rawLowlight, {
  registered: (name: string) => isHighlightable(name),
});

export function isMacPlatform(platform?: string): boolean {
  const p = platform ?? (typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : '');
  return /mac|iphone|ipad|ipod/iu.test(p);
}

/**
 * Validates an external link URL before handing it to the host (`app.openLink`) or `window.open`.
 * Allows only credential-free `http:` and `https:` URLs to block `javascript:`, `data:`, `file:`, etc.
 */
export function sanitizeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && u.hostname) {
      return u.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export type ResolvedLinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'file'; ref: string };

/** Resolves an `<a href>` target into a safe action (external HTTP(S) link or local `notes-file:` attachment). */
export function resolveEditorLinkTarget(rawHref: string | null | undefined): ResolvedLinkTarget | null {
  const trimmed = (rawHref ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('notes-file:')) {
    return { kind: 'file', ref: trimmed };
  }
  const url = sanitizeExternalUrl(trimmed);
  return url ? { kind: 'external', url } : null;
}

export function isLinkOpenModifier(
  e: { ctrlKey: boolean; metaKey: boolean; altKey?: boolean; shiftKey?: boolean },
  isMac = isMacPlatform(),
): boolean {
  if (e.altKey || e.shiftKey) return false;
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

export function noteLinkExtension(): AnyExtension {
  return Link.configure({
    // Click opening is handled explicitly (Ctrl/Cmd+Click in editor, plain click in readonly views)
    // so links route through `app.openLink` inside the sandboxed MCP App iframe.
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    protocols: ['notes-file'],
    HTMLAttributes: {
      rel: 'noopener noreferrer',
      target: '_blank',
    },
  });
}

export function buildNoteRichTextExtensions(opts?: {
  readonly?: boolean;
  placeholder?: string;
  imageNode?: AnyExtension;
  fileNode?: AnyExtension;
}): AnyExtension[] {
  const readonly = opts?.readonly === true;
  const exts: AnyExtension[] = [
    StarterKit.configure({ codeBlock: false }),
    CodeBlockLowlight.configure({ lowlight: noteLowlight }),
    Markdown.configure({
      html: true,
      tightLists: true,
      bulletListMarker: '-',
      linkify: false,
      breaks: false,
      transformPastedText: false,
      transformCopiedText: false,
    }),
    opts?.imageNode ?? NoteImage,
    opts?.fileNode ?? NoteFile,
    noteLinkExtension(),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
  ];
  if (!readonly && opts?.placeholder) {
    exts.push(Placeholder.configure({ placeholder: opts.placeholder }));
  }
  return exts;
}

/**
 * Reads Markdown safely from a Tiptap editor instance with `tiptap-markdown`.
 */
export function getEditorMarkdown(editor: { storage?: Record<string, any> } | null | undefined): string {
  const md = editor?.storage?.markdown;
  if (md && typeof md.getMarkdown === 'function') {
    return String(md.getMarkdown() ?? '');
  }
  return '';
}
