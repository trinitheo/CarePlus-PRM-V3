import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { ClinicalNote, FollowUp, NoteType, UserRecord } from '../../types';
import { dataService } from '../../services';
import { MAX_SECTION, ms, NOTE_TYPES, noteTitle, noteTypeOf } from '../../services/notes';
import { followUpLabelText, followUpsToOfferOnSign } from '../../services/followups';
import { Dialog } from '../ui/Dialog';
import { tokens } from '../../theme/tokens';

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;
const field = `w-full px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;

export interface NoteEditorProps {
  orgId: string;
  patientId: string;
  currentUser: UserRecord;
  /** Continue this draft. */
  draft?: ClinicalNote;
  /** Correct this signed note; its current text starts the draft. */
  correcting?: { id: string; noteType: NoteType; sections: Record<string, string> };
  /** A visit note for this appointment (the author's own). */
  appointmentId?: string;
  /** Signed notes, to show the last one of the same type alongside. */
  signed?: ClinicalNote[];
  onClose: () => void;
  onChanged: () => void;
}

/** Task 19: write, save and sign a note. */
export const NoteEditor: React.FC<NoteEditorProps> = ({ orgId, patientId, currentUser, draft, correcting, appointmentId, signed = [], onClose, onChanged }) => {
  const start = draft?.sections ?? correcting?.sections ?? {};
  const [noteType, setNoteType] = useState<NoteType>(draft?.noteType ?? correcting?.noteType ?? 'soap');
  const [sections, setSections] = useState<Record<string, string>>(start);
  const [saved, setSaved] = useState<Record<string, string>>(draft ? start : {});
  const [noteId, setNoteId] = useState<string | null>(draft?.id ?? null);
  const [signing, setSigning] = useState<{ followUp: FollowUp; ticked: boolean }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const role = currentUser.role === 'nurse' ? 'nurse' : 'clinician';
  const typeFixed = !!draft || !!correcting;
  const def = noteTypeOf(noteType);
  const dirty = JSON.stringify(sections) !== JSON.stringify(saved);
  const written = def.sections.some((s) => sections[s.key]?.trim());

  const previous = useMemo(
    () => signed.filter((n) => n.noteType === noteType && !n.correctsId && n.id !== correcting?.id).sort((a, b) => ms(b.finalisedAt) - ms(a.finalisedAt))[0],
    [signed, noteType, correcting?.id],
  );

  useEffect(() => { setError(null); }, [noteType]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Try again.'); } finally { setBusy(false); }
  };

  const save = async (): Promise<string> => {
    if (noteId) {
      await dataService.saveNoteDraft(orgId, patientId, noteId, noteType, sections);
      setSaved(sections);
      return noteId;
    }
    const id = await dataService.createNoteDraft(orgId, patientId, { uid: currentUser.uid, displayName: currentUser.displayName, role }, {
      noteType, sections, ...(correcting ? { correctsId: correcting.id } : {}), ...(appointmentId ? { appointmentId } : {}),
    });
    setNoteId(id);
    setSaved(sections);
    onChanged();
    return id;
  };

  const askSign = () => run(async () => {
    await save();
    const fus = await dataService.listPatientFollowUps(orgId, patientId).catch(() => [] as FollowUp[]);
    setSigning(followUpsToOfferOnSign(fus));
  });

  const sign = () => run(async () => {
    const id = await save();
    await dataService.signNote(orgId, patientId, id, { uid: currentUser.uid, displayName: currentUser.displayName },
      (signing ?? []).filter((x) => x.ticked).map((x) => x.followUp.id));
    onChanged();
    onClose();
  });

  const title = correcting ? 'Edit: new version' : draft ? 'Continue draft' : appointmentId ? 'Write visit note' : 'New note';

  return (
    <Dialog title={title} onClose={onClose} dirty={dirty} wide={!!previous}>
      <div className={previous ? 'grid gap-6 lg:grid-cols-2' : ''}>
        <div className="space-y-4">
          <p className={`text-sm font-semibold ${tokens.text.title}`}>{noteTitle({ noteType, authorRole: role, correctsId: correcting?.id })}</p>
          {!typeFixed && (
            <label className={`text-sm font-medium space-y-1 block ${tokens.text.body}`}>
              <span>Type</span>
              <select className={`${field} min-h-[44px]`} value={noteType} onChange={(e) => setNoteType(e.target.value as NoteType)}>
                {NOTE_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
          )}
          {correcting && <p className={`text-xs ${tokens.text.muted}`}>Change what you need. Signing saves this as a new version; earlier versions are kept. The patient will see this version.</p>}
          {def.sections.map((s) => (
            <label key={s.key} className={`text-sm font-medium space-y-1 block ${tokens.text.body}`}>
              <span>{s.label}</span>
              <textarea className={`${field} min-h-[88px]`} maxLength={MAX_SECTION} value={sections[s.key] ?? ''}
                onChange={(e) => setSections({ ...sections, [s.key]: e.target.value })} />
            </label>
          ))}

          {error && (
            <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
            </div>
          )}

          {signing ? (
            <div className={`p-4 rounded-xl border space-y-3 ${tokens.surfaces.muted} ${tokens.borders.default}`}>
              <p className={`text-sm font-semibold ${tokens.text.title}`}>Once signed, this note can never be changed, and the patient will see it.</p>
              {appointmentId && <p className={`text-sm ${tokens.text.body}`}>Signing also completes this visit.</p>}
              {signing.length > 0 && (
                <fieldset className="space-y-1">
                  <legend className={`text-sm font-medium ${tokens.text.body}`}>Also close these booked follow-ups:</legend>
                  {signing.map((x, i) => (
                    <label key={x.followUp.id} className={`min-h-[44px] flex items-center gap-2 text-sm ${tokens.text.body}`}>
                      <input type="checkbox" checked={x.ticked} onChange={() => setSigning(signing.map((y, j) => (j === i ? { ...y, ticked: !y.ticked } : y)))} />
                      {followUpLabelText(x.followUp)} (booked {x.followUp.bookedFor})
                    </label>
                  ))}
                </fieldset>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={sign} className={`${btn} ${tokens.primary.base}`}>Sign note</button>
                <button type="button" onClick={() => setSigning(null)} className={secondary}>Back</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || !written} onClick={askSign} className={`${btn} ${tokens.primary.base}`}>Sign…</button>
              <button type="button" disabled={busy || !dirty} onClick={() => run(async () => { await save(); onChanged(); })} className={secondary}>Save draft</button>
              {noteId && (
                <button type="button" disabled={busy} className={secondary}
                  onClick={() => run(async () => { await dataService.deleteNoteDraft(orgId, patientId, noteId); onChanged(); onClose(); })}>Delete draft</button>
              )}
            </div>
          )}
          <p className={`text-xs ${tokens.text.muted}`}>Drafts are private to you until you sign.</p>
        </div>

        {previous && (
          <aside aria-label="Previous note" className={`p-4 rounded-xl border space-y-3 h-fit ${tokens.surfaces.muted} ${tokens.borders.subtle}`}>
            <p className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>Previous {def.label.toLowerCase()} · {previous.authorName}</p>
            {def.sections.filter((s) => previous.sections[s.key]).map((s) => (
              <div key={s.key}>
                <p className={`text-xs font-semibold ${tokens.text.title}`}>{s.label}</p>
                <p className={`text-sm whitespace-pre-line ${tokens.text.body}`}>{previous.sections[s.key]}</p>
              </div>
            ))}
          </aside>
        )}
      </div>
    </Dialog>
  );
};
