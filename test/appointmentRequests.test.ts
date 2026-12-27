import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { initializeTestEnvironment, assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  declineRequest,
  getVisitPrep,
  listPatientRequests,
  listVisitPrep,
  listWaitingRequests,
  sendAppointmentRequest,
  withdrawRequest,
  AppointmentRequestError,
} from '../src/services/appointmentRequests';
import { bookAppointment, cancelAppointment, listPatientAppointments, moveAppointment } from '../src/services/appointments';
import { listContactAttempts, listPatientFollowUps } from '../src/services/followups';

const PROJECT_ID = 'careplus-v2-appt-requests-test';
const A = 'organizations/clinic_a';
const AP = `${A}/appointments/ap1`;
const RQ = `${A}/appointment_requests`;
const at = (h: number, d = 2) => new Date(Date.UTC(2027, 0, 10 + d, h));
const ADMIN = { uid: 'admin_1', displayName: 'System Admin' };
const SMITH = { uid: 'dr_smith', displayName: 'Dr. Smith', role: 'clinician' as const };
const NEW = { kind: 'new' as const, label: 'review' as const, fromDate: '2027-01-12', toDate: '2027-01-20', timeOfDay: 'morning' as const };

describe('Task 18b: appointment requests and the patient view (service + rules, Firestore emulator)', () => {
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
      await user('admin_b', { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
      await user('dr_smith', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Smith' });
      await user('dr_other', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Other' });
      await user('alice', { role: 'patient', displayName: 'Alice Test' });
      await user('bob', { role: 'patient', displayName: 'Bob Test' });
      await setDoc(doc(db, `${A}/patients/p1`), { id: 'p1', mrn: 'MRN-1', firstName: 'Alice', lastName: 'Test', dob: '1980-01-01', linkedUserId: 'alice' });
      await setDoc(doc(db, `${A}/patients/p2`), { id: 'p2', mrn: 'MRN-2', firstName: 'Bob', lastName: 'Test', dob: '1981-01-01', linkedUserId: 'bob' });
      await setDoc(doc(db, `${A}/care_teams/p1_dr_smith`), { patientId: 'p1', userId: 'dr_smith', role: 'clinician', displayName: 'Dr. Smith', status: 'active', createdAt: '2026-01-01T00:00:00Z' });
      const appt = (id: string, patientId: string, patientName: string, status: string) => setDoc(doc(db, `${A}/appointments/${id}`), {
        patientId, patientName, providerId: 'dr_smith', providerName: 'Dr. Smith', providerRole: 'clinician',
        startsAt: Timestamp.fromDate(at(9)), endsAt: Timestamp.fromDate(at(10)), label: 'review', status,
        createdBy: 'admin_1', createdAt: Timestamp.now(), updatedAt: Timestamp.now(), cancelReason: status === 'cancelled' ? 'Dr away' : undefined,
      }.cancelReason ? {} : {
        patientId, patientName, providerId: 'dr_smith', providerName: 'Dr. Smith', providerRole: 'clinician',
        startsAt: Timestamp.fromDate(at(9)), endsAt: Timestamp.fromDate(at(10)), label: 'review', status,
        createdBy: 'admin_1', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      });
      await appt('ap1', 'p1', 'Alice Test', 'scheduled');
      await appt('ap_done', 'p1', 'Alice Test', 'completed');
      await appt('ap_bob', 'p2', 'Bob Test', 'scheduled');
      await setDoc(doc(db, `${A}/followups/f1`), {
        patientId: 'p1', patientName: 'Alice Test', label: 'review', dueDate: '2027-01-15', status: 'to_contact',
        failedAttempts: 1, attemptCount: 1, createdBy: 'dr_smith', createdByName: 'Dr. Smith', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, `${A}/followups/f1/attempts/a1`), { outcome: 'no_answer', at: Timestamp.now(), by: 'admin_1', byName: 'System Admin' });
      await setDoc(doc(db, `${A}/followups/f_bob`), {
        patientId: 'p2', patientName: 'Bob Test', label: 'review', dueDate: '2027-01-15', status: 'to_contact',
        failedAttempts: 0, attemptCount: 0, createdBy: 'dr_smith', createdByName: 'Dr. Smith', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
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
  const send = (uid: string, input: any, patientId = 'p1') => sendAppointmentRequest(as(uid), 'clinic_a', patientId, uid, input);

  describe('ALLOWED', () => {
    it('the patient reads their own appointments and follow-ups', async () => {
      assert.equal((await assertSucceeds(listPatientAppointments(as('alice'), 'clinic_a', 'p1'))).length, 2);
      assert.equal((await assertSucceeds(listPatientFollowUps(as('alice'), 'clinic_a', 'p1'))).length, 1);
    });

    it('the patient requests a new appointment from a follow-up, with both notes', async () => {
      const id = await assertSucceeds(send('alice', { ...NEW, followUpId: 'f1', schedulingNote: 'Mornings only', prepNote: 'Knee worse since Monday' }));
      const r = await raw(`${RQ}/${id}`);
      assert.deepEqual([r.status, r.kind, r.schedulingNote, 'prepNote' in r], ['waiting', 'new', 'Mornings only', false]);
      assert.equal((await raw(`${A}/patients/p1/visit_prep/${id}`)).text, 'Knee worse since Monday');
    });

    it('the patient asks for a new time or a cancellation of an upcoming appointment', async () => {
      await assertSucceeds(send('alice', { kind: 'reschedule', appointmentId: 'ap1', fromDate: '2027-01-14', toDate: '2027-01-16', timeOfDay: 'any' }));
      await assertSucceeds(send('alice', { kind: 'cancel', appointmentId: 'ap1' }));
      assert.equal((await assertSucceeds(listPatientRequests(as('alice'), 'clinic_a', 'p1'))).length, 2);
    });

    it('the patient withdraws a waiting request', async () => {
      const id = await send('alice', NEW);
      await assertSucceeds(withdrawRequest(as('alice'), 'clinic_a', id));
      assert.equal((await raw(`${RQ}/${id}`)).status, 'withdrawn');
    });

    it('the admin sees waiting requests and declines with a message', async () => {
      const id = await send('alice', NEW);
      assert.equal((await assertSucceeds(listWaitingRequests(as('admin_1'), 'clinic_a'))).length, 1);
      await assertSucceeds(declineRequest(as('admin_1'), 'clinic_a', id, 'Dr Smith is away that week; please pick another.', 'admin_1'));
      assert.equal((await raw(`${RQ}/${id}`)).reply, 'Dr Smith is away that week; please pick another.');
    });

    it('approving a new request books it in the same save, and links the follow-up', async () => {
      const id = await send('alice', { ...NEW, followUpId: 'f1' });
      const apptId = await assertSucceeds(bookAppointment(as('admin_1'), 'clinic_a', ADMIN, {
        patientId: 'p1', patientName: 'Alice Test', provider: SMITH, startsAt: at(9, 4), endsAt: at(10, 4), label: 'review', followUpId: 'f1', requestId: id,
      }));
      const r = await raw(`${RQ}/${id}`);
      assert.deepEqual([r.status, r.resultAppointmentId, r.handledBy], ['approved', apptId, 'admin_1']);
      assert.equal((await raw(`${A}/appointments/${apptId}`)).requestId, id);
      assert.equal((await raw(`${A}/followups/f1`)).status, 'booked');
    });

    it('approving a new time moves the appointment; approving a cancellation cancels it', async () => {
      const r1 = await send('alice', { kind: 'reschedule', appointmentId: 'ap1', fromDate: '2027-01-14', toDate: '2027-01-16', timeOfDay: 'any' });
      await assertSucceeds(moveAppointment(as('admin_1'), 'clinic_a', 'ap1', { provider: SMITH, startsAt: at(9, 5), endsAt: at(10, 5), requestId: r1 }, ADMIN));
      assert.equal((await raw(`${RQ}/${r1}`)).status, 'approved');
      const r2 = await send('alice', { kind: 'cancel', appointmentId: 'ap1' });
      await assertSucceeds(cancelAppointment(as('admin_1'), 'clinic_a', 'ap1', 'Patient asked to cancel', ADMIN, r2));
      assert.equal((await raw(`${RQ}/${r2}`)).status, 'approved');
      assert.equal((await raw(AP)).status, 'cancelled');
    });

    it('the care team and the patient read the note to the care team', async () => {
      const id = await send('alice', { ...NEW, prepNote: 'Knee worse since Monday' });
      assert.equal((await assertSucceeds(getVisitPrep(as('dr_smith'), 'clinic_a', 'p1', id)))?.text, 'Knee worse since Monday');
      assert.equal((await assertSucceeds(listVisitPrep(as('alice'), 'clinic_a', 'p1'))).length, 1);
    });
  });

  describe('DENIED', () => {
    it('the admin never reads the note to the care team', async () => {
      const id = await send('alice', { ...NEW, prepNote: 'Knee worse since Monday' });
      await assertFails(getVisitPrep(as('admin_1'), 'clinic_a', 'p1', id));
      await assertFails(listVisitPrep(as('admin_1'), 'clinic_a', 'p1'));
    });

    it('outsiders cannot read the note to the care team', async () => {
      const id = await send('alice', { ...NEW, prepNote: 'Knee worse' });
      for (const uid of ['dr_other', 'bob', 'admin_b']) await assertFails(getVisitPrep(as(uid), 'clinic_a', 'p1', id));
      await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore() as any, `${A}/patients/p1/visit_prep/${id}`)));
    });

    it('another patient cannot read Alice\'s appointments, follow-ups or requests', async () => {
      await send('alice', NEW);
      await assertFails(listPatientAppointments(as('bob'), 'clinic_a', 'p1'));
      await assertFails(listPatientFollowUps(as('bob'), 'clinic_a', 'p1'));
      await assertFails(listPatientRequests(as('bob'), 'clinic_a', 'p1'));
    });

    it('the patient never reads the contact log, or the clinic-wide lists', async () => {
      await assertFails(listContactAttempts(as('alice'), 'clinic_a', 'f1'));
      await assertFails(listWaitingRequests(as('alice'), 'clinic_a'));
      await assertFails(getDocs(collection(as('alice'), `${A}/appointments`)));
    });

    it('the care team does not see requests (front-desk work)', async () => {
      await send('alice', NEW);
      await assertFails(listPatientRequests(as('dr_smith'), 'clinic_a', 'p1'));
    });

    it('signed out, the platform owner and another clinic cannot read requests', async () => {
      const id = await send('alice', NEW);
      for (const db of [testEnv.unauthenticatedContext().firestore() as any, testEnv.authenticatedContext('owner', { platformOwner: true }).firestore() as any, as('admin_b')]) {
        await assertFails(getDoc(doc(db, `${RQ}/${id}`)));
      }
    });

    it('only the linked patient sends requests for their own file', async () => {
      await assertFails(send('bob', NEW)); // Bob for Alice's file
      await assertFails(send('admin_1', NEW));
      await assertFails(send('dr_smith', NEW));
      await assertFails(sendAppointmentRequest(as('alice'), 'clinic_a', 'p1', 'bob', NEW)); // createdBy someone else
    });

    it('a request must point at the patient\'s own upcoming appointment or follow-up', async () => {
      await assertFails(send('alice', { kind: 'cancel', appointmentId: 'ap_bob' }));
      await assertFails(send('alice', { kind: 'cancel', appointmentId: 'ap_done' }));
      await assertFails(send('alice', { kind: 'cancel', appointmentId: 'nope' }));
      await assertFails(send('alice', { kind: 'reschedule', appointmentId: 'ap_bob', fromDate: '2027-01-14', toDate: '2027-01-16', timeOfDay: 'any' }));
      await assertFails(send('alice', { ...NEW, followUpId: 'f_bob' }));
    });

    it('bad requests are refused: dates, time of day, long notes, wrong name, extra fields, started status', async () => {
      const base = {
        patientId: 'p1', patientName: 'Alice Test', kind: 'new', label: 'review', fromDate: '2027-01-12', toDate: '2027-01-20',
        timeOfDay: 'morning', status: 'waiting', createdBy: 'alice', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      };
      const put = (extra: object) => setDoc(doc(as('alice'), `${RQ}/x1`), { ...base, ...extra });
      await assertSucceeds(put({})); // control
      await testEnv.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), `${RQ}/x1`)));
      await assertFails(put({ fromDate: '2027-01-21' })); // after toDate
      await assertFails(put({ timeOfDay: 'night' }));
      await assertFails(put({ schedulingNote: 'x'.repeat(201) }));
      await assertFails(put({ patientName: 'Someone Else' }));
      await assertFails(put({ prepNote: 'Symptoms here' })); // never on the front-desk record
      await assertFails(put({ status: 'approved' }));
      await assertFails(put({ label: 'urgent' }));
      await assertFails(put({ kind: 'cancel', appointmentId: 'ap1' })); // a cancel carries no dates or reason
      await assert.rejects(send('alice', { ...NEW, prepNote: 'x'.repeat(201) }), AppointmentRequestError);
    });

    it('a care-team note cannot be written on its own, by someone else, or changed later', async () => {
      await assertFails(setDoc(doc(as('alice'), `${A}/patients/p1/visit_prep/loose`), { text: 'hi', createdBy: 'alice', createdAt: serverTimestamp() }));
      // Added later to a request that already exists:
      const plain = await send('alice', NEW);
      await assertFails(setDoc(doc(as('alice'), `${A}/patients/p1/visit_prep/${plain}`), { text: 'later', createdBy: 'alice', createdAt: serverTimestamp() }));
      const id = await send('alice', { ...NEW, prepNote: 'Knee worse' });
      await assertFails(updateDoc(doc(as('alice'), `${A}/patients/p1/visit_prep/${id}`), { text: 'changed' }));
      await assertFails(deleteDoc(doc(as('alice'), `${A}/patients/p1/visit_prep/${id}`)));
      // Bob writing a note on Alice's chart, paired with a request for Alice:
      const db = as('bob');
      const b = writeBatch(db);
      b.set(doc(db, `${RQ}/b1`), { patientId: 'p1', patientName: 'Alice Test', kind: 'new', label: 'review', fromDate: '2027-01-12', toDate: '2027-01-20', timeOfDay: 'any', status: 'waiting', createdBy: 'bob', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      b.set(doc(db, `${A}/patients/p1/visit_prep/b1`), { text: 'x', createdBy: 'bob', createdAt: serverTimestamp() });
      await assertFails(b.commit());
    });

    it('only the clinic admin approves or declines; the patient only withdraws', async () => {
      const id = await send('alice', NEW);
      await assertFails(declineRequest(as('alice'), 'clinic_a', id, 'No', 'alice'));
      await assertFails(declineRequest(as('dr_smith'), 'clinic_a', id, 'No', 'dr_smith'));
      await assertFails(declineRequest(as('admin_b'), 'clinic_a', id, 'No', 'admin_b'));
      await assertFails(withdrawRequest(as('admin_1'), 'clinic_a', id));
      await assertFails(withdrawRequest(as('bob'), 'clinic_a', id));
      await assertFails(updateDoc(doc(as('alice'), `${RQ}/${id}`), { status: 'approved', updatedAt: serverTimestamp() }));
    });

    it('declining needs a message; approving must come with the real booking, move or cancel', async () => {
      const id = await send('alice', NEW);
      await assertFails(updateDoc(doc(as('admin_1'), `${RQ}/${id}`), { status: 'declined', reply: '', handledBy: 'admin_1', handledAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('admin_1'), `${RQ}/${id}`), { status: 'approved', resultAppointmentId: 'ap1', handledBy: 'admin_1', handledAt: serverTimestamp(), updatedAt: serverTimestamp() }));
      const c = await send('alice', { kind: 'cancel', appointmentId: 'ap1' });
      await assertFails(updateDoc(doc(as('admin_1'), `${RQ}/${c}`), { status: 'approved', resultAppointmentId: 'ap1', handledBy: 'admin_1', handledAt: serverTimestamp(), updatedAt: serverTimestamp() })); // not cancelled
      const r = await send('alice', { kind: 'reschedule', appointmentId: 'ap1', fromDate: '2027-01-14', toDate: '2027-01-16', timeOfDay: 'any' });
      await assertFails(updateDoc(doc(as('admin_1'), `${RQ}/${r}`), { status: 'approved', resultAppointmentId: 'ap_bob', handledBy: 'admin_1', handledAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    });

    it('a request already handled cannot change again; nothing is deleted', async () => {
      const id = await send('alice', NEW);
      await withdrawRequest(as('alice'), 'clinic_a', id);
      await assertFails(declineRequest(as('admin_1'), 'clinic_a', id, 'No', 'admin_1'));
      await assertFails(updateDoc(doc(as('alice'), `${RQ}/${id}`), { status: 'waiting', updatedAt: serverTimestamp() }));
      for (const uid of ['alice', 'admin_1']) await assertFails(deleteDoc(doc(as(uid), `${RQ}/${id}`)));
    });

    it('a booking cannot claim a request that is not this patient\'s or not approved to it', async () => {
      const id = await send('alice', NEW);
      await assertFails(setDoc(doc(as('admin_1'), `${A}/appointments/fake`), {
        patientId: 'p1', patientName: 'Alice Test', providerId: 'dr_smith', providerName: 'Dr. Smith', providerRole: 'clinician',
        startsAt: Timestamp.fromDate(at(9, 4)), endsAt: Timestamp.fromDate(at(10, 4)), label: 'review', status: 'scheduled', requestId: id,
        createdBy: 'admin_1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }));
    });
  });
});
