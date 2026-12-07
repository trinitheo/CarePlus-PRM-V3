import React from 'react';
import { Search } from 'lucide-react';
import type { DirectorySort } from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';

export type RoleFilter = 'all' | 'clinician' | 'nurse';

export interface DirectoryFilterValue {
  search: string;
  /** '' means all staff. */
  patientId: string;
  role: RoleFilter;
  sort: DirectorySort;
}

export interface PatientOption {
  id: string;
  label: string;
}

interface DirectoryFiltersProps {
  value: DirectoryFilterValue;
  onChange: (value: DirectoryFilterValue) => void;
  patients: PatientOption[];
  /** Explains which patients appear in the care-team list. */
  patientHint: string;
}

const fieldClass = `w-full min-h-[44px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const labelClass = `block text-xs font-semibold uppercase tracking-wide mb-1.5 ${tokens.text.muted}`;

export const DirectoryFilters: React.FC<DirectoryFiltersProps> = ({ value, onChange, patients, patientHint }) => {
  const set = <K extends keyof DirectoryFilterValue>(key: K, v: DirectoryFilterValue[K]) => onChange({ ...value, [key]: v });

  return (
    <section
      aria-label="Filter and sort"
      className={`p-5 rounded-xl border grid gap-4 sm:grid-cols-2 lg:grid-cols-4 ${tokens.surfaces.card} ${tokens.borders.default}`}
    >
      <div>
        <label htmlFor="dir-search" className={labelClass}>Search</label>
        <div className="relative">
          <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${tokens.text.muted}`} />
          <input
            id="dir-search"
            type="search"
            placeholder="Search by name"
            value={value.search}
            onChange={(e) => set('search', e.target.value)}
            className={`${fieldClass} pl-9`}
          />
        </div>
      </div>

      <div>
        <label htmlFor="dir-patient" className={labelClass}>Care team of</label>
        <select id="dir-patient" value={value.patientId} onChange={(e) => set('patientId', e.target.value)} className={fieldClass}>
          <option value="">All staff</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        <p className={`text-xs mt-1 ${tokens.text.muted}`}>{patientHint}</p>
      </div>

      <div>
        <label htmlFor="dir-role" className={labelClass}>Role</label>
        <select id="dir-role" value={value.role} onChange={(e) => set('role', e.target.value as RoleFilter)} className={fieldClass}>
          <option value="all">All roles</option>
          <option value="clinician">Clinicians</option>
          <option value="nurse">Nurses</option>
        </select>
      </div>

      <div>
        <label htmlFor="dir-sort" className={labelClass}>Sort by</label>
        <select id="dir-sort" value={value.sort} onChange={(e) => set('sort', e.target.value as DirectorySort)} className={fieldClass}>
          <option value="name">Name</option>
          <option value="specialty">Specialty (A–Z)</option>
          <option value="seniority">Seniority (S → J → I)</option>
        </select>
      </div>
    </section>
  );
};
