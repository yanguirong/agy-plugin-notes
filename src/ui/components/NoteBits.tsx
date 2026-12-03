import type { NoteRecord, TaskStatus } from '../../shared/types';
import { Check, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { bridge } from '../mcp-bridge';
import { countTodos, firstImageSrc } from './format';
import { laneLabel } from './tokens';

/** DSH folded dog-ear. The flap is the lower-left half of the clipped top-right square. */
export function PinnedCornerMark({ size, color, pinned, onToggle }: { size: number; color: string; pinned: boolean; onToggle?: () => void }) {
  const rawId = useId();
  const id = `pinGrad${rawId.replace(/:/g, '')}`;
  return (
    <button
      type="button"
      className="pinMark"
      title={pinned ? '取消置顶' : '置顶'}
      aria-label={pinned ? '取消置顶' : '置顶'}
      aria-pressed={pinned}
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <defs>
          <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#000" stopOpacity="0.22" />
            <stop offset="0.55" stopColor="#fff" stopOpacity="0.0" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.35" />
          </linearGradient>
          <filter id={`${id}s`} x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="-1" dy="1" stdDeviation="1.2" floodOpacity="0.3" />
          </filter>
        </defs>
        <g filter={`url(#${id}s)`}>
          <path d={`M0 0 L0 ${size} L${size} ${size} Z`} fill={color} />
          <path d={`M0 0 L0 ${size} L${size} ${size} Z`} fill={`url(#${id})`} />
        </g>
      </svg>
    </button>
  );
}

export function TaskBadge({ status }: { status: TaskStatus }) {
  return (
    <span className="badge" data-status={status}>
      {status === 'running' ? <span className="dot" /> : null}
      {status === 'done' ? <Check size={10} strokeWidth={3} /> : null}
      {status === 'failed' ? <X size={10} strokeWidth={3} /> : null}
      {laneLabel(status)}
    </span>
  );
}

export function TodoBadge({ text }: { text: string }) {
  const { done, total } = countTodos(text);
  if (!total) return null;
  const complete = done === total;
  return (
    <span className="badge todo" data-complete={complete} title={`待办 ${done}/${total}`}>
      {complete ? <Check size={10} strokeWidth={3} /> : null}
      {done}/{total}
    </span>
  );
}

export function NoteThumbnail({ text }: { text: string }) {
  const src = firstImageSrc(text);
  const [url, setUrl] = useState<string | null>(src?.startsWith('data:') ? src : null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!src || src.startsWith('data:')) {
      setUrl(src);
      return;
    }
    let alive = true;
    setUrl(null);
    setMissing(false);
    void bridge.getAsset(src).then((a) => {
      if (!alive) return;
      if (a) setUrl(a.dataUrl);
      else setMissing(true);
    });
    return () => {
      alive = false;
    };
  }, [src]);
  if (!src || missing) return null;
  return <div className={url ? 'thumb' : 'thumb loading'}>{url ? <img src={url} alt="" draggable={false} /> : null}</div>;
}

export function hasThumb(note: NoteRecord) {
  return Boolean(firstImageSrc(note.text));
}
