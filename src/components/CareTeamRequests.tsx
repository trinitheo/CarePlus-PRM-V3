import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ClipboardList } from 'lucide-react';
import type { CareRequest, PatientCareTeamMember, UserRecord } from '../types';
import { dataService } from '../services';
import { isOverdue } from '../services/requests';
import { formatDue, KIND_LABEL, sortRequests } from './chart/ChartRequestsTab';
import { tokens } from '../theme/tokens';

interface CareTeamRequestsProps {
  orgId: string;
  patientId: string;
  members: PatientCareTeamMember[];
  currentUser: UserRecord;
}

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-2`;

/**
 * Task 14b: the patient's view of what each team member is asking of them and
 * doing for them, grouped by person. Items the patient has not seen are marked
 * New, then marked seen (the badge stays until they leave the screen).
 */
export const CareTeamRequests: React.FC<CareTeamRequestsProps> = ({ orgId, patientId, members, currentUser }) => {
  const [items, setItems] = useState<CareRequest[]>([]);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await dataService.listRequests(orgId, patientId);
    setItems(sortRequests(list));
    return list;
  }, [orgId, patientId]);

  useEffect(() => {
    reload()
      .then((list) => {
        const unseen = list.filter((r) => !r.patientSeen).map((r) => r.id);
        setNewIds(new Set(unseen));
        return dataService.markRequestsSeen(orgId, patientId, unseen);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load requests.'));
  }, [reload, orgId, patientId]);

  const markDone = (r: CareRequest) => {
    setBusy(true);
    setError(null);
    dataService
      .setRequestStatus(orgId, patientId, r.id, 'done', { uid: currentUser.uid, displayName: currentUser.displayName, role: currentUser.role })
      .then(() => {
        setConfirming(null);
        return reload();
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Something went wrong. Try again.'))
      .finally(() => setBusy(false));
  };

  if (items.length === 0 && !error) return null;

  const memberIds = new Set(members.map((m) => m.userId));
  const groups = [
    ...members.map((m) => ({ key: m.userId, title: m.displayName, items: items.filter((r) => r.ownerId === m.userId) })),
    { key: 'earlier', title: 'From earlier team members', items: items.filter((r) => !memberIds.has(r.ownerId)) },
  ].filter((g) => g.items.length > 0);

  const renderItem = (r: CareRequest) => {
    const done = r.status === 'done';
    return (
      <li key={r.id} className={`p-3 rounded-lg border space-y-1 ${tokens.borders.default} ${done ? 'opacity-70' : ''}`}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {newIds.has(r.id) && <span className={`px-2 py-0.5 rounded border font-semibold ${tokens.primary.subtle}`}>New</span>}
          {done && <span className={`px-2 py-0.5 rounded border font-semibold ${tokens.status.active}`}>Done</span>}
          {isOverdue(r) && <span className={`px-2 py-0.5 rounded border font-semibold ${tokens.status.danger}`}>Overdue</span>}
          {r.dueDate && <span className={tokens.text.muted}>Due {formatDue(r.dueDate)}</span>}
        </div>
        <div className={`text-sm font-semibold ${tokens.text.title} ${done ? 'line-through' : ''}`}>{r.title}</div>
        {r.details && <p className={`text-sm ${tokens.text.body}`}>{r.details}</p>}
        {r.kind === 'asking' && !done && (
          confirming === r.id ? (
            <div className={`p-3 rounded-lg border space-y-2 text-sm ${tokens.surfaces.muted} ${tokens.borders.subtle}`}>
              <p className={`font-semibold ${tokens.text.title}`}>Mark "{r.title}" as done?</p>
              <p className={tokens.text.body}>You can't undo this. If you marked it by mistake, message your care team and they'll add it again.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => markDone(r)} className={`${btn} ${tokens.primary.base}`}>Yes, it's done</button>
                <button type="button" disabled={busy} onClick={() => setConfirming(null)}
                  className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>Not yet</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(r.id)}
              className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>
              <CheckCircle2 className="w-4 h-4" /> Mark as done
            </button>
          )
        )}
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <h3 className={`text-sm font-bold flex items-center gap-2 ${tokens.text.title}`}>
        <ClipboardList className="w-4 h-4" /> What your care team is asking and doing
        {newIds.size > 0 && (
          <span className={`px-2 py-0.5 rounded-full border text-xs font-semibold ${tokens.primary.subtle}`}>
            {newIds.size} new from your care team
          </span>
        )}
      </h3>
      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title} className="space-y-2">
          <h4 className={`text-sm font-semibold ${tokens.text.body}`}>{g.title}</h4>
          {(['asking', 'doing'] as const).map((kind) => {
            const list = g.items.filter((r) => r.kind === kind);
            if (list.length === 0) return null;
            return (
              <div key={kind} className="space-y-1">
                <div className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>{KIND_LABEL[kind]}</div>
                <ul className="space-y-2">{list.map(renderItem)}</ul>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
};
