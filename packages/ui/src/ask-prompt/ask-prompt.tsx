/**
 * Where the student answers the agent's `ask_student` question in Learn mode (decision 0013).
 *
 * The agent has paused mid-turn and is waiting; the card shows the question and an input. Enter
 * sends the answer, Shift+Enter starts a new line, as in the composer. The card is neutral, never
 * the signal colour (that is reserved for "the agent is acting"); the waiting state is shown by
 * the agent signal elsewhere.
 */
import { ArrowUp } from 'lucide-react';
import { useState } from 'react';
import type { KeyboardEvent } from 'react';

import { Textarea } from '../../arc/textarea/textarea';
import { Button } from '../button/button';
import styles from './ask-prompt.module.css';

export interface AskPromptProps {
  /** The question the agent is putting to the student. */
  readonly question: string;
  /**
   * Send the student's answer; return false to keep it in the box (for example when sending
   * failed), so the student does not lose what they typed.
   */
  readonly onAnswer: (text: string) => boolean | undefined;
  /** Nothing can be sent (no Host): the box is disabled. */
  readonly disabled?: boolean | undefined;
  readonly maxLength: number;
}

export function AskPrompt({ question, onAnswer, disabled = false, maxLength }: AskPromptProps) {
  const [text, setText] = useState('');
  const canSend = !disabled && text.trim() !== '';

  const send = () => {
    if (!canSend) return;
    if (onAnswer(text) !== false) setText('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  return (
    <section className={styles.ask} aria-label="The agent is asking you a question">
      <p className={styles.label}>The agent is asking you</p>
      <p className={styles.question}>{question}</p>
      <Textarea
        label="Your answer"
        className={styles.field}
        value={text}
        placeholder="Type your answer"
        maxLength={maxLength}
        rows={2}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      <div className={styles.actions}>
        <span className={styles.hint} aria-hidden="true">
          Enter to answer · Shift+Enter for a new line
        </span>
        <Button variant="secondary" size="sm" icon={<ArrowUp />} disabled={!canSend} onClick={send}>
          Answer
        </Button>
      </div>
    </section>
  );
}
