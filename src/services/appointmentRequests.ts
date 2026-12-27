/**
 * Task 18b: appointment requests from the patient (Firestore).
 *
 * organizations/{orgId}/appointment_requests/{id}
 * The linked patient asks for a new appointment, a new time, or a
 * cancellation, and may withdraw while it waits. The clinic's admin approves
 * (in the same save as the booking, move or cancel: see appointments.ts) or
 * declines with a message.
 *
 * The patient's note to the care team goes in the chart, not here:
 * organizations/{orgId}/patients/{patientId}/visit_prep/{requestId},
 * readable by the care team and the patient, never the admin.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { AppointmentRequest, AppointmentRequestKind, FollowUpLabel, TimeOfDay, VisitPrepNote } from '../types';
import { validateFollowUp } from './followups';

export class AppointmentRequestError extends Error {}

export const MAX_NOTE = 200;
export const TIME_OF_DAY_TEXT: Record<TimeOfDay, string> = { morning: 'Morning', afternoon: 'Afternoon', any: 'Any time' };
export const REQUEST_KIND_TEXT: Record<AppointmentRequestKind, string> = {
  new: 'New appointment',
  reschedule: 'New time',
  cancel: 'Cancel',
};

export interface RequestInputNew {
  kind: 'new';
  label: FollowUpLabel;
  otherText?: string;
  followUpId?: string;
  fromDate: string;
  toDate: string;
  timeOfDay: TimeOfDay;
}
export interface RequestInputChange {
  kind: 'reschedule';
  appointmentId: string;
  fromDate: string;
  toDate: string;
  timeOfDay: TimeOfDay;
}
export interface RequestInputCancel {
  kind: 'cancel';
  appointmentId: string;
}
export type AppointmentRequestInput = (RequestInputNew | RequestInputChange | RequestInputCancel) & {
  /** For the front desk: scheduling needs. */
  schedulingNote?: string;
  /** For the care team only: anything to help prepare for the visit. */
  prepNote?: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function note(v: string | undefined, what: string): string | undefined {
  const t = v?.trim() || undefined;
  if (t && t.length > MAX_NOTE) throw new AppointmentRequestError(`Keep the ${what} under ${MAX_NOTE} characters.`);
  return t;
}

function dates(fromDate: string, toDate: string) {
  if (!DAY.test(fromDate) || !DAY.test(toDate)) throw new AppointmentRequestError('Choose the dates that suit you.');
  if (fromDate > toDate) throw new AppointmentRequestError('The first date must be before the last.');
}

function iso(value: unknown): string {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') return (value as any).toDate().toISOString();
  return typeof value === 'string' ? value : '';
}

