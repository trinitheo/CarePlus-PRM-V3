/**
 * Task 11: admin builds a patient's care team (Firestore).
 *
 * One entry per person per patient: organizations/{orgId}/care_teams/{patientId}_{userId}.
 * Adding creates the entry or reactivates a removed one; removing marks it
 * removed. Nothing is ever deleted. The role and name are copied from the
 * staff account, and firestore.rules checks they match it.
 */
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { CareTeamMemberRecord, PatientRecord, StaffAbsence, UserRecord } from '../types';

export class CareTeamError extends Error {}

export function careTeamEntryId(patientId: string, userId: string): string {
  return `${patientId}_${userId}`;
}

function iso(value: unknown): string | undefined {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') {
    return (value as any).toDate().toISOString();
  }
  return typeof value === 'string' ? value : undefined;
}

/** A care_teams doc as the app uses it: cover dates as ISO strings. */
export function toMemberRecord(id: string, data: any): CareTeamMemberRecord {
  const rec: CareTeamMemberRecord = { ...data, id };
  if (data.startsAt !== undefined) rec.startsAt = iso(data.startsAt);
  if (data.endsAt !== undefined) rec.endsAt = iso(data.endsAt);
  return rec;
}

/**
 * Task 16a: does this entry give access now? Same test as entryLive() in
 * firestore.rules; the rules are what enforce it, this keeps lists honest.
 */
export function isEntryLive(rec: Pick<CareTeamMemberRecord, 'status' | 'startsAt' | 'endsAt'>, now: Date = new Date()): boolean {
  if (rec.status !== 'active') return false;
  if (!rec.endsAt) return true;
  const t = now.getTime();
  return t >= Date.parse(rec.startsAt ?? '') && t < Date.parse(rec.endsAt);
}

/** Every entry for the patient, active and removed. */
export async function getCareTeam(db: Firestore, orgId: string, patientId: string): Promise<CareTeamMemberRecord[]> {
  const snap = await getDocs(
    query(collection(db, 'organizations', orgId, 'care_teams'), where('patientId', '==', patientId))
  );
  return snap.docs.map((d) => toMemberRecord(d.id, d.data()));
}

export async function addCareTeamMember(
  db: Firestore,
  orgId: string,
  patientId: string,
  staffUid: string,
  now: Date = new Date()
): Promise<void> {
  const patientRef = doc(db, 'organizations', orgId, 'patients', patientId);
  const staffRef = doc(db, 'users', staffUid);
  const entryRef = doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, staffUid));

  await runTransaction(db, async (tx) => {
    const patientSnap = await tx.get(patientRef);
    if (!patientSnap.exists()) throw new CareTeamError('Patient file not found in this organisation.');

    const staffSnap = await tx.get(staffRef);
    if (!staffSnap.exists()) throw new CareTeamError('Staff account not found.');
    const staff = staffSnap.data() as UserRecord;
    if (staff.orgId !== orgId) throw new CareTeamError('This person works at another organisation.');
    if (staff.role !== 'clinician' && staff.role !== 'nurse') {
      throw new CareTeamError('Only clinicians and nurses can be on a care team.');
    }

    const entrySnap = await tx.get(entryRef);
    if (!entrySnap.exists()) {
      tx.set(entryRef, {
        patientId,
        userId: staffUid,
        displayName: staff.displayName,
        role: staff.role,
        status: 'active',
        createdAt: now.toISOString(),
      });
      return;
    }
    const existing = entrySnap.data() as CareTeamMemberRecord;
    if (existing.coverFor) {
      // Task 16a: a cover entry (current, future or finished) becomes a regular membership.
      tx.set(entryRef, {
        patientId,
        userId: staffUid,
        displayName: existing.displayName,
        role: existing.role,
        status: 'active',
        createdAt: existing.createdAt ?? now.toISOString(),
      });
      return;
    }
    if (existing.status === 'active') {
      throw new CareTeamError(`${staff.displayName} is already on this care team.`);
    }
    tx.update(entryRef, { status: 'active', removedAt: deleteField() });
  });
}

export async function removeCareTeamMember(
  db: Firestore,
  orgId: string,
  patientId: string,
  staffUid: string,
  now: Date = new Date()
): Promise<void> {
  const entryRef = doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, staffUid));
  await runTransaction(db, async (tx) => {
    const entrySnap = await tx.get(entryRef);
    if (!entrySnap.exists() || (entrySnap.data() as CareTeamMemberRecord).status !== 'active') {
      throw new CareTeamError('This person is not an active member of the care team.');
    }
    tx.update(entryRef, { status: 'removed', removedAt: now.toISOString() });
  });
}

