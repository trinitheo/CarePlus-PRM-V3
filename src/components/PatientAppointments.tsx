import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import type { Appointment, AppointmentRequest, AppointmentStatus, FollowUp, UserRecord } from '../types';
import { dataService } from '../services';
import { REQUEST_KIND_TEXT, TIME_OF_DAY_TEXT } from '../services/appointmentRequests';
import { followUpLabelText } from '../services/followups';
import { formatWhen } from './chart/ChartAppointments';
import { PatientRequestForm, type PatientRequestMode } from './PatientRequestForm';
import { tokens } from '../theme/tokens';

/** What the patient reads for each appointment status. */
const PATIENT_STATUS: Record<AppointmentStatus, string> = {
  scheduled: 'Booked',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  in_progress: 'In your visit',
  completed: 'Attended',
  no_show: 'Missed',
  cancelled: 'Cancelled',
};
const REQ_STATUS = { waiting: 'Waiting for the clinic', approved: 'Done', declined: 'Not possible', withdrawn: 'Withdrawn' } as const;
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const link = `min-h-[44px] px-3 rounded-lg text-sm font-semibold border cursor-pointer ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;

/** What the patient reads for an open follow-up; null when there is nothing to say. */
export function followUpForPatient(f: FollowUp): string | null {
  const what = followUpLabelText(f).toLowerCase();
  if (f.status === 'to_contact') return `Your care team would like to see you by ${day(f.dueDate)} for a ${what}.`;
  if (f.status === 'unreachable') return `We've been trying to reach you about a ${what}. Please call the clinic or request an appointment.`;
  if (f.status === 'declined') return `You told us you'd rather not book a ${what} for now. You can request one at any time.`;
  return null;
}

interface Props { orgId: string; patientId: string; currentUser: UserRecord }

/** Task 18b: the patient's appointments, follow-ups and requests at one clinic. */
export const PatientAppointments: React.FC<Props> = ({ orgId, patientId, currentUser }) => {
  const [appts, setAppts] = useState<Appointment[]>([]);
  const [fus, setFus] = useState<FollowUp[]>([]);
  const [reqs, setReqs] = useState<AppointmentRequest[]>([]);
  const [mode, setMode] = useState<PatientRequestMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    Promise.all([
      dataService.listPatientAppointments(orgId, patientId),
      dataService.listPatientFollowUps(orgId, patientId),
      dataService.listPatientRequests(orgId, patientId),
    ]).then(([a, f, r]) => { setAppts(a); setFus(f); setReqs(r); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your appointments.'));
  }, [orgId, patientId]);
  useEffect(() => { reload(); }, [reload]);

  const waitingFor = (apptId: string) => reqs.find((r) => r.status === 'waiting' && r.appointmentId === apptId);
  const waitingFu = (fuId: string) => reqs.some((r) => r.status === 'waiting' && r.followUpId === fuId);
  const cancelledByMe = (a: Appointment) => reqs.some((r) => r.kind === 'cancel' && r.status === 'approved' && r.resultAppointmentId === a.id);
  const upcoming = appts.filter((a) => ['scheduled', 'confirmed', 'checked_in', 'in_progress'].includes(a.status));
  const past = appts.filter((a) => !upcoming.includes(a)).reverse().slice(0, 5);
  const fuLines = fus.map((f) => ({ f, text: followUpForPatient(f) })).filter((x) => x.text);
  const done = () => { setMode(null); reload(); };

  const row = (a: Appointment) => {
    const pending = waitingFor(a.id);
    const what = `${formatWhen(a)} with ${a.providerName}`;
    const status = a.status === 'cancelled' ? (cancelledByMe(a) ? 'Cancelled at your request' : "Cancelled by the clinic. We'll be in touch.") : PATIENT_STATUS[a.status];
    return (
      <li key={a.id} className={`p-3 rounded-lg border space-y-2 ${tokens.borders.default}`}>
        <p className={`text-sm ${tokens.text.body}`}>
          <span className={`font-semibold ${tokens.text.title}`}>{what}</span> · {followUpLabelText(a)}{a.room ? ` · ${a.room}` : ''}
        </p>
        <p className={`text-xs font-semibold ${tokens.text.muted}`}>{status}{pending ? ` · You asked: ${REQUEST_KIND_TEXT[pending.kind].toLowerCase()}` : ''}</p>
        {!pending && (a.status === 'scheduled' || a.status === 'confirmed') && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={link} onClick={() => setMode({ kind: 'reschedule', appointmentId: a.id, what })}>Ask for a new time</button>
            <button type="button" className={link} onClick={() => setMode({ kind: 'cancel', appointmentId: a.id, what })}>Ask to cancel</button>
          </div>
        )}
      </li>
    );
  };

  return (
    <section aria-label="Appointments" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={`text-sm font-bold flex items-center gap-2 ${tokens.text.title}`}><CalendarDays className="w-4 h-4" /> Appointments</h3>
        {!mode && <button type="button" className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer ${tokens.primary.base}`} onClick={() => setMode({ kind: 'new' })}>Request an appointment</button>}
      </div>
      {error && <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p>}

      {fuLines.length > 0 && (
        <ul aria-label="From your care team" className="space-y-2">
          {fuLines.map(({ f, text }) => (
            <li key={f.id} className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${tokens.primary.subtle}`}>
              <span className="text-sm">{text}</span>
              {waitingFu(f.id)
                ? <span className="text-xs font-semibold">Request sent</span>
                : !mode && <button type="button" className={link} onClick={() => setMode({ kind: 'new', label: f.label, otherText: f.otherText, followUpId: f.id })}>Request an appointment</button>}
            </li>
          ))}
        </ul>
      )}

      {mode && <PatientRequestForm orgId={orgId} patientId={patientId} currentUser={currentUser} mode={mode} onDone={done} onCancel={() => setMode(null)} />}

      {upcoming.length === 0
        ? <p className={`text-sm ${tokens.text.muted}`}>No upcoming appointments.</p>
        : <ul aria-label="Upcoming appointments" className="space-y-2">{upcoming.map(row)}</ul>}

      {reqs.length > 0 && (
        <div className="space-y-2">
          <h4 className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>My requests</h4>
          <ul aria-label="My requests" className="space-y-2">
            {reqs.slice(0, 6).map((r) => (
              <li key={r.id} className={`p-3 rounded-lg border text-sm space-y-1 ${tokens.borders.default} ${tokens.text.body}`}>
                <p>
                  <span className={`font-semibold ${tokens.text.title}`}>{REQUEST_KIND_TEXT[r.kind]}</span>
                  {r.label ? ` · ${followUpLabelText({ label: r.label, otherText: r.otherText })}` : ''}
                  {r.fromDate && r.toDate ? ` · ${day(r.fromDate)} to ${day(r.toDate)}, ${TIME_OF_DAY_TEXT[r.timeOfDay ?? 'any'].toLowerCase()}` : ''}
                  {' · '}<span className="font-semibold">{REQ_STATUS[r.status]}</span>
                </p>
                {r.reply && <p className={tokens.text.muted}>The clinic replied: {r.reply}</p>}
                {r.status === 'waiting' && (
                  <button type="button" className={link} onClick={() => dataService.withdrawRequest(orgId, r.id).then(reload).catch((e) => setError(e.message))}>Withdraw</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {past.length > 0 && (
        <details>
          <summary className={`min-h-[44px] flex items-center text-sm font-semibold cursor-pointer ${tokens.text.body}`}>Past appointments</summary>
          <ul className="space-y-2">{past.map(row)}</ul>
        </details>
      )}
    </section>
  );
};
