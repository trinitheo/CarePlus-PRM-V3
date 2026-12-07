import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as authSignOut,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { listOrgStaff } from '../src/services/directory';
import { listOrganizations } from '../src/services/platformOwner';
import { FirestoreSessionService } from '../src/services/firestore';
import type { SessionState } from '../src/services/session';

const PROJECT_ID = 'careplus-v2-platform-owner-test';

async function seedTwoClinics(testEnv: RulesTestEnvironment) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'organizations/clinic_a'), { name: 'CarePlus Clinic', firstAdminUid: 'admin_1', createdAt: '2026-01-01T00:00:00Z' });
    await setDoc(doc(db, 'organizations/clinic_b'), { name: 'CarePlus West', firstAdminUid: 'admin_b', createdAt: '2026-01-01T00:00:00Z' });
    await setDoc(doc(db, 'users/admin_1'), { role: 'admin', orgId: 'clinic_a', displayName: 'System Admin' });
    await setDoc(doc(db, 'users/admin_b'), { role: 'admin', orgId: 'clinic_b', displayName: 'Admin West' });
    await setDoc(doc(db, 'users/dr_smith'), {
      role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Sarah Smith', specialty: 'Oncology', seniority: 'senior',
    });
    await setDoc(doc(db, 'users/nurse_amy'), { role: 'nurse', orgId: 'clinic_a', displayName: 'Nurse Amy Adams' });
    await setDoc(doc(db, 'users/dr_west'), { role: 'clinician', orgId: 'clinic_b', displayName: 'Dr. West Clinician' });
    await setDoc(doc(db, 'users/alice'), { role: 'patient', displayName: 'Alice Smith' });
    await setDoc(doc(db, 'organizations/clinic_a/patients/patient_A'), {
      id: 'patient_A', mrn: 'MRN-001', firstName: 'Alice', lastName: 'Smith', dob: '1985-05-12', orgName: 'CarePlus Clinic', linkedUserId: 'alice',
    });
    await setDoc(doc(db, 'organizations/clinic_a/care_teams/patient_A_dr_smith'), {
      patientId: 'patient_A', userId: 'dr_smith', role: 'clinician', displayName: 'Dr. Sarah Smith', status: 'active', createdAt: '2026-01-01T00:00:00Z',
    });
    await setDoc(doc(db, 'organizations/clinic_a/patients/patient_A/notes/n1'), {
      authorId: 'dr_smith', body: 'Signed note', status: 'final', createdAt: new Date('2026-01-02T00:00:00Z'),
    });
    // An ordinary clinician who wrote platformOwner into their own account: grants nothing.
    await setDoc(doc(db, 'users/dr_forged'), {
      role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Forged', platformOwner: true,
    });
  });
}

describe('Task 10: Platform owner reads any clinic directory (rules, Firestore emulator)', () => {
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
    await seedTwoClinics(testEnv);
  });

  const owner = () => testEnv.authenticatedContext('platform_owner', { platformOwner: true }).firestore() as any;
  const as = (uid: string) => testEnv.authenticatedContext(uid).firestore() as any;

  describe('ALLOWED', () => {
    it('platform owner lists the organisations', async () => {
      const orgs = await assertSucceeds(listOrganizations(owner()));
      assert.deepEqual(orgs.map((o) => o.name), ['CarePlus Clinic', 'CarePlus West']);
    });

    it('platform owner lists CarePlus Clinic clinicians and nurses with their profile', async () => {
      const staff = await assertSucceeds(listOrgStaff(owner(), 'clinic_a'));
      assert.deepEqual(staff.map((s) => s.uid).sort(), ['dr_forged', 'dr_smith', 'nurse_amy']);
      assert.equal(staff.find((s) => s.uid === 'dr_smith')!.seniority, 'senior');
    });

    it('platform owner lists CarePlus West clinicians and nurses', async () => {
      const staff = await assertSucceeds(listOrgStaff(owner(), 'clinic_b'));
      assert.deepEqual(staff.map((s) => s.uid), ['dr_west']);
    });
  });

  describe('DENIED', () => {
    it('platform owner edits a specialty or seniority', async () => {
      await assertFails(updateDoc(doc(owner(), 'users/dr_smith'), { specialty: 'Surgery' }));
      await assertFails(updateDoc(doc(owner(), 'users/dr_smith'), { seniority: 'junior' }));
    });

    it('platform owner creates a staff account', async () => {
      await assertFails(setDoc(doc(owner(), 'users/dr_new'), {
        displayName: 'Dr. New', email: 'n@x.test', phone: '1', role: 'clinician', orgId: 'clinic_a',
      }));
    });

    it('platform owner lists patient accounts', async () => {
      await assertFails(getDocs(query(collection(owner(), 'users'), where('role', '==', 'patient'))));
    });

    it('platform owner lists admin accounts', async () => {
      await assertFails(getDocs(query(collection(owner(), 'users'), where('role', '==', 'admin'))));
    });

    it('platform owner lists all users without the clinician/nurse filter', async () => {
      await assertFails(getDocs(query(collection(owner(), 'users'), where('orgId', '==', 'clinic_a'))));
    });

    it('platform owner opens a single staff account', async () => {
      await assertFails(getDoc(doc(owner(), 'users/dr_smith')));
    });

    it('platform owner reads a patient file, a care team or a note', async () => {
      await assertFails(getDoc(doc(owner(), 'organizations/clinic_a/patients/patient_A')));
      await assertFails(getDocs(collection(owner(), 'organizations/clinic_a/patients')));
      await assertFails(getDoc(doc(owner(), 'organizations/clinic_a/care_teams/patient_A_dr_smith')));
      await assertFails(getDoc(doc(owner(), 'organizations/clinic_a/patients/patient_A/notes/n1')));
    });

    it('a clinician with platformOwner written in their account cannot list another clinic', async () => {
      await assertFails(listOrgStaff(as('dr_forged'), 'clinic_b'));
      await assertFails(listOrganizations(as('dr_forged')));
    });

    it('a clinic admin cannot list another clinic staff or every organisation', async () => {
      await assertFails(listOrgStaff(as('admin_1'), 'clinic_b'));
      await assertFails(listOrganizations(as('admin_1')));
    });
  });
});

