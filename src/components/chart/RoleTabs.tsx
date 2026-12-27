import React from 'react';
import { tokens } from '../../theme/tokens';

export type NoteRole = 'clinician' | 'nurse';
const LABEL: Record<NoteRole, string> = { clinician: 'Clinician notes', nurse: 'Nurse notes' };

/** Task 19: clinicians' and nurses' notes are kept apart, in two tabs. */
export const RoleTabs: React.FC<{ value: NoteRole; onChange: (r: NoteRole) => void; counts: Record<NoteRole, number>; badges?: Partial<Record<NoteRole, number>> }> = ({ value, onChange, counts, badges }) => (
  <div role="tablist" aria-label="Notes by role" className={`inline-flex gap-1 p-1 rounded-xl border ${tokens.borders.default} ${tokens.surfaces.muted}`}>
    {(['clinician', 'nurse'] as NoteRole[]).map((r) => (
      <button key={r} type="button" role="tab" aria-selected={value === r} onClick={() => onChange(r)}
        className={`min-h-[44px] px-4 rounded-lg text-sm font-semibold cursor-pointer flex items-center gap-2 ${value === r ? tokens.primary.base : `${tokens.text.body} ${tokens.surfaces.hover}`}`}>
        {LABEL[r]} ({counts[r]})
        {!!badges?.[r] && <span className={`px-1.5 py-0.5 rounded border text-xs ${tokens.primary.subtle}`}>{badges[r]} new</span>}
      </button>
    ))}
  </div>
);
