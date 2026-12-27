import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { FollowUpLabel, TimeOfDay, UserRecord } from '../types';
import { dataService } from '../services';
import { MAX_NOTE, TIME_OF_DAY_TEXT } from '../services/appointmentRequests';
import { FOLLOW_UP_LABELS, MAX_OTHER_TEXT, today } from '../services/followups';
import { tokens } from '../theme/tokens';

const field = `w-full min-h-[44px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const lbl = `text-sm font-medium space-y-1 block ${tokens.text.body}`;
const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;

export type PatientRequestMode =
  | { kind: 'new'; label?: FollowUpLabel; otherText?: string; followUpId?: string }
  | { kind: 'reschedule'; appointmentId: string; what: string }
  | { kind: 'cancel'; appointmentId: string; what: string };

interface Props {
  orgId: string;
  patientId: string;
  currentUser: UserRecord;
  mode: PatientRequestMode;
  onDone: () => void;
  onCancel: () => void;
}

const Counter: React.FC<{ value: string }> = ({ value }) => (
  <span className={`block text-right text-xs ${tokens.text.muted}`}>{value.length}/{MAX_NOTE}</span>
);

/** Task 18b: the patient asks for an appointment, a new time, or a cancellation. */
export const PatientRequestForm: React.FC<Props> = ({ orgId, patientId, currentUser, mode, onDone, onCancel }) => {
  const inTwoWeeks = today(new Date(Date.now() + 14 * 864e5));
  const [label, setLabel] = useState<FollowUpLabel>(mode.kind === 'new' ? mode.label ?? 'review' : 'review');
  const [otherText, setOtherText] = useState(mode.kind === 'new' ? mode.otherText ?? '' : '');
  const [fromDate, setFromDate] = useState(today());
  const [toDate, setToDate] = useState(inTwoWeeks);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('any');
  const [schedulingNote, setSchedulingNote] = useState('');
  const [prepNote, setPrepNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonFixed = mode.kind === 'new' && !!mode.followUpId;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const notes = { schedulingNote, prepNote };
      const input = mode.kind === 'new'
        ? { kind: 'new' as const, label, otherText, followUpId: mode.followUpId, fromDate, toDate, timeOfDay, ...notes }
        : mode.kind === 'reschedule'
          ? { kind: 'reschedule' as const, appointmentId: mode.appointmentId, fromDate, toDate, timeOfDay, ...notes }
          : { kind: 'cancel' as const, appointmentId: mode.appointmentId, schedulingNote };
      await dataService.sendAppointmentRequest(orgId, patientId, currentUser.uid, input);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send your request. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const title = mode.kind === 'new' ? 'Request an appointment' : mode.kind === 'reschedule' ? `Ask for a new time: ${mode.what}` : `Ask to cancel: ${mode.what}`;

  return (
    <section aria-label={title} className={`p-4 rounded-xl border space-y-3 ${tokens.surfaces.muted} ${tokens.borders.default}`}>
      <h4 className={`text-sm font-bold ${tokens.text.title}`}>{title}</h4>
      {mode.kind !== 'new' && <p className={`text-xs ${tokens.text.muted}`}>Your appointment stays as it is until the clinic replies.</p>}

      {mode.kind === 'new' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={lbl}>
            <span>Reason</span>
            <select className={field} value={label} disabled={reasonFixed} onChange={(e) => setLabel(e.target.value as FollowUpLabel)}>
              {FOLLOW_UP_LABELS.map((l) => <option key={l.id} value={l.id}>{l.text}</option>)}
            </select>
          </label>
          {label === 'other' && (
            <label className={lbl}>
              <span>In a few words</span>
              <input className={field} maxLength={MAX_OTHER_TEXT} value={otherText} disabled={reasonFixed} onChange={(e) => setOtherText(e.target.value)} />
            </label>
          )}
        </div>
      )}

      {mode.kind !== 'cancel' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={lbl}><span>From</span><input type="date" className={field} value={fromDate} min={today()} onChange={(e) => setFromDate(e.target.value)} /></label>
          <label className={lbl}><span>To</span><input type="date" className={field} value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value)} /></label>
          <label className={lbl}>
            <span>Time of day</span>
            <select className={field} value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}>
              {(Object.keys(TIME_OF_DAY_TEXT) as TimeOfDay[]).map((t) => <option key={t} value={t}>{TIME_OF_DAY_TEXT[t]}</option>)}
            </select>
          </label>
        </div>
      )}

      <label className={lbl}>
        <span>For the front desk: scheduling needs (optional)</span>
        <input className={field} maxLength={MAX_NOTE} value={schedulingNote} onChange={(e) => setSchedulingNote(e.target.value)} placeholder="e.g. Mornings only, I work afternoons" />
        <span className={`flex justify-between text-xs ${tokens.text.muted}`}><span>The front desk reads this. Please don't include medical details here.</span><span>{schedulingNote.length}/{MAX_NOTE}</span></span>
      </label>

      {mode.kind !== 'cancel' && (
        <label className={lbl}>
          <span>For your care team: anything to help prepare for your visit (optional)</span>
          <textarea className={`${field} min-h-[88px]`} maxLength={MAX_NOTE} value={prepNote} onChange={(e) => setPrepNote(e.target.value)}
            placeholder="e.g. What has changed, what you'd like to talk about" />
          <span className={`text-xs ${tokens.text.muted}`}>Only your care team reads this. It is kept in your health record.</span>
          <Counter value={prepNote} />
        </label>
      )}

      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || (label === 'other' && !otherText.trim() && mode.kind === 'new')} onClick={send} className={`${btn} ${tokens.primary.base}`}>Send request</button>
        <button type="button" onClick={onCancel} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>Back</button>
      </div>
    </section>
  );
};
