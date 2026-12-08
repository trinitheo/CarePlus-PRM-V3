import React, { useEffect, useState } from 'react';
import { AlertTriangle, MessageSquare } from 'lucide-react';
import type { CareMessage } from '../../types';
import { dataService, type MessageAuthor } from '../../services';
import { formatStaffName } from '../../services/staffProfile';
import { tokens } from '../../theme/tokens';
import { MessageComposer, type MentionCandidate } from './MessageComposer';

interface MessageThreadProps {
  orgId: string;
  patientId: string;
  /** The signed-in person writing. */
  viewer: MessageAuthor;
  /** The patient's active care team, for @mentions and highlighting. */
  team: MentionCandidate[];
  /** A message to scroll to and highlight (from a mention notice). */
  focusMessageId?: string | null;
}

const ROLE_CHIP: Record<CareMessage['authorRole'], string> = {
  patient: tokens.roles.patient,
  clinician: tokens.roles.clinician,
  nurse: tokens.roles.nurse,
};

/** Splits the text so each "@Team Member Name" can be highlighted. */
function renderBody(body: string, names: string[]): React.ReactNode[] {
  if (names.length === 0) return [body];
  const escaped = names
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = body.split(new RegExp(`(@(?:${escaped.join('|')}))`, 'g'));
  return parts.map((part, i) =>
    part.startsWith('@') && names.includes(part.slice(1)) ? (
      <strong key={i} className="text-primary-base">
        {part}
      </strong>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

/** Task 14a: the shared patient–care team conversation. */
export const MessageThread: React.FC<MessageThreadProps> = ({ orgId, patientId, viewer, team, focusMessageId }) => {
  const [messages, setMessages] = useState<CareMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setMessages(await dataService.listMessages(orgId, patientId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load messages.');
      setMessages([]);
    }
  };

  useEffect(() => {
    setMessages(null);
    setError(null);
    load();
  }, [orgId, patientId]);

  useEffect(() => {
    if (focusMessageId && messages) {
      document.getElementById(`message-${focusMessageId}`)?.scrollIntoView({ block: 'center' });
    }
  }, [focusMessageId, messages]);

  const send = async (body: string, mentionUids: string[]) => {
    await dataService.postMessage({ orgId, patientId, author: viewer, body, mentionUids });
    await load();
  };

  const names = team.map((m) => m.displayName);
  const candidates = team.filter((m) => m.userId !== viewer.uid);

  return (
    <section aria-label="Care team messages" className="space-y-4">
      <div className={`p-3 rounded-lg border text-sm flex items-start gap-2 ${tokens.status.danger}`}>
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>Not for emergencies. If this is urgent, call your clinic or emergency services.</span>
      </div>

      {error && (
        <p role="alert" className="text-sm text-status-danger-text">
          {error}
        </p>
      )}

      {messages === null ? (
        <p className={`text-sm ${tokens.text.muted}`}>Loading messages…</p>
      ) : messages.length === 0 ? (
        <div className={`p-6 rounded-lg border text-center ${tokens.borders.default}`}>
          <MessageSquare className="w-6 h-6 mx-auto text-text-muted" />
          <p className={`text-sm mt-2 ${tokens.text.muted}`}>No messages yet. Start the conversation below.</p>
        </div>
      ) : (
        <ol className="space-y-3" data-testid="message-list">
          {messages.map((m) => {
            const mine = m.authorId === viewer.uid;
            const focused = m.id === focusMessageId;
            const name = formatStaffName({ displayName: m.authorName, role: m.authorRole, seniority: m.authorSeniority });
            return (
              <li
                key={m.id}
                id={`message-${m.id}`}
                data-testid="message"
                className={`max-w-[85%] p-3 rounded-xl border ${mine ? 'ml-auto' : ''} ${
                  focused ? 'border-primary-base ring-2 ring-primary-base/30' : tokens.borders.default
                } ${mine ? tokens.primary.subtle : tokens.surfaces.card}`}
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-sm font-semibold ${tokens.text.title}`}>{mine ? 'You' : name}</span>
                  <span className={`px-1.5 py-0.5 rounded text-[11px] uppercase font-semibold border ${ROLE_CHIP[m.authorRole]}`}>
                    {m.authorRole}
                  </span>
                  <time className={`text-xs ${tokens.text.muted}`} dateTime={m.createdAt}>
                    {new Date(m.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                  </time>
                </div>
                <p className={`text-sm mt-1 whitespace-pre-wrap break-words ${tokens.text.body}`}>{renderBody(m.body, names)}</p>
              </li>
            );
          })}
        </ol>
      )}

      <MessageComposer candidates={candidates} onSend={send} />
    </section>
  );
};
