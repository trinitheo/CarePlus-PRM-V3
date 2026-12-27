import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  type Firestore,
} from 'firebase/firestore';
import type {
  PatientRecord,
  UserRecord,
  CareTeamMemberRecord,
  PatientOrgCareTeam,
  ClinicalNote,
  VitalRecord,
  PrescriptionRecord
} from '../types';
import type {
  DataService,
  PatientLoadResult,
  StaffPatientRow,
  PatientChartData,
  PatientFileDecision,
  PatientIdentityInput,
  NewPatientInput,
  AdminWorkQueue,
  AdminQueueItem,
} from './types';
import type { IdType, PatientInvite, CareMessage, MentionNotice, StaffAbsence, CareRequest, CareRequestStatus } from '../types';
import {
  listRequests,
  createRequest,
  updateRequest,
  setRequestStatus,
  markRequestsSeen,
  type RequestActor,
  type RequestInput,
} from './requests';
import * as fu from './followups';
import * as ap from './appointments';
import * as ar from './appointmentRequests';
import * as nt from './notes';
import type { Appointment } from '../types';
import type { FollowUp, ContactAttempt, ContactOutcome } from '../types';
import { listMessages, listMyMentions, markMentionRead, postMessage, type PostMessageInput } from './messages';
import {
  cancelPatientInvite,
  claimInvite,
  getPatientInvite,
  invitePatient,
  listMyInvites,
} from './patientInvites';
import { searchPatientFiles, createPatientFile, addPatientId } from './patientFiles';
import {
  listOrgStaff,
  listOrgPatients,
  getActiveTeamMemberIds,
  updateStaffProfile,
  type StaffProfileUpdate,
} from './directory';
import type { SessionService, SessionState } from './session';
import {
  getCareTeam,
  addCareTeamMember,
  removeCareTeamMember,
  toMemberRecord,
  isEntryLive,
  previewCover,
  startCover,
  changeCoverEnd,
  listAbsences,
  previewReassign,
  reassignPatients,
  type ReassignPreview,
  type CoverPreview,
  type StartCoverInput,
  type CoverChange,
} from './careTeams';
import { hasPlatformOwnerClaim, listOrganizations, type OrganizationSummary } from './platformOwner';

/**
 * Real production query used for staff (clinician/nurse) patient panel.
 * Evaluates care_teams for the authenticated staff member with status 'active',
 * and then fetches each patient document via Promise.allSettled.
 */
export async function getStaffPatients(
  db: any,
  orgId: string,
  staffUid: string
): Promise<PatientLoadResult[]> {
  const careTeamsRef = collection(db, 'organizations', orgId, 'care_teams');
  const q = query(
    careTeamsRef,
    where('userId', '==', staffUid),
    where('status', '==', 'active')
  );

  const snapshot = await getDocs(q);
  // Task 16a: cover outside its window gives no access, so it is not listed.
  const careTeamDocs = snapshot.docs.filter((d) => isEntryLive(toMemberRecord(d.id, d.data()))).map((d) => {
    const data = d.data() as CareTeamMemberRecord;
    return {
      id: d.id,
      patientId: data.patientId,
      userId: data.userId,
      role: data.role,
      status: data.status,
    };
  });

  const settleResults = await Promise.allSettled(
    careTeamDocs.map(async (ct) => {
      const patientRef = doc(db, 'organizations', orgId, 'patients', ct.patientId);
      const patientSnap = await getDoc(patientRef);
      if (!patientSnap.exists()) {
        throw new Error(`Patient document ${ct.patientId} does not exist`);
      }
      const pData = patientSnap.data() as PatientRecord;
      return {
        patient: {
          id: patientSnap.id,
          mrn: pData.mrn,
          firstName: pData.firstName,
          lastName: pData.lastName,
          dob: pData.dob,
          gender: pData.gender,
          email: pData.email,
          phone: pData.phone,
          orgName: pData.orgName,
          linkedUserId: pData.linkedUserId,
          createdAt: pData.createdAt,
        },
        memberRole: ct.role,
      } as StaffPatientRow;
    })
  );

  return settleResults.map((res, index) => {
    const ct = careTeamDocs[index];
    if (res.status === 'fulfilled') {
      return {
        status: 'fulfilled',
        value: res.value,
      };
    } else {
      return {
        status: 'rejected',
        reason: res.reason instanceof Error ? res.reason.message : String(res.reason),
        patientId: ct.patientId,
        memberRole: ct.role,
      };
    }
  });
}

