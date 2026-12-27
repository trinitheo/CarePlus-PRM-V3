import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { initializeTestEnvironment, assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  bookFollowUp,
  changeFollowUpDate,
  closeFollowUp,
  createFollowUp,
  declineFollowUp,
  FollowUpError,
  listContactAttempts,
  listOrgFollowUps,
  listPatientFollowUps,
  logContactAttempt,
  markDidNotAttend,
  followUpsToOfferOnSign,
  signNote,
  today,
} from '../src/services/followups';

const PROJECT_ID = 'careplus-v2-followups-test';
const A = 'organizations/clinic_a';
const FU = `${A}/followups/f1`;
const DAY = 24 * 60 * 60 * 1000;

const ME = {
  dr_smith: { uid: 'dr_smith', displayName: 'Dr. Smith' },
  nurse_amy: { uid: 'nurse_amy', displayName: 'Nurse Amy' },
  admin_1: { uid: 'admin_1', displayName: 'System Admin' },
};
const realName: Record<string, string> = {
  dr_other: 'Dr. Other', dr_removed: 'Dr. Removed', dr_future: 'Dr. Future', dr_past: 'Dr. Past',
  dr_west: 'Dr. West', admin_b: 'Admin West', alice: 'Alice Test', bob: 'Bob Test',
};

