/**
 * A panel of the workspace: a title bar (title, status, actions) over a body that fills the
 * rest. Panels are frames on the ink, not floating cards.
 */
import type { ReactNode } from 'react';

import styles from './panel.module.css';

export interface PanelProps {
  readonly title: string;
  /** Shown after the title, for example a status badge. */
  readonly status?: ReactNode;
  /** Controls at the end of the title bar. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  /** `sunken` for terminal-like bodies drawn darker than the frame. */
  readonly tone?: 'default' | 'sunken' | undefined;
  readonly className?: string | undefined;
}

export function Panel({
  title,
  status,
  actions,
  children,
  tone = 'default',
  className,
}: PanelProps) {
  return (
    <section
      className={[styles.panel, className ?? ''].filter(Boolean).join(' ')}
      data-tone={tone}
      aria-label={title}
    >
      <header className={styles.bar}>
        <h2 className={styles.title}>{title}</h2>
        {status !== undefined && <div className={styles.status}>{status}</div>}
        {actions !== undefined && <div className={styles.actions}>{actions}</div>}
      </header>
      <div className={styles.body}>{children}</div>
    </section>
  );
}
