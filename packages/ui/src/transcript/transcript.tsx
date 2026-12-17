/**
 * The conversation with the agent: the student's messages, the agent's answers, its reasoning
 * and every tool it runs in the lab, streamed in as they arrive.
 *
 * {@link Transcript} keeps to the newest entry while the reader is at the bottom, and stays put
 * when they have scrolled up to read.
 */
import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { ScrollArea } from '../../arc/scroll-area/scroll-area';
import { TextShimmer } from '../../arc/text-shimmer/text-shimmer';
import { AgentSignal } from '../agent-signal/agent-signal';
import type { AgentSignalState } from '../agent-signal/agent-signal';
import styles from './transcript.module.css';

/** How close to the bottom (px) still counts as "following" the conversation. */
const FOLLOW_SLACK = 48;

export interface TranscriptProps {
  readonly children: ReactNode;
  /** Changes whenever content grows (for example a count of characters received). */
  readonly revision: number;
  /** Shown when there is nothing yet. */
  readonly empty?: ReactNode;
}

export function Transcript({ children, revision, empty }: TranscriptProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useLayoutEffect(() => {
    const node = viewport.current;
    if (node !== null && following.current) node.scrollTop = node.scrollHeight;
  }, [revision]);

  return (
    <ScrollArea
      className={styles.transcript}
      viewportRef={viewport}
      label="Conversation with the agent"
      onScroll={(event) => {
        const node = event.currentTarget;
        following.current = node.scrollHeight - node.scrollTop - node.clientHeight < FOLLOW_SLACK;
      }}
    >
      <ol className={styles.list} aria-live="off">
        {children}
      </ol>
      {revision === 0 && empty !== undefined && <div className={styles.empty}>{empty}</div>}
    </ScrollArea>
  );
}

export interface MessageProps {
  readonly from: 'student' | 'agent';
  readonly text: string;
  /** The agent is still writing this message. */
  readonly streaming?: boolean | undefined;
}

export function Message({ from, text, streaming = false }: MessageProps) {
  return (
    <li className={styles.message} data-from={from}>
      <span className={styles.author}>{from === 'student' ? 'You' : 'Agent'}</span>
      <p className={styles.text} data-streaming={streaming || undefined}>
        {text}
      </p>
    </li>
  );
}

export interface ReasoningProps {
  readonly text: string;
  readonly streaming: boolean;
}

export function Reasoning({ text, streaming }: ReasoningProps) {
  return (
    <li className={styles.reasoning}>
      <details open={streaming}>
        <summary className={styles.summary}>
          {streaming ? <TextShimmer>Thinking</TextShimmer> : <span>Reasoning</span>}
        </summary>
        <p className={styles.reasoningText}>{text}</p>
      </details>
    </li>
  );
}

export type ToolRunState = 'writing' | 'running' | 'done' | 'failed' | 'stopped';

const SIGNAL: Record<ToolRunState, AgentSignalState> = {
  writing: 'thinking',
  running: 'running',
  done: 'done',
  failed: 'failed',
  stopped: 'offline',
};

const WORD: Record<ToolRunState, string> = {
  writing: 'Preparing',
  running: 'Running in the lab',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
};

export interface ToolRunProps {
  /** The tool's name, for example "bash". */
  readonly tool: string;
  /** The agent's one-line account of what the call does. */
  readonly summary?: string | undefined;
  /** The command or input, as the agent wrote it. */
  readonly input: string;
  readonly state: ToolRunState;
  readonly output?: string | undefined;
}

export function ToolRun({ tool, summary, input, state, output }: ToolRunProps) {
  return (
    <li className={styles.tool} data-state={state}>
      <div className={styles.toolHead}>
        <span className={styles.toolName}>{tool}</span>
        {summary !== undefined && summary !== '' && (
          <span className={styles.toolSummary}>{summary}</span>
        )}
        <span className={styles.toolState}>
          <AgentSignal state={SIGNAL[state]} label={WORD[state]} />
        </span>
      </div>
      <pre className={styles.command} data-shell={tool === 'bash' || undefined}>
        <code>{input}</code>
      </pre>
      {output !== undefined && (
        <pre className={styles.output} data-error={state === 'failed' || undefined}>
          <code>{output === '' ? '(no output)' : output}</code>
        </pre>
      )}
    </li>
  );
}
