import type { UserRecord } from '../types';

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn' | 'notSetUp' | 'error' | 'configError';

/**
 * Task 10: the platform owner is identified only by the server-set
 * `platformOwner` auth claim. It is not a role and has no /users document.
 */
export interface PlatformOwnerSession {
  uid: string;
  email?: string;
}

export interface SessionState {
  status: SessionStatus;
  user: UserRecord | null;
  /** Set (with status 'signedIn' and user null) when the auth claim platformOwner == true. */
  platformOwner?: PlatformOwnerSession | null;
  errorMessage?: string;
  /** Task 13: the signed-in login's email and whether Firebase has verified it. */
  authUid?: string | null;
  authEmail?: string | null;
  emailVerified?: boolean;
}

export interface SessionService {
  getState(): SessionState;
  getCurrentUser(): UserRecord | null;
  subscribe(callback: (state: SessionState) => void): () => void;
  signIn?(email: string, password: string): Promise<void>;
  signOut?(): Promise<void>;
  sendPasswordReset?(email: string): Promise<void>;
  /** Task 13: a patient registers their own login, then verifies the email. */
  createAccount?(email: string, password: string): Promise<void>;
  sendVerificationEmail?(): Promise<void>;
  /** Task 13: reload the login (after verifying the email) and refresh its token. */
  refreshSession?(): Promise<void>;
  // Mock-only sign-in method
  signInAs?(uid: string): void;
}