/**
 * Real production query used for patient care team view across organizations.
 * Uses collectionGroup query for patients with linkedUserId == patientUid,
 * then fetches each organization's active care-team members for that patient.
 */
export async function getMyCareTeams(
  db: any,
  patientUid: string
): Promise<PatientOrgCareTeam[]> {
  const patientsQuery = query(
    collectionGroup(db, 'patients'),
    where('linkedUserId', '==', patientUid)
  );
  const patientSnaps = await getDocs(patientsQuery);

  const orgCareTeams: PatientOrgCareTeam[] = [];

  for (const pSnap of patientSnaps.docs) {
    const patientData = pSnap.data() as PatientRecord;
    const orgId = pSnap.ref.parent.parent?.id;
    if (!orgId) continue;

    // Fetch active care team members for this patient
    const ctQuery = query(
      collection(db, 'organizations', orgId, 'care_teams'),
      where('patientId', '==', pSnap.id),
      where('status', '==', 'active')
    );
    const ctSnaps = await getDocs(ctQuery);

    const members = ctSnaps.docs
      .map((ctDoc) => toMemberRecord(ctDoc.id, ctDoc.data()))
      .filter((m) => isEntryLive(m))
      .map((m) => ({
        userId: m.userId,
        displayName: m.displayName ?? '',
        role: m.role,
        ...(m.coverFor ? { coverForName: m.coverForName, endsAt: m.endsAt } : {}),
      }));

    orgCareTeams.push({
      orgId,
      orgName: patientData.orgName,
      patientId: pSnap.id,
      members,
    });
  }

  return orgCareTeams;
}

/**
 * Task 12: a patient's vitals, newest first. Rules allow active care-team
 * members and the linked patient; everyone else is denied.
 */
export async function getPatientVitals(db: any, orgId: string, patientId: string): Promise<VitalRecord[]> {
  const vitalsRef = collection(db, 'organizations', orgId, 'patients', patientId, 'vitals');
  const vitalsSnap = await getDocs(vitalsRef);
  return vitalsSnap.docs
    .map((d) => {
      const data = d.data() as any;
      let recAt = data.recordedAt;
      if (recAt && typeof recAt === 'object' && typeof recAt.toDate === 'function') {
        recAt = recAt.toDate().toISOString();
      }
      let creAt = data.createdAt;
      if (creAt && typeof creAt === 'object' && typeof creAt.toDate === 'function') {
        creAt = creAt.toDate().toISOString();
      }
      return {
        id: d.id,
        ...data,
        recordedAt: recAt,
        createdAt: creAt,
      } as VitalRecord;
    })
    .sort((a, b) => {
      const aTime = a.recordedAt ? Date.parse(a.recordedAt) : 0;
      const bTime = b.recordedAt ? Date.parse(b.recordedAt) : 0;
      return bTime - aTime;
    });
}