describe('Task 10: Session recognises the platformOwner auth claim (Auth + Firestore emulators)', () => {
  let app: any;
  let auth: any;
  let db: any;
  let session: FirestoreSessionService;
  let testEnv: RulesTestEnvironment;
  let projectId: string;

  beforeEach(async () => {
    projectId = `demo-careplus-owner-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    testEnv = await initializeTestEnvironment({
      projectId,
      firestore: { host: '127.0.0.1', port: 8088, rules: readFileSync('firestore.rules', 'utf8') },
    });
    app = initializeApp({ projectId, apiKey: 'demo-api-key' }, projectId);
    auth = getAuth(app);
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', 8088);
    session = new FirestoreSessionService(auth, db);
  });

  afterEach(async () => {
    session?.destroy();
    await authSignOut(auth).catch(() => {});
    await deleteApp(app).catch(() => {});
    await testEnv?.cleanup().catch(() => {});
  });

  function waitFor(predicate: (s: SessionState) => boolean, timeoutMs = 8000): Promise<SessionState> {
    return new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timed out. Current state: ${JSON.stringify(session.getState())}`));
      }, timeoutMs);
      unsubscribe = session.subscribe((s) => {
        if (predicate(s)) {
          clearTimeout(timer);
          setTimeout(() => unsubscribe(), 0);
          resolve(s);
        }
      });
    });
  }

  /**
   * Sets custom claims the way the server does, through the Auth emulator's admin endpoint.
   * No project in the path: the emulator runs in single-project mode, and the client's
   * sign-ups land in that project, not in the per-test projectId.
   */
  async function setCustomClaims(uid: string, claims: Record<string, unknown>) {
    const res = await fetch(
      'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:update',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
        body: JSON.stringify({ localId: uid, customAttributes: JSON.stringify(claims) }),
      }
    );
    assert.equal(res.status, 200, `setting claims failed: ${await res.text()}`);
  }

  it('a user whose token carries platformOwner == true gets a platform-owner session with no user record', async () => {
    const cred = await createUserWithEmailAndPassword(auth, 'owner@careplus.test', 'password123');
    await setCustomClaims(cred.user.uid, { platformOwner: true });
    await authSignOut(auth);
    await signInWithEmailAndPassword(auth, 'owner@careplus.test', 'password123');

    const state = await waitFor((s) => s.status === 'signedIn');
    assert.equal(state.user, null);
    assert.deepEqual(state.platformOwner, { uid: cred.user.uid, email: 'owner@careplus.test' });
  });

  it('a user without the claim but with platformOwner written in their account is an ordinary user', async () => {
    const cred = await createUserWithEmailAndPassword(auth, 'forged@careplus.test', 'password123');
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', cred.user.uid), {
        role: 'clinician', orgId: 'clinic_a', displayName: 'Dr. Forged', platformOwner: true,
      });
    });

    const state = await waitFor((s) => s.status === 'signedIn' || s.status === 'error');
    assert.equal(state.status, 'signedIn');
    assert.equal(state.platformOwner ?? null, null);
    assert.equal(state.user?.role, 'clinician');
  });

  it('a claim set to something other than true does not make a platform owner', async () => {
    const cred = await createUserWithEmailAndPassword(auth, 'almost@careplus.test', 'password123');
    await setCustomClaims(cred.user.uid, { platformOwner: 'true' });
    await authSignOut(auth);
    await signInWithEmailAndPassword(auth, 'almost@careplus.test', 'password123');

    const state = await waitFor((s) => s.status === 'notSetUp' || s.status === 'signedIn' || s.status === 'error');
    assert.equal(state.platformOwner ?? null, null);
    assert.equal(state.status, 'notSetUp');
  });
});
