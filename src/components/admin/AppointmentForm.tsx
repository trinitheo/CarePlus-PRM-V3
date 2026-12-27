import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import type { Appointment, CareTeamMemberRecord, FollowUpLabel, PatientRecord, UserRecord } from '../../types';
import { dataService } from '../../services';
import { findOverlaps, MAX_ROOM } from '../../services/appointments';
import { isEntryLive } from '../../services/careTeams';
import { FOLLOW_UP_LABELS, MAX_OTHER_TEXT, today } from '../../services/followups';
import { tokens } from '../../theme/tokens';

/** Fixed patient and reason when booking from a follow-up; an appointment when moving one. */
export interface AppointmentFormProps {
  orgId: string;
  currentUser: UserRecord;
  fixed?: { patientId: string; patientName: string; label: FollowUpLabel; otherText?: string; followUpId?: string };
  /** Task 18b: approve this patient request in the same save. */
  requestId?: string;
  moving?: Appointment;
  onDone: () => void;
  onCancel: () => void;
}

const field = `w-full min-h-[44px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-2`;
const LENGTHS = [10, 15, 20, 30, 45, 60, 90];
const pad = (n: number) => String(n).padStart(2, '0');
const timeOf = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Task 18a: the admin books (or moves) an appointment with someone on the patient's care team. */
export const AppointmentForm: React.FC<AppointmentFormProps> = ({ orgId, currentUser, fixed, moving, requestId, onDone, onCancel }) => {
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [patientId, setPatientId] = useState(moving?.patientId ?? fixed?.patientId ?? '');
  const [team, setTeam] = useState<CareTeamMemberRecord[]>([]);
  const [providerId, setProviderId] = useState(moving?.providerId ?? '');
  const [day, setDay] = useState(moving ? today(new Date(moving.startsAt)) : today());
  const [time, setTime] = useState(moving ? timeOf(moving.startsAt) : '09:00');
  const [minutes, setMinutes] = useState(moving ? Math.round((Date.parse(moving.endsAt) - Date.parse(moving.startsAt)) / 60e3) : 20);
  const [label, setLabel] = useState<FollowUpLabel>(fixed?.label ?? 'review');
  const [otherText, setOtherText] = useState(fixed?.otherText ?? '');
  const [room, setRoom] = useState(moving?.room ?? '');
  const [dayList, setDayList] = useState<Appointment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonFixed = !!fixed || !!moving;

  useEffect(() => {
    if (!fixed && !moving) dataService.listOrgPatients(orgId).then(setPatients).catch(() => setPatients([]));
  }, [orgId, fixed, moving]);

  useEffect(() => {
    if (!patientId) return setTeam([]);
    dataService.getCareTeam(orgId, patientId)
      .then((list) => setTeam(list.filter((m) => isEntryLive(m))))
      .catch(() => setTeam([]));
  }, [orgId, patientId]);

  const startsAt = useMemo(() => new Date(`${day}T${time}:00`), [day, time]);
  const endsAt = useMemo(() => new Date(startsAt.getTime() + minutes * 60e3), [startsAt, minutes]);

  useEffect(() => {
    const from = new Date(`${day}T00:00:00`);
    dataService.listOrgAppointments(orgId, from, new Date(from.getTime() + 864e5)).then(setDayList).catch(() => setDayList([]));
  }, [orgId, day]);

  const overlaps = providerId && !Number.isNaN(startsAt.getTime()) ? findOverlaps(dayList, providerId, startsAt, endsAt, moving?.id) : [];
  const provider = team.find((m) => m.userId === providerId);
  const patientName = moving?.patientName ?? fixed?.patientName ?? (() => { const p = patients.find((x) => x.id === patientId); return p ? `${p.firstName} ${p.lastName}` : ''; })();

  const save = async () => {
    if (!provider) return;
    setBusy(true);
    setError(null);
    try {
      const who = { uid: provider.userId, displayName: provider.displayName ?? '', role: provider.role };
      const admin = { uid: currentUser.uid, displayName: currentUser.displayName };
      if (moving) await dataService.moveAppointment(orgId, moving.id, { provider: who, startsAt, endsAt, room, requestId }, admin);
      else await dataService.bookAppointment(orgId, admin, {
        patientId, patientName, provider: who, startsAt, endsAt, label, otherText, room, followUpId: fixed?.followUpId, requestId,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the appointment.');
    } finally {
      setBusy(false);
    }
  };

  const lbl = `text-sm font-medium space-y-1 ${tokens.text.body}`;
  return (
    <section aria-label={moving ? 'Change appointment' : 'Book an appointment'} className={`p-4 rounded-xl border space-y-3 ${tokens.surfaces.muted} ${tokens.borders.default}`}>
      <h4 className={`text-sm font-bold ${tokens.text.title}`}>{moving ? `Change ${moving.patientName}'s appointment` : 'Book an appointment'}</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        {fixed || moving ? (
          <p className={`text-sm sm:col-span-2 ${tokens.text.body}`}>Patient: <span className="font-semibold">{patientName}</span></p>
        ) : (
          <label className={`${lbl} sm:col-span-2`}>
            <span>Patient</span>
            <select className={field} value={patientId} onChange={(e) => { setPatientId(e.target.value); setProviderId(''); }}>
              <option value="">Choose a patient</option>
              {patients.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName} · {p.mrn}</option>)}
            </select>
          </label>
        )}
        <label className={lbl}>
          <span>With (care team)</span>
          <select className={field} value={providerId} onChange={(e) => setProviderId(e.target.value)} disabled={!patientId}>
            <option value="">{patientId && team.length === 0 ? 'No one on the care team' : 'Choose'}</option>
            {team.map((m) => <option key={m.userId} value={m.userId}>{m.displayName} ({m.role})</option>)}
          </select>
        </label>
        {!reasonFixed && (
          <label className={lbl}>
            <span>Reason</span>
            <select className={field} value={label} onChange={(e) => setLabel(e.target.value as FollowUpLabel)}>
              {FOLLOW_UP_LABELS.map((l) => <option key={l.id} value={l.id}>{l.text}</option>)}
            </select>
          </label>
        )}
        {!reasonFixed && label === 'other' && (
          <label className={`${lbl} sm:col-span-2`}>
            <span>Short reason</span>
            <input className={field} maxLength={MAX_OTHER_TEXT} value={otherText} onChange={(e) => setOtherText(e.target.value)} />
            <span className={`block text-xs font-normal ${tokens.text.muted}`}>No clinical details. This is visible to the front desk.</span>
          </label>
        )}
        <label className={lbl}><span>Date</span><input type="date" className={field} value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <label className={lbl}><span>Time</span><input type="time" className={field} value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label className={lbl}>
          <span>Length</span>
          <select className={field} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {[...new Set([...LENGTHS, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </label>
        <label className={lbl}><span>Room (optional)</span><input className={field} maxLength={MAX_ROOM} value={room} onChange={(e) => setRoom(e.target.value)} /></label>
      </div>

      {overlaps.length > 0 && (
        <div role="status" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {provider?.displayName} already has {overlaps.map((o) => `${o.patientName} at ${formatTime(o.startsAt)}`).join(', ')}.
            You can still book; check this is intended.
          </span>
        </div>
      )}
      {error && (
        <div role="alert" className={`p-3 rounded-lg border flex items-start gap-2 text-sm ${tokens.status.danger}`}>
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !provider || !patientId || (label === 'other' && !reasonFixed && !otherText.trim())}
          onClick={save} className={`${btn} ${tokens.primary.base}`}>
          {moving ? 'Save changes' : overlaps.length > 0 ? 'Book anyway' : 'Book'}
        </button>
        <button type="button" onClick={onCancel} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>Back</button>
      </div>
    </section>
  );
};
