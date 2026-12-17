/**
 * Where the student writes to the agent, on Arc's textarea. Enter sends, Shift+Enter starts a
 * new line. While the agent works, the send button becomes Stop.
 */
import { ArrowUp, Square } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent } from 'react';

import { Textarea } from '../../arc/textarea/textarea';
import { Button } from '../button/button';
import styles from './composer.module.css';

export interface ComposerProps {
  /** Send the text; return false to keep it in the box (for example when sending failed). */
  readonly onSend: (text: string) => boolean | undefined;
  readonly onStop: () => void;
  /** The agent is working on a turn: the button stops it, and nothing new can be sent. */
  readonly working: boolean;
  /** Nothing can be sent at all (no lab, no Host); says why under the box. */
  readonly disabledReason?: string | undefined;
  readonly maxLength: number;
  readonly placeholder?: string | undefined;
}

export function Composer({
  onSend,
  onStop,
  working,
  disabledReason,
  maxLength,
  placeholder = 'Ask the agent to work in your lab',
}: ComposerProps) {
  const [text, setText] = useState('');
  const disabled = disabledReason !== undefined;
  const canSend = !disabled && !working && text.trim() !== '';

  const send = () => {
    if (!canSend) return;
    if (onSend(text) !== false) setText('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  return (
    <div className={styles.composer} data-working={working || undefined}>
      <Textarea
        label="Message to the agent"
        className={styles.field}
        value={text}
        placeholder={placeholder}
        maxLength={maxLength}
        rows={3}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={onKeyDown}
        {...(disabledReason !== undefined ? { description: disabledReason } : {})}
      />
      <div className={styles.actions}>
        <span className={styles.hint} aria-hidden="true">
          Enter to send · Shift+Enter for a new line
        </span>
        {working ? (
          <Button variant="secondary" size="sm" icon={<Square />} onClick={onStop}>
            Stop
          </Button>
        ) : (
          <Button variant="signal" size="sm" icon={<ArrowUp />} disabled={!canSend} onClick={send}>
            Send
          </Button>
        )}
      </div>
    </div>
  );
}
