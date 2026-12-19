/**
 * Lurad's profile overlay for the DeepSeek Harness (`dsh --profile sdk-minimal --patch <file>`).
 *
 * `sdk-minimal` is dsh's smallest complete SDK runtime. The overlay changes it so the agent has
 * exactly one machine, the student's lab:
 *
 * - it turns off every shell that would run on this computer (persistent and terminal bash and
 *   PowerShell);
 * - it adds the bash tool, file search and file editing, which run on whichever machine the
 *   session is bound to, and dsh's SSH execution host for the lab;
 * - it adds `lurad-lab`, which binds every agent to the lab and refuses any call that would run
 *   elsewhere, and `lurad-bridge`, the Host's live-stream and stop channel;
 * - host switching stays off (`tool-exec-host` default), so the model cannot move off the lab.
 *
 * This base is shared by both agent profiles, so the transport the Host and the eval runner drive
 * is identical for each. The profile decides how instruction files are loaded and what else sits
 * on top:
 *
 * - `dsh-baseline` (the Phase 3 eval baseline, decision 0008) keeps dsh's own host-aware
 *   `agent-instructions` (`AGENTS.md`/`CLAUDE.md`) and gets none of Lurad's prompts, tools or
 *   context handling.
 * - `lurad` is the Host as shipped: it replaces dsh's default persona with Lurad's own named
 *   system-prompt sections (`lurad-prompt`, text from `@lurad/prompts`); dsh's loader reads the
 *   agent's local working directory, which in Lurad is not the lab (decision 0005), so instead the
 *   Host reads `AGENTS.md` then `LURAD.md` from the lab itself and injects the merged text through
 *   `lurad-instructions` (LURAD.md wins). Lurad's other Phase 3 features layer onto the base here.
 *
 * sdk-minimal carries no web tools, so neither profile can reach the internet from the lab.
 *
 * The file is JSON, which YAML reads as-is, so no value needs YAML quoting.
 */
import { LURAD_TOOL_NAMES, TEACH_TOOL_NAMES } from '@lurad/plugins/tools';
import type { ContextWindow } from '@lurad/protocol';

import type { AgentProfile } from './config.js';
import type { LabSshFiles } from './ssh-files.js';
import { LAB_HOST_ALIAS } from './ssh-files.js';

export interface OverlayOptions {
  /** Which agent to build the overlay for. */
  readonly profile: AgentProfile;
  readonly ssh: LabSshFiles;
  /** The lab's pinned host key, `SHA256:...`. */
  readonly hostKeyFingerprint: string;
  /** The student's workspace inside the attack box. */
  readonly workdir: string;
  /** `ssh` and `ssh-keygen` executables (no options). */
  readonly sshCommand: string;
  readonly sshKeygenCommand: string;
  /** Absolute paths of the built Lurad plugins. */
  readonly labPlugin: string;
  readonly bridgePlugin: string;
  readonly instructionsPlugin: string;
  readonly promptPlugin: string;
  readonly scopePlugin: string;
  readonly toolsPlugin: string;
  /**
   * The student's working window in tokens (one of the 256K/512K/768K stops), for the `lurad`
   * profile. The overlay sets compaction to start near 80% of it (decision 0012). The baseline
   * ignores it and keeps stock dsh compaction.
   */
  readonly contextWindow: ContextWindow;
  /**
   * The course's Learn mode, for the `lurad` profile (decision 0013). When on, the overlay gives
   * `lurad-tools` the `ask_student` tool and lists it in `lurad-lab`'s `independentTools`; the
   * teaching prompt section is passed in through {@link promptSections}. The baseline ignores it.
   */
  readonly learnMode: boolean;
  /**
   * The merged `AGENTS.md`/`LURAD.md` text the Host read from the lab, for the `lurad` profile.
   * Omitted when no instruction file is present; the baseline ignores it.
   */
  readonly instructions?: string;
  /**
   * The exercise's authorised scope, rendered as course-policy text, for the `lurad` profile.
   * Omitted when the exercise sets no scope; the baseline ignores it.
   */
  readonly scope?: string;
  /**
   * Lurad's own system-prompt sections (from `@lurad/prompts`), for the `lurad` profile. When set,
   * the overlay blanks dsh's default persona and registers these through `lurad-prompt`. The
   * baseline ignores it and keeps dsh's persona.
   */
  readonly promptSections?: readonly {
    readonly name: string;
    readonly order: number;
    readonly text: string;
  }[];
  /** Node inside the attack box; pinned so dsh never tries to download one into an offline lab. */
  readonly labNode?: string;
}

