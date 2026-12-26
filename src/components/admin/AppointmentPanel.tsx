import React, { useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import type { Appointment, AppointmentStatus, UserRecord } from '../../types';
import { dataService } from '../../services';
import { APPOINTMENT_STATUS_TEXT, MAX_CANCEL_REASON } from '../../services/appointments';
import { followUpLabelText } from '../../services/followups';
import { AppointmentForm, formatTime } from './AppointmentForm';
import { tokens } from '../../theme/tokens';

export const APPT_STYLE: Record<AppointmentStatus, string> = {
  scheduled: `${tokens.surfaces.muted} ${tokens.borders.default} ${tokens.text.body}`,
  confirmed: tokens.primary.subtle,
  checked_in: tokens.status.active,
  in_progress: tokens.status.active,
  completed: tokens.status.removed,
  no_show: tokens.status.danger,
  cancelled: tokens.status.removed,
};

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;
const secondary = `${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;

interface AppointmentPanelProps {
  orgId: string;
  appointment: Appointment;
  currentUser: UserRecord;
  onChanged: () => void;
  onClose: () => void;
}

/** Task 18a: the admin runs one appointment: confirm, check in, no-show, cancel, change. */
export const AppointmentPanel: React.FC<AppointmentPanelProps> = ({ orgId, appointment: a, currentUser, onChanged, onClose }) => {
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = { uid: currentUser.uid, displayName: currentUser.displayName };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setMode('view');
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const waiting = a.status === 'scheduled' || a.status === 'confirmed';
  const day = new Date(a.startsAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <section aria-label={`Appointment for ${a.patientName}`} className={`p-5 rounded-2xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className={`text-base font-bold ${tokens.text.title}`}>{a.patientName}</h3>
          <p className={`text-sm ${tokens.text.body}`}>
            {day}, {formatTime(a.startsAt)}–{formatTime(a.endsAt)} · {a.providerName} · {followUpLabelText(a)}{a.room ? ` · ${a.room}` : ''}
          </p>
          <span className={`inline-block mt-1 px-2 py-0.5 rounded border text-xs font-semibold ${APPT_STYLE[a.status]}`}>{APPOINTMENT_STATUS_TEXT[a.status]}</span>
          {a.followUpId && <span className={`ml-2 text-xs ${tokens.text.muted}`}>Booked from a follow-up</span>}
          {a.cancelReason && <p className={`mt-1 text-xs ${tokens.text.muted}`}>Cancelled: {a.cancelReason}</p>}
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

      {mode === 'move' && <AppointmentForm orgId={orgId} currentUser={currentUser} moving={a} onDone={() => { setMode('view'); onChanged(); }} onCancel={() => setMode('view')} />}

      {mode === 'cancel' && (
        <div className="space-y-2">
          <label className={`text-sm font-medium space-y-1 block ${tokens.text.body}`}>
            <span>Reason for cancelling</span>
            <input className={`w-full min-h-[44px] px-3 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default}`} maxLength={MAX_CANCEL_REASON}
              value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Patient asked to rebook" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || !reason.trim()} className={`${btn} ${tokens.primary.base}`}
              onClick={() => run(() => dataService.cancelAppointment(orgId, a.id, reason, me))}>Cancel appointment</button>
            <button type="button" className={secondary} onClick={() => setMode('view')}>Back</button>
          </div>
        </div>
      )}

      {mode === 'view' && (
        <div className="flex flex-wrap gap-2">
          {a.status === 'scheduled' && (
            <button type="button" disabled={busy} className={secondary} onClick={() => run(() => dataService.confirmAppointment(orgId, a.id))}>Confirm</button>
          )}
          {waiting && (
            <>
              <button type="button" disabled={busy} className={`${btn} ${tokens.primary.base}`} onClick={() => run(() => dataService.checkInAppointment(orgId, a.id, me))}>Check in</button>
              <button type="button" disabled={busy} className={secondary} onClick={() => run(() => dataService.markNoShow(orgId, a.id, me))}>No-show</button>
              <button type="button" className={secondary} onClick={() => setMode('move')}>Change</button>
            </>
          )}
          {(waiting || a.status === 'checked_in') && (
            <button type="button" className={secondary} onClick={() => setMode('cancel')}>Cancel</button>
          )}
          {a.status === 'checked_in' && <p className={`text-sm self-center ${tokens.text.muted}`}>Waiting for {a.providerName} to start the visit.</p>}
        </div>
      )}
    </section>
  );
};
