import React, { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import type { VitalRecord } from '../types';
import { dataService } from '../services';
import { getChartNEWS2HeaderInfo } from '../clinical/chart';
import { tokens } from '../theme/tokens';

interface YourHealthScoreCardProps {
  orgId: string;
  patientId: string;
  patientUid: string;
}

// Plain-language band names for patients. Same bands as the chart.
const BAND_LABELS: Record<string, string> = {
  low: 'Low',
  lowMedium: 'Low–medium',
  medium: 'Medium',
  high: 'High',
};

const BAND_CLASSES: Record<string, string> = {
  high: 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
  medium: 'bg-role-admin-bg text-role-admin-text border-role-admin-border',
  lowMedium: 'bg-role-clinician-bg text-role-clinician-text border-role-clinician-border',
  low: 'bg-status-active-bg text-status-active-text border-status-active-border',
};

/**
 * Task 12: the patient's own Health Score (NEWS2) at one clinic. Shows the
 * latest complete score only; never the clinical detail (red parameters,
 * missing inputs) that staff see on the chart.
 */
export const YourHealthScoreCard: React.FC<YourHealthScoreCardProps> = ({ orgId, patientId, patientUid }) => {
  const [vitals, setVitals] = useState<VitalRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setVitals(null);
    setError(null);
    dataService
      .getMyVitals(orgId, patientId, patientUid)
      .then((v) => !cancelled && setVitals(v))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Could not load your Health Score'));
    return () => {
      cancelled = true;
    };
  }, [orgId, patientId, patientUid]);

  const info = vitals ? getChartNEWS2HeaderInfo(vitals) : null;
  const complete = info?.latestCompleteReading ?? null;

  return (
    <section
      aria-label="Your Health Score"
      data-testid="your-health-score"
      className={`p-4 rounded-lg border ${tokens.surfaces.card} ${tokens.borders.default} flex items-start gap-3`}
    >
      <div className="w-9 h-9 rounded-lg bg-surface-muted flex items-center justify-center shrink-0 border border-border-default">
        <Activity className="w-5 h-5 text-primary-base" />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className={`text-xs uppercase font-semibold tracking-wider ${tokens.text.muted}`}>Your Health Score</h3>
        {error ? (
          <p className="text-sm text-status-danger-text mt-1">{error}</p>
        ) : !info ? (
          <div className="h-7 w-24 mt-1 bg-surface-muted rounded animate-pulse" />
        ) : complete ? (
          <>
            <div className="flex items-center gap-3 mt-1">
              <span className={`text-2xl font-bold ${tokens.text.title}`}>{complete.total}</span>
              <span className={`px-3 py-1 rounded-full text-xs font-bold border ${BAND_CLASSES[complete.band] ?? BAND_CLASSES.low}`}>
                {BAND_LABELS[complete.band] ?? complete.band}
              </span>
            </div>
            <p className={`text-xs mt-1 ${tokens.text.muted}`}>Recorded {complete.ageText.toLowerCase()}</p>
          </>
        ) : (
          <p className={`text-sm mt-1 ${tokens.text.body}`}>
            No Health Score yet. Your care team records it when they take a full set of observations.
          </p>
        )}
      </div>
    </section>
  );
};
