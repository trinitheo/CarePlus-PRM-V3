/**
 * CarePlus v2 - Core Types
 * Only 4 roles permitted in v1: clinician, nurse, patient, admin
 */

import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'clinician' | 'nurse' | 'patient' | 'admin';

export interface UserRecord {
  uid: string;
  role: UserRole;
  displayName: string;
  phone?: string;
  email?: string;
  orgId?: string;
  createdAt?: string;
  /** Task 9: clinicians and nurses only; one of SPECIALTIES. Set by admin. */
  specialty?: string;
  /** Task 9: clinicians only. Set by admin. Shown as (S)/(J)/(I) after the name. */
  seniority?: 'senior' | 'junior' | 'intern';
}

export type Gender = 'male' | 'female' | 'other' | 'undisclosed';

/** Identity document used to tell apart people with the same name and DOB. */
export type IdType = 'national_id' | 'drivers_permit';

export interface PatientRecord {
  id: string;
  mrn: string;
  firstName: string;
  lastName: string;
  dob: string;
  gender: Gender;
  email: string;
  phone: string;
  orgName: string;
  linkedUserId?: string;
  createdAt: string;
  /** Set together with idNumber, or not at all. Locked once set. */
  idType?: IdType;
  /** Stored normalised: capitals and digits only. */
  idNumber?: string;
}

export interface PatientCareTeamMember {
  userId: string;
  displayName: string;
  role: 'clinician' | 'nurse';
  /** Task 16a: set when this person is covering for someone. */
  coverForName?: string;
  endsAt?: string;
}

export interface PatientOrgCareTeam {
  orgId: string;
  orgName: string;
  patientId: string;
  members: PatientCareTeamMember[];
}

export type CareTeamStatus = 'active' | 'removed';

export interface CareTeamMemberRecord {
  id?: string;
  patientId: string;
  userId: string;
  role: 'clinician' | 'nurse';
  status: CareTeamStatus;
  /** Copied from the staff account when added; the rules check it matches. */
  displayName?: string;
  /** When the entry was first created (stored field). */
  createdAt?: string;
  joinedAt?: string;
  removedAt?: string;
  /** Task 16a: cover entries only. Access counts only from startsAt until endsAt. */
  coverFor?: string;
  coverForName?: string;
  absenceId?: string;
  startsAt?: string;
  endsAt?: string;
}

/** Task 16a: one staff absence and who covers it. */
export type StaffAbsenceStatus = 'active' | 'ended' | 'cancelled';

export interface StaffAbsence {
  id: string;
  staffUid: string;
  staffName: string;
  coverUid: string;
  coverName: string;
  startsAt: string;
  endsAt: string;
  status: StaffAbsenceStatus;
  createdAt?: string;
}

/** Task 19: the kinds of clinical note. */
export type NoteType = 'soap' | 'progress' | 'referral' | 'procedure' | 'intake';

/** organizations/{orgId}/patients/{patientId}/notes/{id} */
export interface ClinicalNote {
  id?: string;
  patientId?: string;
  authorId: string;
  /** From the author's account at writing time. */
  authorName: string;
  /** 'nurse' notes are always shown as a nurse's note. */
  authorRole: 'clinician' | 'nurse';
  noteType: NoteType;
  /** Section key -> text. Only written sections are stored. */
  sections: Record<string, string>;
  status: 'draft' | 'final';
  createdAt: Timestamp;
  updatedAt?: Timestamp;
  finalisedAt?: Timestamp;
  /** A correction of this signed note. */
  correctsId?: string;
  /** A visit note for this appointment. */
  appointmentId?: string;
}

export type VitalSource = 'clinic' | 'patient';
export type GlucoseContext = 'fasting' | 'random' | 'postprandial';
export type ConsciousnessLevel = 'A' | 'C' | 'V' | 'P' | 'U';

export interface VitalRecord {
  id?: string;
  patientId?: string;
  authorId: string;
  source: VitalSource;
  recordedAt: string;
  createdAt: string;
  correctsId?: string;
  systolic?: number;
  diastolic?: number;
  heartRate?: number;
  respRate?: number;
  tempC?: number;
  spo2?: number;
  weightKg?: number;
  glucoseMgDl?: number;
  glucoseContext?: GlucoseContext;
  consciousness?: ConsciousnessLevel;
  onOxygen?: boolean;
}

export interface PrescriptionRecord {
  id?: string;
  patientId?: string;
  authorId: string;
  medication: string;
  dose: string;
  route: string;
  frequency: string;
  instructions?: string;
  status: 'active' | 'discontinued';
  createdAt: string;
  discontinuedAt?: string;
  discontinuedBy?: string;
  correctsId?: string;
}

