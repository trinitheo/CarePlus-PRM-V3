import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Edit3, FilePlus2 } from 'lucide-react';
import type { ClinicalNote, UserRecord } from '../../types';
import { dataService } from '../../services';
import { noteSummary, noteTitle } from '../../services/notes';
import { NoteEditor, type NoteEditorProps } from './NoteEditor';
import { currentSections, groupSigned, noteDate, NoteView } from './NoteView';
import { NoteComments } from './NoteComments';
import { NotesSummaryPlaceholder } from './NotesSummaryPlaceholder';
import { RoleTabs, type NoteRole } from './RoleTabs';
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
  const [tab, setTab] = useState<NoteRole>(currentUser.role === 'nurse' ? 'nurse' : 'clinician');
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    Promise.all([dataService.listSignedNotes(orgId, patientId), dataService.listMyDrafts(orgId, patientId, currentUser.uid)])
      .then(([s, d]) => { setSigned(s); setDrafts(d); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load notes.'));
  }, [orgId, patientId, currentUser.uid]);
  useEffect(() => { reload(); }, [reload]);

  const changed = () => { reload(); onChanged?.(); };
  const all = groupSigned(signed);
  const groups = all.filter((g) => g.note.authorRole === tab);
  const count = (r: NoteRole) => all.filter((g) => g.note.authorRole === r).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-sm ${tokens.text.muted}`}>A signed note never changes; its author can sign a new version. The patient sees the latest version.</p>
        <button type="button" onClick={() => setEditing({})} className={`${btn} ${tokens.primary.base}`}><FilePlus2 className="w-4 h-4" /> New note</button>
      </div>
      {error && <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p>}
      <NotesSummaryPlaceholder />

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
        <h3 className={`text-lg font-bold flex items-center gap-2 ${tokens.text.title}`}><CheckCircle2 className="w-5 h-5" /> Signed notes</h3>
        <RoleTabs value={tab} onChange={setTab} counts={{ clinician: count('clinician'), nurse: count('nurse') }} />
        {groups.length === 0 && <p className={`text-sm ${tokens.text.muted}`}>No signed {tab === 'nurse' ? 'nurse' : 'clinician'} notes yet.</p>}
        {groups.map((g) => (
          <NoteView key={g.note.id} group={g} audience="team"
            actions={g.note.authorId === currentUser.uid && (
              <button type="button" className={secondary} onClick={() => setEditing({ correcting: { id: g.note.id!, noteType: g.note.noteType, sections: currentSections(g) } })}>
                Edit (new version {g.corrections.length + 2})
              </button>
            )}>
            <NoteComments orgId={orgId} patientId={patientId} noteId={g.note.id!} currentUser={currentUser} />
          </NoteView>
        ))}
      </section>

      {editing && (
        <NoteEditor orgId={orgId} patientId={patientId} currentUser={currentUser} signed={signed} {...editing}
          onClose={() => setEditing(null)} onChanged={changed} />
      )}
    </div>
  );
};
