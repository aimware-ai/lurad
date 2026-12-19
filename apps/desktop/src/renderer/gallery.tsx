/**
 * Every Lurad component in its states, one `[data-snapshot]` frame each, for the visual
 * snapshot tests (test/visual). Loaded only by an unpackaged build started with
 * LURAD_GALLERY=1; it starts no Host and needs no bridge.
 *
 * Motion is frozen (reduced motion and paused animations) so each frame is deterministic.
 */
import '@lurad/ui/styles.css';

import { StrictMode, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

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
import type { AgentSignalState, TerminalHandle } from '@lurad/ui';

import styles from './gallery.module.css';

function Frame({ name, width, children }: { name: string; width?: number; children: ReactNode }) {
  return (
    <section
      className={styles.frame}
      data-snapshot={name}
      style={width !== undefined ? { width } : undefined}
    >
      {children}
    </section>
  );
}

const SIGNALS: readonly AgentSignalState[] = [
  'offline',
  'idle',
  'thinking',
  'running',
  'waiting',
  'done',
  'failed',
];

const SCAN_OUTPUT = `Starting Nmap 7.95 ( https://nmap.org )
Nmap scan report for target (172.30.0.3)
Host is up (0.000060s latency).
Not shown: 100 closed tcp ports (conn-refused)
PORT     STATE SERVICE
8080/tcp open  http-proxy

Nmap done: 1 IP address (1 host up) scanned in 0.05 seconds`;

function TerminalSample() {
  const ref = useRef<TerminalHandle>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      ref.current?.write(
        '\x1b[38;5;79mstudent@box\x1b[0m:\x1b[38;5;111m~/work\x1b[0m$ nmap -sT -Pn -p 8000-8100 target\r\n' +
          SCAN_OUTPUT.replaceAll('\n', '\r\n') +
          '\r\n\x1b[38;5;79mstudent@box\x1b[0m:\x1b[38;5;111m~/work\x1b[0m$ ',
        () => {
          document.querySelector('[data-snapshot="terminal"]')?.setAttribute('data-ready', '');
        },
      );
    }, 50);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <Terminal
      ref={ref}
      label="Sample terminal"
      onData={() => undefined}
      onResize={() => undefined}
    />
  );
}