export async function getPatientChart(
  db: any,
  orgId: string,
  patientId: string,
  uid: string
): Promise<PatientChartData> {
  // 1. Patient document
  const patientRef = doc(db, 'organizations', orgId, 'patients', patientId);
  const patientSnap = await getDoc(patientRef);
  if (!patientSnap.exists()) {
    throw new Error(`Patient document ${patientId} not found in ${orgId}`);
  }
  const patient = { ...(patientSnap.data() as PatientRecord), id: patientSnap.id };

  // 2. Active care team members
  const careTeamsRef = collection(db, 'organizations', orgId, 'care_teams');
  const ctQuery = query(
    careTeamsRef,
    where('patientId', '==', patientId),
    where('status', '==', 'active')
  );
  const ctSnap = await getDocs(ctQuery);
  const careTeam: CareTeamMemberRecord[] = ctSnap.docs
    .map((d) => toMemberRecord(d.id, d.data()))
    .filter((m) => isEntryLive(m));

  // 3. Vitals subcollection (sorted newest first by recordedAt)
  const vitals = await getPatientVitals(db, orgId, patientId);

  // 4. Notes: ONLY the two allowed query shapes!
  // a) Final notes: where('status', '==', 'final')
  // b) My drafts: where('authorId', '==', uid) and where('status', '==', 'draft')
  const notesRef = collection(db, 'organizations', orgId, 'patients', patientId, 'notes');
  const finalNotesQuery = query(notesRef, where('status', '==', 'final'));
  const myDraftsQuery = query(notesRef, where('authorId', '==', uid), where('status', '==', 'draft'));

  const [finalNotesSnap, myDraftsSnap] = await Promise.all([
    getDocs(finalNotesQuery),
    getDocs(myDraftsQuery),
  ]);

  const mapNote = (d: any): ClinicalNote => nt.toNote(d.id, patientId, d.data());

  const finalNotes = finalNotesSnap.docs
    .map(mapNote)
    .sort((a, b) => {
      const aTime = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt ? Date.parse(a.createdAt as any) : 0);
      const bTime = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt ? Date.parse(b.createdAt as any) : 0);
      return bTime - aTime;
    });

  const myDrafts = myDraftsSnap.docs
    .map(mapNote)
    .sort((a, b) => {
      const aTime = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt ? Date.parse(a.createdAt as any) : 0);
      const bTime = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt ? Date.parse(b.createdAt as any) : 0);
      return bTime - aTime;
    });

  // 5. Prescriptions subcollection
  const rxRef = collection(db, 'organizations', orgId, 'patients', patientId, 'prescriptions');
  const rxSnap = await getDocs(rxRef);
  const prescriptions: PrescriptionRecord[] = rxSnap.docs
    .map((d) => {
      const data = d.data() as any;
      let creAt = data.createdAt;
      if (creAt && typeof creAt === 'object' && typeof creAt.toDate === 'function') {
        creAt = creAt.toDate().toISOString();
      }
      let discAt = data.discontinuedAt;
      if (discAt && typeof discAt === 'object' && typeof discAt.toDate === 'function') {
        discAt = discAt.toDate().toISOString();
      }
      return {
        id: d.id,
        ...data,
        createdAt: creAt,
        discontinuedAt: discAt,
      } as PrescriptionRecord;
    })
    .sort((a, b) => {
      const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
      const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
      return bTime - aTime;
    });

  return {
    patient,
    careTeam,
    vitals,
    finalNotes,
    myDrafts,
    prescriptions,
  };
}

export class FirestoreDataService implements DataService {
  private db: any;

  constructor(db: any) {
    this.db = db;
  }

  async getStaffPatients(orgId: string, staffUid: string): Promise<PatientLoadResult[]> {
    return getStaffPatients(this.db, orgId, staffUid);
  }

  async getPatient(orgId: string, patientId: string): Promise<PatientRecord | null> {
    const pSnap = await getDoc(doc(this.db, 'organizations', orgId, 'patients', patientId));
    if (!pSnap.exists()) return null;
    const data = pSnap.data() as PatientRecord;
    return { ...data, id: pSnap.id };
  }

  async getUser(userId: string): Promise<UserRecord | null> {
    const uSnap = await getDoc(doc(this.db, 'users', userId));
    if (!uSnap.exists()) return null;
    const data = uSnap.data() as UserRecord;
    return { ...data, uid: uSnap.id };
  }

  async getMyCareTeams(patientUid: string): Promise<PatientOrgCareTeam[]> {
    return getMyCareTeams(this.db, patientUid);
  }

