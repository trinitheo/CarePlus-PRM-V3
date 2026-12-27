/**
 * Task 19: clinical notes (Firestore).
 *
 * organizations/{orgId}/patients/{patientId}/notes/{id}
 *   A typed note with labelled sections. A private draft until its author
 *   signs it; then it never changes and the patient can read it. The author's
 *   name and role are taken from their account (the rules check them).
 *   A correction is a new version: a new note linked to the original
 *   (correctsId), by the original's author only.
 * .../notes/{id}/comments/{id}: the care team's comments (not the patient's).
 * organizations/{orgId}/patients/{patientId}/note_seen/{noteId}
 *   The patient has opened a signed note (clears "New").
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { ClinicalNote, NoteComment, NoteType } from '../types';

export class NoteError extends Error {}

export const MAX_SECTION = 5000;

export interface NoteSectionDef { key: string; label: string }
export const NOTE_TYPES: { id: NoteType; label: string; sections: NoteSectionDef[] }[] = [
  { id: 'soap', label: 'SOAP note', sections: [
    { key: 'subjective', label: 'Subjective' }, { key: 'objective', label: 'Objective' },
    { key: 'assessment', label: 'Assessment' }, { key: 'plan', label: 'Plan' }] },
  { id: 'progress', label: 'Progress note', sections: [{ key: 'note', label: 'Note' }] },
  { id: 'referral', label: 'Referral', sections: [
    { key: 'referredTo', label: 'Referred to' }, { key: 'reason', label: 'Reason' }, { key: 'details', label: 'Details' }] },
  { id: 'procedure', label: 'Procedure note', sections: [
    { key: 'procedure', label: 'Procedure' }, { key: 'details', label: 'Details' }, { key: 'aftercare', label: 'Outcome / aftercare' }] },
  { id: 'intake', label: 'Initial intake', sections: [
    { key: 'concern', label: 'Presenting concern' }, { key: 'history', label: 'Medical history' },
    { key: 'medications', label: 'Current medications' }, { key: 'allergies', label: 'Allergies' },
    { key: 'family', label: 'Family history' }, { key: 'social', label: 'Social history' }, { key: 'other', label: 'Other' }] },
];

export const noteTypeOf = (t: NoteType) => NOTE_TYPES.find((n) => n.id === t) ?? NOTE_TYPES[1];

/** "SOAP note", or "Nurse's note · SOAP note" for a nurse author. */
export function noteTitle(n: Pick<ClinicalNote, 'noteType' | 'authorRole' | 'correctsId'>): string {
  const kind = n.correctsId ? `${noteTypeOf(n.noteType).label} (new version)` : noteTypeOf(n.noteType).label;
  return n.authorRole === 'nurse' ? `Nurse's note · ${kind}` : kind;
}

/** Keep only written sections of this type, trimmed; refuse long ones. */
export function cleanSections(type: NoteType, sections: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key, label } of noteTypeOf(type).sections) {
    const v = sections[key]?.trim();
    if (!v) continue;
    if (v.length > MAX_SECTION) throw new NoteError(`${label} is too long (${MAX_SECTION} characters at most).`);
    out[key] = v;
  }
  return out;
}

/** One line of text, for summaries. */
export const noteSummary = (n: Pick<ClinicalNote, 'sections' | 'noteType'>) =>
  noteTypeOf(n.noteType).sections.map((s) => n.sections[s.key]).filter(Boolean).join(' · ');

export interface NoteAuthor { uid: string; displayName: string; role: 'clinician' | 'nurse' }
export interface NewNoteInput {
  noteType: NoteType;
  sections: Record<string, string>;
  correctsId?: string;
  appointmentId?: string;
}

const notesOf = (db: Firestore, orgId: string, patientId: string) => collection(db, 'organizations', orgId, 'patients', patientId, 'notes');
const noteRef = (db: Firestore, orgId: string, patientId: string, id: string) => doc(db, 'organizations', orgId, 'patients', patientId, 'notes', id);