// ---- Task 16a: absence cover ----

/** firestore.rules allows 20 document lookups per batch; each cover entry needs 2 of its own. */
const COVER_CHUNK = 5;

export interface CoverPreviewPatient {
  patientId: string;
  patientName: string;
}

export interface CoverPreview {
  /** Patients of the absent person who will get the cover person. */
  patients: CoverPreviewPatient[];
  /** Patients the cover person already cares for (or covers) — left as they are. */
  skipped: CoverPreviewPatient[];
}

export interface StartCoverInput {
  staffUid: string;
  coverUid: string;
  startsAt: Date;
  endsAt: Date;
}

export type CoverChange = { kind: 'end' } | { kind: 'cancel' } | { kind: 'extend'; endsAt: Date };

export function validateCoverInput(input: StartCoverInput, now: Date = new Date()): void {
  if (!input.staffUid || !input.coverUid) throw new CareTeamError('Choose who is away and who is covering.');
  if (input.staffUid === input.coverUid) throw new CareTeamError('Someone cannot cover for themselves.');
  if (Number.isNaN(input.startsAt.getTime()) || Number.isNaN(input.endsAt.getTime())) {
    throw new CareTeamError('Choose a start and an end date.');
  }
  if (input.endsAt <= input.startsAt) throw new CareTeamError('The end date must be after the start date.');
  if (input.endsAt <= now) throw new CareTeamError('The end date must be in the future.');
}

/** Whole days between two dates, counting the start day (a 1-day cover is 1). */
export function coverDays(startsAt: string, endsAt: string): number {
  return Math.max(1, Math.ceil((Date.parse(endsAt) - Date.parse(startsAt)) / 86_400_000));
}

/** Which day of the cover today is (0 before it starts). */
export function coverDayNumber(startsAt: string, endsAt: string, now: Date = new Date()): number {
  const t = now.getTime();
  if (t < Date.parse(startsAt)) return 0;
  return Math.min(coverDays(startsAt, endsAt), Math.floor((t - Date.parse(startsAt)) / 86_400_000) + 1);
}

async function loadStaff(db: Firestore, orgId: string, uid: string): Promise<UserRecord> {
  const snap = await getDoc(doc(db, 'users', uid));
  const u = snap.exists() ? (snap.data() as UserRecord) : null;
  if (!u || u.orgId !== orgId || (u.role !== 'clinician' && u.role !== 'nurse')) {
    throw new CareTeamError('Choose a clinician or nurse from this organisation.');
  }
  return { ...u, uid };
}

async function entriesFor(db: Firestore, orgId: string, uid: string): Promise<CareTeamMemberRecord[]> {
  const snap = await getDocs(query(collection(db, 'organizations', orgId, 'care_teams'), where('userId', '==', uid)));
  return snap.docs.map((d) => toMemberRecord(d.id, d.data()));
}

/** Admin: whose patients the cover person would pick up. */
export async function previewCover(
  db: Firestore,
  orgId: string,
  staffUid: string,
  coverUid: string,
  now: Date = new Date()
): Promise<CoverPreview> {
  const [away, cover] = await Promise.all([entriesFor(db, orgId, staffUid), entriesFor(db, orgId, coverUid)]);
  const awayPatients = away.filter((e) => e.status === 'active' && !e.coverFor).map((e) => e.patientId);
  // Already on the team, or covering now or later: left alone.
  const busy = new Set(
    cover
      .filter((e) => e.status === 'active' && (!e.endsAt || Date.parse(e.endsAt) > now.getTime()))
      .map((e) => e.patientId)
  );
  const named = await Promise.all(
    awayPatients.map(async (patientId) => {
      const p = await getDoc(doc(db, 'organizations', orgId, 'patients', patientId));
      const data = p.data() as PatientRecord | undefined;
      return { patientId, patientName: data ? `${data.firstName} ${data.lastName}` : patientId };
    })
  );
  const byName = (a: CoverPreviewPatient, b: CoverPreviewPatient) => a.patientName.localeCompare(b.patientName);
  return {
    patients: named.filter((p) => !busy.has(p.patientId)).sort(byName),
    skipped: named.filter((p) => busy.has(p.patientId)).sort(byName),
  };
}

/**
 * Admin: record the absence, then add the cover person to each patient in
 * small batches. Each cover entry carries the absence's window, and the rules
 * end its access at endsAt with no further action.
 */
