/**
 * Two or more panes side by side with draggable dividers, on Arc's resizable panels (its
 * keyboard handling and divider motion). Sizes are percentages.
 */
import type { ReactNode } from 'react';

import { ResizablePanel, ResizablePanels } from '../../arc/resizable-panels/resizable-panels';
import styles from './split.module.css';

export interface SplitPane {
  readonly id: string;
  /** Names the pane for the divider's screen-reader label. */
  readonly label: string;
  readonly defaultSize: number;
  readonly minSize?: number | undefined;
  readonly content: ReactNode;
}

export interface SplitProps {
  readonly label: string;
  readonly panes: readonly SplitPane[];
}

export function Split({ label, panes }: SplitProps) {
  return (
    <ResizablePanels label={label} className={styles.split}>
      {panes.map((pane) => (
        <ResizablePanel
          key={pane.id}
          id={pane.id}
          label={pane.label}
          defaultSize={pane.defaultSize}
          {...(pane.minSize !== undefined ? { minSize: pane.minSize } : {})}
          className={styles.pane}
        >
          {pane.content}
        </ResizablePanel>
      ))}
    </ResizablePanels>
  );
}
