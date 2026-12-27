import React, { useEffect, useState } from 'react';
import { AlertCircle, CalendarClock, CheckCircle2, ChevronRight, FilePlus2, Link2, Mail, Users } from 'lucide-react';
import type { Appointment, StaffAbsence, UserRecord } from '../../types';
import { APPOINTMENT_STATUS_TEXT } from '../../services/appointments';
import { formatTime } from './AppointmentForm';
import { APPT_STYLE } from './AppointmentPanel';
import { AppointmentRequests } from './AppointmentRequests';
import { absenceCounter, absencePhase } from './StaffCoverPanel';
import { dataService } from '../../services';
import type { AdminQueueItem, AdminQueueInvite, AdminWorkQueue } from '../../services/types';
import { tokens } from '../../theme/tokens';
import { FollowUpList } from './FollowUpList';

interface AdminTodayProps {
  currentUser: UserRecord;
  orgId: string;
  onNewFile: () => void;
  onBuildTeam: () => void;
  onOpenTeam: (patientId: string) => void;
  onOpenInvite: (patientId: string) => void;
  onOpenCover: () => void;
  onOpenCalendar: () => void;
}

const ENDS_SOON_MS = 2 * 24 * 60 * 60 * 1000;

const PREVIEW = 5;

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

interface CardProps {
  title: string;
  icon: React.ReactNode;
  items: (AdminQueueItem | AdminQueueInvite)[];
  onOpen: (patientId: string) => void;
}

