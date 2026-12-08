import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AtSign, Send } from 'lucide-react';
import { MAX_MENTIONS, MAX_MESSAGE_LENGTH } from '../../services/messages';
import { tokens } from '../../theme/tokens';

export interface MentionCandidate {
  userId: string;
  displayName: string;
  role: 'clinician' | 'nurse';
}

interface MessageComposerProps {
  /** Active care team members who can be @mentioned (the author is left out). */
  candidates: MentionCandidate[];
  onSend: (body: string, mentionUids: string[]) => Promise<void>;
}

/** The "@word" being typed just before the cursor, if any. */
function activeMentionQuery(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const at = before.lastIndexOf('@');
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]))) return null;
  const query = before.slice(at + 1);
  if (query.includes('\n') || query.length > 40) return null;
  return { start: at, query };
}

/**
 * Task 14a: message box with an @ picker of the active care team. A person
 * counts as mentioned only if "@Their Name" is still in the text when sent.
 */
export const MessageComposer: React.FC<MessageComposerProps> = ({ candidates, onSend }) => {
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [picked, setPicked] = useState<MentionCandidate[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Where the cursor goes after a picked name is inserted, applied before the next keystroke.
  const pendingCursor = useRef<number | null>(null);

  useLayoutEffect(() => {
    const pos = pendingCursor.current;
    if (pos === null || !inputRef.current) return;
    pendingCursor.current = null;
    inputRef.current.focus();
    inputRef.current.setSelectionRange(pos, pos);
    setCursor(pos);
  }, [text]);

  const mention = activeMentionQuery(text, cursor);
  const options = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return candidates.filter((c) => c.displayName.toLowerCase().includes(q)).slice(0, 6);
  }, [mention?.query, candidates]);

  const choose = (c: MentionCandidate) => {
    if (!mention) return;
    const next = `${text.slice(0, mention.start)}@${c.displayName} ${text.slice(cursor)}`;
    const pos = mention.start + c.displayName.length + 2;
    setText(next);
    setPicked((p) => (p.some((x) => x.userId === c.userId) ? p : [...p, c]));
    pendingCursor.current = pos;
  };

  const send = async () => {
    const mentionUids = picked.filter((c) => text.includes(`@${c.displayName}`)).map((c) => c.userId);
    if (mentionUids.length > MAX_MENTIONS) {
      setError(`You can mention up to ${MAX_MENTIONS} people in one message.`);
      return;
    }
    setSending(true);
    setError(null);
    try {
      await onSend(text, mentionUids);
      setText('');
      setPicked([]);
      setCursor(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send. Try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="relative">
        <label htmlFor="message-input" className="sr-only">
          Message
        </label>
        <textarea
          id="message-input"
          ref={inputRef}
          rows={3}
          maxLength={MAX_MESSAGE_LENGTH}
          value={text}
          placeholder="Write a message. Type @ to mention someone on the team."
          onChange={(e) => {
            setText(e.target.value);
            setCursor(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => setCursor((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
          className={`w-full px-3 py-2 rounded-lg border text-sm resize-y ${tokens.borders.default} ${tokens.surfaces.card} ${tokens.text.body}`}
        />
        {options.length > 0 && (
          <ul
            role="listbox"
            aria-label="Mention someone"
            className={`absolute z-10 left-2 bottom-full mb-1 w-72 rounded-lg border shadow-md overflow-hidden ${tokens.surfaces.card} ${tokens.borders.default}`}
          >
            {options.map((c) => (
              <li key={c.userId}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(c)}
                  className={`w-full px-3 py-2 text-left text-sm flex items-center gap-2 cursor-pointer ${tokens.surfaces.hover} ${tokens.text.body}`}
                >
                  <AtSign className="w-3.5 h-3.5 text-primary-base" />
                  <span className="flex-1">{c.displayName}</span>
                  <span className={`px-1.5 py-0.5 rounded text-[11px] uppercase font-semibold border ${tokens.roles[c.role]}`}>
                    {c.role}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className={`text-xs ${tokens.text.muted}`}>
          {text.length}/{MAX_MESSAGE_LENGTH}
        </span>
        <button
          type="button"
          onClick={send}
          disabled={sending || text.trim().length === 0}
          className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50 ${tokens.primary.base}`}
        >
          <Send className="w-4 h-4" /> {sending ? 'Sending…' : 'Send'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-status-danger-text">
          {error}
        </p>
      )}
    </div>
  );
};
