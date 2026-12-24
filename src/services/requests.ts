/**
 * Task 14b: requests and actions on a patient file (Firestore).
 *
 * organizations/{orgId}/patients/{patientId}/requests/{id}
 * Created by a current care team member, who becomes the owner. Anyone on the
 * team can mark done or reopen; only the owner edits the wording. The linked
 * patient can mark an open "asking you" item done, and clear the New marker.
 * firestore.rules enforce all of this; nothing is deleted.
 */
import {
  collection,
  deleteField,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { CareRequest, CareRequestKind, CareRequestStatus, UserRecord } from '../types';

export class RequestError extends Error {}

export const MAX_REQUEST_TITLE = 120;
export const MAX_REQUEST_DETAILS = 1000;

export interface RequestInput {
  kind: CareRequestKind;
  title: string;
  details?: string;
  /** YYYY-MM-DD, or empty for none. */
  dueDate?: string;
}

export type RequestActor = Pick<UserRecord, 'uid' | 'displayName' | 'role'>;

export function validateRequest(input: RequestInput): Required<Pick<RequestInput, 'kind' | 'title'>> & { details?: string; dueDate?: string } {
  if (input.kind !== 'asking' && input.kind !== 'doing') throw new RequestError('Choose "Asking you" or "Doing for you".');
  const title = input.title.trim();
  if (!title) throw new RequestError('Write a short title.');
  if (title.length > MAX_REQUEST_TITLE) throw new RequestError(`Keep the title under ${MAX_REQUEST_TITLE} characters.`);
  const details = input.details?.trim() || undefined;
  if (details && details.length > MAX_REQUEST_DETAILS) throw new RequestError(`Keep the details under ${MAX_REQUEST_DETAILS} characters.`);
  const dueDate = input.dueDate?.trim() || undefined;
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new RequestError('Choose a valid due date.');
  return { kind: input.kind, title, ...(details ? { details } : {}), ...(dueDate ? { dueDate } : {}) };
}

/** An open item past its due date (due dates are whole days, local time). */
export function isOverdue(r: Pick<CareRequest, 'status' | 'dueDate'>, now: Date = new Date()): boolean {
  return r.status === 'open' && !!r.dueDate && r.dueDate < now.toLocaleDateString('en-CA');
}

function iso(value: unknown): string | undefined {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') {
    return (value as any).toDate().toISOString();
  }
  return typeof value === 'string' ? value : undefined;
}

function toRequest(id: string, d: any): CareRequest {
  return {
    id,
    kind: d.kind,
    title: d.title,
    ...(d.details ? { details: d.details } : {}),
    ...(d.dueDate ? { dueDate: d.dueDate } : {}),
    status: d.status,
    ownerId: d.ownerId,
    ownerName: d.ownerName,
    ownerRole: d.ownerRole,
    createdAt: iso(d.createdAt) ?? '',
    updatedAt: iso(d.updatedAt) ?? '',
    ...(d.doneAt ? { doneAt: iso(d.doneAt), doneBy: d.doneBy, doneByName: d.doneByName } : {}),
    patientSeen: d.patientSeen === true,
  };
}

const requestsOf = (db: Firestore, orgId: string, patientId: string) =>
  collection(db, 'organizations', orgId, 'patients', patientId, 'requests');

/** Care team or linked patient: every item, oldest first. */
export async function listRequests(db: Firestore, orgId: string, patientId: string): Promise<CareRequest[]> {
  const snap = await getDocs(requestsOf(db, orgId, patientId));
  return snap.docs.map((d) => toRequest(d.id, d.data())).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function createRequest(
  db: Firestore,
  orgId: string,
  patientId: string,
  owner: RequestActor,
  input: RequestInput
): Promise<string> {
  const valid = validateRequest(input);
  const ref = doc(requestsOf(db, orgId, patientId));
  await setDoc(ref, {
    ...valid,
    status: 'open',
    ownerId: owner.uid,
    ownerName: owner.displayName,
    ownerRole: owner.role,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    patientSeen: false,
  });
  return ref.id;
}

/** Owner: change the title, details or due date. The patient sees it as new. */
export async function updateRequest(
  db: Firestore,
  orgId: string,
  patientId: string,
  requestId: string,
  input: Omit<RequestInput, 'kind'> & { kind?: CareRequestKind }
): Promise<void> {
  const valid = validateRequest({ kind: input.kind ?? 'asking', ...input });
  await updateDoc(doc(requestsOf(db, orgId, patientId), requestId), {
    title: valid.title,
    details: valid.details ?? deleteField(),
    dueDate: valid.dueDate ?? deleteField(),
    updatedAt: serverTimestamp(),
    patientSeen: false,
  });
}

/** Team: mark done or reopen. Patient: mark an "asking you" item done (no reopening). */
export async function setRequestStatus(
  db: Firestore,
  orgId: string,
  patientId: string,
  requestId: string,
  status: CareRequestStatus,
  actor: RequestActor
): Promise<void> {
  const ref = doc(requestsOf(db, orgId, patientId), requestId);
  const isPatient = actor.role === 'patient';
  if (isPatient && status !== 'done') throw new RequestError('Ask your care team if this needs doing again.');
  if (status === 'done') {
    await updateDoc(ref, {
      status: 'done',
      doneAt: serverTimestamp(),
      doneBy: actor.uid,
      doneByName: actor.displayName,
      patientSeen: isPatient,
      ...(isPatient ? {} : { updatedAt: serverTimestamp() }),
    });
  } else {
    await updateDoc(ref, {
      status: 'open',
      doneAt: deleteField(),
      doneBy: deleteField(),
      doneByName: deleteField(),
      updatedAt: serverTimestamp(),
      patientSeen: false,
    });
  }
}

/** Patient: clear the New marker on these items. */
export async function markRequestsSeen(db: Firestore, orgId: string, patientId: string, requestIds: string[]): Promise<void> {
  if (requestIds.length === 0) return;
  const batch = writeBatch(db);
  for (const id of requestIds) batch.update(doc(requestsOf(db, orgId, patientId), id), { patientSeen: true });
  await batch.commit();
}
