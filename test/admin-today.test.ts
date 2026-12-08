import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, Timestamp } from 'firebase/firestore';
import { getAdminWorkQueue, getPatientVitals } from '../src/services/firestore';
import { listMessages } from '../src/services/messages';
import { listOrgPatients } from '../src/services/directory';

const PROJECT_ID = 'careplus-v2-admin-today-test';
const NOW = new Date('2026-12-08T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const A = 'organizations/clinic_a';

describe('Task 15: admin Today work queue (service + rules, Firestore emulator)', () => {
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
      const patient = (org: string, id: string, first: string, created: string, extra: object = {}) =>
        setDoc(doc(db, `organizations/${org}/patients/${id}`), {
          id, mrn: `MRN-${id}`, firstName: first, lastName: 'Test', dob: '1980-01-01', orgName: 'X', createdAt: created, ...extra,
        });
      const member = (pid: string, uid: string, role: string, status = 'active') =>
        setDoc(doc(db, `${A}/care_teams/${pid}_${uid}`), { patientId: pid, userId: uid, role, displayName: uid, status, createdAt: '2026-01-01T00:00:00Z' });
      const invite = (pid: string, status: string, daysAgo: number) =>
        setDoc(doc(db, `${A}/patient_invites/${pid}`), {
          patientId: pid, email: `${pid}@careplus.test`, patientName: `${pid} Test`, orgName: 'X', status,
          createdAt: Timestamp.fromDate(new Date(NOW.getTime() - daysAgo * DAY)), createdBy: 'admin_1',
        });

      await setDoc(doc(db, A), { name: 'CarePlus Clinic', firstAdminUid: 'admin_1' });
      await setDoc(doc(db, 'organizations/clinic_b'), { name: 'CarePlus West', firstAdminUid: 'admin_b' });
      await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await setDoc(doc(db, 'users/admin_b'), { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
      await setDoc(doc(db, 'users/dr_smith'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Smith' });
      await setDoc(doc(db, 'users/nurse_amy'), { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy' });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Test' });

      await patient('clinic_a', 'p_linked', 'Alice', '2026-01-01T00:00:00Z', { linkedUserId: 'alice' });
      await patient('clinic_a', 'p_old_invite', 'Bob', '2026-01-02T00:00:00Z');
      await patient('clinic_a', 'p_bare', 'Carol', '2026-01-03T00:00:00Z');
      await patient('clinic_a', 'p_new_invite', 'Eve', '2026-01-04T00:00:00Z');
      await patient('clinic_a', 'p_cancelled', 'Dan', '2026-01-05T00:00:00Z');
      await patient('clinic_b', 'p_west', 'Wes', '2026-01-01T00:00:00Z');

      await member('p_linked', 'dr_smith', 'clinician');
      await member('p_old_invite', 'dr_smith', 'clinician');
      await member('p_new_invite', 'nurse_amy', 'nurse');
      await member('p_cancelled', 'dr_smith', 'clinician', 'removed');

      await invite('p_old_invite', 'pending', 10);
      await invite('p_new_invite', 'pending', 2);
      await invite('p_cancelled', 'cancelled', 20);

      await setDoc(doc(db, `${A}/patients/p_linked/vitals/v1`), { recordedAt: Timestamp.fromDate(NOW), heartRate: 80 });
    });
  });

  const as = (uid: string) => testEnv.authenticatedContext(uid).firestore() as any;
  const ids = (items: { patientId: string }[]) => items.map((i) => i.patientId);

  describe('ALLOWED', () => {
    it('admin gets pending invites, oldest first, with days waiting and overdue after 7 days', async () => {
      const q = await assertSucceeds(getAdminWorkQueue(as('admin_1'), 'clinic_a', NOW));
      assert.deepEqual(
        q.invitesWaiting.map((i) => `${i.patientId}:${i.daysWaiting}:${i.overdue}`),
        ['p_old_invite:10:true', 'p_new_invite:2:false']
      );
      assert.equal(q.invitesWaiting[0].patientName, 'Bob Test');
    });

    it('admin gets files with no active care team (a removed member does not count)', async () => {
      const q = await getAdminWorkQueue(as('admin_1'), 'clinic_a', NOW);
      assert.deepEqual(ids(q.noCareTeam), ['p_bare', 'p_cancelled']);
    });

    it('admin gets unlinked files with no pending invite (a cancelled invite does not count)', async () => {
      const q = await getAdminWorkQueue(as('admin_1'), 'clinic_a', NOW);
      assert.deepEqual(ids(q.notInvited), ['p_bare', 'p_cancelled']);
    });

    it('the queue holds names only, no clinical or contact data', async () => {
      const q = await getAdminWorkQueue(as('admin_1'), 'clinic_a', NOW);
      for (const item of [...q.invitesWaiting, ...q.noCareTeam, ...q.notInvited]) {
        assert.deepEqual(Object.keys(item).filter((k) => !['patientId', 'patientName', 'daysWaiting', 'overdue'].includes(k)), []);
      }
    });

    it("another org's admin sees only their own org", async () => {
      const q = await assertSucceeds(getAdminWorkQueue(as('admin_b'), 'clinic_b', NOW));
      assert.deepEqual(ids(q.noCareTeam), ['p_west']);
      assert.deepEqual(q.invitesWaiting, []);
    });
  });

  describe('DENIED', () => {
    it("admin cannot build another organisation's queue", async () => {
      await assertFails(getAdminWorkQueue(as('admin_b'), 'clinic_a', NOW));
    });

    it('clinician cannot build the queue', async () => {
      await assertFails(getAdminWorkQueue(as('dr_smith'), 'clinic_a', NOW));
    });

    it('nurse cannot build the queue', async () => {
      await assertFails(getAdminWorkQueue(as('nurse_amy'), 'clinic_a', NOW));
    });

    it('patient cannot build the queue', async () => {
      await assertFails(getAdminWorkQueue(as('alice'), 'clinic_a', NOW));
    });

    it('signed-out user cannot build the queue', async () => {
      await assertFails(getAdminWorkQueue(testEnv.unauthenticatedContext().firestore() as any, 'clinic_a', NOW));
    });

    for (const uid of ['dr_smith', 'nurse_amy', 'alice', 'admin_b']) {
      it(`${uid} cannot list clinic_a's patient files (the queue's file list)`, async () => {
        await assertFails(listOrgPatients(as(uid), 'clinic_a'));
      });
    }

    it('admin still cannot read chart vitals', async () => {
      await assertFails(getPatientVitals(as('admin_1'), 'clinic_a', 'p_linked'));
    });

    it('admin still cannot read care team messages', async () => {
      await assertFails(listMessages(as('admin_1'), 'clinic_a', 'p_linked'));
    });
  });
});
