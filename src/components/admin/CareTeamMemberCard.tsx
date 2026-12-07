import React, { useEffect, useRef, useState } from 'react';
import { Camera, Mail, MoreVertical, Phone, RotateCcw, UserMinus } from 'lucide-react';
import type { CareTeamMemberRecord, UserRecord } from '../../types';
import { formatStaffName, staffInitials } from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';

interface CareTeamMemberCardProps {
  entry: CareTeamMemberRecord;
  /** The staff account, for specialty, seniority and contact details. */
  staff?: UserRecord;
  busy: boolean;
  onRemove: (entry: CareTeamMemberRecord) => void;
  onReAdd: (entry: CareTeamMemberRecord) => void;
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const CareTeamMemberCard: React.FC<CareTeamMemberCardProps> = ({ entry, staff, busy, onRemove, onReAdd }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const removed = entry.status === 'removed';
  const name = staff ? formatStaffName(staff) : entry.displayName || entry.userId;

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const menuItem = `w-full px-3 py-2.5 rounded-lg text-sm flex items-center gap-2.5 cursor-pointer ${tokens.surfaces.hover} ${tokens.text.body}`;

  return (
    <article
      data-testid={removed ? 'team-card-removed' : 'team-card-active'}
      className={`p-6 rounded-xl border flex flex-col gap-4 ${tokens.borders.default} ${removed ? `${tokens.surfaces.muted} opacity-75` : `${tokens.surfaces.card} shadow-xs`}`}
    >
      <div className="flex items-center justify-between min-h-[36px]">
        <span className={`px-2.5 py-1 rounded-md text-xs font-semibold border capitalize ${tokens.roles[entry.role]}`}>
          {entry.role}
        </span>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            aria-label={`Actions for ${entry.displayName || entry.userId}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={busy}
            onClick={() => setMenuOpen((open) => !open)}
            className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-50 ${tokens.surfaces.hover} ${tokens.text.body}`}
          >
            <MoreVertical className="w-4 h-4" />
          </button>
          {menuOpen && (
            <div role="menu" className={`absolute right-0 top-10 z-10 w-52 p-1.5 rounded-xl border shadow-lg ${tokens.surfaces.card} ${tokens.borders.default}`}>
              {removed ? (
                <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); onReAdd(entry); }}>
                  <RotateCcw className="w-4 h-4" /> Re-add to team
                </button>
              ) : (
                <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); setConfirming(true); }}>
                  <UserMinus className="w-4 h-4" /> Remove from team
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col items-center text-center gap-1">
        <div className="relative mb-2" title="Photo not added yet">
          <div className={`w-16 h-16 rounded-full border-2 flex items-center justify-center text-lg font-bold ${tokens.primary.subtle}`}>
            {staffInitials(entry.displayName || entry.userId)}
          </div>
          <span className={`absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full border flex items-center justify-center ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.muted}`}>
            <Camera className="w-3 h-3" />
          </span>
        </div>
        <h3 className={`text-base font-bold ${tokens.text.title}`}>{name}</h3>
        <p className={`text-sm ${staff?.specialty ? tokens.text.body : tokens.text.muted}`}>{staff?.specialty || 'No specialty set'}</p>
      </div>

      <p className={`text-xs text-center ${tokens.text.muted}`}>
        {removed ? `Removed ${formatDate(entry.removedAt)}` : `On team since ${formatDate(entry.createdAt ?? entry.joinedAt)}`}
      </p>

      {staff && (
        <ul className={`space-y-1.5 text-sm ${tokens.text.body}`}>
          <li className="flex items-center gap-2 min-w-0">
            <Mail className={`w-4 h-4 shrink-0 ${tokens.text.muted}`} />
            <span className="truncate">{staff.email || 'No email on file'}</span>
          </li>
          <li className="flex items-center gap-2">
            <Phone className={`w-4 h-4 shrink-0 ${tokens.text.muted}`} />
            <span>{staff.phone || 'No phone on file'}</span>
          </li>
        </ul>
      )}

      {confirming && (
        <div role="alertdialog" aria-label="Confirm removal" className={`p-3 rounded-lg border text-sm space-y-3 ${tokens.status.danger}`}>
          <p>Remove {entry.displayName || entry.userId} from this care team? They lose access to the chart.</p>
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => setConfirming(false)} className={`min-h-[36px] px-3 rounded-lg border font-semibold cursor-pointer ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.title}`}>
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={() => { setConfirming(false); onRemove(entry); }} className={`min-h-[36px] px-3 rounded-lg font-semibold cursor-pointer disabled:opacity-50 ${tokens.primary.base}`}>
              Remove
            </button>
          </div>
        </div>
      )}
    </article>
  );
};
