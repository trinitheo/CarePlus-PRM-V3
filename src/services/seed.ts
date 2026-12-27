export interface SeedEntry<T> {
  id: string;
  data: T;
}

export interface OrganizationSeedData {
  name: string;
  firstAdminUid: string;
  createdAt: string;
}

export interface StaffUserSeedData {
  displayName: string;
  email: string;
  phone: string;
  role: 'clinician' | 'nurse' | 'admin';
  orgId: string;
  /** Task 9: one of SPECIALTIES (clinicians and nurses only). */
  specialty?: string;
  /** Task 9: clinicians only. */
  seniority?: 'senior' | 'junior' | 'intern';
}

export interface PatientUserSeedData {
  displayName: string;
  email: string;
  phone: string;
  role: 'patient';
}

export interface PatientSeedData {
  id: string;
  mrn: string;
  firstName: string;
  lastName: string;
  dob: string;
  gender: 'male' | 'female' | 'other' | 'undisclosed';
  email: string;
  phone: string;
  orgName: string;
  linkedUserId?: string;
  createdAt: string;
}

export interface CareTeamSeedData {
  patientId: string;
  userId: string;
  displayName: string;
  role: 'clinician' | 'nurse';
  status: 'active';
  createdAt: string;
}

export interface CareTeamUpdateSeedData {
  docId: string;
  orgId: string;
  data: {
    status: 'removed';
    removedAt: string;
  };
}

export interface VitalSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  authorId: string;
  source: 'clinic' | 'patient';
  offsetMs: number;
  heartRate?: number;
  respRate?: number;
  systolic?: number;
  diastolic?: number;
  tempC?: number;
  spo2?: number;
  consciousness?: 'A' | 'C' | 'V' | 'P' | 'U';
  onOxygen?: boolean;
  glucoseMgDl?: number;
  glucoseContext?: 'fasting' | 'random' | 'postprandial';
  correctsId?: string;
}

export interface ClinicalNoteSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  authorId: string;
  authorName: string;
  authorRole: 'clinician' | 'nurse';
  noteType: 'soap' | 'progress' | 'referral' | 'procedure' | 'intake';
  sections: Record<string, string>;
  status: 'draft' | 'final';
  offsetMs: number;
  correctsId?: string;
}

export interface ClinicalPrescriptionSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  authorId: string;
  medication: string;
  dose: string;
  route: string;
  frequency: string;
  status: 'active' | 'discontinued';
  offsetMs: number;
  discontinuedBy?: string;
  discontinueOffsetMs?: number;
  correctsId?: string;
}

/** Task 14a: demo messages in a patient's care team conversation. */
export interface MessageSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  authorId: string;
  authorName: string;
  authorRole: 'patient' | 'clinician' | 'nurse';
  authorSeniority?: 'senior' | 'junior' | 'intern';
  body: string;
  offsetMs: number;
  /** uids @mentioned (each gets a notice). */
  mentions?: string[];
}

/** Task 14b: demo requests and actions on a patient file. */
export interface RequestSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  kind: 'asking' | 'doing';
  title: string;
  details?: string;
  /** Due date as days from today (negative = past). */
  dueInDays?: number;
  status: 'open' | 'done';
  ownerId: string;
  ownerName: string;
  ownerRole: 'clinician' | 'nurse';
  offsetMs: number;
  patientSeen: boolean;
}

/** Task 17a: demo follow-ups. */
export interface FollowUpSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  patientName: string;
  label: 'review' | 'results' | 'medication' | 'post_procedure' | 'annual' | 'vaccination' | 'other';
  otherText?: string;
  /** "See by" date as days from today. */
  dueInDays: number;
  status: 'to_contact' | 'booked' | 'unreachable';
  /** Outcomes already logged, oldest first. */
  attempts: ('no_answer' | 'left_message' | 'messaged' | 'contact_made')[];
  bookedInDays?: number;
  createdBy: string;
  createdByName: string;
  offsetMs: number;
}

