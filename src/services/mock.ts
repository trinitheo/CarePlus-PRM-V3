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
} from './types';
import type { IdType, PatientInvite, CareMessage, MentionNotice, StaffAbsence, CareRequest, CareRequestStatus } from '../types';
import { RequestError, validateRequest, type RequestActor, type RequestInput } from './requests';
import { CONTACT_OUTCOMES, FollowUpError, UNREACHABLE_AFTER, validateFollowUp, type FollowUpActor, type FollowUpInput } from './followups';
import type { FollowUp, ContactAttempt, ContactOutcome, Appointment, AppointmentRequest, VisitPrepNote, NoteComment } from '../types';
import { AppointmentRequestError, MAX_NOTE, type AppointmentRequestInput } from './appointmentRequests';
import { cleanSections, MAX_COMMENT, NoteError, type NewNoteInput, type NoteAuthor, type SignResult } from './notes';
import { AppointmentError, type AppointmentActor, type BookingInput, type MoveInput } from './appointments';
import { MessageError, mentionNoticeId, validateMessage, type PostMessageInput } from './messages';
import { PatientInviteError, normalizeInviteEmail, validateInviteEmail } from './patientInvites';
import {
  classifyNameMatches,
  cleanIdentityInput,
  decidePatientFile,
  formatMrn,
  idRegistryKey,
  isValidIdNumber,
  normaliseIdNumber,
  PatientFileError,
  validateIdentityInput,
} from './patientMatching';
import type { SessionService, SessionState } from './session';
import { validateStaffProfileUpdate, type StaffProfileUpdate } from './staffProfile';
import type { OrganizationSummary } from './platformOwner';
import {
  CareTeamError,
  careTeamEntryId,
  isEntryLive,
  validateCoverInput,
  type CoverChange,
  type CoverPreview,
  type ReassignPreview,
  type StartCoverInput,
} from './careTeams';

/** Dev switcher id for the mock platform owner. Mirrors the platformOwner auth claim; there is no user document. */
export const MOCK_PLATFORM_OWNER_UID = 'platform_owner';
import { CANONICAL_SEED } from './seed';
import { buildAdminWorkQueue } from './firestore';

export class MockDataService implements DataService {
  private users: Map<string, UserRecord>;
  private patients: Map<string, { orgId: string; patient: PatientRecord }>;
  private careTeams: { orgId: string; record: CareTeamMemberRecord }[];
  private absences: { orgId: string; absence: StaffAbsence }[] = [];
  private vitals: { orgId: string; patientId: string; record: VitalRecord }[];
  private notes: { orgId: string; patientId: string; record: ClinicalNote }[];
  private prescriptions: { orgId: string; patientId: string; record: PrescriptionRecord }[];
  // Task 8: in-memory stand-ins for the registries and MRN counter (keys are `${orgId}/...`)
  private orgNames = new Map<string, string>();
  private mrnRegistry = new Map<string, string>();
  private idRegistry = new Map<string, string>();
  private mrnCounters = new Map<string, number>();
  // Task 13: invites keyed by `${orgId}/${patientId}`
  private invites = new Map<string, PatientInvite>();
  // Task 14a: messages and per-user mention notices
  private messages: { orgId: string; patientId: string; record: CareMessage }[] = [];
  private requests: { orgId: string; patientId: string; record: CareRequest }[] = [];
  private followups: { orgId: string; record: FollowUp; attempts: ContactAttempt[] }[] = [];
  private appointments: { orgId: string; record: Appointment }[] = [];
  private apptRequests: { orgId: string; record: AppointmentRequest }[] = [];
  private visitPrep: { orgId: string; patientId: string; record: VisitPrepNote }[] = [];
  private mentions = new Map<string, MentionNotice[]>();

  constructor() {
    this.users = new Map();
    this.patients = new Map();
    this.careTeams = [];
    this.vitals = [];
    this.notes = [];
    this.prescriptions = [];
    this.reset();
  }

  public reset() {
    this.users.clear();
    this.patients.clear();
    this.careTeams = [];
    this.vitals = [];
    this.notes = [];
    this.noteSeen?.clear();
    this.prescriptions = [];
    this.orgNames.clear();
    this.mrnRegistry.clear();
    this.idRegistry.clear();
    this.mrnCounters.clear();
    this.invites.clear();
    this.absences = [];
    this.messages = [];
    this.requests = [];
    this.followups = [];
    this.appointments = [];
    this.apptRequests = [];
    this.visitPrep = [];
    this.mentions.clear();
    for (const org of CANONICAL_SEED.organizations) {
      this.orgNames.set(org.id, org.data.name);
    }

    // 1. First admins
    for (const fa of CANONICAL_SEED.firstAdmins) {
      this.users.set(fa.id, {
        uid: fa.id,
        role: fa.data.role,
        displayName: fa.data.displayName,
        email: fa.data.email,
        phone: fa.data.phone,
        orgId: fa.data.orgId,
      } as any);
    }

    // 2. Staff users
    for (const s of CANONICAL_SEED.staffUsers) {
      this.users.set(s.id, {
        uid: s.id,
        role: s.data.role,
        displayName: s.data.displayName,
        email: s.data.email,
        phone: s.data.phone,
        orgId: s.data.orgId,
        ...(s.data.specialty ? { specialty: s.data.specialty } : {}),
        ...(s.data.seniority ? { seniority: s.data.seniority } : {}),
      } as any);
    }

    // 3. Patient users
    for (const pu of CANONICAL_SEED.patientUsers) {
      this.users.set(pu.id, {
        uid: pu.id,
        role: pu.data.role,
        displayName: pu.data.displayName,
        email: pu.data.email,
        phone: pu.data.phone,
      });
    }

    // 4. Patients
    for (const p of CANONICAL_SEED.patients) {
      this.patients.set(p.entry.id, {
        orgId: p.orgId,
        patient: { ...p.entry.data },
      });
      this.mrnRegistry.set(`${p.orgId}/${p.entry.data.mrn}`, p.entry.id);
    }

    // 5. Care teams
    for (const ct of CANONICAL_SEED.careTeams) {
      this.careTeams.push({
        orgId: ct.orgId,
        record: {
          id: ct.entry.id,
          patientId: ct.entry.data.patientId,
          userId: ct.entry.data.userId,
          role: ct.entry.data.role,
          status: ct.entry.data.status,
          displayName: ct.entry.data.displayName,
          createdAt: ct.entry.data.createdAt,
          joinedAt: ct.entry.data.createdAt,
        },
      });
    }

    // 6. Care team updates
    for (const update of CANONICAL_SEED.careTeamUpdates) {
      const match = this.careTeams.find(
        (ct) => ct.orgId === update.orgId && ct.record.id === update.docId
      );
      if (match) {
        match.record.status = update.data.status;
        match.record.removedAt = update.data.removedAt;
      }
    }

    // 7. Clinical Vitals
    const now = Date.now();
    for (const v of CANONICAL_SEED.vitals) {
      const recAt = new Date(now - v.offsetMs).toISOString();
      const creAt = new Date(now - v.offsetMs).toISOString();
      this.vitals.push({
        orgId: v.orgId,
        patientId: v.patientId,
        record: {
          id: v.id,
          patientId: v.patientId,
          authorId: v.authorId,
          source: v.source,
          recordedAt: recAt,
          createdAt: creAt,
          heartRate: v.heartRate,
          respRate: v.respRate,
          systolic: v.systolic,
          diastolic: v.diastolic,
          tempC: v.tempC,
          spo2: v.spo2,
          consciousness: v.consciousness,
          onOxygen: v.onOxygen,
          glucoseMgDl: v.glucoseMgDl,
          glucoseContext: v.glucoseContext,
          correctsId: v.correctsId,
        },
      });
    }

    // Task 14a: demo messages and the mention notices they produce
    for (const m of CANONICAL_SEED.messages) {
      const createdAt = new Date(now - m.offsetMs).toISOString();
      this.messages.push({
        orgId: m.orgId,
        patientId: m.patientId,
        record: {
          id: m.id,
          authorId: m.authorId,
          authorName: m.authorName,
          authorRole: m.authorRole,
          ...(m.authorSeniority ? { authorSeniority: m.authorSeniority } : {}),
          body: m.body,
          createdAt,
        },
      });
      for (const uid of m.mentions ?? []) {
        this.addMention(uid, m.orgId, m.patientId, m.id, m.authorId, m.authorName, m.body, createdAt);
      }
    }

    // Task 18a: demo appointments
    for (const a of CANONICAL_SEED.appointments) {
      const start = new Date(now + (a.dayOffset ?? 0) * 864e5);
      start.setHours(a.hour, 0, 0, 0);
      const created = new Date(now - 864e5).toISOString();
      const { hour: _h, minutes, dayOffset: _d, orgId, ...rest } = a;
      void _h; void _d;
      this.appointments.push({
        orgId,
        record: {
          ...rest, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60e3).toISOString(),
          createdBy: 'admin_1', createdAt: created, updatedAt: created,
          ...(a.status === 'checked_in' ? { checkedInAt: new Date(now).toISOString() } : {}),
        },
      });
    }