/**
 * The baseline's instruction loader: dsh's own host-aware `agent-instructions` with its default
 * candidates (`AGENTS.md`/`CLAUDE.md`) and a 64 KiB cap. This is plain dsh's behaviour; the
 * `lurad` profile replaces it with `lurad-instructions` fed by the Host's own lab read.
 */
const AGENT_INSTRUCTIONS = '@deepseek-ai/dsh-agent-instructions';

function baselineInstructions(): {
  readonly id: string;
  readonly name: string;
  readonly config: Readonly<Record<string, unknown>>;
} {
  return { id: 'agent-instructions', name: AGENT_INSTRUCTIONS, config: { maxBytes: 65_536 } };
}

/** The attack-box image's Node (labs/images/attack-box). */
export const ATTACK_BOX_NODE = '/usr/local/bin/node';

/**
 * `deepseek-flash`'s declared context window in tokens, from dsh's own catalog
 * (`DEFAULT_MODELS` in `llm-deepseek`). `compaction-basic`'s trigger is `window × thresholdRatio`,
 * so to start compression near 80% of a working window we set the ratio against this capacity
 * (decision 0012). Keep in step with the vendored dsh if its catalog changes.
 */
export const MODEL_CONTEXT_WINDOW = 1_048_576;

/** dsh's tool-output trimmer (spec step 1); not in `sdk-minimal`, so Lurad inserts it. */
const TOOL_RESULT_PRUNER = '@deepseek-ai/dsh-compaction-tool-result-pruner';

/**
 * The compaction patch for a working window: start trimming/summarising near 80% of it, and keep the
 * newest ~16% of it verbatim. The ratio is against the model's real capacity (see
 * {@link MODEL_CONTEXT_WINDOW}); `retainTokens` is absolute, which suppresses `compaction-basic`'s
 * `retainRatio` default so the two never conflict (decision 0012).
 */
export function compactionConfig(contextWindow: ContextWindow): {
  readonly thresholdRatio: number;
  readonly retainTokens: number;
} {
  return {
    // Round to 6 places so the ratio is a clean, stable number (0.2 / 0.4 / 0.6) rather than a
    // float with trailing error, keeping the overlay byte-identical across runs.
    thresholdRatio: Math.round((0.8 * contextWindow * 1e6) / MODEL_CONTEXT_WINDOW) / 1e6,
    retainTokens: Math.round(0.16 * contextWindow),
  };
}

/** Forward slashes: dsh and OpenSSH accept them on Windows too, and they need no escaping. */
const slash = (path: string) => path.replaceAll('\\', '/');

export type OverlayEntry =
  | { readonly id: string; readonly disabled: true }
  | { readonly id: string; readonly config: Readonly<Record<string, unknown>> }
  | {
      readonly insert: readonly {
        readonly id: string;
        readonly name: string;
        readonly config?: Readonly<Record<string, unknown>>;
      }[];
    };

