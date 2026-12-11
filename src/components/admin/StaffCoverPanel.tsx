import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CalendarClock, CheckCircle2, UserRoundCheck } from 'lucide-react';
import type { StaffAbsence, UserRecord } from '../../types';
import { dataService } from '../../services';
import type { CoverChange, CoverPreview } from '../../services/types';
import { coverDayNumber, coverDays } from '../../services/careTeams';
import { tokens } from '../../theme/tokens';

interface StaffCoverPanelProps {
  orgId: string;
  adminUid: string;
}

type Phase = 'current' | 'upcoming' | 'finished';

/** The cover runs from the start of the first day to the end of the last day, local time. */
const dayStart = (d: string) => new Date(`${d}T00:00:00`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999`);
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const todayInput = () => new Date().toLocaleDateString('en-CA');

export function absencePhase(a: StaffAbsence, now: Date = new Date()): Phase {
  if (a.status !== 'active' || now.getTime() >= Date.parse(a.endsAt)) return 'finished';
  return now.getTime() < Date.parse(a.startsAt) ? 'upcoming' : 'current';
}

/** The day counter: "Day 3 of 10", "Starts 14 Dec · 10 days", or "Lasted 10 days". */
export function absenceCounter(a: StaffAbsence, now: Date = new Date()): string {
  const total = coverDays(a.startsAt, a.endsAt);
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const phase = absencePhase(a, now);
  if (a.status === 'cancelled') return `Cancelled · was ${days(total)}`;
  if (phase === 'upcoming') return `Starts ${shortDate(a.startsAt)} · ${days(total)}`;
  if (phase === 'current') return `Day ${coverDayNumber(a.startsAt, a.endsAt, now)} of ${total}`;
  return `Lasted ${days(total)}`;
}

const field = `w-full min-h-[44px] px-3 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const button = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;
const secondary = `${button} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`;

export const StaffCoverPanel: React.FC<StaffCoverPanelProps> = ({ orgId, adminUid }) => {
  const [staff, setStaff] = useState<UserRecord[]>([]);
  const [absences, setAbsences] = useState<StaffAbsence[]>([]);
  const [awayUid, setAwayUid] = useState('');
  const [coverUid, setCoverUid] = useState('');
  const [from, setFrom] = useState(todayInput());
  const [until, setUntil] = useState('');
  const [preview, setPreview] = useState<CoverPreview | null>(null);
  const [extendFor, setExtendFor] = useState<{ id: string; date: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [s, a] = await Promise.all([dataService.listOrgStaff(orgId), dataService.listAbsences(orgId)]);
    setStaff([...s].sort((x, y) => x.displayName.localeCompare(y.displayName)));
    setAbsences(a);
  }, [orgId]);

  useEffect(() => {
    reload().catch((e) => setError(e instanceof Error ? e.message : 'Could not load staff.'));
  }, [reload]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const nameOf = (uid: string) => staff.find((s) => s.uid === uid)?.displayName ?? '';
  const edit = (fn: () => void) => () => {
    fn();
    setPreview(null);
  };

  const checkCover = () => run(async () => setPreview(await dataService.previewCover(orgId, awayUid, coverUid)));

  const confirm = () =>
    run(async () => {
      const r = await dataService.startCover(orgId, adminUid, {
        staffUid: awayUid, coverUid, startsAt: dayStart(from), endsAt: dayEnd(until),
      });
      setNotice(`${nameOf(coverUid)} is covering ${r.covered} of ${nameOf(awayUid)}'s patients until ${shortDate(dayEnd(until).toISOString())}.`);
      setPreview(null);
      setAwayUid('');
      setCoverUid('');
      setUntil('');
      await reload();
    });

  const change = (a: StaffAbsence, c: CoverChange, done: string) =>
    run(async () => {
      await dataService.changeCoverEnd(orgId, a.id, c);
      setExtendFor(null);
      setNotice(done);
      await reload();
    });

  const ready = awayUid && coverUid && from && until;
  const ordered = [...absences].sort((x, y) => {
    const rank = { current: 0, upcoming: 1, finished: 2 } as const;
    return rank[absencePhase(x)] - rank[absencePhase(y)] || x.startsAt.localeCompare(y.startsAt);
  });

  return (
    <div className="space-y-6">
      <section aria-label="Arrange cover" className={`p-6 rounded-2xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default}`}>
        <h2 className={`text-base font-bold flex items-center gap-2 ${tokens.text.title}`}>
          <UserRoundCheck className="w-5 h-5" /> Arrange cover
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
            <span>Who is away</span>
            <select className={field} value={awayUid} onChange={(e) => edit(() => setAwayUid(e.target.value))()}>
              <option value="">Choose…</option>
              {staff.map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>)}
            </select>
          </label>
          <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
            <span>Covered by</span>
            <select className={field} value={coverUid} onChange={(e) => edit(() => setCoverUid(e.target.value))()}>
              <option value="">Choose…</option>
              {staff.filter((s) => s.uid !== awayUid).map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>)}
            </select>
          </label>
          <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
            <span>From</span>
            <input type="date" className={field} value={from} onChange={(e) => edit(() => setFrom(e.target.value))()} />
          </label>
          <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
            <span>Until (last day of cover)</span>
            <input type="date" className={field} value={until} min={from} onChange={(e) => edit(() => setUntil(e.target.value))()} />
          </label>
        </div>

        {preview ? (
          <div className={`p-4 rounded-xl border space-y-3 text-sm ${tokens.surfaces.muted} ${tokens.borders.subtle}`}>
            <p className={`font-semibold ${tokens.text.title}`}>
              {nameOf(coverUid)} will cover {preview.patients.length} of {nameOf(awayUid)}'s patients,{' '}
              {coverDays(dayStart(from).toISOString(), dayEnd(until).toISOString())} days.
            </p>
            {preview.patients.length > 0 && <p className={tokens.text.body}>{preview.patients.map((p) => p.patientName).join(', ')}</p>}
            {preview.skipped.length > 0 && (
              <p className={tokens.text.muted}>Already on their team: {preview.skipped.map((p) => p.patientName).join(', ')}</p>
            )}
            <div className="flex flex-wrap gap-3">
              <button type="button" disabled={busy || preview.patients.length === 0} onClick={confirm} className={`${button} ${tokens.primary.base}`}>
                Confirm cover
              </button>
              <button type="button" disabled={busy} onClick={() => setPreview(null)} className={secondary}>Back</button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={!ready || busy} onClick={checkCover} className={`${button} ${tokens.primary.base}`}>
            Check whose patients
          </button>
        )}
      </section>

      {error && (
        <div role="alert" className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className={`p-4 rounded-xl border flex items-start gap-3 text-sm ${tokens.status.active}`}>
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> <span>{notice}</span>
        </div>
      )}

      <section aria-label="Absences" className="space-y-3">
        <h2 className={`text-xs font-bold uppercase tracking-wide ${tokens.text.muted}`}>Absences</h2>
        {ordered.length === 0 && <p className={`text-sm ${tokens.text.muted}`}>No absences recorded.</p>}
        {ordered.map((a) => {
          const phase = absencePhase(a);
          return (
            <div key={a.id} className={`p-4 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default} ${phase === 'finished' ? 'opacity-70' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="text-sm">
                  <div className={`font-semibold ${tokens.text.title}`}>{a.staffName} · covered by {a.coverName}</div>
                  <div className={tokens.text.muted}>{shortDate(a.startsAt)} – {shortDate(a.endsAt)}</div>
                </div>
                <span className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 ${phase === 'current' ? tokens.status.active : tokens.status.removed}`}>
                  <CalendarClock className="w-3.5 h-3.5" /> {absenceCounter(a)}
                </span>
              </div>
              {phase !== 'finished' && (
                <div className="flex flex-wrap items-center gap-2">
                  {extendFor?.id === a.id ? (
                    <>
                      <input type="date" aria-label="New last day" className={`${field} w-auto`} value={extendFor.date} min={todayInput()}
                        onChange={(e) => setExtendFor({ id: a.id, date: e.target.value })} />
                      <button type="button" disabled={busy || !extendFor.date} className={`${button} ${tokens.primary.base}`}
                        onClick={() => change(a, { kind: 'extend', endsAt: dayEnd(extendFor.date) }, `Cover now runs until ${shortDate(dayEnd(extendFor.date).toISOString())}.`)}>
                        Save
                      </button>
                      <button type="button" className={secondary} onClick={() => setExtendFor(null)}>Back</button>
                    </>
                  ) : (
                    <>
                      <button type="button" disabled={busy} className={secondary}
                        onClick={() => setExtendFor({ id: a.id, date: a.endsAt.slice(0, 10) })}>
                        Change end date
                      </button>
                      {phase === 'current' ? (
                        <button type="button" disabled={busy} className={secondary}
                          onClick={() => change(a, { kind: 'end' }, `Cover by ${a.coverName} has ended.`)}>End now</button>
                      ) : (
                        <button type="button" disabled={busy} className={secondary}
                          onClick={() => change(a, { kind: 'cancel' }, `Cover by ${a.coverName} was cancelled.`)}>Cancel cover</button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
};
