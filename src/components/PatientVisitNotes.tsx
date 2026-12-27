import React, { useCallback, useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import type { ClinicalNote } from '../types';
import { dataService } from '../services';
import { noteTypeOf } from '../services/notes';
import { groupSigned, noteDate, NoteView } from './chart/NoteView';
import { NotesSummaryPlaceholder } from './chart/NotesSummaryPlaceholder';
import { RoleTabs, type NoteRole } from './chart/RoleTabs';
import { tokens } from '../theme/tokens';

/**
 * Task 19: the patient's signed notes at one clinic. A note (or a correction
 * to it) they have not opened shows as New until they open it.
 */
export const PatientVisitNotes: React.FC<{ orgId: string; patientId: string }> = ({ orgId, patientId }) => {
  const [signed, setSigned] = useState<ClinicalNote[]>([]);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<NoteRole>('clinician');

  const reload = useCallback(() => {
    Promise.all([dataService.listSignedNotes(orgId, patientId), dataService.listNotesSeen(orgId, patientId)])
      .then(([s, v]) => { setSigned(s); setSeen(v); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your notes.'));
  }, [orgId, patientId]);
  useEffect(() => { reload(); }, [reload]);

  const all = groupSigned(signed);
  const unseen = (g: (typeof all)[number]) => [g.note, ...g.corrections].filter((n) => !seen.has(n.id!));
  const newCount = all.filter((g) => unseen(g).length > 0).length;
  const groups = all.filter((g) => g.note.authorRole === tab);
  const count = (r: NoteRole, onlyNew = false) => all.filter((g) => g.note.authorRole === r && (!onlyNew || unseen(g).length > 0)).length;

  const open = (g: (typeof groups)[number]) => {
    const ids = unseen(g).map((n) => n.id!);
    if (ids.length === 0) return;
    Promise.all(ids.map((id) => dataService.markNoteSeen(orgId, patientId, id)))
      .then(() => setSeen(new Set([...seen, ...ids]))).catch(() => undefined);
  };

  return (
    <section aria-label="Visit notes" className="space-y-3">
      <h3 className={`text-sm font-bold flex items-center gap-2 ${tokens.text.title}`}>
        <FileText className="w-4 h-4" /> Visit notes
        {newCount > 0 && <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${tokens.primary.subtle}`}>{newCount} new</span>}
      </h3>
      <p className={`text-xs ${tokens.text.muted}`}>Notes your care team has signed. You always see the latest version.</p>
      <NotesSummaryPlaceholder />
      <RoleTabs value={tab} onChange={setTab} counts={{ clinician: count('clinician'), nurse: count('nurse') }}
        badges={{ clinician: count('clinician', true), nurse: count('nurse', true) }} />
      {error && <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p>}
      {groups.length === 0 && !error && <p className={`text-sm ${tokens.text.muted}`}>No {tab === 'nurse' ? 'nurse' : 'clinician'} notes yet.</p>}
      <ul className="space-y-2">
        {groups.map((g) => {
          const fresh = unseen(g);
          const isCorrection = fresh.length > 0 && !fresh.includes(g.note);
          return (
            <li key={g.note.id}>
              <details onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && open(g)} className={`rounded-xl border ${tokens.borders.default}`}>
                <summary className={`min-h-[44px] p-3 flex flex-wrap items-center gap-2 cursor-pointer text-sm ${tokens.text.body}`}>
                  {fresh.length > 0 && <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${tokens.primary.subtle}`}>New</span>}
                  <span className={`font-semibold ${tokens.text.title}`}>
                    {isCorrection ? `Your ${noteDate(g.note.finalisedAt).split(',')[0]} note was updated` : `${g.note.authorName} signed a ${noteTypeOf(g.note.noteType).label.toLowerCase()}${g.note.authorRole === 'nurse' ? " · Nurse's note" : ''}`}
                  </span>
                  <span className={tokens.text.muted}>{noteDate(g.note.finalisedAt)}</span>
                </summary>
                <div className="p-3 pt-0">
                  <NoteView group={g} audience="patient" />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
