/**
 * Lurad's button, on Arc's button (its press, loading and label motion), drawn in Lurad's
 * tokens. `signal` is the one action that starts the agent; nothing else uses the signal colour.
 */
import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { Button as ArcButton } from '../../arc/button/button';
import styles from './button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'signal';

export interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onDrag' | 'onDragEnd' | 'onDragStart' | 'onAnimationStart'
> {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: 'sm' | 'md' | undefined;
  readonly loading?: boolean | undefined;
  /** A leading icon (16px). */
  readonly icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon, className, children, ...props },
  ref,
) {
  return (
    <ArcButton
      ref={ref}
      type="button"
      {...props}
      variant={variant === 'signal' ? 'primary' : variant}
      size={size}
      loading={loading}
      className={[styles.button, variant === 'signal' ? styles.signal : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
    >
      {icon !== undefined && (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </ArcButton>
  );
});
