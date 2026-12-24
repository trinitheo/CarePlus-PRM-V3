import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import {
  createRequest,
  listRequests,
  markRequestsSeen,
  setRequestStatus,
  updateRequest,
  RequestError,
} from '../src/services/requests';

const PROJECT_ID = 'careplus-v2-requests-test';
const A = 'organizations/clinic_a';
const P1 = `${A}/patients/p1`;
const DAY = 24 * 60 * 60 * 1000;

const PEOPLE = {
  dr_smith: { uid: 'dr_smith', displayName: 'Dr. Smith', role: 'clinician' as const },
  nurse_amy: { uid: 'nurse_amy', displayName: 'Nurse Amy', role: 'nurse' as const },
  dr_cover: { uid: 'dr_cover', displayName: 'Dr. Cover', role: 'clinician' as const },
  alice: { uid: 'alice', displayName: 'Alice Test', role: 'patient' as const },
};

describe('Task 14b: requests and actions (service + rules, Firestore emulator)', () => {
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
      await user('dr_smith', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Smith' });
      await user('nurse_amy', { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy' });
      await user('dr_other', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Other' });
      await user('nurse_other', { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Other' });
      await user('dr_removed', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Removed' });
      await user('dr_cover', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Cover' });
      await user('dr_future', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Future' });
      await user('dr_past', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Past' });
      await user('dr_west', { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await user('alice', { role: 'patient', displayName: 'Alice Test' });
      await user('bob', { role: 'patient', displayName: 'Bob Test' });
      await setDoc(doc(db, P1), { id: 'p1', mrn: 'MRN-1', firstName: 'Alice', lastName: 'Test', dob: '1980-01-01', orgName: 'CarePlus Clinic', linkedUserId: 'alice' });
      await setDoc(doc(db, `${A}/patients/p2`), { id: 'p2', mrn: 'MRN-2', firstName: 'Bob', lastName: 'Test', dob: '1981-01-01', orgName: 'CarePlus Clinic', linkedUserId: 'bob' });
      const team = (uid: string, data: object) => setDoc(doc(db, `${A}/care_teams/p1_${uid}`), data);
      await team('dr_smith', member('dr_smith', 'clinician'));
      await team('nurse_amy', member('nurse_amy', 'nurse'));
      await team('dr_removed', member('dr_removed', 'clinician', { status: 'removed', removedAt: '2026-06-01T00:00:00Z' }));
      const window = (from: number, to: number) => ({
        coverFor: 'dr_smith', coverForName: 'Dr. Smith', absenceId: 'abs',
        startsAt: Timestamp.fromMillis(Date.now() + from), endsAt: Timestamp.fromMillis(Date.now() + to),
      });
      await team('dr_cover', member('dr_cover', 'clinician', window(-DAY, 5 * DAY)));
      await team('dr_future', member('dr_future', 'clinician', window(DAY, 5 * DAY)));
      await team('dr_past', member('dr_past', 'clinician', window(-10 * DAY, -DAY)));
      // An existing open "asking you" item by Dr Smith, already seen by the patient
      await setDoc(doc(db, `${P1}/requests/r1`), {
        kind: 'asking', title: 'Book a blood test', status: 'open', ownerId: 'dr_smith', ownerName: 'Dr. Smith', ownerRole: 'clinician',
        createdAt: Timestamp.now(), updatedAt: Timestamp.now(), patientSeen: true,
      });
      await setDoc(doc(db, `${P1}/requests/r2`), {
        kind: 'doing', title: 'Referring you to physiotherapy', status: 'open', ownerId: 'dr_smith', ownerName: 'Dr. Smith', ownerRole: 'clinician',
        createdAt: Timestamp.now(), updatedAt: Timestamp.now(), patientSeen: true,
      });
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
  const input = { kind: 'asking' as const, title: 'Take your blood pressure daily', details: 'Morning and evening.', dueDate: '2026-12-31' };

  describe('ALLOWED', () => {
    it('a clinician on the team creates an item and owns it; the patient sees it as new', async () => {
      const id = await assertSucceeds(createRequest(as('dr_smith'), 'clinic_a', 'p1', PEOPLE.dr_smith, input));
      const r = await raw(`${P1}/requests/${id}`);
      assert.equal(r.ownerId, 'dr_smith');
      assert.equal(r.ownerName, 'Dr. Smith');
      assert.equal(r.status, 'open');
      assert.equal(r.patientSeen, false);
    });

    it('a nurse on the team creates a "doing for you" item', async () => {
      await assertSucceeds(createRequest(as('nurse_amy'), 'clinic_a', 'p1', PEOPLE.nurse_amy, { kind: 'doing', title: 'Sending your prescription' }));
    });

    it('cover, while it runs, reads and creates', async () => {
      await assertSucceeds(listRequests(as('dr_cover'), 'clinic_a', 'p1'));
      await assertSucceeds(createRequest(as('dr_cover'), 'clinic_a', 'p1', PEOPLE.dr_cover, input));
    });

    it('the team and the linked patient read the items', async () => {
      for (const uid of ['dr_smith', 'nurse_amy', 'alice']) {
        const list = await assertSucceeds(listRequests(as(uid), 'clinic_a', 'p1'));
        assert.equal(list.length, 2);
      }
    });

    it("anyone on the team marks another member's item done, and reopens it", async () => {
      await assertSucceeds(setRequestStatus(as('nurse_amy'), 'clinic_a', 'p1', 'r2', 'done', PEOPLE.nurse_amy));
      let r = await raw(`${P1}/requests/r2`);
      assert.equal(r.status, 'done');
      assert.equal(r.doneByName, 'Nurse Amy');
      assert.equal(r.patientSeen, false);
      await assertSucceeds(setRequestStatus(as('dr_cover'), 'clinic_a', 'p1', 'r2', 'open', PEOPLE.dr_cover));
      r = await raw(`${P1}/requests/r2`);
      assert.equal(r.status, 'open');
      assert.equal('doneAt' in r || 'doneBy' in r, false);
    });

    it('the owner edits the wording and due date; the patient sees it as new again', async () => {
      await assertSucceeds(updateRequest(as('dr_smith'), 'clinic_a', 'p1', 'r1', { kind: 'asking', title: 'Book a fasting blood test', dueDate: '2027-01-05' }));
      const r = await raw(`${P1}/requests/r1`);
      assert.equal(r.title, 'Book a fasting blood test');
      assert.equal(r.dueDate, '2027-01-05');
      assert.equal(r.patientSeen, false);
    });

    it('the patient marks an "asking you" item done', async () => {
      await assertSucceeds(setRequestStatus(as('alice'), 'clinic_a', 'p1', 'r1', 'done', PEOPLE.alice));
      const r = await raw(`${P1}/requests/r1`);
      assert.equal(r.status, 'done');
      assert.equal(r.doneBy, 'alice');
    });

    it('the patient clears the New marker', async () => {
      const id = await createRequest(as('dr_smith'), 'clinic_a', 'p1', PEOPLE.dr_smith, input);
      await assertSucceeds(markRequestsSeen(as('alice'), 'clinic_a', 'p1', [id]));
      assert.equal((await raw(`${P1}/requests/${id}`)).patientSeen, true);
    });
  });

  describe('DENIED: reading (anyone not on the team)', () => {
    const outsiders: [string, string][] = [
      ['dr_other', 'a clinician at the same clinic, not on the team'],
      ['nurse_other', 'a nurse at the same clinic, not on the team'],
      ['dr_removed', 'a removed team member'],
      ['dr_future', 'cover that has not started'],
      ['dr_past', 'cover that has ended'],
      ['admin_1', "the clinic's admin"],
      ['dr_west', 'staff at another clinic'],
      ['bob', 'another patient at the same clinic'],
    ];
    for (const [uid, who] of outsiders) {
      it(`${who} cannot list or open the items`, async () => {
        await assertFails(listRequests(as(uid), 'clinic_a', 'p1'));
        await assertFails(getDoc(doc(as(uid), `${P1}/requests/r1`)));
      });
    }

    it('someone signed out cannot list or open the items', async () => {
      const db = testEnv.unauthenticatedContext().firestore() as any;
      await assertFails(listRequests(db, 'clinic_a', 'p1'));
      await assertFails(getDoc(doc(db, `${P1}/requests/r1`)));
    });

    it('the platform owner cannot list or open the items', async () => {
      const db = testEnv.authenticatedContext('owner', { platformOwner: true }).firestore() as any;
      await assertFails(listRequests(db, 'clinic_a', 'p1'));
      await assertFails(getDoc(doc(db, `${P1}/requests/r1`)));
    });
  });

  describe('DENIED: writing', () => {
    const realNames: Record<string, string> = {
      dr_other: 'Dr. Other', dr_removed: 'Dr. Removed', dr_future: 'Dr. Future', dr_past: 'Dr. Past', admin_1: 'System Admin', dr_west: 'Dr. West',
    };
    for (const uid of Object.keys(realNames)) {
      it(`${uid} cannot create an item or mark one done (using their real name)`, async () => {
        const me = { uid, displayName: realNames[uid], role: (uid === 'admin_1' ? 'admin' : 'clinician') as 'admin' | 'clinician' };
        await assertFails(createRequest(as(uid), 'clinic_a', 'p1', me, input));
        await assertFails(setRequestStatus(as(uid), 'clinic_a', 'p1', 'r1', 'done', me));
      });
    }

    it('the patient cannot create an item', async () => {
      await assertFails(createRequest(as('alice'), 'clinic_a', 'p1', PEOPLE.alice, input));
    });

    it('creating as someone else, or with a wrong name, is refused', async () => {
      await assertFails(createRequest(as('nurse_amy'), 'clinic_a', 'p1', PEOPLE.dr_smith, input));
      // Own name and role, but someone else's id as owner:
      await assertFails(createRequest(as('nurse_amy'), 'clinic_a', 'p1', { ...PEOPLE.nurse_amy, uid: 'dr_smith' }, input));
      await assertFails(createRequest(as('nurse_amy'), 'clinic_a', 'p1', { ...PEOPLE.nurse_amy, displayName: 'Dr. Famous' }, input));
    });

    it('creating an item already done, already seen, or with a bad kind or due date is refused', async () => {
      const base = {
        kind: 'asking', title: 'X', status: 'open', ownerId: 'dr_smith', ownerName: 'Dr. Smith', ownerRole: 'clinician',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), patientSeen: false,
      };
      const put = (extra: object) => setDoc(doc(as('dr_smith'), `${P1}/requests/new1`), { ...base, ...extra });
      await assertSucceeds(put({})); // control
      await testEnv.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), `${P1}/requests/new1`)));
      await assertFails(put({ status: 'done' }));
      await assertFails(put({ patientSeen: true }));
      await assertFails(put({ kind: 'urgent' }));
      await assertFails(put({ dueDate: 'next week' }));
      await assertFails(put({ title: 'x'.repeat(121) }));
    });

    it('the service refuses an empty title or a long title before writing', async () => {
      await assert.rejects(createRequest(as('dr_smith'), 'clinic_a', 'p1', PEOPLE.dr_smith, { kind: 'asking', title: '   ' }), RequestError);
      await assert.rejects(createRequest(as('dr_smith'), 'clinic_a', 'p1', PEOPLE.dr_smith, { kind: 'asking', title: 'x'.repeat(121) }), RequestError);
    });

    it('a team member who is not the owner cannot edit the wording', async () => {
      await assertFails(updateRequest(as('nurse_amy'), 'clinic_a', 'p1', 'r1', { kind: 'asking', title: 'Changed' }));
    });

    it('nobody changes the owner, kind or creation date', async () => {
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/requests/r1`), { ownerId: 'nurse_amy', ownerName: 'Nurse Amy', updatedAt: serverTimestamp(), patientSeen: false }));
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/requests/r1`), { kind: 'doing', updatedAt: serverTimestamp(), patientSeen: false }));
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/requests/r1`), { createdAt: serverTimestamp(), updatedAt: serverTimestamp(), patientSeen: false }));
    });

    it('the patient cannot mark a "doing for you" item done', async () => {
      await assertFails(setRequestStatus(as('alice'), 'clinic_a', 'p1', 'r2', 'done', PEOPLE.alice));
    });

    it('the patient cannot reopen an item', async () => {
      await setRequestStatus(as('alice'), 'clinic_a', 'p1', 'r1', 'done', PEOPLE.alice);
      await assert.rejects(setRequestStatus(as('alice'), 'clinic_a', 'p1', 'r1', 'open', PEOPLE.alice), RequestError);
      // Straight to the database, past the service:
      await assertFails(updateDoc(doc(as('alice'), `${P1}/requests/r1`), { status: 'open', patientSeen: true }));
    });

    it('the patient cannot edit the wording', async () => {
      await assertFails(updateDoc(doc(as('alice'), `${P1}/requests/r1`), { title: 'Never mind', patientSeen: true }));
    });

    it("another patient cannot mark Alice's item done or clear its marker", async () => {
      await assertFails(setRequestStatus(as('bob'), 'clinic_a', 'p1', 'r1', 'done', { uid: 'bob', displayName: 'Bob Test', role: 'patient' }));
      await assertFails(markRequestsSeen(as('bob'), 'clinic_a', 'p1', ['r1']));
    });

    it('marking done in someone else\'s name is refused', async () => {
      await assertFails(updateDoc(doc(as('nurse_amy'), `${P1}/requests/r1`), {
        status: 'done', doneAt: serverTimestamp(), doneBy: 'dr_smith', doneByName: 'Dr. Smith', updatedAt: serverTimestamp(), patientSeen: false,
      }));
    });

    it('nobody deletes an item', async () => {
      for (const uid of ['dr_smith', 'alice', 'admin_1']) await assertFails(deleteDoc(doc(as(uid), `${P1}/requests/r1`)));
    });
  });
});