    // Task 18b: demo appointment requests (the care-team note goes in the chart)
    for (const r of CANONICAL_SEED.appointmentRequests) {
      const day = (n: number) => new Date(now + n * 864e5).toLocaleDateString('en-CA');
      const created = new Date(now - 3 * 3600e3).toISOString();
      const { orgId, fromInDays, toInDays, prepNote, ...rest } = r;
      this.apptRequests.push({ orgId, record: { ...rest, fromDate: day(fromInDays), toDate: day(toInDays), status: 'waiting', createdAt: created, updatedAt: created } });
      if (prepNote) this.visitPrep.push({ orgId, patientId: r.patientId, record: { id: r.id, text: prepNote, createdAt: created } });
    }

    // Task 17a: demo follow-ups
    for (const f of CANONICAL_SEED.followups) {
      const day = (n: number) => new Date(now + n * 864e5).toLocaleDateString('en-CA');
      const createdAt = new Date(now - f.offsetMs).toISOString();
      const attempts = f.attempts.map((outcome, i) => ({
        id: `a${i + 1}`, outcome, at: new Date(now - f.offsetMs + (i + 1) * 864e5).toISOString(), by: 'admin_1', byName: 'System Admin',
      }));
      this.followups.push({
        orgId: f.orgId,
        attempts,
        record: {
          id: f.id, patientId: f.patientId, patientName: f.patientName, label: f.label, ...(f.otherText ? { otherText: f.otherText } : {}),
          dueDate: day(f.dueInDays), status: f.status, attemptCount: attempts.length,
          failedAttempts: f.attempts.filter((o) => o !== 'contact_made').length,
          ...(f.bookedInDays !== undefined ? { bookedFor: day(f.bookedInDays) } : {}),
          createdBy: f.createdBy, createdByName: f.createdByName, createdAt, updatedAt: createdAt,
        },
      });
    }

    // Task 14b: demo requests and actions
    for (const r of CANONICAL_SEED.requests) {
      const createdAt = new Date(now - r.offsetMs).toISOString();
      const due = r.dueInDays === undefined ? undefined : new Date(now + r.dueInDays * 864e5).toLocaleDateString('en-CA');
      this.requests.push({
        orgId: r.orgId,
        patientId: r.patientId,
        record: {
          id: r.id, kind: r.kind, title: r.title, ...(r.details ? { details: r.details } : {}), ...(due ? { dueDate: due } : {}),
          status: r.status, ownerId: r.ownerId, ownerName: r.ownerName, ownerRole: r.ownerRole,
          createdAt, updatedAt: createdAt, patientSeen: r.patientSeen,
        },
      });
    }

    // 8. Clinical Notes
    for (const n of CANONICAL_SEED.notes) {
      const creAt = new Date(now - n.offsetMs).toISOString();
      const finAt = n.status === 'final' ? new Date(now - n.offsetMs + 60000).toISOString() : undefined;
      this.notes.push({
        orgId: n.orgId,
        patientId: n.patientId,
        record: {
          id: n.id,
          patientId: n.patientId,
          authorId: n.authorId,
          authorName: n.authorName,
          authorRole: n.authorRole,
          noteType: n.noteType,
          sections: { ...n.sections },
          status: n.status,
          createdAt: creAt as any,
          finalisedAt: finAt as any,
          correctsId: n.correctsId,
        },
      });
    }

