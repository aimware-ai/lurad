/**
 * A message that stays until it is dealt with, on Arc's alert (icon per tone, height that
 * follows its text, dismiss motion). For Host, lab and agent errors.
 */
import type { ReactNode } from 'react';

import { Alert } from '../../arc/alert/alert';
import styles from './notice.module.css';

export interface NoticeProps {
  readonly tone: 'info' | 'warning' | 'danger';
  readonly title: string;
  readonly children?: ReactNode;
  readonly onDismiss?: (() => void) | undefined;
}

export function Notice({ tone, title, children, onDismiss }: NoticeProps) {
  return (
    <Alert
      tone={tone}
      title={title}
      className={styles.notice}
      role={tone === 'danger' ? 'alert' : 'status'}
      {...(onDismiss !== undefined ? { onDismiss } : {})}
    >
      {children}
    </Alert>
  );
}
