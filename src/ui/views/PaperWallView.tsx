import type { NoteRecord } from '../../shared/types';
import { Archive, ArchiveRestore, ChevronRight, Download, Folder, Pencil, Plus, Trash2 } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { NoteThumbnail, PinnedCornerMark, TaskBadge, TodoBadge, hasThumb } from '../components/NoteBits';
import { dueTone, fmtDueChip, fmtFull, fmtRelative, folderNameOf, mdSnippet } from '../components/format';
import { prefersReducedMotion, useFlipBoard, usePresence } from '../components/motion';
import { colorMeta } from '../components/tokens';
import type { DshStatus } from '../components/useBoard';

export interface CardHandlers {
  open(note: NoteRecord): void;
  togglePin(note: NoteRecord): void;
  toggleArchive(note: NoteRecord): void;
  remove(note: NoteRecord): void;
}

const INITIAL_WINDOW = 16;
const WINDOW_STEP = 20;

const NoteCard = memo(function NoteCard({
  note,
  index,
  enter,
  now,
  h,
}: {
  note: NoteRecord;
  index: number;
  enter: boolean;
  now: number;
  h: CardHandlers;
}) {
  const meta = colorMeta(note.color);
  const pinned = note.pinned && !note.archived;
  const snippet = useMemo(() => mdSnippet(note.text, 140), [note.text]);
  const thumb = hasThumb(note);
  return (
    <div
      className="cardWrap"
      data-note-id={note.id}
      data-enter={enter ? 'true' : undefined}
      data-pinned={pinned}
      data-archived={note.archived}
      style={{ ['--ring' as string]: meta.ring, ['--fold' as string]: '22px', ['--i' as string]: index }}
    >
      <article
        className={`card wallCard${thumb ? '' : ' noThumb'}`}
        tabIndex={0}
        aria-label={note.title || '无标题'}
        onClick={() => h.open(note)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            if (e.key === ' ') e.preventDefault();
            h.open(note);
          }
        }}
      >
        <div className="cardHead">
          <h3 className="cardTitle" title={note.title}>
            {note.title || '无标题'}
          </h3>
          {note.lane ? <TaskBadge status={note.lane.status} /> : null}
          <TodoBadge text={note.text} />
        </div>
        <NoteThumbnail text={note.text} />
        {snippet ? <p className="snippet">{snippet}</p> : <p className="snippet empty">（无正文）</p>}
        <footer className="cardFoot">
          {note.workspace ? (
            <span className="wallProject" title={note.workspace}>
              <Folder size={11} aria-hidden="true" />
              <span>{folderNameOf(note.workspace)}</span>
            </span>
          ) : null}
          {note.dueAt ? (
            <span className="due" data-tone={dueTone(note.dueAt, now)}>
              {fmtDueChip(note.dueAt, now)}
            </span>
          ) : null}
          <time title={fmtFull(note.updatedAt)}>{fmtRelative(note.updatedAt, now)}</time>
          <div className="actions" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="iconBtn" title="编辑" aria-label="编辑" onClick={() => h.open(note)}>
              <Pencil size={13} />
            </button>
            <button
              type="button"
              className="iconBtn"
              title={note.archived ? '恢复' : '归档'}
              aria-label={note.archived ? '恢复' : '归档'}
              onClick={() => h.toggleArchive(note)}
            >
              {note.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
            </button>
            <button type="button" className="iconBtn danger" title="删除" aria-label="删除" onClick={() => h.remove(note)}>
              <Trash2 size={13} />
            </button>
          </div>
        </footer>
      </article>
      {!note.archived ? <PinnedCornerMark size={22} color={meta.ring} pinned={pinned} onToggle={() => h.togglePin(note)} /> : null}
    </div>
  );
});

export interface PaperWallProps {
  notes: NoteRecord[];
  archived: NoteRecord[];
  totalCount: number;
  filtered: boolean;
  now: number;
  active?: boolean;
  handlers: CardHandlers;
  dsh: DshStatus | null;
  importing: boolean;
  onCreate(): void;
  onImport(): void;
  onClearFilter(): void;
}

