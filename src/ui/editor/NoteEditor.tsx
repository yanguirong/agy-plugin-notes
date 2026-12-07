import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import {
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code,
  ExternalLink,
  FileCode2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Trash2,
  Undo2,
  Unlink,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CustomSelect } from '../components/CustomSelect';
import { useDismiss, usePresence } from '../components/motion';
import { CODE_LANGUAGES, toggleNoteCodeBlock } from './noteCodeBlock';
import { buildMediaExtensions, type MediaAssetBridge } from './NoteMediaViews';
import {
  buildNoteRichTextExtensions,
  getEditorMarkdown,
  isLinkOpenModifier,
  isMacPlatform,
  resolveEditorLinkTarget,
  type ResolvedLinkTarget,
} from './noteRichText';

export interface NoteEditorBridge extends MediaAssetBridge {
  saveImage(dataBase64: string, mimeType: string): Promise<{ ref: string; fileName: string; dataUrl: string }>;
  saveFile(dataBase64: string, fileName: string, mimeType?: string): Promise<{ ref: string; fileName: string; displayName: string }>;
}

export interface NoteEditorProps {
  initialMarkdown: string;
  disabled?: boolean;
  bridge: NoteEditorBridge;
  onChange: (markdown: string) => void;
  /** Called once on editor creation with Tiptap's normalized initial Markdown. */
  onInitialNormalize?: (markdown: string) => void;
  onError?: (message: string) => void;
  /** Allows parent dialog to check & close open toolbar popovers on Escape. */
  closePopoversRef?: React.MutableRefObject<(() => boolean) | null>;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取剪贴板文件失败'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

function formatLinkTipUrl(target: ResolvedLinkTarget): string {
  if (target.kind === 'file') return '本地附件';
  return target.url.replace(/^https?:\/\//iu, '').replace(/\/$/u, '');
}

interface LinkHoverTip {
  label: string;
  top: number;
  left: number;
  maxWidth: number;
  placement: 'top' | 'bottom';
}

function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(https?:|mailto:|tel:|notes-file:|\/|#)/iu.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function imageElementToPngBlob(img: HTMLImageElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) {
      reject(new Error('Image has zero dimensions'));
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas 2D context unavailable'));
      return;
    }
    ctx.drawImage(img, 0, 0, w, h);
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG'));
    }, 'image/png');
  });
}

