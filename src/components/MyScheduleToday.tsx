import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import type { Appointment, UserRecord, VisitPrepNote } from '../types';
import { dataService } from '../services';
import { APPOINTMENT_STATUS_TEXT } from '../services/appointments';
import { followUpLabelText, today } from '../services/followups';
import { formatTime } from './admin/AppointmentForm';
import { APPT_STYLE } from './admin/AppointmentPanel';
import { PrepNote, VisitButtons } from './chart/ChartAppointments';
import { tokens } from '../theme/tokens';

/**
 * Task 18a: the signed-in clinician's or nurse's appointments today. Read one
 * patient at a time (the rules allow the care team to read only their own
 * patients' appointments).
 */
export const MyScheduleToday: React.FC<{ orgId: string; patientIds: string[]; currentUser: UserRecord }> = ({ orgId, patientIds, currentUser }) => {
  const navigate = useNavigate();
  const [items, setItems] = useState<Appointment[]>([]);
  const [prep, setPrep] = useState<Record<string, VisitPrepNote>>({});
  const key = patientIds.join(',');

  const reload = useCallback(() => {
    const t = today();
    Promise.all(patientIds.map((id) => dataService.listPatientAppointments(orgId, id).catch(() => [] as Appointment[])))
      .then((lists) => setItems(lists.flat().filter((a) => a.providerId === currentUser.uid && today(new Date(a.startsAt)) === t && a.status !== 'cancelled')
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))));
    // Task 18b: the patients' notes to the care team, for today's appointments booked from a request.
    Promise.all(patientIds.map((id) => dataService.listVisitPrep(orgId, id).catch(() => [] as VisitPrepNote[])))
      .then((lists) => setPrep(Object.fromEntries(lists.flat().map((n) => [n.id, n]))));
  }, [orgId, key, currentUser.uid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);

  return (
    <section aria-label="My schedule today" className={`p-5 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <h2 className={`text-base font-bold flex items-center gap-2 ${tokens.text.title}`}>
        <CalendarDays className="w-5 h-5" /> My schedule today
      </h2>
      {items.length === 0 ? (
        <p className={`text-sm ${tokens.text.muted}`}>No appointments with you today.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((a) => (
            <li key={a.id} className={`p-3 rounded-lg border space-y-2 ${tokens.borders.default}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className={`font-semibold ${tokens.text.title}`}>{formatTime(a.startsAt)}</span>
                <button type="button" onClick={() => navigate(`/patients/${orgId}/${a.patientId}`)}
                  className={`min-h-[44px] font-semibold underline cursor-pointer ${tokens.text.title}`}>{a.patientName}</button>
                <span className={tokens.text.body}>{followUpLabelText(a)}{a.room ? ` · ${a.room}` : ''}</span>
                <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${APPT_STYLE[a.status]}`}>{APPOINTMENT_STATUS_TEXT[a.status]}</span>
              </div>
              <PrepNote note={a.requestId ? prep[a.requestId] : undefined} />
              <VisitButtons orgId={orgId} appointment={a} currentUser={currentUser} onChanged={reload} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
