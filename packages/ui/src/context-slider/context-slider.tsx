/**
 * The compression slider: how much the agent keeps in mind before Lurad compresses older
 * context. Three stops (256K / 512K / 768K tokens); the instructor's ceiling locks the larger
 * ones for a lab.
 *
 * A native range input so it is a real slider for pointer, keyboard and screen readers. The
 * stops are discrete and named through aria-valuetext; the one-line rationale is carried to
 * screen readers by aria-describedby rather than shown, to stay compact in the header.
 */
import { Lock } from 'lucide-react';
import { useId } from 'react';
import type { CSSProperties } from 'react';

import { CONTEXT_WINDOWS } from '@lurad/protocol';
import type { ContextWindow } from '@lurad/protocol';

import styles from './context-slider.module.css';

const LABELS: Record<ContextWindow, string> = {
  262144: '256K',
  524288: '512K',
  786432: '768K',
};

export interface ContextSliderProps {
  /** The working window in force now. */
  readonly value: ContextWindow;
  /** The largest window the instructor allows for this lab; larger stops are locked. */
  readonly ceiling: ContextWindow;
  readonly onChange: (value: ContextWindow) => void;
  readonly disabled?: boolean | undefined;
}

export function ContextSlider({ value, ceiling, onChange, disabled = false }: ContextSliderProps) {
  const titleId = useId();
  const noteId = useId();
  const ceilingIndex = CONTEXT_WINDOWS.indexOf(ceiling);
  const valueIndex = CONTEXT_WINDOWS.indexOf(value);
  const capped = ceilingIndex < CONTEXT_WINDOWS.length - 1;
  const inert = disabled || ceilingIndex <= 0;

  const note = capped
    ? `The agent compresses older context near this size. Your instructor caps this lab at ${LABELS[ceiling]}.`
    : 'The agent compresses older context near this size, keeping its most recent work.';

  return (
    <div className={styles.slider} role="group" aria-labelledby={titleId}>
      <span id={titleId} className={styles.title}>
        Memory
      </span>
      <div className={styles.control}>
        <input
          className={styles.range}
          type="range"
          min={0}
          max={CONTEXT_WINDOWS.length - 1}
          step={1}
          value={valueIndex}
          disabled={inert}
          aria-labelledby={titleId}
          aria-describedby={noteId}
          aria-valuetext={`${LABELS[value]} tokens`}
          style={
            {
              '--fill': `${String((valueIndex / (CONTEXT_WINDOWS.length - 1)) * 100)}%`,
            } as CSSProperties
          }
          onChange={(event) => {
            const picked = Math.min(ceilingIndex, Number(event.target.value));
            const next = CONTEXT_WINDOWS[picked];
            if (next !== undefined && next !== value) onChange(next);
          }}
        />
        <ol className={styles.ticks} aria-hidden="true">
          {CONTEXT_WINDOWS.map((stop, index) => {
            const locked = index > ceilingIndex;
            return (
              <li
                key={stop}
                className={styles.tick}
                data-active={stop === value || undefined}
                data-locked={locked || undefined}
              >
                {locked ? <Lock className={styles.lock} aria-hidden="true" /> : null}
                {LABELS[stop]}
              </li>
            );
          })}
        </ol>
      </div>
      <span id={noteId} className={styles.note}>
        {note}
      </span>
    </div>
  );
}
