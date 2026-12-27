import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Inbox } from 'lucide-react';
import type { Appointment, AppointmentRequest, UserRecord } from '../../types';
import { dataService } from '../../services';
import { MAX_NOTE, REQUEST_KIND_TEXT, TIME_OF_DAY_TEXT } from '../../services/appointmentRequests';
import { followUpLabelText } from '../../services/followups';
import { formatWhen } from '../chart/ChartAppointments';
import { AppointmentForm } from './AppointmentForm';
import { tokens } from '../../theme/tokens';

const btn = `min-h-[44px] px-3 rounded-lg text-sm font-semibold cursor-pointer disabled:opacity-50`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

type Working = { id: string; step: 'book' | 'move' | 'decline'; appt?: Appointment };

/** Task 18b: the front desk answers patients' appointment requests. */
export const AppointmentRequests: React.FC<{ orgId: string; currentUser: UserRecord; onChanged?: () => void }> = ({ orgId, currentUser, onChanged }) => {
  const [items, setItems] = useState<AppointmentRequest[]>([]);
  const [appts, setAppts] = useState<Record<string, Appointment>>({});
  const [working, setWorking] = useState<Working | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const admin = { uid: currentUser.uid, displayName: currentUser.displayName };

  const reload = useCallback(async () => {
    try {
      const list = await dataService.listWaitingRequests(orgId);
      setItems(list);
      // The appointments that reschedule/cancel requests point at.
      const pids = [...new Set(list.filter((r) => r.appointmentId).map((r) => r.patientId))];
      const all = (await Promise.all(pids.map((p) => dataService.listPatientAppointments(orgId, p)))).flat();
      setAppts(Object.fromEntries(all.map((a) => [a.id, a])));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load requests.');
    }
  }, [orgId]);
  useEffect(() => { reload(); }, [reload]);

  const finish = () => { setWorking(null); setReply(''); reload(); onChanged?.(); };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await action(); finish(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Try again.'); } finally { setBusy(false); }
  };

  return (
    <section aria-label="Appointment requests" className={`p-5 rounded-2xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <h2 className={`text-xs font-bold uppercase tracking-wide flex items-center gap-2 ${tokens.text.muted}`}>
        <Inbox className="w-4 h-4" /> Appointment requests ({items.length})
      </h2>
      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      {items.length === 0 && <p className={`text-sm ${tokens.text.muted}`}>No requests waiting.</p>}
      <ul className="space-y-3">
        {items.map((r) => {
          const a = r.appointmentId ? appts[r.appointmentId] : undefined;
          const w = working?.id === r.id ? working : null;
          return (
            <li key={r.id} className={`p-3 rounded-lg border space-y-2 ${tokens.borders.default}`}>
              <p className={`text-sm ${tokens.text.body}`}>
                <span className={`font-semibold ${tokens.text.title}`}>{r.patientName}</span> · {REQUEST_KIND_TEXT[r.kind]}
                {r.label ? ` · ${followUpLabelText({ label: r.label, otherText: r.otherText })}` : ''}
                {a ? ` · now ${formatWhen(a)} with ${a.providerName}` : ''}
              </p>
              {r.fromDate && r.toDate && (
                <p className={`text-sm ${tokens.text.body}`}>Prefers {day(r.fromDate)} to {day(r.toDate)}, {TIME_OF_DAY_TEXT[r.timeOfDay ?? 'any'].toLowerCase()}</p>
              )}
              {r.followUpId && <p className={`text-xs ${tokens.text.muted}`}>Answers a follow-up from the care team</p>}
              {r.schedulingNote && <p className={`text-sm italic ${tokens.text.body}`}>“{r.schedulingNote}”</p>}

              {!w && (
                <div className="flex flex-wrap gap-2">
                  {r.kind === 'new' && <button type="button" className={`${btn} ${tokens.primary.base}`} onClick={() => setWorking({ id: r.id, step: 'book' })}>Book</button>}
                  {r.kind === 'reschedule' && a && <button type="button" className={`${btn} ${tokens.primary.base}`} onClick={() => setWorking({ id: r.id, step: 'move', appt: a })}>Choose a new time</button>}
                  {r.kind === 'cancel' && a && (
                    <button type="button" disabled={busy} className={`${btn} ${tokens.primary.base}`}
                      onClick={() => run(() => dataService.cancelAppointment(orgId, a.id, 'Patient asked to cancel', admin, r.id))}>Cancel the appointment</button>
                  )}
                  <button type="button" className={secondary} onClick={() => setWorking({ id: r.id, step: 'decline' })}>Decline</button>
                </div>
              )}

              {w?.step === 'book' && r.label && (
                <AppointmentForm orgId={orgId} currentUser={currentUser} requestId={r.id}
                  fixed={{ patientId: r.patientId, patientName: r.patientName, label: r.label, otherText: r.otherText, followUpId: r.followUpId }}
                  onDone={finish} onCancel={() => setWorking(null)} />
              )}
              {w?.step === 'move' && w.appt && (
                <AppointmentForm orgId={orgId} currentUser={currentUser} requestId={r.id} moving={w.appt} onDone={finish} onCancel={() => setWorking(null)} />
              )}
              {w?.step === 'decline' && (
                <div className="space-y-2">
                  <label className={`text-sm font-medium space-y-1 block ${tokens.text.body}`}>
                    <span>Message to the patient</span>
                    <input className={`w-full min-h-[44px] px-3 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default}`} maxLength={MAX_NOTE}
                      value={reply} onChange={(e) => setReply(e.target.value)} placeholder="e.g. Please call us; Dr Smith is away that week." />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy || !reply.trim()} className={`${btn} ${tokens.primary.base}`}
                      onClick={() => run(() => dataService.declineRequest(orgId, r.id, reply, currentUser.uid))}>Send and decline</button>
                    <button type="button" className={secondary} onClick={() => setWorking(null)}>Back</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