/** Task 18a: demo appointments, today unless dayOffset is set. */
/** Task 18b: a demo appointment request from a patient. */
export interface AppointmentRequestSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  patientName: string;
  kind: 'new' | 'reschedule' | 'cancel';
  appointmentId?: string;
  followUpId?: string;
  label?: 'review' | 'results' | 'medication';
  fromInDays: number;
  toInDays: number;
  timeOfDay: 'morning' | 'afternoon' | 'any';
  schedulingNote?: string;
  /** For the care team only. */
  prepNote?: string;
}

export interface AppointmentSeedItem {
  id: string;
  orgId: string;
  patientId: string;
  patientName: string;
  providerId: string;
  providerName: string;
  providerRole: 'clinician' | 'nurse';
  /** Local start hour and length in minutes. */
  hour: number;
  minutes: number;
  dayOffset?: number;
  label: 'review' | 'results' | 'medication' | 'post_procedure' | 'annual' | 'vaccination' | 'other';
  room?: string;
  status: 'scheduled' | 'confirmed' | 'checked_in';
}

export interface CanonicalSeedData {
  organizations: SeedEntry<OrganizationSeedData>[];
  firstAdmins: SeedEntry<StaffUserSeedData>[];
  staffUsers: SeedEntry<StaffUserSeedData>[];
  patientUsers: SeedEntry<PatientUserSeedData>[];
  patients: { orgId: string; entry: SeedEntry<PatientSeedData> }[];
  careTeams: { orgId: string; entry: SeedEntry<CareTeamSeedData> }[];
  careTeamUpdates: CareTeamUpdateSeedData[];
  vitals: VitalSeedItem[];
  notes: ClinicalNoteSeedItem[];
  prescriptions: ClinicalPrescriptionSeedItem[];
  messages: MessageSeedItem[];
  requests: RequestSeedItem[];
  followups: FollowUpSeedItem[];
  appointments: AppointmentSeedItem[];
  appointmentRequests: AppointmentRequestSeedItem[];
}

