import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock } from 'lucide-react';
import type { FollowUp, FollowUpStatus, UserRecord } from '../../types';
import { dataService } from '../../services';
import { followUpLabelText, isFollowUpOverdue, STATUS_TEXT, today, UNREACHABLE_AFTER } from '../../services/followups';
import { FollowUpPanel, formatDay } from './FollowUpPanel';
import { tokens } from '../../theme/tokens';

type Filter = 'overdue' | 'week' | 'all';

export const STATUS_STYLE: Record<FollowUpStatus, string> = {
  to_contact: `${tokens.surfaces.muted} ${tokens.borders.default} ${tokens.text.body}`,
  booked: tokens.status.active,
  unreachable: tokens.status.danger,
  declined: tokens.status.danger,
  done: tokens.status.removed,
  cancelled: tokens.status.removed,
};

const Attempts: React.FC<{ n: number }> = ({ n }) => (
  <span className={`text-xs ${tokens.text.muted}`} aria-label={`${n} of ${UNREACHABLE_AFTER} failed attempts`}>
    {'●'.repeat(Math.min(n, UNREACHABLE_AFTER))}{'○'.repeat(Math.max(UNREACHABLE_AFTER - n, 0))} {n}/{UNREACHABLE_AFTER}
  </span>
);

/** Task 17a: the admin's follow-up work list, on Today. */
export const FollowUpList: React.FC<{ orgId: string; currentUser: UserRecord }> = ({ orgId, currentUser }) => {
  const [items, setItems] = useState<FollowUp[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    () => dataService.listOrgFollowUps(orgId).then(setItems).catch((e) => setError(e instanceof Error ? e.message : 'Could not load follow-ups.')),
    [orgId],
  );
  useEffect(() => {
    reload();
  }, [reload]);

  if (!items) return error ? <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p> : null;

  const weekEnd = today(new Date(Date.now() + 7 * 864e5));
  const working = items.filter((f) => f.status === 'to_contact' || f.status === 'booked');
  const shown = working.filter((f) => filter === 'all' || (filter === 'overdue' ? isFollowUpOverdue(f) : f.dueDate <= weekEnd));
  const flagged = items.filter((f) => f.status === 'unreachable' || f.status === 'declined');
  const open = items.find((f) => f.id === openId) ?? null;
  const counts: Record<Filter, number> = {
    overdue: working.filter((f) => isFollowUpOverdue(f)).length,
    week: working.filter((f) => f.dueDate <= weekEnd).length,
    all: working.length,
  };

  const row = (f: FollowUp) => {
    const overdue = isFollowUpOverdue(f);
    return (
      <li key={f.id}>
        <button type="button" onClick={() => setOpenId(f.id === openId ? null : f.id)} aria-expanded={f.id === openId}
          className={`w-full min-h-[44px] px-3 py-2 grid grid-cols-2 sm:grid-cols-[1.4fr_1.4fr_1fr_1fr_auto] items-center gap-2 text-left text-sm rounded-lg cursor-pointer ${tokens.surfaces.hover}`}>
          <span className={`font-semibold ${tokens.text.title}`}>{f.patientName}</span>
          <span className={tokens.text.body}>{followUpLabelText(f)}</span>
          <span className={overdue ? 'font-semibold' : tokens.text.muted}>
            {overdue && <span className={`mr-1 px-1.5 py-0.5 rounded border text-xs ${tokens.status.danger}`}>Overdue</span>}
            {formatDay(f.dueDate)}
          </span>
          <span>
            <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${STATUS_STYLE[f.status]}`}>
              {STATUS_TEXT[f.status]}{f.status === 'booked' && f.bookedFor ? ` ${formatDay(f.bookedFor)}` : ''}
            </span>
          </span>
          <Attempts n={f.failedAttempts} />
        </button>
      </li>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={`text-xs font-bold uppercase tracking-wide flex items-center gap-2 ${tokens.text.muted}`}>
          <CalendarClock className="w-4 h-4" /> Follow-ups
        </h2>
        <div role="group" aria-label="Show" className="flex gap-1">
          {(['overdue', 'week', 'all'] as Filter[]).map((k) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
              className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold cursor-pointer border ${filter === k ? tokens.primary.base : `${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.body}`}`}>
              {k === 'overdue' ? 'Overdue' : k === 'week' ? 'This week' : 'All'} ({counts[k]})
            </button>
          ))}
        </div>
      </div>

      <div className={`p-3 rounded-2xl border ${tokens.surfaces.card} ${tokens.borders.default}`}>
        {shown.length === 0 ? (
          <p className={`p-2 text-sm ${tokens.text.muted}`}>Nothing here.</p>
        ) : (
          <ul aria-label="Follow-ups to work" className="space-y-1">{shown.map(row)}</ul>
        )}
      </div>

      {open && <FollowUpPanel orgId={orgId} followUp={open} currentUser={currentUser} onChanged={reload} onClose={() => setOpenId(null)} />}

      {flagged.length > 0 && (
        <div className={`p-3 rounded-2xl border space-y-1 ${tokens.status.danger}`}>
          <h3 className="text-sm font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" /> Unreachable or declined ({flagged.length}): with the care team
          </h3>
          <ul aria-label="Unreachable or declined" className="space-y-1">{flagged.map(row)}</ul>
        </div>
      )}
    </div>
  );
};
