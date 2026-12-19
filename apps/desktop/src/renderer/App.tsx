/**
 * The Phase 2 workspace: the agent's conversation beside a terminal into the student's lab.
 *
 * Everything shown comes from the Host through main; the window sends only typed requests.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import {
  AgentSignal,
  AskPrompt,
  Button,
  Composer,
  ContextSlider,
  Message,
  Notice,
  Panel,
  Reasoning,
  Split,
  StatusBadge,
  Terminal,
  ToolRun,
  Transcript,
} from '@lurad/ui';
import type { AgentSignalState, StatusTone, TerminalHandle } from '@lurad/ui';
import { HOST_LIMITS } from '@lurad/protocol';
import type { ContextWindow, ExerciseSummary, HostMessage, HostState } from '@lurad/protocol';

import wordmark from '../../assets/brand/lurad-wordmark.svg';
import styles from './App.module.css';
import { HostClient, HostRequestError } from './host-client.js';
import { initialState, readToolInput, reduce } from './state.js';
import type { Entry, ViewState } from './state.js';

interface Problem {
  readonly id: number;
  readonly title: string;
  readonly detail: string;
}

const LAB_WORDS: Record<HostState['lab']['phase'], [string, StatusTone]> = {
  none: ['No lab', 'quiet'],
  starting: ['Starting', 'busy'],
  ready: ['Ready', 'good'],
  deleting: ['Removing', 'busy'],
  failed: ['Failed', 'bad'],
};

function clamp(value: number, range: { readonly min: number; readonly max: number }): number {
  return Math.min(range.max, Math.max(range.min, value));
}

function agentSignal(view: ViewState): { state: AgentSignalState; label?: string } {
  if (view.link.phase !== 'connected') return { state: 'offline', label: 'Host not connected' };
  const agent = view.host?.agent;
  if (agent === undefined) return { state: 'offline' };
  switch (agent.phase) {
    case 'offline':
      return { state: 'offline', label: 'Agent offline: start the lab' };
    case 'starting':
      return { state: 'thinking', label: 'Agent starting' };
    case 'failed':
      return { state: 'failed', label: 'Agent failed' };
    case 'idle':
      return { state: 'idle' };
    case 'running': {
      const tool = [...view.entries]
        .reverse()
        .find((entry) => entry.kind === 'tool' && entry.state === 'running');
      return tool?.kind === 'tool'
        ? { state: 'running', label: `Running ${tool.name}` }
        : { state: 'thinking' };
    }
  }
}

function renderEntry(entry: Entry) {
  switch (entry.kind) {
    case 'student':
      return <Message key={entry.key} from="student" text={entry.text} />;
    case 'assistant':
      return <Message key={entry.key} from="agent" text={entry.text} streaming={entry.streaming} />;
    case 'reasoning':
      return <Reasoning key={entry.key} text={entry.text} streaming={entry.streaming} />;
    case 'tool': {
      const input = readToolInput(entry.input);
      return (
        <ToolRun
          key={entry.key}
          tool={entry.name}
          summary={input.summary}
          input={input.command}
          state={entry.state}
          output={entry.output}
        />
      );
    }
    case 'result':
      return (
        <li key={entry.key} className={styles.result}>
          <Notice
            tone={entry.outcome === 'failed' ? 'danger' : 'info'}
            title={
              entry.outcome === 'failed'
                ? 'The agent stopped with an error'
                : 'You stopped the agent'
            }
          >
            {entry.message}
          </Notice>
        </li>
      );
  }
}

export function App() {
  const bridge = window.lurad;
  const client = useMemo(() => new HostClient(bridge), [bridge]);
  const [view, dispatch] = useReducer(reduce, initialState);
  const [exercises, setExercises] = useState<readonly ExerciseSummary[]>([]);
  const [problems, setProblems] = useState<readonly Problem[]>([]);
  const [labBusy, setLabBusy] = useState(false);
  const terminal = useRef<TerminalHandle>(null);
  const terminalId = useRef<string | undefined>(undefined);
  const terminalSize = useRef({ cols: 80, rows: 24 });
  const [terminalOpen, setTerminalOpen] = useState(false);
  // The agent's pending ask_student question, if any (Learn mode, decision 0013).
  const [ask, setAsk] = useState<{ readonly id: string; readonly question: string } | undefined>(
    undefined,
  );
  const nextProblem = useRef(1);

  const report = useCallback((title: string, error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    setProblems((list) => [...list, { id: nextProblem.current++, title, detail }]);
  }, []);

  // Messages from the Host: replies settle requests; terminal output goes straight to xterm.
  useEffect(() => {
    const onMessage = (message: HostMessage) => {
      client.receive(message);
      if (message.type === 'terminal.data') {
        if (message.terminalId === terminalId.current) terminal.current?.write(message.data);
        return;
      }
      if (message.type === 'terminal.exit') {
        if (message.terminalId === terminalId.current) {
          terminalId.current = undefined;
          setTerminalOpen(false);
          terminal.current?.write('\r\n\x1b[2m[session ended]\x1b[0m\r\n');
        }
        return;
      }
      // Learn mode: the agent asked a question, or the Host retracted a pending one (decision 0013).
      if (message.type === 'ask') {
        setAsk(message.ask);
        return;
      }
      if (message.type === 'ask.cancel') {
        setAsk((current) => (current?.id === message.id ? undefined : current));
        return;
      }
      dispatch({ type: 'host', message });
    };
    const stopMessages = bridge.onMessage(onMessage);
    const stopStatus = bridge.onStatus((status) => {
      dispatch({ type: 'link', status });
      if (status.phase === 'failed') client.disconnect();
    });
    void bridge.status().then((status) => {
      dispatch({ type: 'link', status });
    });
    return () => {
      stopMessages();
      stopStatus();
    };
  }, [bridge, client]);

  const connected = view.link.phase === 'connected';
  const labPhase = view.host?.lab.phase ?? 'none';

  useEffect(() => {
    if (!connected) return;
    client
      .request({ type: 'exercises.list' })
      .then((result) => {
        const list = (result as { exercises?: ExerciseSummary[] } | undefined)?.exercises ?? [];
        setExercises(list);
      })
      .catch((error: unknown) => {
        report('Could not list the exercises', error);
      });
  }, [client, connected, report]);

  // Open a terminal into the attack box once the lab is ready.
  const openTerminal = useCallback(() => {
    const { cols, rows } = terminalSize.current;
    terminal.current?.reset();
    client
      .request({ type: 'terminal.open', cols, rows }, 60_000)
      .then((result) => {
        const id = (result as { terminalId?: string } | undefined)?.terminalId;
        if (typeof id === 'string') {
          terminalId.current = id;
          setTerminalOpen(true);
          terminal.current?.focus();
        }
      })
      .catch((error: unknown) => {
        report('Could not open a terminal in the lab', error);
      });
  }, [client, report]);

  useEffect(() => {
    if (labPhase === 'ready' && terminalId.current === undefined) openTerminal();
    if (labPhase !== 'ready' && terminalId.current !== undefined) {
      terminalId.current = undefined;
      setTerminalOpen(false);
    }
  }, [labPhase, openTerminal]);

  const exercise = exercises[0];
  const startLab = () => {
    if (exercise === undefined) return;
    setLabBusy(true);
    client
      .request({ type: 'lab.start', exercise: exercise.id }, 600_000)
      .catch((error: unknown) => {
        report('The lab did not start', error);
      })
      .finally(() => {
        setLabBusy(false);
      });
  };
  const deleteLab = () => {
    setLabBusy(true);
    client
      .request({ type: 'lab.delete' }, 300_000)
      .then(() => {
        dispatch({ type: 'clear' });
        terminal.current?.reset();
      })
      .catch((error: unknown) => {
        report('The lab was not removed', error);
      })
      .finally(() => {
        setLabBusy(false);
      });
  };

  const send = (text: string) => {
    dispatch({ type: 'student', text });
    client.request({ type: 'chat.send', text }).catch((error: unknown) => {
      report('The message was not sent', error);
    });
    return true;
  };
  const stop = () => {
    client.request({ type: 'chat.stop' }).catch((error: unknown) => {
      if (!(error instanceof HostRequestError && error.code === 'busy')) {
        report('The agent did not stop', error);
      }
    });
  };
  const setWindow = (contextWindow: ContextWindow) => {
    client.request({ type: 'settings.update', contextWindow }).catch((error: unknown) => {
      report('The memory setting was not changed', error);
    });
  };
  // Send the student's answer to the agent's question; restore the card if it does not go through.
  const answer = (text: string) => {
    const current = ask;
    if (current === undefined) return true;
    setAsk(undefined);
    client
      .request({ type: 'ask.answer', id: current.id, answer: text })
      .catch((error: unknown) => {
        report('Your answer was not sent', error);
        setAsk((pending) => pending ?? current);
      });
    return true;
  };

  const signal = agentSignal(view);
  const agent = view.host?.agent;
  const agentPhase = agent?.phase;
  const working = agentPhase === 'running';
  const disabledReason = !connected
    ? 'The window is not connected to the Host.'
    : agentPhase !== 'idle' && agentPhase !== 'running'
      ? 'Start the lab first: the agent works only inside it.'
      : undefined;
  const [labWord, labTone] = LAB_WORDS[labPhase];
  const labError = view.host?.lab.error;
  const agentError = view.host?.agent.error;

  return (
    <div className={styles.app}>
      <header className={styles.top}>
        <img className={styles.wordmark} src={wordmark} alt="Lurad" />
        <div className={styles.lab}>
          <span className={styles.exercise}>{exercise?.title ?? 'Lab'}</span>
          <StatusBadge tone={labTone} subject="Lab">
            {labWord}
          </StatusBadge>
          {agent?.learnMode === true && (
            <StatusBadge tone="good" subject="Mode">
              Learn
            </StatusBadge>
          )}
        </div>
        <div className={styles.signal}>
          <AgentSignal state={signal.state} label={signal.label} />
        </div>
        {agent !== undefined && (
          <div className={styles.settings}>
            <ContextSlider
              value={agent.contextWindow}
              ceiling={agent.contextWindowCeiling}
              onChange={setWindow}
              disabled={!connected}
            />
          </div>
        )}
        <div className={styles.actions}>
          {labPhase === 'none' || labPhase === 'failed' ? (
            <Button
              variant="primary"
              size="sm"
              loading={labBusy}
              disabled={!connected || exercise === undefined}
              onClick={startLab}
            >
              Start lab
            </Button>
          ) : (
            <Button
              variant="danger"
              size="sm"
              loading={labBusy && labPhase !== 'starting'}
              disabled={!connected || labPhase === 'starting' || labPhase === 'deleting'}
              onClick={deleteLab}
            >
              Remove lab
            </Button>
          )}
        </div>
      </header>

      {(view.link.phase === 'failed' ||
        labError !== undefined ||
        agentError !== undefined ||
        problems.length > 0) && (
        <div className={styles.notices}>
          {view.link.phase === 'failed' && (
            <Notice tone="danger" title="The window has no Host">
              {view.link.error}
            </Notice>
          )}
          {labError !== undefined && (
            <Notice tone="danger" title="The lab failed">
              {labError}
            </Notice>
          )}
          {agentError !== undefined && (
            <Notice tone="danger" title="The agent failed">
              {agentError}
            </Notice>
          )}
          {problems.map((problem) => (
            <Notice
              key={problem.id}
              tone="warning"
              title={problem.title}
              onDismiss={() => {
                setProblems((list) => list.filter((item) => item.id !== problem.id));
              }}
            >
              {problem.detail}
            </Notice>
          ))}
        </div>
      )}

      <main className={styles.work}>
        <Split
          label="Agent and lab"
          panes={[
            {
              id: 'agent',
              label: 'Agent',
              defaultSize: 52,
              minSize: 30,
              content: (
                <Panel title="Agent" status={<AgentSignal state={signal.state} compact />}>
                  <Transcript
                    revision={view.revision}
                    empty={
                      labPhase === 'ready'
                        ? 'Ask the agent to work in your lab. Every command it runs happens there, and you see it here as it runs.'
                        : 'Start the lab, then ask the agent to work in it.'
                    }
                  >
                    {view.entries.map(renderEntry)}
                  </Transcript>
                  {ask !== undefined && (
                    <AskPrompt
                      question={ask.question}
                      onAnswer={answer}
                      disabled={!connected}
                      maxLength={HOST_LIMITS.askAnswer}
                    />
                  )}
                  <Composer
                    onSend={send}
                    onStop={stop}
                    working={working}
                    disabledReason={disabledReason}
                    maxLength={HOST_LIMITS.chatText}
                  />
                </Panel>
              ),
            },
            {
              id: 'lab',
              label: 'Lab terminal',
              defaultSize: 48,
              minSize: 25,
              content: (
                <Panel
                  title="Lab terminal"
                  tone="sunken"
                  status={
                    <StatusBadge tone={terminalOpen ? 'good' : 'quiet'} subject="Terminal">
                      {terminalOpen ? 'student@box' : 'closed'}
                    </StatusBadge>
                  }
                  actions={
                    labPhase === 'ready' && !terminalOpen ? (
                      <Button variant="ghost" size="sm" onClick={openTerminal}>
                        Reconnect
                      </Button>
                    ) : undefined
                  }
                >
                  <Terminal
                    ref={terminal}
                    label="Terminal in the lab's attack box"
                    onData={(data) => {
                      const id = terminalId.current;
                      if (id === undefined) return;
                      for (let at = 0; at < data.length; at += HOST_LIMITS.terminalInput) {
                        client.notify({
                          type: 'terminal.input',
                          terminalId: id,
                          data: data.slice(at, at + HOST_LIMITS.terminalInput),
                        });
                      }
                    }}
                    onResize={({ cols, rows }) => {
                      const size = {
                        cols: clamp(cols, HOST_LIMITS.terminalCols),
                        rows: clamp(rows, HOST_LIMITS.terminalRows),
                      };
                      terminalSize.current = size;
                      const id = terminalId.current;
                      if (id !== undefined)
                        client.notify({ type: 'terminal.resize', terminalId: id, ...size });
                    }}
                  />
                </Panel>
              ),
            },
          ]}
        />
      </main>
    </div>
  );
}
