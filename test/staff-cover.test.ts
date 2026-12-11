import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import {
  addCareTeamMember,
  changeCoverEnd,
  listAbsences,
  previewCover,
  startCover,
} from '../src/services/careTeams';
import { getMyCareTeams, getPatientVitals, getStaffPatients } from '../src/services/firestore';
import { listMessages, postMessage } from '../src/services/messages';

const PROJECT_ID = 'careplus-v2-staff-cover-test';
const A = 'organizations/clinic_a';
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const PATIENTS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];

describe('Task 16a: absence cover (service + rules, Firestore emulator)', () => {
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

  const entry = (pid: string, uid: string, role: string, extra: object = {}) => ({
    patientId: pid, userId: uid, role, displayName: NAMES[uid], status: 'active', createdAt: '2026-01-01T00:00:00Z', ...extra,
  });
  const NAMES: Record<string, string> = {
    dr_lee: 'Dr. Lee', dr_patel: 'Dr. Patel', nurse_amy: 'Nurse Amy', dr_west: 'Dr. West',
  };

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
      for (const [i, pid] of PATIENTS.entries()) {
        await setDoc(doc(db, `${A}/patients/${pid}`), {
          id: pid, mrn: `MRN-${pid}`, firstName: `Pat${i + 1}`, lastName: 'Test', dob: '1980-01-01', orgName: 'CarePlus Clinic',
          ...(pid === 'p1' ? { linkedUserId: 'alice' } : {}),
        });
        await setDoc(doc(db, `${A}/care_teams/${pid}_dr_lee`), entry(pid, 'dr_lee', 'clinician'));
      }
      // Dr Patel already cares for p7, so cover skips it
      await setDoc(doc(db, `${A}/care_teams/p7_dr_patel`), entry('p7', 'dr_patel', 'clinician'));
      // p8 has no Dr Lee: nurse_amy only
      await setDoc(doc(db, `${A}/patients/p8`), { id: 'p8', mrn: 'MRN-p8', firstName: 'Pat8', lastName: 'Test', dob: '1980-01-01', orgName: 'CarePlus Clinic' });
      await setDoc(doc(db, `${A}/care_teams/p8_nurse_amy`), entry('p8', 'nurse_amy', 'nurse'));
      await setDoc(doc(db, `${A}/patients/p1/vitals/v1`), { recordedAt: Timestamp.now(), heartRate: 80 });
    });
  });

  const as = (uid: string) => testEnv.authenticatedContext(uid).firestore() as any;
  const now = () => new Date();
  const start = (offsetMs: number, lengthMs: number, cover = 'dr_patel', db = as('admin_1')) =>
    startCover(db, 'clinic_a', 'admin_1', {
      staffUid: 'dr_lee', coverUid: cover,
      startsAt: new Date(Date.now() + offsetMs), endsAt: new Date(Date.now() + offsetMs + lengthMs),
    });
  const raw = async (path: string) => {
    let data: any = null;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const s = await getDoc(doc(ctx.firestore(), path));
      data = s.exists() ? s.data() : null;
    });
    return data;
  };
  /** A finished cover, written directly (emulator time cannot be moved). */
  const seedPastCover = async () =>
    testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const startsAt = Timestamp.fromMillis(Date.now() - 10 * DAY);
      const endsAt = Timestamp.fromMillis(Date.now() - 3 * DAY);
      await setDoc(doc(db, `${A}/staff_absences/past`), {
        staffUid: 'dr_lee', staffName: 'Dr. Lee', coverUid: 'dr_patel', coverName: 'Dr. Patel',
        startsAt, endsAt, status: 'active', createdAt: startsAt, createdBy: 'admin_1',
      });
      await setDoc(doc(db, `${A}/care_teams/p1_dr_patel`), entry('p1', 'dr_patel', 'clinician', {
        coverFor: 'dr_lee', coverForName: 'Dr. Lee', absenceId: 'past', startsAt, endsAt,
      }));
    });
  /** Patient ids from a staff list; every row must have loaded. */
  const loaded = (list: Awaited<ReturnType<typeof getStaffPatients>>) =>
    list.map((r) => (r.status === 'fulfilled' ? r.value.patient.id : `failed:${r.patientId}`)).sort();
  const author = { uid: 'dr_patel', displayName: 'Dr. Patel', role: 'clinician' as const };

  describe('ALLOWED', () => {
    it('admin previews: 6 of Dr Lee\'s patients, p7 skipped (already on the team)', async () => {
      const p = await assertSucceeds(previewCover(as('admin_1'), 'clinic_a', 'dr_lee', 'dr_patel'));
      assert.deepEqual(p.patients.map((x) => x.patientId), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
      assert.deepEqual(p.skipped.map((x) => x.patientId), ['p7']);
      assert.equal(p.patients[0].patientName, 'Pat1 Test');
    });

    it('admin starts cover: absence recorded, 6 cover entries written in chunks, same window', async () => {
      const r = await assertSucceeds(start(-MIN, 5 * DAY));
      assert.equal(r.covered, 6);
      const absence = await raw(`${A}/staff_absences/${r.absenceId}`);
      assert.equal(absence.status, 'active');
      assert.equal(absence.coverName, 'Dr. Patel');
      for (const pid of ['p1', 'p6']) {
        const e = await raw(`${A}/care_teams/${pid}_dr_patel`);
        assert.equal(e.coverFor, 'dr_lee');
        assert.equal(e.absenceId, r.absenceId);
        assert.ok(e.endsAt.isEqual(absence.endsAt));
      }
      assert.equal((await raw(`${A}/care_teams/p7_dr_patel`)).coverFor, undefined);
    });

    it('during cover, the cover person reads the chart and messages, and posts', async () => {
      await start(-MIN, 5 * DAY);
      await assertSucceeds(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
      await assertSucceeds(listMessages(as('dr_patel'), 'clinic_a', 'p1'));
      await assertSucceeds(postMessage(as('dr_patel'), { orgId: 'clinic_a', patientId: 'p1', author, body: 'Covering this week.', mentionUids: [] }));
    });

    it("during cover, the covered patients are on the cover person's list", async () => {
      await start(-MIN, 5 * DAY);
      const list = await getStaffPatients(as('dr_patel'), 'clinic_a', 'dr_patel');
      assert.deepEqual(loaded(list).sort(), PATIENTS);
    });

    it('the patient sees who is covering, for whom, and until when', async () => {
      const r = await start(-MIN, 5 * DAY);
      const teams = await assertSucceeds(getMyCareTeams(as('alice'), 'alice'));
      const patel = teams[0].members.find((m) => m.userId === 'dr_patel')!;
      assert.equal(patel.coverForName, 'Dr. Lee');
      assert.equal(patel.endsAt, (await listAbsences(as('admin_1'), 'clinic_a')).find((a) => a.id === r.absenceId)!.endsAt);
    });

    it('the person who is away keeps their access', async () => {
      await start(-MIN, 5 * DAY);
      await assertSucceeds(getPatientVitals(as('dr_lee'), 'clinic_a', 'p1'));
    });

    it('admin extends: absence and every cover entry get the new end', async () => {
      const r = await start(-MIN, 2 * DAY);
      const newEnd = new Date(Date.now() + 9 * DAY);
      await assertSucceeds(changeCoverEnd(as('admin_1'), 'clinic_a', r.absenceId, { kind: 'extend', endsAt: newEnd }));
      assert.equal((await raw(`${A}/staff_absences/${r.absenceId}`)).endsAt.toMillis(), newEnd.getTime());
      assert.equal((await raw(`${A}/care_teams/p5_dr_patel`)).endsAt.toMillis(), newEnd.getTime());
      await assertSucceeds(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
    });

    it('admin ends cover now: absence ended, entries removed, access gone', async () => {
      const r = await start(-MIN, 5 * DAY);
      await assertSucceeds(changeCoverEnd(as('admin_1'), 'clinic_a', r.absenceId, { kind: 'end' }));
      assert.equal((await raw(`${A}/staff_absences/${r.absenceId}`)).status, 'ended');
      assert.equal((await raw(`${A}/care_teams/p6_dr_patel`)).status, 'removed');
      await assertFails(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
      // The regular membership on p7 is untouched
      assert.equal((await raw(`${A}/care_teams/p7_dr_patel`)).status, 'active');
    });

    it('admin cancels a cover that has not started', async () => {
      const r = await start(DAY, 5 * DAY);
      await assertSucceeds(changeCoverEnd(as('admin_1'), 'clinic_a', r.absenceId, { kind: 'cancel' }));
      assert.equal((await raw(`${A}/staff_absences/${r.absenceId}`)).status, 'cancelled');
      assert.equal((await raw(`${A}/care_teams/p1_dr_patel`)).status, 'removed');
    });

    it('admin adds a former cover person as a regular member: cover fields cleared', async () => {
      await seedPastCover();
      await assertSucceeds(addCareTeamMember(as('admin_1'), 'clinic_a', 'p1', 'dr_patel'));
      const e = await raw(`${A}/care_teams/p1_dr_patel`);
      assert.equal(e.status, 'active');
      assert.equal('coverFor' in e || 'endsAt' in e, false);
      await assertSucceeds(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
    });

    it('admin lists absences', async () => {
      await start(-MIN, 5 * DAY);
      const list = await assertSucceeds(listAbsences(as('admin_1'), 'clinic_a'));
      assert.equal(list.length, 1);
      assert.equal(list[0].staffName, 'Dr. Lee');
    });
  });

  describe('DENIED: access outside the cover window', () => {
    it('before cover starts: no chart, no messages, not on their list', async () => {
      await start(DAY, 5 * DAY);
      await assertFails(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
      await assertFails(listMessages(as('dr_patel'), 'clinic_a', 'p1'));
      const list = await getStaffPatients(as('dr_patel'), 'clinic_a', 'dr_patel');
      assert.deepEqual(loaded(list), ['p7']);
    });

    it('after cover ends: no chart, no messages, cannot post, hidden from the patient', async () => {
      await seedPastCover();
      await assertFails(getPatientVitals(as('dr_patel'), 'clinic_a', 'p1'));
      await assertFails(listMessages(as('dr_patel'), 'clinic_a', 'p1'));
      await assertFails(postMessage(as('dr_patel'), { orgId: 'clinic_a', patientId: 'p1', author, body: 'Still here?', mentionUids: [] }));
      const teams = await getMyCareTeams(as('alice'), 'alice');
      assert.equal(teams[0].members.some((m) => m.userId === 'dr_patel'), false);
    });
  });

  describe('DENIED: who can arrange cover', () => {
    for (const uid of ['dr_lee', 'dr_patel', 'nurse_amy', 'alice', 'admin_b']) {
      it(`${uid} cannot start cover in clinic_a`, async () => {
        await assertFails(start(-MIN, DAY, 'dr_patel', as(uid)));
      });
    }

    it('a clinician on the team cannot extend a cover entry', async () => {
      const r = await start(-MIN, DAY);
      await assertFails(updateDoc(doc(as('dr_lee'), `${A}/care_teams/p1_dr_patel`), { endsAt: Timestamp.fromMillis(Date.now() + 30 * DAY) }));
      await assertFails(updateDoc(doc(as('dr_lee'), `${A}/staff_absences/${r.absenceId}`), { endsAt: Timestamp.fromMillis(Date.now() + 30 * DAY) }));
    });

    for (const uid of ['dr_lee', 'dr_patel', 'nurse_amy', 'alice', 'admin_b']) {
      it(`${uid} cannot read clinic_a's absences`, async () => {
        await start(-MIN, DAY);
        await assertFails(getDocs(collection(as(uid), `${A}/staff_absences`)));
      });
    }
  });

  describe('DENIED: invalid cover (admin)', () => {
    const absence = async (extra: object = {}) => {
      const startsAt = Timestamp.fromMillis(Date.now() - MIN);
      const endsAt = Timestamp.fromMillis(Date.now() + 5 * DAY);
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `${A}/staff_absences/abs1`), {
          staffUid: 'dr_lee', staffName: 'Dr. Lee', coverUid: 'dr_patel', coverName: 'Dr. Patel',
          startsAt, endsAt, status: 'active', createdAt: startsAt, createdBy: 'admin_1', ...extra,
        });
      });
      return { startsAt, endsAt };
    };
    const coverEntry = (pid: string, w: { startsAt: Timestamp; endsAt: Timestamp }, extra: object = {}) =>
      entry(pid, 'dr_patel', 'clinician', { coverFor: 'dr_lee', coverForName: 'Dr. Lee', absenceId: 'abs1', ...w, ...extra });

    it('valid control: the admin can write a matching cover entry', async () => {
      const w = await absence();
      await assertSucceeds(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_dr_patel`), coverEntry('p1', w)));
    });

    it('a clinician on the team cannot write that same valid cover entry', async () => {
      const w = await absence();
      await assertFails(setDoc(doc(as('dr_lee'), `${A}/care_teams/p1_dr_patel`), coverEntry('p1', w)));
    });

    it('cover for someone not on that patient\'s team', async () => {
      const w = await absence();
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p8_dr_patel`), coverEntry('p8', w)));
    });

    it('cover entry whose window differs from its absence', async () => {
      const w = await absence();
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_dr_patel`),
        coverEntry('p1', { startsAt: w.startsAt, endsAt: Timestamp.fromMillis(w.endsAt.toMillis() + 30 * DAY) })));
    });

    it('cover entry for a different person than its absence names', async () => {
      const w = await absence();
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_nurse_amy`),
        entry('p1', 'nurse_amy', 'nurse', { coverFor: 'dr_lee', coverForName: 'Dr. Lee', absenceId: 'abs1', ...w })));
    });

    it('cover entry with no absence record', async () => {
      const w = await absence();
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_dr_patel`), coverEntry('p1', w, { absenceId: 'missing' })));
    });

    it('cover of a cover (the absent person is only covering that patient)', async () => {
      await seedPastCover(); // p1_dr_patel is a cover entry
      const startsAt = Timestamp.fromMillis(Date.now() - MIN);
      const endsAt = Timestamp.fromMillis(Date.now() + DAY);
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `${A}/staff_absences/abs2`), {
          staffUid: 'dr_patel', staffName: 'Dr. Patel', coverUid: 'nurse_amy', coverName: 'Nurse Amy',
          startsAt, endsAt, status: 'active', createdAt: startsAt, createdBy: 'admin_1',
        });
      });
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_nurse_amy`),
        entry('p1', 'nurse_amy', 'nurse', { coverFor: 'dr_patel', coverForName: 'Dr. Patel', absenceId: 'abs2', startsAt, endsAt })));
    });

    it('cover entry that has already ended', async () => {
      await absence({ startsAt: Timestamp.fromMillis(Date.now() - 5 * DAY), endsAt: Timestamp.fromMillis(Date.now() - DAY) });
      const a = await raw(`${A}/staff_absences/abs1`);
      await assertFails(setDoc(doc(as('admin_1'), `${A}/care_teams/p1_dr_patel`), coverEntry('p1', { startsAt: a.startsAt, endsAt: a.endsAt })));
    });

    const newAbsence = (extra: object) => ({
      staffUid: 'dr_lee', staffName: 'Dr. Lee', coverUid: 'dr_patel', coverName: 'Dr. Patel',
      startsAt: Timestamp.fromMillis(Date.now() - MIN), endsAt: Timestamp.fromMillis(Date.now() + DAY),
      status: 'active', createdAt: Timestamp.now(), createdBy: 'admin_1', ...extra,
    });
    const createAbsence = (extra: object) =>
      setDoc(doc(as('admin_1'), `${A}/staff_absences/new1`), { ...newAbsence(extra), createdAt: serverTimestamp() });

    it('absence where someone covers for themselves', async () => {
      await assertFails(createAbsence({ coverUid: 'dr_lee', coverName: 'Dr. Lee' }));
    });

    it('absence with a cover person from another clinic', async () => {
      await assertFails(createAbsence({ coverUid: 'dr_west', coverName: 'Dr. West' }));
    });

    it('absence with a non-clinical cover person (admin)', async () => {
      await assertFails(createAbsence({ coverUid: 'admin_1', coverName: 'System Admin' }));
    });

    it('absence that ends before it starts', async () => {
      await assertFails(createAbsence({ endsAt: Timestamp.fromMillis(Date.now() - 2 * MIN) }));
    });

    it('absence with a wrong name', async () => {
      await assertFails(createAbsence({ coverName: 'Someone Else' }));
    });

    it('valid control: the admin can create a correct absence', async () => {
      await assertSucceeds(createAbsence({}));
    });

    it('ending a cover that has not started', async () => {
      const r = await start(DAY, 5 * DAY);
      // The service refuses this too; write directly to prove the rules do.
      await assertFails(updateDoc(doc(as('admin_1'), `${A}/staff_absences/${r.absenceId}`), { status: 'ended', endsAt: serverTimestamp() }));
    });

    it('cancelling a cover that has started', async () => {
      const r = await start(-MIN, 5 * DAY);
      await assertFails(updateDoc(doc(as('admin_1'), `${A}/staff_absences/${r.absenceId}`), { status: 'cancelled' }));
    });

    it('moving an absence end into the past', async () => {
      const r = await start(-MIN, 5 * DAY);
      await assertFails(updateDoc(doc(as('admin_1'), `${A}/staff_absences/${r.absenceId}`), { endsAt: Timestamp.fromMillis(Date.now() - 10 * MIN) }));
    });

    it('changing who an absence is about', async () => {
      const r = await start(-MIN, 5 * DAY);
      await assertFails(updateDoc(doc(as('admin_1'), `${A}/staff_absences/${r.absenceId}`), { coverUid: 'nurse_amy', coverName: 'Nurse Amy' }));
    });

    it('deleting an absence', async () => {
      const r = await start(-MIN, 5 * DAY);
      await assertFails(deleteDoc(doc(as('admin_1'), `${A}/staff_absences/${r.absenceId}`)));
    });
  });
});
