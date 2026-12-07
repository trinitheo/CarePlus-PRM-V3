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
import { getPatientVitals } from '../src/services/firestore';
import { getChartNEWS2HeaderInfo } from '../src/clinical/chart';

const PROJECT_ID = 'careplus-v2-health-score-test';
const VITALS = 'organizations/clinic_a/patients/patient_A/vitals';
const HOUR = 60 * 60 * 1000;

describe('Task 12: "Your Health Score" reads the patient\'s own vitals (service + rules, Firestore emulator)', () => {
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
    const now = Date.now();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
      await setDoc(doc(db, 'users/dr_smith'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Sarah Smith' });
      await setDoc(doc(db, 'users/dr_gone'), { role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Gone' });
      await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Smith' });
      await setDoc(doc(db, 'users/bob'), { role: 'patient', displayName: 'Bob Johnson' });
      await setDoc(doc(db, 'users/wes'), { role: 'patient', displayName: 'Wes Tan' });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_A'), {
        id: 'patient_A', mrn: 'MRN-001', firstName: 'Alice', lastName: 'Smith', orgName: 'CarePlus Clinic', linkedUserId: 'alice',
      });
      await setDoc(doc(db, 'organizations/clinic_a/patients/patient_B'), {
        id: 'patient_B', mrn: 'MRN-002', firstName: 'Bob', lastName: 'Johnson', orgName: 'CarePlus Clinic', linkedUserId: 'bob',
      });
      await setDoc(doc(db, 'organizations/clinic_b/patients/patient_W'), {
        id: 'patient_W', mrn: 'MRN-001', firstName: 'Wes', lastName: 'Tan', orgName: 'CarePlus West', linkedUserId: 'wes',
      });
      await setDoc(doc(db, 'organizations/clinic_a/care_teams/patient_A_dr_smith'), {
        patientId: 'patient_A', userId: 'dr_smith', role: 'clinician', status: 'active',
      });
      await setDoc(doc(db, 'organizations/clinic_a/care_teams/patient_A_dr_gone'), {
        patientId: 'patient_A', userId: 'dr_gone', role: 'clinician', status: 'removed', removedAt: '2026-01-01T00:00:00Z',
      });
      // Complete clinic reading two days ago: RR 22 (2) + SpO2 95 (1) + air (0) + SBP 105 (1)
      // + HR 95 (1) + Alert (0) + 38.5 °C (1) = 6, band medium.
      await setDoc(doc(db, `${VITALS}/v_clinic`), {
        authorId: 'dr_smith', source: 'clinic',
        recordedAt: Timestamp.fromMillis(now - 48 * HOUR), createdAt: Timestamp.fromMillis(now - 48 * HOUR),
        respRate: 22, spo2: 95, onOxygen: false, systolic: 105, diastolic: 70, heartRate: 95, consciousness: 'A', tempC: 38.5,
      });
      // Newer patient-entered blood pressure only: incomplete, must not replace the score.
      await setDoc(doc(db, `${VITALS}/v_home_bp`), {
        authorId: 'alice', source: 'patient',
        recordedAt: Timestamp.fromMillis(now - 2 * HOUR), createdAt: Timestamp.fromMillis(now - 2 * HOUR),
        systolic: 128, diastolic: 82,
      });
    });
  });

  const as = (uid: string, claims?: Record<string, unknown>) =>
    testEnv.authenticatedContext(uid, claims).firestore() as any;

  describe('ALLOWED', () => {
    it('the linked patient reads their own vitals; the Health Score is the last complete reading', async () => {
      const vitals = await assertSucceeds(getPatientVitals(as('alice'), 'clinic_a', 'patient_A'));
      assert.deepEqual(vitals.map((v) => v.id), ['v_home_bp', 'v_clinic']);
      const info = getChartNEWS2HeaderInfo(vitals);
      assert.equal(info.latestReading?.result.complete, false);
      assert.equal(info.latestCompleteReading?.total, 6);
      assert.equal(info.latestCompleteReading?.band, 'medium');
      assert.equal(info.latestCompleteReading?.ageText, '2 days ago');
    });

    it('an active care-team clinician reads the same vitals and gets the same score', async () => {
      const vitals = await assertSucceeds(getPatientVitals(as('dr_smith'), 'clinic_a', 'patient_A'));
      assert.equal(getChartNEWS2HeaderInfo(vitals).latestCompleteReading?.total, 6);
    });
  });

  describe('DENIED', () => {
    it('another patient of the same clinic', async () => {
      await assertFails(getPatientVitals(as('bob'), 'clinic_a', 'patient_A'));
    });

    it('a patient of another clinic', async () => {
      await assertFails(getPatientVitals(as('wes'), 'clinic_a', 'patient_A'));
    });

    it('the clinic admin (no chart access)', async () => {
      await assertFails(getPatientVitals(as('admin_1'), 'clinic_a', 'patient_A'));
    });

    it('a clinician removed from the care team', async () => {
      await assertFails(getPatientVitals(as('dr_gone'), 'clinic_a', 'patient_A'));
    });

    it('the platform owner', async () => {
      await assertFails(getPatientVitals(as('owner', { platformOwner: true }), 'clinic_a', 'patient_A'));
    });

    it('the linked patient asking for the right patient id under the wrong clinic', async () => {
      await assertFails(getPatientVitals(as('alice'), 'clinic_b', 'patient_A'));
    });
  });
});
