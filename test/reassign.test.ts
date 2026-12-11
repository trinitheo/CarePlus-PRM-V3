import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { previewReassign, reassignPatients, startCover } from '../src/services/careTeams';
import { getPatientVitals } from '../src/services/firestore';

const PROJECT_ID = 'careplus-v2-reassign-test';
const A = 'organizations/clinic_a';
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const NAMES: Record<string, string> = { dr_lee: 'Dr. Lee', dr_patel: 'Dr. Patel', nurse_amy: 'Nurse Amy' };

describe('Task 16b: permanent reassignment (service + rules, Firestore emulator)', () => {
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

  const entry = (pid: string, uid: string, role: string) => ({
    patientId: pid, userId: uid, role, displayName: NAMES[uid], status: 'active', createdAt: '2026-01-01T00:00:00Z',
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, A), { name: 'CarePlus Clinic', firstAdminUid: 'admin_1' });
      await setDoc(doc(db, 'organizations/clinic_b'), { name: 'CarePlus West', firstAdminUid: 'admin_b' });
      await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await setDoc(doc(db, 'users/admin_b'), { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
      await setDoc(doc(db, 'users/dr_lee'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Lee' });
      await setDoc(doc(db, 'users/dr_patel'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Patel' });
      await setDoc(doc(db, 'users/nurse_amy'), { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy' });
      await setDoc(doc(db, 'users/dr_west'), { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Test' });
      for (const [i, pid] of ['p1', 'p2', 'p3', 'p4'].entries()) {
        await setDoc(doc(db, `${A}/patients/${pid}`), {
          id: pid, mrn: `MRN-${pid}`, firstName: `Pat${i + 1}`, lastName: 'Test', dob: '1980-01-01', orgName: 'CarePlus Clinic',
        });
        await setDoc(doc(db, `${A}/patients/${pid}/vitals/v1`), { recordedAt: Timestamp.now(), heartRate: 80 });
      }
      // Dr Lee: p1, p2, p3. Dr Patel: p3 (already) and p4.
      for (const pid of ['p1', 'p2', 'p3']) await setDoc(doc(db, `${A}/care_teams/${pid}_dr_lee`), entry(pid, 'dr_lee', 'clinician'));
      for (const pid of ['p3', 'p4']) await setDoc(doc(db, `${A}/care_teams/${pid}_dr_patel`), entry(pid, 'dr_patel', 'clinician'));
    });
  });

  const as = (uid: string) => testEnv.authenticatedContext(uid).firestore() as any;
  const raw = async (path: string) => {
    let data: any = null;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const s = await getDoc(doc(ctx.firestore(), path));
      data = s.exists() ? s.data() : null;
    });
    return data;
  };
  const cover = (staffUid: string, coverUid: string, offset = -MIN) =>
    startCover(as('admin_1'), 'clinic_a', 'admin_1', {
      staffUid, coverUid, startsAt: new Date(Date.now() + offset), endsAt: new Date(Date.now() + offset + 5 * DAY),
    });

  describe('ALLOWED (admin)', () => {
    it('preview: p1 and p2 move, p3 is already on the new team', async () => {
      const p = await assertSucceeds(previewReassign(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel'));
      assert.deepEqual(p.patients.map((x) => x.patientId), ['p1', 'p2']);
      assert.deepEqual(p.alreadyOnTeam.map((x) => x.patientId), ['p3']);
      assert.deepEqual(p.coversToEnd, []);
    });

    it('move: the new person is a regular member of all three, the old one removed', async () => {
      const r = await assertSucceeds(reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel'));
      assert.equal(r.moved, 3);
      for (const pid of ['p1', 'p2', 'p3']) {
        const to = await raw(`${A}/care_teams/${pid}_dr_patel`);
        assert.equal(to.status, 'active');
        assert.equal('coverFor' in to, false);
        const from = await raw(`${A}/care_teams/${pid}_dr_lee`);
        assert.equal(from.status, 'removed');
        assert.equal(typeof from.removedAt, 'string');
      }
    });

    it('after the move: new person opens the charts, old person is refused', async () => {
      await reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel');
      await assertSucceeds(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
      for (const pid of ['p1', 'p2', 'p3']) await assertFails(getPatientVitals(as('dr_lee'), 'clinic_a', pid));
    });

    it('cover while the old person is away ends, and the cover person loses access', async () => {
      await cover('dr_lee', 'nurse_amy');
      const p = await previewReassign(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel');
      assert.deepEqual(p.coversToEnd.map((a) => a.coverName), ['Nurse Amy']);
      const r = await reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel');
      assert.equal(r.coversEnded, 1);
      assert.equal((await raw(`${A}/care_teams/p1_nurse_amy`)).status, 'removed');
      await assertFails(getPatientVitals(as('nurse_amy'), 'clinic_a', 'p1'));
    });

    it('cover the old person was giving ends too', async () => {
      await cover('dr_patel', 'dr_lee'); // Dr Lee covers Dr Patel's p4
      await assertSucceeds(getPatientVitals(as('dr_lee'), 'clinic_a', 'p4'));
      await reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'nurse_amy');
      assert.equal((await raw(`${A}/care_teams/p4_dr_lee`)).status, 'removed');
      await assertFails(getPatientVitals(as('dr_lee'), 'clinic_a', 'p4'));
    });

    it('a cover that has not started is cancelled, not ended', async () => {
      const r = await cover('dr_lee', 'nurse_amy', DAY);
      await reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel');
      assert.equal((await raw(`${A}/staff_absences/${r.absenceId}`)).status, 'cancelled');
    });

    it('if the new person was covering, their cover becomes a permanent membership', async () => {
      await cover('dr_lee', 'nurse_amy');
      await reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'nurse_amy');
      const e = await raw(`${A}/care_teams/p1_nurse_amy`);
      assert.equal(e.status, 'active');
      assert.equal('coverFor' in e || 'endsAt' in e, false);
      await assertSucceeds(getPatientVitals(as('nurse_amy'), 'clinic_a', 'p1'));
    });
  });

  describe('DENIED', () => {
    for (const uid of ['dr_lee', 'dr_patel', 'nurse_amy', 'alice', 'admin_b']) {
      it(`${uid} cannot reassign clinic_a's patients, and nothing changes`, async () => {
        await assertFails(reassignPatients(as(uid), 'clinic_a', 'dr_lee', 'dr_patel'));
        for (const pid of ['p1', 'p2', 'p3']) assert.equal((await raw(`${A}/care_teams/${pid}_dr_lee`)).status, 'active');
        assert.equal(await raw(`${A}/care_teams/p1_dr_patel`), null);
      });
    }

    it('writing directly: a nurse not on the team cannot remove Dr Lee from p1', async () => {
      await assertFails(updateDoc(doc(as('nurse_amy'), `${A}/care_teams/p1_dr_lee`), { status: 'removed', removedAt: '2026-12-12T00:00:00Z' }));
    });

    it('writing directly: someone not on the team cannot add themselves to p1', async () => {
      await assertFails(setDoc(doc(as('dr_patel'), `${A}/care_teams/p1_dr_patel`), entry('p1', 'dr_patel', 'clinician')));
    });

    it('admin cannot move patients to someone at another clinic', async () => {
      await assertFails(reassignPatients(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_west'));
      // Rules check too: a direct write of that entry is refused
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_dr_west`), {
        patientId: 'p1', userId: 'dr_west', role: 'clinician', displayName: 'Dr. West', status: 'active', createdAt: '2026-01-01T00:00:00Z',
      }));
    });

    it("admin of another clinic cannot even preview clinic_a's lists", async () => {
      await assertFails(previewReassign(as('admin_b'), 'clinic_a', 'dr_lee', 'dr_patel'));
    });
  });
});
