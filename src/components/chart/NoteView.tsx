import React from 'react';
import type { ClinicalNote } from '../../types';
import { ms, noteTitle, noteTypeOf, noteVersions, withCorrections } from '../../services/notes';
import { tokens } from '../../theme/tokens';

export const noteDate = (t: unknown) =>
  ms(t) ? new Date(ms(t)).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

export interface NoteGroup { note: ClinicalNote; corrections: ClinicalNote[] }

/** Signed originals, newest first, each with its later versions. */
export function groupSigned(signed: ClinicalNote[]): NoteGroup[] {
  return signed.filter((n) => !n.correctsId).sort((a, b) => ms(b.finalisedAt) - ms(a.finalisedAt))
    .map((note) => ({ note, corrections: signed.filter((c) => c.correctsId === note.id) }));
}

/** The note's text as it reads now (its latest version). */
export const currentSections = (g: NoteGroup) =>
  Object.fromEntries(withCorrections(g.note, g.corrections).filter((s) => s.text).map((s) => [s.key, s.text]));

const Sections: React.FC<{ type: ClinicalNote['noteType']; sections: Record<string, string>; changed?: Set<string> }> = ({ type, sections, changed }) => (
  <>
    {noteTypeOf(type).sections.filter((s) => sections[s.key]).map((s) => (
      <div key={s.key} className="space-y-1">
        <p className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>
          {s.label}{changed?.has(s.key) ? <span className={`ml-2 normal-case font-semibold ${tokens.text.title}`}>· changed in this version</span> : null}
        </p>
        <p className={`text-sm whitespace-pre-line ${tokens.text.body}`}>{sections[s.key]}</p>
      </div>
    ))}
  </>
);

interface Props {
  group: NoteGroup;
  /** 'patient': only the latest version, with who last edited it. 'team': numbered versions. */
  audience: 'team' | 'patient';
  isNew?: boolean;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

/** Task 19: a signed note as it reads now. */
export const NoteView: React.FC<Props> = ({ group, audience, isNew, actions, children }) => {
  const versions = noteVersions(group.note, group.corrections);
  const latest = versions[versions.length - 1];
  const nurse = group.note.authorRole === 'nurse';
  const current = currentSections(group);
  const diff = (a: ClinicalNote, b?: ClinicalNote) =>
    new Set(noteTypeOf(a.noteType).sections.map((s) => s.key).filter((k) => b && (a.sections[k] ?? '') !== (b.sections[k] ?? '')));
  return (
    <article aria-label={noteTitle(group.note)} className={`p-5 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${nurse ? tokens.roles.nurse : tokens.roles.clinician}`}>{noteTitle(group.note)}</span>
        {isNew && <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${tokens.primary.subtle}`}>New</span>}
        {audience === 'team' && versions.length > 1 && (
          <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${tokens.status.removed}`}>Version {versions.length} (current)</span>
        )}
        <span className={`text-sm ${tokens.text.body}`}>
          Signed by <span className="font-semibold">{group.note.authorName}</span>{nurse ? ' (nurse)' : ''}, {noteDate(group.note.finalisedAt)}
          {versions.length > 1 && ` · edited by ${latest.authorName}, ${noteDate(latest.finalisedAt)}`}
        </span>
      </header>

      <Sections type={group.note.noteType} sections={current} changed={audience === 'team' ? diff(latest, versions[versions.length - 2]) : undefined} />

      {audience === 'team' && versions.length > 1 && (
        <details className={`rounded-lg border ${tokens.borders.subtle}`}>
          <summary className={`min-h-[44px] px-3 flex items-center text-sm font-semibold cursor-pointer ${tokens.text.body}`}>See earlier versions ({versions.length - 1})</summary>
          <ol className="p-3 space-y-4">
            {versions.slice(0, -1).reverse().map((v) => {
              const n = versions.indexOf(v) + 1;
              return (
                <li key={v.id} className={`pl-3 border-l-2 space-y-2 ${tokens.borders.default}`}>
                  <p className={`text-xs font-semibold ${tokens.text.title}`}>Version {n} · signed by {v.authorName}, {noteDate(v.finalisedAt)}</p>
                  <Sections type={v.noteType} sections={v.sections} changed={n > 1 ? diff(v, versions[n - 2]) : undefined} />
                </li>
              );
            })}
          </ol>
        </details>
      )}
      {children}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
};
