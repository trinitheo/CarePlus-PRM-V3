import React, { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Appointment, UserRecord } from '../../types';
import { dataService } from '../../services';
import { APPOINTMENT_STATUS_TEXT } from '../../services/appointments';
import { followUpLabelText, today } from '../../services/followups';
import { AppointmentForm, formatTime } from './AppointmentForm';
import { APPT_STYLE, AppointmentPanel } from './AppointmentPanel';
import { AppointmentRequests } from './AppointmentRequests';
import { tokens } from '../../theme/tokens';

type View = 'day' | 'week';
const DAY_MS = 864e5;
const btn = `min-h-[44px] px-3 rounded-lg text-sm font-semibold cursor-pointer border flex items-center gap-1`;

const startOfDay = (d: Date) => new Date(`${today(d)}T00:00:00`);
/** Monday of the week containing d. */
const startOfWeek = (d: Date) => { const s = startOfDay(d); return new Date(s.getTime() - ((s.getDay() + 6) % 7) * DAY_MS); };

/** Task 18a: the clinic's calendar, by day (grouped by provider) or week. */
export const AdminCalendar: React.FC<{ orgId: string; currentUser: UserRecord }> = ({ orgId, currentUser }) => {
  const [view, setView] = useState<View>('day');
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [items, setItems] = useState<Appointment[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = view === 'day' ? anchor : startOfWeek(anchor);
  const days = view === 'day' ? 1 : 7;
  const reload = useCallback(() => {
    dataService.listOrgAppointments(orgId, from, new Date(from.getTime() + days * DAY_MS))
      .then(setItems).catch((e) => setError(e instanceof Error ? e.message : 'Could not load appointments.'));
  }, [orgId, from.getTime(), days]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);

  const shift = (n: number) => setAnchor(new Date(anchor.getTime() + n * days * DAY_MS));
  const open = items.find((a) => a.id === openId) ?? null;
  const title = view === 'day'
    ? anchor.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    : `Week of ${from.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`;

  const card = (a: Appointment) => (
    <li key={a.id}>
      <button type="button" onClick={() => setOpenId(a.id === openId ? null : a.id)} aria-expanded={a.id === openId}
        className={`w-full min-h-[44px] p-2 rounded-lg border text-left text-sm cursor-pointer ${tokens.borders.default} ${tokens.surfaces.hover}`}>
        <span className={`font-semibold ${tokens.text.title}`}>{formatTime(a.startsAt)}</span> {a.patientName}
        <span className={`block text-xs ${tokens.text.muted}`}>{followUpLabelText(a)}{view === 'week' ? ` · ${a.providerName}` : ''}{a.room ? ` · ${a.room}` : ''}</span>
        <span className={`inline-block mt-1 px-1.5 py-0.5 rounded border text-xs font-semibold ${APPT_STYLE[a.status]}`}>{APPOINTMENT_STATUS_TEXT[a.status]}</span>
      </button>
    </li>
  );

  const providers = [...new Map(items.map((a) => [a.providerId, a.providerName])).entries()];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous" onClick={() => shift(-1)} className={`${btn} ${tokens.borders.default} ${tokens.surfaces.hover}`}><ChevronLeft className="w-4 h-4" /></button>
          <button type="button" onClick={() => setAnchor(startOfDay(new Date()))} className={`${btn} ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.body}`}>Today</button>
          <button type="button" aria-label="Next" onClick={() => shift(1)} className={`${btn} ${tokens.borders.default} ${tokens.surfaces.hover}`}><ChevronRight className="w-4 h-4" /></button>
          <h2 className={`text-lg font-bold ${tokens.text.title}`}>{title}</h2>
        </div>
        <div className="flex gap-2">
          {(['day', 'week'] as View[]).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
              className={`${btn} ${view === v ? tokens.primary.base : `${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.body}`}`}>
              {v === 'day' ? 'Day' : 'Week'}
            </button>
          ))}
          <button type="button" onClick={() => setBooking(true)} className={`${btn} ${tokens.primary.base}`}><CalendarPlus className="w-4 h-4" /> Book</button>
        </div>
      </div>

      {error && <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p>}
      <AppointmentRequests orgId={orgId} currentUser={currentUser} onChanged={reload} />
      {booking && <AppointmentForm orgId={orgId} currentUser={currentUser} onDone={() => { setBooking(false); reload(); }} onCancel={() => setBooking(false)} />}
      {open && <AppointmentPanel orgId={orgId} appointment={open} currentUser={currentUser} onChanged={reload} onClose={() => setOpenId(null)} />}

      {view === 'day' ? (
        items.length === 0 ? (
          <p className={`p-4 rounded-xl border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.muted}`}>No appointments.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {providers.map(([id, name]) => (
              <section key={id} aria-label={name} className={`p-3 rounded-xl border space-y-2 ${tokens.surfaces.card} ${tokens.borders.default}`}>
                <h3 className={`text-sm font-bold ${tokens.text.title}`}>{name}</h3>
                <ul className="space-y-2">{items.filter((a) => a.providerId === id).map(card)}</ul>
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="grid gap-2 md:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => new Date(from.getTime() + i * DAY_MS)).map((d) => (
            <section key={d.toISOString()} aria-label={d.toDateString()} className={`p-2 rounded-xl border space-y-2 ${tokens.surfaces.card} ${tokens.borders.default}`}>
              <h3 className={`text-xs font-bold uppercase ${tokens.text.muted}`}>{d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</h3>
              <ul className="space-y-2">{items.filter((a) => today(new Date(a.startsAt)) === today(d)).map(card)}</ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
