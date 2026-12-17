/**
 * The lab terminal: xterm.js drawn in Lurad's tokens. Its shell runs inside the student's lab,
 * never on the laptop; this component only draws what arrives and reports keystrokes and size.
 *
 * xterm.js needs concrete colours, so the tokens are read from the page once and converted to
 * hex through a canvas (it does not parse every CSS colour syntax).
 */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import type { ITheme } from '@xterm/xterm';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

import styles from './terminal.module.css';

export interface TerminalHandle {
  /** Draw output; `written` runs once xterm.js has parsed it. */
  write(data: string, written?: () => void): void;
  reset(): void;
  focus(): void;
}

export interface TerminalProps {
  /** What the student typed (or pasted), to send to the lab. */
  readonly onData: (data: string) => void;
  /** The terminal's size in cells changed (also called once it is first laid out). */
  readonly onResize: (size: { cols: number; rows: number }) => void;
  readonly label: string;
}

function toHex(context: CanvasRenderingContext2D, value: string, fallback: string): string {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = fallback;
  context.fillStyle = value.trim();
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

/** Lurad's tokens as an xterm.js theme. */
export function terminalTheme(element: Element): ITheme {
  const style = getComputedStyle(element);
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return {};
  const token = (name: string) => toHex(context, style.getPropertyValue(name), 'transparent');
  return {
    background: token('--surface-sunken'),
    foreground: token('--foreground'),
    cursor: token('--signal'),
    cursorAccent: token('--surface-sunken'),
    selectionBackground: token('--border-strong'),
    black: token('--surface-muted'),
    brightBlack: token('--text-muted'),
    red: token('--danger'),
    brightRed: token('--tone-rose'),
    green: token('--success'),
    brightGreen: token('--tone-green'),
    yellow: token('--warning'),
    brightYellow: token('--tone-amber'),
    blue: token('--info'),
    brightBlue: token('--tone-sky'),
    magenta: token('--tone-orchid'),
    brightMagenta: token('--tone-violet'),
    cyan: token('--tone-teal'),
    brightCyan: token('--signal'),
    white: token('--text-secondary'),
    brightWhite: token('--foreground'),
  };
}

export const Terminal = forwardRef<TerminalHandle, TerminalProps>(function Terminal(
  { onData, onResize, label },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<XTerm | null>(null);
  // The latest callbacks, so the terminal is created once.
  const callbacks = useRef({ onData, onResize });
  callbacks.current = { onData, onResize };

  useImperativeHandle(ref, () => ({
    write(data, written) {
      terminal.current?.write(data, written);
    },
    reset() {
      terminal.current?.reset();
    },
    focus() {
      terminal.current?.focus();
    },
  }));

  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let disposed = false;
    const style = getComputedStyle(element);
    const xterm = new XTerm({
      allowProposedApi: false,
      convertEol: false,
      cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      cursorStyle: 'bar',
      fontFamily: style.getPropertyValue('--font-mono').trim() || 'monospace',
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: terminalTheme(element),
    });
    const fit = new FitAddon();
    xterm.loadAddon(fit);
    terminal.current = xterm;
    xterm.onData((data) => {
      callbacks.current.onData(data);
    });
    xterm.onResize(({ cols, rows }) => {
      callbacks.current.onResize({ cols, rows });
    });

    const refit = () => {
      if (disposed || element.clientWidth === 0 || element.clientHeight === 0) return;
      fit.fit();
    };
    const observer = new ResizeObserver(refit);

    // Measure cells with the mono face loaded, or the grid is sized for a fallback font.
    void document.fonts.load('13px "IBM Plex Mono"').finally(() => {
      if (disposed) return;
      xterm.open(element);
      xterm.textarea?.setAttribute('aria-label', label);
      refit();
      callbacks.current.onResize({ cols: xterm.cols, rows: xterm.rows });
      observer.observe(element);
    });

    return () => {
      disposed = true;
      observer.disconnect();
      terminal.current = null;
      xterm.dispose();
    };
  }, [label]);

  return <div ref={host} className={styles.terminal} />;
});