/** Task 13: an admin's invite for a patient to link their own login to a patient file. */
export type PatientInviteStatus = 'pending' | 'claimed' | 'cancelled';

export interface PatientInvite {
  orgId: string;
  patientId: string;
  email: string;
  patientName: string;
  orgName: string;
  status: PatientInviteStatus;
  createdAt?: string;
  claimedAt?: string;
}

/** Task 14a: a message in the shared patient–care team conversation. */
export interface CareMessage {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: 'patient' | 'clinician' | 'nurse';
  authorSeniority?: 'senior' | 'junior' | 'intern';
  body: string;
  createdAt: string;
}

/** Task 14a: a "you were mentioned" notice in a staff member's inbox. */
export interface MentionNotice {
  id: string;
  orgId: string;
  patientId: string;
  messageId: string;
  patientName: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  read: boolean;
}

/** Task 14b: something a team member is asking of the patient, or doing for them. */
export type CareRequestKind = 'asking' | 'doing';
export type CareRequestStatus = 'open' | 'done';

export interface CareRequest {
  id: string;
  kind: CareRequestKind;
  title: string;
  details?: string;
  /** YYYY-MM-DD */
  dueDate?: string;
  status: CareRequestStatus;
  ownerId: string;
  ownerName: string;
  ownerRole: UserRole;
  createdAt: string;
  updatedAt: string;
  doneAt?: string;
  doneBy?: string;
  doneByName?: string;
  /** false until the patient has seen the latest change. */
  patientSeen: boolean;
}

// ---- Task 17a: follow-ups ----
export type FollowUpLabel = 'review' | 'results' | 'medication' | 'post_procedure' | 'annual' | 'vaccination' | 'other';
export type FollowUpStatus = 'to_contact' | 'booked' | 'unreachable' | 'declined' | 'done' | 'cancelled';
export type ContactOutcome = 'no_answer' | 'left_message' | 'messaged' | 'contact_made';

/** organizations/{orgId}/followups/{id}: front-desk facts only, never clinical detail. */
export interface FollowUp {
  id: string;
  patientId: string;
  patientName: string;
  label: FollowUpLabel;
  otherText?: string;
  /** "See by" date, YYYY-MM-DD. */
  dueDate: string;
  status: FollowUpStatus;
  failedAttempts: number;
  attemptCount: number;
  bookedFor?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  closedBy?: string;
  closedByName?: string;
  closedByNoteId?: string;
  /** Task 18a: the appointment this follow-up is booked to. */
  appointmentId?: string;
}

export interface ContactAttempt {
  id: string;
  outcome: ContactOutcome;
  at: string;
  by: string;
  byName: string;
}

// ---- Task 18a: appointments ----
export type AppointmentStatus = 'scheduled' | 'confirmed' | 'checked_in' | 'in_progress' | 'completed' | 'no_show' | 'cancelled';

/** organizations/{orgId}/appointments/{id}: front-desk facts only, never clinical detail. */
export interface Appointment {
  id: string;
  patientId: string;
  patientName: string;
  providerId: string;
  providerName: string;
  providerRole: 'clinician' | 'nurse';
  startsAt: string;
  endsAt: string;
  label: FollowUpLabel;
  otherText?: string;
  room?: string;
  followUpId?: string;
  /** Task 18b: booked from this patient request. */
  requestId?: string;
  status: AppointmentStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  checkedInAt?: string;
  startedAt?: string;
  completedAt?: string;
  noShowAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
}

// ---- Task 18b: appointment requests from the patient ----
export type AppointmentRequestKind = 'new' | 'reschedule' | 'cancel';
export type AppointmentRequestStatus = 'waiting' | 'approved' | 'declined' | 'withdrawn';
export type TimeOfDay = 'morning' | 'afternoon' | 'any';

/** organizations/{orgId}/appointment_requests/{id}: front-desk facts only. */
export interface AppointmentRequest {
  id: string;
  patientId: string;
  patientName: string;
  kind: AppointmentRequestKind;
  appointmentId?: string;
  followUpId?: string;
  label?: FollowUpLabel;
  otherText?: string;
  fromDate?: string;
  toDate?: string;
  timeOfDay?: TimeOfDay;
  /** For the front desk: scheduling needs. */
  schedulingNote?: string;
  status: AppointmentRequestStatus;
  reply?: string;
  resultAppointmentId?: string;
  createdAt: string;
  updatedAt: string;
}

/** patients/{patientId}/visit_prep/{requestId}: the patient's note to the care team. */
export interface VisitPrepNote {
  id: string;
  text: string;
  createdAt: string;
}

/** Task 19: a care-team comment on a signed note (never shown to the patient). */
export interface NoteComment {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: 'clinician' | 'nurse';
  text: string;
  createdAt: unknown;
}
