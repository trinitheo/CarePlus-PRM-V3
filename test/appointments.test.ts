import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { initializeTestEnvironment, assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import {
  bookAppointment,
  cancelAppointment,
  checkInAppointment,
  completeVisit,
  confirmAppointment,
  findOverlaps,
  listOrgAppointments,
  listPatientAppointments,
  markNoShow,
  moveAppointment,
  startVisit,
  AppointmentError,
} from '../src/services/appointments';

const PROJECT_ID = 'careplus-v2-appointments-test';
const A = 'organizations/clinic_a';
const AP = `${A}/appointments/ap1`;
const FU = `${A}/followups/f1`;
const DAY = 24 * 60 * 60 * 1000;
const at = (h: number, d = 2) => new Date(Date.UTC(2027, 0, 10 + d, h));

const ADMIN = { uid: 'admin_1', displayName: 'System Admin' };
const SMITH = { uid: 'dr_smith', displayName: 'Dr. Smith', role: 'clinician' as const };
const AMY = { uid: 'nurse_amy', displayName: 'Nurse Amy', role: 'nurse' as const };

describe('Task 18a: appointments (service + rules, Firestore emulator)', () => {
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
      await user('dr_other', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Other' });
      await user('dr_removed', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Removed' });
      await user('dr_past', { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Past' });
      await user('dr_west', { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West' });
      await user('alice', { role: 'patient', displayName: 'Alice Test' });
      await setDoc(doc(db, `${A}/patients/p1`), { id: 'p1', mrn: 'MRN-1', firstName: 'Alice', lastName: 'Test', dob: '1980-01-01', linkedUserId: 'alice' });
      await setDoc(doc(db, `${A}/patients/p2`), { id: 'p2', mrn: 'MRN-2', firstName: 'Bob', lastName: 'Test', dob: '1981-01-01' });
      const team = (uid: string, data: object) => setDoc(doc(db, `${A}/care_teams/p1_${uid}`), data);
      await team('dr_smith', member('dr_smith', 'clinician'));
      await team('nurse_amy', member('nurse_amy', 'nurse'));
      await team('dr_removed', member('dr_removed', 'clinician', { status: 'removed', removedAt: '2026-06-01T00:00:00Z' }));
      await team('dr_past', member('dr_past', 'clinician', {
        coverFor: 'dr_smith', coverForName: 'Dr. Smith', absenceId: 'abs',
        startsAt: Timestamp.fromMillis(Date.now() - 10 * DAY), endsAt: Timestamp.fromMillis(Date.now() - DAY),
      }));
      await setDoc(doc(db, AP), {
        patientId: 'p1', patientName: 'Alice Test', providerId: 'dr_smith', providerName: 'Dr. Smith', providerRole: 'clinician',
        startsAt: Timestamp.fromDate(at(9)), endsAt: Timestamp.fromDate(at(10)), label: 'review', status: 'scheduled',
        createdBy: 'admin_1', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, FU), {
        patientId: 'p1', patientName: 'Alice Test', label: 'review', dueDate: '2027-01-15', status: 'to_contact',
        failedAttempts: 1, attemptCount: 1, createdBy: 'dr_smith', createdByName: 'Dr. Smith', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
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
  const setAppt = (extra: object) => testEnv.withSecurityRulesDisabled(async (ctx) => updateDoc(doc(ctx.firestore(), AP), extra));
  const booking = (extra: object = {}) => ({
    patientId: 'p1', patientName: 'Alice Test', provider: AMY, startsAt: at(11), endsAt: at(11, 2.0125), label: 'review' as const, ...extra,
  });

  describe('ALLOWED', () => {
    it('the admin books with a care team provider; it starts Scheduled', async () => {
      const id = await assertSucceeds(bookAppointment(as('admin_1'), 'clinic_a', ADMIN, booking({ startsAt: at(11), endsAt: at(12), room: 'Room 2' })));
      const a = await raw(`${A}/appointments/${id}`);
      assert.deepEqual([a.status, a.providerName, a.room], ['scheduled', 'Nurse Amy', 'Room 2']);
    });

    it('booking from a follow-up marks the follow-up Booked and links both, in one save', async () => {
      const id = await assertSucceeds(bookAppointment(as('admin_1'), 'clinic_a', ADMIN, booking({ startsAt: at(11), endsAt: at(12), followUpId: 'f1' })));
      const f = await raw(FU);
      assert.deepEqual([f.status, f.appointmentId, f.bookedFor], ['booked', id, '2027-01-12']);
    });

    it('the admin moves, confirms and checks in; the provider starts and completes', async () => {
      await assertSucceeds(moveAppointment(as('admin_1'), 'clinic_a', 'ap1', { provider: SMITH, startsAt: at(14), endsAt: at(15), room: 'Room 1' }));
      await assertSucceeds(confirmAppointment(as('admin_1'), 'clinic_a', 'ap1'));
      await assertSucceeds(checkInAppointment(as('admin_1'), 'clinic_a', 'ap1', ADMIN));
      await assertSucceeds(startVisit(as('dr_smith'), 'clinic_a', 'ap1'));
      await assertSucceeds(completeVisit(as('dr_smith'), 'clinic_a', 'ap1', SMITH));
      const a = await raw(AP);
      assert.deepEqual([a.status, a.room, a.checkedInBy], ['completed', 'Room 1', 'admin_1']);
    });

    it('completing a visit marks its follow-up Done', async () => {
      const id = await bookAppointment(as('admin_1'), 'clinic_a', ADMIN, booking({ provider: SMITH, startsAt: at(11), endsAt: at(12), followUpId: 'f1' }));
      await checkInAppointment(as('admin_1'), 'clinic_a', id, ADMIN);
      await assertSucceeds(completeVisit(as('dr_smith'), 'clinic_a', id, SMITH));
      const f = await raw(FU);
      assert.deepEqual([f.status, f.closedByName], ['done', 'Dr. Smith']);
    });

    it('a no-show or cancel sends the follow-up back to To contact, count unchanged', async () => {
      for (const end of ['no_show', 'cancelled']) {
        const id = await bookAppointment(as('admin_1'), 'clinic_a', ADMIN, booking({ startsAt: at(11), endsAt: at(12), followUpId: 'f1' }));
        if (end === 'no_show') await assertSucceeds(markNoShow(as('admin_1'), 'clinic_a', id, ADMIN));
        else await assertSucceeds(cancelAppointment(as('admin_1'), 'clinic_a', id, 'Clinic closed', ADMIN));
        const f = await raw(FU);
        assert.deepEqual([f.status, f.failedAttempts, 'appointmentId' in f, 'bookedFor' in f], ['to_contact', 1, false, false]);
      }
    });

    it('moving a linked appointment moves the follow-up\'s booked date', async () => {
      const id = await bookAppointment(as('admin_1'), 'clinic_a', ADMIN, booking({ startsAt: at(11), endsAt: at(12), followUpId: 'f1' }));
      await assertSucceeds(moveAppointment(as('admin_1'), 'clinic_a', id, { provider: AMY, startsAt: at(9, 5), endsAt: at(10, 5) }));
      assert.equal((await raw(FU)).bookedFor, '2027-01-15');
    });

    it('the admin lists the clinic\'s day; the team lists their patient\'s', async () => {
      assert.equal((await assertSucceeds(listOrgAppointments(as('admin_1'), 'clinic_a', at(0), at(23)))).length, 1);
      assert.equal((await assertSucceeds(listPatientAppointments(as('nurse_amy'), 'clinic_a', 'p1'))).length, 1);
    });

    it('overlaps with the same provider are found (to warn); other providers are not', async () => {
      const list = await listOrgAppointments(as('admin_1'), 'clinic_a', at(0), at(23));
      assert.equal(findOverlaps(list, 'dr_smith', new Date(at(9).getTime() + 1800e3), at(11)).length, 1);
      assert.equal(findOverlaps(list, 'nurse_amy', at(9), at(10)).length, 0);
      assert.equal(findOverlaps(list, 'dr_smith', at(10), at(11)).length, 0); // back to back
      assert.equal(findOverlaps(list, 'dr_smith', at(9), at(10), 'ap1').length, 0); // itself
    });
  });

  describe('DENIED: reading', () => {
    for (const uid of ['dr_other', 'dr_removed', 'dr_past', 'dr_west', 'admin_b', 'alice']) {
      it(`${uid} cannot list or open appointments`, async () => {
        await assertFails(listOrgAppointments(as(uid), 'clinic_a', at(0), at(23)));
        // Task 18b: the patient now reads their own appointments (tested in appointmentRequests.test.ts).
        if (uid !== 'alice') {
          await assertFails(listPatientAppointments(as(uid), 'clinic_a', 'p1'));
          await assertFails(getDoc(doc(as(uid), AP)));
        }
      });
    }

    it('a team member cannot list the whole clinic', async () => {
      await assertFails(listOrgAppointments(as('dr_smith'), 'clinic_a', at(0), at(23)));
    });

    it('someone signed out, and the platform owner, cannot read', async () => {
      for (const db of [testEnv.unauthenticatedContext().firestore() as any, testEnv.authenticatedContext('owner', { platformOwner: true }).firestore() as any]) {
        await assertFails(getDocs(collection(db, `${A}/appointments`)));
        await assertFails(getDoc(doc(db, AP)));
      }
    });
  });

  describe('DENIED: writing', () => {
    it('only the clinic admin books (clinicians, nurses, patients and other clinics cannot)', async () => {
      for (const uid of ['dr_smith', 'nurse_amy', 'alice', 'admin_b']) {
        await assertFails(bookAppointment(as(uid), 'clinic_a', { uid, displayName: uid }, booking({ startsAt: at(11), endsAt: at(12) })));
      }
    });

    it('the provider must be live on the patient\'s team, under their own name and role', async () => {
      const bad = [
        { uid: 'dr_other', displayName: 'Dr. Other', role: 'clinician' as const },
        { uid: 'dr_removed', displayName: 'Dr. Removed', role: 'clinician' as const },
        { uid: 'dr_past', displayName: 'Dr. Past', role: 'clinician' as const },
        { uid: 'dr_west', displayName: 'Dr. West', role: 'clinician' as const },
        { uid: 'nurse_amy', displayName: 'Nurse Amy', role: 'clinician' as const },
        { uid: 'nurse_amy', displayName: 'Dr. Amy', role: 'nurse' as const },
        { uid: 'admin_1', displayName: 'System Admin', role: 'clinician' as const },
      ];
      for (const provider of bad) {
        await assertFails(bookAppointment(as('admin_1'), 'clinic_a', ADMIN, booking({ provider, startsAt: at(11), endsAt: at(12) })));
      }
    });

    it('a wrong patient name, bad time, bad reason, long room or a started status is refused', async () => {
      const base = {
        patientId: 'p1', patientName: 'Alice Test', providerId: 'dr_smith', providerName: 'Dr. Smith', providerRole: 'clinician',
        startsAt: Timestamp.fromDate(at(11)), endsAt: Timestamp.fromDate(at(12)), label: 'review', status: 'scheduled',
        createdBy: 'admin_1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      };
      const put = (extra: object) => setDoc(doc(as('admin_1'), `${A}/appointments/new1`), { ...base, ...extra });
      await assertSucceeds(put({})); // control
      await testEnv.withSecurityRulesDisabled(async (ctx) => deleteDoc(doc(ctx.firestore(), `${A}/appointments/new1`)));
      await assertFails(put({ patientName: 'Someone Else' }));
      await assertFails(put({ endsAt: Timestamp.fromDate(at(11)) }));
      await assertFails(put({ endsAt: Timestamp.fromDate(at(11, 3)) })); // over 12 hours
      await assertFails(put({ startsAt: '2027-01-12T11:00' }));
      await assertFails(put({ label: 'urgent' }));
      await assertFails(put({ label: 'other', otherText: 'x'.repeat(41) }));
      await assertFails(put({ room: 'x'.repeat(41) }));
      await assertFails(put({ status: 'confirmed' }));
      await assertFails(put({ createdBy: 'dr_smith' }));
      await assertFails(put({ notes: 'Clinical detail' }));
      await assertFails(put({ patientId: 'p2', patientName: 'Bob Test' })); // Dr Smith is not on Bob's team
    });

    it('a follow-up link must be real, this patient\'s, and booked to this appointment', async () => {
      const base = {
        patientId: 'p1', patientName: 'Alice Test', providerId: 'dr_smith', providerName: 'Dr. Smith', providerRole: 'clinician',
        startsAt: Timestamp.fromDate(at(11)), endsAt: Timestamp.fromDate(at(12)), label: 'review', status: 'scheduled',
        createdBy: 'admin_1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), followUpId: 'f1',
      };
      await assertFails(setDoc(doc(as('admin_1'), `${A}/appointments/new2`), base)); // follow-up not updated with it
      // A follow-up already booked to another appointment cannot be claimed by a new one:
      await testEnv.withSecurityRulesDisabled(async (ctx) =>
        updateDoc(doc(ctx.firestore(), FU), { status: 'booked', bookedFor: '2027-01-12', appointmentId: 'ap1' }));
      await assertFails(setDoc(doc(as('admin_1'), `${A}/appointments/new3`), base));
      await assertFails(updateDoc(doc(as('admin_1'), FU), { status: 'booked', bookedFor: '2027-01-12', appointmentId: 'ap1', updatedAt: serverTimestamp() })); // ap1 doesn't point back
    });

    it('the provider cannot book, move, confirm, check in, cancel or mark a no-show', async () => {
      await assertFails(moveAppointment(as('dr_smith'), 'clinic_a', 'ap1', { provider: SMITH, startsAt: at(14), endsAt: at(15) }));
      await assertFails(confirmAppointment(as('dr_smith'), 'clinic_a', 'ap1'));
      await assertFails(checkInAppointment(as('dr_smith'), 'clinic_a', 'ap1', SMITH));
      await assertFails(cancelAppointment(as('dr_smith'), 'clinic_a', 'ap1', 'Busy', SMITH));
      await assertFails(markNoShow(as('dr_smith'), 'clinic_a', 'ap1', SMITH));
    });

    it('the admin cannot start or complete a visit', async () => {
      await setAppt({ status: 'checked_in' });
      await assertFails(startVisit(as('admin_1'), 'clinic_a', 'ap1'));
      await assertFails(completeVisit(as('admin_1'), 'clinic_a', 'ap1', ADMIN));
    });

    it('only the appointment\'s own provider starts or completes it, and only while on the team', async () => {
      await setAppt({ status: 'checked_in' });
      await assertFails(startVisit(as('nurse_amy'), 'clinic_a', 'ap1'));
      await assertFails(completeVisit(as('nurse_amy'), 'clinic_a', 'ap1', AMY));
      await testEnv.withSecurityRulesDisabled(async (ctx) =>
        updateDoc(doc(ctx.firestore(), `${A}/care_teams/p1_dr_smith`), { status: 'removed', removedAt: '2027-01-01T00:00:00Z' }));
      await assertFails(startVisit(as('dr_smith'), 'clinic_a', 'ap1'));
    });

    it('steps out of order are refused', async () => {
      await assertFails(startVisit(as('dr_smith'), 'clinic_a', 'ap1')); // not checked in
      await assertFails(completeVisit(as('dr_smith'), 'clinic_a', 'ap1', SMITH)); // not checked in
      await setAppt({ status: 'completed' });
      await assertFails(checkInAppointment(as('admin_1'), 'clinic_a', 'ap1', ADMIN));
      await assertFails(cancelAppointment(as('admin_1'), 'clinic_a', 'ap1', 'Late', ADMIN));
      await assertFails(markNoShow(as('admin_1'), 'clinic_a', 'ap1', ADMIN));
      await assert.rejects(moveAppointment(as('admin_1'), 'clinic_a', 'ap1', { provider: SMITH, startsAt: at(14), endsAt: at(15) }), AppointmentError);
      await assertFails(updateDoc(doc(as('admin_1'), AP), { startsAt: Timestamp.fromDate(at(14)), endsAt: Timestamp.fromDate(at(15)), updatedAt: serverTimestamp() }));
      await setAppt({ status: 'checked_in' });
      await assertFails(markNoShow(as('admin_1'), 'clinic_a', 'ap1', ADMIN)); // already arrived
      await assertFails(confirmAppointment(as('admin_1'), 'clinic_a', 'ap1'));
    });

    it('moving to an invalid provider or time is refused', async () => {
      await assertFails(moveAppointment(as('admin_1'), 'clinic_a', 'ap1', { provider: { uid: 'dr_other', displayName: 'Dr. Other', role: 'clinician' }, startsAt: at(14), endsAt: at(15) }));
      await assertFails(updateDoc(doc(as('admin_1'), AP), { endsAt: Timestamp.fromDate(at(8)), updatedAt: serverTimestamp() }));
    });

    it('cancelling needs a reason; check-in, no-show and cancel are recorded under the admin\'s own id', async () => {
      await assert.rejects(cancelAppointment(as('admin_1'), 'clinic_a', 'ap1', '  ', ADMIN), AppointmentError);
      await assertFails(updateDoc(doc(as('admin_1'), AP), { status: 'cancelled', cancelReason: '', cancelledAt: serverTimestamp(), cancelledBy: 'admin_1', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('admin_1'), AP), { status: 'checked_in', checkedInAt: serverTimestamp(), checkedInBy: 'dr_smith', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('admin_1'), AP), { status: 'no_show', noShowAt: serverTimestamp(), noShowBy: 'dr_smith', updatedAt: serverTimestamp() }));
    });

    it('nobody changes the patient or reason, or deletes an appointment', async () => {
      await assertFails(updateDoc(doc(as('admin_1'), AP), { patientId: 'p2', patientName: 'Bob Test', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(as('admin_1'), AP), { label: 'annual', updatedAt: serverTimestamp() }));
      for (const uid of ['admin_1', 'dr_smith']) await assertFails(deleteDoc(doc(as(uid), AP)));
    });

    it('another clinic\'s admin cannot change anything', async () => {
      await assertFails(confirmAppointment(as('admin_b'), 'clinic_a', 'ap1'));
      await assertFails(cancelAppointment(as('admin_b'), 'clinic_a', 'ap1', 'x', { uid: 'admin_b', displayName: 'Admin West' }));
    });
  });
});