  async listMessages(orgId: string, patientId: string): Promise<CareMessage[]> {
    return listMessages(this.db, orgId, patientId);
  }

  async postMessage(input: PostMessageInput): Promise<string> {
    return postMessage(this.db, input);
  }

  async listMyMentions(uid: string): Promise<MentionNotice[]> {
    return listMyMentions(this.db, uid);
  }

  async markMentionRead(uid: string, noticeId: string): Promise<void> {
    return markMentionRead(this.db, uid, noticeId);
  }

  async getPatientInvite(orgId: string, patientId: string): Promise<PatientInvite | null> {
    return getPatientInvite(this.db, orgId, patientId);
  }

  async invitePatient(orgId: string, patientId: string, email: string, adminUid: string): Promise<PatientInvite> {
    return invitePatient(this.db, orgId, patientId, email, adminUid);
  }

  async cancelPatientInvite(orgId: string, patientId: string): Promise<void> {
    return cancelPatientInvite(this.db, orgId, patientId);
  }

  async listMyInvites(email: string): Promise<PatientInvite[]> {
    return listMyInvites(this.db, email);
  }

  async claimInvite(invite: PatientInvite, uid: string, email: string): Promise<void> {
    return claimInvite(this.db, invite, uid, email);
  }

  async getPatientChart(orgId: string, patientId: string, uid: string): Promise<PatientChartData> {
    return getPatientChart(this.db, orgId, patientId, uid);
  }

  async searchPatientFiles(orgId: string, input: PatientIdentityInput): Promise<PatientFileDecision> {
    return searchPatientFiles(this.db, orgId, input);
  }

  async createPatientFile(orgId: string, input: NewPatientInput): Promise<PatientRecord> {
    return createPatientFile(this.db, orgId, input);
  }

  async addPatientId(orgId: string, patientId: string, idType: IdType, idNumber: string): Promise<PatientRecord> {
    return addPatientId(this.db, orgId, patientId, idType, idNumber);
  }

  // ---- Task 9: clinician directory ----

  async listOrgStaff(orgId: string): Promise<UserRecord[]> {
    return listOrgStaff(this.db, orgId);
  }

  async listOrgPatients(orgId: string): Promise<PatientRecord[]> {
    return listOrgPatients(this.db, orgId);
  }

  async getActiveTeamMemberIds(orgId: string, patientId: string): Promise<string[]> {
    return getActiveTeamMemberIds(this.db, orgId, patientId);
  }

  async updateStaffProfile(staff: Pick<UserRecord, 'uid' | 'role'>, update: StaffProfileUpdate): Promise<void> {
    return updateStaffProfile(this.db, staff, update);
  }

  // ---- Task 10: platform owner ----

  async listOrganizations(): Promise<OrganizationSummary[]> {
    return listOrganizations(this.db);
  }

  // ---- Task 11: admin builds a patient's care team ----

  async getCareTeam(orgId: string, patientId: string): Promise<CareTeamMemberRecord[]> {
    return getCareTeam(this.db, orgId, patientId);
  }

  async addCareTeamMember(orgId: string, patientId: string, staffUid: string): Promise<void> {
    return addCareTeamMember(this.db, orgId, patientId, staffUid);
  }

  async removeCareTeamMember(orgId: string, patientId: string, staffUid: string): Promise<void> {
    return removeCareTeamMember(this.db, orgId, patientId, staffUid);
  }

  async getAdminWorkQueue(orgId: string): Promise<AdminWorkQueue> {
    return getAdminWorkQueue(this.db, orgId);
  }

  async previewCover(orgId: string, staffUid: string, coverUid: string): Promise<CoverPreview> {
    return previewCover(this.db, orgId, staffUid, coverUid);
  }

  async startCover(orgId: string, adminUid: string, input: StartCoverInput): Promise<{ absenceId: string; covered: number }> {
    return startCover(this.db, orgId, adminUid, input);
  }

