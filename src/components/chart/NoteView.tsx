import React from 'react';
import type { ClinicalNote } from '../../types';
import { ms, noteTitle, withCorrections } from '../../services/notes';
import { tokens } from '../../theme/tokens';

export const noteDate = (t: unknown) =>
  ms(t) ? new Date(ms(t)).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

/** Signed originals, newest first, each with its corrections. */
export function groupSigned(signed: ClinicalNote[]): { note: ClinicalNote; corrections: ClinicalNote[] }[] {
  return signed.filter((n) => !n.correctsId).sort((a, b) => ms(b.finalisedAt) - ms(a.finalisedAt))
    .map((note) => ({ note, corrections: signed.filter((c) => c.correctsId === note.id) }));
}

interface Props {
  note: ClinicalNote;
  corrections: ClinicalNote[];
  isNew?: boolean;
  actions?: React.ReactNode;
}

/**
 * Task 19: a signed note as it reads now. A corrected section shows the new
 * text with the earlier text struck through and who changed it, when.
 */
export const NoteView: React.FC<Props> = ({ note, corrections, isNew, actions }) => {
  const sections = withCorrections(note, corrections);
  const nurse = note.authorRole === 'nurse';
  return (
    <article aria-label={noteTitle(note)} className={`p-5 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${nurse ? tokens.roles.nurse : tokens.roles.clinician}`}>{noteTitle(note)}</span>
        {isNew && <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${tokens.primary.subtle}`}>New</span>}
        {corrections.length > 0 && <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${tokens.status.removed}`}>Corrected</span>}
        <span className={`text-sm ${tokens.text.body}`}>Signed by <span className="font-semibold">{note.authorName}</span>{nurse ? ' (nurse)' : ''}, {noteDate(note.finalisedAt)}</span>
      </header>
      {sections.map((s) => (
        <div key={s.key} className="space-y-1">
          <p className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>{s.label}</p>
          {s.text ? <p className={`text-sm whitespace-pre-line ${tokens.text.body}`}>{s.text}</p> : <p className={`text-sm italic ${tokens.text.muted}`}>Removed by correction</p>}
          {[...s.was].reverse().map((w, i) => (
            <div key={i} className={`pl-3 border-l-2 text-sm ${tokens.borders.default}`}>
              {w.text && <p className={`line-through whitespace-pre-line ${tokens.text.muted}`}>{w.text}</p>}
              <p className={`text-xs ${tokens.text.muted}`}>Corrected by {w.by}{w.role === 'nurse' ? ' (nurse)' : ''}, {noteDate(w.at)}</p>
            </div>
          ))}
        </div>
      ))}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
};
