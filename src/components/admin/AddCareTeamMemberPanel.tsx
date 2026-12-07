import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { UserRecord } from '../../types';
import { formatStaffName, sortStaff, staffInitials } from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';

interface AddCareTeamMemberPanelProps {
  /** Clinicians and nurses of the clinic who are not active on this team. */
  candidates: UserRecord[];
  busyUid: string | null;
  onAdd: (staff: UserRecord) => void;
  onClose: () => void;
}

export const AddCareTeamMemberPanel: React.FC<AddCareTeamMemberPanelProps> = ({ candidates, busyUid, onAdd, onClose }) => {
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = candidates.filter(
      (s) => !term || s.displayName.toLowerCase().includes(term) || (s.specialty ?? '').toLowerCase().includes(term)
    );
    return sortStaff(filtered, 'seniority');
  }, [candidates, search]);

  return (
    <section
      aria-label="Add a care team member"
      className={`p-5 rounded-xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default} shadow-xs`}
    >
      <div className="flex items-center justify-between gap-4">
        <h3 className={`text-base font-bold ${tokens.text.title}`}>Add a clinician or nurse</h3>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer ${tokens.surfaces.hover} ${tokens.text.muted}`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="relative">
        <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${tokens.text.muted}`} />
        <input
          type="search"
          aria-label="Search staff"
          placeholder="Search by name or specialty"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`w-full min-h-[44px] pl-9 pr-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`}
        />
      </div>

      {visible.length === 0 ? (
        <p className={`text-sm ${tokens.text.muted}`}>
          {candidates.length === 0 ? 'Everyone in this clinic is already on the team.' : 'No staff match that search.'}
        </p>
      ) : (
        <ul className={`divide-y rounded-lg border ${tokens.borders.default}`}>
          {visible.map((s) => (
            <li key={s.uid} className="flex items-center gap-3 p-3">
              <div className={`w-10 h-10 rounded-full border flex items-center justify-center text-sm font-bold shrink-0 ${tokens.primary.subtle}`}>
                {staffInitials(s.displayName)}
              </div>
              <div className="min-w-0 flex-1">
                <div className={`text-sm font-semibold truncate ${tokens.text.title}`}>{formatStaffName(s)}</div>
                <div className={`text-xs truncate ${tokens.text.muted}`}>{s.specialty || 'No specialty set'}</div>
              </div>
              <span className={`px-2 py-0.5 rounded-md text-xs font-semibold border capitalize ${tokens.roles[s.role === 'nurse' ? 'nurse' : 'clinician']}`}>
                {s.role}
              </span>
              <button
                type="button"
                aria-label={`Add ${s.displayName}`}
                disabled={busyUid !== null}
                onClick={() => onAdd(s)}
                className={`min-h-[40px] px-3 rounded-lg text-sm font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${tokens.primary.base}`}
              >
                <Plus className="w-4 h-4" /> {busyUid === s.uid ? 'Adding…' : 'Add'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