  async changeCoverEnd(orgId: string, absenceId: string, change: CoverChange): Promise<void> {
    return changeCoverEnd(this.db, orgId, absenceId, change);
  }

  async listAbsences(orgId: string): Promise<StaffAbsence[]> {
    return listAbsences(this.db, orgId);
  }

  async listRequests(orgId: string, patientId: string): Promise<CareRequest[]> {
    return listRequests(this.db, orgId, patientId);
  }

  async createRequest(orgId: string, patientId: string, owner: RequestActor, input: RequestInput): Promise<string> {
    return createRequest(this.db, orgId, patientId, owner, input);
  }

  async updateRequest(orgId: string, patientId: string, requestId: string, input: RequestInput): Promise<void> {
    return updateRequest(this.db, orgId, patientId, requestId, input);
  }

  async setRequestStatus(orgId: string, patientId: string, requestId: string, status: CareRequestStatus, actor: RequestActor): Promise<void> {
    return setRequestStatus(this.db, orgId, patientId, requestId, status, actor);
  }

  async markRequestsSeen(orgId: string, patientId: string, requestIds: string[]): Promise<void> {
    return markRequestsSeen(this.db, orgId, patientId, requestIds);
  }

  async listOrgFollowUps(orgId: string): Promise<FollowUp[]> {
    return fu.listOrgFollowUps(this.db, orgId);
  }

  async listPatientFollowUps(orgId: string, patientId: string): Promise<FollowUp[]> {
    return fu.listPatientFollowUps(this.db, orgId, patientId);
  }

  async listContactAttempts(orgId: string, followUpId: string): Promise<ContactAttempt[]> {
    return fu.listContactAttempts(this.db, orgId, followUpId);
  }

  async createFollowUp(orgId: string, patientId: string, patientName: string, creator: fu.FollowUpActor, input: fu.FollowUpInput): Promise<string> {
    return fu.createFollowUp(this.db, orgId, patientId, patientName, creator, input);
  }

  async logContactAttempt(orgId: string, followUpId: string, outcome: ContactOutcome, admin: fu.FollowUpActor): Promise<void> {
    return fu.logContactAttempt(this.db, orgId, followUpId, outcome, admin);
  }

  async bookFollowUp(orgId: string, followUpId: string, bookedFor: string): Promise<void> {
    return fu.bookFollowUp(this.db, orgId, followUpId, bookedFor);
  }

  async declineFollowUp(orgId: string, followUpId: string): Promise<void> {
    return fu.declineFollowUp(this.db, orgId, followUpId);
  }

  async markDidNotAttend(orgId: string, followUpId: string): Promise<void> {
    return fu.markDidNotAttend(this.db, orgId, followUpId);
  }

  async listOrgAppointments(orgId: string, from: Date, to: Date): Promise<Appointment[]> {
    return ap.listOrgAppointments(this.db, orgId, from, to);
  }

  async listPatientAppointments(orgId: string, patientId: string): Promise<Appointment[]> {
    return ap.listPatientAppointments(this.db, orgId, patientId);
  }

  async bookAppointment(orgId: string, admin: ap.AppointmentActor, input: ap.BookingInput): Promise<string> {
    return ap.bookAppointment(this.db, orgId, admin, input);
  }

  async moveAppointment(orgId: string, appointmentId: string, input: ap.MoveInput, admin?: ap.AppointmentActor): Promise<void> {
    return ap.moveAppointment(this.db, orgId, appointmentId, input, admin);
  }

  async confirmAppointment(orgId: string, appointmentId: string): Promise<void> {
    return ap.confirmAppointment(this.db, orgId, appointmentId);
  }

  async checkInAppointment(orgId: string, appointmentId: string, admin: ap.AppointmentActor): Promise<void> {
    return ap.checkInAppointment(this.db, orgId, appointmentId, admin);
  }

