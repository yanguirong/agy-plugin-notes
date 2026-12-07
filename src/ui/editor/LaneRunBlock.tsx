import type { NoteRun } from '../../shared/types';
import { EditorContent, useEditor } from '@tiptap/react';
import { CheckCircle2, ChevronRight, XCircle } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { fmtElapsed, fmtFull } from '../components/format';
import { usePresence } from '../components/motion';
import { buildMediaExtensions, type MediaAssetBridge } from './NoteMediaViews';
import { buildNoteRichTextExtensions, resolveEditorLinkTarget } from './noteRichText';

export interface LaneRunBlockProps {
  run: NoteRun;
  expanded: boolean;
  onToggle: () => void;
  bridge?: MediaAssetBridge;
}

/**
 * Execution record summary row + collapsible read-only Markdown viewer for `lane.run.summary`.
 */
export function LaneRunBlock({ run, expanded, onToggle, bridge }: LaneRunBlockProps) {
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;

  const extensions = useMemo(() => {
    const { ImageExt, FileExt } = buildMediaExtensions({
      getAsset: (ref) => bridgeRef.current?.getAsset(ref) ?? Promise.resolve(null),
      openFile: (ref, displayName) => bridgeRef.current?.openFile(ref, displayName) ?? Promise.resolve(),
      onPreviewImage: (session) => bridgeRef.current?.onPreviewImage?.(session),
    });
    return buildNoteRichTextExtensions({ readonly: true, imageNode: ImageExt, fileNode: FileExt });
  }, []);

  const summary = run.summary?.trim() ?? '';
  const summaryPresence = usePresence(expanded && Boolean(summary), 240);

  const editor = useEditor({
    extensions,
    content: summary,
    editable: false,
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.commands.setContent(summary);
  }, [editor, summary]);

  const finishedAt = run.finishedAt;
  const elapsed = finishedAt ? fmtElapsed(finishedAt - run.startedAt) : '进行中';
  const isOk = run.ok !== false;

  return (
    <div className="neRunCard">
      <div className="neRunLine">
        {finishedAt !== undefined ? (
          isOk ? (
            <CheckCircle2 size={13} style={{ color: 'var(--success)', flex: 'none' }} />
          ) : (
            <XCircle size={13} style={{ color: 'var(--danger)', flex: 'none' }} />
          )
        ) : null}
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {fmtFull(run.startedAt)}
          {finishedAt ? ` → ${fmtFull(finishedAt).slice(11)}` : ''} · {elapsed}
        </span>
      </div>
      {summary ? (
        <>
          <button
            type="button"
            className="neRunToggle"
            aria-expanded={expanded}
            onClick={onToggle}
          >
            <ChevronRight size={13} />
            <span>{expanded ? '收起执行结果' : '查看执行结果'}</span>
          </button>
          {summaryPresence.mounted ? (
            <div className="neCollapse" data-open={summaryPresence.state === 'open' ? 'true' : 'false'}>
              <div>
                <div
                  className="neRunSummary neProse readonly"
                  onClick={(e) => {
                    const anchor = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
                    if (!anchor) return;
                    e.preventDefault();
                    if (e.button !== 0) return;
                    const target = resolveEditorLinkTarget(anchor.getAttribute('href'));
                    if (!target) return;
                    if (target.kind === 'file') {
                      void bridgeRef.current?.openFile(target.ref, (anchor.textContent ?? '').trim() || undefined);
                    } else {
                      void bridgeRef.current?.openExternal?.(target.url);
                    }
                  }}
                >
                  <EditorContent editor={editor} />
                </div>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