export function toNote(id: string, patientId: string, d: any): ClinicalNote {
  const opt = Object.fromEntries(['updatedAt', 'finalisedAt', 'correctsId', 'appointmentId'].filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
  return {
    id, patientId, authorId: d.authorId, authorName: d.authorName ?? '', authorRole: d.authorRole ?? 'clinician',
    noteType: d.noteType ?? 'progress', sections: d.sections ?? {}, status: d.status, createdAt: d.createdAt, ...opt,
  } as ClinicalNote;
}

/** Signed notes, for the care team or the patient. */
export async function listSignedNotes(db: Firestore, orgId: string, patientId: string): Promise<ClinicalNote[]> {
  const snap = await getDocs(query(notesOf(db, orgId, patientId), where('status', '==', 'final')));
  return snap.docs.map((d) => toNote(d.id, patientId, d.data()));
}

/** The signed-in author's own drafts. */
export async function listMyDrafts(db: Firestore, orgId: string, patientId: string, uid: string): Promise<ClinicalNote[]> {
  const snap = await getDocs(query(notesOf(db, orgId, patientId), where('authorId', '==', uid), where('status', '==', 'draft')));
  return snap.docs.map((d) => toNote(d.id, patientId, d.data()));
}

/** Start a draft. A correction starts from the original's sections. */
export async function createNoteDraft(db: Firestore, orgId: string, patientId: string, author: NoteAuthor, input: NewNoteInput): Promise<string> {
  const ref = doc(notesOf(db, orgId, patientId));
  await setDoc(ref, {
    authorId: author.uid, authorName: author.displayName, authorRole: author.role,
    noteType: input.noteType, sections: cleanSections(input.noteType, input.sections), status: 'draft',
    ...(input.correctsId ? { correctsId: input.correctsId } : {}),
    ...(input.appointmentId ? { appointmentId: input.appointmentId } : {}),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function saveNoteDraft(db: Firestore, orgId: string, patientId: string, noteId: string, type: NoteType, sections: Record<string, string>): Promise<void> {
  await updateDoc(noteRef(db, orgId, patientId, noteId), { sections: cleanSections(type, sections), updatedAt: serverTimestamp() });
}

export async function deleteNoteDraft(db: Firestore, orgId: string, patientId: string, noteId: string): Promise<void> {
  await deleteDoc(noteRef(db, orgId, patientId, noteId));
}

export interface SignResult { visitCompleted: boolean; followUpsClosed: number }

/**
 * Sign a draft. In the same save: a visit note completes the author's own
 * checked-in or started appointment and marks its follow-up done; any other
 * booked follow-ups the author ticked are closed too.
 */
export async function signNote(
  db: Firestore, orgId: string, patientId: string, noteId: string, signer: { uid: string; displayName: string }, closeFollowUpIds: string[] = [],
): Promise<SignResult> {
  const n = await getDoc(noteRef(db, orgId, patientId, noteId));
  if (!n.exists() || n.data().status !== 'draft') throw new NoteError('This note has already been signed.');
  if (Object.keys(n.data().sections ?? {}).length === 0) throw new NoteError('Write at least one section before signing.');
  const batch = writeBatch(db);
  batch.update(n.ref, { status: 'final', finalisedAt: serverTimestamp(), updatedAt: serverTimestamp() });
  let visitCompleted = false;
  const close = new Set(closeFollowUpIds);
  const apptId = n.data().appointmentId as string | undefined;
  if (apptId) {
    const a = await getDoc(doc(db, 'organizations', orgId, 'appointments', apptId));
    if (a.exists() && a.data().providerId === signer.uid && ['checked_in', 'in_progress'].includes(a.data().status)) {
      batch.update(a.ref, { status: 'completed', completedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      visitCompleted = true;
      if (a.data().followUpId) close.add(a.data().followUpId);
    }
  }
  let followUpsClosed = 0;
  for (const id of close) {
    const f = await getDoc(doc(db, 'organizations', orgId, 'followups', id));
    if (!f.exists() || f.data().patientId !== patientId || f.data().status !== 'booked') continue;
    batch.update(f.ref, {
      status: 'done', closedAt: serverTimestamp(), closedBy: signer.uid, closedByName: signer.displayName, closedByNoteId: noteId, updatedAt: serverTimestamp(),
    });
    followUpsClosed++;
  }
  await batch.commit();
  return { visitCompleted, followUpsClosed };
}

/** Patient: the signed notes they have opened. */
export async function listNotesSeen(db: Firestore, orgId: string, patientId: string): Promise<Set<string>> {
  const snap = await getDocs(collection(db, 'organizations', orgId, 'patients', patientId, 'note_seen'));
  return new Set(snap.docs.map((d) => d.id));
}

/** Patient: mark a signed note as opened. */
export async function markNoteSeen(db: Firestore, orgId: string, patientId: string, noteId: string): Promise<void> {
  await setDoc(doc(db, 'organizations', orgId, 'patients', patientId, 'note_seen', noteId), { seenAt: serverTimestamp() });
}

/**
 * The note as it reads now, with its corrections applied in order, and for
 * each corrected section the earlier text and who changed it.
 */
export interface SectionHistory { key: string; label: string; text: string; was: { text: string; by: string; role: string; at: unknown }[] }
export function withCorrections(original: ClinicalNote, corrections: ClinicalNote[]): SectionHistory[] {
  const ordered = [...corrections].sort((a, b) => ms(a.finalisedAt) - ms(b.finalisedAt));
  return noteTypeOf(original.noteType).sections.flatMap(({ key, label }) => {
    let text = original.sections[key] ?? '';
    const was: SectionHistory['was'] = [];
    for (const c of ordered) {
      const next = c.sections[key] ?? '';
      if (next !== text) { was.push({ text, by: c.authorName, role: c.authorRole, at: c.finalisedAt }); text = next; }
    }
    return text || was.length ? [{ key, label, text, was }] : [];
  });
}

export function ms(t: unknown): number {
  if (!t) return 0;
  if (typeof (t as any).toMillis === 'function') return (t as any).toMillis();
  return Date.parse(String(t)) || 0;
}

export const MAX_COMMENT = 1000;

/** Care team: comments on a signed note, oldest first. */
export async function listNoteComments(db: Firestore, orgId: string, patientId: string, noteId: string): Promise<NoteComment[]> {
  const snap = await getDocs(collection(noteRef(db, orgId, patientId, noteId), 'comments'));
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NoteComment, 'id'>) })).sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
}

/** Care team: comment on a signed note. */
export async function addNoteComment(db: Firestore, orgId: string, patientId: string, noteId: string, author: NoteAuthor, text: string): Promise<void> {
  const t = text.trim();
  if (!t) throw new NoteError('Write a comment first.');
  if (t.length > MAX_COMMENT) throw new NoteError(`Keep comments under ${MAX_COMMENT} characters.`);
  await setDoc(doc(collection(noteRef(db, orgId, patientId, noteId), 'comments')), {
    authorId: author.uid, authorName: author.displayName, authorRole: author.role, text: t, createdAt: serverTimestamp(),
  });
}

/** The versions of a note, oldest first: version 1 is the original as signed. */
export function noteVersions(original: ClinicalNote, corrections: ClinicalNote[]): ClinicalNote[] {
  return [original, ...[...corrections].sort((a, b) => ms(a.finalisedAt) - ms(b.finalisedAt))];
}
