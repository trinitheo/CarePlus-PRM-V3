/**
 * Task 18a: appointments (Firestore).
 *
 * organizations/{orgId}/appointments/{id}
 * The clinic's admin books, moves, confirms, checks in, cancels and marks
 * no-shows; the provider (on the patient's care team) starts and completes
 * the visit. A linked follow-up moves with it: booked when the appointment is
 * made, back to To contact on a no-show or cancel, Done when completed.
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
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import type { Appointment, AppointmentStatus, FollowUpLabel, UserRecord } from '../types';
import { validateFollowUp, today } from './followups';

export class AppointmentError extends Error {}

export const APPOINTMENT_STATUS_TEXT: Record<AppointmentStatus, string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  in_progress: 'In progress',
  completed: 'Completed',
  no_show: 'No-show',
  cancelled: 'Cancelled',
};
/** Statuses that still hold the provider's time. */
export const ACTIVE_APPOINTMENT: AppointmentStatus[] = ['scheduled', 'confirmed', 'checked_in', 'in_progress'];
export const MAX_ROOM = 40;
export const MAX_CANCEL_REASON = 200;

export type AppointmentActor = Pick<UserRecord, 'uid' | 'displayName'>;
export interface AppointmentProvider {
  uid: string;
  displayName: string;
  role: 'clinician' | 'nurse';
}

export interface BookingInput {
  patientId: string;
  patientName: string;
  provider: AppointmentProvider;
  startsAt: Date;
  endsAt: Date;
  label: FollowUpLabel;
  otherText?: string;
  room?: string;
  /** Booked from this follow-up. */
  followUpId?: string;
  /** Task 18b: approving this patient request. */
  requestId?: string;
}

export interface MoveInput {
  provider: AppointmentProvider;
  startsAt: Date;
  endsAt: Date;
  room?: string;
  /** Task 18b: approving this reschedule request. */
  requestId?: string;
}

function validateSlot(startsAt: Date, endsAt: Date, room?: string): { room?: string } {
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) throw new AppointmentError('Choose a date and time.');
  if (endsAt <= startsAt) throw new AppointmentError('The end must be after the start.');
  if (endsAt.getTime() - startsAt.getTime() > 12 * 3600e3) throw new AppointmentError('An appointment can be at most 12 hours.');
  const r = room?.trim() || undefined;
  if (r && r.length > MAX_ROOM) throw new AppointmentError(`Keep the room under ${MAX_ROOM} characters.`);
  return r ? { room: r } : {};
}

/** Same provider, overlapping time, still active. Used to warn, never to block. */
export function findOverlaps(list: Appointment[], providerId: string, startsAt: Date, endsAt: Date, excludeId?: string): Appointment[] {
  const s = startsAt.toISOString();
  const e = endsAt.toISOString();
  return list.filter((a) => a.id !== excludeId && a.providerId === providerId && ACTIVE_APPOINTMENT.includes(a.status) && a.startsAt < e && a.endsAt > s);
}

function iso(value: unknown): string | undefined {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') return (value as any).toDate().toISOString();
  return typeof value === 'string' ? value : undefined;
}

function toAppointment(id: string, d: any): Appointment {
  const opt = (k: string) => (d[k] !== undefined ? { [k]: k.endsWith('At') ? iso(d[k]) : d[k] } : {});
  return {
    id,
    patientId: d.patientId,
    patientName: d.patientName,
    providerId: d.providerId,
    providerName: d.providerName,
    providerRole: d.providerRole,
    startsAt: iso(d.startsAt) ?? '',
    endsAt: iso(d.endsAt) ?? '',
    label: d.label,
    status: d.status,
    createdBy: d.createdBy,
    createdAt: iso(d.createdAt) ?? '',
    updatedAt: iso(d.updatedAt) ?? '',
    ...opt('otherText'), ...opt('room'), ...opt('followUpId'), ...opt('requestId'), ...opt('cancelReason'),
    ...opt('checkedInAt'), ...opt('startedAt'), ...opt('completedAt'), ...opt('noShowAt'), ...opt('cancelledAt'),
  } as Appointment;
}

