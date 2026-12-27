import type {
  PatientRecord,
  UserRecord,
  PatientOrgCareTeam,
  CareTeamMemberRecord,
  ClinicalNote,
  VitalRecord,
  PrescriptionRecord,
  IdType,
  PatientInvite,
  CareMessage,
  MentionNotice
} from '../types';
import type { PostMessageInput } from './messages';
export type { PostMessageInput, MessageAuthor } from './messages';
import type { PatientFileDecision, PatientIdentityInput, NewPatientInput } from './patientMatching';
import type { StaffProfileUpdate } from './staffProfile';
import type { OrganizationSummary } from './platformOwner';

export type { OrganizationSummary } from './platformOwner';
export type { CoverPreview, CoverPreviewPatient, StartCoverInput, CoverChange, ReassignPreview } from './careTeams';
import type { CoverPreview, StartCoverInput, CoverChange, ReassignPreview } from './careTeams';
import type { StaffAbsence, CareRequest, CareRequestStatus, FollowUp, ContactAttempt, ContactOutcome } from '../types';
import type { FollowUpActor, FollowUpInput } from './followups';
import type { AppointmentActor, BookingInput, MoveInput } from './appointments';
import type { Appointment, AppointmentRequest, VisitPrepNote, NoteComment } from '../types';
import type { NewNoteInput, NoteAuthor, SignResult } from './notes';
export type { NewNoteInput, NoteAuthor, SignResult } from './notes';
import type { AppointmentRequestInput } from './appointmentRequests';
export type { AppointmentRequestInput } from './appointmentRequests';
export type { AppointmentActor, BookingInput, MoveInput, AppointmentProvider } from './appointments';
export type { FollowUpActor, FollowUpInput } from './followups';
import type { RequestActor, RequestInput } from './requests';
export type { RequestActor, RequestInput } from './requests';

export type { StaffProfileUpdate } from './staffProfile';

export type { PatientFileDecision, PatientIdentityInput, NewPatientInput } from './patientMatching';

export interface StaffPatientRow {
  patient: PatientRecord;
  memberRole: 'clinician' | 'nurse';
}

export type PatientLoadResult =
  | { status: 'fulfilled'; value: StaffPatientRow }
  | { status: 'rejected'; reason: string; patientId: string; memberRole: 'clinician' | 'nurse' };

export interface PatientChartData {
  patient: PatientRecord;
  careTeam: CareTeamMemberRecord[];
  vitals: VitalRecord[];
  finalNotes: ClinicalNote[];
  myDrafts: ClinicalNote[];
  prescriptions: PrescriptionRecord[];
}

/** Task 15: one patient in an admin work-queue card (names only, never clinical data). */
export interface AdminQueueItem {
  patientId: string;
  patientName: string;
}

export interface AdminQueueInvite extends AdminQueueItem {
  daysWaiting: number;
  overdue: boolean;
}

/** Task 15: what the admin's Today screen needs to show. Oldest work first. */
export interface AdminWorkQueue {
  invitesWaiting: AdminQueueInvite[];
  noCareTeam: AdminQueueItem[];
  notInvited: AdminQueueItem[];
}

