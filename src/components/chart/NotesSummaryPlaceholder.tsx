import React from 'react';
import { Sparkles } from 'lucide-react';
import { tokens } from '../../theme/tokens';

/**
 * Task 19: where the AI summary will go. A placeholder only: nothing is sent
 * anywhere. The real feature will call a server (never the model from the
 * browser) and will be planned as its own task.
 */
export const NotesSummaryPlaceholder: React.FC = () => (
  <section aria-label="AI summary" className={`p-4 rounded-xl border flex items-start gap-3 ${tokens.surfaces.muted} ${tokens.borders.subtle}`}>
    <Sparkles className={`w-5 h-5 shrink-0 ${tokens.text.muted}`} />
    <div>
      <p className={`text-sm font-semibold ${tokens.text.title}`}>AI summary: coming soon</p>
      <p className={`text-sm ${tokens.text.muted}`}>This will pull the clinician and nurse notes together into one short, up-to-date summary.</p>
    </div>
  </section>
);