export function buildOverlay(options: OverlayOptions): OverlayEntry[] {
  const inserts: {
    readonly id: string;
    readonly name: string;
    readonly config?: Readonly<Record<string, unknown>>;
  }[] = [
    { id: 'shell-env', name: '@deepseek-ai/dsh-shell-env' },
    { id: 'bash-local', name: '@deepseek-ai/dsh-bash-local' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
    {
      id: 'tool-fs-search',
      name: '@deepseek-ai/dsh-tool-fs-search',
      config: { sampleOverCapGlobResults: false },
    },
    { id: 'exec-host', name: '@deepseek-ai/dsh-exec-host' },
    {
      id: 'exec-host-ssh',
      name: '@deepseek-ai/dsh-exec-host-ssh',
      config: {
        handle: LAB_HOST_ALIAS,
        displayName: 'Student lab',
        host: LAB_HOST_ALIAS,
        configFile: slash(options.ssh.configFile),
        hostKeys: [options.hostKeyFingerprint],
        knownHostsFile: slash(options.ssh.dshKnownHostsFile),
        ssh: [slash(options.sshCommand)],
        sshKeygen: [slash(options.sshKeygenCommand)],
        node: options.labNode ?? ATTACK_BOX_NODE,
      },
    },
    { id: 'tool-exec-host', name: '@deepseek-ai/dsh-tool-exec-host' },
  ];

  // Lurad replaces dsh's persona with its own named sections (lurad-prompt); the baseline keeps
  // dsh's persona. The persona blanking itself is a top-level config patch, applied below.
  if (options.profile === 'lurad' && options.promptSections !== undefined) {
    inserts.push({
      id: 'lurad-prompt',
      name: slash(options.promptPlugin),
      config: { sections: options.promptSections },
    });
  }

  // Lurad injects the exercise's authorised scope as course policy, right after the persona and
  // before the instruction files (the blueprint's request order). The baseline is told no scope.
  if (options.profile === 'lurad' && options.scope !== undefined) {
    inserts.push({
      id: 'lurad-scope',
      name: slash(options.scopePlugin),
      config: { text: options.scope },
    });
  }

  // The baseline keeps dsh's own loader. Lurad injects the text the Host read from the lab through
  // lurad-instructions; when no instruction file is present the Host omits it and nothing is added.
  if (options.profile === 'dsh-baseline') {
    inserts.push(baselineInstructions());
  } else if (options.instructions !== undefined) {
    inserts.push({
      id: 'lurad-instructions',
      name: slash(options.instructionsPlugin),
      config: { text: options.instructions },
    });
  }

  // Lurad's lab tools (run_scan, submit_flag) are `independent`, which lurad-lab's guard denies
  // unless the names are listed. Only the lurad profile registers them, so only it allows them; the
  // baseline keeps an empty list, so its guard is unchanged. Learn mode adds ask_student (decision
  // 0013), so it is listed only then.
  const labConfig: Record<string, unknown> = { host: LAB_HOST_ALIAS, cwd: options.workdir };
  if (options.profile === 'lurad') {
    labConfig.independentTools = options.learnMode
      ? [...LURAD_TOOL_NAMES, ...TEACH_TOOL_NAMES]
      : [...LURAD_TOOL_NAMES];
  }
  inserts.push(
    {
      id: 'lurad-lab',
      name: slash(options.labPlugin),
      config: labConfig,
    },
    {
      id: 'lurad-bridge',
      name: slash(options.bridgePlugin),
      config: { out: 3, in: 4 },
    },
  );

  // Lurad's toolset forwards its lab tools to the Host over lurad-bridge (decision 0011). It injects
  // `luradBridge`, so it is inserted after the bridge. The baseline gets no Lurad tools. In Learn
  // mode it also registers ask_student (decision 0013); off, the insert is byte-identical to before.
  if (options.profile === 'lurad') {
    inserts.push({
      id: 'lurad-tools',
      name: slash(options.toolsPlugin),
      ...(options.learnMode ? { config: { learnMode: true } } : {}),
    });
  }

  // Lurad's compression slider: insert dsh's tool-output trimmer (spec step 1; sdk-minimal omits it)
  // so it runs before compaction-basic summarises (step 2). The baseline keeps stock dsh compaction.
  if (options.profile === 'lurad') {
    inserts.push({ id: 'compaction-tool-result-pruner', name: TOOL_RESULT_PRUNER });
  }

  const entries: OverlayEntry[] = [
    { id: 'persistent-bash', disabled: true },
    { id: 'persistent-pwsh', disabled: true },
    { id: 'terminal-bash', disabled: true },
    { id: 'terminal-pwsh', disabled: true },
    { id: 'tool-fs', config: { read: true, readImage: false, write: true, edit: true } },
  ];
  // Lurad owns the persona through lurad-prompt, so blank dsh's default prefix; the baseline keeps
  // it ("You are a helpful software engineer assistant.").
  if (options.profile === 'lurad' && options.promptSections !== undefined) {
    entries.push({ id: 'system-prompt', config: { personaPrefix: '' } });
  }
  // Start compaction near 80% of the chosen working window (decision 0012). compaction-basic takes no
  // config in sdk-minimal, so this partial patch only adds the two fields; the rest keep dsh defaults.
  if (options.profile === 'lurad') {
    entries.push({ id: 'compaction-basic', config: compactionConfig(options.contextWindow) });
  }
  entries.push({ insert: inserts });
  return entries;
}