  async markNoShow(orgId: string, appointmentId: string, admin: ap.AppointmentActor): Promise<void> {
    return ap.markNoShow(this.db, orgId, appointmentId, admin);
  }

  async cancelAppointment(orgId: string, appointmentId: string, reason: string, admin: ap.AppointmentActor, requestId?: string): Promise<void> {
    return ap.cancelAppointment(this.db, orgId, appointmentId, reason, admin, requestId);
  }

  // ---- Task 18b: appointment requests ----
  async listWaitingRequests(orgId: string) { return ar.listWaitingRequests(this.db, orgId); }
  async listPatientRequests(orgId: string, patientId: string) { return ar.listPatientRequests(this.db, orgId, patientId); }
  async sendAppointmentRequest(orgId: string, patientId: string, patientUid: string, input: ar.AppointmentRequestInput) {
    return ar.sendAppointmentRequest(this.db, orgId, patientId, patientUid, input);
  }
  async withdrawRequest(orgId: string, requestId: string) { return ar.withdrawRequest(this.db, orgId, requestId); }
  async declineRequest(orgId: string, requestId: string, reply: string, adminUid: string) { return ar.declineRequest(this.db, orgId, requestId, reply, adminUid); }
  async listVisitPrep(orgId: string, patientId: string) { return ar.listVisitPrep(this.db, orgId, patientId); }

  // ---- Task 19: clinical notes ----
  async listSignedNotes(orgId: string, patientId: string) { return nt.listSignedNotes(this.db, orgId, patientId); }
  async listMyDrafts(orgId: string, patientId: string, uid: string) { return nt.listMyDrafts(this.db, orgId, patientId, uid); }
  async createNoteDraft(orgId: string, patientId: string, author: nt.NoteAuthor, input: nt.NewNoteInput) { return nt.createNoteDraft(this.db, orgId, patientId, author, input); }
  async saveNoteDraft(orgId: string, patientId: string, noteId: string, type: ClinicalNote['noteType'], sections: Record<string, string>) {
    return nt.saveNoteDraft(this.db, orgId, patientId, noteId, type, sections);
  }
  async deleteNoteDraft(orgId: string, patientId: string, noteId: string) { return nt.deleteNoteDraft(this.db, orgId, patientId, noteId); }
  async signNote(orgId: string, patientId: string, noteId: string, signer: { uid: string; displayName: string }, closeFollowUpIds: string[] = []) {
    return nt.signNote(this.db, orgId, patientId, noteId, signer, closeFollowUpIds);
  }
  async listNotesSeen(orgId: string, patientId: string) { return nt.listNotesSeen(this.db, orgId, patientId); }
  async markNoteSeen(orgId: string, patientId: string, noteId: string) { return nt.markNoteSeen(this.db, orgId, patientId, noteId); }
  async listNoteComments(orgId: string, patientId: string, noteId: string) { return nt.listNoteComments(this.db, orgId, patientId, noteId); }
  async addNoteComment(orgId: string, patientId: string, noteId: string, author: nt.NoteAuthor, text: string) {
    return nt.addNoteComment(this.db, orgId, patientId, noteId, author, text);
  }

  async startVisit(orgId: string, appointmentId: string): Promise<void> {
    return ap.startVisit(this.db, orgId, appointmentId);
  }

  async completeVisit(orgId: string, appointmentId: string, provider: ap.AppointmentActor): Promise<void> {
    return ap.completeVisit(this.db, orgId, appointmentId, provider);
  }

  async closeFollowUp(orgId: string, followUpId: string, status: 'done' | 'cancelled', actor: fu.FollowUpActor): Promise<void> {
    return fu.closeFollowUp(this.db, orgId, followUpId, status, actor);
  }

  async changeFollowUpDate(orgId: string, followUpId: string, dueDate: string): Promise<void> {
    return fu.changeFollowUpDate(this.db, orgId, followUpId, dueDate);
  }

  async previewReassign(orgId: string, fromUid: string, toUid: string): Promise<ReassignPreview> {
    return previewReassign(this.db, orgId, fromUid, toUid);
  }

