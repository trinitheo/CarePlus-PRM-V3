/**
 * Task 17a: follow-ups (Firestore).
 *
 * organizations/{orgId}/followups/{id}, with a contact log in attempts/a1, a2, ...
 * The care team creates one ("see this patient again by ..."); the clinic's
 * admin logs contact attempts and books it; the care team closes it, by hand
 * or automatically when signing a note on or after the booked date.
 * firestore.rules enforce all of this; nothing is deleted.
 */
import {
  collection,
  deleteField,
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
import type { ContactAttempt, ContactOutcome, FollowUp, FollowUpLabel, FollowUpStatus, UserRecord } from '../types';

export class FollowUpError extends Error {}

export const FOLLOW_UP_LABELS: { id: FollowUpLabel; text: string }[] = [
  { id: 'review', text: 'Review visit' },
  { id: 'results', text: 'Test results discussion' },
  { id: 'medication', text: 'Medication review' },
  { id: 'post_procedure', text: 'Post-procedure check' },
  { id: 'annual', text: 'Annual check-up' },
  { id: 'vaccination', text: 'Vaccination' },
  { id: 'other', text: 'Other' },
];
export const MAX_OTHER_TEXT = 40;
export const UNREACHABLE_AFTER = 3;
export const OPEN_STATUSES: FollowUpStatus[] = ['to_contact', 'booked', 'unreachable', 'declined'];

export const CONTACT_OUTCOMES: { id: ContactOutcome; text: string; failed: boolean }[] = [
  { id: 'no_answer', text: 'Called – no answer', failed: true },
  { id: 'left_message', text: 'Left message', failed: true },
  { id: 'messaged', text: 'Messaged', failed: true },
  { id: 'contact_made', text: 'Contact made', failed: false },
];

export const STATUS_TEXT: Record<FollowUpStatus, string> = {
  to_contact: 'To contact',
  booked: 'Booked',
  unreachable: 'Unreachable',
  declined: 'Declined',
  done: 'Done',
  cancelled: 'Cancelled',
};

export interface FollowUpInput {
  label: FollowUpLabel;
  otherText?: string;
  dueDate: string;
}

export type FollowUpActor = Pick<UserRecord, 'uid' | 'displayName'>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const today = (now: Date = new Date()) => now.toLocaleDateString('en-CA');

export function followUpLabelText(f: Pick<FollowUp, 'label' | 'otherText'>): string {
  return f.label === 'other' ? f.otherText ?? 'Other' : FOLLOW_UP_LABELS.find((l) => l.id === f.label)?.text ?? f.label;
}

export function isFollowUpOverdue(f: Pick<FollowUp, 'status' | 'dueDate'>, now: Date = new Date()): boolean {
  return f.status === 'to_contact' && f.dueDate < today(now);
}

export function validateFollowUp(input: FollowUpInput): { label: FollowUpLabel; otherText?: string; dueDate: string } {
  if (!FOLLOW_UP_LABELS.some((l) => l.id === input.label)) throw new FollowUpError('Choose a reason from the list.');
  if (!DAY.test(input.dueDate ?? '')) throw new FollowUpError('Choose a "see by" date.');
  if (input.label !== 'other') return { label: input.label, dueDate: input.dueDate };
  const otherText = input.otherText?.trim() ?? '';
  if (!otherText) throw new FollowUpError('Write a short reason.');
  if (otherText.length > MAX_OTHER_TEXT) throw new FollowUpError(`Keep it under ${MAX_OTHER_TEXT} characters.`);
  return { label: 'other', otherText, dueDate: input.dueDate };
}

function iso(value: unknown): string | undefined {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') return (value as any).toDate().toISOString();
  return typeof value === 'string' ? value : undefined;
}

function toFollowUp(id: string, d: any): FollowUp {
  return {
    id,
    patientId: d.patientId,
    patientName: d.patientName,
    label: d.label,
    ...(d.otherText ? { otherText: d.otherText } : {}),
    dueDate: d.dueDate,
    status: d.status,
    failedAttempts: d.failedAttempts ?? 0,
    attemptCount: d.attemptCount ?? 0,
    ...(d.bookedFor ? { bookedFor: d.bookedFor } : {}),
    createdBy: d.createdBy,
    createdByName: d.createdByName,
    createdAt: iso(d.createdAt) ?? '',
    updatedAt: iso(d.updatedAt) ?? '',
    ...(d.closedAt ? { closedAt: iso(d.closedAt), closedBy: d.closedBy, closedByName: d.closedByName } : {}),
    ...(d.closedByNoteId ? { closedByNoteId: d.closedByNoteId } : {}),
    ...(d.appointmentId ? { appointmentId: d.appointmentId } : {}),
  };
}

const followUpsOf = (db: Firestore, orgId: string) => collection(db, 'organizations', orgId, 'followups');
const followUpRef = (db: Firestore, orgId: string, id: string) => doc(db, 'organizations', orgId, 'followups', id);

const byDue = (a: FollowUp, b: FollowUp) => a.dueDate.localeCompare(b.dueDate) || a.createdAt.localeCompare(b.createdAt);

/** Admin: every follow-up of the clinic. */
export async function listOrgFollowUps(db: Firestore, orgId: string): Promise<FollowUp[]> {
  const snap = await getDocs(followUpsOf(db, orgId));
  return snap.docs.map((d) => toFollowUp(d.id, d.data())).sort(byDue);
}

/** Care team: the follow-ups of one patient. */
export async function listPatientFollowUps(db: Firestore, orgId: string, patientId: string): Promise<FollowUp[]> {
  const snap = await getDocs(query(followUpsOf(db, orgId), where('patientId', '==', patientId)));
  return snap.docs.map((d) => toFollowUp(d.id, d.data())).sort(byDue);
}

export async function listContactAttempts(db: Firestore, orgId: string, followUpId: string): Promise<ContactAttempt[]> {
  const snap = await getDocs(collection(db, 'organizations', orgId, 'followups', followUpId, 'attempts'));
  return snap.docs
    .map((d) => ({ id: d.id, outcome: d.data().outcome, at: iso(d.data().at) ?? '', by: d.data().by, byName: d.data().byName }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

export async function createFollowUp(
  db: Firestore, orgId: string, patientId: string, patientName: string, creator: FollowUpActor, input: FollowUpInput,
): Promise<string> {
  const valid = validateFollowUp(input);
  const ref = doc(followUpsOf(db, orgId));
  await setDoc(ref, {
    patientId, patientName, ...valid,
    status: 'to_contact', failedAttempts: 0, attemptCount: 0,
    createdBy: creator.uid, createdByName: creator.displayName,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  return ref.id;
}

async function current(db: Firestore, orgId: string, id: string): Promise<FollowUp> {
  const snap = await getDoc(followUpRef(db, orgId, id));
  if (!snap.exists()) throw new FollowUpError('Follow-up not found.');
  return toFollowUp(snap.id, snap.data());
}

/** Admin: log a contact attempt. The 3rd failed attempt marks the patient unreachable. */
export async function logContactAttempt(db: Firestore, orgId: string, followUpId: string, outcome: ContactOutcome, admin: FollowUpActor): Promise<void> {
  const fu = await current(db, orgId, followUpId);
  if (fu.status !== 'to_contact') throw new FollowUpError('This follow-up is not waiting for contact.');
  const failed = CONTACT_OUTCOMES.find((o) => o.id === outcome)?.failed;
  if (failed === undefined) throw new FollowUpError('Choose what happened.');
  const n = fu.attemptCount + 1;
  const failedAttempts = fu.failedAttempts + (failed ? 1 : 0);
  const batch = writeBatch(db);
  batch.set(doc(db, 'organizations', orgId, 'followups', followUpId, 'attempts', `a${n}`), {
    outcome, at: serverTimestamp(), by: admin.uid, byName: admin.displayName,
  });
  batch.update(followUpRef(db, orgId, followUpId), {
    attemptCount: n,
    failedAttempts,
    status: failedAttempts >= UNREACHABLE_AFTER ? 'unreachable' : 'to_contact',
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

/** Admin: booked for a date (or moved to another date). */
export async function bookFollowUp(db: Firestore, orgId: string, followUpId: string, bookedFor: string): Promise<void> {
  if (!DAY.test(bookedFor)) throw new FollowUpError('Choose the booked date.');
  await updateDoc(followUpRef(db, orgId, followUpId), { status: 'booked', bookedFor, updatedAt: serverTimestamp() });
}

/** Task 17c, admin: the patient did not attend. Back to To contact; not a failed attempt. */
export async function markDidNotAttend(db: Firestore, orgId: string, followUpId: string): Promise<void> {
  await updateDoc(followUpRef(db, orgId, followUpId), { status: 'to_contact', bookedFor: deleteField(), appointmentId: deleteField(), updatedAt: serverTimestamp() });
}

/** Task 17c: a booked visit whose date has gone by without the follow-up closing. */
export function isBookedDatePassed(f: Pick<FollowUp, 'status' | 'bookedFor'>, now: Date = new Date()): boolean {
  return f.status === 'booked' && !!f.bookedFor && f.bookedFor < today(now);
}

/** Admin: the patient declined. */
export async function declineFollowUp(db: Firestore, orgId: string, followUpId: string): Promise<void> {
  await updateDoc(followUpRef(db, orgId, followUpId), { status: 'declined', updatedAt: serverTimestamp() });
}

/** Care team: done or cancelled. */
export async function closeFollowUp(db: Firestore, orgId: string, followUpId: string, status: 'done' | 'cancelled', actor: FollowUpActor): Promise<void> {
  await updateDoc(followUpRef(db, orgId, followUpId), {
    status, closedAt: serverTimestamp(), closedBy: actor.uid, closedByName: actor.displayName, updatedAt: serverTimestamp(),
  });
}

/** Care team: a new "see by" date. Unreachable or declined goes back on the admin's list. */
export async function changeFollowUpDate(db: Firestore, orgId: string, followUpId: string, dueDate: string): Promise<void> {
  if (!DAY.test(dueDate)) throw new FollowUpError('Choose a "see by" date.');
  const fu = await current(db, orgId, followUpId);
  const reopen = fu.status === 'unreachable' || fu.status === 'declined';
  await updateDoc(followUpRef(db, orgId, followUpId), {
    dueDate, updatedAt: serverTimestamp(), ...(reopen ? { status: 'to_contact', failedAttempts: 0 } : {}),
  });
}

/**
 * Task 17c: the booked follow-ups to offer when signing a note: booked for
 * today or earlier. Only those booked for today start ticked.
 */
export function followUpsToOfferOnSign(list: FollowUp[], now: Date = new Date()): { followUp: FollowUp; ticked: boolean }[] {
  const t = today(now);
  return list
    .filter((f) => f.status === 'booked' && !!f.bookedFor && f.bookedFor <= t)
    .map((f) => ({ followUp: f, ticked: f.bookedFor === t }));
}

/**
 * Sign (finalise) a draft note, and in the same save mark Done the follow-ups
 * the signer chose (see followUpsToOfferOnSign). Nothing in the app writes
 * notes yet; this is ready for when it does.
 */
export async function signNote(db: Firestore, orgId: string, patientId: string, noteId: string, signer: FollowUpActor, closeFollowUpIds: string[] = []): Promise<number> {
  const open = new Set((await listPatientFollowUps(db, orgId, patientId)).filter((f) => f.status === 'booked').map((f) => f.id));
  const due = closeFollowUpIds.filter((id) => open.has(id)).map((id) => ({ id }));
  const batch = writeBatch(db);
  batch.update(doc(db, 'organizations', orgId, 'patients', patientId, 'notes', noteId), { status: 'final', finalisedAt: serverTimestamp() });
  for (const f of due) {
    batch.update(followUpRef(db, orgId, f.id), {
      status: 'done', closedAt: serverTimestamp(), closedBy: signer.uid, closedByName: signer.displayName,
      closedByNoteId: noteId, updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
  return due.length;
}
