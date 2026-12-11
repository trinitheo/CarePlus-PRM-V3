/**
 * Task 9: clinician directory (Firestore).
 *
 * - Any staff member lists their own organisation's clinicians and nurses.
 * - The care-team filter reads a patient's active team. The rules allow this
 *   for the org admin and for that patient's active care-team members only.
 * - Only an org admin sets specialty and seniority (enforced by the rules).
 */
import { collection, deleteField, doc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import type { PatientRecord, UserRecord } from '../types';
import { validateStaffProfileUpdate, type StaffProfileUpdate } from './staffProfile';
import { isEntryLive, toMemberRecord } from './careTeams';

export type { StaffProfileUpdate } from './staffProfile';

export async function listOrgStaff(db: any, orgId: string): Promise<UserRecord[]> {
  const snap = await getDocs(
    query(collection(db, 'users'), where('orgId', '==', orgId), where('role', 'in', ['clinician', 'nurse']))
  );
  return snap.docs.map((d) => ({ ...(d.data() as UserRecord), uid: d.id }));
}

/** Admin only: every patient file in the organisation. */
export async function listOrgPatients(db: any, orgId: string): Promise<PatientRecord[]> {
  const snap = await getDocs(collection(db, 'organizations', orgId, 'patients'));
  return snap.docs.map((d) => ({ ...(d.data() as PatientRecord), id: d.id }));
}

/** User ids of the patient's active care team. */
export async function getActiveTeamMemberIds(db: any, orgId: string, patientId: string): Promise<string[]> {
  const snap = await getDocs(
    query(
      collection(db, 'organizations', orgId, 'care_teams'),
      where('patientId', '==', patientId),
      where('status', '==', 'active')
    )
  );
  return snap.docs.filter((d) => isEntryLive(toMemberRecord(d.id, d.data()))).map((d) => d.data().userId as string);
}

export async function updateStaffProfile(
  db: any,
  staff: Pick<UserRecord, 'uid' | 'role'>,
  update: StaffProfileUpdate
): Promise<void> {
  validateStaffProfileUpdate(staff.role, update);
  await updateDoc(doc(db, 'users', staff.uid), {
    specialty: update.specialty ?? deleteField(),
    seniority: update.seniority ?? deleteField(),
  });
}