describe('Task 17a: follow-ups (service + rules, Firestore emulator)', () => {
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

  const member = (uid: string, role: string, extra: object = {}) => ({
    patientId: 'p1', userId: uid, role, displayName: uid, status: 'active', createdAt: '2026-01-01T00:00:00Z', ...extra,
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const user = (id: string, data: object) => setDoc(doc(db, `users/${id}`), data);
      await setDoc(doc(db, A), { name: 'CarePlus Clinic', firstAdminUid: 'admin_1' });
      await user('admin_1', { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await user('admin_b', { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
      await user('dr_smith', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Smith' });
      await user('nurse_amy', { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy' });
      for (const id of ['dr_other', 'dr_removed', 'dr_future', 'dr_past']) await user(id, { role: 'clinician', orgId: 'clinic_a', displayName: realName[id] });
      await user('dr_west', { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await user('alice', { role: 'patient', displayName: 'Alice Test' });
      await user('bob', { role: 'patient', displayName: 'Bob Test' });
      await setDoc(doc(db, `${A}/patients/p1`), { id: 'p1', mrn: 'MRN-1', firstName: 'Alice', lastName: 'Test', dob: '1980-01-01', linkedUserId: 'alice' });
      await setDoc(doc(db, `${A}/patients/p2`), { id: 'p2', mrn: 'MRN-2', firstName: 'Bob', lastName: 'Test', dob: '1981-01-01', linkedUserId: 'bob' });
      const team = (uid: string, data: object) => setDoc(doc(db, `${A}/care_teams/p1_${uid}`), data);
      await team('dr_smith', member('dr_smith', 'clinician'));
      await team('nurse_amy', member('nurse_amy', 'nurse'));
      await team('dr_removed', member('dr_removed', 'clinician', { status: 'removed', removedAt: '2026-06-01T00:00:00Z' }));
      const window = (from: number, to: number) => ({
        coverFor: 'dr_smith', coverForName: 'Dr. Smith', absenceId: 'abs',
        startsAt: Timestamp.fromMillis(Date.now() + from), endsAt: Timestamp.fromMillis(Date.now() + to),
      });
      await team('dr_future', member('dr_future', 'clinician', window(DAY, 5 * DAY)));
      await team('dr_past', member('dr_past', 'clinician', window(-10 * DAY, -DAY)));
      await setDoc(doc(db, FU), {
        patientId: 'p1', patientName: 'Alice Test', label: 'review', dueDate: '2027-01-15', status: 'to_contact',
        failedAttempts: 0, attemptCount: 0, createdBy: 'dr_smith', createdByName: 'Dr. Smith',
        createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, `${FU}/attempts/a0`), { outcome: 'messaged', at: Timestamp.now(), by: 'admin_1', byName: 'System Admin' });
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
  const setStatus = (extra: object) => testEnv.withSecurityRulesDisabled(async (ctx) => updateDoc(doc(ctx.firestore(), FU), extra));
  const input = { label: 'medication' as const, dueDate: '2027-02-01' };

  describe('ALLOWED', () => {
    it('a clinician and a nurse on the team create follow-ups, including "Other"', async () => {
      const id = await assertSucceeds(createFollowUp(as('dr_smith'), 'clinic_a', 'p1', 'Alice Test', ME.dr_smith, input));
      const f = await raw(`${A}/followups/${id}`);
      assert.equal(f.status, 'to_contact');
      assert.equal(f.createdByName, 'Dr. Smith');
      await assertSucceeds(createFollowUp(as('nurse_amy'), 'clinic_a', 'p1', 'Alice Test', ME.nurse_amy, { label: 'other', otherText: 'Dressing change', dueDate: '2027-01-20' }));
    });

    it("the admin lists the clinic's follow-ups; the team lists their patient's", async () => {
      assert.equal((await assertSucceeds(listOrgFollowUps(as('admin_1'), 'clinic_a'))).length, 1);
      assert.equal((await assertSucceeds(listPatientFollowUps(as('nurse_amy'), 'clinic_a', 'p1'))).length, 1);
      assert.equal((await assertSucceeds(listContactAttempts(as('dr_smith'), 'clinic_a', 'f1'))).length, 1);
    });

    it('3 failed attempts make the patient unreachable, automatically', async () => {
      await assertSucceeds(logContactAttempt(as('admin_1'), 'clinic_a', 'f1', 'no_answer', ME.admin_1));
      await assertSucceeds(logContactAttempt(as('admin_1'), 'clinic_a', 'f1', 'contact_made', ME.admin_1));
      await assertSucceeds(logContactAttempt(as('admin_1'), 'clinic_a', 'f1', 'left_message', ME.admin_1));
      let f = await raw(FU);
      assert.deepEqual([f.status, f.failedAttempts, f.attemptCount], ['to_contact', 2, 3]);
      await assertSucceeds(logContactAttempt(as('admin_1'), 'clinic_a', 'f1', 'messaged', ME.admin_1));
      f = await raw(FU);
      assert.deepEqual([f.status, f.failedAttempts, f.attemptCount], ['unreachable', 3, 4]);
      const log = await listContactAttempts(as('admin_1'), 'clinic_a', 'f1');
      assert.deepEqual(log.map((a) => a.id).sort(), ['a0', 'a1', 'a2', 'a3', 'a4']);
      assert.equal((await raw(`${FU}/attempts/a4`)).byName, 'System Admin');
    });

    it('the admin books a date, moves it, or records that the patient declined', async () => {
      await assertSucceeds(bookFollowUp(as('admin_1'), 'clinic_a', 'f1', '2027-01-12'));
      await assertSucceeds(bookFollowUp(as('admin_1'), 'clinic_a', 'f1', '2027-01-13'));
      assert.equal((await raw(FU)).bookedFor, '2027-01-13');
      await setStatus({ status: 'to_contact' });
      await assertSucceeds(declineFollowUp(as('admin_1'), 'clinic_a', 'f1'));
      assert.equal((await raw(FU)).status, 'declined');
    });

    it('the team marks Done or cancels', async () => {
      await assertSucceeds(closeFollowUp(as('nurse_amy'), 'clinic_a', 'f1', 'done', ME.nurse_amy));
      assert.equal((await raw(FU)).closedByName, 'Nurse Amy');
      await setStatus({ status: 'to_contact' });
      await assertSucceeds(closeFollowUp(as('dr_smith'), 'clinic_a', 'f1', 'cancelled', ME.dr_smith));
    });

    it('a new date from the team puts an unreachable patient back on the list', async () => {
      await setStatus({ status: 'unreachable', failedAttempts: 3, attemptCount: 3 });
      await assertSucceeds(changeFollowUpDate(as('dr_smith'), 'clinic_a', 'f1', '2027-03-01'));
      const f = await raw(FU);
      assert.deepEqual([f.status, f.failedAttempts, f.dueDate], ['to_contact', 0, '2027-03-01']);
    });

    it('the admin marks a booked follow-up as did not attend: back to To contact, count unchanged', async () => {
      await setStatus({ status: 'booked', bookedFor: '2026-12-20', failedAttempts: 1, attemptCount: 2 });
      await assertSucceeds(markDidNotAttend(as('admin_1'), 'clinic_a', 'f1'));
      const f = await raw(FU);
      assert.deepEqual([f.status, f.failedAttempts, f.attemptCount, 'bookedFor' in f], ['to_contact', 1, 2, false]);
      await assertSucceeds(logContactAttempt(as('admin_1'), 'clinic_a', 'f1', 'no_answer', ME.admin_1)); // can be worked again
    });

    it('signing offers booked follow-ups up to today, ticking only today\'s', async () => {
      const mk = (id: string, bookedFor: string, status = 'booked') => ({ id, bookedFor, status } as any);
      const now = new Date('2027-01-12T10:00:00');
      const offer = followUpsToOfferOnSign([mk('a', '2027-01-12'), mk('b', '2027-01-05'), mk('c', '2027-01-20'), mk('d', '2027-01-12', 'to_contact')], now);
      assert.deepEqual(offer.map((o) => [o.followUp.id, o.ticked]), [['a', true], ['b', false]]);
    });

    it('signing a note closes only the follow-ups the signer chose', async () => {
      await setStatus({ status: 'booked', bookedFor: today(new Date(Date.now() - DAY)) });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, `${A}/followups/f2`), { ...(await getDoc(doc(db, FU))).data(), bookedFor: today(new Date(Date.now() + 7 * DAY)) });
        await setDoc(doc(db, `${A}/patients/p1/notes/n1`), { authorId: 'dr_smith', authorName: 'Dr. Smith', authorRole: 'clinician', noteType: 'progress', sections: { note: 'Seen today.' }, status: 'draft', createdAt: Timestamp.now() });
      });
      const closed = await assertSucceeds(signNote(as('dr_smith'), 'clinic_a', 'p1', 'n1', ME.dr_smith, ['f1']));
      assert.equal(closed, 1);
      assert.equal((await raw(`${A}/patients/p1/notes/n1`)).status, 'final');
      const f1 = await raw(FU);
      assert.deepEqual([f1.status, f1.closedByNoteId], ['done', 'n1']);
      assert.equal((await raw(`${A}/followups/f2`)).status, 'booked');
    });
  });

  describe('DENIED: reading', () => {
    for (const uid of ['dr_other', 'dr_removed', 'dr_future', 'dr_past', 'dr_west', 'admin_b', 'alice', 'bob']) {
      it(`${uid} cannot list or open follow-ups or the contact log`, async () => {
        await assertFails(listOrgFollowUps(as(uid), 'clinic_a'));
        // Task 18b: the patient now reads their own follow-ups, never the contact log.
        if (uid !== 'alice') {
          await assertFails(listPatientFollowUps(as(uid), 'clinic_a', 'p1'));
          await assertFails(getDoc(doc(as(uid), FU)));
        }
        await assertFails(listContactAttempts(as(uid), 'clinic_a', 'f1'));
      });
    }

    it('a team member cannot list the whole clinic, only their patient', async () => {
      await assertFails(listOrgFollowUps(as('dr_smith'), 'clinic_a'));
    });

    it('someone signed out, and the platform owner, cannot read', async () => {
      for (const db of [testEnv.unauthenticatedContext().firestore() as any, testEnv.authenticatedContext('owner', { platformOwner: true }).firestore() as any]) {
        await assertFails(getDocs(collection(db, `${A}/followups`)));
        await assertFails(getDoc(doc(db, FU)));
        await assertFails(getDoc(doc(db, `${FU}/attempts/a0`)));
      }
    });
  });

  describe('DENIED: writing', () => {
    for (const uid of ['dr_other', 'dr_removed', 'dr_future', 'dr_past', 'dr_west', 'admin_1', 'alice']) {
      it(`${uid} cannot create a follow-up (with their real name)`, async () => {
        const name = uid === 'admin_1' ? 'System Admin' : realName[uid];
        await assertFails(createFollowUp(as(uid), 'clinic_a', 'p1', 'Alice Test', { uid, displayName: name }, input));
      });
    }

    it('creating with a wrong patient name, wrong creator, started status, bad label or long "Other" is refused', async () => {
      const base = {
        patientId: 'p1', patientName: 'Alice Test', label: 'review', dueDate: '2027-01-15', status: 'to_contact',
        failedAttempts: 0, attemptCount: 0, createdBy: 'dr_smith', createdByName: 'Dr. Smith', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      };
      const put = (extra: object) => setDoc(doc(as('dr_smith'), `${A}/followups/new1`), { ...base, ...extra });
      await assertSucceeds(put({})); // control
      await testEnv.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), `${A}/followups/new1`)));
      await assertFails(put({ patientName: 'Someone Else' }));
      await assertFails(put({ createdBy: 'nurse_amy' }));
      await assertFails(put({ createdByName: 'Dr. Famous' }));
      await assertFails(put({ status: 'booked' }));
      await assertFails(put({ failedAttempts: 3 }));
      await assertFails(put({ label: 'urgent' }));
      await assertFails(put({ label: 'other', otherText: 'x'.repeat(41) }));
      await assertFails(put({ label: 'other' }));
      await assertFails(put({ otherText: 'Extra text on a fixed label' }));
      await assertFails(put({ dueDate: 'soon' }));
      await assertFails(put({ reason: 'Clinical detail' }));
      await assertFails(put({ patientId: 'p2', patientName: 'Bob Test' }));
    });

    it('the service refuses a missing or long "Other" before writing', async () => {
      await assert.rejects(createFollowUp(as('dr_smith'), 'clinic_a', 'p1', 'Alice Test', ME.dr_smith, { label: 'other', otherText: ' ', dueDate: '2027-01-01' }), FollowUpError);
      await assert.rejects(createFollowUp(as('dr_smith'), 'clinic_a', 'p1', 'Alice Test', ME.dr_smith, { label: 'other', otherText: 'x'.repeat(41), dueDate: '2027-01-01' }), FollowUpError);
    });

    it('did not attend: only the clinic admin, only from Booked, and the booked date must go', async () => {
      await setStatus({ status: 'booked', bookedFor: '2026-12-20' });
      await assertFails(markDidNotAttend(as('dr_smith'), 'clinic_a', 'f1'));
      await assertFails(markDidNotAttend(as('admin_b'), 'clinic_a', 'f1'));
      await assertFails(updateDoc(doc(as('admin_1'), FU), { status: 'to_contact', updatedAt: serverTimestamp() })); // keeps bookedFor
      await assertFails(updateDoc(doc(as('admin_1'), FU), { status: 'unreachable', bookedFor: deleteField(), updatedAt: serverTimestamp() }));
      for (const status of ['to_contact', 'done', 'unreachable']) {
        await setStatus({ status });
        await assertFails(markDidNotAttend(as('admin_1'), 'clinic_a', 'f1'));
      }
    });

    it('signing with nothing chosen signs the note and closes nothing', async () => {
      await setStatus({ status: 'booked', bookedFor: today() });
      await testEnv.withSecurityRulesDisabled(async (ctx) =>
        setDoc(doc(ctx.firestore(), `${A}/patients/p1/notes/n2`), { authorId: 'dr_smith', authorName: 'Dr. Smith', authorRole: 'clinician', noteType: 'progress', sections: { note: 'Phone call.' }, status: 'draft', createdAt: Timestamp.now() }));
      assert.equal(await signNote(as('dr_smith'), 'clinic_a', 'p1', 'n2', ME.dr_smith), 0);
      assert.equal((await raw(`${A}/patients/p1/notes/n2`)).status, 'final');
      assert.equal((await raw(FU)).status, 'booked');
    });

    it('the admin cannot mark Done, cancel or change the date', async () => {
      await assertFails(closeFollowUp(as('admin_1'), 'clinic_a', 'f1', 'done', ME.admin_1));
      await assertFails(closeFollowUp(as('admin_1'), 'clinic_a', 'f1', 'cancelled', ME.admin_1));
      await assertFails(updateDoc(doc(as('admin_1'), FU), { dueDate: '2027-05-01', updatedAt: serverTimestamp() }));
    });

    it('the team cannot log attempts, book or decline', async () => {
      await assertFails(logContactAttempt(as('dr_smith'), 'clinic_a', 'f1', 'no_answer', ME.dr_smith));
      await assertFails(bookFollowUp(as('nurse_amy'), 'clinic_a', 'f1', '2027-01-12'));
      await assertFails(declineFollowUp(as('dr_smith'), 'clinic_a', 'f1'));
    });

    it('another clinic\'s admin cannot log, book or decline', async () => {
      await assertFails(logContactAttempt(as('admin_b'), 'clinic_a', 'f1', 'no_answer', { uid: 'admin_b', displayName: 'Admin West' }));
      await assertFails(bookFollowUp(as('admin_b'), 'clinic_a', 'f1', '2027-01-12'));
      await assertFails(declineFollowUp(as('admin_b'), 'clinic_a', 'f1'));
    });

    it('outsiders cannot close or redate', async () => {
      for (const uid of ['dr_other', 'dr_removed', 'dr_past', 'alice']) {
        await assertFails(closeFollowUp(as(uid), 'clinic_a', 'f1', 'done', { uid, displayName: realName[uid] }));
        await assertFails(updateDoc(doc(as(uid), FU), { dueDate: '2027-05-01', updatedAt: serverTimestamp() }));
      }
    });

    it('the failed count and Unreachable cannot be faked', async () => {
      const logOne = (outcome: string, update: object) => {
        const db = as('admin_1');
        const batch = writeBatch(db);
        batch.set(doc(db, `${FU}/attempts/a1`), { outcome, at: serverTimestamp(), by: 'admin_1', byName: 'System Admin' });
        batch.update(doc(db, FU), { attemptCount: 1, updatedAt: serverTimestamp(), ...update });
        return batch.commit();
      };
      await assertFails(logOne('contact_made', { failedAttempts: 1, status: 'to_contact' })); // contact made counted as failed
      await assertFails(logOne('no_answer', { failedAttempts: 0, status: 'to_contact' })); // failed attempt not counted
      await assertFails(logOne('no_answer', { failedAttempts: 1, status: 'unreachable' })); // unreachable too early
      await assertFails(logOne('no_answer', { failedAttempts: 3, status: 'unreachable' })); // jumping the count
      await setStatus({ failedAttempts: 2, attemptCount: 0 });
      await assertFails(logOne('no_answer', { failedAttempts: 3, status: 'to_contact' })); // 3rd failure must be unreachable
      await assertSucceeds(logOne('no_answer', { failedAttempts: 3, status: 'unreachable' })); // control
    });

    it('a status change without a logged attempt, or an attempt without the count, is refused', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), FU), { status: 'unreachable', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('admin_1'), FU), { attemptCount: 1, failedAttempts: 1, updatedAt: serverTimestamp() }));
      await assertFails(setDoc(doc(as('admin_1'), `${FU}/attempts/a1`), { outcome: 'no_answer', at: serverTimestamp(), by: 'admin_1', byName: 'System Admin' }));
    });

    it('nobody edits or deletes the contact log, or deletes a follow-up', async () => {
      for (const uid of ['admin_1', 'dr_smith']) {
        await assertFails(updateDoc(doc(as(uid), `${FU}/attempts/a0`), { outcome: 'contact_made' }));
        await assertFails(deleteDoc(doc(as(uid), `${FU}/attempts/a0`)));
        await assertFails(deleteDoc(doc(as(uid), FU)));
      }
    });

    it('attempts cannot be logged once unreachable, booked or closed', async () => {
      for (const status of ['unreachable', 'booked', 'done']) {
        await setStatus({ status });
        await assert.rejects(logContactAttempt(as('admin_1'), 'clinic_a', 'f1', 'no_answer', ME.admin_1), FollowUpError);
        const db = as('admin_1');
        const batch = writeBatch(db);
        batch.set(doc(db, `${FU}/attempts/a1`), { outcome: 'no_answer', at: serverTimestamp(), by: 'admin_1', byName: 'System Admin' });
        batch.update(doc(db, FU), { attemptCount: 1, failedAttempts: 1, status: 'to_contact', updatedAt: serverTimestamp() });
        await assertFails(batch.commit());
      }
    });

    it('a closed follow-up cannot be closed again or redated', async () => {
      await setStatus({ status: 'done' });
      await assertFails(closeFollowUp(as('dr_smith'), 'clinic_a', 'f1', 'cancelled', ME.dr_smith));
      await assertFails(updateDoc(doc(as('dr_smith'), FU), { dueDate: '2027-05-01', updatedAt: serverTimestamp() }));
    });

    it("Done in someone else's name, or pointing at a draft or another author's note, is refused", async () => {
      await assertFails(updateDoc(doc(as('nurse_amy'), FU), {
        status: 'done', closedAt: serverTimestamp(), closedBy: 'dr_smith', closedByName: 'Dr. Smith', updatedAt: serverTimestamp(),
      }));
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `${A}/patients/p1/notes/draft1`), { authorId: 'nurse_amy', authorName: 'Nurse Amy', authorRole: 'nurse', noteType: 'progress', sections: { note: 'x' }, status: 'draft', createdAt: Timestamp.now() });
        await setDoc(doc(ctx.firestore(), `${A}/patients/p1/notes/final1`), { authorId: 'dr_smith', authorName: 'Dr. Smith', authorRole: 'clinician', noteType: 'progress', sections: { note: 'x' }, status: 'final', createdAt: Timestamp.now(), finalisedAt: Timestamp.now() });
      });
      const closeWith = (noteId: string) => updateDoc(doc(as('nurse_amy'), FU), {
        status: 'done', closedAt: serverTimestamp(), closedBy: 'nurse_amy', closedByName: 'Nurse Amy', closedByNoteId: noteId, updatedAt: serverTimestamp(),
      });
      await assertFails(closeWith('draft1'));
      await assertFails(closeWith('final1'));
    });

    it('a redate cannot sneak in a status change or a reset count', async () => {
      await assertFails(updateDoc(doc(as('dr_smith'), FU), { dueDate: '2027-05-01', status: 'booked', updatedAt: serverTimestamp() }));
      await setStatus({ failedAttempts: 2 });
      await assertFails(updateDoc(doc(as('dr_smith'), FU), { dueDate: '2027-05-01', failedAttempts: 0, updatedAt: serverTimestamp() }));
    });
  });
});
