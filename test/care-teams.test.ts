import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  addCareTeamMember,
  removeCareTeamMember,
  getCareTeam,
  CareTeamError,
} from '../src/services/careTeams';
import { getPatientChart } from '../src/services/firestore';

const PROJECT_ID = 'careplus-v2-care-teams-test';
const PATIENT = 'patient_new';
const TEAM = 'organizations/clinic_a/care_teams';

describe('Task 11: Admin builds a patient care team (service + rules, Firestore emulator)', () => {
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
      await setDoc(doc(db, 'users/admin_2'), { role: 'admin', orgId: 'clinic_a', displayName: 'Second Admin' });
      await setDoc(doc(db, 'users/admin_b'), { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
      await setDoc(doc(db, 'users/dr_smith'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Sarah Smith', seniority: 'senior' });
      await setDoc(doc(db, 'users/nurse_amy'), { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy Adams' });
      await setDoc(doc(db, 'users/dr_west'), { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Smith' });
      // A brand-new patient file with no care team, as Task 8 creates it
      await setDoc(doc(db, `organizations/clinic_a/patients/${PATIENT}`), {
        id: PATIENT, mrn: 'MRN-010', firstName: 'Nia', lastName: 'Thomas', dob: '1990-02-02', orgName: 'CarePlus Clinic',
      });
      await setDoc(doc(db, 'organizations/clinic_b/patients/patient_west'), {
        id: 'patient_west', mrn: 'MRN-001', firstName: 'Wes', lastName: 'Tan', dob: '1970-07-07', orgName: 'CarePlus West',
      });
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
    it('admin adds a clinician to a new patient: role and name come from the staff account', async () => {
      await assertSucceeds(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith'));
      const entry = await readAsOwner(`${TEAM}/${PATIENT}_dr_smith`);
      assert.equal(entry.status, 'active');
      assert.equal(entry.role, 'clinician');
      assert.equal(entry.displayName, 'Dr. Sarah Smith');
    });

    it('admin adds a nurse', async () => {
      await assertSucceeds(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'nurse_amy'));
      assert.equal((await readAsOwner(`${TEAM}/${PATIENT}_nurse_amy`)).role, 'nurse');
    });

    it('admin reads the whole team, active and removed', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'nurse_amy');
      await removeCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'nurse_amy');
      const team = await assertSucceeds(getCareTeam(as('admin_1'), 'clinic_a', PATIENT));
      assert.deepEqual(
        team.map((t) => `${t.userId}:${t.status}`).sort(),
        ['dr_smith:active', 'nurse_amy:removed']
      );
    });

    it('admin removes a member: marked removed with a date, not deleted', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await assertSucceeds(removeCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith'));
      const entry = await readAsOwner(`${TEAM}/${PATIENT}_dr_smith`);
      assert.equal(entry.status, 'removed');
      assert.equal(typeof entry.removedAt, 'string');
    });

    it('admin re-adds a removed member: same entry active again, removal date cleared', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await removeCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await assertSucceeds(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith'));
      const entry = await readAsOwner(`${TEAM}/${PATIENT}_dr_smith`);
      assert.equal(entry.status, 'active');
      assert.equal('removedAt' in entry, false);
    });

    it('the added clinician can open the new patient chart', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      const chart = await assertSucceeds(getPatientChart(as('dr_smith'), 'clinic_a', PATIENT, 'dr_smith'));
      assert.equal(chart.patient.mrn, 'MRN-010');
      assert.deepEqual(chart.careTeam.map((m) => m.userId), ['dr_smith']);
    });
  });

  describe('DENIED', () => {
    it('a clinician cannot open the chart before being added', async () => {
      await assertFails(getDoc(doc(as('dr_smith'), `organizations/clinic_a/patients/${PATIENT}`)));
    });

    it('a removed clinician loses chart access', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await removeCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await assertFails(getDoc(doc(as('dr_smith'), `organizations/clinic_a/patients/${PATIENT}`)));
    });

    it('admin still cannot open the chart after building the team', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await assertFails(getPatientChart(as('admin_1'), 'clinic_a', PATIENT, 'admin_1'));
    });

    it('another clinic admin adds to this team', async () => {
      await assertFails(addCareTeamMember(as('admin_b'), 'clinic_a', PATIENT, 'dr_smith'));
    });

    it('adding staff from another clinic', async () => {
      await assertFails(setDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_dr_west`), {
        patientId: PATIENT, userId: 'dr_west', displayName: 'Dr. West', role: 'clinician', status: 'active',
      }));
      await assert.rejects(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_west'));
    });

    it('adding an admin account to a team', async () => {
      await assertFails(setDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_admin_2`), {
        patientId: PATIENT, userId: 'admin_2', displayName: 'Second Admin', role: 'clinician', status: 'active',
      }));
      await assert.rejects(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'admin_2'), CareTeamError);
    });

    it('adding a patient account to a team', async () => {
      await assertFails(setDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_alice`), {
        patientId: PATIENT, userId: 'alice', displayName: 'Alice Smith', role: 'nurse', status: 'active',
      }));
      await assert.rejects(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'alice'));
    });

    it('adding someone to a patient of another clinic', async () => {
      await assertFails(setDoc(doc(as('admin_1'), `${TEAM}/patient_west_dr_smith`), {
        patientId: 'patient_west', userId: 'dr_smith', displayName: 'Dr. Sarah Smith', role: 'clinician', status: 'active',
      }));
      await assert.rejects(addCareTeamMember(as('admin_1'), 'clinic_a', 'patient_west', 'dr_smith'));
    });

    it('a nurse adds someone', async () => {
      await assertFails(addCareTeamMember(as('nurse_amy'), 'clinic_a', PATIENT, 'dr_smith'));
    });

    it('a forged role or name', async () => {
      await assertFails(setDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_nurse_amy`), {
        patientId: PATIENT, userId: 'nurse_amy', displayName: 'Nurse Amy Adams', role: 'clinician', status: 'active',
      }));
      await assertFails(setDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_dr_smith`), {
        patientId: PATIENT, userId: 'dr_smith', displayName: 'Dr. Chief Smith', role: 'clinician', status: 'active',
      }));
    });

    it('changing the role of an existing member', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'nurse_amy');
      await assertFails(updateDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_nurse_amy`), { role: 'clinician' }));
    });

    it('deleting a care team entry', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await assertFails(deleteDoc(doc(as('admin_1'), `${TEAM}/${PATIENT}_dr_smith`)));
    });

    it('adding someone who is already active is refused by the service', async () => {
      await addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith');
      await assert.rejects(addCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith'), /already on this care team/);
    });

    it('removing someone who is not active is refused by the service', async () => {
      await assert.rejects(removeCareTeamMember(as('admin_1'), 'clinic_a', PATIENT, 'dr_smith'), CareTeamError);
    });
  });
});