function enrichClipboardHtml(html: string, assetImgs: Map<string, HTMLImageElement>): string {
  if (!html || assetImgs.size === 0 || typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let changed = false;
  doc.querySelectorAll<HTMLImageElement>('img[data-note-asset]').forEach((imgEl) => {
    if (imgEl.getAttribute('src')) return;
    const assetRef = imgEl.getAttribute('data-note-asset');
    const domImg = assetRef ? assetImgs.get(assetRef) : undefined;
    if (domImg?.src) {
      imgEl.setAttribute('src', domImg.src);
      changed = true;
    }
  });
  return changed ? doc.body.innerHTML : html;
}

export function NoteEditor({
  initialMarkdown,
  disabled = false,
  bridge,
  onChange,
  onInitialNormalize,
  onError,
  closePopoversRef,
}: NoteEditorProps) {
  const [, setTick] = useState(0);
  const [headingOpen, setHeadingOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [tableOpen, setTableOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreTableOpen, setMoreTableOpen] = useState(false);
  const [hoverCell, setHoverCell] = useState<[number, number]>([0, 0]);
  const [activeToolId, setActiveToolId] = useState<string>('bold');
  const [compactToolbar, setCompactToolbar] = useState<boolean>(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 480px)').matches),
  );
  const [modPressed, setModPressed] = useState(false);
  const [hoverTip, setHoverTip] = useState<LinkHoverTip | null>(null);
  const isMac = useMemo(() => isMacPlatform(), []);
  const modPressedRef = useRef(false);
  modPressedRef.current = modPressed;
  const hoverAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onInitialNormalizeRef = useRef(onInitialNormalize);
  onInitialNormalizeRef.current = onInitialNormalize;
  const initialNormalizedRef = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;

  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 480px)');
    if (!mq) return;
    setCompactToolbar(mq.matches);
    const onMqChange = (e: MediaQueryListEvent) => {
      setCompactToolbar(e.matches);
      if (!e.matches) {
        setMoreOpen(false);
        setMoreTableOpen(false);
      } else {
        setTableOpen(false);
      }
    };
    mq.addEventListener('change', onMqChange);
    return () => mq.removeEventListener('change', onMqChange);
  }, []);

  const extensions = useMemo(() => {
    const { ImageExt, FileExt } = buildMediaExtensions({
      getAsset: (ref) => bridgeRef.current.getAsset(ref),
      openFile: (ref, displayName) => bridgeRef.current.openFile(ref, displayName),
      onPreviewImage: (session) => bridgeRef.current.onPreviewImage?.(session),
    });
    return buildNoteRichTextExtensions({
      readonly: false,
      placeholder: '支持 Markdown、待办清单、表格、粘贴图片或文件…',
      imageNode: ImageExt,
      fileNode: FileExt,
    });
  }, []);

  const clearHoverTip = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    hoverAnchorRef.current = null;
    setHoverTip(null);
  }, []);

  useEffect(() => {
    const modKey = isMac ? 'Meta' : 'Control';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === modKey && !e.altKey && !e.shiftKey) setModPressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === modKey) setModPressed(false);
    };
    const onBlur = () => {
      setModPressed(false);
      clearHoverTip();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      clearHoverTip();
    };
  }, [isMac, clearHoverTip]);

  const computeLinkTip = useCallback((anchor: HTMLAnchorElement, target: ResolvedLinkTarget): LinkHoverTip => {
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;
    const cap = Math.min(340, Math.max(160, vw - pad * 2));
    const left = Math.min(Math.max(pad, rect.left), Math.max(pad, vw - cap - pad));
    const placeBottom = rect.bottom + 38 <= vh;
    return {
      label: formatLinkTipUrl(target),
      left,
      top: placeBottom ? rect.bottom + 6 : Math.max(pad, rect.top - 6),
      maxWidth: Math.min(cap, Math.max(120, vw - left - pad)),
      placement: placeBottom ? 'bottom' : 'top',
    };
  }, []);

  const handleProseMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const anchor = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || e.button !== 0 || !isLinkOpenModifier(e, isMac)) return;
      if (resolveEditorLinkTarget(anchor.getAttribute('href'))) {
        // Keep caret/selection undisturbed when Ctrl/Cmd+clicking a link.
        e.preventDefault();
      }
    },
    [isMac],
  );

  const handleProseClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const anchor = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      // Block native <a> navigation inside the editable surface (avoids sandbox popup failure / double-open).
      e.preventDefault();
      if (e.button !== 0 || !isLinkOpenModifier(e, isMac)) return;
      const target = resolveEditorLinkTarget(anchor.getAttribute('href'));
      if (!target) return;
      e.stopPropagation();
      setModPressed(false);
      clearHoverTip();
      if (target.kind === 'file') {
        void bridgeRef.current.openFile(target.ref, (anchor.textContent ?? '').trim() || undefined);
      } else {
        void bridgeRef.current.openExternal?.(target.url);
      }
    },
    [isMac, clearHoverTip],
  );

  const handleProseMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const anchor = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      if (hoverAnchorRef.current === anchor) return;
      const target = resolveEditorLinkTarget(anchor.getAttribute('href'));
      if (!target) {
        clearHoverTip();
        return;
      }
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      hoverAnchorRef.current = anchor;
      if (modPressedRef.current) {
        setHoverTip(computeLinkTip(anchor, target));
      } else {
        hoverTimerRef.current = window.setTimeout(() => {
          hoverTimerRef.current = null;
          if (hoverAnchorRef.current === anchor) {
            setHoverTip(computeLinkTip(anchor, target));
          }
        }, 120);
      }
    },
    [clearHoverTip, computeLinkTip],
  );

  const handleProseMouseOut = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const anchor = hoverAnchorRef.current;
      if (!anchor) return;
      const nextAnchor = (e.relatedTarget as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
      if (nextAnchor === anchor) return;
      clearHoverTip();
    },
    [clearHoverTip],
  );

  const editor = useEditor({
    extensions,
    content: initialMarkdown,
    editable: !disabled,
    onCreate({ editor: ed }) {
      if (!initialNormalizedRef.current) {
        initialNormalizedRef.current = true;
        onInitialNormalizeRef.current?.(getEditorMarkdown(ed));
      }
    },
    onUpdate({ editor: ed, transaction }) {
      if (!transaction.docChanged) return;
      clearHoverTip();
      onChangeRef.current(getEditorMarkdown(ed));
      setTick((n) => n + 1);
    },
    onSelectionUpdate() {
      setTick((n) => n + 1);
    },
    onTransaction({ transaction }) {
      if (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet) {
        setTick((n) => n + 1);
      }
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  const headingPresence = usePresence(headingOpen, 160);
  const linkPresence = usePresence(linkOpen, 160);
  const tablePresence = usePresence(tableOpen, 160);
  const morePresence = usePresence(moreOpen, 160);
  const headingPopoverRef = useDismiss<HTMLDivElement>(headingOpen, () => setHeadingOpen(false));
  const linkPopoverRef = useDismiss<HTMLDivElement>(linkOpen, () => setLinkOpen(false));
  const tablePopoverRef = useDismiss<HTMLDivElement>(tableOpen, () => setTableOpen(false));
  const morePopoverRef = useDismiss<HTMLDivElement>(moreOpen, () => {
    setMoreOpen(false);
    setMoreTableOpen(false);
  });

  useEffect(() => {
    if (!closePopoversRef) return;
    closePopoversRef.current = () => {
      if (headingOpen || linkOpen || tableOpen || moreOpen) {
        setHeadingOpen(false);
        setLinkOpen(false);
        setTableOpen(false);
        setMoreOpen(false);
        setMoreTableOpen(false);
        return true;
      }
      return false;
    };
    return () => {
      closePopoversRef.current = null;
    };
  }, [closePopoversRef, headingOpen, linkOpen, tableOpen, moreOpen]);

  const openLinkEditor = useCallback((ed: Editor) => {
    setHeadingOpen(false);
    setTableOpen(false);
    setMoreOpen(false);
    setMoreTableOpen(false);
    const prevHref = String(ed.getAttributes('link').href ?? '');
    const { from, to } = ed.state.selection;
    const selectedText = from < to ? ed.state.doc.textBetween(from, to, ' ') : '';
    setLinkUrl(prevHref);
    setLinkText(selectedText);
    setLinkOpen(true);
  }, []);

  // Mod-K shortcut for Link popover (capture phase so it stays scoped to editor)
  useEffect(() => {
    if (!editor || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const active = document.activeElement;
        if (rootRef.current && active && rootRef.current.contains(active)) {
          e.preventDefault();
          e.stopPropagation();
          openLinkEditor(editor);
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor, disabled, openLinkEditor]);

  // Capture/bubble clipboard copy & cut so selected images copy as real image/png + resolved HTML
  useEffect(() => {
    if (!editor) return;
    interface CopySnapshot {
      type: 'copy' | 'cut';
      assetImgs: Map<string, HTMLImageElement>;
      selectedImg: HTMLImageElement | null;
      isImageNodeSelection: boolean;
      selectedNodeAttrs: Record<string, any> | null;
    }
    let pending: CopySnapshot | null = null;

    const onCapture = (e: ClipboardEvent) => {
      pending = null;
      const target = e.target as Node | null;
      const active = document.activeElement;
      const inside =
        (rootRef.current && target && rootRef.current.contains(target)) ||
        (rootRef.current && active && rootRef.current.contains(active));
      if (!inside || !rootRef.current) return;

      const assetImgs = new Map<string, HTMLImageElement>();
      rootRef.current.querySelectorAll<HTMLElement>('.neImageWrap[data-note-asset]').forEach((wrapEl) => {
        const ref = wrapEl.getAttribute('data-note-asset');
        const imgEl = wrapEl.querySelector<HTMLImageElement>('img');
        if (ref && imgEl?.src) assetImgs.set(ref, imgEl);
      });
      const selectedImg = rootRef.current.querySelector<HTMLImageElement>('.neImageWrap[data-selected="true"] img');
      const sel = editor.state.selection;
      const isImageNodeSelection = sel instanceof NodeSelection && sel.node.type.name === 'image';
      pending = {
        type: e.type === 'cut' ? 'cut' : 'copy',
        assetImgs,
        selectedImg,
        isImageNodeSelection,
        selectedNodeAttrs: isImageNodeSelection ? { ...sel.node.attrs } : null,
      };
    };

    const onBubble = (e: ClipboardEvent) => {
      const snap = pending;
      pending = null;
      if (!snap) return;
      const dt = e.clipboardData;
      if (!dt) return;

      const rawHtml = dt.getData('text/html');
      const plain = dt.getData('text/plain');
      let html = enrichClipboardHtml(rawHtml, snap.assetImgs);

      // If focus was inside a contentEditable=false NodeView child (e.g. resize handle), synthesize HTML.
      if (!html && snap.isImageNodeSelection && snap.selectedImg?.src) {
        const img = document.createElement('img');
        img.src = snap.selectedImg.src;
        if (snap.selectedNodeAttrs?.alt) img.alt = String(snap.selectedNodeAttrs.alt);
        if (snap.selectedNodeAttrs?.width) img.setAttribute('width', String(snap.selectedNodeAttrs.width));
        if (typeof snap.selectedNodeAttrs?.src === 'string' && snap.selectedNodeAttrs.src.startsWith('notes-asset:')) {
          img.setAttribute('data-note-asset', snap.selectedNodeAttrs.src);
        }
        img.setAttribute('data-pm-slice', '0 0 []');
        html = img.outerHTML;
        if (snap.type === 'cut' && !disabled && !editor.isDestroyed) {
          editor.chain().focus().deleteSelection().run();
        }
      }

      if (html && (html !== rawHtml || !rawHtml)) {
        e.preventDefault();
        dt.setData('text/html', html);
        if (!rawHtml) dt.setData('text/plain', '');
      }

      const targetImg =
        snap.selectedImg ??
        (snap.isImageNodeSelection && typeof snap.selectedNodeAttrs?.src === 'string'
          ? snap.assetImgs.get(snap.selectedNodeAttrs.src) ?? null
          : null);
      const isSingleImage = Boolean(targetImg) && (snap.isImageNodeSelection || plain === '');

      if (isSingleImage && targetImg && targetImg.complete && targetImg.naturalWidth > 0) {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          try {
            const pngPromise = imageElementToPngBlob(targetImg);
            const itemData: Record<string, Blob | Promise<Blob>> = { 'image/png': pngPromise };
            if (html) itemData['text/html'] = new Blob([html], { type: 'text/html' });
            void navigator.clipboard.write([new ClipboardItem(itemData)]).catch(() => undefined);
          } catch {
            /* Keep synchronous clipboardData HTML fallback */
          }
        }
      }
    };

    window.addEventListener('copy', onCapture, true);
    window.addEventListener('cut', onCapture, true);
    window.addEventListener('copy', onBubble, false);
    window.addEventListener('cut', onBubble, false);
    return () => {
      window.removeEventListener('copy', onCapture, true);
      window.removeEventListener('cut', onCapture, true);
      window.removeEventListener('copy', onBubble, false);
      window.removeEventListener('cut', onBubble, false);
    };
  }, [editor, disabled]);

  // Capture-phase clipboard paste for images & files
  useEffect(() => {
    if (!editor || disabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as Node | null;
      const active = document.activeElement;
      const inside =
        (rootRef.current && target && rootRef.current.contains(target)) ||
        (rootRef.current && active && rootRef.current.contains(active));
      if (!inside) return;

      const dt = e.clipboardData;
      if (!dt) return;
      const html = dt.getData('text/html');
      if (html && html.includes('data-pm-slice') && (html.includes('data-note-asset') || html.includes('data-note-file'))) {
        return;
      }
      const files: File[] = [];
      if (dt.items && dt.items.length > 0) {
        for (const item of Array.from(dt.items)) {
          if (item.kind === 'file') {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      } else if (dt.files && dt.files.length > 0) {
        files.push(...Array.from(dt.files));
      }
      if (files.length === 0) return;

      e.preventDefault();
      e.stopPropagation();

      void (async () => {
        for (const file of files) {
          try {
            const base64 = await readFileAsBase64(file);
            if (file.type.startsWith('image/')) {
              const saved = await bridgeRef.current.saveImage(base64, file.type);
              if (!editor.isDestroyed) {
                editor.chain().focus().setImage({ src: saved.ref, alt: '' }).run();
              }
            } else {
              const saved = await bridgeRef.current.saveFile(base64, file.name || 'attachment', file.type || undefined);
              if (!editor.isDestroyed) {
                editor
                  .chain()
                  .focus()
                  .insertContent({
                    type: 'noteFile',
                    attrs: { src: saved.ref, name: saved.displayName || saved.fileName },
                  })
                  .run();
              }
            }
          } catch (err) {
            onErrorRef.current?.(err instanceof Error ? err.message : String(err ?? '粘贴附件失败'));
          }
        }
      })();
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
  }, [editor, disabled]);

  const applyLink = () => {
    if (!editor) return;
    const href = normalizeLinkUrl(linkUrl);
    if (!href) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const { empty } = editor.state.selection;
    if (empty && linkText.trim()) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: linkText.trim(),
          marks: [{ type: 'link', attrs: { href } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    }
    setLinkOpen(false);
  };

  const inCodeBlock = Boolean(editor?.isActive('codeBlock'));
  const codeLang = inCodeBlock ? String(editor?.getAttributes('codeBlock').language ?? '') : '';
  const inTable = Boolean(editor?.isActive('table'));
  const inLink = Boolean(editor?.isActive('link'));
  const inBlockquote = Boolean(editor?.isActive('blockquote'));
  const activeHeadingLevel = editor?.isActive('heading', { level: 1 })
    ? 1
    : editor?.isActive('heading', { level: 2 })
      ? 2
      : editor?.isActive('heading', { level: 3 })
        ? 3
        : 0;
  const canUndo = Boolean(editor?.can().undo());
  const canRedo = Boolean(editor?.can().redo());

  const effectiveRovingId =
    (activeToolId === 'undo' && !canUndo) ||
    (activeToolId === 'redo' && !canRedo) ||
    (activeToolId === 'codeLang' && !inCodeBlock) ||
    (compactToolbar && (activeToolId === 'quote' || activeToolId === 'table' || activeToolId === 'hr')) ||
    (!compactToolbar && activeToolId === 'more')
      ? 'bold'
      : activeToolId;

  const getToolProps = (id: string) => ({
    'data-tool-id': id,
    tabIndex: effectiveRovingId === id ? 0 : -1,
    onFocus: () => setActiveToolId(id),
  });

  const handleToolbarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('.nePopover')) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const items = Array.from(toolbar.querySelectorAll<HTMLElement>('[data-tool-id]:not(:disabled)'));
    if (items.length === 0) return;
    const current = target.closest<HTMLElement>('[data-tool-id]');
    const curIdx = current ? items.indexOf(current) : -1;
    if (curIdx < 0) return;

    e.preventDefault();
    let nextIdx = curIdx;
    if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = items.length - 1;

    const nextEl = items[nextIdx];
    const nextId = nextEl.dataset.toolId;
    if (nextId) setActiveToolId(nextId);
    nextEl.focus();
  };

  const renderTablePanel = (closeTablePanel: () => void) =>
    inTable ? (
      <div className="neTableMenu">
        <button
          type="button"
          className="neTableMenuBtn"
          onClick={() => {
            editor?.chain().focus().addRowBefore().run();
            closeTablePanel();
          }}
        >
          上方插入行
        </button>
        <button
          type="button"
          className="neTableMenuBtn"
          onClick={() => {
            editor?.chain().focus().addRowAfter().run();
            closeTablePanel();
          }}
        >
          下方插入行
        </button>
        <button
          type="button"
          className="neTableMenuBtn"
          onClick={() => {
            editor?.chain().focus().deleteRow().run();
            closeTablePanel();
          }}
        >
          删除当前行
        </button>
        <button
          type="button"
          className="neTableMenuBtn"
          onClick={() => {
            editor?.chain().focus().addColumnBefore().run();
            closeTablePanel();
          }}
        >
          左侧插入列
        </button>
        <button
          type="button"
          className="neTableMenuBtn"
          onClick={() => {
            editor?.chain().focus().addColumnAfter().run();
            closeTablePanel();
          }}
        >
          右侧插入列
        </button>
        <button
          type="button"
          className="neTableMenuBtn"
          onClick={() => {
            editor?.chain().focus().deleteColumn().run();
            closeTablePanel();
          }}
        >
          删除当前列
        </button>
        <button
          type="button"
          className="neTableMenuBtn danger"
          onClick={() => {
            editor?.chain().focus().deleteTable().run();
            closeTablePanel();
          }}
        >
          <Trash2 size={13} aria-hidden="true" />
          删除表格
        </button>
      </div>
    ) : (
      <div>
        <div className="neTableGrid" onMouseLeave={() => setHoverCell([0, 0])}>
          {Array.from({ length: 36 }, (_, idx) => {
            const r = Math.floor(idx / 6) + 1;
            const c = (idx % 6) + 1;
            const active = r <= hoverCell[0] && c <= hoverCell[1];
            return (
              <button
                key={`${r}-${c}`}
                type="button"
                className="neTableCell"
                data-active={active ? 'true' : undefined}
                aria-label={`插入 ${r} 行 ${c} 列表格`}
                onMouseEnter={() => setHoverCell([r, c])}
                onClick={() => {
                  editor?.chain().focus().insertTable({ rows: r, cols: c, withHeaderRow: true }).run();
                  closeTablePanel();
                }}
              />
            );
          })}
        </div>
        <div className="neTableDim">
          {hoverCell[0] > 0 ? `${hoverCell[0]} × ${hoverCell[1]}` : '选择行列'}
        </div>
      </div>
    );

  return (
    <div ref={rootRef} style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, flex: 1 }}>
      <div
        ref={toolbarRef}
        className="neToolbar"
        role="toolbar"
        aria-label="Markdown 格式工具栏"
        onKeyDown={handleToolbarKeyDown}
      >
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('bold')}
          title="加粗 (Ctrl+B)"
          aria-label="加粗"
          aria-pressed={Boolean(editor?.isActive('bold'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('italic')}
          title="斜体 (Ctrl+I)"
          aria-label="斜体"
          aria-pressed={Boolean(editor?.isActive('italic'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('strike')}
          title="删除线"
          aria-label="删除线"
          aria-pressed={Boolean(editor?.isActive('strike'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
        >
          <Strikethrough size={15} aria-hidden="true" />
        </button>

        <span className="neToolDivider" aria-hidden="true" />

        {/* Compact Heading Dropdown */}
        <div ref={headingPopoverRef} className="nePopoverWrap">
          <button
            type="button"
            className="neToolBtn neHeadingBtn"
            {...getToolProps('heading')}
            title="标题级别"
            aria-label={activeHeadingLevel ? `标题级别：${activeHeadingLevel}级标题` : '标题级别'}
            aria-haspopup="menu"
            aria-expanded={headingOpen}
            data-active={activeHeadingLevel > 0 || headingOpen ? 'true' : undefined}
            disabled={disabled || !editor}
            onClick={() => {
              setLinkOpen(false);
              setTableOpen(false);
              setMoreOpen(false);
              setMoreTableOpen(false);
              setHeadingOpen((v) => !v);
            }}
          >
            <span>{activeHeadingLevel ? `H${activeHeadingLevel}` : 'H'}</span>
            <ChevronDown size={11} aria-hidden="true" />
          </button>
          {headingPresence.mounted ? (
            <div
              className="nePopover neHeadingPopover"
              data-state={headingPresence.state}
              role="menu"
              aria-label="选择标题级别"
            >
              <div className="neHeadingMenu">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={activeHeadingLevel === 0}
                  className="neTableMenuBtn neHeadingItem"
                  data-active={activeHeadingLevel === 0 ? 'true' : undefined}
                  onClick={() => {
                    editor?.chain().focus().setParagraph().run();
                    setHeadingOpen(false);
                  }}
                >
                  <span className="neHeadingTag" aria-hidden="true">P</span>
                  <span className="neHeadingSample">正文</span>
                  <Check size={12} className="neMenuCheck" aria-hidden="true" />
                </button>
                {([1, 2, 3] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    role="menuitemradio"
                    aria-checked={activeHeadingLevel === level}
                    className={`neTableMenuBtn neHeadingItem is-h${level}`}
                    data-active={activeHeadingLevel === level ? 'true' : undefined}
                    onClick={() => {
                      editor?.chain().focus().toggleHeading({ level }).run();
                      setHeadingOpen(false);
                    }}
                  >
                    <span className="neHeadingTag" aria-hidden="true">{`H${level}`}</span>
                    <span className="neHeadingSample">
                      {level === 1 ? '一级标题' : level === 2 ? '二级标题' : '三级标题'}
                    </span>
                    <Check size={12} className="neMenuCheck" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <span className="neToolDivider" aria-hidden="true" />

        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('bulletList')}
          title="无序列表"
          aria-label="无序列表"
          aria-pressed={Boolean(editor?.isActive('bulletList'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('orderedList')}
          title="有序列表"
          aria-label="有序列表"
          aria-pressed={Boolean(editor?.isActive('orderedList'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('taskList')}
          title="待办清单 (Ctrl+Shift+9)"
          aria-label="待办清单"
          aria-pressed={Boolean(editor?.isActive('taskList'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleTaskList().run()}
        >
          <CheckSquare size={15} aria-hidden="true" />
        </button>

        <span className="neToolDivider" aria-hidden="true" />

        {!compactToolbar ? (
          <button
            type="button"
            className="neToolBtn"
            {...getToolProps('quote')}
            title="引用 (Ctrl+Shift+B)"
            aria-label="引用"
            aria-pressed={inBlockquote}
            disabled={disabled || !editor}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            <Quote size={15} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('code')}
          title="行内代码"
          aria-label="行内代码"
          aria-pressed={Boolean(editor?.isActive('code'))}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleCode().run()}
        >
          <Code size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('codeBlock')}
          title="代码块（多段选区自动合并）"
          aria-label="代码块"
          aria-pressed={inCodeBlock}
          disabled={disabled || !editor}
          onClick={() => editor && toggleNoteCodeBlock(editor)}
        >
          <FileCode2 size={15} aria-hidden="true" />
        </button>

        {inCodeBlock ? (
          <span className="neLangSelectWrap">
            <CustomSelect
              size="compact"
              className="neLangTrigger"
              triggerProps={getToolProps('codeLang')}
              ariaLabel="代码块语言"
              title="代码块语法高亮语言"
              value={codeLang}
              options={CODE_LANGUAGES}
              matchTriggerWidth={false}
              minMenuWidth={136}
              maxMenuWidth={196}
              disabled={disabled}
              onChange={(next) => {
                const lang = next || null;
                editor?.chain().focus().updateAttributes('codeBlock', { language: lang }).run();
              }}
            />
          </span>
        ) : null}

        <span className="neToolDivider" aria-hidden="true" />

        {/* Link Popover */}
        <div ref={linkPopoverRef} className="nePopoverWrap">
          <button
            type="button"
            className="neToolBtn"
            {...getToolProps('link')}
            title="插入/编辑链接 (Ctrl+K)"
            aria-label="插入或编辑链接"
            aria-pressed={inLink || linkOpen}
            disabled={disabled || !editor}
            onClick={() => {
              if (!editor) return;
              if (linkOpen) setLinkOpen(false);
              else openLinkEditor(editor);
            }}
          >
            <Link2 size={15} aria-hidden="true" />
          </button>
          {linkPresence.mounted ? (
            <div className="nePopover" data-state={linkPresence.state} role="dialog" aria-label="编辑链接">
              <div className="neLinkForm">
                {editor?.state.selection.empty ? (
                  <input
                    type="text"
                    placeholder="链接文字（可选）"
                    value={linkText}
                    onChange={(e) => setLinkText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        applyLink();
                      }
                    }}
                  />
                ) : null}
                <input
                  type="url"
                  autoFocus
                  placeholder="https://..."
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyLink();
                    }
                  }}
                />
                <div className="neLinkActions">
                  {inLink ? (
                    <button
                      type="button"
                      className="btn sm"
                      title="移除链接"
                      onClick={() => {
                        editor?.chain().focus().extendMarkRange('link').unsetLink().run();
                        setLinkOpen(false);
                      }}
                    >
                      <Unlink size={12} aria-hidden="true" />
                      移除
                    </button>
                  ) : null}
                  <span style={{ flex: 1 }} />
                  <button type="button" className="btn sm primary" onClick={applyLink}>
                    确定
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {!compactToolbar ? (
          <>
            {/* Table Picker / Contextual Ops */}
            <div ref={tablePopoverRef} className="nePopoverWrap">
              <button
                type="button"
                className="neToolBtn"
                {...getToolProps('table')}
                title={inTable ? '表格操作' : '插入表格'}
                aria-label={inTable ? '表格操作' : '插入表格'}
                aria-pressed={inTable || tableOpen}
                disabled={disabled || !editor}
                onClick={() => {
                  setHeadingOpen(false);
                  setLinkOpen(false);
                  setHoverCell([3, 3]);
                  setTableOpen((v) => !v);
                }}
              >
                <Table2 size={15} aria-hidden="true" />
              </button>
              {tablePresence.mounted ? (
                <div
                  className="nePopover"
                  data-state={tablePresence.state}
                  role="dialog"
                  aria-label={inTable ? '表格操作' : '选择表格尺寸'}
                >
                  {renderTablePanel(() => setTableOpen(false))}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              className="neToolBtn"
              {...getToolProps('hr')}
              title="分割线"
              aria-label="分割线"
              disabled={disabled || !editor}
              onClick={() => editor?.chain().focus().setHorizontalRule().run()}
            >
              <Minus size={15} aria-hidden="true" />
            </button>
          </>
        ) : (
          /* Narrow-pane (<=480px) Overflow Popover for Quote, Table & HR */
          <div ref={morePopoverRef} className="nePopoverWrap">
            <button
              type="button"
              className="neToolBtn"
              {...getToolProps('more')}
              title="更多格式"
              aria-label="更多格式"
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              data-active={inBlockquote || inTable || moreOpen ? 'true' : undefined}
              disabled={disabled || !editor}
              onClick={() => {
                setHeadingOpen(false);
                setLinkOpen(false);
                setMoreTableOpen(false);
                setMoreOpen((v) => !v);
              }}
            >
              <MoreHorizontal size={15} aria-hidden="true" />
            </button>
            {morePresence.mounted ? (
              <div
                className="nePopover neMorePopover"
                data-state={morePresence.state}
                role="dialog"
                aria-label={moreTableOpen ? (inTable ? '表格操作' : '选择表格尺寸') : '更多格式'}
              >
                {moreTableOpen ? (
                  <div className="neMoreSub">
                    <button
                      type="button"
                      className="neTableMenuBtn neMoreBackBtn"
                      onClick={() => setMoreTableOpen(false)}
                    >
                      <ChevronLeft size={13} aria-hidden="true" />
                      <span>{inTable ? '返回 · 表格操作' : '返回 · 插入表格'}</span>
                    </button>
                    {renderTablePanel(() => {
                      setMoreOpen(false);
                      setMoreTableOpen(false);
                    })}
                  </div>
                ) : (
                  <div className="neTableMenu">
                    <button
                      type="button"
                      className="neTableMenuBtn"
                      data-active={inBlockquote ? 'true' : undefined}
                      onClick={() => {
                        editor?.chain().focus().toggleBlockquote().run();
                        setMoreOpen(false);
                      }}
                    >
                      <Quote size={14} aria-hidden="true" />
                      <span>引用</span>
                      <Check size={12} className="neMenuCheck" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="neTableMenuBtn"
                      data-active={inTable ? 'true' : undefined}
                      onClick={() => {
                        setHoverCell([3, 3]);
                        setMoreTableOpen(true);
                      }}
                    >
                      <Table2 size={14} aria-hidden="true" />
                      <span>{inTable ? '表格操作' : '插入表格'}</span>
                      <ChevronRight size={13} className="neMoreChevron" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="neTableMenuBtn"
                      onClick={() => {
                        editor?.chain().focus().setHorizontalRule().run();
                        setMoreOpen(false);
                      }}
                    >
                      <Minus size={14} aria-hidden="true" />
                      <span>分割线</span>
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}

        <span className="neToolSpacer" />

        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('undo')}
          title="撤销 (Ctrl+Z)"
          aria-label="撤销"
          disabled={disabled || !canUndo}
          onClick={() => editor?.chain().focus().undo().run()}
        >
          <Undo2 size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="neToolBtn"
          {...getToolProps('redo')}
          title="重做 (Ctrl+Y)"
          aria-label="重做"
          disabled={disabled || !canRedo}
          onClick={() => editor?.chain().focus().redo().run()}
        >
          <Redo2 size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="neEditorScroll" onScroll={clearHoverTip}>
        <div
          className="neProse"
          data-mod-pressed={modPressed ? 'true' : undefined}
          onMouseDown={handleProseMouseDown}
          onClick={handleProseClick}
          onMouseOver={handleProseMouseOver}
          onMouseOut={handleProseMouseOut}
        >
          <EditorContent editor={editor} />
        </div>
      </div>

      {hoverTip && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="neLinkTip"
              role="tooltip"
              data-placement={hoverTip.placement}
              data-ready={modPressed ? 'true' : undefined}
              style={{ top: hoverTip.top, left: hoverTip.left, maxWidth: hoverTip.maxWidth }}
            >
              <ExternalLink size={11} className="neLinkTipIcon" aria-hidden="true" />
              <span className="neLinkTipUrl">{hoverTip.label}</span>
              <span className="neLinkTipHint">{isMac ? '⌘+点击' : 'Ctrl+点击'}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