  async reassignPatients(orgId: string, fromUid: string, toUid: string): Promise<{ moved: number; coversEnded: number }> {
    return reassignPatients(this.db, orgId, fromUid, toUid);
  }
}

// ---- Task 15: admin Today work queue ----

const DAY_MS = 24 * 60 * 60 * 1000;
export const INVITE_OVERDUE_DAYS = 7;

export interface WorkQueueInviteInput {
  patientId: string;
  status: string;
  createdAt?: string;
}

/** Builds the queue from the admin's org data. Used by both the Firestore and mock services. */
export function buildAdminWorkQueue(
  patients: PatientRecord[],
  invites: WorkQueueInviteInput[],
  activeTeamPatientIds: Set<string>,
  now: Date = new Date()
): AdminWorkQueue {
  const byOldest = (a: PatientRecord, b: PatientRecord) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
  const sorted = [...patients].sort(byOldest);
  const item = (p: PatientRecord): AdminQueueItem => ({ patientId: p.id, patientName: `${p.firstName} ${p.lastName}` });
  const pending = new Map(invites.filter((i) => i.status === 'pending').map((i) => [i.patientId, i]));

  const invitesWaiting = sorted
    .filter((p) => !p.linkedUserId && pending.has(p.id))
    .map((p) => {
      const created = pending.get(p.id)?.createdAt;
      const daysWaiting = created ? Math.max(0, Math.floor((now.getTime() - Date.parse(created)) / DAY_MS)) : 0;
      return { ...item(p), daysWaiting, overdue: daysWaiting > INVITE_OVERDUE_DAYS };
    })
    .sort((a, b) => b.daysWaiting - a.daysWaiting);

  return {
    invitesWaiting,
    noCareTeam: sorted.filter((p) => !activeTeamPatientIds.has(p.id)).map(item),
    notInvited: sorted.filter((p) => !p.linkedUserId && !pending.has(p.id)).map(item),
  };
}

function isoOf(value: unknown): string | undefined {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') {
    return (value as any).toDate().toISOString();
  }
  return typeof value === 'string' ? value : undefined;
}

/** Admin only (rules deny everyone else): reads files, invites and active team entries of one organisation. */
export async function getAdminWorkQueue(db: Firestore, orgId: string, now: Date = new Date()): Promise<AdminWorkQueue> {
  const [patientSnap, inviteSnap, teamSnap] = await Promise.all([
    getDocs(collection(db, 'organizations', orgId, 'patients')),
    getDocs(collection(db, 'organizations', orgId, 'patient_invites')),
    getDocs(query(collection(db, 'organizations', orgId, 'care_teams'), where('status', '==', 'active'))),
  ]);
  const patients = patientSnap.docs.map((d) => ({ ...(d.data() as PatientRecord), id: d.id }));
  const invites = inviteSnap.docs.map((d) => ({
    patientId: d.id,
    status: d.data().status as string,
    createdAt: isoOf(d.data().createdAt),
  }));
  const active = new Set(
    teamSnap.docs.filter((d) => isEntryLive(toMemberRecord(d.id, d.data()))).map((d) => d.data().patientId as string)
  );
  return buildAdminWorkQueue(patients, invites, active, now);
}

import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  reload,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  type Auth,
} from 'firebase/auth';

/**
 * Firestore Session Service:
 * Manages Firebase Auth state and loads user documents from Firestore /users/{uid}.
 * Follows injectable constructor pattern: accepts (auth, db).
 */
export class FirestoreSessionService implements SessionService {
  private auth: Auth;
  private db: Firestore;
  private state: SessionState = { status: 'loading', user: null };
  private listeners: Set<(state: SessionState) => void> = new Set();
  private unsubscribeAuth?: () => void;
  private unsubscribeUserDoc?: () => void;
  private authGeneration = 0;

