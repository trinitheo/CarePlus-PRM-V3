import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CalendarDays } from 'lucide-react';
import type { Appointment, ClinicalNote, UserRecord, VisitPrepNote } from '../../types';
import { NoteEditor } from './NoteEditor';
import { dataService } from '../../services';
import { ACTIVE_APPOINTMENT, APPOINTMENT_STATUS_TEXT } from '../../services/appointments';
import { followUpLabelText } from '../../services/followups';
import { formatTime } from '../admin/AppointmentForm';
import { APPT_STYLE } from '../admin/AppointmentPanel';
import { tokens } from '../../theme/tokens';

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;

/** Task 18b: the patient's note to the care team, on the appointment it was sent with. */
export const PrepNote: React.FC<{ note?: VisitPrepNote }> = ({ note }) =>
  note ? <p className={`p-2 rounded-lg border text-sm ${tokens.borders.subtle} ${tokens.surfaces.muted} ${tokens.text.body}`}><span className="font-semibold">From the patient:</span> {note.text}</p> : null;

/** Task 18a: the appointment's own provider starts and completes the visit. */
export const VisitButtons: React.FC<{ orgId: string; appointment: Appointment; currentUser: UserRecord; onChanged: () => void }> = ({ orgId, appointment: a, currentUser, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState<ClinicalNote[] | null>(null);
  if (a.providerId !== currentUser.uid || (a.status !== 'checked_in' && a.status !== 'in_progress')) return null;
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    action().then(onChanged).catch((e) => setError(e instanceof Error ? e.message : 'Something went wrong.')).finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {a.status === 'checked_in' && (
        <button type="button" disabled={busy} className={`${btn} ${tokens.primary.base}`} onClick={() => run(() => dataService.startVisit(orgId, a.id))}>Start visit</button>
      )}
      <button type="button" disabled={busy} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}
        onClick={() => run(() => dataService.completeVisit(orgId, a.id, { uid: currentUser.uid, displayName: currentUser.displayName }))}>
        Complete visit
      </button>
      <button type="button" disabled={busy} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}
        onClick={() => dataService.listSignedNotes(orgId, a.patientId).catch(() => [] as ClinicalNote[]).then(setWriting)}>
        Write visit note
      </button>
      {writing && (
        <NoteEditor orgId={orgId} patientId={a.patientId} currentUser={currentUser} appointmentId={a.id} signed={writing}
          onClose={() => setWriting(null)} onChanged={onChanged} />
      )}
      {error && <span role="alert" className={`text-xs ${tokens.text.muted}`}>{error}</span>}
    </div>
  );
};

export const formatWhen = (a: Appointment) =>
  `${new Date(a.startsAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${formatTime(a.startsAt)}`;

/** Task 18a: a patient's appointments in the chart: upcoming first, then past. */
export const ChartAppointments: React.FC<{ orgId: string; patientId: string; currentUser: UserRecord }> = ({ orgId, patientId, currentUser }) => {
  const [items, setItems] = useState<Appointment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [prep, setPrep] = useState<Record<string, VisitPrepNote>>({});
  const reload = useCallback(() => {
    dataService.listVisitPrep(orgId, patientId).then((l) => setPrep(Object.fromEntries(l.map((n) => [n.id, n])))).catch(() => setPrep({}));
    dataService.listPatientAppointments(orgId, patientId).then(setItems).catch((e) => setError(e instanceof Error ? e.message : 'Could not load appointments.'));
  }, [orgId, patientId]);
  useEffect(() => { reload(); }, [reload]);

  const upcoming = items.filter((a) => ACTIVE_APPOINTMENT.includes(a.status));
  const past = items.filter((a) => !ACTIVE_APPOINTMENT.includes(a.status)).reverse();

  return (
    <section aria-label="Appointments" className={`p-5 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <h3 className={`text-base font-bold flex items-center gap-2 ${tokens.text.title}`}>
        <CalendarDays className="w-5 h-5" /> Appointments
      </h3>
      <p className={`text-xs ${tokens.text.muted}`}>The front desk books and changes appointments.</p>
      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      {items.length === 0 && !error && <p className={`text-sm ${tokens.text.muted}`}>No appointments.</p>}
      {[...upcoming, ...past].map((a) => (
        <div key={a.id} className={`p-3 rounded-lg border space-y-2 ${tokens.borders.default} ${ACTIVE_APPOINTMENT.includes(a.status) ? '' : 'opacity-70'}`}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${APPT_STYLE[a.status]}`}>{APPOINTMENT_STATUS_TEXT[a.status]}</span>
            <span className={`font-semibold ${tokens.text.title}`}>{formatWhen(a)}</span>
            <span className={tokens.text.body}>{followUpLabelText(a)} with {a.providerName}{a.room ? ` · ${a.room}` : ''}</span>
          </div>
          <PrepNote note={a.requestId ? prep[a.requestId] : undefined} />
          <VisitButtons orgId={orgId} appointment={a} currentUser={currentUser} onChanged={reload} />
        </div>
      ))}
    </section>
  );
};
