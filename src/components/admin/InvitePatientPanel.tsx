import React, { useEffect, useState } from 'react';
import { MailPlus, XCircle } from 'lucide-react';
import type { PatientInvite, PatientRecord } from '../../types';
import { dataService } from '../../services';
import { tokens } from '../../theme/tokens';

interface InvitePatientPanelProps {
  orgId: string;
  patient: PatientRecord;
  adminUid: string;
}

const STATUS_TEXT: Record<PatientInvite['status'], string> = {
  pending: 'Invite pending',
  claimed: 'Invite accepted',
  cancelled: 'Invite cancelled',
};

/**
 * Task 13: the admin invites the patient's own email to the patient portal.
 * CarePlus does not send the email yet: the admin tells the patient to create
 * a patient account with this address and verify it.
 */
export const InvitePatientPanel: React.FC<InvitePatientPanelProps> = ({ orgId, patient, adminUid }) => {
  const [invite, setInvite] = useState<PatientInvite | null | undefined>(undefined);
  const [email, setEmail] = useState(patient.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dataService
      .getPatientInvite(orgId, patient.id)
      .then(setInvite)
      .catch(() => setInvite(null));
  }, [orgId, patient.id]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setInvite(await dataService.getPatientInvite(orgId, patient.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const linked = Boolean(patient.linkedUserId) || invite?.status === 'claimed';

  return (
    <section
      aria-label="Patient portal invite"
      className={`p-4 rounded-xl border space-y-3 ${tokens.surfaces.muted} ${tokens.borders.default}`}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className={`text-sm font-semibold ${tokens.text.title}`}>Patient portal</h3>
        {invite && (
          <span data-testid="invite-status" className={`text-xs font-semibold ${tokens.text.muted}`}>
            {linked ? 'Linked to the patient’s login' : STATUS_TEXT[invite.status]}
          </span>
        )}
      </div>

      {invite === undefined ? (
        <p className={`text-xs ${tokens.text.muted}`}>Loading…</p>
      ) : linked ? (
        <p className={`text-sm ${tokens.text.body}`}>This patient signs in with their own login.</p>
      ) : invite?.status === 'pending' ? (
        <div className="space-y-2">
          <p className={`text-sm ${tokens.text.body}`}>
            Invited <strong>{invite.email}</strong>. Ask the patient to create a patient account with this email and
            verify it, then accept the invite.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => dataService.cancelPatientInvite(orgId, patient.id))}
            className={`min-h-[40px] px-3 py-2 rounded-lg text-sm font-semibold border flex items-center gap-2 cursor-pointer disabled:opacity-50 ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}
          >
            <XCircle className="w-4 h-4" /> Cancel invite
          </button>
        </div>
      ) : (
        <form
          className="flex flex-col sm:flex-row gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await dataService.invitePatient(orgId, patient.id, email, adminUid);
            });
          }}
        >
          <label htmlFor="invite-email" className="sr-only">
            Patient’s email
          </label>
          <input
            id="invite-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="patient@example.com"
            className={`flex-1 px-3 py-2 rounded-lg border text-sm ${tokens.borders.default} ${tokens.surfaces.card} ${tokens.text.body}`}
          />
          <button
            type="submit"
            disabled={busy}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${tokens.primary.base}`}
          >
            <MailPlus className="w-4 h-4" /> {busy ? 'Inviting…' : 'Invite to patient portal'}
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-status-danger-text">
          {error}
        </p>
      )}
    </section>
  );
};
