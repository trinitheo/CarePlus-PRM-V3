/**
 * Task 10: platform owner.
 *
 * The platform owner is identified only by the custom auth claim
 * `platformOwner: true`, set server-side. It is never a role and never a
 * field in Firestore. The rules let the platform owner list organisations and
 * list each organisation's clinicians and nurses (read-only). Patient data,
 * care teams and staff edits stay denied.
 */
import { collection, getDocs } from 'firebase/firestore';
import type { User } from 'firebase/auth';

export interface OrganizationSummary {
  id: string;
  name: string;
}

/** True only when the signed-in user's ID token carries platformOwner == true. */
export async function hasPlatformOwnerClaim(user: User): Promise<boolean> {
  const token = await user.getIdTokenResult();
  return token.claims.platformOwner === true;
}

export async function listOrganizations(db: any): Promise<OrganizationSummary[]> {
  const snap = await getDocs(collection(db, 'organizations'));
  return snap.docs
    .map((d) => ({ id: d.id, name: String(d.data().name ?? d.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
