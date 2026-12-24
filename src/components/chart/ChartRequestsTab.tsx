import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ClipboardList, Pencil, RotateCcw } from 'lucide-react';
import type { CareRequest, CareRequestKind, UserRecord } from '../../types';
import { dataService } from '../../services';
import { isOverdue, MAX_REQUEST_DETAILS, MAX_REQUEST_TITLE } from '../../services/requests';
import { tokens } from '../../theme/tokens';
import { ChartFollowUps } from './ChartFollowUps';

interface ChartRequestsTabProps {
  orgId: string;
  patientId: string;
  currentUser: UserRecord;
}

interface Draft {
  kind: CareRequestKind;
  title: string;
  details: string;
  dueDate: string;
}

const EMPTY: Draft = { kind: 'asking', title: '', details: '', dueDate: '' };
export const KIND_LABEL: Record<CareRequestKind, string> = { asking: 'Asking you', doing: 'Doing for you' };
const field = `w-full min-h-[44px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-2`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;
export const formatDue = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Open first (overdue, then soonest due, then newest), then done (most recent first). */
export function sortRequests(list: CareRequest[]): CareRequest[] {
  const open = list.filter((r) => r.status === 'open').sort((a, b) =>
    Number(isOverdue(b)) - Number(isOverdue(a)) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || b.createdAt.localeCompare(a.createdAt));
  const done = list.filter((r) => r.status === 'done').sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  return [...open, ...done];
}

const DraftForm: React.FC<{ value: Draft; onChange: (d: Draft) => void; kindFixed?: boolean }> = ({ value, onChange, kindFixed }) => (
  <div className="grid gap-3 sm:grid-cols-2">
    {!kindFixed && (
      <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
        <span>Type</span>
        <select className={field} value={value.kind} onChange={(e) => onChange({ ...value, kind: e.target.value as CareRequestKind })}>
          <option value="asking">Asking the patient to do something</option>
          <option value="doing">Something we are doing for them</option>
        </select>
      </label>
    )}
    <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
      <span>Due date (optional)</span>
      <input type="date" className={field} value={value.dueDate} onChange={(e) => onChange({ ...value, dueDate: e.target.value })} />
    </label>
    <label className={`text-sm font-medium space-y-1 sm:col-span-2 ${tokens.text.body}`}>
      <span>Title</span>
      <input className={field} maxLength={MAX_REQUEST_TITLE} value={value.title} placeholder="e.g. Book a blood test"
        onChange={(e) => onChange({ ...value, title: e.target.value })} />
    </label>
    <label className={`text-sm font-medium space-y-1 sm:col-span-2 ${tokens.text.body}`}>
      <span>Details (optional)</span>
      <textarea className={field} rows={2} maxLength={MAX_REQUEST_DETAILS} value={value.details}
        onChange={(e) => onChange({ ...value, details: e.target.value })} />
    </label>
  </div>
);

/** Task 14b: what the team is asking of the patient and doing for them. */
export const ChartRequestsTab: React.FC<ChartRequestsTabProps> = ({ orgId, patientId, currentUser }) => {
  const [items, setItems] = useState<CareRequest[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = { uid: currentUser.uid, displayName: currentUser.displayName, role: currentUser.role };

  const reload = useCallback(async () => setItems(sortRequests(await dataService.listRequests(orgId, patientId))), [orgId, patientId]);

  useEffect(() => {
    reload().catch((e) => setError(e instanceof Error ? e.message : 'Could not load requests.'));
  }, [reload]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const add = () => run(async () => {
    await dataService.createRequest(orgId, patientId, me, draft);
    setDraft(EMPTY);
  });

  return (
    <div className="space-y-6">
      <ChartFollowUps orgId={orgId} patientId={patientId} currentUser={currentUser} />

      <section aria-label="Add a request or action" className={`p-5 rounded-xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default}`}>
        <h3 className={`text-base font-bold flex items-center gap-2 ${tokens.text.title}`}>
          <ClipboardList className="w-5 h-5" /> Add a request or action
        </h3>
        <DraftForm value={draft} onChange={setDraft} />
        <button type="button" disabled={busy || !draft.title.trim()} onClick={add} className={`${btn} ${tokens.primary.base}`}>Add</button>
      </section>

      {error && (
        <div role="alert" className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}

      <section aria-label="Requests and actions" className="space-y-3">
        {items.length === 0 && <p className={`text-sm ${tokens.text.muted}`}>Nothing yet.</p>}
        {items.map((r) => {
          const overdue = isOverdue(r);
          const done = r.status === 'done';
          return (
            <div key={r.id} className={`p-4 rounded-xl border space-y-2 ${tokens.surfaces.card} ${tokens.borders.default} ${done ? 'opacity-70' : ''}`}>
              {editing?.id === r.id ? (
                <>
                  <DraftForm value={editing.draft} onChange={(d) => setEditing({ id: r.id, draft: d })} kindFixed />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy || !editing.draft.title.trim()} className={`${btn} ${tokens.primary.base}`}
                      onClick={() => run(async () => { await dataService.updateRequest(orgId, patientId, r.id, editing.draft); setEditing(null); })}>
                      Save
                    </button>
                    <button type="button" className={secondary} onClick={() => setEditing(null)}>Back</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`px-2 py-0.5 rounded border font-semibold ${r.kind === 'asking' ? tokens.roles.patient : tokens.roles.nurse}`}>{KIND_LABEL[r.kind]}</span>
                    {done && <span className={`px-2 py-0.5 rounded border font-semibold ${tokens.status.active}`}>Done</span>}
                    {overdue && <span className={`px-2 py-0.5 rounded border font-semibold ${tokens.status.danger}`}>Overdue</span>}
                    {r.dueDate && <span className={tokens.text.muted}>Due {formatDue(r.dueDate)}</span>}
                  </div>
                  <div className={`font-semibold ${tokens.text.title} ${done ? 'line-through' : ''}`}>{r.title}</div>
                  {r.details && <p className={`text-sm ${tokens.text.body}`}>{r.details}</p>}
                  <p className={`text-xs ${tokens.text.muted}`}>
                    {r.ownerName}{done && r.doneByName ? ` · done by ${r.doneByName}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {done ? (
                      <button type="button" disabled={busy} className={secondary}
                        onClick={() => run(() => dataService.setRequestStatus(orgId, patientId, r.id, 'open', me))}>
                        <RotateCcw className="w-4 h-4" /> Reopen
                      </button>
                    ) : (
                      <button type="button" disabled={busy} className={secondary}
                        onClick={() => run(() => dataService.setRequestStatus(orgId, patientId, r.id, 'done', me))}>
                        <CheckCircle2 className="w-4 h-4" /> Mark done
                      </button>
                    )}
                    {r.ownerId === currentUser.uid && !done && (
                      <button type="button" className={secondary}
                        onClick={() => setEditing({ id: r.id, draft: { kind: r.kind, title: r.title, details: r.details ?? '', dueDate: r.dueDate ?? '' } })}>
                        <Pencil className="w-4 h-4" /> Edit
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
};