export function PaperWallView(p: PaperWallProps) {
  const [windowSize, setWindowSize] = useState(INITIAL_WINDOW);
  const [archOpen, setArchOpen] = useState(false);
  const archPresence = usePresence(archOpen, 280);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const drawer = useRef<HTMLDivElement | null>(null);
  const wallGridRef = useRef<HTMLDivElement | null>(null);
  const initialMountRef = useRef(true);
  const prevWindowRef = useRef(0);

  const visible = useMemo(() => p.notes.slice(0, windowSize), [p.notes, windowSize]);
  const hidden = p.notes.length - visible.length;

  useFlipBoard(wallGridRef, [visible], { active: p.active ?? true });

  useEffect(() => {
    initialMountRef.current = false;
    prevWindowRef.current = windowSize;
  });

  useEffect(() => {
    const el = sentinel.current;
    if (!el || hidden <= 0) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setWindowSize((w) => w + WINDOW_STEP);
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hidden]);

  useEffect(() => {
    if (!archOpen) return;
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    const t = window.setTimeout(() => drawer.current?.scrollIntoView({ behavior, block: 'nearest' }), 60);
    return () => window.clearTimeout(t);
  }, [archOpen]);

  if (p.totalCount === 0) {
    const canImport = Boolean(p.dsh?.available && p.dsh.noteCount > 0);
    return (
      <div className="empty">
        <div className="emptyArt" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <h2>还没有便签</h2>
        <div className="emptyActions">
          <button type="button" className="btn primary" onClick={p.onCreate}>
            <Plus size={14} strokeWidth={2.4} />
            新建便签
          </button>
          {canImport ? (
            <button
              type="button"
              className="btn importCta"
              title="从 DeepSeek Harness (~/.dsh) 导入历史便签"
              disabled={p.importing}
              onClick={p.onImport}
            >
              <Download size={14} className={p.importing ? 'spin' : undefined} />
              {p.importing ? '正在导入…' : `检测到 DSH 便签（${p.dsh!.noteCount} 条）· 一键导入`}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const isFirst = initialMountRef.current;
  const prevWin = prevWindowRef.current;

  return (
    <div className="scrollArea">
      {p.notes.length === 0 ? (
        <div className="empty" style={{ minHeight: 240 }}>
          <h2>{p.filtered ? '没有匹配的便签' : '便签都已归档'}</h2>
          {p.filtered ? (
            <button type="button" className="btn" onClick={p.onClearFilter}>
              清除筛选
            </button>
          ) : null}
        </div>
      ) : (
        <div className="wallGrid" ref={wallGridRef}>
          {visible.map((n, i) => {
            const enter = isFirst || i >= prevWin;
            const staggerIndex = isFirst ? i : Math.max(0, i - prevWin);
            return <NoteCard key={n.id} note={n} index={staggerIndex} enter={enter} now={p.now} h={p.handlers} />;
          })}
        </div>
      )}
      {hidden > 0 ? (
        <div className="moreRow" ref={sentinel}>
          还有 {hidden} 条未显示
          <button type="button" className="btn sm" onClick={() => setWindowSize((w) => w + WINDOW_STEP)}>
            加载更多
          </button>
        </div>
      ) : null}
      {p.archived.length > 0 ? (
        <section className="archiveDrawer" ref={drawer}>
          <button type="button" className="archiveToggle" aria-expanded={archOpen} onClick={() => setArchOpen((o) => !o)}>
            <ChevronRight size={15} />
            已归档（{p.archived.length}）
          </button>
          <div className="archiveBody" data-open={archPresence.state === 'open'}>
            <div>
              {archPresence.mounted ? (
                <div className="wallGrid">
                  {p.archived.map((n, i) => (
                    <NoteCard key={n.id} note={n} index={i} enter={false} now={p.now} h={p.handlers} />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