const QueueCard: React.FC<CardProps> = ({ title, icon, items, onOpen }) => {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? items : items.slice(0, PREVIEW);
  return (
    <section aria-label={title} className={`p-5 rounded-2xl border flex flex-col gap-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <h3 className={`text-sm font-semibold flex items-center gap-2 ${tokens.text.title}`}>
        {icon} {title}
      </h3>
      <div className={`text-3xl font-bold ${tokens.text.title}`}>{items.length}</div>
      <ul className="space-y-1">
        {shown.map((it) => {
          const invite = 'daysWaiting' in it ? it : null;
          return (
            <li key={it.patientId}>
              <button
                type="button"
                onClick={() => onOpen(it.patientId)}
                className={`w-full min-h-[44px] px-2 rounded-lg flex items-center justify-between gap-2 text-left text-sm cursor-pointer ${tokens.surfaces.hover}`}
              >
                <span>
                  <span className={`font-medium ${tokens.text.body}`}>{it.patientName}</span>
                  {invite && (
                    <span className={`block text-xs ${tokens.text.muted}`}>
                      {invite.daysWaiting} {invite.daysWaiting === 1 ? 'day' : 'days'}
                      {invite.overdue && (
                        <span className={`ml-2 px-1.5 py-0.5 rounded border font-semibold ${tokens.status.danger}`}>Overdue</span>
                      )}
                    </span>
                  )}
                </span>
                <ChevronRight className={`w-4 h-4 shrink-0 ${tokens.text.muted}`} />
              </button>
            </li>
          );
        })}
      </ul>
      {items.length > PREVIEW && (
        <button type="button" onClick={() => setShowAll(!showAll)} className={`text-sm font-semibold text-left cursor-pointer ${tokens.text.body}`}>
          {showAll ? 'Show fewer' : `View all ${items.length} →`}
        </button>
      )}
    </section>
  );
};

/** Task 16a: who is away now or soon, and who covers them. */
const StaffAwayCard: React.FC<{ absences: StaffAbsence[]; onOpen: () => void }> = ({ absences, onOpen }) => {
  const now = Date.now();
  return (
    <section aria-label="Staff away" className={`p-5 rounded-2xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <h3 className={`text-sm font-semibold flex items-center gap-2 ${tokens.text.title}`}>
        <CalendarClock className="w-4 h-4" /> Staff away
      </h3>
      <ul className="space-y-1">
        {absences.map((a) => {
          const endsSoon = absencePhase(a) === 'current' && Date.parse(a.endsAt) - now < ENDS_SOON_MS;
          return (
            <li key={a.id}>
              <button type="button" onClick={onOpen}
                className={`w-full min-h-[44px] px-2 rounded-lg flex items-center justify-between gap-2 text-left text-sm cursor-pointer ${tokens.surfaces.hover}`}>
                <span>
                  <span className={`font-medium ${tokens.text.body}`}>{a.staffName}</span>
                  <span className={tokens.text.muted}>: covered by {a.coverName} until{' '}
                    {new Date(a.endsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                  <span className={`block text-xs ${tokens.text.muted}`}>
                    {absenceCounter(a)}
                    {endsSoon && <span className={`ml-2 px-1.5 py-0.5 rounded border font-semibold ${tokens.status.danger}`}>Ends soon</span>}
                  </span>
                </span>
                <ChevronRight className={`w-4 h-4 shrink-0 ${tokens.text.muted}`} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export const AdminToday: React.FC<AdminTodayProps> = ({ currentUser, orgId, onNewFile, onBuildTeam, onOpenTeam, onOpenInvite, onOpenCover, onOpenCalendar }) => {
  const [queue, setQueue] = useState<AdminWorkQueue | null>(null);
  const [away, setAway] = useState<StaffAbsence[]>([]);
  const [appts, setAppts] = useState<Appointment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();

  useEffect(() => {
    let live = true;
    dataService
      .getAdminWorkQueue(orgId)
      .then((q) => live && setQueue(q))
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Could not load your work queue.'));
    const dayStart = new Date(`${now.toLocaleDateString('en-CA')}T00:00:00`);
    dataService
      .listOrgAppointments(orgId, dayStart, new Date(dayStart.getTime() + 864e5))
      .then((list) => live && setAppts(list.filter((a) => a.status !== 'cancelled')))
      .catch(() => undefined);
    dataService
      .listAbsences(orgId)
      .then((list) => live && setAway(list.filter((a) => absencePhase(a) !== 'finished')))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [orgId]);

  const firstName = currentUser.displayName.split(' ')[0];
  const cards = queue
    ? [
        { key: 'invites', title: 'Invites waiting', icon: <Mail className="w-4 h-4" />, items: queue.invitesWaiting, onOpen: onOpenInvite },
        { key: 'teams', title: 'No care team', icon: <Users className="w-4 h-4" />, items: queue.noCareTeam, onOpen: onOpenTeam },
        { key: 'notInvited', title: 'Not invited', icon: <Link2 className="w-4 h-4" />, items: queue.notInvited, onOpen: onOpenInvite },
      ].filter((c) => c.items.length > 0)
    : [];
  const total = cards.reduce((n, c) => n + c.items.length, 0);

  const actionClass = `min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold flex items-center gap-2 cursor-pointer`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className={`text-xl font-bold ${tokens.text.title}`}>
            {greeting(now)}, {firstName}
          </h1>
          {queue && (
            <p className={`text-sm ${tokens.text.muted}`}>
              {total === 0 ? 'Nothing needs your attention' : `${total} ${total === 1 ? 'thing needs' : 'things need'} your attention`}
            </p>
          )}
        </div>
        <p className={`text-sm ${tokens.text.muted}`}>
          {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={onNewFile} className={`${actionClass} ${tokens.primary.base}`}>
          <FilePlus2 className="w-4 h-4" /> New patient file
        </button>
        <button type="button" onClick={onBuildTeam} className={`${actionClass} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>
          <Users className="w-4 h-4" /> Build a care team
        </button>
      </div>

      {error && (
        <div role="alert" className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {queue && (
        <div className="space-y-3">
          <h2 className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>Needs attention</h2>
          {cards.length === 0 ? (
            <div className={`p-5 rounded-2xl border flex items-start gap-3 text-sm ${tokens.status.active}`}>
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              Nothing needs your attention. Every file has a care team and every invite has been accepted.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              {cards.map((c) => (
                <QueueCard key={c.key} title={c.title} icon={c.icon} items={c.items} onOpen={c.onOpen} />
              ))}
            </div>
          )}
        </div>
      )}

      <AppointmentRequests orgId={orgId} currentUser={currentUser} />

      <section aria-label="Today's appointments" className={`p-5 rounded-2xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>Today's appointments ({appts.length})</h2>
          <button type="button" onClick={onOpenCalendar} className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold border cursor-pointer ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>
            Open calendar
          </button>
        </div>
        {appts.length === 0 ? (
          <p className={`text-sm ${tokens.text.muted}`}>No appointments today.</p>
        ) : (
          <ul className="space-y-1">
            {appts.map((a) => (
              <li key={a.id} className={`flex flex-wrap items-center gap-2 text-sm ${tokens.text.body}`}>
                <span className={`font-semibold ${tokens.text.title}`}>{formatTime(a.startsAt)}</span> {a.patientName} · {a.providerName}
                <span className={`px-2 py-0.5 rounded border text-xs font-semibold ${APPT_STYLE[a.status]}`}>{APPOINTMENT_STATUS_TEXT[a.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FollowUpList orgId={orgId} currentUser={currentUser} noTeamPatientIds={queue?.noCareTeam.map((p) => p.patientId) ?? []} onBuildTeam={onOpenTeam} />

      {away.length > 0 && <StaffAwayCard absences={away} onOpen={onOpenCover} />}
    </div>
  );
};
