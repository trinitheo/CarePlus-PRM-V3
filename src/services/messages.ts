/**
 * Task 14a: the shared conversation between a patient and their active care
 * team, with @mentions (Firestore).
 *
 * Messages: organizations/{orgId}/patients/{patientId}/messages/{id}.
 * Mention notices: users/{uid}/mentions/{orgId}_{patientId}_{messageId},
 * written in the same batch as the message. firestore.rules checks the
 * author, the message and that every person mentioned is on the active team.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { CareMessage, MentionNotice, PatientRecord, UserRecord } from '../types';

export class MessageError extends Error {}

export const MAX_MESSAGE_LENGTH = 2000;
/** Keeps a message and its notices within the rules' per-write limits. */
export const MAX_MENTIONS = 5;

export interface MessageAuthor {
  uid: string;
  displayName: string;
  role: UserRecord['role'];
  seniority?: UserRecord['seniority'];
}

export interface PostMessageInput {
  orgId: string;
  patientId: string;
  author: MessageAuthor;
  body: string;
  /** uids of active care team members mentioned with @. */
  mentionUids: string[];
}

export function mentionNoticeId(orgId: string, patientId: string, messageId: string): string {
  return `${orgId}_${patientId}_${messageId}`;
}

/** Checks the text and the mention list; returns the cleaned body and unique mentions. */
export function validateMessage(input: PostMessageInput): { body: string; mentions: string[] } {
  const body = input.body.trim();
  if (!body) throw new MessageError('Write a message first.');
  if (body.length > MAX_MESSAGE_LENGTH) {
    throw new MessageError(`Messages can be up to ${MAX_MESSAGE_LENGTH} characters.`);
  }
  const mentions = Array.from(new Set(input.mentionUids)).filter((uid) => uid !== input.author.uid);
  if (mentions.length > MAX_MENTIONS) {
    throw new MessageError(`You can mention up to ${MAX_MENTIONS} people in one message.`);
  }
  return { body, mentions };
}

function toIso(value: unknown): string {
  if (value && typeof value === 'object' && typeof (value as any).toDate === 'function') {
    return (value as any).toDate().toISOString();
  }
  return typeof value === 'string' ? value : new Date(0).toISOString();
}

export async function listMessages(db: Firestore, orgId: string, patientId: string): Promise<CareMessage[]> {
  const snap = await getDocs(
    query(collection(db, 'organizations', orgId, 'patients', patientId, 'messages'), orderBy('createdAt', 'asc'))
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      authorId: data.authorId,
      authorName: data.authorName,
      authorRole: data.authorRole,
      ...(data.authorSeniority ? { authorSeniority: data.authorSeniority } : {}),
      body: data.body,
      createdAt: toIso(data.createdAt),
    };
  });
}

/** Posts the message and a notice for each person mentioned, in one batch. Returns the message id. */
export async function postMessage(db: Firestore, input: PostMessageInput): Promise<string> {
  const { body, mentions } = validateMessage(input);
  const { orgId, patientId, author } = input;

  const patientSnap = await getDoc(doc(db, 'organizations', orgId, 'patients', patientId));
  if (!patientSnap.exists()) throw new MessageError('Patient file not found.');
  const patient = patientSnap.data() as PatientRecord;
  const patientName = `${patient.firstName} ${patient.lastName}`;

  const messageRef = doc(collection(db, 'organizations', orgId, 'patients', patientId, 'messages'));
  const batch = writeBatch(db);
  batch.set(messageRef, {
    authorId: author.uid,
    authorName: author.displayName,
    authorRole: author.role,
    ...(author.seniority ? { authorSeniority: author.seniority } : {}),
    body,
    createdAt: serverTimestamp(),
  });
  for (const uid of mentions) {
    batch.set(doc(db, 'users', uid, 'mentions', mentionNoticeId(orgId, patientId, messageRef.id)), {
      orgId,
      patientId,
      messageId: messageRef.id,
      patientName,
      authorId: author.uid,
      authorName: author.displayName,
      body,
      createdAt: serverTimestamp(),
      read: false,
    });
  }
  await batch.commit();
  return messageRef.id;
}

/** The signed-in person's mention notices, newest first. */
export async function listMyMentions(db: Firestore, uid: string): Promise<MentionNotice[]> {
  const snap = await getDocs(query(collection(db, 'users', uid, 'mentions'), orderBy('createdAt', 'desc'), limit(50)));
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      orgId: data.orgId,
      patientId: data.patientId,
      messageId: data.messageId,
      patientName: data.patientName,
      authorId: data.authorId,
      authorName: data.authorName,
      body: data.body,
      createdAt: toIso(data.createdAt),
      read: data.read === true,
    };
  });
}

export async function markMentionRead(db: Firestore, uid: string, noticeId: string): Promise<void> {
  await updateDoc(doc(db, 'users', uid, 'mentions', noticeId), { read: true });
}