function Gallery() {
  return (
    <main className={styles.gallery}>
      <Frame name="agent-signal">
        <div className={styles.column}>
          {SIGNALS.map((state) => (
            <AgentSignal key={state} state={state} />
          ))}
          <AgentSignal state="running" label="Running bash" />
        </div>
      </Frame>

      <Frame name="button">
        <div className={styles.row}>
          <Button variant="signal">Send</Button>
          <Button variant="primary">Start lab</Button>
          <Button variant="secondary">Reconnect</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="danger">Remove lab</Button>
        </div>
        <div className={styles.row}>
          <Button variant="primary" size="sm" loading>
            Start lab
          </Button>
          <Button variant="secondary" size="sm" disabled>
            Disabled
          </Button>
          <Button variant="danger" size="sm" disabled>
            Remove lab
          </Button>
        </div>
      </Frame>

      <Frame name="status-badge">
        <div className={styles.row}>
          <StatusBadge tone="quiet">No lab</StatusBadge>
          <StatusBadge tone="busy">Starting</StatusBadge>
          <StatusBadge tone="good">Ready</StatusBadge>
          <StatusBadge tone="warn">Degraded</StatusBadge>
          <StatusBadge tone="bad">Failed</StatusBadge>
        </div>
      </Frame>

      <Frame name="context-slider" width={320}>
        <div className={styles.column}>
          {/* Full range: all three stops open. */}
          <ContextSlider value={524_288} ceiling={786_432} onChange={() => undefined} />
          {/* Instructor caps the lab at 512K: 768K is locked. */}
          <ContextSlider value={524_288} ceiling={524_288} onChange={() => undefined} />
          {/* Capped at the smallest window: the slider is inert. */}
          <ContextSlider value={262_144} ceiling={262_144} onChange={() => undefined} />
          {/* The window is unset while the Host is away. */}
          <ContextSlider value={786_432} ceiling={786_432} onChange={() => undefined} disabled />
        </div>
      </Frame>

      <Frame name="notice" width={520}>
        <div className={styles.column}>
          <Notice tone="info" title="You stopped the agent" />
          <Notice
            tone="warning"
            title="Could not open a terminal in the lab"
            onDismiss={() => undefined}
          >
            The lab is being changed; wait for it to finish.
          </Notice>
          <Notice tone="danger" title="The window has no Host">
            The Host stopped (exit code 1).
          </Notice>
        </div>
      </Frame>

      <Frame name="composer" width={560}>
        <div className={styles.column}>
          <Composer onSend={() => true} onStop={() => undefined} working={false} maxLength={1000} />
          <Composer onSend={() => true} onStop={() => undefined} working maxLength={1000} />
          <Composer
            onSend={() => true}
            onStop={() => undefined}
            working={false}
            maxLength={1000}
            disabledReason="Start the lab first: the agent works only inside it."
          />
        </div>
      </Frame>

      <Frame name="transcript" width={640}>
        <div className={styles.tall}>
          <Transcript revision={1}>
            <Message
              from="student"
              text="Please scan the target for open ports between 8000 and 8100."
            />
            <Reasoning
              text="The lab has one target. A TCP connect scan of that range is enough."
              streaming={false}
            />
            <Reasoning text="Checking the scope first" streaming />
            <ToolRun
              tool="bash"
              summary="Scan ports 8000-8100 on the target"
              input="nmap -sT -Pn -p 8000-8100 target"
              state="done"
              output={SCAN_OUTPUT}
            />
            <ToolRun tool="bash" summary="Wait a while" input="sleep 120" state="running" />
            <ToolRun
              tool="bash"
              input="cat /etc/shadow"
              state="failed"
              output="cat: /etc/shadow: Permission denied"
            />
            <ToolRun tool="bash" input="sleep 120" state="stopped" />
            <Message from="agent" text="The scan is done: 8080/tcp is open (http-proxy)." />
            <Message from="agent" text="Looking at the service on 8080" streaming />
          </Transcript>
        </div>
      </Frame>

      <Frame name="transcript-empty" width={480}>
        <div className={styles.short}>
          <Transcript revision={0} empty="Start the lab, then ask the agent to work in it.">
            {null}
          </Transcript>
        </div>
      </Frame>

      <Frame name="panel" width={560}>
        <div className={styles.short}>
          <Panel
            title="Lab terminal"
            tone="sunken"
            status={<StatusBadge tone="good">student@box</StatusBadge>}
            actions={
              <Button variant="ghost" size="sm">
                Reconnect
              </Button>
            }
          >
            <p className={styles.body}>Panel body</p>
          </Panel>
        </div>
      </Frame>

      <Frame name="split" width={720}>
        <div className={styles.short}>
          <Split
            label="Sample split"
            panes={[
              {
                id: 'left',
                label: 'Left',
                defaultSize: 50,
                content: <Panel title="Agent">{null}</Panel>,
              },
              {
                id: 'right',
                label: 'Right',
                defaultSize: 50,
                content: (
                  <Panel title="Lab terminal" tone="sunken">
                    {null}
                  </Panel>
                ),
              },
            ]}
          />
        </div>
      </Frame>

      <Frame name="terminal" width={720}>
        <div className={styles.terminal}>
          <TerminalSample />
        </div>
      </Frame>

      {/* Kept last on purpose: a new frame bumps the sub-pixel position of every frame
          below it, which shifts text antialiasing and breaks their snapshots. */}
      <Frame name="ask-prompt" width={520}>
        <div className={styles.column}>
          <AskPrompt
            question="Before we exploit this, which port did your scan show open, and what service is behind it?"
            onAnswer={() => true}
            maxLength={1000}
          />
          <AskPrompt
            question="You have the hash. What tool would you reach for first to crack it?"
            onAnswer={() => true}
            maxLength={1000}
            disabled
          />
        </div>
      </Frame>
    </main>
  );
}

const root = document.getElementById('root');
if (root === null) throw new Error('the page has no #root');
createRoot(root).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
