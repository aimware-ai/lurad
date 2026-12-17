/**
 * The agent's signal: one small mark, always with a word beside it, that says what the agent is
 * doing. Motion carries the meaning (blueprint, "Lurad's look"):
 *
 * - thinking: the signal breathes, slowly;
 * - running: an arc sweeps around the mark while a tool runs in the lab;
 * - waiting: the mark steps on and off (an approval is waiting for the student);
 * - done: the mark settles once into a check;
 * - idle, offline and failed hold still.
 *
 * Each state also has its own shape and word, so nothing depends on colour or movement alone;
 * with reduced motion the shapes stay and the movement stops.
 */
import styles from './agent-signal.module.css';

export type AgentSignalState =
  'offline' | 'idle' | 'thinking' | 'running' | 'waiting' | 'done' | 'failed';

const WORDS: Record<AgentSignalState, string> = {
  offline: 'Offline',
  idle: 'Ready',
  thinking: 'Thinking',
  running: 'Running a tool',
  waiting: 'Waiting for you',
  done: 'Finished',
  failed: 'Stopped with an error',
};

export interface AgentSignalProps {
  readonly state: AgentSignalState;
  /** Replaces the state's own word, for example with the tool's name. */
  readonly label?: string | undefined;
  /** Show only the mark; the word is still read by screen readers. */
  readonly compact?: boolean | undefined;
}

function Mark({ state }: { readonly state: AgentSignalState }) {
  switch (state) {
    case 'offline':
      return <circle className={styles.hollow} cx="8" cy="8" r="4.25" />;
    case 'running':
      return (
        <>
          <circle className={styles.core} cx="8" cy="8" r="3" />
          <circle className={styles.track} cx="8" cy="8" r="6.5" />
          <circle className={styles.sweep} cx="8" cy="8" r="6.5" pathLength="100" />
        </>
      );
    case 'done':
      return <path className={styles.check} d="M4.5 8.4 7 10.8l4.6-5.3" pathLength="100" />;
    case 'failed':
      return <path className={styles.cross} d="M5.2 5.2l5.6 5.6m0-5.6-5.6 5.6" />;
    case 'waiting':
      return <rect className={styles.core} x="4.5" y="4.5" width="7" height="7" rx="1.5" />;
    case 'thinking':
    case 'idle':
      return <circle className={styles.core} cx="8" cy="8" r="3.5" />;
  }
}

export function AgentSignal({ state, label, compact = false }: AgentSignalProps) {
  const word = label ?? WORDS[state];
  return (
    <span className={styles.signal} data-state={state} role="status" aria-live="polite">
      <svg className={styles.mark} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <Mark state={state} />
      </svg>
      <span className={compact ? styles.hidden : styles.word}>{word}</span>
    </span>
  );
}
