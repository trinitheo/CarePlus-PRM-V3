import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowRightLeft, CheckCircle2 } from 'lucide-react';
import type { UserRecord } from '../../types';
import { dataService } from '../../services';
import type { ReassignPreview } from '../../services/types';
import { tokens } from '../../theme/tokens';

interface ReassignPanelProps {
  orgId: string;
  /** Called after a move, so the absences list can refresh (cover may have ended). */
  onMoved: () => void;
}

const field = `w-full min-h-[44px] px-3 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.text.body}`;
const button = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** Task 16b: admin moves every patient from one clinician or nurse to another, for good. */
export const ReassignPanel: React.FC<ReassignPanelProps> = ({ orgId, onMoved }) => {
  const [staff, setStaff] = useState<UserRecord[]>([]);
  const [fromUid, setFromUid] = useState('');
  const [toUid, setToUid] = useState('');
  const [preview, setPreview] = useState<ReassignPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    dataService
      .listOrgStaff(orgId)
      .then((s) => setStaff([...s].sort((x, y) => x.displayName.localeCompare(y.displayName))))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load staff.'));
  }, [orgId]);

  const nameOf = (uid: string) => staff.find((s) => s.uid === uid)?.displayName ?? '';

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

  const check = () => run(async () => setPreview(await dataService.previewReassign(orgId, fromUid, toUid)));

  const confirm = () =>
    run(async () => {
      const r = await dataService.reassignPatients(orgId, fromUid, toUid);
      const ended = r.coversEnded ? ` ${r.coversEnded} cover arrangement${r.coversEnded === 1 ? '' : 's'} ended.` : '';
      setNotice(`${nameOf(toUid)} has taken over ${r.moved} of ${nameOf(fromUid)}'s patients.${ended}`);
      setPreview(null);
      setFromUid('');
      setToUid('');
      onMoved();
    });

  const total = preview ? preview.patients.length + preview.alreadyOnTeam.length : 0;

  return (
    <section aria-label="Move patients permanently" className={`p-6 rounded-2xl border space-y-4 ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <div>
        <h2 className={`text-base font-bold flex items-center gap-2 ${tokens.text.title}`}>
          <ArrowRightLeft className="w-5 h-5" /> Move patients permanently
        </h2>
        <p className={`text-sm ${tokens.text.muted}`}>For someone leaving or changing role. Every patient they care for moves to one person.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
          <span>From</span>
          <select className={field} value={fromUid} onChange={(e) => { setFromUid(e.target.value); setPreview(null); }}>
            <option value="">Choose…</option>
            {staff.map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>)}
          </select>
        </label>
        <label className={`text-sm font-medium space-y-1 ${tokens.text.body}`}>
          <span>To</span>
          <select className={field} value={toUid} onChange={(e) => { setToUid(e.target.value); setPreview(null); }}>
            <option value="">Choose…</option>
            {staff.filter((s) => s.uid !== fromUid).map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>)}
          </select>
        </label>
      </div>

      {preview ? (
        <div className={`p-4 rounded-xl border space-y-3 text-sm ${tokens.surfaces.muted} ${tokens.borders.subtle}`}>
          <p className={`font-semibold ${tokens.text.title}`}>
            {nameOf(toUid)} will take over {preview.patients.length} of {nameOf(fromUid)}'s patients.
          </p>
          {preview.patients.length > 0 && <p className={tokens.text.body}>{preview.patients.map((p) => p.patientName).join(', ')}</p>}
          {preview.alreadyOnTeam.length > 0 && (
            <p className={tokens.text.muted}>
              Already with {nameOf(toUid)} ({nameOf(fromUid)} is only removed): {preview.alreadyOnTeam.map((p) => p.patientName).join(', ')}
            </p>
          )}
          {preview.coversToEnd.length > 0 && (
            <div className={tokens.text.body}>
              <p className="font-semibold">Cover that will end:</p>
              <ul className="list-disc pl-5">
                {preview.coversToEnd.map((a) => (
                  <li key={a.id}>{a.staffName} covered by {a.coverName} ({shortDate(a.startsAt)} – {shortDate(a.endsAt)})</li>
                ))}
              </ul>
            </div>
          )}
          {total > 0 && (
            <div className={`p-3 rounded-lg border flex items-start gap-2 ${tokens.status.danger}`}>
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              This is permanent. {nameOf(fromUid)} will lose access to {total === 1 ? 'this patient' : `these ${total} patients`}.
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={busy || total === 0} onClick={confirm} className={`${button} ${tokens.primary.base}`}>
              Move patients
            </button>
            <button type="button" disabled={busy} onClick={() => setPreview(null)}
              className={`${button} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={!fromUid || !toUid || busy} onClick={check} className={`${button} ${tokens.primary.base}`}>
          Check whose patients
        </button>
      )}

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
    </section>
  );
};