export interface DataService {
  getStaffPatients(orgId: string, staffUid: string): Promise<PatientLoadResult[]>;
  getPatient(orgId: string, patientId: string): Promise<PatientRecord | null>;
  getUser(userId: string): Promise<UserRecord | null>;
  getMyCareTeams(patientUid: string): Promise<PatientOrgCareTeam[]>;
  getPatientChart(orgId: string, patientId: string, uid: string): Promise<PatientChartData>;
  /** Task 14a: the patient–care team conversation, oldest first. */
  listMessages(orgId: string, patientId: string): Promise<CareMessage[]>;
  /** Task 14a: post a message; each @mentioned team member gets a notice. Returns the message id. */
  postMessage(input: PostMessageInput): Promise<string>;
  /** Task 14a: the signed-in person's mention notices, newest first. */
  listMyMentions(uid: string): Promise<MentionNotice[]>;
  markMentionRead(uid: string, noticeId: string): Promise<void>;
  /** Task 13 (admin): the invite on a patient file, if any. */
  getPatientInvite(orgId: string, patientId: string): Promise<PatientInvite | null>;
  /** Task 13 (admin): invite an email to link to an unlinked patient file. */
  invitePatient(orgId: string, patientId: string, email: string, adminUid: string): Promise<PatientInvite>;
  /** Task 13 (admin): cancel a pending invite. */
  cancelPatientInvite(orgId: string, patientId: string): Promise<void>;
  /** Task 13 (patient): pending invites for their verified email. */
  listMyInvites(email: string): Promise<PatientInvite[]>;
  /** Task 13 (patient): accept an invite, creating the patient account if needed. */
  claimInvite(invite: PatientInvite, uid: string, email: string): Promise<void>;
  /** Task 8 (admin): search by ID, then name + DOB. Must run before any file is created. */
  searchPatientFiles(orgId: string, input: PatientIdentityInput): Promise<PatientFileDecision>;
  /** Task 8 (admin): re-runs the search and creates the file only if it allows creation. */
  createPatientFile(orgId: string, input: NewPatientInput): Promise<PatientRecord>;
  /** Task 8 (admin): adds an identity document to a file that has none. */
  addPatientId(orgId: string, patientId: string, idType: IdType, idNumber: string): Promise<PatientRecord>;
  /** Task 9: the organisation's clinicians and nurses (any staff member of that organisation). */
  listOrgStaff(orgId: string): Promise<UserRecord[]>;
  /** Task 9 (admin): every patient file in the organisation, for the directory's care-team filter. */
  listOrgPatients(orgId: string): Promise<PatientRecord[]>;
  /** Task 9: user ids on the patient's active care team (admin, or an active member of that team). */
  getActiveTeamMemberIds(orgId: string, patientId: string): Promise<string[]>;
  /** Task 9 (admin): set or clear a staff member's specialty and seniority. */
  updateStaffProfile(staff: Pick<UserRecord, 'uid' | 'role'>, update: StaffProfileUpdate): Promise<void>;
  /** Task 10 (platform owner only): every organisation, for the directory's Clinic selector. */
  listOrganizations(): Promise<OrganizationSummary[]>;
  /** Task 11 (admin): every care team entry for the patient, active and removed. */
  getCareTeam(orgId: string, patientId: string): Promise<CareTeamMemberRecord[]>;
  /** Task 11 (admin): add a clinician or nurse, or re-activate a removed member. */
  addCareTeamMember(orgId: string, patientId: string, staffUid: string): Promise<void>;
  /** Task 11 (admin): mark an active member removed. Nothing is deleted. */
  removeCareTeamMember(orgId: string, patientId: string, staffUid: string): Promise<void>;
  /** Task 15 (admin): pending invites, files with no active team, files not yet invited. */
  getAdminWorkQueue(orgId: string): Promise<AdminWorkQueue>;
  /** Task 16a (admin): which of the absent person's patients the cover person would pick up. */
  previewCover(orgId: string, staffUid: string, coverUid: string): Promise<CoverPreview>;
  /** Task 16a (admin): record an absence and add time-limited cover entries. */
  startCover(orgId: string, adminUid: string, input: StartCoverInput): Promise<{ absenceId: string; covered: number }>;
  /** Task 16a (admin): end now, cancel before it starts, or change the end date. */
  changeCoverEnd(orgId: string, absenceId: string, change: CoverChange): Promise<void>;
  /** Task 16a (admin): the organisation's absences. */
  listAbsences(orgId: string): Promise<StaffAbsence[]>;
  /** Task 14b (care team or linked patient): requests and actions on a patient file. */
  listRequests(orgId: string, patientId: string): Promise<CareRequest[]>;
  /** Task 14b (care team): create; the creator owns it. */
  createRequest(orgId: string, patientId: string, owner: RequestActor, input: RequestInput): Promise<string>;
  /** Task 14b (owner): change the wording or due date. */
  updateRequest(orgId: string, patientId: string, requestId: string, input: RequestInput): Promise<void>;
  /** Task 14b: team marks done or reopens; patient marks an "asking you" item done. */
  setRequestStatus(orgId: string, patientId: string, requestId: string, status: CareRequestStatus, actor: RequestActor): Promise<void>;
  /** Task 17a (admin): every follow-up of the clinic. */
  listOrgFollowUps(orgId: string): Promise<FollowUp[]>;
  /** Task 17a (care team): one patient's follow-ups. */
  listPatientFollowUps(orgId: string, patientId: string): Promise<FollowUp[]>;
  /** Task 17a (admin or care team): the contact log, oldest first. */
  listContactAttempts(orgId: string, followUpId: string): Promise<ContactAttempt[]>;
  /** Task 17a (care team). */
  createFollowUp(orgId: string, patientId: string, patientName: string, creator: FollowUpActor, input: FollowUpInput): Promise<string>;
  /** Task 17a (admin): the 3rd failed attempt marks the patient unreachable. */
  logContactAttempt(orgId: string, followUpId: string, outcome: ContactOutcome, admin: FollowUpActor): Promise<void>;
  bookFollowUp(orgId: string, followUpId: string, bookedFor: string): Promise<void>;
  declineFollowUp(orgId: string, followUpId: string): Promise<void>;
  /** Task 18a (admin): the clinic's appointments starting in [from, to). */
  listOrgAppointments(orgId: string, from: Date, to: Date): Promise<Appointment[]>;
  /** Task 18a (care team): one patient's appointments. */
  listPatientAppointments(orgId: string, patientId: string): Promise<Appointment[]>;
  /** Task 18a (admin): book; from a follow-up, the follow-up is marked Booked. */
  bookAppointment(orgId: string, admin: AppointmentActor, input: BookingInput): Promise<string>;
  /** Pass admin to approve input.requestId in the same save. */
  moveAppointment(orgId: string, appointmentId: string, input: MoveInput, admin?: AppointmentActor): Promise<void>;
  confirmAppointment(orgId: string, appointmentId: string): Promise<void>;
  checkInAppointment(orgId: string, appointmentId: string, admin: AppointmentActor): Promise<void>;
  markNoShow(orgId: string, appointmentId: string, admin: AppointmentActor): Promise<void>;
  cancelAppointment(orgId: string, appointmentId: string, reason: string, admin: AppointmentActor, requestId?: string): Promise<void>;

