import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteField } from 'firebase/firestore';
import {
  listOrgStaff,
  listOrgPatients,
  getActiveTeamMemberIds,
  updateStaffProfile,
} from '../src/services/directory';
import {
  SPECIALTIES,
  formatStaffName,
  sortStaff,
  staffInitials,
  validateStaffProfileUpdate,
  StaffProfileError,
} from '../src/services/staffProfile';
import type { UserRecord } from '../src/types';

const PROJECT_ID = 'careplus-v2-directory-test';

describe('Task 9: Clinician directory (service + rules, Firestore emulator)', () => {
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
      await setDoc(doc(db, 'organizations/clinic_a'), { name: 'Clinic A', firstAdminUid: 'admin_1', createdAt: '2026-01-01T00:00:00Z' });
      await setDoc(doc(db, 'organizations/clinic_b'), { name: 'Clinic B', firstAdminUid: 'admin_b', createdAt: '2026-01-01T00:00:00Z' });
      await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'Admin A' });
      await setDoc(doc(db, 'users/admin_2'), { role: 'admin', orgId: 'clinic_a', displayName: 'Admin A2' });
      await setDoc(doc(db, 'users/admin_b'), { role: 'admin', orgId: 'clinic_b', displayName: 'Admin B' });
      await setDoc(doc(db, 'users/dr_smith'), {
        role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Sarah Smith', specialty: 'Oncology', seniority: 'senior',
      });
      await setDoc(doc(db, 'users/dr_jones'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Michael Jones' });
      await setDoc(doc(db, 'users/nurse_amy'), { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy Adams' });
      await setDoc(doc(db, 'users/dr_west'), { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West', seniority: 'junior' });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Smith' });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_A'), {
        id: 'patient_A', mrn: 'MRN-001', firstName: 'Alice', lastName: 'Smith', dob: '1985-05-12', orgName: 'Clinic A', linkedUserId: 'alice',
      });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_B'), {
        id: 'patient_B', mrn: 'MRN-002', firstName: 'Bob', lastName: 'Johnson', dob: '1979-11-23', orgName: 'Clinic A',
      });
      const team = (patientId: string, userId: string, role: string, status = 'active') =>
        setDoc(doc(db, `organizations/clinic_a/care_teams/${patientId}_${userId}`), {
          patientId, userId, role, displayName: userId, status, createdAt: '2026-01-01T00:00:00Z',
        });
      await team('patient_A', 'dr_smith', 'clinician');
      await team('patient_A', 'nurse_amy', 'nurse');
      await team('patient_A', 'dr_jones', 'clinician', 'removed');
      await team('patient_B', 'dr_jones', 'clinician');
    });
  });

  const as = (uid: string) => testEnv.authenticatedContext(uid).firestore() as any;

  async function readAsOwner(path: string) {
    let data: any = null;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const snap = await getDoc(doc(ctx.firestore(), path));
      data = snap.exists() ? snap.data() : null;
    });
    return data;
  }

  describe('ALLOWED', () => {
    it('admin sets specialty and seniority on a clinician in their own org', async () => {
      await assertSucceeds(
        updateStaffProfile(as('admin_1'), { uid: 'dr_jones', role: 'clinician' }, { specialty: 'Haematology', seniority: 'junior' })
      );
      const u = await readAsOwner('users/dr_jones');
      assert.equal(u.specialty, 'Haematology');
      assert.equal(u.seniority, 'junior');
    });

    it('admin sets a nurse specialty', async () => {
      await assertSucceeds(
        updateStaffProfile(as('admin_1'), { uid: 'nurse_amy', role: 'nurse' }, { specialty: 'Oncology Nursing', seniority: null })
      );
      assert.equal((await readAsOwner('users/nurse_amy')).specialty, 'Oncology Nursing');
    });

    it('admin clears specialty and seniority', async () => {
      await assertSucceeds(
        updateStaffProfile(as('admin_1'), { uid: 'dr_smith', role: 'clinician' }, { specialty: null, seniority: null })
      );
      const u = await readAsOwner('users/dr_smith');
      assert.equal('specialty' in u, false);
      assert.equal('seniority' in u, false);
    });

    it('every specialty on the app list is accepted by the rules', async () => {
      for (const specialty of SPECIALTIES) {
        await assertSucceeds(
          updateStaffProfile(as('admin_1'), { uid: 'dr_jones', role: 'clinician' }, { specialty, seniority: 'intern' })
        );
        assert.equal((await readAsOwner('users/dr_jones')).specialty, specialty);
      }
    });

    it('admin creates a clinician with specialty and seniority', async () => {
      await assertSucceeds(setDoc(doc(as('admin_1'), 'users/dr_new'), {
        displayName: 'Dr. New', email: 'new@x.test', phone: '1', role: 'clinician', orgId: 'clinic_a',
        specialty: 'Surgery', seniority: 'intern',
      }));
    });

    it('admin changes a clinician to nurse and drops seniority in the same write', async () => {
      await assertSucceeds(updateDoc(doc(as('admin_1'), 'users/dr_smith'), { role: 'nurse', seniority: deleteField() }));
    });

    it('a clinician lists their org staff with specialty and seniority (no admins, no other org)', async () => {
      const staff = await assertSucceeds(listOrgStaff(as('dr_jones'), 'clinic_a'));
      assert.deepEqual(staff.map((s) => s.uid).sort(), ['dr_jones', 'dr_smith', 'nurse_amy']);
      const smith = staff.find((s) => s.uid === 'dr_smith')!;
      assert.equal(smith.specialty, 'Oncology');
      assert.equal(smith.seniority, 'senior');
    });

    it('a nurse lists their org staff', async () => {
      await assertSucceeds(listOrgStaff(as('nurse_amy'), 'clinic_a'));
    });

    it('admin lists org patients and filters by any patient team', async () => {
      const patients = await assertSucceeds(listOrgPatients(as('admin_1'), 'clinic_a'));
      assert.deepEqual(patients.map((p) => p.id).sort(), ['patient_A', 'patient_B']);
      assert.deepEqual(await getActiveTeamMemberIds(as('admin_1'), 'clinic_a', 'patient_B'), ['dr_jones']);
    });

    it('a clinician filters by the team of their own patient (active members only)', async () => {
      const ids = await assertSucceeds(getActiveTeamMemberIds(as('dr_smith'), 'clinic_a', 'patient_A'));
      assert.deepEqual(ids.sort(), ['dr_smith', 'nurse_amy']);
    });

    it('a clinician with a seniority can still change their own name and phone', async () => {
      await assertSucceeds(updateDoc(doc(as('dr_smith'), 'users/dr_smith'), { displayName: 'Dr. S. Smith', phone: '2' }));
    });
  });

  describe('DENIED', () => {
    it('clinician sets their own seniority', async () => {
      await assertFails(updateDoc(doc(as('dr_jones'), 'users/dr_jones'), { seniority: 'senior' }));
    });

    it('a senior clinician changes their own seniority', async () => {
      await assertFails(updateDoc(doc(as('dr_smith'), 'users/dr_smith'), { seniority: 'junior' }));
    });

    it('clinician sets their own specialty', async () => {
      await assertFails(updateDoc(doc(as('dr_jones'), 'users/dr_jones'), { specialty: 'Oncology' }));
    });

    it('clinician sets another clinician seniority', async () => {
      await assertFails(updateDoc(doc(as('dr_smith'), 'users/dr_jones'), { seniority: 'intern' }));
    });

    it('nurse sets a clinician specialty', async () => {
      await assertFails(updateDoc(doc(as('nurse_amy'), 'users/dr_jones'), { specialty: 'Surgery' }));
    });

    it('admin of another org sets a clinician profile', async () => {
      await assertFails(updateDoc(doc(as('admin_b'), 'users/dr_jones'), { specialty: 'Surgery', seniority: 'senior' }));
    });

    it('admin sets seniority on a nurse', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), 'users/nurse_amy'), { seniority: 'senior' }));
    });

    it('admin sets specialty or seniority on another admin', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), 'users/admin_2'), { specialty: 'Oncology' }));
      await assertFails(updateDoc(doc(as('admin_1'), 'users/admin_2'), { seniority: 'senior' }));
    });

    it('admin sets a seniority value that does not exist', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), 'users/dr_jones'), { seniority: 'consultant' }));
    });

    it('admin sets a specialty that is not on the list', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), 'users/dr_jones'), { specialty: 'Dentistry' }));
    });

    it('admin changes a clinician to nurse but keeps the seniority', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), 'users/dr_smith'), { role: 'nurse' }));
    });

    it('admin creates a nurse with a seniority', async () => {
      await assertFails(setDoc(doc(as('admin_1'), 'users/nurse_new'), {
        displayName: 'Nurse New', email: 'n@x.test', phone: '1', role: 'nurse', orgId: 'clinic_a', seniority: 'junior',
      }));
    });

    it('admin creates a clinician with a specialty not on the list', async () => {
      await assertFails(setDoc(doc(as('admin_1'), 'users/dr_bad'), {
        displayName: 'Dr. Bad', email: 'b@x.test', phone: '1', role: 'clinician', orgId: 'clinic_a', specialty: 'Astrology',
      }));
    });

    it('a patient lists staff', async () => {
      await assertFails(listOrgStaff(as('alice'), 'clinic_a'));
    });

    it('a clinician lists staff of another org', async () => {
      await assertFails(listOrgStaff(as('dr_smith'), 'clinic_b'));
    });

    it('a clinician lists every patient file in the org', async () => {
      await assertFails(listOrgPatients(as('dr_smith'), 'clinic_a'));
    });

    it('a clinician filters by the team of a patient they are not on', async () => {
      await assertFails(getActiveTeamMemberIds(as('dr_smith'), 'clinic_a', 'patient_B'));
    });

    it('a removed team member filters by that team', async () => {
      // dr_jones is removed from patient_A's team
      await assertFails(getActiveTeamMemberIds(as('dr_jones'), 'clinic_a', 'patient_A'));
    });

    it('client check refuses seniority on a nurse before anything is sent', () => {
      assert.throws(
        () => validateStaffProfileUpdate('nurse', { specialty: null, seniority: 'senior' }),
        StaffProfileError
      );
      assert.throws(
        () => validateStaffProfileUpdate('admin', { specialty: 'Oncology', seniority: null }),
        StaffProfileError
      );
    });
  });
});

