import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Download, Eye, ImageOff, Loader2, Maximize2, Paperclip, RotateCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../components/motion';
import { collectEditorImages, isDirectImageUrl, type LightboxSession } from './lightbox-utils';
import { NoteFile, NoteImage } from './noteRichText';

export interface MediaAssetBridge {
  getAsset(ref: string): Promise<{ dataUrl: string; mimeType: string; size: number } | null>;
  openFile(ref: string, displayName?: string): Promise<void>;
  openExternal?: (url: string) => Promise<void> | void;
  onPreviewImage?: (session: LightboxSession) => void;
}

function clampPct(value: number, min = 15, max = 100): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function parseWidthPct(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d+(?:\.\d+)?)%$/u.exec(raw.trim());
  return m ? clampPct(Number(m[1])) : null;
}

function createNoteImageNodeView(bridge: MediaAssetBridge) {
  return function NoteImageView({ node, editor, selected, updateAttributes, getPos }: NodeViewProps) {
    const src = String(node.attrs.src ?? '');
    const alt = String(node.attrs.alt ?? '');
    const title = node.attrs.title ? String(node.attrs.title) : undefined;
    const savedWidth = typeof node.attrs.width === 'string' && node.attrs.width.trim() ? node.attrs.width.trim() : null;

    const isDirect = isDirectImageUrl(src);
    const [resolvedUrl, setResolvedUrl] = useState<string | null>(isDirect ? src : null);
    const [loading, setLoading] = useState(!isDirect);
    const [missing, setMissing] = useState(false);
    const [retryTick, setRetryTick] = useState(0);

    const wrapRef = useRef<HTMLSpanElement | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const hudRef = useRef<HTMLSpanElement | null>(null);
    const rafRef = useRef<number | null>(null);
    const latestPctRef = useRef<number>(50);
    const resetAnimRef = useRef<Animation | null>(null);

    useEffect(() => {
      if (!src) {
        setResolvedUrl(null);
        setLoading(false);
        setMissing(true);
        return;
      }
      if (isDirect) {
        setResolvedUrl(src);
        setLoading(false);
        setMissing(false);
        return;
      }
      let alive = true;
      setLoading(true);
      setMissing(false);
      void bridge
        .getAsset(src)
        .then((asset) => {
          if (!alive) return;
          if (asset?.dataUrl) {
            setResolvedUrl(asset.dataUrl);
            setMissing(false);
          } else {
            setResolvedUrl(null);
            setMissing(true);
          }
        })
        .catch(() => {
          if (!alive) return;
          setResolvedUrl(null);
          setMissing(true);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
      return () => {
        alive = false;
      };
    }, [src, isDirect, retryTick]);

    useEffect(() => {
      return () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        resetAnimRef.current?.cancel();
      };
    }, []);

    const onResizeStart = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const handleEl = e.currentTarget;
        const wrapEl = wrapRef.current;
        const imgEl = imgRef.current;
        if (!wrapEl || !imgEl) return;

        resetAnimRef.current?.cancel();
        try {
          handleEl.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic events may lack pointer capture */
        }

        const proseEl = wrapEl.closest('.ProseMirror') as HTMLElement | null;
        const containerW = proseEl?.clientWidth || imgEl.parentElement?.parentElement?.clientWidth || 560;
        const currentW = imgEl.getBoundingClientRect().width ?? containerW * 0.5;
        const startPct = parseWidthPct(savedWidth) ?? clampPct((currentW / containerW) * 100);
        const startX = e.clientX;
        let latestX = startX;
        latestPctRef.current = Math.round(startPct);

        wrapEl.dataset.resizing = 'true';
        wrapEl.style.width = `${latestPctRef.current}%`;
        imgEl.style.width = '100%';
        imgEl.style.maxWidth = '100%';
        if (hudRef.current) hudRef.current.textContent = `${latestPctRef.current}%`;
        document.body.style.cursor = 'nwse-resize';

        const applyFrame = () => {
          rafRef.current = null;
          const dx = latestX - startX;
          const pct = Math.round(clampPct(startPct + (dx / Math.max(120, containerW)) * 100));
          latestPctRef.current = pct;
          wrapEl.style.width = `${pct}%`;
          imgEl.style.width = '100%';
          if (hudRef.current) hudRef.current.textContent = `${pct}%`;
        };

        const onMove = (ev: PointerEvent) => {
          latestX = ev.clientX;
          if (rafRef.current === null) {
            rafRef.current = requestAnimationFrame(applyFrame);
          }
        };

        const cleanup = () => {
          if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
          }
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          try {
            if (handleEl.hasPointerCapture(e.pointerId)) {
              handleEl.releasePointerCapture(e.pointerId);
            }
          } catch {
            /* ignore */
          }
          delete wrapEl.dataset.resizing;
          document.body.style.cursor = '';
        };

        const onUp = () => {
          cleanup();
          updateAttributes({ width: `${latestPctRef.current}%` });
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      },
      [savedWidth, updateAttributes],
    );

    const onResetWidth = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const wrapEl = wrapRef.current;
        const beforeW = wrapEl?.getBoundingClientRect().width ?? 0;
        updateAttributes({ width: null });
        if (!wrapEl || beforeW <= 0 || prefersReducedMotion() || typeof wrapEl.animate !== 'function') return;
        requestAnimationFrame(() => {
          const afterW = wrapEl.getBoundingClientRect().width;
          if (afterW <= 0 || Math.abs(afterW - beforeW) < 2) return;
          resetAnimRef.current?.cancel();
          const anim = wrapEl.animate(
            [{ width: `${beforeW}px` }, { width: `${afterW}px` }],
            { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          );
          resetAnimRef.current = anim;
          anim.onfinish = () => {
            if (resetAnimRef.current === anim) resetAnimRef.current = null;
          };
          anim.oncancel = () => {
            if (resetAnimRef.current === anim) resetAnimRef.current = null;
          };
        });
      },
      [updateAttributes],
    );

    return (
      <NodeViewWrapper
        as="span"
        ref={wrapRef}
        className="neImageWrap"
        data-note-asset={src.startsWith('notes-asset:') ? src : undefined}
        data-selected={selected ? 'true' : undefined}
        data-sized={savedWidth ? 'true' : undefined}
        style={savedWidth ? { width: savedWidth } : undefined}
      >
        {loading ? (
          <span className="neImageLoading" aria-label="图片加载中" />
        ) : missing || !resolvedUrl ? (
          <span className="neImageMissing" contentEditable={false}>
            <ImageOff size={14} />
            <span>图片已丢失</span>
            <button
              type="button"
              className="neImageRetry"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setRetryTick((n) => n + 1);
              }}
            >
              <RotateCw size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
              重试
            </button>
          </span>
        ) : (
          <>
            <img
              ref={imgRef}
              src={resolvedUrl}
              alt={alt}
              title={title}
              draggable={false}
              style={savedWidth ? { width: '100%', maxWidth: '100%' } : undefined}
              onDoubleClick={(e) => {
                if (!resolvedUrl || !bridge.onPreviewImage) return;
                e.preventDefault();
                e.stopPropagation();
                const pos = typeof getPos === 'function' ? getPos() : undefined;
                const session = collectEditorImages(editor.state.doc, {
                  pos,
                  rawSrc: src,
                  resolvedUrl,
                  alt,
                  title,
                });
                if (session.images.length > 0) {
                  bridge.onPreviewImage(session);
                }
              }}
              onError={() => setMissing(true)}
            />
            <span ref={hudRef} className="neImageHud" contentEditable={false} aria-hidden="true" />
            {editor.isEditable ? (
              <button
                type="button"
                className="neImageHandle"
                data-visible={selected ? 'true' : 'false'}
                tabIndex={selected ? 0 : -1}
                contentEditable={false}
                title="拖动缩放（15%–100%），双击恢复默认宽度"
                aria-label="调整图片宽度"
                onPointerDown={onResizeStart}
                onDoubleClick={onResetWidth}
              >
                <Maximize2 size={11} />
              </button>
            ) : null}
          </>
        )}
      </NodeViewWrapper>
    );
  };
}

