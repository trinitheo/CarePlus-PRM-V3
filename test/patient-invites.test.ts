import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  cancelPatientInvite,
  claimInvite,
  invitePatient,
  listMyInvites,
  PatientInviteError,
} from '../src/services/patientInvites';
import { getMyCareTeams } from '../src/services/firestore';

const PROJECT_ID = 'careplus-v2-patient-invites-test';
const NIA_EMAIL = 'nia@example.com';
const INVITE_A = 'organizations/clinic_a/patient_invites/patient_nia';
const FILE_A = 'organizations/clinic_a/patients/patient_nia';

describe('Task 13: patient login linking by invite (service + rules, Firestore emulator)', () => {
  let testEnv: RulesTestEnvironment;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8088 },
    });
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'organizations/clinic_a'), { name: 'CarePlus Clinic', firstAdminUid: 'admin_1', createdAt: '2026-01-01T00:00:00Z' });
      await setDoc(doc(db, 'organizations/clinic_b'), { name: 'CarePlus West', firstAdminUid: 'admin_b', createdAt: '2026-01-01T00:00:00Z' });
      await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await setDoc(doc(db, 'users/admin_b'), { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
      await setDoc(doc(db, 'users/dr_smith'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Sarah Smith', email: NIA_EMAIL });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Smith', email: 'alice@example.com' });
      const file = (id: string, mrn: string, orgName: string, extra: object = {}) => ({
        id, mrn, firstName: 'Nia', lastName: 'Thomas', dob: '1990-02-02', orgName, ...extra,
      });
      await setDoc(doc(db, FILE_A), file('patient_nia', 'MRN-000010', 'CarePlus Clinic'));
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_other'), { ...file('patient_other', 'MRN-000011', 'CarePlus Clinic'), firstName: 'Omar' });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_linked'), file('patient_linked', 'MRN-000012', 'CarePlus Clinic', { linkedUserId: 'alice' }));
      await setDoc(doc(db, 'organizations/clinic_b/patients/patient_nia_w'), file('patient_nia_w', 'MRN-000001', 'CarePlus West'));
    });
  });

  const as = (uid: string, claims?: Record<string, unknown>) => testEnv.authenticatedContext(uid, claims).firestore() as any;
  const verified = (uid: string, email: string) => as(uid, { email, email_verified: true });
  const nia = () => verified('nia_uid', NIA_EMAIL);
  const niaUnverified = () => as('nia_uid', { email: NIA_EMAIL, email_verified: false });
  const invite = (orgId = 'clinic_a', patientId = 'patient_nia') => ({ orgId, patientId, patientName: 'Nia Thomas' });

  async function readAsOwner(path: string) {
    let data: any = null;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const snap = await getDoc(doc(ctx.firestore(), path));
      data = snap.exists() ? snap.data() : null;
    });
    return data;
  }

  async function adminInvitesNia() {
    await invitePatient(as('admin_1'), 'clinic_a', 'patient_nia', 'Nia@Example.com', 'admin_1');
  }

  /** A hand-built claim batch, so the rules are tested without the service's own checks. */
  function claimBatch(db: any, uid: string, opts: { createUser?: object | null; filePath?: string; invitePath?: string } = {}) {
    const batch = writeBatch(db);
    if (opts.createUser !== null) {
      batch.set(doc(db, `users/${uid}`), opts.createUser ?? { displayName: 'Nia Thomas', email: NIA_EMAIL, role: 'patient' });
    }
    batch.update(doc(db, opts.filePath ?? FILE_A), { linkedUserId: uid });
    batch.update(doc(db, opts.invitePath ?? INVITE_A), { status: 'claimed', claimedBy: uid, claimedAt: serverTimestamp() });
    return batch.commit();
  }

  describe('ALLOWED', () => {
    it('admin invites an unlinked patient file; the email is stored lower-case with the file and clinic names', async () => {
      await assertSucceeds(adminInvitesNia());
      const inv = await readAsOwner(INVITE_A);
      assert.equal(inv.email, NIA_EMAIL);
      assert.equal(inv.status, 'pending');
      assert.equal(inv.patientName, 'Nia Thomas');
      assert.equal(inv.orgName, 'CarePlus Clinic');
    });

    it('the verified email owner lists their pending invites across clinics', async () => {
      await adminInvitesNia();
      await invitePatient(as('admin_b'), 'clinic_b', 'patient_nia_w', NIA_EMAIL, 'admin_b');
      const mine = await assertSucceeds(listMyInvites(nia(), NIA_EMAIL));
      assert.deepEqual(mine.map((i) => i.orgId).sort(), ['clinic_a', 'clinic_b']);
    });

    it('the verified invitee claims: patient account created, file linked, invite claimed, file readable', async () => {
      await adminInvitesNia();
      await assertSucceeds(claimInvite(nia(), invite(), 'nia_uid', NIA_EMAIL));
      assert.deepEqual(await readAsOwner('users/nia_uid'), { displayName: 'Nia Thomas', email: NIA_EMAIL, role: 'patient' });
      assert.equal((await readAsOwner(FILE_A)).linkedUserId, 'nia_uid');
      const inv = await readAsOwner(INVITE_A);
      assert.equal(inv.status, 'claimed');
      assert.equal(inv.claimedBy, 'nia_uid');
      await assertSucceeds(getDoc(doc(nia(), FILE_A)));
    });

    it('one patient login links a second clinic\'s file', async () => {
      await adminInvitesNia();
      await claimInvite(nia(), invite(), 'nia_uid', NIA_EMAIL);
      await invitePatient(as('admin_b'), 'clinic_b', 'patient_nia_w', NIA_EMAIL, 'admin_b');
      await assertSucceeds(claimInvite(nia(), invite('clinic_b', 'patient_nia_w'), 'nia_uid', NIA_EMAIL));
      const teams = await getMyCareTeams(nia(), 'nia_uid');
      assert.deepEqual(teams.map((t) => t.orgId).sort(), ['clinic_a', 'clinic_b']);
    });

    it('admin cancels a pending invite, then invites a corrected email', async () => {
      await adminInvitesNia();
      await assertSucceeds(cancelPatientInvite(as('admin_1'), 'clinic_a', 'patient_nia'));
      assert.equal((await readAsOwner(INVITE_A)).status, 'cancelled');
      await assertSucceeds(invitePatient(as('admin_1'), 'clinic_a', 'patient_nia', 'nia.thomas@example.com', 'admin_1'));
      assert.equal((await readAsOwner(INVITE_A)).email, 'nia.thomas@example.com');
    });
  });

  describe('DENIED: claiming', () => {
    it('an unverified email cannot list or claim', async () => {
      await adminInvitesNia();
      await assertFails(listMyInvites(niaUnverified(), NIA_EMAIL));
      await assertFails(claimBatch(niaUnverified(), 'nia_uid'));
      assert.equal((await readAsOwner(FILE_A)).linkedUserId, undefined);
    });

    it('a different verified email cannot read or claim the invite', async () => {
      await adminInvitesNia();
      const mallory = verified('mallory', 'mallory@example.com');
      await assertFails(getDoc(doc(mallory, INVITE_A)));
      await assertFails(claimBatch(mallory, 'mallory', { createUser: { displayName: 'M', email: 'mallory@example.com', role: 'patient' } }));
    });

    it('a cancelled invite cannot be claimed', async () => {
      await adminInvitesNia();
      await cancelPatientInvite(as('admin_1'), 'clinic_a', 'patient_nia');
      await assertFails(claimBatch(nia(), 'nia_uid'));
    });

    it('a claimed invite cannot be claimed again by another login with the same email', async () => {
      await adminInvitesNia();
      await claimInvite(nia(), invite(), 'nia_uid', NIA_EMAIL);
      await assertFails(claimBatch(verified('nia_second', NIA_EMAIL), 'nia_second'));
      assert.equal((await readAsOwner(FILE_A)).linkedUserId, 'nia_uid');
    });

    it('an invite cannot be used to link a different patient file', async () => {
      await adminInvitesNia();
      await assertFails(claimBatch(nia(), 'nia_uid', { filePath: 'organizations/clinic_a/patients/patient_other' }));
    });

    it('an old claimed invite cannot re-link a file the admin has since unlinked', async () => {
      await adminInvitesNia();
      await claimInvite(nia(), invite(), 'nia_uid', NIA_EMAIL);
      await assertSucceeds(updateDoc(doc(as('admin_1'), FILE_A), { linkedUserId: deleteField() }));
      await assertFails(updateDoc(doc(nia(), FILE_A), { linkedUserId: 'nia_uid' }));
      assert.equal((await readAsOwner(FILE_A)).linkedUserId, undefined);
    });

    it('a file cannot be linked without claiming an invite in the same write', async () => {
      await adminInvitesNia();
      await setDoc(doc(nia(), 'users/nia_uid'), { displayName: 'Nia Thomas', email: NIA_EMAIL, role: 'patient' });
      await assertFails(updateDoc(doc(nia(), FILE_A), { linkedUserId: 'nia_uid' }));
    });

    it('a staff login with the invited email cannot be linked (rules and service)', async () => {
      await adminInvitesNia();
      const staff = verified('dr_smith', NIA_EMAIL);
      await assertFails(claimBatch(staff, 'dr_smith', { createUser: null }));
      await assert.rejects(claimInvite(staff, invite(), 'dr_smith', NIA_EMAIL), PatientInviteError);
      assert.equal((await readAsOwner('users/dr_smith')).role, 'clinician');
    });

    it('the platform owner cannot list or claim, even with a verified email', async () => {
      await adminInvitesNia();
      const owner = as('owner', { platformOwner: true, email: NIA_EMAIL, email_verified: true });
      await assertFails(listMyInvites(owner, NIA_EMAIL));
      await assertFails(claimBatch(owner, 'owner'));
    });
  });

  describe('DENIED: self-registration', () => {
    it('a verified login cannot give itself a staff role', async () => {
      await assertFails(setDoc(doc(nia(), 'users/nia_uid'), { displayName: 'Nia', email: NIA_EMAIL, role: 'clinician' }));
      await assertFails(setDoc(doc(nia(), 'users/nia_uid'), { displayName: 'Nia', email: NIA_EMAIL, role: 'admin', orgId: 'clinic_a' }));
    });

    it('the account email must be the verified login email', async () => {
      await assertFails(setDoc(doc(nia(), 'users/nia_uid'), { displayName: 'Nia', email: 'someone@else.com', role: 'patient' }));
    });

    it('an unverified login cannot create a patient account', async () => {
      await assertFails(setDoc(doc(niaUnverified(), 'users/nia_uid'), { displayName: 'Nia', email: NIA_EMAIL, role: 'patient' }));
    });

    it('a login cannot create an account for another uid', async () => {
      await assertFails(setDoc(doc(nia(), 'users/someone_else'), { displayName: 'Nia', email: NIA_EMAIL, role: 'patient' }));
    });

    it('an existing staff account cannot be turned into a patient', async () => {
      await assertFails(setDoc(doc(verified('dr_smith', NIA_EMAIL), 'users/dr_smith'), { displayName: 'Dr', email: NIA_EMAIL, role: 'patient' }));
    });
  });

  describe('DENIED: inviting', () => {
    it('another clinic\'s admin cannot invite to this clinic\'s file', async () => {
      await assertFails(invitePatient(as('admin_b'), 'clinic_a', 'patient_nia', NIA_EMAIL, 'admin_b'));
    });

    it('a clinician or a patient cannot invite', async () => {
      await assertFails(invitePatient(as('dr_smith'), 'clinic_a', 'patient_nia', NIA_EMAIL, 'dr_smith'));
      await assertFails(invitePatient(as('alice'), 'clinic_a', 'patient_nia', NIA_EMAIL, 'alice'));
    });

    it('an already-linked file cannot be invited (rules and service)', async () => {
      const write = setDoc(doc(as('admin_1'), 'organizations/clinic_a/patient_invites/patient_linked'), {
        patientId: 'patient_linked', email: NIA_EMAIL, patientName: 'Nia Thomas', orgName: 'CarePlus Clinic',
        status: 'pending', createdAt: serverTimestamp(), createdBy: 'admin_1',
      });
      await assertFails(write);
      await assert.rejects(invitePatient(as('admin_1'), 'clinic_a', 'patient_linked', NIA_EMAIL, 'admin_1'), PatientInviteError);
    });

    it('admin cannot forge the name, the status, or an upper-case email', async () => {
      const base = {
        patientId: 'patient_nia', email: NIA_EMAIL, patientName: 'Nia Thomas', orgName: 'CarePlus Clinic',
        status: 'pending', createdAt: serverTimestamp(), createdBy: 'admin_1',
      };
      const ref = doc(as('admin_1'), INVITE_A);
      await assertFails(setDoc(ref, { ...base, patientName: 'Someone Else' }));
      await assertFails(setDoc(ref, { ...base, status: 'claimed' }));
      await assertFails(setDoc(ref, { ...base, email: 'Nia@Example.com' }));
      await assertSucceeds(setDoc(ref, base));
    });

    it('a claimed invite cannot be replaced or cancelled by the admin', async () => {
      await adminInvitesNia();
      await claimInvite(nia(), invite(), 'nia_uid', NIA_EMAIL);
      await assertFails(cancelPatientInvite(as('admin_1'), 'clinic_a', 'patient_nia'));
      await assertFails(
        setDoc(doc(as('admin_1'), INVITE_A), {
          patientId: 'patient_nia', email: 'other@example.com', patientName: 'Nia Thomas', orgName: 'CarePlus Clinic',
          status: 'pending', createdAt: serverTimestamp(), createdBy: 'admin_1',
        })
      );
    });

    it('nobody can delete an invite', async () => {
      await adminInvitesNia();
      await assertFails(deleteDoc(doc(as('admin_1'), INVITE_A)));
      await assertFails(deleteDoc(doc(nia(), INVITE_A)));
    });
  });
});
