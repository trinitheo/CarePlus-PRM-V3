import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { tokens } from '../../theme/tokens';

interface DialogProps {
  title: string;
  onClose: () => void;
  /** Unsaved changes: closing asks "Discard changes?" first. */
  dirty?: boolean;
  children: React.ReactNode;
  /** Wider for side-by-side content. */
  wide?: boolean;
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer`;

/**
 * Task 19: the shared dialog. Escape and the backdrop close it (asking first
 * when there are unsaved changes); focus moves in, stays in, and returns to
 * whatever opened it.
 */
export const Dialog: React.FC<DialogProps> = ({ title, onClose, dirty = false, children, wide = false }) => {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);

  const requestClose = () => (dirty ? setConfirming(true) : onClose());

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel.current)?.focus();
    return () => opener?.focus?.();
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (confirming) setConfirming(false);
      else requestClose();
      return;
    }
    if (e.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const [firstEl, lastEl] = [items[0], items[items.length - 1]];
    if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
  };

  return (
    <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${tokens.surfaces.overlay}`} onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}
        className={`w-full ${wide ? 'max-w-5xl' : 'max-w-2xl'} max-h-[90vh] flex flex-col rounded-2xl border shadow-xl ${tokens.surfaces.card} ${tokens.borders.default}`}>
        <div className={`flex items-center justify-between gap-3 p-5 border-b ${tokens.borders.subtle}`}>
          <h2 id={titleId} className={`text-lg font-bold ${tokens.text.title}`}>{title}</h2>
          <button type="button" onClick={requestClose} aria-label="Close" className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl cursor-pointer ${tokens.surfaces.hover} ${tokens.text.muted}`}>
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        {confirming && (
          <div role="alertdialog" aria-label="Discard changes?" className={`p-5 border-t flex flex-wrap items-center justify-between gap-3 ${tokens.borders.subtle} ${tokens.surfaces.muted}`}>
            <p className={`text-sm font-semibold ${tokens.text.title}`}>Discard changes? What you've written since your last save will be lost.</p>
            <div className="flex gap-2">
              <button type="button" autoFocus onClick={() => setConfirming(false)} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>Keep editing</button>
              <button type="button" onClick={onClose} className={`${btn} ${tokens.primary.base}`}>Discard</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
