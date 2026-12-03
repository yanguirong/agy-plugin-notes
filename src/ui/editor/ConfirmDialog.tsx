import { useEffect, useId, useRef } from 'react';
import { useDialogFocus, usePresence } from '../components/motion';
import './editor.css';

export interface ConfirmDialogProps {
  /** Whether the dialog is open (defaults to true when conditionally rendered). */
  open?: boolean;
  title: string;
  description: string;
  bullets?: readonly string[];
  confirmLabel: string;
  cancelLabel?: string;
  /** Optional middle action (e.g. "放弃改动" in 3-choice dirty close). */
  extraLabel?: string;
  onExtra?: () => void;
  /** Accent color matching the parent note card ring. */
  accent?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Reusable confirmation modal with presence exit animation, backdrop guard, and capture-phase Escape handling.
 */
export function ConfirmDialog({
  open = true,
  title,
  description,
  bullets,
  confirmLabel,
  cancelLabel = '取消',
  extraLabel,
  onExtra,
  accent,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const { mounted, state } = usePresence(open, 180);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const pointerDownOnBackdrop = useRef(false);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useDialogFocus(boxRef, open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  if (!mounted) return null;

  return (
    <div
      ref={overlayRef}
      className="neConfirmOverlay"
      data-state={state}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onPointerDown={(e) => {
        pointerDownOnBackdrop.current = e.target === overlayRef.current;
      }}
      onClick={(e) => {
        if (pointerDownOnBackdrop.current && e.target === overlayRef.current) {
          onCancel();
        }
        pointerDownOnBackdrop.current = false;
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        className="neConfirmBox"
        style={accent ? { borderTop: `2px solid ${accent}` } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id={titleId} className="neConfirmTitle">
          {title}
        </h3>
        <p className="neConfirmDesc">{description}</p>
        {bullets && bullets.length > 0 ? (
          <ul className="neConfirmBullets">
            {bullets.map((item, idx) => (
              <li key={idx} className="neConfirmBullet">
                <span
                  className="neConfirmDot"
                  style={{ background: accent ?? 'var(--accent)' }}
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="neConfirmActions">
          <button type="button" className="btn sm" autoFocus={danger} onClick={onCancel}>
            {cancelLabel}
          </button>
          {extraLabel && onExtra ? (
            <button type="button" className="btn sm" onClick={onExtra}>
              {extraLabel}
            </button>
          ) : null}
          <button
            type="button"
            className={`btn sm ${danger ? 'dangerSolid' : 'primary'}`}
            autoFocus={!danger}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
