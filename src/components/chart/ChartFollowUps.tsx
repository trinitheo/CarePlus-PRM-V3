import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CalendarClock, CheckCircle2, XCircle } from 'lucide-react';
import type { FollowUp, FollowUpLabel, UserRecord } from '../../types';
import { dataService } from '../../services';
import { FOLLOW_UP_LABELS, followUpLabelText, MAX_OTHER_TEXT, OPEN_STATUSES, STATUS_TEXT, UNREACHABLE_AFTER } from '../../services/followups';
import { formatDay } from '../admin/FollowUpPanel';
import { STATUS_STYLE } from '../admin/FollowUpList';
import { tokens } from '../../theme/tokens';

interface ChartFollowUpsProps {
  orgId: string;
  patientId: string;
  currentUser: UserRecord;
}

const field = `w-full min-h-[44px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-2`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;

/** Task 17a: the care team asks for the patient to be seen again; the front desk books it. */
export const ChartFollowUps: React.FC<ChartFollowUpsProps> = ({ orgId, patientId, currentUser }) => {
  const [items, setItems] = useState<FollowUp[]>([]);
  const [label, setLabel] = useState<FollowUpLabel>('review');
  const [otherText, setOtherText] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [redate, setRedate] = useState<{ id: string; date: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = { uid: currentUser.uid, displayName: currentUser.displayName };

  const reload = useCallback(async () => setItems(await dataService.listPatientFollowUps(orgId, patientId)), [orgId, patientId]);
  useEffect(() => {
    reload().catch((e) => setError(e instanceof Error ? e.message : 'Could not load follow-ups.'));
  }, [reload]);

  const run = async (action: () => Promise<unknown>) => {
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
    const p = await dataService.getPatient(orgId, patientId);
    if (!p) throw new Error('Patient file not found.');
    await dataService.createFollowUp(orgId, patientId, `${p.firstName} ${p.lastName}`, me, { label, otherText, dueDate });
    setDueDate('');
    setOtherText('');
  });

  const open = items.filter((f) => OPEN_STATUSES.includes(f.status));
  const closed = items.filter((f) => !OPEN_STATUSES.includes(f.status));

  return (
    <section aria-label="Follow-ups" className={`p-5 rounded-xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <h3 className={`text-base font-bold flex items-center gap-2 ${tokens.text.title}`}>
        <CalendarClock className="w-5 h-5" /> Follow-ups
      </h3>

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
        <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
          <span>Reason</span>
          <select className={field} value={label} onChange={(e) => setLabel(e.target.value as FollowUpLabel)}>
            {FOLLOW_UP_LABELS.map((l) => <option key={l.id} value={l.id}>{l.text}</option>)}
          </select>
        </label>
        <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
          <span>See by</span>
          <input type="date" className={field} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        <button type="button" disabled={busy || !dueDate || (label === 'other' && !otherText.trim())} onClick={add} className={`${btn} ${tokens.primary.base}`}>
          Add follow-up
        </button>
        {label === 'other' && (
          <label className={`text-sm font-medium space-y-1 sm:col-span-3 ${tokens.text.body}`}>
            <span>Short reason</span>
            <input className={field} maxLength={MAX_OTHER_TEXT} value={otherText} onChange={(e) => setOtherText(e.target.value)} />
            <span className={`block text-xs font-normal ${tokens.text.muted}`}>No clinical details. This is visible to the front desk.</span>
          </label>
        )}
      </div>

      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}

      {[...open, ...closed].map((f) => {
        const isOpen = OPEN_STATUSES.includes(f.status);
        return (
          <div key={f.id} className={`p-3 rounded-lg border space-y-2 ${tokens.borders.default} ${isOpen ? '' : 'opacity-70'}`}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${STATUS_STYLE[f.status]}`}>
                {STATUS_TEXT[f.status]}{f.status === 'booked' && f.bookedFor ? ` for ${formatDay(f.bookedFor)}` : ''}
              </span>
              <span className={`font-semibold ${tokens.text.title}`}>{followUpLabelText(f)}</span>
              <span className={tokens.text.muted}>see by {formatDay(f.dueDate)}</span>
              <span className={`text-xs ${tokens.text.muted}`}>{f.failedAttempts}/{UNREACHABLE_AFTER} failed attempts</span>
            </div>
            <p className={`text-xs ${tokens.text.muted}`}>
              Asked by {f.createdByName}
              {f.closedByName ? ` · ${STATUS_TEXT[f.status].toLowerCase()} by ${f.closedByName}${f.closedByNoteId ? ' (note signed)' : ''}` : ''}
            </p>
            {isOpen && (
              redate?.id === f.id ? (
                <div className="flex flex-wrap items-end gap-2">
                  <input type="date" aria-label="New see-by date" className={`${field} w-auto`} value={redate.date} onChange={(e) => setRedate({ id: f.id, date: e.target.value })} />
                  <button type="button" disabled={busy || !redate.date} className={`${btn} ${tokens.primary.base}`}
                    onClick={() => run(async () => { await dataService.changeFollowUpDate(orgId, f.id, redate.date); setRedate(null); })}>
                    Save date
                  </button>
                  <button type="button" className={secondary} onClick={() => setRedate(null)}>Back</button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={secondary} onClick={() => run(() => dataService.closeFollowUp(orgId, f.id, 'done', me))}>
                    <CheckCircle2 className="w-4 h-4" /> Done
                  </button>
                  <button type="button" className={secondary} onClick={() => setRedate({ id: f.id, date: f.dueDate })}>
                    {f.status === 'unreachable' || f.status === 'declined' ? 'New date (back to the front desk)' : 'Change date'}
                  </button>
                  <button type="button" disabled={busy} className={secondary} onClick={() => run(() => dataService.closeFollowUp(orgId, f.id, 'cancelled', me))}>
                    <XCircle className="w-4 h-4" /> Cancel
                  </button>
                </div>
              )
            )}
          </div>
        );
      })}
    </section>
  );
};
