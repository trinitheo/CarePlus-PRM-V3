import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { initializeTestEnvironment, assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import {
  addNoteComment,
  createNoteDraft,
  deleteNoteDraft,
  listMyDrafts,
  listNoteComments,
  listNotesSeen,
  listSignedNotes,
  markNoteSeen,
  NoteError,
  saveNoteDraft,
  signNote,
  noteVersions,
  withCorrections,
} from '../src/services/notes';

const PROJECT_ID = 'careplus-v2-notes-test';
const A = 'organizations/clinic_a';
const P1 = `${A}/patients/p1`;
const SMITH = { uid: 'dr_smith', displayName: 'Dr. Smith', role: 'clinician' as const };
const AMY = { uid: 'nurse_amy', displayName: 'Nurse Amy', role: 'nurse' as const };
const SOAP = { noteType: 'soap' as const, sections: { subjective: 'Knee sore', plan: 'Rest; review in 2 weeks' } };

describe('Task 19: clinical notes (service + rules, Firestore emulator)', () => {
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
      const user = (id: string, data: object) => setDoc(doc(db, `users/${id}`), data);
      await setDoc(doc(db, A), { name: 'CarePlus Clinic', firstAdminUid: 'admin_1' });
      await user('admin_1', { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await user('dr_smith', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Smith' });
      await user('nurse_amy', { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy' });
      await user('dr_other', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Other' });
      await user('dr_jones', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Jones' });
      await user('dr_removed', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Removed' });
      await user('dr_west', { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await user('alice', { role: 'patient', displayName: 'Alice Test' });
      await user('bob', { role: 'patient', displayName: 'Bob Test' });
      await setDoc(doc(db, P1), { id: 'p1', mrn: 'MRN-1', firstName: 'Alice', lastName: 'Test', dob: '1980-01-01', linkedUserId: 'alice' });
      await setDoc(doc(db, `${A}/patients/p2`), { id: 'p2', mrn: 'MRN-2', firstName: 'Bob', lastName: 'Test', dob: '1981-01-01', linkedUserId: 'bob' });
      const team = (uid: string, role: string, status = 'active') =>
        setDoc(doc(db, `${A}/care_teams/p1_${uid}`), { patientId: 'p1', userId: uid, role, displayName: uid, status, createdAt: '2026-01-01T00:00:00Z' });
      await team('dr_smith', 'clinician');
      await team('nurse_amy', 'nurse');
      await team('dr_jones', 'clinician');
      await team('dr_removed', 'clinician', 'removed');
      const appt = (id: string, providerId: string, status: string, patientId = 'p1', followUpId?: string) => setDoc(doc(db, `${A}/appointments/${id}`), {
        patientId, patientName: 'Alice Test', providerId, providerName: providerId, providerRole: 'clinician',
        startsAt: Timestamp.now(), endsAt: Timestamp.now(), label: 'review', status, ...(followUpId ? { followUpId } : {}),
        createdBy: 'admin_1', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      });
      await appt('ap_in', 'dr_smith', 'checked_in', 'p1', 'f1');
      await appt('ap_amy', 'nurse_amy', 'in_progress');
      await appt('ap_later', 'dr_smith', 'scheduled');
      await appt('ap_bob', 'dr_smith', 'checked_in', 'p2');
      const fu = (id: string, status: string, extra = {}) => setDoc(doc(db, `${A}/followups/${id}`), {
        patientId: 'p1', patientName: 'Alice Test', label: 'review', dueDate: '2027-01-15', status, failedAttempts: 0, attemptCount: 0,
        createdBy: 'dr_smith', createdByName: 'Dr. Smith', createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...extra,
      });
      await fu('f1', 'booked', { bookedFor: '2027-01-10', appointmentId: 'ap_in' });
      await fu('f2', 'booked', { bookedFor: '2027-01-09' });
      await setDoc(doc(db, `${P1}/notes/signed`), {
        authorId: 'dr_smith', authorName: 'Dr. Smith', authorRole: 'clinician', noteType: 'soap',
        sections: { subjective: 'Knee sore', assessment: 'Strain', plan: 'Rest' }, status: 'final',
        createdAt: Timestamp.fromMillis(1000), updatedAt: Timestamp.fromMillis(1000), finalisedAt: Timestamp.fromMillis(1000),
      });
      await setDoc(doc(db, `${P1}/notes/draft_smith`), {
        authorId: 'dr_smith', authorName: 'Dr. Smith', authorRole: 'clinician', noteType: 'progress',
        sections: { note: 'Thinking' }, status: 'draft', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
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
  const draft = (author: typeof SMITH | typeof AMY, input: any = SOAP, patientId = 'p1') => createNoteDraft(as(author.uid), 'clinic_a', patientId, author, input);
  const base = (uid: string, name: string, role: string, extra: object = {}) => ({
    authorId: uid, authorName: name, authorRole: role, noteType: 'progress', sections: { note: 'x' }, status: 'draft',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
  });

  describe('ALLOWED', () => {
    it('a clinician writes, edits and signs a SOAP note; only written sections are kept', async () => {
      const id = await assertSucceeds(draft(SMITH, { noteType: 'soap', sections: { subjective: ' Knee sore ', objective: '', plan: 'Rest' } }));
      await assertSucceeds(saveNoteDraft(as('dr_smith'), 'clinic_a', 'p1', id, 'soap', { subjective: 'Knee sore', plan: 'Rest; ice' }));
      const r = await assertSucceeds(signNote(as('dr_smith'), 'clinic_a', 'p1', id, SMITH));
      const n = await raw(`${P1}/notes/${id}`);
      assert.deepEqual([n.status, n.authorRole, n.sections], ['final', 'clinician', { subjective: 'Knee sore', plan: 'Rest; ice' }]);
      assert.deepEqual(r, { visitCompleted: false, followUpsClosed: 0 });
    });

    it("a nurse writes any type; it is stored as a nurse's note", async () => {
      const id = await assertSucceeds(draft(AMY, { noteType: 'intake', sections: { concern: 'Dizzy spells', allergies: 'Penicillin' } }));
      await assertSucceeds(signNote(as('nurse_amy'), 'clinic_a', 'p1', id, AMY));
      assert.equal((await raw(`${P1}/notes/${id}`)).authorRole, 'nurse');
    });

    it('signing a visit note completes the visit and closes its follow-up, plus any chosen ones, in one save', async () => {
      const id = await draft(SMITH, { ...SOAP, appointmentId: 'ap_in' });
      const r = await assertSucceeds(signNote(as('dr_smith'), 'clinic_a', 'p1', id, SMITH, ['f2']));
      assert.deepEqual(r, { visitCompleted: true, followUpsClosed: 2 });
      assert.equal((await raw(`${A}/appointments/ap_in`)).status, 'completed');
      assert.deepEqual([(await raw(`${A}/followups/f1`)).closedByNoteId, (await raw(`${A}/followups/f2`)).status], [id, 'done']);
    });

    it('a visit note for a visit not yet checked in signs without completing it', async () => {
      const id = await draft(SMITH, { ...SOAP, appointmentId: 'ap_later' });
      assert.equal((await assertSucceeds(signNote(as('dr_smith'), 'clinic_a', 'p1', id, SMITH))).visitCompleted, false);
      assert.equal((await raw(`${A}/appointments/ap_later`)).status, 'scheduled');
    });

    it('the author corrects their signed note as a new version; earlier versions keep their text', async () => {
      const id = await assertSucceeds(draft(SMITH, { noteType: 'soap', sections: { subjective: 'Knee sore', assessment: 'Sprain', plan: 'Rest' }, correctsId: 'signed' }));
      await signNote(as('dr_smith'), 'clinic_a', 'p1', id, SMITH);
      const notes = await listSignedNotes(as('nurse_amy'), 'clinic_a', 'p1');
      const original = notes.find((n) => n.id === 'signed')!;
      const corrections = notes.filter((n) => n.correctsId === 'signed');
      assert.deepEqual(noteVersions(original, corrections).map((n) => n.id), ['signed', id]);
      const view = withCorrections(original, corrections);
      const a = view.find((s) => s.key === 'assessment')!;
      assert.deepEqual([a.text, a.was[0].text, a.was[0].by], ['Sprain', 'Strain', 'Dr. Smith']);
      assert.equal(view.find((s) => s.key === 'subjective')!.was.length, 0);
      assert.equal((await raw(`${P1}/notes/signed`)).sections.assessment, 'Strain'); // original untouched
    });

    it('the author deletes their own unsigned draft', async () => {
      await assertSucceeds(deleteNoteDraft(as('dr_smith'), 'clinic_a', 'p1', 'draft_smith'));
      assert.equal(await raw(`${P1}/notes/draft_smith`), null);
    });

    it('anyone on the team comments on a signed note: either role, author or not', async () => {
      for (const who of [AMY, SMITH, { uid: 'dr_jones', displayName: 'Dr. Jones', role: 'clinician' as const }]) {
        await assertSucceeds(addNoteComment(as(who.uid), 'clinic_a', 'p1', 'signed', who, `Seen, ${who.uid}`));
      }
      const list = await assertSucceeds(listNoteComments(as('nurse_amy'), 'clinic_a', 'p1', 'signed'));
      assert.deepEqual(list.map((c) => [c.authorName, c.authorRole]), [['Nurse Amy', 'nurse'], ['Dr. Smith', 'clinician'], ['Dr. Jones', 'clinician']]);
    });

    it('lists: the team and the patient read signed notes; the author reads their drafts', async () => {
      assert.equal((await assertSucceeds(listSignedNotes(as('nurse_amy'), 'clinic_a', 'p1'))).length, 1);
      assert.equal((await assertSucceeds(listSignedNotes(as('alice'), 'clinic_a', 'p1'))).length, 1);
      assert.equal((await assertSucceeds(listMyDrafts(as('dr_smith'), 'clinic_a', 'p1', 'dr_smith'))).length, 1);
    });

    it('the patient marks a signed note seen, and reads which they have seen', async () => {
      await assertSucceeds(markNoteSeen(as('alice'), 'clinic_a', 'p1', 'signed'));
      assert.deepEqual([...(await assertSucceeds(listNotesSeen(as('alice'), 'clinic_a', 'p1')))], ['signed']);
    });
  });

  describe('DENIED', () => {
    it('the admin never reads or writes notes', async () => {
      await assertFails(getDoc(doc(as('admin_1'), `${P1}/notes/signed`)));
      await assertFails(listSignedNotes(as('admin_1'), 'clinic_a', 'p1'));
      await assertFails(setDoc(doc(as('admin_1'), `${P1}/notes/x`), base('admin_1', 'System Admin', 'admin')));
    });

    it('outsiders cannot read signed notes: another patient, off-team, removed, other clinic, signed out, platform owner', async () => {
      for (const uid of ['bob', 'dr_other', 'dr_removed', 'dr_west']) await assertFails(getDoc(doc(as(uid), `${P1}/notes/signed`)));
      await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore() as any, `${P1}/notes/signed`)));
      await assertFails(getDoc(doc(testEnv.authenticatedContext('owner', { platformOwner: true }).firestore() as any, `${P1}/notes/signed`)));
    });

    it('drafts are private: not the patient, not other team members', async () => {
      await assertFails(getDoc(doc(as('alice'), `${P1}/notes/draft_smith`)));
      await assertFails(getDoc(doc(as('nurse_amy'), `${P1}/notes/draft_smith`)));
    });

    it("a nurse cannot pass a note off as a clinician's, or use another name", async () => {
      await assertFails(setDoc(doc(as('nurse_amy'), `${P1}/notes/x1`), base('nurse_amy', 'Nurse Amy', 'clinician')));
      await assertFails(setDoc(doc(as('nurse_amy'), `${P1}/notes/x2`), base('nurse_amy', 'Dr. Smith', 'nurse')));
      await assertFails(setDoc(doc(as('nurse_amy'), `${P1}/notes/x3`), base('dr_smith', 'Dr. Smith', 'clinician')));
      await assertSucceeds(setDoc(doc(as('nurse_amy'), `${P1}/notes/x4`), base('nurse_amy', 'Nurse Amy', 'nurse'))); // control
      // Dr Smith filing a note under Amy's id, with his own name and role:
      await assertFails(setDoc(doc(as('dr_smith'), `${P1}/notes/x5`), base('nurse_amy', 'Dr. Smith', 'clinician')));
    });

    it('only active team members write notes', async () => {
      await assertFails(setDoc(doc(as('dr_other'), `${P1}/notes/x`), base('dr_other', 'Dr. Other', 'clinician')));
      await assertFails(setDoc(doc(as('dr_removed'), `${P1}/notes/x`), base('dr_removed', 'Dr. Removed', 'clinician')));
      await assertFails(setDoc(doc(as('alice'), `${P1}/notes/x`), base('alice', 'Alice Test', 'patient')));
    });

    it('bad shapes: unknown type, wrong sections for the type, long section, empty section, extra field, signed on create', async () => {
      const put = (extra: object) => setDoc(doc(as('dr_smith'), `${P1}/notes/bad`), base('dr_smith', 'Dr. Smith', 'clinician', extra));
      await assertFails(put({ noteType: 'letter' }));
      await assertFails(put({ noteType: 'progress', sections: { plan: 'x' } }));
      await assertFails(put({ sections: { note: 'x'.repeat(5001) } }));
      await assertFails(put({ sections: { note: '' } }));
      await assertFails(put({ body: 'old style' }));
      await assertFails(put({ status: 'final' }));
      await assert.rejects(draft(SMITH, { noteType: 'progress', sections: { note: 'x'.repeat(5001) } }), NoteError);
    });

    it('a signed note never changes and is never deleted, by anyone', async () => {
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/notes/signed`), { sections: { subjective: 'changed' }, updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/notes/signed`), { status: 'draft', updatedAt: serverTimestamp() }));
      // Re-signing (rewriting the signing time):
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/notes/signed`), { status: 'final', finalisedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      for (const uid of ['dr_smith', 'nurse_amy', 'admin_1']) await assertFails(deleteDoc(doc(as(uid), `${P1}/notes/signed`)));
    });

    it("no one edits, signs or deletes someone else's draft", async () => {
      await assertFails(saveNoteDraft(as('nurse_amy'), 'clinic_a', 'p1', 'draft_smith', 'progress', { note: 'mine now' }));
      await assertFails(updateDoc(doc(as('nurse_amy'), `${P1}/notes/draft_smith`), { status: 'final', finalisedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      await assertFails(deleteDoc(doc(as('nurse_amy'), `${P1}/notes/draft_smith`)));
    });

    it('signing needs at least one written section; a draft cannot change its type or author', async () => {
      const id = await draft(SMITH, { noteType: 'progress', sections: {} });
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/notes/${id}`), { status: 'final', finalisedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      await assert.rejects(signNote(as('dr_smith'), 'clinic_a', 'p1', id, SMITH), NoteError);
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/notes/draft_smith`), { noteType: 'soap', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('dr_smith'), `${P1}/notes/draft_smith`), { authorRole: 'nurse', updatedAt: serverTimestamp() }));
    });

    it('a removed team member cannot sign their old draft', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), `${P1}/notes/d_removed`), {
        authorId: 'dr_removed', authorName: 'Dr. Removed', authorRole: 'clinician', noteType: 'progress', sections: { note: 'x' },
        status: 'draft', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      }));
      await assertFails(updateDoc(doc(as('dr_removed'), `${P1}/notes/d_removed`), { status: 'final', finalisedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    });

    it('only the author corrects: not a nurse, not another clinician', async () => {
      await assertFails(draft(AMY, { noteType: 'soap', sections: { plan: 'x' }, correctsId: 'signed' }));
      await assertFails(draft({ uid: 'dr_jones', displayName: 'Dr. Jones', role: 'clinician' }, { noteType: 'soap', sections: { plan: 'x' }, correctsId: 'signed' }));
      await assertSucceeds(draft(SMITH, { noteType: 'soap', sections: { plan: 'x' }, correctsId: 'signed' })); // control
    });

    it('corrections: only of a signed original, same type, never of a correction or a draft', async () => {
      const put = (id: string, extra: object) => setDoc(doc(as('dr_smith'), `${P1}/notes/${id}`), base('dr_smith', 'Dr. Smith', 'clinician', extra));
      await assertFails(put('c1', { correctsId: 'draft_smith' }));
      await assertFails(put('c2', { correctsId: 'nope' }));
      await assertFails(put('c3', { correctsId: 'signed' })); // progress vs soap
      const c = await draft(SMITH, { noteType: 'soap', sections: { plan: 'Rest more' }, correctsId: 'signed' });
      await signNote(as('dr_smith'), 'clinic_a', 'p1', c, SMITH);
      await assertFails(put('c4', { noteType: 'soap', sections: { plan: 'x' }, correctsId: c }));
    });

    it('comments are for the team only: not the patient, admin, off-team, removed, other clinic, signed out, platform owner', async () => {
      await addNoteComment(as('nurse_amy'), 'clinic_a', 'p1', 'signed', AMY, 'Swelling down at 2pm');
      for (const uid of ['alice', 'bob', 'admin_1', 'dr_other', 'dr_removed', 'dr_west']) {
        await assertFails(listNoteComments(as(uid), 'clinic_a', 'p1', 'signed'));
      }
      for (const db of [testEnv.unauthenticatedContext().firestore() as any, testEnv.authenticatedContext('owner', { platformOwner: true }).firestore() as any]) {
        await assertFails(listNoteComments(db, 'clinic_a', 'p1', 'signed'));
      }
      await assertFails(addNoteComment(as('alice'), 'clinic_a', 'p1', 'signed', { uid: 'alice', displayName: 'Alice Test', role: 'clinician' }, 'hi'));
      await assertFails(addNoteComment(as('admin_1'), 'clinic_a', 'p1', 'signed', { uid: 'admin_1', displayName: 'System Admin', role: 'clinician' }, 'hi'));
      await assertFails(addNoteComment(as('dr_removed'), 'clinic_a', 'p1', 'signed', { uid: 'dr_removed', displayName: 'Dr. Removed', role: 'clinician' }, 'hi'));
    });

    it('comments: own name and role, signed notes only, 1000 characters, never changed or deleted', async () => {
      const C = `${P1}/notes/signed/comments`;
      const put = (id: string, extra: object) => setDoc(doc(as('nurse_amy'), `${C}/${id}`), { authorId: 'nurse_amy', authorName: 'Nurse Amy', authorRole: 'nurse', text: 'ok', createdAt: serverTimestamp(), ...extra });
      await assertSucceeds(put('k0', {})); // control
      await assertFails(put('k1', { authorRole: 'clinician' }));
      await assertFails(put('k2', { authorName: 'Dr. Smith' }));
      await assertFails(put('k3', { authorId: 'dr_smith' }));
      await assertFails(put('k4', { text: 'x'.repeat(1001) }));
      await assertFails(put('k5', { text: '   ' }));
      await assertFails(put('k6', { extra: 1 }));
      await assertFails(setDoc(doc(as('dr_smith'), `${P1}/notes/draft_smith/comments/k7`), { authorId: 'dr_smith', authorName: 'Dr. Smith', authorRole: 'clinician', text: 'x', createdAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('nurse_amy'), `${C}/k0`), { text: 'changed' }));
      await assertFails(deleteDoc(doc(as('nurse_amy'), `${C}/k0`)));
    });

    it("a visit note must be the author's own appointment with this patient", async () => {
      const put = (id: string, appointmentId: string) => setDoc(doc(as('dr_smith'), `${P1}/notes/${id}`), base('dr_smith', 'Dr. Smith', 'clinician', { appointmentId }));
      await assertFails(put('v1', 'ap_amy')); // Amy's
      await assertFails(put('v2', 'ap_bob')); // Bob's
      await assertFails(put('v3', 'nope'));
    });

    it("signing never completes someone else's visit", async () => {
      // Amy's in-progress visit cannot be completed by Dr Smith signing.
      const id = await draft(SMITH);
      await assertFails(updateDoc(doc(as('dr_smith'), `${A}/appointments/ap_amy`), { status: 'completed', completedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      await signNote(as('dr_smith'), 'clinic_a', 'p1', id, SMITH, []);
      assert.equal((await raw(`${A}/appointments/ap_amy`)).status, 'in_progress');
    });

    it('"seen" markers: only the patient, only for a signed note, never changed', async () => {
      await assertFails(markNoteSeen(as('alice'), 'clinic_a', 'p1', 'draft_smith'));
      await assertFails(markNoteSeen(as('bob'), 'clinic_a', 'p1', 'signed'));
      await assertFails(markNoteSeen(as('dr_smith'), 'clinic_a', 'p1', 'signed'));
      await assertFails(listNotesSeen(as('dr_smith'), 'clinic_a', 'p1'));
      await markNoteSeen(as('alice'), 'clinic_a', 'p1', 'signed');
      await assertFails(updateDoc(doc(as('alice'), `${P1}/note_seen/signed`), { seenAt: serverTimestamp() }));
      await assertFails(deleteDoc(doc(as('alice'), `${P1}/note_seen/signed`)));
    });
  });
});
