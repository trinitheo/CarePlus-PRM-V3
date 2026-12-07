import React, { useState } from 'react';
import { LogOut, MailCheck, RefreshCw, UserX } from 'lucide-react';
import { sessionService } from '../services';
import { tokens } from '../theme/tokens';
import { PendingInvites } from './PendingInvitesScreen';

interface AccountNotSetUpScreenProps {
  /** Task 13: the signed-in login, which has no staff or patient account yet. */
  authUid?: string | null;
  authEmail?: string | null;
  emailVerified?: boolean;
}

/**
 * A login with no /users account. Task 13: a patient verifies their email,
 * then accepts their clinic's invite here, which creates their account.
 */
export const AccountNotSetUpScreen: React.FC<AccountNotSetUpScreenProps> = ({ authUid, authEmail, emailVerified }) => {
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSignOut = async () => {
    setLoading(true);
    try {
      await sessionService.signOut?.();
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setNotice(null);
    try {
      await sessionService.sendVerificationEmail?.();
      setNotice('Verification email sent. Check your inbox.');
    } catch {
      setNotice('Could not send the email just now. Try again in a minute.');
    }
  };

  const checkVerified = async () => {
    setNotice(null);
    await sessionService.refreshSession?.();
  };

  const canClaim = Boolean(authUid && authEmail && emailVerified);
  const needsVerification = Boolean(authUid && authEmail && !emailVerified);

  return (
    <div className={`max-w-lg mx-auto my-12 p-8 rounded-2xl border text-center ${tokens.surfaces.card} ${tokens.borders.default}`}>
      <div className="w-12 h-12 rounded-2xl bg-status-pending/20 text-status-pending flex items-center justify-center font-bold mx-auto mb-4">
        {needsVerification ? <MailCheck className="w-6 h-6" /> : <UserX className="w-6 h-6" />}
      </div>

      <h2 className={`text-xl font-bold ${tokens.text.title} mb-2`}>
        {needsVerification ? 'Verify your email' : canClaim ? 'Join your clinic' : "Your account isn't set up yet"}
      </h2>

      {needsVerification ? (
        <div className="space-y-4 mb-6">
          <p className={`text-sm ${tokens.text.muted} leading-relaxed`}>
            We sent a verification link to <strong className={tokens.text.title}>{authEmail}</strong>. Open it, then
            come back here. You can't join a clinic until your email is verified.
          </p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <button
              type="button"
              onClick={checkVerified}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer ${tokens.primary.base}`}
            >
              <RefreshCw className="w-4 h-4" /> I've verified my email
            </button>
            <button
              type="button"
              onClick={resend}
              className="min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold border border-border-default hover:bg-surface-hover text-text-title cursor-pointer"
            >
              Resend email
            </button>
          </div>
          {notice && <p className={`text-xs ${tokens.text.muted}`}>{notice}</p>}
        </div>
      ) : canClaim ? (
        <div className="mb-6">
          <PendingInvites uid={authUid!} email={authEmail!} showEmpty />
        </div>
      ) : (
        <p className={`text-sm ${tokens.text.muted} mb-6 leading-relaxed`}>
          Your login was authenticated, but no staff or patient profile is associated with this account. Please contact
          your clinic administrator.
        </p>
      )}

      <button
        type="button"
        onClick={handleSignOut}
        disabled={loading}
        className="w-full py-2.5 px-4 rounded-xl border border-border-default hover:bg-surface-hover text-text-title font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
      >
        <LogOut className="w-4 h-4" />
        {loading ? 'Signing out...' : 'Sign Out'}
      </button>
    </div>
  );
};