function toRequest(id: string, d: any): AppointmentRequest {
  const keep = ['appointmentId', 'followUpId', 'label', 'otherText', 'fromDate', 'toDate', 'timeOfDay', 'schedulingNote', 'reply', 'resultAppointmentId'];
  const opt = Object.fromEntries(keep.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
  return { id, patientId: d.patientId, patientName: d.patientName, kind: d.kind, status: d.status, createdAt: iso(d.createdAt), updatedAt: iso(d.updatedAt), ...opt } as AppointmentRequest;
}

const reqsOf = (db: Firestore, orgId: string) => collection(db, 'organizations', orgId, 'appointment_requests');
const reqRef = (db: Firestore, orgId: string, id: string) => doc(db, 'organizations', orgId, 'appointment_requests', id);
const newestFirst = (a: AppointmentRequest, b: AppointmentRequest) => b.createdAt.localeCompare(a.createdAt);

/** Admin: requests waiting for the front desk. */
export async function listWaitingRequests(db: Firestore, orgId: string): Promise<AppointmentRequest[]> {
  const snap = await getDocs(query(reqsOf(db, orgId), where('status', '==', 'waiting')));
  return snap.docs.map((d) => toRequest(d.id, d.data())).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Patient (or admin): one patient's requests, newest first. */
export async function listPatientRequests(db: Firestore, orgId: string, patientId: string): Promise<AppointmentRequest[]> {
  const snap = await getDocs(query(reqsOf(db, orgId), where('patientId', '==', patientId)));
  return snap.docs.map((d) => toRequest(d.id, d.data())).sort(newestFirst);
}

/** Patient: send a request, and (if given) the care-team note, in one save. */
export async function sendAppointmentRequest(
  db: Firestore, orgId: string, patientId: string, patientUid: string, input: AppointmentRequestInput,
): Promise<string> {
  const schedulingNote = note(input.schedulingNote, 'note for the front desk');
  const prepNote = note(input.prepNote, 'note for your care team');
  let body: Record<string, unknown>;
  if (input.kind === 'new') {
    const reason = validateFollowUp({ label: input.label, otherText: input.otherText, dueDate: '2000-01-01' });
    dates(input.fromDate, input.toDate);
    body = {
      kind: 'new', label: reason.label, ...(reason.otherText ? { otherText: reason.otherText } : {}),
      ...(input.followUpId ? { followUpId: input.followUpId } : {}),
      fromDate: input.fromDate, toDate: input.toDate, timeOfDay: input.timeOfDay,
    };
  } else if (input.kind === 'reschedule') {
    dates(input.fromDate, input.toDate);
    body = { kind: 'reschedule', appointmentId: input.appointmentId, fromDate: input.fromDate, toDate: input.toDate, timeOfDay: input.timeOfDay };
  } else {
    body = { kind: 'cancel', appointmentId: input.appointmentId };
  }
  const p = await getDoc(doc(db, 'organizations', orgId, 'patients', patientId));
  if (!p.exists()) throw new AppointmentRequestError('Your file at this clinic was not found.');
  const patientName = `${p.data().firstName} ${p.data().lastName}`;
  const ref = doc(reqsOf(db, orgId));
  const batch = writeBatch(db);
  batch.set(ref, {
    patientId, patientName, ...body, ...(schedulingNote ? { schedulingNote } : {}),
    status: 'waiting', createdBy: patientUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  if (prepNote && input.kind !== 'cancel') {
    batch.set(doc(db, 'organizations', orgId, 'patients', patientId, 'visit_prep', ref.id), { text: prepNote, createdBy: patientUid, createdAt: serverTimestamp() });
  }
  await batch.commit();
  return ref.id;
}

/** Patient: withdraw a waiting request. */
export async function withdrawRequest(db: Firestore, orgId: string, requestId: string): Promise<void> {
  await updateDoc(reqRef(db, orgId, requestId), { status: 'withdrawn', updatedAt: serverTimestamp() });
}

/** Admin: decline with a short message to the patient. */
export async function declineRequest(db: Firestore, orgId: string, requestId: string, reply: string, adminUid: string): Promise<void> {
  const r = note(reply, 'message');
  if (!r) throw new AppointmentRequestError('Write a short message to the patient.');
  await updateDoc(reqRef(db, orgId, requestId), { status: 'declined', reply: r, handledBy: adminUid, handledAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

/** Care team or patient: the notes to the care team on this patient's chart, newest first. */
export async function listVisitPrep(db: Firestore, orgId: string, patientId: string): Promise<VisitPrepNote[]> {
  const snap = await getDocs(collection(db, 'organizations', orgId, 'patients', patientId, 'visit_prep'));
  return snap.docs.map((d) => ({ id: d.id, text: d.data().text, createdAt: iso(d.data().createdAt) })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Care team: the note to the care team for one request (or null). */
export async function getVisitPrep(db: Firestore, orgId: string, patientId: string, requestId: string): Promise<VisitPrepNote | null> {
  const snap = await getDoc(doc(db, 'organizations', orgId, 'patients', patientId, 'visit_prep', requestId));
  return snap.exists() ? { id: snap.id, text: snap.data().text, createdAt: iso(snap.data().createdAt) } : null;
}
