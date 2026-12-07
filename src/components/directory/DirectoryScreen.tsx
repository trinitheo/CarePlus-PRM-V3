import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ChevronsRight, RefreshCw, Users } from 'lucide-react';
import type { UserRecord } from '../../types';
import { dataService } from '../../services';
import { sortStaff, type StaffProfileUpdate } from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';
import { ClinicianCard } from './ClinicianCard';
import { DirectoryFilters, type ClinicOption, type DirectoryFilterValue, type PatientOption } from './DirectoryFilters';
import { EditStaffProfileDialog } from './EditStaffProfileDialog';

/** Staff see their own organisation; the platform owner (Task 10) picks a clinic and sees it read-only. */
export type DirectoryViewer = { kind: 'staff'; user: UserRecord } | { kind: 'platformOwner' };

interface DirectoryScreenProps {
  viewer: DirectoryViewer;
}

const INITIAL_FILTERS: DirectoryFilterValue = { search: '', patientId: '', role: 'all', sort: 'name' };

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export const DirectoryScreen: React.FC<DirectoryScreenProps> = ({ viewer }) => {
  const currentUser = viewer.kind === 'staff' ? viewer.user : null;
  const isOwner = viewer.kind === 'platformOwner';
  const isAdmin = currentUser?.role === 'admin';
  const [clinics, setClinics] = useState<ClinicOption[]>([]);
  const [clinicId, setClinicId] = useState('');
  const orgId = isOwner ? clinicId : currentUser?.orgId;
  const [staff, setStaff] = useState<UserRecord[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [filters, setFilters] = useState<DirectoryFilterValue>(INITIAL_FILTERS);
  const [teamIds, setTeamIds] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<UserRecord | null>(null);

  const load = async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      // The platform owner never loads patients: care teams are patient data.
      const [staffList, patientOptions] = await Promise.all([
        dataService.listOrgStaff(orgId),
        !currentUser
          ? Promise.resolve([])
          : isAdmin
            ? dataService.listOrgPatients(orgId)
            : dataService
                .getStaffPatients(orgId, currentUser.uid)
                .then((rows) => rows.flatMap((r) => (r.status === 'fulfilled' ? [r.value.patient] : []))),
      ]);
      setStaff(staffList);
      setPatients(
        patientOptions
          .map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName} · ${p.mrn}` }))
          .sort((a, b) => a.label.localeCompare(b.label))
      );
    } catch (err) {
      setError(errorText(err, 'Could not load the directory.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOwner) return;
    dataService
      .listOrganizations()
      .then((orgs) => {
        setClinics(orgs);
        setClinicId((current) => current || orgs[0]?.id || '');
        if (orgs.length === 0) setLoading(false);
      })
      .catch((err) => {
        setError(errorText(err, 'Could not load the clinics.'));
        setLoading(false);
      });
  }, [isOwner]);

  useEffect(() => {
    load();
  }, [currentUser?.uid, orgId]);

  const changeClinic = (id: string) => {
    setClinicId(id);
    setFilters((f) => ({ ...f, patientId: '' }));
  };

  useEffect(() => {
    if (!orgId || !filters.patientId) {
      setTeamIds(null);
      return;
    }
    let cancelled = false;
    setTeamIds(null);
    dataService
      .getActiveTeamMemberIds(orgId, filters.patientId)
      .then((ids) => !cancelled && setTeamIds(ids))
      .catch((err) => !cancelled && setError(errorText(err, 'Could not load that care team.')));
    return () => {
      cancelled = true;
    };
  }, [orgId, filters.patientId]);

  const visible = useMemo(() => {
    const term = filters.search.trim().toLowerCase();
    const filtered = staff.filter(
      (s) =>
        (filters.role === 'all' || s.role === filters.role) &&
        (!term || s.displayName.toLowerCase().includes(term)) &&
        (!filters.patientId || (teamIds !== null && teamIds.includes(s.uid)))
    );
    return sortStaff(filtered, filters.sort);
  }, [staff, filters, teamIds]);

  const saveProfile = async (update: StaffProfileUpdate) => {
    if (!editing) return;
    await dataService.updateStaffProfile(editing, update);
    setEditing(null);
    await load();
  };

  if (!isOwner && !orgId) {
    return (
      <div className={`max-w-xl mx-auto p-6 rounded-2xl border ${tokens.status.danger}`}>
        This account is not linked to an organisation.
      </div>
    );
  }

  const teamLoading = Boolean(filters.patientId) && teamIds === null && !error;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className={`text-2xl font-bold tracking-tight ${tokens.text.title}`}>Clinician directory</h1>
          <nav aria-label="Breadcrumb" className={`text-sm mt-1 flex items-center gap-1.5 ${tokens.text.muted}`}>
            <Link to="/" className="hover:underline">Home</Link>
            <ChevronsRight className="w-3.5 h-3.5" />
            <span className={tokens.text.title}>Directory</span>
          </nav>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className={`self-start sm:self-auto min-h-[44px] flex items-center gap-2 px-4 rounded-lg text-sm font-medium border cursor-pointer disabled:opacity-50 ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.body}`}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {isOwner ? (
        <DirectoryFilters
          value={filters}
          onChange={setFilters}
          clinics={clinics}
          clinicId={clinicId}
          onClinicChange={changeClinic}
        />
      ) : (
        <DirectoryFilters
          value={filters}
          onChange={setFilters}
          patients={patients}
          patientHint={isAdmin ? 'Any patient in your organisation.' : 'Patients whose care team you are on.'}
        />
      )}

      {error && (
        <div role="alert" className={`p-4 rounded-lg border flex items-center gap-3 ${tokens.status.danger}`}>
          <AlertCircle className="w-5 h-5 shrink-0" />
          <p className="text-sm font-medium">{error}</p>
        </div>
      )}

      {loading || teamLoading ? (
        <div className={`p-12 rounded-xl border text-center ${tokens.surfaces.card} ${tokens.borders.default}`}>
          <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-base mb-3" />
          <p className={`text-sm font-medium ${tokens.text.muted}`}>Loading directory...</p>
        </div>
      ) : visible.length === 0 ? (
        <div className={`p-12 rounded-xl border text-center ${tokens.surfaces.card} ${tokens.borders.default}`}>
          <Users className={`w-8 h-8 mx-auto mb-3 ${tokens.text.muted}`} />
          <p className={`text-sm font-medium ${tokens.text.muted}`}>No clinicians or nurses match these filters.</p>
        </div>
      ) : (
        <>
          <p className={`text-sm ${tokens.text.muted}`}>
            Showing {visible.length} of {staff.length} staff
          </p>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.map((s) => (
              <ClinicianCard key={s.uid} staff={s} canEdit={isAdmin} onEdit={setEditing} />
            ))}
          </div>
        </>
      )}

      {editing && <EditStaffProfileDialog staff={editing} onSave={saveProfile} onClose={() => setEditing(null)} />}
    </div>
  );
};
