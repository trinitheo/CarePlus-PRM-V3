import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AtSign, ChevronRight } from 'lucide-react';
import type { MentionNotice } from '../../types';
import { dataService } from '../../services';
import { tokens } from '../../theme/tokens';

interface MentionsInboxProps {
  uid: string;
}

/**
 * Task 14a: "You were mentioned" for staff. Unread first; opening one marks
 * it read and goes to that patient's Messages tab at the message.
 */
export const MentionsInbox: React.FC<MentionsInboxProps> = ({ uid }) => {
  const navigate = useNavigate();
  const [notices, setNotices] = useState<MentionNotice[] | null>(null);

  useEffect(() => {
    dataService
      .listMyMentions(uid)
      .then(setNotices)
      .catch(() => setNotices([]));
  }, [uid]);

  if (!notices || notices.length === 0) return null;

  const sorted = notices.slice().sort((a, b) => Number(a.read) - Number(b.read));
  const unread = notices.filter((n) => !n.read).length;

  const open = async (n: MentionNotice) => {
    if (!n.read) {
      await dataService.markMentionRead(uid, n.id).catch(() => undefined);
    }
    navigate(`/patients/${n.orgId}/${n.patientId}?tab=messages&message=${encodeURIComponent(n.messageId)}`);
  };

  return (
    <section
      aria-label="Mentions"
      className={`p-5 rounded-xl border space-y-3 ${tokens.surfaces.card} ${tokens.borders.default} shadow-xs`}
    >
      <div className="flex items-center gap-2">
        <AtSign className="w-4 h-4 text-primary-base" />
        <h2 className={`text-base font-bold ${tokens.text.title}`}>You were mentioned</h2>
        {unread > 0 && (
          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${tokens.primary.subtle}`}>
            {unread} new
          </span>
        )}
      </div>
      <ul className="space-y-2">
        {sorted.slice(0, 8).map((n) => (
          <li key={n.id}>
            <button
              type="button"
              data-testid="mention-notice"
              onClick={() => open(n)}
              className={`w-full p-3 rounded-lg border text-left flex items-center gap-3 cursor-pointer ${tokens.borders.default} ${tokens.surfaces.hover}`}
            >
              {!n.read && <span aria-label="Unread" className="w-2 h-2 rounded-full bg-primary-base shrink-0" />}
              <div className="flex-1 min-w-0">
                <div className={`text-sm ${n.read ? tokens.text.body : `font-semibold ${tokens.text.title}`}`}>
                  {n.authorName} mentioned you
                  <span className={`font-normal ${tokens.text.muted}`}> · Patient: {n.patientName}</span>
                </div>
                <div className={`text-xs truncate ${tokens.text.muted}`}>{n.body}</div>
              </div>
              <time className={`text-xs shrink-0 ${tokens.text.muted}`} dateTime={n.createdAt}>
                {new Date(n.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
              <ChevronRight className="w-4 h-4 text-text-muted shrink-0" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
