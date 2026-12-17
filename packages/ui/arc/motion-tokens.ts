/**
 * Copied from UIArc (https://uiarc.dev), registry item "arc-motion-tokens". Changed for Lurad.
 * MIT License. Copyright (c) 2026 Elia Kuratli. See packages/ui/arc/LICENSE.
 */
/**
 * Lurad's motion values in Arc's preset shape, so every copied Arc part moves the Lurad way.
 * They match the CSS motion tokens in packages/ui/src/tokens.css.
 */
export const motionTokens = {
  /** Interface motion stays under 200ms; exits are quicker than entries. `considered` is for the rare larger reveal. */
  duration: { instant: 0.08, fast: 0.12, exit: 0.11, standard: 0.18, considered: 0.32 },
  ease: {
    enter: [0.2, 0.9, 0.25, 1],
    exit: [0.6, 0, 0.9, 0.2],
    standard: [0.3, 0.85, 0.3, 1],
    /** For elements that move while already on screen. */
    inOut: [0.6, 0, 0.4, 1],
  },
  spring: {
    responsive: { type: "spring", stiffness: 600, damping: 50 },
    gentle: { type: "spring", stiffness: 380, damping: 39 },
    /** Presses, toggles and small indicators. Critically damped: settles fast, never overshoots. */
    snappy: { type: "spring", visualDuration: 0.16, bounce: 0 },
    /** Panels, height changes and layout shifts. */
    smooth: { type: "spring", visualDuration: 0.26, bounce: 0 },
    /** Shape morphs, shared highlights and width changes that follow new content. */
    morph: { type: "spring", visualDuration: 0.24, bounce: 0 },
  },
  /** Stagger steps in seconds. */
  stagger: { char: 0.012, word: 0.03, line: 0.06, item: 0.03 },
  /** Blur radii in px for text crossfades. */
  blur: { subtle: 1.5, soft: 3, text: 6 },
} as const;
