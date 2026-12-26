import React, { useEffect, useState } from 'react';
import { AlertCircle, CalendarCheck, PhoneCall, X } from 'lucide-react';
import type { ContactAttempt, ContactOutcome, FollowUp, UserRecord } from '../../types';
import { dataService } from '../../services';
import { CONTACT_OUTCOMES, followUpLabelText, isBookedDatePassed, STATUS_TEXT, UNREACHABLE_AFTER } from '../../services/followups';
import { tokens } from '../../theme/tokens';
import { AppointmentForm } from './AppointmentForm';

interface FollowUpPanelProps {
  orgId: string;
  followUp: FollowUp;
  currentUser: UserRecord;
  onChanged: () => void;
  onClose: () => void;
}

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-2`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;
export const formatDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Task 17a: the admin works one follow-up: log contact, book, or record a refusal. */
export const FollowUpPanel: React.FC<FollowUpPanelProps> = ({ orgId, followUp: f, currentUser, onChanged, onClose }) => {
  const [log, setLog] = useState<ContactAttempt[]>([]);
  const [bookDate, setBookDate] = useState(f.bookedFor ?? '');
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState(false);
  const [confirm, setConfirm] = useState<{ text: string; action: () => Promise<void> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const me = { uid: currentUser.uid, displayName: currentUser.displayName };

  useEffect(() => {
    dataService.listContactAttempts(orgId, f.id).then(setLog).catch(() => setLog([]));
  }, [orgId, f.id, f.attemptCount]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const canContact = f.status === 'to_contact';
  // Task 18a: a follow-up booked to an appointment is changed from the appointment.
  const canBook = (f.status === 'to_contact' || f.status === 'booked') && !f.appointmentId;

  return (
    <section aria-label={`Follow-up for ${f.patientName}`} className={`p-5 rounded-2xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className={`text-base font-bold ${tokens.text.title}`}>{f.patientName}</h3>
          <p className={`text-sm ${tokens.text.body}`}>
            {followUpLabelText(f)} · see by {formatDay(f.dueDate)} · {STATUS_TEXT[f.status]}
            {f.bookedFor ? ` for ${formatDay(f.bookedFor)}` : ''}
          </p>
          <p className={`text-xs ${tokens.text.muted}`}>Asked by {f.createdByName}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl cursor-pointer ${tokens.surfaces.hover} ${tokens.text.muted}`}>
          <X className="w-4 h-4" />
        </button>
      </div>

      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}

      {canContact && (
        <div className="space-y-2">
          <h4 className={`text-sm font-semibold flex items-center gap-2 ${tokens.text.title}`}>
            <PhoneCall className="w-4 h-4" /> Log a contact attempt
            <span className={`text-xs font-normal ${tokens.text.muted}`}>{f.failedAttempts} of {UNREACHABLE_AFTER} failed</span>
          </h4>
          <div className="flex flex-wrap gap-2">
            {CONTACT_OUTCOMES.map((o) => (
              <button key={o.id} type="button" disabled={busy} className={secondary}
                onClick={() => {
                  const action = () => dataService.logContactAttempt(orgId, f.id, o.id as ContactOutcome, me);
                  if (o.failed && f.failedAttempts + 1 >= UNREACHABLE_AFTER) {
                    setConfirm({ text: `This is the ${UNREACHABLE_AFTER}rd failed attempt. ${f.patientName} will be marked Unreachable and sent to the care team.`, action });
                  } else run(action);
                }}>
                {o.text}
              </button>
            ))}
          </div>
        </div>
      )}

      {f.status === 'to_contact' && !booking && (
        <button type="button" onClick={() => setBooking(true)} className={`${btn} ${tokens.primary.base}`}>Book an appointment</button>
      )}
      {booking && (
        <AppointmentForm orgId={orgId} currentUser={currentUser}
          fixed={{ patientId: f.patientId, patientName: f.patientName, label: f.label, otherText: f.otherText, followUpId: f.id }}
          onDone={() => { setBooking(false); onChanged(); }} onCancel={() => setBooking(false)} />
      )}
      {f.appointmentId && (
        <p className={`text-sm ${tokens.text.muted}`}>Booked to an appointment. Change, cancel or mark a no-show from the Calendar.</p>
      )}

      {canBook && (
        <div className="flex flex-wrap items-end gap-2">
          <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
            <span>{f.status === 'booked' ? 'Move the booking to' : 'Booked for'}</span>
            <input type="date" value={bookDate} onChange={(e) => setBookDate(e.target.value)}
              className={`block min-h-[44px] px-3 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`} />
          </label>
          <button type="button" disabled={busy || !bookDate} className={`${btn} ${tokens.primary.base}`}
            onClick={() => run(() => dataService.bookFollowUp(orgId, f.id, bookDate))}>
            <CalendarCheck className="w-4 h-4" /> {f.status === 'booked' ? 'Move' : 'Booked'}
          </button>
          {canContact && (
            <button type="button" disabled={busy} className={secondary}
              onClick={() => setConfirm({ text: 'Mark as declined? Only the care team can reopen it.', action: () => dataService.declineFollowUp(orgId, f.id) })}>
              Patient declined
            </button>
          )}
          {f.status === 'booked' && !f.appointmentId && (
            <button type="button" disabled={busy} className={secondary} onClick={() => run(() => dataService.markDidNotAttend(orgId, f.id))}>
              Did not attend
            </button>
          )}
        </div>
      )}

      {confirm && (
        <div role="alertdialog" aria-label="Confirm" className={`p-3 rounded-lg border space-y-2 text-sm ${tokens.surfaces.muted} ${tokens.borders.default}`}>
          <p className={`font-semibold ${tokens.text.title}`}>{confirm.text}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={`${btn} ${tokens.primary.base}`}
              onClick={() => { const a = confirm.action; setConfirm(null); run(a); }}>Yes, continue</button>
            <button type="button" disabled={busy} className={secondary} onClick={() => setConfirm(null)}>Back</button>
          </div>
        </div>
      )}

      {isBookedDatePassed(f) && (
        <p className={`p-3 rounded-lg border text-sm ${tokens.status.danger}`}>
          The booked date has passed. If the patient didn't come, mark Did not attend to contact them again.
        </p>
      )}

      {(f.status === 'unreachable' || f.status === 'declined') && (
        <p className={`p-3 rounded-lg border text-sm ${tokens.status.danger}`}>
          {f.status === 'unreachable' ? `${UNREACHABLE_AFTER} attempts failed.` : 'The patient declined.'} Shown to the care team on their dashboard. They decide what happens next.
        </p>
      )}

      <div className="space-y-1">
        <h4 className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>Contact log</h4>
        {log.length === 0 ? (
          <p className={`text-sm ${tokens.text.muted}`}>No attempts yet.</p>
        ) : (
          <ul className={`text-sm space-y-1 ${tokens.text.body}`}>
            {log.map((a) => (
              <li key={a.id}>
                {new Date(a.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} ·{' '}
                {CONTACT_OUTCOMES.find((o) => o.id === a.outcome)?.text} · {a.byName}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