export async function startCover(
  db: Firestore,
  orgId: string,
  adminUid: string,
  input: StartCoverInput,
  now: Date = new Date()
): Promise<{ absenceId: string; covered: number }> {
  validateCoverInput(input, now);
  const [away, cover] = await Promise.all([loadStaff(db, orgId, input.staffUid), loadStaff(db, orgId, input.coverUid)]);
  const preview = await previewCover(db, orgId, input.staffUid, input.coverUid, now);
  if (preview.patients.length === 0) {
    throw new CareTeamError(`${cover.displayName} already cares for all of ${away.displayName}'s patients.`);
  }

  const startsAt = Timestamp.fromDate(input.startsAt);
  const endsAt = Timestamp.fromDate(input.endsAt);
  const absenceRef = doc(collection(db, 'organizations', orgId, 'staff_absences'));
  await setDoc(absenceRef, {
    staffUid: away.uid,
    staffName: away.displayName,
    coverUid: cover.uid,
    coverName: cover.displayName,
    startsAt,
    endsAt,
    status: 'active',
    createdAt: serverTimestamp(),
    createdBy: adminUid,
  });

  const existing = new Map((await entriesFor(db, orgId, cover.uid)).map((e) => [e.patientId, e]));
  for (let i = 0; i < preview.patients.length; i += COVER_CHUNK) {
    const batch = writeBatch(db);
    for (const { patientId } of preview.patients.slice(i, i + COVER_CHUNK)) {
      const prior = existing.get(patientId);
      batch.set(doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, cover.uid)), {
        patientId,
        userId: cover.uid,
        displayName: prior?.displayName ?? cover.displayName,
        role: prior?.role ?? cover.role,
        status: 'active',
        createdAt: prior?.createdAt ?? now.toISOString(),
        coverFor: away.uid,
        coverForName: away.displayName,
        absenceId: absenceRef.id,
        startsAt,
        endsAt,
      });
    }
    await batch.commit();
  }
  return { absenceId: absenceRef.id, covered: preview.patients.length };
}

function toAbsence(id: string, data: any): StaffAbsence {
  return {
    id,
    staffUid: data.staffUid,
    staffName: data.staffName,
    coverUid: data.coverUid,
    coverName: data.coverName,
    startsAt: iso(data.startsAt) ?? '',
    endsAt: iso(data.endsAt) ?? '',
    status: data.status,
    createdAt: iso(data.createdAt),
  };
}

/** Admin: every absence in the organisation, newest start first. */
export async function listAbsences(db: Firestore, orgId: string): Promise<StaffAbsence[]> {
  const snap = await getDocs(collection(db, 'organizations', orgId, 'staff_absences'));
  return snap.docs.map((d) => toAbsence(d.id, d.data())).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
}

/**
 * Admin: end a cover now, cancel one that has not started, or move its end
 * date. The absence record changes first; its cover entries follow.
 */
export async function changeCoverEnd(
  db: Firestore,
  orgId: string,
  absenceId: string,
  change: CoverChange,
  now: Date = new Date()
): Promise<void> {
  const absenceRef = doc(db, 'organizations', orgId, 'staff_absences', absenceId);
  const snap = await getDoc(absenceRef);
  if (!snap.exists()) throw new CareTeamError('Absence not found.');
  const absence = toAbsence(snap.id, snap.data());
  if (absence.status !== 'active') throw new CareTeamError('This cover has already finished.');

  if (change.kind === 'extend') {
    if (change.endsAt <= now || change.endsAt.getTime() <= Date.parse(absence.startsAt)) {
      throw new CareTeamError('The new end date must be in the future and after the start.');
    }
    await updateDoc(absenceRef, { endsAt: Timestamp.fromDate(change.endsAt) });
  } else if (change.kind === 'end') {
    if (now.getTime() < Date.parse(absence.startsAt)) throw new CareTeamError('This cover has not started. Cancel it instead.');
    await updateDoc(absenceRef, { status: 'ended', endsAt: serverTimestamp() });
  } else {
    if (now.getTime() >= Date.parse(absence.startsAt)) throw new CareTeamError('This cover has started. End it instead.');
    await updateDoc(absenceRef, { status: 'cancelled' });
  }

  const entries = await getDocs(
    query(collection(db, 'organizations', orgId, 'care_teams'), where('absenceId', '==', absenceId))
  );
  const live = entries.docs.filter((d) => d.data().status === 'active');
  for (let i = 0; i < live.length; i += COVER_CHUNK) {
    const batch = writeBatch(db);
    for (const d of live.slice(i, i + COVER_CHUNK)) {
      if (change.kind === 'extend') {
        batch.update(d.ref, { endsAt: Timestamp.fromDate(change.endsAt) });
      } else {
        batch.update(d.ref, { status: 'removed', removedAt: now.toISOString() });
      }
    }
    await batch.commit();
  }
}

