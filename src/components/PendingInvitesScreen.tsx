import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, MailOpen } from 'lucide-react';
import type { PatientInvite } from '../types';
import { dataService, sessionService } from '../services';
import { tokens } from '../theme/tokens';

interface PendingInvitesProps {
  uid: string;
  email: string;
  /** Show the "no invites" message (for a login with no account yet). */
  showEmpty?: boolean;
  /** Called after an invite is accepted (e.g. to reload the care teams). */
  onClaimed?: () => void;
}

/**
 * Task 13: invites a clinic sent to this login's verified email. Accepting
 * links that clinic's patient file to this login (creating the patient
 * account the first time).
 */
export const PendingInvites: React.FC<PendingInvitesProps> = ({ uid, email, showEmpty = false, onClaimed }) => {
  const [invites, setInvites] = useState<PatientInvite[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setInvites(await dataService.listMyInvites(email));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your invites.');
      setInvites([]);
    }
  };

  useEffect(() => {
    load();
  }, [uid, email]);

  const accept = async (invite: PatientInvite) => {
    const key = `${invite.orgId}/${invite.patientId}`;
    setBusyKey(key);
    setError(null);
    try {
      await dataService.claimInvite(invite, uid, email);
      await sessionService.refreshSession?.();
      await load();
      onClaimed?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept the invite.');
    } finally {
      setBusyKey(null);
    }
  };

  if (invites === null) {
    return <p className={`text-sm ${tokens.text.muted}`}>Checking for invites…</p>;
  }
  if (invites.length === 0 && !showEmpty && !error) return null;

  return (
    <section aria-label="Clinic invites" className="space-y-3">
      {error && (
        <div role="alert" className={`p-3 rounded-lg border text-sm ${tokens.status.danger}`}>
          {error}
        </div>
      )}
      {invites.length === 0 && showEmpty ? (
        <p className={`text-sm leading-relaxed ${tokens.text.muted}`}>
          No invites found for <strong className={tokens.text.title}>{email}</strong>. Ask your clinic to invite this
          email address to the patient portal.
        </p>
      ) : (
        invites.map((invite) => {
          const key = `${invite.orgId}/${invite.patientId}`;
          return (
            <div
              key={key}
              data-testid="patient-invite"
              className={`p-4 rounded-xl border ${tokens.surfaces.card} ${tokens.borders.default} flex flex-col sm:flex-row sm:items-center gap-3 text-left`}
            >
              <div className="w-9 h-9 rounded-lg bg-surface-muted border border-border-default flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5 text-primary-base" />
              </div>
              <div className="flex-1 min-w-0">
                <div className={`text-sm font-semibold ${tokens.text.title}`}>
                  {invite.orgName} invited you to view your records
                </div>
                <div className={`text-xs ${tokens.text.muted}`}>Patient file: {invite.patientName}</div>
              </div>
              <button
                type="button"
                onClick={() => accept(invite)}
                disabled={busyKey !== null}
                className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer ${tokens.primary.base}`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {busyKey === key ? 'Accepting…' : 'Accept invite'}
              </button>
            </div>
          );
        })
      )}
    </section>
  );
};

/** Header icon shared with the not-set-up screen. */
export const InviteIcon = MailOpen;