  constructor(auth: Auth, db: Firestore) {
    this.auth = auth;
    this.db = db;

    this.unsubscribeAuth = onAuthStateChanged(this.auth, (firebaseUser) => {
      if (this.unsubscribeUserDoc) {
        this.unsubscribeUserDoc();
        this.unsubscribeUserDoc = undefined;
      }

      if (!firebaseUser) {
        this.authGeneration++;
        this.state = { status: 'signedOut', user: null };
        this.notify();
        return;
      }

      this.state = { status: 'loading', user: null };
      this.notify();

      // Task 10: the platform owner is recognised by its auth claim only and
      // has no /users document. Ignore results from an earlier sign-in.
      const generation = ++this.authGeneration;
      hasPlatformOwnerClaim(firebaseUser)
        .catch(() => false)
        .then((isPlatformOwner) => {
          if (generation !== this.authGeneration) return;
          if (isPlatformOwner) {
            this.state = {
              status: 'signedIn',
              user: null,
              platformOwner: { uid: firebaseUser.uid, email: firebaseUser.email ?? undefined },
            };
            this.notify();
            return;
          }
          this.watchUserDoc(firebaseUser.uid);
        });
    });
  }

  private authInfo() {
    const u = this.auth.currentUser;
    return { authUid: u?.uid ?? null, authEmail: u?.email ?? null, emailVerified: u?.emailVerified ?? false };
  }

  private watchUserDoc(uid: string) {
    if (this.unsubscribeUserDoc) {
      this.unsubscribeUserDoc();
      this.unsubscribeUserDoc = undefined;
    }
    const uRef = doc(this.db, 'users', uid);
    this.unsubscribeUserDoc = onSnapshot(
      uRef,
      (uSnap) => {
        if (uSnap.exists()) {
          const data = uSnap.data() as UserRecord;
          this.state = {
            status: 'signedIn',
            user: { ...data, uid: uSnap.id },
            ...this.authInfo(),
          };
        } else {
          // Signed in but no /users document -> distinct notSetUp state
          this.state = { status: 'notSetUp', user: null, ...this.authInfo() };
        }
        this.notify();
      },
      (err: any) => {
        // Failed read (e.g., permission-denied or error) -> error state
        this.state = {
          status: 'error',
          user: null,
          errorMessage: err?.message || String(err),
        };
        this.notify();
      }
    );
  }

  getState(): SessionState {
    return { ...this.state };
  }

  getCurrentUser(): UserRecord | null {
    return this.state.user ? { ...this.state.user } : null;
  }

  subscribe(callback: (state: SessionState) => void): () => void {
    this.listeners.add(callback);
    callback(this.getState());
    return () => {
      this.listeners.delete(callback);
    };
  }

  private notify() {
    const currentState = this.getState();
    for (const listener of this.listeners) {
      listener(currentState);
    }
  }

  async signIn(email: string, password: string): Promise<void> {
    await signInWithEmailAndPassword(this.auth, email, password);
  }

  async signOut(): Promise<void> {
    await firebaseSignOut(this.auth);
  }

  async sendPasswordReset(email: string): Promise<void> {
    await firebaseSendPasswordResetEmail(this.auth, email);
  }

  async createAccount(email: string, password: string): Promise<void> {
    const cred = await createUserWithEmailAndPassword(this.auth, email, password);
    await sendEmailVerification(cred.user);
  }

  async sendVerificationEmail(): Promise<void> {
    if (this.auth.currentUser) await sendEmailVerification(this.auth.currentUser);
  }

  async refreshSession(): Promise<void> {
    const u = this.auth.currentUser;
    if (!u) return;
    await reload(u);
    // New token so firestore.rules sees email_verified == true.
    await u.getIdToken(true);
    this.watchUserDoc(u.uid);
  }

  destroy() {
    if (this.unsubscribeUserDoc) {
      this.unsubscribeUserDoc();
    }
    if (this.unsubscribeAuth) {
      this.unsubscribeAuth();
    }
  }
}
