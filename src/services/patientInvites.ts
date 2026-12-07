/**
 * Task 13: patient portal invites (Firestore).
 *
 * One invite per patient file: organizations/{orgId}/patient_invites/{patientId}.
 * The org admin invites an email. The owner of that email registers, verifies
 * it, and claims the invite: one batch creates their patient account (if they
 * have none), sets linkedUserId on that file, and marks the invite claimed.
 * firestore.rules checks every step; nothing here is trusted on its own.
 */
import {
  collectionGroup,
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
import type { PatientInvite, PatientRecord } from '../types';

export class PatientInviteError extends Error {}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateInviteEmail(email: string): string {
  const normalized = normalizeInviteEmail(email);
  if (!EMAIL_PATTERN.test(normalized)) {
    throw new PatientInviteError('Enter a valid email address.');
  }
  return normalized;
}

function toIso(value: unknown): string | undefined {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') {
    return (value as any).toDate().toISOString();
  }
  return typeof value === 'string' ? value : undefined;
}

function toInvite(orgId: string, patientId: string, data: any): PatientInvite {
  return {
    orgId,
    patientId,
    email: data.email,
    patientName: data.patientName,
    orgName: data.orgName,
    status: data.status,
    createdAt: toIso(data.createdAt),
    claimedAt: toIso(data.claimedAt),
  };
}

/** Admin: the invite on this patient file, if any. */
export async function getPatientInvite(db: Firestore, orgId: string, patientId: string): Promise<PatientInvite | null> {
  const snap = await getDoc(doc(db, 'organizations', orgId, 'patient_invites', patientId));
  return snap.exists() ? toInvite(orgId, patientId, snap.data()) : null;
}

/** Admin: invite (or re-invite) an email to an unlinked patient file. */
export async function invitePatient(
  db: Firestore,
  orgId: string,
  patientId: string,
  email: string,
  adminUid: string
): Promise<PatientInvite> {
  const normalized = validateInviteEmail(email);
  const [patientSnap, orgSnap] = await Promise.all([
    getDoc(doc(db, 'organizations', orgId, 'patients', patientId)),
    getDoc(doc(db, 'organizations', orgId)),
  ]);
  if (!patientSnap.exists()) throw new PatientInviteError('Patient file not found.');
  const patient = patientSnap.data() as PatientRecord;
  if (patient.linkedUserId) {
    throw new PatientInviteError('This patient file is already linked to a patient login.');
  }
  const existing = await getPatientInvite(db, orgId, patientId);
  if (existing?.status === 'claimed') {
    throw new PatientInviteError('This invite has already been accepted.');
  }
  const patientName = `${patient.firstName} ${patient.lastName}`;
  const orgName = (orgSnap.data()?.name as string) ?? patient.orgName;
  await setDoc(doc(db, 'organizations', orgId, 'patient_invites', patientId), {
    patientId,
    email: normalized,
    patientName,
    orgName,
    status: 'pending',
    createdAt: serverTimestamp(),
    createdBy: adminUid,
  });
  return { orgId, patientId, email: normalized, patientName, orgName, status: 'pending' };
}

/** Admin: cancel a pending invite. */
export async function cancelPatientInvite(db: Firestore, orgId: string, patientId: string): Promise<void> {
  await updateDoc(doc(db, 'organizations', orgId, 'patient_invites', patientId), { status: 'cancelled' });
}

/** Patient: pending invites sent to their (verified) email, across clinics. */
export async function listMyInvites(db: Firestore, email: string): Promise<PatientInvite[]> {
  const snap = await getDocs(
    query(
      collectionGroup(db, 'patient_invites'),
      where('email', '==', normalizeInviteEmail(email)),
      where('status', '==', 'pending')
    )
  );
  return snap.docs.map((d) => toInvite(d.ref.parent.parent!.id, d.id, d.data()));
}

/**
 * Patient: accept an invite. Creates the patient account on first use, links
 * the file to this login and marks the invite claimed, all in one batch.
 */
export async function claimInvite(
  db: Firestore,
  invite: Pick<PatientInvite, 'orgId' | 'patientId' | 'patientName'>,
  uid: string,
  email: string
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const userSnap = await getDoc(userRef);
  if (userSnap.exists() && userSnap.data().role !== 'patient') {
    throw new PatientInviteError(
      'This login belongs to a staff account. Register a separate patient login with a different email.'
    );
  }
  const batch = writeBatch(db);
  if (!userSnap.exists()) {
    batch.set(userRef, { displayName: invite.patientName, email: normalizeInviteEmail(email), role: 'patient' });
  }
  batch.update(doc(db, 'organizations', invite.orgId, 'patients', invite.patientId), { linkedUserId: uid });
  batch.update(doc(db, 'organizations', invite.orgId, 'patient_invites', invite.patientId), {
    status: 'claimed',
    claimedBy: uid,
    claimedAt: serverTimestamp(),
  });
  await batch.commit();
}
