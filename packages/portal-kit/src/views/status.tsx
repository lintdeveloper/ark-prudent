import { StatusPill, StatusText, type Tone } from '@ark-prudent/ui';
import type { AlertView, ReportView, TransactionSummary } from '../data/types.js';

export const REPORT: Record<ReportView['status'], [Tone, string]> = {
  draft: ['neutral', 'Draft'],
  submitted: ['warning', 'Awaiting verification'],
  published: ['success', 'Published'],
  superseded: ['neutral', 'Superseded'],
};

export const ReportStatusPill = ({ status }: { status: ReportView['status'] }) => (
  <StatusPill tone={REPORT[status][0]}>{REPORT[status][1]}</StatusPill>
);

export const ReportStatusText = ({ status }: { status: ReportView['status'] }) => (
  <StatusText tone={REPORT[status][0]}>{REPORT[status][1]}</StatusText>
);

export const ALERT: Record<AlertView['status'], [Tone, string]> = {
  open: ['negative', 'Open'],
  acknowledged: ['warning', 'Acknowledged'],
  cleared: ['neutral', 'Cleared'],
  resolved: ['success', 'Resolved'],
};

export const AlertStatusPill = ({ status }: { status: AlertView['status'] }) => (
  <StatusPill tone={ALERT[status][0]}>{ALERT[status][1]}</StatusPill>
);

export const SEVERITY: Record<AlertView['severity'], Tone> = {
  high: 'negative',
  medium: 'warning',
};

export const Severity = ({ level }: { level: AlertView['severity'] }) => (
  <StatusPill tone={SEVERITY[level]}>{`${level[0]!.toUpperCase()}${level.slice(1)} severity`}</StatusPill>
);

export const TransactionStatus = ({ status }: { status: TransactionSummary['status'] }) =>
  status === 'active' ? (
    <StatusPill tone="success">Active</StatusPill>
  ) : (
    <StatusPill tone="neutral">Closed</StatusPill>
  );