function createNoteFileNodeView(bridge: MediaAssetBridge) {
  return function NoteFileView({ node, selected }: NodeViewProps) {
    const src = String(node.attrs.src ?? '');
    const name = String(node.attrs.name ?? '') || src.replace(/^notes-file:/u, '') || '附件';
    const [busyAction, setBusyAction] = useState<'open' | 'download' | null>(null);
    const busy = busyAction !== null;

    const handleOpen = async (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!src || busy) return;
      setBusyAction('open');
      try {
        await bridge.openFile(src, name);
      } finally {
        setBusyAction(null);
      }
    };

    const handleDownload = async (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!src || busy) return;
      setBusyAction('download');
      try {
        const asset = await bridge.getAsset(src);
        if (!asset?.dataUrl) return;
        const a = document.createElement('a');
        a.href = asset.dataUrl;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        setBusyAction(null);
      }
    };

    return (
      <NodeViewWrapper
        as="span"
        className="neFileChip"
        data-selected={selected ? 'true' : undefined}
        contentEditable={false}
      >
        <button type="button" className="neFileChipLabel" title={name} disabled={busy} onClick={handleOpen}>
          <Paperclip size={12} style={{ color: 'var(--label-3)', flex: 'none' }} />
          <span className="neFileChipName">{name}</span>
        </button>
        <span className="neFileChipActions">
          <button
            type="button"
            className="neFileChipBtn"
            title="查看"
            aria-label="查看附件"
            disabled={busy}
            onClick={handleOpen}
          >
            {busyAction === 'open' ? <Loader2 size={12} className="spin" /> : <Eye size={12} />}
          </button>
          <button
            type="button"
            className="neFileChipBtn"
            title="下载"
            aria-label="下载附件"
            disabled={busy}
            onClick={handleDownload}
          >
            {busyAction === 'download' ? <Loader2 size={12} className="spin" /> : <Download size={12} />}
          </button>
        </span>
      </NodeViewWrapper>
    );
  };
}

export function buildMediaExtensions(bridge: MediaAssetBridge) {
  const ImageExt = NoteImage.extend({
    addNodeView() {
      return ReactNodeViewRenderer(createNoteImageNodeView(bridge));
    },
  });
  const FileExt = NoteFile.extend({
    addNodeView() {
      return ReactNodeViewRenderer(createNoteFileNodeView(bridge));
    },
  });
  return { ImageExt, FileExt };
}