  // Task 18b: appointment requests from the patient
  listWaitingRequests(orgId: string): Promise<AppointmentRequest[]>;
  listPatientRequests(orgId: string, patientId: string): Promise<AppointmentRequest[]>;
  sendAppointmentRequest(orgId: string, patientId: string, patientUid: string, input: AppointmentRequestInput): Promise<string>;
  withdrawRequest(orgId: string, requestId: string): Promise<void>;
  declineRequest(orgId: string, requestId: string, reply: string, adminUid: string): Promise<void>;
  /** Care team or patient only; the admin is refused. */
  listVisitPrep(orgId: string, patientId: string): Promise<VisitPrepNote[]>;

  // Task 19: clinical notes
  listSignedNotes(orgId: string, patientId: string): Promise<ClinicalNote[]>;
  listMyDrafts(orgId: string, patientId: string, uid: string): Promise<ClinicalNote[]>;
  createNoteDraft(orgId: string, patientId: string, author: NoteAuthor, input: NewNoteInput): Promise<string>;
  saveNoteDraft(orgId: string, patientId: string, noteId: string, type: ClinicalNote['noteType'], sections: Record<string, string>): Promise<void>;
  deleteNoteDraft(orgId: string, patientId: string, noteId: string): Promise<void>;
  /** Also completes the author's own visit and closes the chosen booked follow-ups, in one save. */
  signNote(orgId: string, patientId: string, noteId: string, signer: { uid: string; displayName: string }, closeFollowUpIds?: string[]): Promise<SignResult>;
  listNotesSeen(orgId: string, patientId: string): Promise<Set<string>>;
  markNoteSeen(orgId: string, patientId: string, noteId: string): Promise<void>;
  /** Care team only. */
  listNoteComments(orgId: string, patientId: string, noteId: string): Promise<NoteComment[]>;
  addNoteComment(orgId: string, patientId: string, noteId: string, author: NoteAuthor, text: string): Promise<void>;
  /** Task 18a (the appointment's provider). */
  startVisit(orgId: string, appointmentId: string): Promise<void>;
  completeVisit(orgId: string, appointmentId: string, provider: AppointmentActor): Promise<void>;
  /** Task 17c (admin): no-show; back to To contact, not a failed attempt. */
  markDidNotAttend(orgId: string, followUpId: string): Promise<void>;
  /** Task 17a (care team): done or cancelled. */
  closeFollowUp(orgId: string, followUpId: string, status: 'done' | 'cancelled', actor: FollowUpActor): Promise<void>;
  changeFollowUpDate(orgId: string, followUpId: string, dueDate: string): Promise<void>;
  /** Task 14b (patient): clear the New marker. */
  markRequestsSeen(orgId: string, patientId: string, requestIds: string[]): Promise<void>;
  /** Task 16b (admin): what moving every patient from one person to another would do. */
  previewReassign(orgId: string, fromUid: string, toUid: string): Promise<ReassignPreview>;
  /** Task 16b (admin): permanent move; ends cover around the old person. */
  reassignPatients(orgId: string, fromUid: string, toUid: string): Promise<{ moved: number; coversEnded: number }>;
}