export const CANONICAL_SEED: CanonicalSeedData = {
  organizations: [
    {
      id: 'clinic_a',
      data: {
        name: 'CarePlus Clinic',
        firstAdminUid: 'admin_1',
        createdAt: '2026-01-01T00:00:00Z',
      },
    },
    {
      id: 'clinic_b',
      data: {
        name: 'CarePlus West',
        firstAdminUid: 'admin_b',
        createdAt: '2026-01-01T00:00:00Z',
      },
    },
  ],
  firstAdmins: [
    {
      id: 'admin_1',
      data: {
        displayName: 'System Admin',
        email: 'admin@careplus.test',
        phone: '+15550000001',
        role: 'admin',
        orgId: 'clinic_a',
      },
    },
    {
      id: 'admin_b',
      data: {
        displayName: 'Admin West',
        email: 'admin_b@careplus.test',
        phone: '+15550000009',
        role: 'admin',
        orgId: 'clinic_b',
      },
    },
  ],
  staffUsers: [
    {
      id: 'dr_smith',
      data: {
        displayName: 'Dr. Sarah Smith',
        email: 'smith@careplus.test',
        phone: '+15550000002',
        role: 'clinician',
        orgId: 'clinic_a',
        specialty: 'Oncology',
        seniority: 'senior',
      },
    },
    {
      id: 'dr_jones',
      data: {
        displayName: 'Dr. Michael Jones',
        email: 'jones@careplus.test',
        phone: '+15550000003',
        role: 'clinician',
        orgId: 'clinic_a',
        specialty: 'Haematology',
        seniority: 'junior',
      },
    },
    {
      id: 'dr_unassigned',
      data: {
        displayName: 'Dr. Emily Clark',
        email: 'clark@careplus.test',
        phone: '+15550000004',
        role: 'clinician',
        orgId: 'clinic_a',
        specialty: 'General Medicine',
        seniority: 'intern',
      },
    },
    {
      id: 'nurse_amy',
      data: {
        displayName: 'Nurse Amy Adams',
        email: 'amy@careplus.test',
        phone: '+15550000005',
        role: 'nurse',
        orgId: 'clinic_a',
        specialty: 'Oncology Nursing',
      },
    },
    {
      id: 'dr_removed',
      data: {
        displayName: 'Dr. Removed Specialist',
        email: 'removed@careplus.test',
        phone: '+15550000006',
        role: 'clinician',
        orgId: 'clinic_a',
        specialty: 'Radiation Oncology',
        seniority: 'junior',
      },
    },
    {
      id: 'dr_clinic_b',
      data: {
        displayName: 'Dr. West Clinician',
        email: 'west_doc@careplus.test',
        phone: '+15550000007',
        role: 'clinician',
        orgId: 'clinic_b',
        specialty: 'Palliative Care',
        seniority: 'senior',
      },
    },
  ],
  patientUsers: [
    {
      id: 'alice',
      data: {
        displayName: 'Alice Smith',
        email: 'alice@careplus.test',
        phone: '+15550100001',
        role: 'patient',
      },
    },
    {
      id: 'bob',
      data: {
        displayName: 'Bob Johnson',
        email: 'bob@careplus.test',
        phone: '+15550100002',
        role: 'patient',
      },
    },
  ],
  patients: [
    // Clinic A patients
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_A',
        data: {
          id: 'patient_A',
          mrn: 'MRN-001',
          firstName: 'Alice',
          lastName: 'Smith',
          dob: '1985-05-12',
          gender: 'female',
          email: 'alice@careplus.test',
          phone: '+15550100001',
          orgName: 'CarePlus Clinic',
          linkedUserId: 'alice',
          createdAt: '2026-01-02T00:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_B',
        data: {
          id: 'patient_B',
          mrn: 'MRN-002',
          firstName: 'Bob',
          lastName: 'Johnson',
          dob: '1979-11-23',
          gender: 'male',
          email: 'bob@careplus.test',
          phone: '+15550100002',
          orgName: 'CarePlus Clinic',
          linkedUserId: 'bob',
          createdAt: '2026-01-02T00:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_C',
        data: {
          id: 'patient_C',
          mrn: 'MRN-003',
          firstName: 'Carol',
          lastName: 'White',
          dob: '1992-08-30',
          gender: 'female',
          email: 'carol@careplus.test',
          phone: '+15550100003',
          orgName: 'CarePlus Clinic',
          createdAt: '2026-01-02T00:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_D',
        data: {
          id: 'patient_D',
          mrn: 'MRN-004',
          firstName: 'David',
          lastName: 'Brown',
          dob: '1968-03-14',
          gender: 'male',
          email: 'david@careplus.test',
          phone: '+15550100004',
          orgName: 'CarePlus Clinic',
          createdAt: '2026-01-02T00:00:00Z',
        },
      },
    },
    // Clinic B patient linked to Alice
    {
      orgId: 'clinic_b',
      entry: {
        id: 'patient_alice_b',
        data: {
          id: 'patient_alice_b',
          mrn: 'MRN-B-001',
          firstName: 'Alice',
          lastName: 'Smith',
          dob: '1985-05-12',
          gender: 'female',
          email: 'alice@careplus.test',
          phone: '+15550100001',
          orgName: 'CarePlus West',
          linkedUserId: 'alice',
          createdAt: '2026-01-02T00:00:00Z',
        },
      },
    },
  ],
  careTeams: [
    // Patient A (Clinic A): Dr. Smith, Nurse Amy, Dr. Removed (initially active)
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_A_dr_smith',
        data: {
          patientId: 'patient_A',
          userId: 'dr_smith',
          displayName: 'Dr. Sarah Smith',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_A_nurse_amy',
        data: {
          patientId: 'patient_A',
          userId: 'nurse_amy',
          displayName: 'Nurse Amy Adams',
          role: 'nurse',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_A_dr_removed',
        data: {
          patientId: 'patient_A',
          userId: 'dr_removed',
          displayName: 'Dr. Removed Specialist',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    // Patient B (Clinic A): Dr. Smith, Nurse Amy
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_B_dr_smith',
        data: {
          patientId: 'patient_B',
          userId: 'dr_smith',
          displayName: 'Dr. Sarah Smith',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_B_nurse_amy',
        data: {
          patientId: 'patient_B',
          userId: 'nurse_amy',
          displayName: 'Nurse Amy Adams',
          role: 'nurse',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    // Patient C (Clinic A): Dr. Smith, Dr. Jones
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_C_dr_smith',
        data: {
          patientId: 'patient_C',
          userId: 'dr_smith',
          displayName: 'Dr. Sarah Smith',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_C_dr_jones',
        data: {
          patientId: 'patient_C',
          userId: 'dr_jones',
          displayName: 'Dr. Michael Jones',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    // Patient D (Clinic A): Dr. Jones
    {
      orgId: 'clinic_a',
      entry: {
        id: 'patient_D_dr_jones',
        data: {
          patientId: 'patient_D',
          userId: 'dr_jones',
          displayName: 'Dr. Michael Jones',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
    // Patient Alice B (Clinic B): Dr. West Clinician
    {
      orgId: 'clinic_b',
      entry: {
        id: 'patient_alice_b_dr_clinic_b',
        data: {
          patientId: 'patient_alice_b',
          userId: 'dr_clinic_b',
          displayName: 'Dr. West Clinician',
          role: 'clinician',
          status: 'active',
          createdAt: '2026-01-02T01:00:00Z',
        },
      },
    },
  ],
  careTeamUpdates: [
    {
      docId: 'patient_A_dr_removed',
      orgId: 'clinic_a',
      data: {
        status: 'removed',
        removedAt: '2026-02-01T00:00:00Z',
      },
    },
  ],
  vitals: [
    {
      id: 'vital_alice_normal_3d',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      source: 'clinic',
      offsetMs: 3 * 24 * 3600 * 1000,
      heartRate: 72,
      respRate: 14,
      systolic: 118,
      diastolic: 76,
      tempC: 36.8,
      spo2: 98,
      consciousness: 'A',
      onOxygen: false,
    },
    {
      id: 'vital_alice_abnormal_2h',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'nurse_amy',
      source: 'clinic',
      offsetMs: 2 * 3600 * 1000,
      heartRate: 112,
      respRate: 22,
      spo2: 94,
      systolic: 98,
      diastolic: 60,
      tempC: 38.4,
      consciousness: 'A',
      onOxygen: false,
    },
    {
      id: 'vital_alice_patient_bp',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'alice',
      source: 'patient',
      offsetMs: 24 * 3600 * 1000,
      systolic: 124,
      diastolic: 82,
    },
    {
      id: 'vital_alice_glucose',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'nurse_amy',
      source: 'clinic',
      offsetMs: 4 * 3600 * 1000,
      glucoseMgDl: 142,
      glucoseContext: 'random',
    },
    {
      id: 'vital_alice_smith_orig',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      source: 'clinic',
      offsetMs: 5 * 3600 * 1000,
      heartRate: 140,
    },
    {
      id: 'vital_alice_smith_corr',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      source: 'clinic',
      offsetMs: 4.5 * 3600 * 1000,
      heartRate: 78,
      correctsId: 'vital_alice_smith_orig',
    },
  ],
  notes: [
    {
      id: 'note_alice_final_1',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      authorName: 'Dr. Sarah Smith',
      authorRole: 'clinician',
      noteType: 'progress',
      sections: { note: 'Routine checkup. Patient reports mild fatigue. Vital signs reviewed and stable.' },
      status: 'final',
      offsetMs: 2 * 24 * 3600 * 1000,
    },
    {
      id: 'note_alice_final_2',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      authorName: 'Dr. Sarah Smith',
      authorRole: 'clinician',
      noteType: 'soap',
      sections: {
        subjective: 'Feels better; fatigue easing.',
        objective: 'Labs reviewed with patient. Vital signs stable.',
        assessment: 'Improving.',
        plan: 'Continue current medication regimen. Review in four weeks.',
      },
      status: 'final',
      offsetMs: 1 * 24 * 3600 * 1000,
    },
    {
      id: 'note_alice_draft_smith',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      authorName: 'Dr. Sarah Smith',
      authorRole: 'clinician',
      noteType: 'progress',
      sections: { note: 'Dr Smith draft note on treatment plan and pending lab review.' },
      status: 'draft',
      offsetMs: 3 * 3600 * 1000,
    },
    {
      id: 'note_alice_draft_amy',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'nurse_amy',
      authorName: 'Nurse Amy Adams',
      authorRole: 'nurse',
      noteType: 'progress',
      sections: { note: 'Nurse Amy triage draft assessment. Patient arrived on time.' },
      status: 'draft',
      offsetMs: 2 * 3600 * 1000,
    },
    {
      id: 'note_alice_corr_orig',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      authorName: 'Dr. Sarah Smith',
      authorRole: 'clinician',
      noteType: 'progress',
      sections: { note: 'Initial note with medication dosage typo recorded during afternoon round.' },
      status: 'final',
      offsetMs: 3 * 24 * 3600 * 1000,
    },
    {
      id: 'note_alice_corr_final',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      authorName: 'Dr. Sarah Smith',
      authorRole: 'clinician',
      noteType: 'progress',
      sections: { note: 'Corrected note: dosage was 250mg, not 500mg. Corrected after pharmacy review.' },
      status: 'final',
      offsetMs: 2.5 * 24 * 3600 * 1000,
      correctsId: 'note_alice_corr_orig',
    },
  ],
  prescriptions: [
    {
      id: 'rx_alice_active_1',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      medication: 'Lisinopril 10mg',
      dose: '10mg',
      route: 'oral',
      frequency: 'daily',
      status: 'active',
      offsetMs: 7 * 24 * 3600 * 1000,
    },
    {
      id: 'rx_alice_active_2',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      medication: 'Metformin 500mg',
      dose: '500mg',
      route: 'oral',
      frequency: 'BID',
      status: 'active',
      offsetMs: 5 * 24 * 3600 * 1000,
    },
    {
      id: 'rx_alice_discontinued',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      medication: 'Amlodipine 5mg',
      dose: '5mg',
      route: 'oral',
      frequency: 'daily',
      status: 'discontinued',
      discontinuedBy: 'dr_smith',
      offsetMs: 14 * 24 * 3600 * 1000,
    },
    {
      id: 'rx_alice_corr_orig',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      medication: 'Amoxicillin 500mg',
      dose: '500mg',
      route: 'oral',
      frequency: 'TID',
      status: 'discontinued',
      discontinuedBy: 'dr_smith',
      offsetMs: 4 * 24 * 3600 * 1000,
    },
    {
      id: 'rx_alice_corr_new',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      medication: 'Amoxicillin 250mg',
      dose: '250mg',
      route: 'oral',
      frequency: 'TID',
      status: 'active',
      correctsId: 'rx_alice_corr_orig',
      offsetMs: 2 * 24 * 3600 * 1000,
    },
  ],
  messages: [
    {
      id: 'msg_alice_1',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'alice',
      authorName: 'Alice Smith',
      authorRole: 'patient',
      body: 'Hi, my ankle has been swollen since yesterday evening. Should I be worried?',
      offsetMs: 26 * 3600 * 1000,
    },
    {
      id: 'msg_alice_2',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'dr_smith',
      authorName: 'Dr. Sarah Smith',
      authorRole: 'clinician',
      authorSeniority: 'senior',
      body: 'Thanks Alice. Keep it raised and note any pain or redness. @Nurse Amy Adams could you call Alice today to check in?',
      offsetMs: 24 * 3600 * 1000,
      mentions: ['nurse_amy'],
    },
    {
      id: 'msg_alice_3',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      authorId: 'nurse_amy',
      authorName: 'Nurse Amy Adams',
      authorRole: 'nurse',
      body: 'Spoke with Alice at 3pm. Swelling is improving; no redness. We will review at her next visit.',
      offsetMs: 20 * 3600 * 1000,
    },
  ],
  requests: [
    {
      id: 'req_alice_1',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      kind: 'asking',
      title: 'Book a blood test',
      details: 'Full blood count and kidney function. Book at the front desk or online.',
      dueInDays: 3,
      status: 'open',
      ownerId: 'dr_smith',
      ownerName: 'Dr. Sarah Smith',
      ownerRole: 'clinician',
      offsetMs: 2 * 3600 * 1000,
      patientSeen: false,
    },
    {
      id: 'req_alice_2',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      kind: 'asking',
      title: 'Keep a daily note of the swelling',
      dueInDays: -1,
      status: 'open',
      ownerId: 'nurse_amy',
      ownerName: 'Nurse Amy Adams',
      ownerRole: 'nurse',
      offsetMs: 30 * 3600 * 1000,
      patientSeen: true,
    },
    {
      id: 'req_alice_3',
      orgId: 'clinic_a',
      patientId: 'patient_A',
      kind: 'doing',
      title: 'Referring you to physiotherapy',
      status: 'open',
      ownerId: 'dr_smith',
      ownerName: 'Dr. Sarah Smith',
      ownerRole: 'clinician',
      offsetMs: 26 * 3600 * 1000,
      patientSeen: true,
    },
  ],
  appointmentRequests: [
    {
      id: 'areq_bob', orgId: 'clinic_a', patientId: 'patient_B', patientName: 'Bob Johnson', kind: 'new', followUpId: 'fu_bob', label: 'results',
      fromInDays: 1, toInDays: 7, timeOfDay: 'morning', schedulingNote: 'Mornings only, I work afternoons.',
      prepNote: "I've felt more tired since starting the new tablets.",
    },
    {
      id: 'areq_carol', orgId: 'clinic_a', patientId: 'patient_C', patientName: 'Carol White', kind: 'reschedule', appointmentId: 'appt_carol',
      fromInDays: 3, toInDays: 10, timeOfDay: 'afternoon', schedulingNote: 'School run in the mornings.',
    },
  ],
  appointments: [
    { id: 'appt_alice', orgId: 'clinic_a', patientId: 'patient_A', patientName: 'Alice Smith', providerId: 'dr_smith', providerName: 'Dr. Sarah Smith', providerRole: 'clinician', hour: 9, minutes: 30, label: 'review', room: 'Room 1', status: 'checked_in' },
    { id: 'appt_bob', orgId: 'clinic_a', patientId: 'patient_B', patientName: 'Bob Johnson', providerId: 'nurse_amy', providerName: 'Nurse Amy Adams', providerRole: 'nurse', hour: 10, minutes: 20, label: 'vaccination', room: 'Room 3', status: 'confirmed' },
    { id: 'appt_bob_2', orgId: 'clinic_a', patientId: 'patient_B', patientName: 'Bob Johnson', providerId: 'dr_smith', providerName: 'Dr. Sarah Smith', providerRole: 'clinician', hour: 11, minutes: 30, label: 'results', status: 'scheduled' },
    { id: 'appt_carol', orgId: 'clinic_a', patientId: 'patient_C', patientName: 'Carol White', providerId: 'dr_jones', providerName: 'Dr. Michael Jones', providerRole: 'clinician', hour: 14, minutes: 30, label: 'medication', status: 'scheduled', dayOffset: 1 },
  ],
  followups: [
    {
      id: 'fu_alice', orgId: 'clinic_a', patientId: 'patient_A', patientName: 'Alice Smith', label: 'review',
      dueInDays: 6, status: 'to_contact', attempts: ['no_answer'], createdBy: 'dr_smith', createdByName: 'Dr. Sarah Smith', offsetMs: 3 * 864e5,
    },
    {
      id: 'fu_bob', orgId: 'clinic_a', patientId: 'patient_B', patientName: 'Bob Johnson', label: 'results',
      dueInDays: -2, status: 'to_contact', attempts: [], createdBy: 'dr_smith', createdByName: 'Dr. Sarah Smith', offsetMs: 9 * 864e5,
    },
    {
      id: 'fu_carol', orgId: 'clinic_a', patientId: 'patient_C', patientName: 'Carol White', label: 'medication',
      dueInDays: 1, status: 'unreachable', attempts: ['no_answer', 'left_message', 'no_answer'], createdBy: 'nurse_amy', createdByName: 'Nurse Amy Adams', offsetMs: 8 * 864e5,
    },
    {
      id: 'fu_david', orgId: 'clinic_a', patientId: 'patient_D', patientName: 'David Brown', label: 'other', otherText: 'Dressing change',
      dueInDays: 4, status: 'booked', attempts: ['contact_made'], bookedInDays: -1, createdBy: 'nurse_amy', createdByName: 'Nurse Amy Adams', offsetMs: 2 * 864e5,
    },
  ],
};