    // 9. Prescriptions
    for (const rx of CANONICAL_SEED.prescriptions) {
      const creAt = new Date(now - rx.offsetMs).toISOString();
      const discAt = rx.status === 'discontinued'
        ? new Date(now - (rx.discontinueOffsetMs ?? rx.offsetMs / 2)).toISOString()
        : undefined;
      this.prescriptions.push({
        orgId: rx.orgId,
        patientId: rx.patientId,
        record: {
          id: rx.id,
          patientId: rx.patientId,
          authorId: rx.authorId,
          medication: rx.medication,
          dose: rx.dose,
          route: rx.route,
          frequency: rx.frequency,
          status: rx.status,
          createdAt: creAt,
          discontinuedAt: discAt,
          discontinuedBy: rx.discontinuedBy,
          correctsId: rx.correctsId,
        },
      });
    }
  }

  /** Mock-only: find a seeded or registered account by email. */
  findUserByEmail(email: string): UserRecord | null {
    for (const u of this.users.values()) {
      if (u.email?.toLowerCase() === email) return { ...u };
    }
    return null;
  }

  // Task 14a: messages (same outcomes as messages.ts; rules are proven in test/messages.test.ts)
  private isActiveMember(orgId: string, patientId: string, uid: string): boolean {
    return this.careTeams.some(
      (ct) => ct.orgId === orgId && ct.record.patientId === patientId && ct.record.userId === uid && isEntryLive(ct.record)
    );
  }

  private canReachConversation(orgId: string, patientId: string, uid: string): boolean {
    const pItem = this.patients.get(patientId);
    if (!pItem || pItem.orgId !== orgId) return false;
    return pItem.patient.linkedUserId === uid || this.isActiveMember(orgId, patientId, uid);
  }

  private addMention(
    uid: string, orgId: string, patientId: string, messageId: string,
    authorId: string, authorName: string, body: string, createdAt: string
  ) {
    const p = this.patients.get(patientId)?.patient;
    const list = this.mentions.get(uid) ?? [];
    list.push({
      id: mentionNoticeId(orgId, patientId, messageId),
      orgId, patientId, messageId,
      patientName: p ? `${p.firstName} ${p.lastName}` : patientId,
      authorId, authorName, body, createdAt, read: false,
    });
    this.mentions.set(uid, list);
  }

  async listMessages(orgId: string, patientId: string, uid?: string): Promise<CareMessage[]> {
    if (uid && !this.canReachConversation(orgId, patientId, uid)) {
      throw new MessageError("Permission denied: you are not on this patient's care team.");
    }
    return this.messages
      .filter((m) => m.orgId === orgId && m.patientId === patientId)
      .map((m) => ({ ...m.record }))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  async postMessage(input: PostMessageInput): Promise<string> {
    const { body, mentions } = validateMessage(input);
    const { orgId, patientId, author } = input;
    if (!this.canReachConversation(orgId, patientId, author.uid)) {
      throw new MessageError("Permission denied: you are not on this patient's care team.");
    }
    for (const uid of mentions) {
      if (!this.isActiveMember(orgId, patientId, uid)) {
        throw new MessageError('You can only mention people on the active care team.');
      }
    }
    const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const createdAt = new Date().toISOString();
    this.messages.push({
      orgId,
      patientId,
      record: {
        id,
        authorId: author.uid,
        authorName: author.displayName,
        authorRole: author.role as CareMessage['authorRole'],
        ...(author.seniority ? { authorSeniority: author.seniority } : {}),
        body,
        createdAt,
      },
    });
    for (const uid of mentions) {
      this.addMention(uid, orgId, patientId, id, author.uid, author.displayName, body, createdAt);
    }
    return id;
  }

  async listMyMentions(uid: string): Promise<MentionNotice[]> {
    return (this.mentions.get(uid) ?? [])
      .map((n) => ({ ...n }))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async markMentionRead(uid: string, noticeId: string): Promise<void> {
    const n = (this.mentions.get(uid) ?? []).find((x) => x.id === noticeId);
    if (!n) throw new MessageError('Notice not found.');
    n.read = true;
  }

  // Task 13: patient portal invites (same outcomes as patientInvites.ts; rules are proven in test/patient-invites.test.ts)
  async getPatientInvite(orgId: string, patientId: string): Promise<PatientInvite | null> {
    const inv = this.invites.get(`${orgId}/${patientId}`);
    return inv ? { ...inv } : null;
  }

  async invitePatient(orgId: string, patientId: string, email: string, _adminUid: string): Promise<PatientInvite> {
    const normalized = validateInviteEmail(email);
    const pItem = this.patients.get(patientId);
    if (!pItem || pItem.orgId !== orgId) throw new PatientInviteError('Patient file not found.');
    if (pItem.patient.linkedUserId) {
      throw new PatientInviteError('This patient file is already linked to a patient login.');
    }
    if (this.invites.get(`${orgId}/${patientId}`)?.status === 'claimed') {
      throw new PatientInviteError('This invite has already been accepted.');
    }
    const invite: PatientInvite = {
      orgId,
      patientId,
      email: normalized,
      patientName: `${pItem.patient.firstName} ${pItem.patient.lastName}`,
      orgName: this.orgNames.get(orgId) ?? orgId,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    this.invites.set(`${orgId}/${patientId}`, invite);
    return { ...invite };
  }

  async cancelPatientInvite(orgId: string, patientId: string): Promise<void> {
    const inv = this.invites.get(`${orgId}/${patientId}`);
    if (!inv || inv.status !== 'pending') throw new PatientInviteError('No pending invite to cancel.');
    inv.status = 'cancelled';
  }

  async listMyInvites(email: string): Promise<PatientInvite[]> {
    const e = normalizeInviteEmail(email);
    return Array.from(this.invites.values())
      .filter((i) => i.email === e && i.status === 'pending')
      .map((i) => ({ ...i }));
  }

  async claimInvite(invite: PatientInvite, uid: string, email: string): Promise<void> {
    const inv = this.invites.get(`${invite.orgId}/${invite.patientId}`);
    if (!inv || inv.status !== 'pending' || inv.email !== normalizeInviteEmail(email)) {
      throw new PatientInviteError('This invite is no longer available.');
    }
    const existing = this.users.get(uid);
    if (existing && existing.role !== 'patient') {
      throw new PatientInviteError(
        'This login belongs to a staff account. Register a separate patient login with a different email.'
      );
    }
    const pItem = this.patients.get(invite.patientId);
    if (!pItem || pItem.patient.linkedUserId) throw new PatientInviteError('This patient file is already linked.');
    if (!existing) {
      this.users.set(uid, { uid, role: 'patient', displayName: inv.patientName, email: inv.email } as UserRecord);
    }
    pItem.patient.linkedUserId = uid;
    inv.status = 'claimed';
    inv.claimedAt = new Date().toISOString();
  }

  async getPatientChart(orgId: string, patientId: string, uid: string): Promise<PatientChartData> {
    const pItem = this.patients.get(patientId);
    if (!pItem || pItem.orgId !== orgId) {
      throw new Error(`Patient document ${patientId} not found in ${orgId}`);
    }

    // Care team / Linked patient access check
    const isActiveTeamMember = this.careTeams.some(
      (ct) =>
        ct.orgId === orgId &&
        ct.record.patientId === patientId &&
        ct.record.userId === uid &&
        isEntryLive(ct.record)
    );
    const isLinkedPatient = pItem.patient.linkedUserId === uid;

    if (!isActiveTeamMember && !isLinkedPatient) {
      throw new Error("Permission denied: You're not on this patient's care team.");
    }

    const careTeam = this.careTeams
      .filter((ct) => ct.orgId === orgId && ct.record.patientId === patientId && isEntryLive(ct.record))
      .map((ct) => ({ ...ct.record }));

    const vitals = this.vitals
      .filter((v) => v.orgId === orgId && v.patientId === patientId)
      .map((v) => ({ ...v.record }))
      .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));

    const finalNotes = this.notes
      .filter((n) => n.orgId === orgId && n.patientId === patientId && n.record.status === 'final')
      .map((n) => ({ ...n.record }))
      .sort((a, b) => Date.parse(b.createdAt as any) - Date.parse(a.createdAt as any));

    const myDrafts = this.notes
      .filter((n) => n.orgId === orgId && n.patientId === patientId && n.record.status === 'draft' && n.record.authorId === uid)
      .map((n) => ({ ...n.record }))
      .sort((a, b) => Date.parse(b.createdAt as any) - Date.parse(a.createdAt as any));

    const prescriptions = this.prescriptions
      .filter((rx) => rx.orgId === orgId && rx.patientId === patientId)
      .map((rx) => ({ ...rx.record }))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    return {
      patient: { ...pItem.patient },
      careTeam,
      vitals,
      finalNotes,
      myDrafts,
      prescriptions,
    };
  }

  async getStaffPatients(orgId: string, staffUid: string): Promise<PatientLoadResult[]> {
    // Only active assignments for staffUid in orgId
    const activeMemberships = this.careTeams.filter(
      (ct) => ct.orgId === orgId && ct.record.userId === staffUid && isEntryLive(ct.record)
    );

    const results = await Promise.allSettled(
      activeMemberships.map(async (ct) => {
        const item = this.patients.get(ct.record.patientId);
        if (!item || item.orgId !== orgId) {
          throw new Error(`Patient ${ct.record.patientId} not found in ${orgId}`);
        }
        return {
          patient: item.patient,
          memberRole: ct.record.role,
        } as StaffPatientRow;
      })
    );

    return results.map((res, index) => {
      const ct = activeMemberships[index];
      if (res.status === 'fulfilled') {
        return { status: 'fulfilled', value: res.value };
      } else {
        return {
          status: 'rejected',
          reason: res.reason instanceof Error ? res.reason.message : String(res.reason),
          patientId: ct.record.patientId,
          memberRole: ct.record.role,
        };
      }
    });
  }

  async getPatient(orgId: string, patientId: string): Promise<PatientRecord | null> {
    const item = this.patients.get(patientId);
    if (!item || item.orgId !== orgId) return null;
    return { ...item.patient };
  }

  async getUser(userId: string): Promise<UserRecord | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async getMyCareTeams(patientUid: string): Promise<PatientOrgCareTeam[]> {
    // Find all patients linked to patientUid
    const linkedPatients = Array.from(this.patients.values()).filter(
      (item) => item.patient.linkedUserId === patientUid
    );

    const result: PatientOrgCareTeam[] = [];

    for (const item of linkedPatients) {
      const activeMembers = this.careTeams.filter(
        (ct) =>
          ct.orgId === item.orgId &&
          ct.record.patientId === item.patient.id &&
          isEntryLive(ct.record)
      );

      const members = activeMembers.map((ct) => {
        const user = this.users.get(ct.record.userId);
        return {
          userId: ct.record.userId,
          displayName: user?.displayName || ct.record.userId,
          role: ct.record.role,
          ...(ct.record.coverFor ? { coverForName: ct.record.coverForName, endsAt: ct.record.endsAt } : {}),
        };
      });

      result.push({
        orgId: item.orgId,
        orgName: item.patient.orgName,
        patientId: item.patient.id,
        members,
      });
    }

    return result;
  }

  // ---- Task 8: admin patient files (same decision logic as Firestore) ----

  private orgPatients(orgId: string): PatientRecord[] {
    return Array.from(this.patients.values())
      .filter((item) => item.orgId === orgId)
      .map((item) => ({ ...item.patient }));
  }

  async searchPatientFiles(orgId: string, rawInput: PatientIdentityInput): Promise<PatientFileDecision> {
    const errors = validateIdentityInput(rawInput);
    if (errors.length > 0) throw new PatientFileError(errors.join(' '));
    const input = cleanIdentityInput(rawInput);
    let idHolder: PatientRecord | null = null;
    if (input.idType && input.idNumber) {
      const holderId = this.idRegistry.get(`${orgId}/${idRegistryKey(input.idType, input.idNumber)}`);
      idHolder = holderId ? await this.getPatient(orgId, holderId) : null;
    }
    return decidePatientFile(input, idHolder, classifyNameMatches(this.orgPatients(orgId), input));
  }

  async createPatientFile(orgId: string, rawInput: NewPatientInput): Promise<PatientRecord> {
    const input = cleanIdentityInput(rawInput);
    const decision = await this.searchPatientFiles(orgId, input);
    if (decision.kind !== 'can-create') {
      throw new PatientFileError('A patient file cannot be created until the match is resolved.', decision);
    }
    const next = (this.mrnCounters.get(orgId) ?? 0) + 1;
    const mrn = formatMrn(next);
    if (this.mrnRegistry.has(`${orgId}/${mrn}`)) {
      throw new PatientFileError(`${mrn} is already registered; the MRN counter is out of step.`);
    }
    const id = `patient_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const record: PatientRecord = {
      id,
      mrn,
      firstName: input.firstName,
      lastName: input.lastName,
      dob: input.dob,
      gender: input.gender,
      email: input.email.trim(),
      phone: input.phone.trim(),
      orgName: this.orgNames.get(orgId) ?? orgId,
      createdAt: new Date().toISOString(),
      ...(input.idType && input.idNumber ? { idType: input.idType, idNumber: input.idNumber } : {}),
    };
    this.mrnCounters.set(orgId, next);
    this.patients.set(id, { orgId, patient: record });
    this.mrnRegistry.set(`${orgId}/${mrn}`, id);
    if (record.idType && record.idNumber) {
      this.idRegistry.set(`${orgId}/${idRegistryKey(record.idType, record.idNumber)}`, id);
    }
    return { ...record };
  }

  async addPatientId(orgId: string, patientId: string, idType: IdType, rawIdNumber: string): Promise<PatientRecord> {
    const idNumber = normaliseIdNumber(rawIdNumber);
    if (!isValidIdNumber(idNumber)) throw new PatientFileError('ID number must be 3–30 letters or digits.');
    const item = this.patients.get(patientId);
    if (!item || item.orgId !== orgId) throw new PatientFileError('Patient file not found.');
    if (item.patient.idNumber) throw new PatientFileError('This file already has an ID, and it cannot be changed.');
    const key = `${orgId}/${idRegistryKey(idType, idNumber)}`;
    if (this.idRegistry.has(key)) throw new PatientFileError('This ID is already on another patient file.');
    item.patient = { ...item.patient, idType, idNumber };
    this.idRegistry.set(key, patientId);
    return { ...item.patient };
  }

  // ---- Task 9: clinician directory ----

  async listOrgStaff(orgId: string): Promise<UserRecord[]> {
    return Array.from(this.users.values())
      .filter((u) => u.orgId === orgId && (u.role === 'clinician' || u.role === 'nurse'))
      .map((u) => ({ ...u }));
  }

  async listOrgPatients(orgId: string): Promise<PatientRecord[]> {
    return this.orgPatients(orgId);
  }

  // Task 15: same builder as the Firestore service; access is proven in test/admin-today.test.ts
  async getAdminWorkQueue(orgId: string): Promise<AdminWorkQueue> {
    const invites = Array.from(this.invites.values()).filter((i) => i.orgId === orgId);
    const active = new Set(
      this.careTeams.filter((ct) => ct.orgId === orgId && isEntryLive(ct.record)).map((ct) => ct.record.patientId)
    );
    return buildAdminWorkQueue(this.orgPatients(orgId), invites, active);
  }

  async getActiveTeamMemberIds(orgId: string, patientId: string): Promise<string[]> {
    return this.careTeams
      .filter((ct) => ct.orgId === orgId && ct.record.patientId === patientId && isEntryLive(ct.record))
      .map((ct) => ct.record.userId);
  }

  async updateStaffProfile(staff: Pick<UserRecord, 'uid' | 'role'>, update: StaffProfileUpdate): Promise<void> {
    validateStaffProfileUpdate(staff.role, update);
    const user = this.users.get(staff.uid);
    if (!user) throw new Error('Staff account not found.');
    const next: UserRecord = { ...user };
    delete next.specialty;
    delete next.seniority;
    if (update.specialty) next.specialty = update.specialty;
    if (update.seniority) next.seniority = update.seniority;
    this.users.set(staff.uid, next);
  }

  // ---- Task 10: platform owner ----

  // ---- Task 11: admin builds a patient's care team (same outcomes as careTeams.ts) ----

  async getCareTeam(orgId: string, patientId: string): Promise<CareTeamMemberRecord[]> {
    return this.careTeams
      .filter((ct) => ct.orgId === orgId && ct.record.patientId === patientId)
      .map((ct) => ({ ...ct.record }));
  }

  async addCareTeamMember(orgId: string, patientId: string, staffUid: string): Promise<void> {
    const item = this.patients.get(patientId);
    if (!item || item.orgId !== orgId) throw new CareTeamError('Patient file not found in this organisation.');
    const staff = this.users.get(staffUid);
    if (!staff) throw new CareTeamError('Staff account not found.');
    if (staff.orgId !== orgId) throw new CareTeamError('This person works at another organisation.');
    if (staff.role !== 'clinician' && staff.role !== 'nurse') {
      throw new CareTeamError('Only clinicians and nurses can be on a care team.');
    }
    const id = careTeamEntryId(patientId, staffUid);
    const existing = this.careTeams.find((ct) => ct.orgId === orgId && ct.record.id === id);
    if (!existing) {
      const createdAt = new Date().toISOString();
      this.careTeams.push({
        orgId,
        record: { id, patientId, userId: staffUid, role: staff.role, displayName: staff.displayName, status: 'active', createdAt, joinedAt: createdAt },
      });
      return;
    }
    if (existing.record.coverFor) {
      // Task 16a: a cover entry becomes a regular membership.
      const r = existing.record;
      existing.record = { id: r.id, patientId: r.patientId, userId: r.userId, role: r.role, displayName: r.displayName, status: 'active', createdAt: r.createdAt };
      return;
    }
    if (existing.record.status === 'active') {
      throw new CareTeamError(`${staff.displayName} is already on this care team.`);
    }
    existing.record = { ...existing.record, status: 'active' };
    delete existing.record.removedAt;
  }

  async removeCareTeamMember(orgId: string, patientId: string, staffUid: string): Promise<void> {
    const id = careTeamEntryId(patientId, staffUid);
    const existing = this.careTeams.find((ct) => ct.orgId === orgId && ct.record.id === id);
    if (!existing || existing.record.status !== 'active') {
      throw new CareTeamError('This person is not an active member of the care team.');
    }
    existing.record = { ...existing.record, status: 'removed', removedAt: new Date().toISOString() };
  }

  // ---- Task 16a: absence cover (same outcomes as careTeams.ts; rules are proven in test/staff-cover.test.ts) ----

  async previewCover(orgId: string, staffUid: string, coverUid: string): Promise<CoverPreview> {
    const now = Date.now();
    const mine = (uid: string) => this.careTeams.filter((ct) => ct.orgId === orgId && ct.record.userId === uid).map((ct) => ct.record);
    const busy = new Set(
      mine(coverUid).filter((e) => e.status === 'active' && (!e.endsAt || Date.parse(e.endsAt) > now)).map((e) => e.patientId)
    );
    const named = mine(staffUid)
      .filter((e) => e.status === 'active' && !e.coverFor)
      .map((e) => {
        const p = this.patients.get(e.patientId)?.patient;
        return { patientId: e.patientId, patientName: p ? `${p.firstName} ${p.lastName}` : e.patientId };
      })
      .sort((a, b) => a.patientName.localeCompare(b.patientName));
    return { patients: named.filter((p) => !busy.has(p.patientId)), skipped: named.filter((p) => busy.has(p.patientId)) };
  }

  async startCover(orgId: string, _adminUid: string, input: StartCoverInput): Promise<{ absenceId: string; covered: number }> {
    validateCoverInput(input);
    const away = this.users.get(input.staffUid);
    const cover = this.users.get(input.coverUid);
    const isStaff = (u?: UserRecord) => !!u && u.orgId === orgId && (u.role === 'clinician' || u.role === 'nurse');
    if (!away || !cover || !isStaff(away) || !isStaff(cover)) {
      throw new CareTeamError('Choose a clinician or nurse from this organisation.');
    }
    const preview = await this.previewCover(orgId, input.staffUid, input.coverUid);
    if (preview.patients.length === 0) {
      throw new CareTeamError(`${cover.displayName} already cares for all of ${away.displayName}'s patients.`);
    }
    const absenceId = `absence_${this.absences.length + 1}`;
    const startsAt = input.startsAt.toISOString();
    const endsAt = input.endsAt.toISOString();
    this.absences.push({
      orgId,
      absence: {
        id: absenceId, staffUid: away.uid, staffName: away.displayName, coverUid: cover.uid, coverName: cover.displayName,
        startsAt, endsAt, status: 'active', createdAt: new Date().toISOString(),
      },
    });
    for (const { patientId } of preview.patients) {
      const id = careTeamEntryId(patientId, cover.uid);
      const record: CareTeamMemberRecord = {
        id, patientId, userId: cover.uid, role: cover.role as 'clinician' | 'nurse', displayName: cover.displayName,
        status: 'active', createdAt: new Date().toISOString(),
        coverFor: away.uid, coverForName: away.displayName, absenceId, startsAt, endsAt,
      };
      const existing = this.careTeams.find((ct) => ct.orgId === orgId && ct.record.id === id);
      if (existing) existing.record = { ...record, createdAt: existing.record.createdAt };
      else this.careTeams.push({ orgId, record });
    }
    return { absenceId, covered: preview.patients.length };
  }

  async changeCoverEnd(orgId: string, absenceId: string, change: CoverChange): Promise<void> {
    const item = this.absences.find((a) => a.orgId === orgId && a.absence.id === absenceId);
    if (!item) throw new CareTeamError('Absence not found.');
    const a = item.absence;
    if (a.status !== 'active') throw new CareTeamError('This cover has already finished.');
    const now = new Date();
    const started = now.getTime() >= Date.parse(a.startsAt);
    if (change.kind === 'extend') {
      if (change.endsAt <= now || change.endsAt.getTime() <= Date.parse(a.startsAt)) {
        throw new CareTeamError('The new end date must be in the future and after the start.');
      }
      a.endsAt = change.endsAt.toISOString();
    } else if (change.kind === 'end') {
      if (!started) throw new CareTeamError('This cover has not started. Cancel it instead.');
      a.status = 'ended';
      a.endsAt = now.toISOString();
    } else {
      if (started) throw new CareTeamError('This cover has started. End it instead.');
      a.status = 'cancelled';
    }
    for (const ct of this.careTeams) {
      if (ct.orgId !== orgId || ct.record.absenceId !== absenceId || ct.record.status !== 'active') continue;
      ct.record =
        change.kind === 'extend'
          ? { ...ct.record, endsAt: a.endsAt }
          : { ...ct.record, status: 'removed', removedAt: now.toISOString() };
    }
  }

  async listAbsences(orgId: string): Promise<StaffAbsence[]> {
    return this.absences
      .filter((a) => a.orgId === orgId)
      .map((a) => ({ ...a.absence }))
      .sort((x, y) => y.startsAt.localeCompare(x.startsAt));
  }


  // ---- Task 16b: permanent reassignment (same outcomes as careTeams.ts; rules are proven in test/reassign.test.ts) ----

  async previewReassign(orgId: string, fromUid: string, toUid: string): Promise<ReassignPreview> {
    if (!fromUid || !toUid) throw new CareTeamError('Choose who is handing over and who is taking over.');
    if (fromUid === toUid) throw new CareTeamError('Choose two different people.');
    const now = Date.now();
    const mine = (uid: string) => this.careTeams.filter((ct) => ct.orgId === orgId && ct.record.userId === uid).map((ct) => ct.record);
    const toRegular = new Set(mine(toUid).filter((e) => e.status === 'active' && !e.coverFor).map((e) => e.patientId));
    const named = mine(fromUid)
      .filter((e) => e.status === 'active' && !e.coverFor)
      .map((e) => {
        const p = this.patients.get(e.patientId)?.patient;
        return { patientId: e.patientId, patientName: p ? `${p.firstName} ${p.lastName}` : e.patientId };
      })
      .sort((a, b) => a.patientName.localeCompare(b.patientName));
    return {
      patients: named.filter((p) => !toRegular.has(p.patientId)),
      alreadyOnTeam: named.filter((p) => toRegular.has(p.patientId)),
      coversToEnd: (await this.listAbsences(orgId)).filter(
        (a) => a.status === 'active' && Date.parse(a.endsAt) > now && (a.staffUid === fromUid || a.coverUid === fromUid)
      ),
    };
  }

  async reassignPatients(orgId: string, fromUid: string, toUid: string): Promise<{ moved: number; coversEnded: number }> {
    const preview = await this.previewReassign(orgId, fromUid, toUid);
    const to = this.users.get(toUid);
    const from = this.users.get(fromUid);
    const isStaff = (u?: UserRecord) => !!u && u.orgId === orgId && (u.role === 'clinician' || u.role === 'nurse');
    if (!isStaff(to) || !isStaff(from)) throw new CareTeamError('Choose a clinician or nurse from this organisation.');
    const all = [...preview.patients, ...preview.alreadyOnTeam];
    if (all.length === 0) throw new CareTeamError('There are no patients to move.');
    for (const a of preview.coversToEnd) {
      await this.changeCoverEnd(orgId, a.id, { kind: Date.now() >= Date.parse(a.startsAt) ? 'end' : 'cancel' });
    }
    for (const { patientId } of all) {
      const toEntry = this.careTeams.find((ct) => ct.orgId === orgId && ct.record.id === careTeamEntryId(patientId, toUid));
      if (!(toEntry && toEntry.record.status === 'active' && !toEntry.record.coverFor)) {
        const record: CareTeamMemberRecord = {
          id: careTeamEntryId(patientId, toUid), patientId, userId: toUid, role: to!.role as 'clinician' | 'nurse',
          displayName: to!.displayName, status: 'active', createdAt: toEntry?.record.createdAt ?? new Date().toISOString(),
        };
        if (toEntry) toEntry.record = record;
        else this.careTeams.push({ orgId, record });
      }
      const fromEntry = this.careTeams.find((ct) => ct.orgId === orgId && ct.record.id === careTeamEntryId(patientId, fromUid));
      if (fromEntry) fromEntry.record = { ...fromEntry.record, status: 'removed', removedAt: new Date().toISOString() };
    }
    return { moved: all.length, coversEnded: preview.coversToEnd.length };
  }

  // ---- Task 18a: appointments (same outcomes as appointments.ts; rules are proven in test/appointments.test.ts) ----

  private findAppointment(orgId: string, id: string) {
    const item = this.appointments.find((a) => a.orgId === orgId && a.record.id === id);
    if (!item) throw new AppointmentError('Appointment not found.');
    return item;
  }

  private setAppt(item: { record: Appointment }, change: Partial<Appointment>) {
    item.record = { ...item.record, ...change, updatedAt: new Date().toISOString() };
  }

  /** The linked follow-up, if still booked to this appointment. */
  private linkedFu(orgId: string, a: Appointment) {
    const f = a.followUpId ? this.followups.find((x) => x.orgId === orgId && x.record.id === a.followUpId) : undefined;
    return f && f.record.status === 'booked' && f.record.appointmentId === a.id ? f : null;
  }

  private fuBackToContact(orgId: string, a: Appointment) {
    const f = this.linkedFu(orgId, a);
    if (!f) return;
    const { bookedFor: _b, appointmentId: _a, ...rest } = f.record;
    void _b; void _a;
    f.record = { ...rest, status: 'to_contact', updatedAt: new Date().toISOString() };
  }

  async listOrgAppointments(orgId: string, from: Date, to: Date): Promise<Appointment[]> {
    const f = from.toISOString(); const t = to.toISOString();
    return this.appointments.filter((a) => a.orgId === orgId && a.record.startsAt >= f && a.record.startsAt < t)
      .map((a) => ({ ...a.record })).sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  }

  async listPatientAppointments(orgId: string, patientId: string): Promise<Appointment[]> {
    return this.appointments.filter((a) => a.orgId === orgId && a.record.patientId === patientId)
      .map((a) => ({ ...a.record })).sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  }

  async bookAppointment(orgId: string, admin: AppointmentActor, input: BookingInput): Promise<string> {
    const reason = validateFollowUp({ label: input.label, otherText: input.otherText, dueDate: '2000-01-01' });
    if (!(input.endsAt > input.startsAt)) throw new AppointmentError('The end must be after the start.');
    const id = `appt_${this.appointments.length + 1}_${Date.now()}`;
    const now = new Date().toISOString();
    this.appointments.push({
      orgId,
      record: {
        id, patientId: input.patientId, patientName: input.patientName,
        providerId: input.provider.uid, providerName: input.provider.displayName, providerRole: input.provider.role,
        startsAt: input.startsAt.toISOString(), endsAt: input.endsAt.toISOString(),
        label: reason.label, ...(reason.otherText ? { otherText: reason.otherText } : {}),
        ...(input.room?.trim() ? { room: input.room.trim() } : {}), ...(input.followUpId ? { followUpId: input.followUpId } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
        status: 'scheduled', createdBy: admin.uid, createdAt: now, updatedAt: now,
      },
    });
    if (input.followUpId) this.touch(this.findFollowUp(orgId, input.followUpId), { status: 'booked', bookedFor: input.startsAt.toLocaleDateString('en-CA'), appointmentId: id });
    this.approveReq(orgId, input.requestId, id);
    return id;
  }

  async moveAppointment(orgId: string, appointmentId: string, input: MoveInput, admin?: AppointmentActor): Promise<void> {
    const item = this.findAppointment(orgId, appointmentId);
    if (item.record.status !== 'scheduled' && item.record.status !== 'confirmed') throw new AppointmentError('Only a scheduled or confirmed appointment can be changed.');
    const { room: _r, ...rest } = item.record;
    void _r;
    item.record = {
      ...rest, startsAt: input.startsAt.toISOString(), endsAt: input.endsAt.toISOString(), ...(input.room?.trim() ? { room: input.room.trim() } : {}),
      providerId: input.provider.uid, providerName: input.provider.displayName, providerRole: input.provider.role, updatedAt: new Date().toISOString(),
    };
    const f = this.linkedFu(orgId, item.record);
    if (f) this.touch(f, { bookedFor: input.startsAt.toLocaleDateString('en-CA') });
    if (admin) this.approveReq(orgId, input.requestId, appointmentId);
  }

  async confirmAppointment(orgId: string, appointmentId: string): Promise<void> {
    this.setAppt(this.findAppointment(orgId, appointmentId), { status: 'confirmed' });
  }

  async checkInAppointment(orgId: string, appointmentId: string, _admin: AppointmentActor): Promise<void> {
    this.setAppt(this.findAppointment(orgId, appointmentId), { status: 'checked_in', checkedInAt: new Date().toISOString() });
  }

  async markNoShow(orgId: string, appointmentId: string, _admin: AppointmentActor): Promise<void> {
    const item = this.findAppointment(orgId, appointmentId);
    this.setAppt(item, { status: 'no_show', noShowAt: new Date().toISOString() });
    this.fuBackToContact(orgId, item.record);
  }

  async cancelAppointment(orgId: string, appointmentId: string, reason: string, _admin: AppointmentActor, requestId?: string): Promise<void> {
    if (!reason.trim()) throw new AppointmentError('Give a short reason for cancelling.');
    const item = this.findAppointment(orgId, appointmentId);
    this.setAppt(item, { status: 'cancelled', cancelReason: reason.trim(), cancelledAt: new Date().toISOString() });
    this.fuBackToContact(orgId, item.record);
    this.approveReq(orgId, requestId, appointmentId);
  }

  // ---- Task 18b: appointment requests (same outcomes as appointmentRequests.ts; rules are proven in test/appointmentRequests.test.ts) ----

  private findReq(orgId: string, id: string) {
    const item = this.apptRequests.find((r) => r.orgId === orgId && r.record.id === id);
    if (!item || item.record.status !== 'waiting') throw new AppointmentRequestError('This request has already been handled.');
    return item;
  }

  private approveReq(orgId: string, requestId: string | undefined, appointmentId: string) {
    if (!requestId) return;
    const item = this.findReq(orgId, requestId);
    item.record = { ...item.record, status: 'approved', resultAppointmentId: appointmentId, updatedAt: new Date().toISOString() };
  }

  async listWaitingRequests(orgId: string): Promise<AppointmentRequest[]> {
    return this.apptRequests.filter((r) => r.orgId === orgId && r.record.status === 'waiting').map((r) => ({ ...r.record }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async listPatientRequests(orgId: string, patientId: string): Promise<AppointmentRequest[]> {
    return this.apptRequests.filter((r) => r.orgId === orgId && r.record.patientId === patientId).map((r) => ({ ...r.record }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async sendAppointmentRequest(orgId: string, patientId: string, _patientUid: string, input: AppointmentRequestInput): Promise<string> {
    const p = this.patients.get(patientId)?.patient;
    if (!p) throw new AppointmentRequestError('Your file at this clinic was not found.');
    const trim = (v?: string) => v?.trim() || undefined;
    const schedulingNote = trim(input.schedulingNote);
    const prepNote = trim(input.prepNote);
    if ((schedulingNote?.length ?? 0) > MAX_NOTE || (prepNote?.length ?? 0) > MAX_NOTE) throw new AppointmentRequestError(`Keep each note under ${MAX_NOTE} characters.`);
    if (input.kind !== 'new' && !this.appointments.some((a) => a.record.id === input.appointmentId && a.record.patientId === patientId && ['scheduled', 'confirmed'].includes(a.record.status))) {
      throw new AppointmentRequestError('That appointment can no longer be changed.');
    }
    if (input.kind !== 'cancel' && input.fromDate > input.toDate) throw new AppointmentRequestError('The first date must be before the last.');
    const id = `areq_${this.apptRequests.length + 1}_${Date.now()}`;
    const now = new Date().toISOString();
    const { prepNote: _p, schedulingNote: _s, ...body } = input;
    void _p; void _s;
    if (body.kind === 'new') validateFollowUp({ label: body.label, otherText: body.otherText, dueDate: '2000-01-01' });
    this.apptRequests.push({
      orgId,
      record: { id, patientId, patientName: `${p.firstName} ${p.lastName}`, ...body, ...(schedulingNote ? { schedulingNote } : {}), status: 'waiting', createdAt: now, updatedAt: now },
    });
    if (prepNote && input.kind !== 'cancel') this.visitPrep.push({ orgId, patientId, record: { id, text: prepNote, createdAt: now } });
    return id;
  }

  async withdrawRequest(orgId: string, requestId: string): Promise<void> {
    const item = this.findReq(orgId, requestId);
    item.record = { ...item.record, status: 'withdrawn', updatedAt: new Date().toISOString() };
  }

  async declineRequest(orgId: string, requestId: string, reply: string, _adminUid: string): Promise<void> {
    if (!reply.trim()) throw new AppointmentRequestError('Write a short message to the patient.');
    const item = this.findReq(orgId, requestId);
    item.record = { ...item.record, status: 'declined', reply: reply.trim(), updatedAt: new Date().toISOString() };
  }

  // ---- Task 19: clinical notes (same outcomes as notes.ts; rules are proven in test/notes.test.ts) ----

  private noteSeen = new Set<string>();
  private noteComments: { key: string; record: NoteComment }[] = [];

  private findNote(orgId: string, patientId: string, id: string) {
    const item = this.notes.find((n) => n.orgId === orgId && n.patientId === patientId && n.record.id === id);
    if (!item) throw new NoteError('Note not found.');
    return item;
  }

  async listSignedNotes(orgId: string, patientId: string): Promise<ClinicalNote[]> {
    return this.notes.filter((n) => n.orgId === orgId && n.patientId === patientId && n.record.status === 'final').map((n) => ({ ...n.record }));
  }

  async listMyDrafts(orgId: string, patientId: string, uid: string): Promise<ClinicalNote[]> {
    return this.notes.filter((n) => n.orgId === orgId && n.patientId === patientId && n.record.status === 'draft' && n.record.authorId === uid).map((n) => ({ ...n.record }));
  }

  async createNoteDraft(orgId: string, patientId: string, author: NoteAuthor, input: NewNoteInput): Promise<string> {
    const id = `note_${this.notes.length + 1}_${Date.now()}`;
    const now = new Date().toISOString() as any;
    this.notes.push({ orgId, patientId, record: {
      id, patientId, authorId: author.uid, authorName: author.displayName, authorRole: author.role, noteType: input.noteType,
      sections: cleanSections(input.noteType, input.sections), status: 'draft', createdAt: now, updatedAt: now,
      ...(input.correctsId ? { correctsId: input.correctsId } : {}), ...(input.appointmentId ? { appointmentId: input.appointmentId } : {}),
    } });
    return id;
  }

  async saveNoteDraft(orgId: string, patientId: string, noteId: string, type: ClinicalNote['noteType'], sections: Record<string, string>): Promise<void> {
    const item = this.findNote(orgId, patientId, noteId);
    if (item.record.status !== 'draft') throw new NoteError('A signed note cannot change.');
    item.record = { ...item.record, sections: cleanSections(type, sections), updatedAt: new Date().toISOString() as any };
  }

  async deleteNoteDraft(orgId: string, patientId: string, noteId: string): Promise<void> {
    const item = this.findNote(orgId, patientId, noteId);
    if (item.record.status !== 'draft') throw new NoteError('A signed note cannot be deleted.');
    this.notes = this.notes.filter((n) => n !== item);
  }

  async signNote(orgId: string, patientId: string, noteId: string, signer: { uid: string; displayName: string }, closeFollowUpIds: string[] = []): Promise<SignResult> {
    const item = this.findNote(orgId, patientId, noteId);
    if (item.record.status !== 'draft') throw new NoteError('This note has already been signed.');
    if (Object.keys(item.record.sections).length === 0) throw new NoteError('Write at least one section before signing.');
    const now = new Date().toISOString();
    item.record = { ...item.record, status: 'final', finalisedAt: now as any, updatedAt: now as any };
    let visitCompleted = false;
    const close = new Set(closeFollowUpIds);
    const a = item.record.appointmentId ? this.appointments.find((x) => x.orgId === orgId && x.record.id === item.record.appointmentId) : undefined;
    if (a && a.record.providerId === signer.uid && ['checked_in', 'in_progress'].includes(a.record.status)) {
      this.setAppt(a, { status: 'completed', completedAt: now });
      visitCompleted = true;
      if (a.record.followUpId) close.add(a.record.followUpId);
    }
    let followUpsClosed = 0;
    for (const id of close) {
      const f = this.followups.find((x) => x.orgId === orgId && x.record.id === id && x.record.patientId === patientId && x.record.status === 'booked');
      if (!f) continue;
      this.touch(f, { status: 'done', closedAt: now, closedBy: signer.uid, closedByName: signer.displayName, closedByNoteId: noteId });
      followUpsClosed++;
    }
    return { visitCompleted, followUpsClosed };
  }

  async listNotesSeen(orgId: string, patientId: string): Promise<Set<string>> {
    const prefix = `${orgId}/${patientId}/`;
    return new Set([...this.noteSeen].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)));
  }

  async markNoteSeen(orgId: string, patientId: string, noteId: string): Promise<void> {
    this.noteSeen.add(`${orgId}/${patientId}/${noteId}`);
  }

  async listNoteComments(orgId: string, patientId: string, noteId: string): Promise<NoteComment[]> {
    return this.noteComments.filter((c) => c.key === `${orgId}/${patientId}/${noteId}`).map((c) => ({ ...c.record }));
  }

  async addNoteComment(orgId: string, patientId: string, noteId: string, author: NoteAuthor, text: string): Promise<void> {
    const t = text.trim();
    if (!t || t.length > MAX_COMMENT) throw new NoteError(`Write a comment of up to ${MAX_COMMENT} characters.`);
    const note = this.findNote(orgId, patientId, noteId);
    if (note.record.status !== 'final') throw new NoteError('Only a signed note can have comments.');
    this.noteComments.push({ key: `${orgId}/${patientId}/${noteId}`, record: {
      id: `c_${this.noteComments.length + 1}`, authorId: author.uid, authorName: author.displayName, authorRole: author.role, text: t, createdAt: new Date().toISOString(),
    } });
  }

  async listVisitPrep(orgId: string, patientId: string): Promise<VisitPrepNote[]> {
    return this.visitPrep.filter((v) => v.orgId === orgId && v.patientId === patientId).map((v) => ({ ...v.record })).reverse();
  }

  async startVisit(orgId: string, appointmentId: string): Promise<void> {
    this.setAppt(this.findAppointment(orgId, appointmentId), { status: 'in_progress', startedAt: new Date().toISOString() });
  }

  async completeVisit(orgId: string, appointmentId: string, provider: AppointmentActor): Promise<void> {
    const item = this.findAppointment(orgId, appointmentId);
    this.setAppt(item, { status: 'completed', completedAt: new Date().toISOString() });
    const f = this.linkedFu(orgId, item.record);
    if (f) this.touch(f, { status: 'done', closedAt: new Date().toISOString(), closedBy: provider.uid, closedByName: provider.displayName });
  }

  // ---- Task 17a: follow-ups (same outcomes as followups.ts; rules are proven in test/followups.test.ts) ----

  private findFollowUp(orgId: string, id: string) {
    const item = this.followups.find((f) => f.orgId === orgId && f.record.id === id);
    if (!item) throw new FollowUpError('Follow-up not found.');
    return item;
  }

  private touch(item: { record: FollowUp }, change: Partial<FollowUp>) {
    item.record = { ...item.record, ...change, updatedAt: new Date().toISOString() };
  }

  async listOrgFollowUps(orgId: string): Promise<FollowUp[]> {
    return this.followups.filter((f) => f.orgId === orgId).map((f) => ({ ...f.record })).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  async listPatientFollowUps(orgId: string, patientId: string): Promise<FollowUp[]> {
    return (await this.listOrgFollowUps(orgId)).filter((f) => f.patientId === patientId);
  }

  async listContactAttempts(orgId: string, followUpId: string): Promise<ContactAttempt[]> {
    return this.findFollowUp(orgId, followUpId).attempts.map((a) => ({ ...a }));
  }

  async createFollowUp(orgId: string, patientId: string, patientName: string, creator: FollowUpActor, input: FollowUpInput): Promise<string> {
    const valid = validateFollowUp(input);
    const now = new Date().toISOString();
    const id = `fu_${this.followups.length + 1}_${Date.now()}`;
    this.followups.push({
      orgId, attempts: [],
      record: { id, patientId, patientName, ...valid, status: 'to_contact', failedAttempts: 0, attemptCount: 0, createdBy: creator.uid, createdByName: creator.displayName, createdAt: now, updatedAt: now },
    });
    return id;
  }

  async logContactAttempt(orgId: string, followUpId: string, outcome: ContactOutcome, admin: FollowUpActor): Promise<void> {
    const item = this.findFollowUp(orgId, followUpId);
    if (item.record.status !== 'to_contact') throw new FollowUpError('This follow-up is not waiting for contact.');
    const failed = CONTACT_OUTCOMES.find((o) => o.id === outcome)?.failed ?? false;
    const n = item.record.attemptCount + 1;
    const failedAttempts = item.record.failedAttempts + (failed ? 1 : 0);
    item.attempts.push({ id: `a${n}`, outcome, at: new Date().toISOString(), by: admin.uid, byName: admin.displayName });
    this.touch(item, { attemptCount: n, failedAttempts, status: failedAttempts >= UNREACHABLE_AFTER ? 'unreachable' : 'to_contact' });
  }

  async bookFollowUp(orgId: string, followUpId: string, bookedFor: string): Promise<void> {
    this.touch(this.findFollowUp(orgId, followUpId), { status: 'booked', bookedFor });
  }

  async declineFollowUp(orgId: string, followUpId: string): Promise<void> {
    this.touch(this.findFollowUp(orgId, followUpId), { status: 'declined' });
  }

  async markDidNotAttend(orgId: string, followUpId: string): Promise<void> {
    const item = this.findFollowUp(orgId, followUpId);
    if (item.record.status !== 'booked') throw new FollowUpError('Only a booked follow-up can be marked as not attended.');
    const { bookedFor: _b, appointmentId: _a, ...rest } = item.record;
    void _b; void _a;
    item.record = { ...rest, status: 'to_contact', updatedAt: new Date().toISOString() };
  }

  async closeFollowUp(orgId: string, followUpId: string, status: 'done' | 'cancelled', actor: FollowUpActor): Promise<void> {
    this.touch(this.findFollowUp(orgId, followUpId), { status, closedAt: new Date().toISOString(), closedBy: actor.uid, closedByName: actor.displayName });
  }

  async changeFollowUpDate(orgId: string, followUpId: string, dueDate: string): Promise<void> {
    const item = this.findFollowUp(orgId, followUpId);
    const reopen = item.record.status === 'unreachable' || item.record.status === 'declined';
    this.touch(item, { dueDate, ...(reopen ? { status: 'to_contact' as const, failedAttempts: 0 } : {}) });
  }

  // ---- Task 14b: requests and actions (same outcomes as requests.ts; rules are proven in test/requests.test.ts) ----

  private findRequest(orgId: string, patientId: string, requestId: string) {
    const item = this.requests.find((r) => r.orgId === orgId && r.patientId === patientId && r.record.id === requestId);
    if (!item) throw new RequestError('Item not found.');
    return item;
  }

  async listRequests(orgId: string, patientId: string): Promise<CareRequest[]> {
    return this.requests
      .filter((r) => r.orgId === orgId && r.patientId === patientId)
      .map((r) => ({ ...r.record }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createRequest(orgId: string, patientId: string, owner: RequestActor, input: RequestInput): Promise<string> {
    const valid = validateRequest(input);
    const now = new Date().toISOString();
    const id = `req_${this.requests.length + 1}_${Date.now()}`;
    this.requests.push({
      orgId,
      patientId,
      record: { id, ...valid, status: 'open', ownerId: owner.uid, ownerName: owner.displayName, ownerRole: owner.role, createdAt: now, updatedAt: now, patientSeen: false },
    });
    return id;
  }

  async updateRequest(orgId: string, patientId: string, requestId: string, input: RequestInput): Promise<void> {
    const item = this.findRequest(orgId, patientId, requestId);
    const valid = validateRequest(input);
    const { details: _d, dueDate: _due, ...rest } = item.record;
    void _d; void _due;
    item.record = { ...rest, title: valid.title, ...(valid.details ? { details: valid.details } : {}), ...(valid.dueDate ? { dueDate: valid.dueDate } : {}), updatedAt: new Date().toISOString(), patientSeen: false };
  }

  async setRequestStatus(orgId: string, patientId: string, requestId: string, status: CareRequestStatus, actor: RequestActor): Promise<void> {
    const item = this.findRequest(orgId, patientId, requestId);
    const isPatient = actor.role === 'patient';
    if (isPatient && (status !== 'done' || item.record.kind !== 'asking')) throw new RequestError('Ask your care team if this needs doing again.');
    const now = new Date().toISOString();
    if (status === 'done') {
      item.record = { ...item.record, status: 'done', doneAt: now, doneBy: actor.uid, doneByName: actor.displayName, patientSeen: isPatient, ...(isPatient ? {} : { updatedAt: now }) };
    } else {
      const { doneAt: _a, doneBy: _b, doneByName: _c, ...rest } = item.record;
      void _a; void _b; void _c;
      item.record = { ...rest, status: 'open', updatedAt: now, patientSeen: false };
    }
  }

  async markRequestsSeen(orgId: string, patientId: string, requestIds: string[]): Promise<void> {
    for (const id of requestIds) this.findRequest(orgId, patientId, id).record.patientSeen = true;
  }

  async listOrganizations(): Promise<OrganizationSummary[]> {
    return Array.from(this.orgNames.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

export class MockSessionService implements SessionService {
  private currentUser: UserRecord | null = null;
  private platformOwner = false;
  /** Task 13: a login with no /users doc yet (a patient who registered but has not claimed an invite). */
  private pendingLogin: { uid: string; email: string } | null = null;
  private listeners: Set<(state: SessionState) => void> = new Set();
  private dataService: MockDataService;

  constructor(dataService: MockDataService) {
    this.dataService = dataService;
    // Default to first clinician in mock mode, built from the seed so it carries every field
    const seedUser = CANONICAL_SEED.staffUsers.find((s) => s.id === 'dr_smith');
    this.currentUser = seedUser ? ({ uid: seedUser.id, ...seedUser.data } as UserRecord) : null;
  }

  getState(): SessionState {
    if (this.platformOwner) {
      return { status: 'signedIn', user: null, platformOwner: { uid: MOCK_PLATFORM_OWNER_UID } };
    }
    if (this.pendingLogin) {
      return { status: 'notSetUp', user: null, authUid: this.pendingLogin.uid, authEmail: this.pendingLogin.email, emailVerified: true };
    }
    return {
      status: this.currentUser ? 'signedIn' : 'signedOut',
      user: this.currentUser ? { ...this.currentUser } : null,
      authUid: this.currentUser?.uid ?? null,
      authEmail: this.currentUser?.email ?? null,
      emailVerified: Boolean(this.currentUser),
    };
  }

  getCurrentUser(): UserRecord | null {
    return this.currentUser ? { ...this.currentUser } : null;
  }

  subscribe(callback: (state: SessionState) => void): () => void {
    this.listeners.add(callback);
    callback(this.getState());
    return () => {
      this.listeners.delete(callback);
    };
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  async signInAs(uid: string): Promise<void> {
    this.pendingLogin = null;
    this.platformOwner = uid === MOCK_PLATFORM_OWNER_UID;
    if (this.platformOwner) {
      this.currentUser = null;
      this.notify();
      return;
    }
    if (!uid) {
      this.currentUser = null;
      this.notify();
      return;
    }
    const user = await this.dataService.getUser(uid);
    if (!user) {
      throw new Error(`User with uid ${uid} not found`);
    }
    this.currentUser = user;
    this.notify();
  }

  /**
   * Mock sign-in by email (password ignored). A seeded email signs in as that
   * account; any other email acts as a verified login with no account yet,
   * which is how a newly registered patient arrives.
   */
  async signIn(email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    const user = this.dataService.findUserByEmail(normalized);
    this.platformOwner = false;
    if (user) {
      this.pendingLogin = null;
      this.currentUser = user;
    } else {
      this.currentUser = null;
      this.pendingLogin = { uid: `mock_login_${normalized}`, email: normalized };
    }
    this.notify();
  }

  async createAccount(email: string): Promise<void> {
    await this.signIn(email);
  }

  async sendVerificationEmail(): Promise<void> {
    // No-op mock: mock logins count as verified.
  }

  async refreshSession(): Promise<void> {
    const uid = this.pendingLogin?.uid ?? this.currentUser?.uid;
    if (!uid) return;
    const user = await this.dataService.getUser(uid);
    if (user) {
      this.pendingLogin = null;
      this.currentUser = user;
    }
    this.notify();
  }

  async signOut(): Promise<void> {
    this.pendingLogin = null;
    this.platformOwner = false;
    this.currentUser = null;
    this.notify();
  }

  async sendPasswordReset(): Promise<void> {
    // No-op mock
  }
}