// ---- Task 16b: permanent reassignment (admin only) ----

export interface ReassignPreview {
  /** Patients the new person joins (or whose cover becomes permanent). */
  patients: CoverPreviewPatient[];
  /** Patients the new person already cares for: the old person is only removed. */
  alreadyOnTeam: CoverPreviewPatient[];
  /** Current or upcoming cover where the old person is away or is covering. It ends. */
  coversToEnd: StaffAbsence[];
}

function absenceStillRunning(a: StaffAbsence, now: Date): boolean {
  return a.status === 'active' && Date.parse(a.endsAt) > now.getTime();
}

/** Admin: what moving every patient from one person to another would do. */
export async function previewReassign(
  db: Firestore,
  orgId: string,
  fromUid: string,
  toUid: string,
  now: Date = new Date()
): Promise<ReassignPreview> {
  if (!fromUid || !toUid) throw new CareTeamError('Choose who is handing over and who is taking over.');
  if (fromUid === toUid) throw new CareTeamError('Choose two different people.');
  // Absences are admin-only, so a non-admin stops here, before anything is written.
  const absences = await listAbsences(db, orgId);
  const [from, to] = await Promise.all([entriesFor(db, orgId, fromUid), entriesFor(db, orgId, toUid)]);
  const toRegular = new Set(to.filter((e) => e.status === 'active' && !e.coverFor).map((e) => e.patientId));
  const named = await Promise.all(
    from
      .filter((e) => e.status === 'active' && !e.coverFor)
      .map(async (e) => {
        const p = await getDoc(doc(db, 'organizations', orgId, 'patients', e.patientId));
        const data = p.data() as PatientRecord | undefined;
        return { patientId: e.patientId, patientName: data ? `${data.firstName} ${data.lastName}` : e.patientId };
      })
  );
  named.sort((a, b) => a.patientName.localeCompare(b.patientName));
  return {
    patients: named.filter((p) => !toRegular.has(p.patientId)),
    alreadyOnTeam: named.filter((p) => toRegular.has(p.patientId)),
    coversToEnd: absences.filter(
      (a) => absenceStillRunning(a, now) && (a.staffUid === fromUid || a.coverUid === fromUid)
    ),
  };
}

/**
 * Admin: end any cover around the old person, then for each patient make the
 * new person a regular member and remove the old one. Nothing is deleted.
 */
export async function reassignPatients(
  db: Firestore,
  orgId: string,
  fromUid: string,
  toUid: string,
  now: Date = new Date()
): Promise<{ moved: number; coversEnded: number }> {
  const preview = await previewReassign(db, orgId, fromUid, toUid, now);
  await loadStaff(db, orgId, fromUid);
  const to = await loadStaff(db, orgId, toUid);
  if (preview.patients.length + preview.alreadyOnTeam.length === 0) {
    throw new CareTeamError('There are no patients to move.');
  }

  for (const a of preview.coversToEnd) {
    const started = now.getTime() >= Date.parse(a.startsAt);
    await changeCoverEnd(db, orgId, a.id, { kind: started ? 'end' : 'cancel' }, now);
  }

  // Read after ending cover: the new person's cover entries are now removed.
  const toEntries = new Map((await entriesFor(db, orgId, toUid)).map((e) => [e.patientId, e]));
  const all = [...preview.patients, ...preview.alreadyOnTeam];
  for (let i = 0; i < all.length; i += COVER_CHUNK) {
    const batch = writeBatch(db);
    for (const { patientId } of all.slice(i, i + COVER_CHUNK)) {
      const prior = toEntries.get(patientId);
      if (!(prior && prior.status === 'active' && !prior.coverFor)) {
        batch.set(doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, toUid)), {
          patientId,
          userId: toUid,
          displayName: prior?.displayName ?? to.displayName,
          role: prior?.role ?? to.role,
          status: 'active',
          createdAt: prior?.createdAt ?? now.toISOString(),
        });
      }
      batch.update(doc(db, 'organizations', orgId, 'care_teams', careTeamEntryId(patientId, fromUid)), {
        status: 'removed',
        removedAt: now.toISOString(),
      });
    }
    await batch.commit();
  }
  return { moved: all.length, coversEnded: preview.coversToEnd.length };
}
