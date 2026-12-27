import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Edit3, FilePlus2 } from 'lucide-react';
import type { ClinicalNote, UserRecord } from '../../types';
import { dataService } from '../../services';
import { noteSummary, noteTitle, withCorrections } from '../../services/notes';
import { NoteEditor, type NoteEditorProps } from './NoteEditor';
import { groupSigned, noteDate, NoteView } from './NoteView';
import { tokens } from '../../theme/tokens';

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer flex items-center gap-2`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;

interface Props {
  orgId: string;
  patientId: string;
  currentUser: UserRecord;
  /** Called after any change, so the chart's counts can refresh. */
  onChanged?: () => void;
}

type Editing = Pick<NoteEditorProps, 'draft' | 'correcting' | 'appointmentId'> | null;

/** Task 19: the chart's notes: my drafts, then signed notes with their corrections. */
export const ChartNotesTab: React.FC<Props> = ({ orgId, patientId, currentUser, onChanged }) => {
  const [signed, setSigned] = useState<ClinicalNote[]>([]);
  const [drafts, setDrafts] = useState<ClinicalNote[]>([]);
  const [editing, setEditing] = useState<Editing>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    Promise.all([dataService.listSignedNotes(orgId, patientId), dataService.listMyDrafts(orgId, patientId, currentUser.uid)])
      .then(([s, d]) => { setSigned(s); setDrafts(d); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load notes.'));
  }, [orgId, patientId, currentUser.uid]);
  useEffect(() => { reload(); }, [reload]);

  const changed = () => { reload(); onChanged?.(); };
  const groups = groupSigned(signed);
  const corrected = (g: (typeof groups)[number]) =>
    Object.fromEntries(withCorrections(g.note, g.corrections).filter((s) => s.text).map((s) => [s.key, s.text]));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-sm ${tokens.text.muted}`}>Signed notes never change. The patient sees every signed note.</p>
        <button type="button" onClick={() => setEditing({})} className={`${btn} ${tokens.primary.base}`}><FilePlus2 className="w-4 h-4" /> New note</button>
      </div>
      {error && <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p>}

      <section aria-label="My drafts" className="space-y-3">
        <h3 className={`text-lg font-bold flex items-center gap-2 ${tokens.text.title}`}><Edit3 className="w-5 h-5" /> My drafts ({drafts.length})</h3>
        {drafts.length === 0 ? (
          <p className={`text-sm ${tokens.text.muted}`}>No drafts. Only you can see your drafts.</p>
        ) : (
          <ul className="space-y-2">
            {drafts.map((d) => (
              <li key={d.id} className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${tokens.surfaces.card} ${tokens.borders.default}`}>
                <span className={`text-sm ${tokens.text.body}`}>
                  <span className={`font-semibold ${tokens.text.title}`}>{noteTitle(d)}</span> · saved {noteDate(d.updatedAt ?? d.createdAt)}
                  <span className={`block text-xs truncate max-w-xl ${tokens.text.muted}`}>{noteSummary(d) || 'Nothing written yet'}</span>
                </span>
                <button type="button" onClick={() => setEditing({ draft: d })} className={secondary}>Continue</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Signed notes" className="space-y-3">
        <h3 className={`text-lg font-bold flex items-center gap-2 ${tokens.text.title}`}><CheckCircle2 className="w-5 h-5" /> Signed notes ({groups.length})</h3>
        {groups.length === 0 && <p className={`text-sm ${tokens.text.muted}`}>No signed notes yet.</p>}
        {groups.map((g) => (
          <NoteView key={g.note.id} note={g.note} corrections={g.corrections}
            actions={<button type="button" className={secondary} onClick={() => setEditing({ correcting: { id: g.note.id!, noteType: g.note.noteType, sections: corrected(g) } })}>Add a correction</button>} />
        ))}
      </section>

      {editing && (
        <NoteEditor orgId={orgId} patientId={patientId} currentUser={currentUser} signed={signed} {...editing}
          onClose={() => setEditing(null)} onChanged={changed} />
      )}
    </div>
  );
};