describe('Task 9: Staff name format and directory sorting', () => {
  const user = (displayName: string, role: UserRecord['role'], extra: Partial<UserRecord> = {}): UserRecord => ({
    uid: displayName, displayName, role, ...extra,
  });

  it('adds (S), (J), (I) after a clinician name from the seniority field', () => {
    assert.equal(formatStaffName(user('Dr. A', 'clinician', { seniority: 'senior' })), 'Dr. A (S)');
    assert.equal(formatStaffName(user('Dr. B', 'clinician', { seniority: 'junior' })), 'Dr. B (J)');
    assert.equal(formatStaffName(user('Dr. C', 'clinician', { seniority: 'intern' })), 'Dr. C (I)');
  });

  it('shows no suffix for a clinician without seniority, a nurse, an admin or a patient', () => {
    assert.equal(formatStaffName(user('Dr. D', 'clinician')), 'Dr. D');
    assert.equal(formatStaffName(user('Nurse E', 'nurse', { seniority: 'senior' })), 'Nurse E');
    assert.equal(formatStaffName(user('Admin F', 'admin')), 'Admin F');
    assert.equal(formatStaffName(user('Pat G', 'patient')), 'Pat G');
  });

  it('sorts by seniority: senior, junior, intern, unset clinicians, then nurses', () => {
    const staff = [
      user('Nurse Z', 'nurse'),
      user('Dr. Unset', 'clinician'),
      user('Dr. Intern', 'clinician', { seniority: 'intern' }),
      user('Dr. Senior', 'clinician', { seniority: 'senior' }),
      user('Dr. Junior', 'clinician', { seniority: 'junior' }),
    ];
    assert.deepEqual(
      sortStaff(staff, 'seniority').map((s) => s.displayName),
      ['Dr. Senior', 'Dr. Junior', 'Dr. Intern', 'Dr. Unset', 'Nurse Z']
    );
  });

  it('sorts by specialty A-Z with unset last, ties by name', () => {
    const staff = [
      user('Dr. B', 'clinician', { specialty: 'Surgery' }),
      user('Dr. C', 'clinician'),
      user('Dr. A', 'clinician', { specialty: 'Oncology' }),
      user('Dr. 0', 'clinician', { specialty: 'Oncology' }),
    ];
    assert.deepEqual(sortStaff(staff, 'specialty').map((s) => s.displayName), ['Dr. 0', 'Dr. A', 'Dr. B', 'Dr. C']);
  });

  it('makes photo-placeholder initials without titles', () => {
    assert.equal(staffInitials('Dr. Sarah Smith'), 'SS');
    assert.equal(staffInitials('Nurse Amy Adams'), 'AA');
    assert.equal(staffInitials('Cher'), 'C');
  });
});
