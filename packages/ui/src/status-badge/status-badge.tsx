/**
 * A compact status, on Arc's badge: a dot and a word, never colour alone. Used for the lab and
 * the Host link.
 */
import { Badge } from '../../arc/badge/badge';
import styles from './status-badge.module.css';

export type StatusTone = 'quiet' | 'busy' | 'good' | 'warn' | 'bad';

const ARC_TONE = {
  quiet: 'neutral',
  busy: 'info',
  good: 'success',
  warn: 'warning',
  bad: 'danger',
} as const;

export interface StatusBadgeProps {
  readonly tone: StatusTone;
  readonly children: string;
  /** What the status is about, for screen readers ("Lab", "Host"). */
  readonly subject?: string | undefined;
}

export function StatusBadge({ tone, children, subject }: StatusBadgeProps) {
  return (
    <Badge
      tone={ARC_TONE[tone]}
      size="sm"
      dot
      outline
      className={[styles.badge, tone === 'busy' ? styles.busy : ''].filter(Boolean).join(' ')}
      {...(subject !== undefined ? { 'aria-label': `${subject}: ${children}` } : {})}
    >
      {children}
    </Badge>
  );
}
