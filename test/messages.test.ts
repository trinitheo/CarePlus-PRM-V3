import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  listMessages,
  listMyMentions,
  markMentionRead,
  mentionNoticeId,
  postMessage,
  MessageError,
  type MessageAuthor,
} from '../src/services/messages';

const PROJECT_ID = 'careplus-v2-messages-test';
const MSGS = 'organizations/clinic_a/patients/patient_A/messages';

const ALICE: MessageAuthor = { uid: 'alice', displayName: 'Alice Smith', role: 'patient' };
const SMITH: MessageAuthor = { uid: 'dr_smith', displayName: 'Dr. Sarah Smith', role: 'clinician', seniority: 'senior' };
const AMY: MessageAuthor = { uid: 'nurse_amy', displayName: 'Nurse Amy Adams', role: 'nurse' };

describe('Task 14a: patient–care team messages with @mentions (service + rules, Firestore emulator)', () => {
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
      await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await setDoc(doc(db, 'users/dr_smith'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Sarah Smith', seniority: 'senior' });
      await setDoc(doc(db, 'users/nurse_amy'), { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy Adams' });
      await setDoc(doc(db, 'users/dr_gone'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Gone', seniority: 'junior' });
      await setDoc(doc(db, 'users/dr_jones'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Michael Jones', seniority: 'junior' });
      await setDoc(doc(db, 'users/dr_west'), { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Smith' });
      await setDoc(doc(db, 'users/bob'), { role: 'patient', displayName: 'Bob Johnson' });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_A'), {
        id: 'patient_A', mrn: 'MRN-001', firstName: 'Alice', lastName: 'Smith', orgName: 'CarePlus Clinic', linkedUserId: 'alice',
      });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_B'), {
        id: 'patient_B', mrn: 'MRN-002', firstName: 'Bob', lastName: 'Johnson', orgName: 'CarePlus Clinic', linkedUserId: 'bob',
      });
      const team = (uid: string, role: string, status = 'active') =>
        setDoc(doc(db, `organizations/clinic_a/care_teams/patient_A_${uid}`), { patientId: 'patient_A', userId: uid, role, status });
      await team('dr_smith', 'clinician');
      await team('nurse_amy', 'nurse');
      await team('dr_gone', 'clinician', 'removed');
      // Dr. Jones is on Bob's team only
      await setDoc(doc(db, 'organizations/clinic_a/care_teams/patient_B_dr_jones'), { patientId: 'patient_B', userId: 'dr_jones', role: 'clinician', status: 'active' });
    });
  });

  const as = (uid: string, claims?: Record<string, unknown>) => testEnv.authenticatedContext(uid, claims).firestore() as any;
  const post = (db: any, author: MessageAuthor, body: string, mentionUids: string[] = []) =>
    postMessage(db, { orgId: 'clinic_a', patientId: 'patient_A', author, body, mentionUids });

  async function readAllAsOwner(path: string) {
    let docs: any[] = [];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      docs = (await getDocs(collection(ctx.firestore(), path))).docs.map((d) => ({ id: d.id, ...d.data() }));
    });
    return docs;
  }

  /** A hand-built message (+ optional notice) batch, to test the rules without the service. */
  function rawPost(db: any, message: Record<string, unknown>, notice?: { uid: string; data?: Record<string, unknown> }) {
    const batch = writeBatch(db);
    const ref = doc(collection(db, MSGS));
    batch.set(ref, { createdAt: serverTimestamp(), ...message });
    if (notice) {
      batch.set(doc(db, `users/${notice.uid}/mentions/${mentionNoticeId('clinic_a', 'patient_A', ref.id)}`), {
        orgId: 'clinic_a', patientId: 'patient_A', messageId: ref.id, patientName: 'Alice Smith',
        authorId: message.authorId, authorName: message.authorName, body: message.body,
        createdAt: serverTimestamp(), read: false, ...notice.data,
      });
    }
    return batch.commit();
  }

  describe('ALLOWED', () => {
    it('the linked patient and the active team post and read one shared conversation', async () => {
      await assertSucceeds(post(as('alice'), ALICE, 'My ankle is swollen again.'));
      await assertSucceeds(post(as('dr_smith'), SMITH, 'Please send a photo and keep it raised.'));
      await assertSucceeds(post(as('nurse_amy'), AMY, 'I will call you at 3pm.'));
      for (const uid of ['alice', 'dr_smith', 'nurse_amy']) {
        const thread = await assertSucceeds(listMessages(as(uid), 'clinic_a', 'patient_A'));
        assert.deepEqual(thread.map((m) => m.authorName), ['Alice Smith', 'Dr. Sarah Smith', 'Nurse Amy Adams']);
      }
      const [, smith] = await listMessages(as('alice'), 'clinic_a', 'patient_A');
      assert.equal(smith.authorRole, 'clinician');
      assert.equal(smith.authorSeniority, 'senior');
    });

    it('a patient @mentions a team member: the member gets a notice and marks it read', async () => {
      const id = await assertSucceeds(post(as('alice'), ALICE, '@Nurse Amy Adams can you call me?', ['nurse_amy']));
      const inbox = await assertSucceeds(listMyMentions(as('nurse_amy'), 'nurse_amy'));
      assert.equal(inbox.length, 1);
      assert.equal(inbox[0].messageId, id);
      assert.equal(inbox[0].patientName, 'Alice Smith');
      assert.equal(inbox[0].authorName, 'Alice Smith');
      assert.equal(inbox[0].read, false);
      await assertSucceeds(markMentionRead(as('nurse_amy'), 'nurse_amy', inbox[0].id));
      assert.equal((await listMyMentions(as('nurse_amy'), 'nurse_amy'))[0].read, true);
    });

    it('staff @mention two colleagues in one message', async () => {
      await assertSucceeds(post(as('nurse_amy'), AMY, 'BP 160/100 today', ['dr_smith', 'dr_smith']));
      assert.equal((await readAllAsOwner('users/dr_smith/mentions')).length, 1);
    });
  });

  describe('DENIED: reading and posting', () => {
    it('the clinic admin (no chart access)', async () => {
      await post(as('alice'), ALICE, 'hello');
      await assertFails(listMessages(as('admin_1'), 'clinic_a', 'patient_A'));
      await assertFails(rawPost(as('admin_1'), { authorId: 'admin_1', authorName: 'System Admin', authorRole: 'admin', body: 'hi' }));
    });

    it('a removed care team member', async () => {
      await assertFails(listMessages(as('dr_gone'), 'clinic_a', 'patient_A'));
      await assertFails(rawPost(as('dr_gone'), { authorId: 'dr_gone', authorName: 'Dr. Gone', authorRole: 'clinician', authorSeniority: 'junior', body: 'hi' }));
    });

    it('another patient, and staff of another patient or clinic', async () => {
      await assertFails(listMessages(as('bob'), 'clinic_a', 'patient_A'));
      await assertFails(rawPost(as('bob'), { authorId: 'bob', authorName: 'Bob Johnson', authorRole: 'patient', body: 'hi' }));
      await assertFails(listMessages(as('dr_jones'), 'clinic_a', 'patient_A'));
      await assertFails(listMessages(as('dr_west'), 'clinic_a', 'patient_A'));
    });

    it('the platform owner', async () => {
      await assertFails(listMessages(as('owner', { platformOwner: true }), 'clinic_a', 'patient_A'));
    });

    it('a forged author id, name, role, seniority or time', async () => {
      const ok = { authorId: 'nurse_amy', authorName: 'Nurse Amy Adams', authorRole: 'nurse', body: 'hi' };
      const db = as('nurse_amy');
      await assertFails(rawPost(db, { ...ok, authorId: 'dr_smith' }));
      await assertFails(rawPost(db, { ...ok, authorName: 'Dr. Sarah Smith' }));
      await assertFails(rawPost(db, { ...ok, authorRole: 'clinician' }));
      await assertFails(rawPost(db, { ...ok, authorSeniority: 'senior' }));
      await assertFails(rawPost(db, { ...ok, createdAt: '2020-01-01T00:00:00Z' }));
      await assertSucceeds(rawPost(db, ok));
      // A patient cannot leave out the patient role or claim a staff one
      await assertFails(rawPost(as('alice'), { authorId: 'alice', authorName: 'Alice Smith', authorRole: 'nurse', body: 'hi' }));
    });

    it('an empty or over-long message, or extra fields', async () => {
      const ok = { authorId: 'alice', authorName: 'Alice Smith', authorRole: 'patient' };
      await assertFails(rawPost(as('alice'), { ...ok, body: '   ' }));
      await assertFails(rawPost(as('alice'), { ...ok, body: 'x'.repeat(2001) }));
      await assertFails(rawPost(as('alice'), { ...ok, body: 'hi', urgent: true }));
      await assert.rejects(post(as('alice'), ALICE, '   '), MessageError);
    });

    it('editing or deleting a message, even by its author', async () => {
      const id = await post(as('alice'), ALICE, 'original');
      await assertFails(updateDoc(doc(as('alice'), `${MSGS}/${id}`), { body: 'changed' }));
      await assertFails(deleteDoc(doc(as('alice'), `${MSGS}/${id}`)));
      await assertFails(deleteDoc(doc(as('dr_smith'), `${MSGS}/${id}`)));
    });
  });

  describe('DENIED: mention notices', () => {
    const smithMsg = { authorId: 'dr_smith', authorName: 'Dr. Sarah Smith', authorRole: 'clinician', authorSeniority: 'senior', body: 'see @x' };

    it('mentioning someone who is not on the active team (removed, other patient\'s team, admin)', async () => {
      await assertFails(post(as('dr_smith'), SMITH, 'hi', ['dr_gone']));
      await assertFails(post(as('dr_smith'), SMITH, 'hi', ['dr_jones']));
      await assertFails(post(as('dr_smith'), SMITH, 'hi', ['admin_1']));
      // The whole batch fails: no message without its notices
      assert.equal((await readAllAsOwner(MSGS)).length, 0);
    });

    it('a notice without a new message in the same write', async () => {
      const id = await post(as('dr_smith'), SMITH, 'existing message');
      await assertFails(
        setDoc(doc(as('dr_smith'), `users/nurse_amy/mentions/${mentionNoticeId('clinic_a', 'patient_A', id)}`), {
          orgId: 'clinic_a', patientId: 'patient_A', messageId: id, patientName: 'Alice Smith', authorId: 'dr_smith',
          authorName: 'Dr. Sarah Smith', body: 'existing message', createdAt: serverTimestamp(), read: false,
        })
      );
    });

    it('a notice whose text, author name, patient name or read flag differs from the message', async () => {
      const db = as('dr_smith');
      await assertFails(rawPost(db, smithMsg, { uid: 'nurse_amy', data: { body: 'something else' } }));
      await assertFails(rawPost(db, smithMsg, { uid: 'nurse_amy', data: { authorName: 'Alice Smith' } }));
      await assertFails(rawPost(db, smithMsg, { uid: 'nurse_amy', data: { patientName: 'Bob Johnson' } }));
      await assertFails(rawPost(db, smithMsg, { uid: 'nurse_amy', data: { read: true } }));
      await assertSucceeds(rawPost(db, smithMsg, { uid: 'nurse_amy' }));
    });

    it('reading someone else\'s notices', async () => {
      await post(as('alice'), ALICE, 'hi @Nurse Amy Adams', ['nurse_amy']);
      await assertFails(listMyMentions(as('dr_smith'), 'nurse_amy'));
      await assertFails(listMyMentions(as('alice'), 'nurse_amy'));
    });

    it('changing a notice beyond marking it read, marking someone else\'s, or deleting it', async () => {
      await post(as('alice'), ALICE, 'hi', ['nurse_amy']);
      const [notice] = await listMyMentions(as('nurse_amy'), 'nurse_amy');
      const path = `users/nurse_amy/mentions/${notice.id}`;
      await assertFails(updateDoc(doc(as('nurse_amy'), path), { read: true, body: 'edited' }));
      await assertFails(updateDoc(doc(as('dr_smith'), path), { read: true }));
      await assertFails(updateDoc(doc(as('alice'), path), { read: true }));
      await assertFails(deleteDoc(doc(as('nurse_amy'), path)));
    });
  });
});
