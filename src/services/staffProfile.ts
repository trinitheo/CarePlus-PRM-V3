/**
 * Task 9: staff profile fields shown in the clinician directory.
 *
 * Specialty and seniority are set only by an admin of the staff member's
 * organisation (enforced in firestore.rules). Seniority applies to clinicians
 * only and is never part of the stored display name: the (S)/(J)/(I) suffix is
 * always derived from the seniority field, so it cannot be faked by editing a
 * name.
 *
 * SPECIALTIES must stay identical to the list in firestore.rules
 * (isValidSpecialty). test/directory.test.ts checks every value here against
 * the real rules.
 */
import type { UserRecord } from '../types';

export const SPECIALTIES = [
  'General Medicine',
  'Oncology',
  'Haematology',
  'Radiation Oncology',
  'Surgery',
  'Anaesthesia',
  'Paediatrics',
  'Obstetrics & Gynaecology',
  'Cardiology',
  'Emergency Medicine',
  'Palliative Care',
  'Psychiatry',
  'Radiology',
  'Pharmacy',
  'General Nursing',
  'Oncology Nursing',
] as const;

export type Specialty = (typeof SPECIALTIES)[number];

/** Ordered from most to least decision authority. */
export const SENIORITY_LEVELS = ['senior', 'junior', 'intern'] as const;

export type Seniority = (typeof SENIORITY_LEVELS)[number];

export const SENIORITY_LABELS: Record<Seniority, string> = {
  senior: 'Senior',
  junior: 'Junior',
  intern: 'Intern',
};

export const SENIORITY_SUFFIX: Record<Seniority, string> = {
  senior: '(S)',
  junior: '(J)',
  intern: '(I)',
};

export function isSpecialty(value: unknown): value is Specialty {
  return typeof value === 'string' && (SPECIALTIES as readonly string[]).includes(value);
}

export function isSeniority(value: unknown): value is Seniority {
  return typeof value === 'string' && (SENIORITY_LEVELS as readonly string[]).includes(value);
}

/** "Dr. Sarah Smith (S)" for a senior clinician; the plain name for everyone else. */
export function formatStaffName(user: Pick<UserRecord, 'displayName' | 'role' | 'seniority'>): string {
  if (user.role === 'clinician' && isSeniority(user.seniority)) {
    return `${user.displayName} ${SENIORITY_SUFFIX[user.seniority]}`;
  }
  return user.displayName;
}

/** Initials for the photo placeholder: "Dr. Sarah Smith" -> "SS". Titles are skipped. */
export function staffInitials(displayName: string): string {
  const words = displayName
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^(dr|nurse|mr|mrs|ms|prof)\.?$/i.test(w));
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picked.map((w) => w[0].toUpperCase()).join('') || '?';
}

export type DirectorySort = 'name' | 'specialty' | 'seniority';

function seniorityRank(user: Pick<UserRecord, 'role' | 'seniority'>): number {
  if (user.role !== 'clinician') return SENIORITY_LEVELS.length + 1;
  return isSeniority(user.seniority) ? SENIORITY_LEVELS.indexOf(user.seniority) : SENIORITY_LEVELS.length;
}

/**
 * Sorts a copy of the list. Seniority: Senior, Junior, Intern, clinicians
 * without a level, then nurses. Specialty: A-Z with unset last. Ties by name.
 */
export function sortStaff<T extends Pick<UserRecord, 'displayName' | 'role' | 'specialty' | 'seniority'>>(
  staff: T[],
  sort: DirectorySort
): T[] {
  const byName = (a: T, b: T) => a.displayName.localeCompare(b.displayName);
  return [...staff].sort((a, b) => {
    if (sort === 'seniority') {
      const diff = seniorityRank(a) - seniorityRank(b);
      if (diff !== 0) return diff;
    } else if (sort === 'specialty') {
      if (a.specialty !== b.specialty) {
        if (!a.specialty) return 1;
        if (!b.specialty) return -1;
        return a.specialty.localeCompare(b.specialty);
      }
    }
    return byName(a, b);
  });
}

export interface StaffProfileUpdate {
  /** null clears the field. */
  specialty: Specialty | null;
  /** null clears the field. Only allowed on clinicians. */
  seniority: Seniority | null;
}

export class StaffProfileError extends Error {}

/** Checks an update against the staff member's role before it is sent. The rules enforce the same. */
export function validateStaffProfileUpdate(role: UserRecord['role'], update: StaffProfileUpdate): void {
  if (role !== 'clinician' && role !== 'nurse') {
    throw new StaffProfileError('Only clinicians and nurses have a specialty or seniority.');
  }
  if (update.specialty !== null && !isSpecialty(update.specialty)) {
    throw new StaffProfileError('Choose a specialty from the list.');
  }
  if (update.seniority !== null) {
    if (role !== 'clinician') throw new StaffProfileError('Only clinicians have a seniority level.');
    if (!isSeniority(update.seniority)) throw new StaffProfileError('Choose Senior, Junior or Intern.');
  }
}
