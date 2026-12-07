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
}

export interface SessionService {
  getState(): SessionState;
  getCurrentUser(): UserRecord | null;
  subscribe(callback: (state: SessionState) => void): () => void;
  signIn?(email: string, password: string): Promise<void>;
  signOut?(): Promise<void>;
  sendPasswordReset?(email: string): Promise<void>;
  // Mock-only sign-in method
  signInAs?(uid: string): void;
}
