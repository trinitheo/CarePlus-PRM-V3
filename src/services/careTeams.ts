/**
 * Task 11: admin builds a patient's care team (Firestore).
 *
 * One entry per person per patient: organizations/{orgId}/care_teams/{patientId}_{userId}.
 * Adding creates the entry or reactivates a removed one; removing marks it
 * removed. Nothing is ever deleted. The role and name are copied from the
 * staff account, and firestore.rules checks they match it.
 */
import {
  collection,
  deleteField,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
  type Firestore,
} from 'firebase/firestore';
import type { CareTeamMemberRecord, UserRecord } from '../types';

export class CareTeamError extends Error {}

export function careTeamEntryId(patientId: string, userId: string): string {
  return `${patientId}_${userId}`;
}

/** Every entry for the patient, active and removed. */
export async function getCareTeam(db: Firestore, orgId: string, patientId: string): Promise<CareTeamMemberRecord[]> {
  const snap = await getDocs(
    query(collection(db, 'organizations', orgId, 'care_teams'), where('patientId', '==', patientId))
  );
  return snap.docs.map((d) => ({ ...(d.data() as CareTeamMemberRecord), id: d.id }));
}

export async function addCareTeamMember(
  db: Firestore,
  orgId: string,
  patientId: string,
  staffUid: string,
  now: Date = new Date()
): Promise<void> {
  const patientRef = doc(db, 'organizations', orgId, 'patients', patientId);
  const staffRef = doc(db, 'users', staffUid);
  const entryRef = doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, staffUid));

  await runTransaction(db, async (tx) => {
    const patientSnap = await tx.get(patientRef);
    if (!patientSnap.exists()) throw new CareTeamError('Patient file not found in this organisation.');

    const staffSnap = await tx.get(staffRef);
    if (!staffSnap.exists()) throw new CareTeamError('Staff account not found.');
    const staff = staffSnap.data() as UserRecord;
    if (staff.orgId !== orgId) throw new CareTeamError('This person works at another organisation.');
    if (staff.role !== 'clinician' && staff.role !== 'nurse') {
      throw new CareTeamError('Only clinicians and nurses can be on a care team.');
    }

    const entrySnap = await tx.get(entryRef);
    if (!entrySnap.exists()) {
      tx.set(entryRef, {
        patientId,
        userId: staffUid,
        displayName: staff.displayName,
        role: staff.role,
        status: 'active',
        createdAt: now.toISOString(),
      });
      return;
    }
    if ((entrySnap.data() as CareTeamMemberRecord).status === 'active') {
      throw new CareTeamError(`${staff.displayName} is already on this care team.`);
    }
    tx.update(entryRef, { status: 'active', removedAt: deleteField() });
  });
}

export async function removeCareTeamMember(
  db: Firestore,
  orgId: string,
  patientId: string,
  staffUid: string,
  now: Date = new Date()
): Promise<void> {
  const entryRef = doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, staffUid));
  await runTransaction(db, async (tx) => {
    const entrySnap = await tx.get(entryRef);
    if (!entrySnap.exists() || (entrySnap.data() as CareTeamMemberRecord).status !== 'active') {
      throw new CareTeamError('This person is not an active member of the care team.');
    }
    tx.update(entryRef, { status: 'removed', removedAt: now.toISOString() });
  });
}
