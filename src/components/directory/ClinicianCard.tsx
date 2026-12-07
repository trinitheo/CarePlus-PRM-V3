import React, { useEffect, useRef, useState } from 'react';
import { Camera, Mail, MoreVertical, Pencil, Phone } from 'lucide-react';
import type { UserRecord } from '../../types';
import { formatStaffName, isSeniority, SENIORITY_LABELS, staffInitials } from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';

interface ClinicianCardProps {
  staff: UserRecord;
  /** Admin only: shows the ⋮ menu with "Edit specialty & seniority". */
  canEdit: boolean;
  onEdit: (staff: UserRecord) => void;
}

const ROLE_LABELS: Record<string, string> = { clinician: 'Clinician', nurse: 'Nurse' };

export const ClinicianCard: React.FC<ClinicianCardProps> = ({ staff, canEdit, onEdit }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const role = staff.role === 'nurse' ? 'nurse' : 'clinician';

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const seniority =
    role === 'clinician' ? (isSeniority(staff.seniority) ? SENIORITY_LABELS[staff.seniority] : 'Not set') : '—';

  return (
    <article
      data-testid="clinician-card"
      className={`p-6 rounded-xl border flex flex-col gap-5 ${tokens.surfaces.card} ${tokens.borders.default} shadow-xs`}
    >
      <div className="flex items-center justify-between min-h-[36px]">
        <span className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${tokens.roles[role]}`}>
          {ROLE_LABELS[role]}
        </span>
        {canEdit && (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-label={`Actions for ${staff.displayName}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer ${tokens.surfaces.hover} ${tokens.text.body}`}
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div
                role="menu"
                className={`absolute right-0 top-10 z-10 w-60 p-1.5 rounded-xl border shadow-lg ${tokens.surfaces.card} ${tokens.borders.default}`}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(staff);
                  }}
                  className={`w-full px-3 py-2.5 rounded-lg text-sm flex items-center gap-2.5 cursor-pointer ${tokens.surfaces.hover} ${tokens.text.body}`}
                >
                  <Pencil className="w-4 h-4" /> Edit specialty &amp; seniority
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col items-center text-center gap-1">
        {/* Photo placeholder: initials until staff photos are supported */}
        <div className="relative mb-2" title="Photo not added yet">
          <div
            className={`w-20 h-20 rounded-full border-2 flex items-center justify-center text-xl font-bold ${tokens.primary.subtle}`}
          >
            {staffInitials(staff.displayName)}
          </div>
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full border flex items-center justify-center ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.muted}`}
          >
            <Camera className="w-3.5 h-3.5" />
          </span>
        </div>
        <h3 className={`text-lg font-bold ${tokens.text.title}`}>{formatStaffName(staff)}</h3>
        <p className={`text-sm ${staff.specialty ? tokens.text.body : tokens.text.muted}`}>
          {staff.specialty || 'No specialty set'}
        </p>
      </div>

      <dl className={`grid grid-cols-2 rounded-lg border text-center ${tokens.borders.default}`}>
        <div className={`py-3 border-r ${tokens.borders.default}`}>
          <dt className={`text-sm font-semibold ${tokens.text.title}`}>Seniority</dt>
          <dd className={`text-sm mt-1 ${tokens.text.muted}`}>{seniority}</dd>
        </div>
        <div className="py-3">
          <dt className={`text-sm font-semibold ${tokens.text.title}`}>Role</dt>
          <dd className={`text-sm mt-1 ${tokens.text.muted}`}>{ROLE_LABELS[role]}</dd>
        </div>
      </dl>

      <ul className={`space-y-2 text-sm ${tokens.text.body}`}>
        <li className="flex items-center gap-2 min-w-0">
          <Mail className={`w-4 h-4 shrink-0 ${tokens.text.muted}`} />
          <span className="truncate">{staff.email || 'No email on file'}</span>
        </li>
        <li className="flex items-center gap-2">
          <Phone className={`w-4 h-4 shrink-0 ${tokens.text.muted}`} />
          <span>{staff.phone || 'No phone on file'}</span>
        </li>
      </ul>
    </article>
  );
};