const apptsOf = (db: Firestore, orgId: string) => collection(db, 'organizations', orgId, 'appointments');
const apptRef = (db: Firestore, orgId: string, id: string) => doc(db, 'organizations', orgId, 'appointments', id);
const fuRef = (db: Firestore, orgId: string, id: string) => doc(db, 'organizations', orgId, 'followups', id);
const reqRef = (db: Firestore, orgId: string, id: string) => doc(db, 'organizations', orgId, 'appointment_requests', id);
function approve(batch: WriteBatch, db: Firestore, orgId: string, requestId: string | undefined, appointmentId: string, admin: AppointmentActor) {
  if (requestId) {
    batch.update(reqRef(db, orgId, requestId), {
      status: 'approved', resultAppointmentId: appointmentId, handledBy: admin.uid, handledAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
  }
}
const byStart = (a: Appointment, b: Appointment) => a.startsAt.localeCompare(b.startsAt);

/** Admin: the clinic's appointments starting in [from, to). */
export async function listOrgAppointments(db: Firestore, orgId: string, from: Date, to: Date): Promise<Appointment[]> {
  const snap = await getDocs(query(apptsOf(db, orgId), where('startsAt', '>=', Timestamp.fromDate(from)), where('startsAt', '<', Timestamp.fromDate(to))));
  return snap.docs.map((d) => toAppointment(d.id, d.data())).sort(byStart);
}

/** Care team: one patient's appointments. */
export async function listPatientAppointments(db: Firestore, orgId: string, patientId: string): Promise<Appointment[]> {
  const snap = await getDocs(query(apptsOf(db, orgId), where('patientId', '==', patientId)));
  return snap.docs.map((d) => toAppointment(d.id, d.data())).sort(byStart);
}

async function current(db: Firestore, orgId: string, id: string): Promise<Appointment> {
  const snap = await getDoc(apptRef(db, orgId, id));
  if (!snap.exists()) throw new AppointmentError('Appointment not found.');
  return toAppointment(snap.id, snap.data());
}

/** The linked follow-up, if it is still booked to this appointment. */
async function linkedFollowUp(db: Firestore, orgId: string, a: Appointment): Promise<string | null> {
  if (!a.followUpId) return null;
  const snap = await getDoc(fuRef(db, orgId, a.followUpId));
  const d = snap.data();
  return snap.exists() && d?.status === 'booked' && d?.appointmentId === a.id ? snap.id : null;
}

/** Admin: book. From a follow-up, the follow-up is marked Booked in the same save. */
export async function bookAppointment(db: Firestore, orgId: string, admin: AppointmentActor, input: BookingInput): Promise<string> {
  const reason = validateFollowUp({ label: input.label, otherText: input.otherText, dueDate: '2000-01-01' });
  const slot = validateSlot(input.startsAt, input.endsAt, input.room);
  const ref = doc(apptsOf(db, orgId));
  const batch = writeBatch(db);
  batch.set(ref, {
    patientId: input.patientId,
    patientName: input.patientName,
    providerId: input.provider.uid,
    providerName: input.provider.displayName,
    providerRole: input.provider.role,
    startsAt: Timestamp.fromDate(input.startsAt),
    endsAt: Timestamp.fromDate(input.endsAt),
    label: reason.label,
    ...(reason.otherText ? { otherText: reason.otherText } : {}),
    ...slot,
    ...(input.followUpId ? { followUpId: input.followUpId } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    status: 'scheduled',
    createdBy: admin.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (input.followUpId) {
    batch.update(fuRef(db, orgId, input.followUpId), {
      status: 'booked', bookedFor: today(input.startsAt), appointmentId: ref.id, updatedAt: serverTimestamp(),
    });
  }
  approve(batch, db, orgId, input.requestId, ref.id, admin);
  await batch.commit();
  return ref.id;
}

/** Admin: move, or change the room or provider. A linked follow-up's booked date moves too. */
export async function moveAppointment(db: Firestore, orgId: string, appointmentId: string, input: MoveInput, admin?: AppointmentActor): Promise<void> {
  const a = await current(db, orgId, appointmentId);
  if (a.status !== 'scheduled' && a.status !== 'confirmed') throw new AppointmentError('Only a scheduled or confirmed appointment can be changed.');
  const slot = validateSlot(input.startsAt, input.endsAt, input.room);
  const fu = await linkedFollowUp(db, orgId, a);
  const batch = writeBatch(db);
  batch.update(apptRef(db, orgId, a.id), {
    startsAt: Timestamp.fromDate(input.startsAt),
    endsAt: Timestamp.fromDate(input.endsAt),
    room: slot.room ?? deleteField(),
    providerId: input.provider.uid,
    providerName: input.provider.displayName,
    providerRole: input.provider.role,
    updatedAt: serverTimestamp(),
  });
  if (fu) batch.update(fuRef(db, orgId, fu), { bookedFor: today(input.startsAt), updatedAt: serverTimestamp() });
  if (admin) approve(batch, db, orgId, input.requestId, a.id, admin);
  await batch.commit();
}

export async function confirmAppointment(db: Firestore, orgId: string, appointmentId: string): Promise<void> {
  await updateDoc(apptRef(db, orgId, appointmentId), { status: 'confirmed', updatedAt: serverTimestamp() });
}

export async function checkInAppointment(db: Firestore, orgId: string, appointmentId: string, admin: AppointmentActor): Promise<void> {
  await updateDoc(apptRef(db, orgId, appointmentId), { status: 'checked_in', checkedInAt: serverTimestamp(), checkedInBy: admin.uid, updatedAt: serverTimestamp() });
}

function backToContact(batch: WriteBatch, db: Firestore, orgId: string, fuId: string | null) {
  if (fuId) batch.update(fuRef(db, orgId, fuId), { status: 'to_contact', bookedFor: deleteField(), appointmentId: deleteField(), updatedAt: serverTimestamp() });
}

/** Admin: no-show. A linked follow-up goes back to To contact (not a failed attempt). */
export async function markNoShow(db: Firestore, orgId: string, appointmentId: string, admin: AppointmentActor): Promise<void> {
  const a = await current(db, orgId, appointmentId);
  const fu = await linkedFollowUp(db, orgId, a);
  const batch = writeBatch(db);
  batch.update(apptRef(db, orgId, a.id), { status: 'no_show', noShowAt: serverTimestamp(), noShowBy: admin.uid, updatedAt: serverTimestamp() });
  backToContact(batch, db, orgId, fu);
  await batch.commit();
}

/** Admin: cancel with a reason. A linked follow-up goes back to To contact. */
export async function cancelAppointment(db: Firestore, orgId: string, appointmentId: string, reason: string, admin: AppointmentActor, requestId?: string): Promise<void> {
  const r = reason.trim();
  if (!r) throw new AppointmentError('Give a short reason for cancelling.');
  if (r.length > MAX_CANCEL_REASON) throw new AppointmentError(`Keep the reason under ${MAX_CANCEL_REASON} characters.`);
  const a = await current(db, orgId, appointmentId);
  const fu = await linkedFollowUp(db, orgId, a);
  const batch = writeBatch(db);
  batch.update(apptRef(db, orgId, a.id), { status: 'cancelled', cancelReason: r, cancelledAt: serverTimestamp(), cancelledBy: admin.uid, updatedAt: serverTimestamp() });
  backToContact(batch, db, orgId, fu);
  approve(batch, db, orgId, requestId, a.id, admin);
  await batch.commit();
}

/** Provider: start the visit. */
export async function startVisit(db: Firestore, orgId: string, appointmentId: string): Promise<void> {
  await updateDoc(apptRef(db, orgId, appointmentId), { status: 'in_progress', startedAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

/** Provider: complete the visit. A linked follow-up is marked Done in the same save. */
export async function completeVisit(db: Firestore, orgId: string, appointmentId: string, provider: AppointmentActor): Promise<void> {
  const a = await current(db, orgId, appointmentId);
  const fu = await linkedFollowUp(db, orgId, a);
  const batch = writeBatch(db);
  batch.update(apptRef(db, orgId, a.id), { status: 'completed', completedAt: serverTimestamp(), updatedAt: serverTimestamp() });
  if (fu) {
    batch.update(fuRef(db, orgId, fu), {
      status: 'done', closedAt: serverTimestamp(), closedBy: provider.uid, closedByName: provider.displayName, updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}
