import React, { useEffect, useState, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Link, useParams } from 'react-router-dom';
import { Heart, Shield, LogOut, Users } from 'lucide-react';
import { sessionService, type SessionState } from './services';
import { PatientPanel } from './components/PatientPanel';
import { PatientCareTeamView } from './components/PatientCareTeamView';
import { AdminPortal } from './components/admin/AdminPortal';
import { PatientChartScreen } from './components/chart/PatientChartScreen';
import { DirectoryScreen } from './components/directory/DirectoryScreen';
import { SignInScreen } from './components/SignInScreen';
import { AccountNotSetUpScreen } from './components/AccountNotSetUpScreen';
import { PendingInvites } from './components/PendingInvitesScreen';
import { ConfigurationErrorScreen } from './components/ConfigurationErrorScreen';
import { tokens } from './theme/tokens';
import { formatStaffName } from './services/staffProfile';

// Lazy-load dev-only components so they are entirely excluded from production
const DevUserSwitcher = import.meta.env.DEV
  ? lazy(() => import('./dev/DevUserSwitcher').then((m) => ({ default: m.DevUserSwitcher })))
  : null;

const RulesMatrix = import.meta.env.DEV
  ? lazy(() => import('./dev/RulesMatrix').then((m) => ({ default: m.RulesMatrix })))
  : null;

