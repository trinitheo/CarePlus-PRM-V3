import React, { useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import type { UserRecord } from '../../types';
import {
  isSeniority,
  isSpecialty,
  SENIORITY_LABELS,
  SENIORITY_LEVELS,
  SPECIALTIES,
  type Seniority,
  type Specialty,
  type StaffProfileUpdate,
} from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';

interface EditStaffProfileDialogProps {
  staff: UserRecord;
  onSave: (update: StaffProfileUpdate) => Promise<void>;
  onClose: () => void;
}

const fieldClass = `w-full min-h-[44px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const labelClass = `block text-sm font-semibold mb-1.5 ${tokens.text.title}`;

export const EditStaffProfileDialog: React.FC<EditStaffProfileDialogProps> = ({ staff, onSave, onClose }) => {
  const isClinician = staff.role === 'clinician';
  const [specialty, setSpecialty] = useState<string>(isSpecialty(staff.specialty) ? staff.specialty : '');
  const [seniority, setSeniority] = useState<string>(isSeniority(staff.seniority) ? staff.seniority : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave({
        specialty: specialty ? (specialty as Specialty) : null,
        seniority: isClinician && seniority ? (seniority as Seniority) : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-text-title/40" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-profile-title"
        className={`w-full max-w-md p-6 rounded-2xl border shadow-lg space-y-5 ${tokens.surfaces.card} ${tokens.borders.default}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="edit-profile-title" className={`text-lg font-bold ${tokens.text.title}`}>
              Specialty &amp; seniority
            </h2>
            <p className={`text-sm ${tokens.text.muted}`}>{staff.displayName}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer ${tokens.surfaces.hover} ${tokens.text.muted}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label htmlFor="edit-specialty" className={labelClass}>Specialty</label>
          <select id="edit-specialty" value={specialty} onChange={(e) => setSpecialty(e.target.value)} className={fieldClass}>
            <option value="">Not set</option>
            {SPECIALTIES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>

        {isClinician ? (
          <div>
            <label htmlFor="edit-seniority" className={labelClass}>Seniority</label>
            <select id="edit-seniority" value={seniority} onChange={(e) => setSeniority(e.target.value)} className={fieldClass}>
              <option value="">Not set</option>
              {SENIORITY_LEVELS.map((s) => (
                <option key={s} value={s}>{SENIORITY_LABELS[s]}</option>
              ))}
            </select>
            <p className={`text-xs mt-1.5 ${tokens.text.muted}`}>
              Shown as (S), (J) or (I) after the name. Senior decisions outrank Junior, and Junior outrank Intern.
            </p>
          </div>
        ) : (
          <p className={`text-sm ${tokens.text.muted}`}>Seniority applies to clinicians only.</p>
        )}

        {error && (
          <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold border cursor-pointer ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50 ${tokens.primary.base}`}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
