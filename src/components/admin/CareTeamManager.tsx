import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Plus, RefreshCw, Search, Users } from 'lucide-react';
import type { CareTeamMemberRecord, PatientRecord, UserRecord } from '../../types';
import { dataService } from '../../services';
import { tokens } from '../../theme/tokens';
import { CareTeamMemberCard } from './CareTeamMemberCard';
import { AddCareTeamMemberPanel } from './AddCareTeamMemberPanel';

interface CareTeamManagerProps {
  orgId: string;
  /** Opens this patient straight away, e.g. right after their file was created. */
  initialPatientId?: string | null;
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

const patientLabel = (p: PatientRecord) => `${p.firstName} ${p.lastName}`;

export const CareTeamManager: React.FC<CareTeamManagerProps> = ({ orgId, initialPatientId }) => {
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [staff, setStaff] = useState<UserRecord[]>([]);
  const [search, setSearch] = useState('');
  const [patientId, setPatientId] = useState<string | null>(initialPatientId ?? null);
  const [team, setTeam] = useState<CareTeamMemberRecord[]>([]);
  const [adding, setAdding] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([dataService.listOrgPatients(orgId), dataService.listOrgStaff(orgId)])
      .then(([p, s]) => {
        setPatients(p.sort((a, b) => patientLabel(a).localeCompare(patientLabel(b))));
        setStaff(s);
      })
      .catch((err) => setError(errorText(err, 'Could not load patients and staff.')))
      .finally(() => setLoading(false));
  }, [orgId]);

  const loadTeam = async (id: string) => {
    try {
      setTeam(await dataService.getCareTeam(orgId, id));
    } catch (err) {
      setError(errorText(err, 'Could not load the care team.'));
    }
  };

  useEffect(() => {
    setTeam([]);
    setAdding(false);
    setNotice(null);
    setError(null);
    if (patientId) loadTeam(patientId);
  }, [patientId]);

  const patient = patients.find((p) => p.id === patientId) ?? null;
  const staffById = useMemo(() => new Map(staff.map((s) => [s.uid, s])), [staff]);
  const active = team.filter((t) => t.status === 'active');
  const removed = team.filter((t) => t.status === 'removed');
  const candidates = staff.filter((s) => !active.some((t) => t.userId === s.uid));

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return patients;
    return patients.filter((p) => patientLabel(p).toLowerCase().includes(term) || p.mrn.toLowerCase().includes(term));
  }, [patients, search]);

  const change = async (uid: string, action: () => Promise<void>, done: string) => {
    if (!patientId) return;
    setBusyUid(uid);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(done);
      await loadTeam(patientId);
    } catch (err) {
      setError(errorText(err, 'That change was not saved.'));
    } finally {
      setBusyUid(null);
    }
  };

  const nameOf = (uid: string, fallback?: string) => staffById.get(uid)?.displayName || fallback || uid;
  const add = (s: UserRecord) =>
    change(s.uid, () => dataService.addCareTeamMember(orgId, patientId!, s.uid), `${s.displayName} added to the care team.`);
  const remove = (e: CareTeamMemberRecord) =>
    change(e.userId, () => dataService.removeCareTeamMember(orgId, patientId!, e.userId), `${nameOf(e.userId, e.displayName)} removed from the care team.`);
  const reAdd = (e: CareTeamMemberRecord) =>
    change(e.userId, () => dataService.addCareTeamMember(orgId, patientId!, e.userId), `${nameOf(e.userId, e.displayName)} is back on the care team.`);

  if (loading) {
    return (
      <div className={`p-12 rounded-xl border text-center ${tokens.surfaces.card} ${tokens.borders.default}`}>
        <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-base mb-3" />
        <p className={`text-sm ${tokens.text.muted}`}>Loading patients and staff...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section aria-label="Choose a patient" className={`p-5 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default}`}>
        <label htmlFor="team-patient-search" className={`block text-xs font-semibold uppercase tracking-wide ${tokens.text.muted}`}>Patient</label>
        <div className="relative">
          <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${tokens.text.muted}`} />
          <input
            id="team-patient-search"
            type="search"
            placeholder="Search by name or MRN"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`w-full min-h-[44px] pl-9 pr-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`}
          />
        </div>
        <ul className="flex flex-wrap gap-2 max-h-40 overflow-auto">
          {matches.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={p.id === patientId}
                onClick={() => setPatientId(p.id)}
                className={`px-3 py-1.5 rounded-lg border text-sm cursor-pointer ${p.id === patientId ? `${tokens.primary.base} border-transparent` : `${tokens.surfaces.card} ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.body}`}`}
              >
                {patientLabel(p)} <span className="font-mono text-xs opacity-80">{p.mrn}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className={`text-sm ${tokens.text.muted}`}>No patient files match.</li>}
        </ul>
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

      {!patient ? (
        <div className={`p-10 rounded-xl border text-center ${tokens.surfaces.card} ${tokens.borders.default}`}>
          <Users className={`w-8 h-8 mx-auto mb-3 ${tokens.text.muted}`} />
          <p className={`text-sm ${tokens.text.muted}`}>Choose a patient to see and change their care team.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className={`text-lg font-bold ${tokens.text.title}`}>
                {patientLabel(patient)} <span className={`ml-1 px-2 py-0.5 rounded-md border font-mono text-xs ${tokens.surfaces.muted} ${tokens.borders.default}`}>{patient.mrn}</span>
              </h2>
              <p className={`text-sm ${tokens.text.muted}`}>Born {patient.dob} · {active.length} active on the care team</p>
            </div>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold flex items-center gap-2 cursor-pointer ${tokens.primary.base}`}
            >
              <Plus className="w-4 h-4" /> Add member
            </button>
          </div>

          {adding && <AddCareTeamMemberPanel candidates={candidates} busyUid={busyUid} onAdd={add} onClose={() => setAdding(false)} />}

          {active.length === 0 ? (
            <div className={`p-8 rounded-xl border text-center text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.muted}`}>
              No one is on this care team yet, so no clinician or nurse can open this chart.
            </div>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {active.map((e) => (
                <CareTeamMemberCard key={e.userId} entry={e} staff={staffById.get(e.userId)} busy={busyUid !== null} onRemove={remove} onReAdd={reAdd} />
              ))}
            </div>
          )}

          {removed.length > 0 && (
            <section aria-label="Previously on this team" className="space-y-3">
              <h3 className={`text-sm font-semibold uppercase tracking-wide ${tokens.text.muted}`}>Previously on this team</h3>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {removed.map((e) => (
                  <CareTeamMemberCard key={e.userId} entry={e} staff={staffById.get(e.userId)} busy={busyUid !== null} onRemove={remove} onReAdd={reAdd} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
