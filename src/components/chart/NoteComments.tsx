import React, { useCallback, useEffect, useState } from 'react';
import type { NoteComment, UserRecord } from '../../types';
import { dataService } from '../../services';
import { MAX_COMMENT } from '../../services/notes';
import { noteDate } from './NoteView';
import { tokens } from '../../theme/tokens';

const btn = `min-h-[44px] px-4 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-50`;

/** Task 19: the care team's comments on a signed note. The patient never sees these. */
export const NoteComments: React.FC<{ orgId: string; patientId: string; noteId: string; currentUser: UserRecord }> = ({ orgId, patientId, noteId, currentUser }) => {
  const [items, setItems] = useState<NoteComment[]>([]);
  const [text, setText] = useState('');
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    dataService.listNoteComments(orgId, patientId, noteId).then(setItems).catch(() => setItems([]));
  }, [orgId, patientId, noteId]);
  useEffect(() => { reload(); }, [reload]);

  const send = () => {
    setBusy(true);
    setError(null);
    dataService.addNoteComment(orgId, patientId, noteId, { uid: currentUser.uid, displayName: currentUser.displayName, role: currentUser.role === 'nurse' ? 'nurse' : 'clinician' }, text)
      .then(() => { setText(''); setWriting(false); reload(); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not add the comment.'))
      .finally(() => setBusy(false));
  };

  return (
    <div className={`space-y-2 pt-2 border-t ${tokens.borders.subtle}`}>
      {items.length > 0 && (
        <ul aria-label="Comments" className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className={`p-2 rounded-lg text-sm ${tokens.surfaces.muted} ${tokens.text.body}`}>
              <span className="font-semibold">{c.authorName}</span>{c.authorRole === 'nurse' ? ' (nurse)' : ''} <span className={tokens.text.muted}>{noteDate(c.createdAt)}</span>
              <p className="whitespace-pre-line">{c.text}</p>
            </li>
          ))}
        </ul>
      )}
      {writing ? (
        <div className="space-y-2">
          <label className={`text-sm font-medium space-y-1 block ${tokens.text.body}`}>
            <span>Comment for the care team (the patient does not see comments)</span>
            <textarea className={`w-full min-h-[72px] px-3 py-2 rounded-lg border text-sm ${tokens.surfaces.card} ${tokens.borders.default}`} maxLength={MAX_COMMENT}
              value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {error && <p role="alert" className={`text-sm ${tokens.text.muted}`}>{error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy || !text.trim()} onClick={send} className={`${btn} ${tokens.primary.base}`}>Add comment</button>
            <button type="button" onClick={() => { setWriting(false); setText(''); }} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>Back</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setWriting(true)} className={`${btn} border ${tokens.borders.default} ${tokens.surfaces.hover} ${tokens.text.title}`}>
          Comment{items.length ? ` (${items.length})` : ''}
        </button>
      )}
    </div>
  );
};