const MainApp: React.FC<{ view?: 'directory' }> = ({ view }) => {
  const { orgId, patientId } = useParams<{ orgId: string; patientId: string }>();
  const [sessionState, setSessionState] = useState<SessionState>(sessionService.getState());
  // Task 13: bumped after a patient accepts another clinic's invite, to reload their care teams.
  const [teamsVersion, setTeamsVersion] = useState(0);

  useEffect(() => {
    const unsubscribe = sessionService.subscribe((state) => {
      setSessionState(state);
    });
    return () => unsubscribe();
  }, []);

  const handleSwitchUser = (uid: string) => {
    if (sessionService.signInAs) {
      sessionService.signInAs(uid);
    }
  };

  const currentUser = sessionState.user;
  const isCareTeamMember = currentUser?.role === 'clinician' || currentUser?.role === 'nurse';
  const isStaff = isCareTeamMember || currentUser?.role === 'admin';
  // Task 10: set only from the server-set platformOwner auth claim; not a role.
  const platformOwner = sessionState.status === 'signedIn' ? sessionState.platformOwner ?? null : null;

  const handleSignOut = async () => {
    if (sessionService.signOut) {
      await sessionService.signOut();
    }
  };

  return (
    <div className={`min-h-screen ${tokens.surfaces.canvas} text-text-body font-sans`}>
      {/* Top Navbar */}
      <header className={`border-b ${tokens.surfaces.card} ${tokens.borders.default} sticky top-0 z-30`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-primary-base text-text-inverted flex items-center justify-center font-bold">
              <Heart className="w-5 h-5 fill-current" />
            </div>
            <div>
              <span className={`text-base font-bold ${tokens.text.title}`}>CarePlus v2</span>
              <span className="ml-2 text-xs text-text-muted">Care Team Relationship Platform</span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {sessionState.status === 'signedIn' && (isStaff || platformOwner) && (
              <Link
                to="/directory"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.body}`}
              >
                <Users className="w-3.5 h-3.5 text-primary-base" />
                Directory
              </Link>
            )}

            {import.meta.env.DEV && RulesMatrix && (
              <Link
                to="/dev/rules"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${tokens.surfaces.card} ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.muted}`}
              >
                <Shield className="w-3.5 h-3.5 text-primary-base" />
                Rules Matrix
              </Link>
            )}

            {platformOwner && (
              <div className="flex items-center gap-3 pl-2 border-l border-border-default">
                {platformOwner.email && (
                  <div className="text-[10px] text-text-muted hidden sm:block">{platformOwner.email}</div>
                )}
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${tokens.primary.subtle}`}>
                  Platform Owner
                </span>
              </div>
            )}

            {currentUser && (
              <div className="flex items-center gap-3 pl-2 border-l border-border-default">
                <div className="text-right hidden sm:block">
                  <div className={`text-xs font-semibold ${tokens.text.title}`}>{formatStaffName(currentUser)}</div>
                  <div className="text-[10px] text-text-muted">{currentUser.email}</div>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${tokens.roles[currentUser.role]}`}>
                  {currentUser.role}
                </span>
              </div>
            )}

            {(sessionState.status === 'signedIn' || sessionState.status === 'notSetUp') && sessionService.signOut && (
              <button
                type="button"
                onClick={handleSignOut}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-border-default hover:bg-surface-hover text-text-muted cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Dev switcher available only when in DEV mode */}
        {import.meta.env.DEV && DevUserSwitcher && (
          <Suspense fallback={null}>
            <DevUserSwitcher
              currentUser={currentUser}
              platformOwnerActive={Boolean(platformOwner)}
              onSelectUser={handleSwitchUser}
            />
          </Suspense>
        )}

        {/* Dynamic View based on Session Status */}
        {sessionState.status === 'configError' ? (
          <ConfigurationErrorScreen errorMessage={sessionState.errorMessage} />
        ) : sessionState.status === 'loading' ? (
          <div className={`p-12 rounded-xl border text-center ${tokens.surfaces.card} ${tokens.borders.default}`}>
            <p className={`text-sm ${tokens.text.muted}`}>Loading user session...</p>
          </div>
        ) : sessionState.status === 'notSetUp' ? (
          <AccountNotSetUpScreen
            authUid={sessionState.authUid}
            authEmail={sessionState.authEmail}
            emailVerified={sessionState.emailVerified}
          />
        ) : sessionState.status === 'error' ? (
          <div className="max-w-md mx-auto my-12 p-6 rounded-2xl border border-status-error/30 bg-status-error/10 text-center">
            <div className="text-sm font-semibold text-status-error mb-2">Session Error</div>
            <div className="text-xs text-text-muted mb-4">{sessionState.errorMessage || 'An error occurred.'}</div>
            {sessionService.signOut && (
              <button
                type="button"
                onClick={handleSignOut}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-surface-card border border-border-default hover:bg-surface-hover text-text-title cursor-pointer"
              >
                Sign Out
              </button>
            )}
          </div>
        ) : platformOwner ? (
          <DirectoryScreen viewer={{ kind: 'platformOwner' }} />
        ) : sessionState.status === 'signedIn' && currentUser ? (
          view === 'directory' && isStaff ? (
            <DirectoryScreen viewer={{ kind: 'staff', user: currentUser }} />
          ) : orgId && patientId ? (
            <PatientChartScreen currentUser={currentUser} />
          ) : isCareTeamMember ? (
            <PatientPanel currentUser={currentUser} />
          ) : currentUser.role === 'patient' ? (
            <div className="space-y-6">
              {/* Task 13: invites from another clinic for this patient login */}
              {sessionState.emailVerified && sessionState.authEmail && (
                <PendingInvites
                  uid={currentUser.uid}
                  email={sessionState.authEmail}
                  onClaimed={() => setTeamsVersion((v) => v + 1)}
                />
              )}
              <PatientCareTeamView key={teamsVersion} currentUser={currentUser} />
            </div>
          ) : currentUser.role === 'admin' ? (
            <AdminPortal currentUser={currentUser} />
          ) : null
        ) : (
          <SignInScreen />
        )}
      </main>
    </div>
  );
};

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<MainApp />} />
        <Route path="/patients/:orgId/:patientId" element={<MainApp />} />
        <Route path="/directory" element={<MainApp view="directory" />} />
        {import.meta.env.DEV && RulesMatrix && (
          <Route
            path="/dev/rules"
            element={
              <div className={`min-h-screen ${tokens.surfaces.canvas} p-6`}>
                <div className="max-w-7xl mx-auto">
                  <Suspense fallback={<div className="p-8 text-center text-sm text-text-muted">Loading Rules Matrix...</div>}>
                    <RulesMatrix />
                  </Suspense>
                </div>
              </div>
            }
          />
        )}
      </Routes>
    </BrowserRouter>
  );
}

export default App;
