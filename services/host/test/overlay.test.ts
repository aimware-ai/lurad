import { CONTEXT_WINDOWS, DEFAULT_CONTEXT_WINDOW } from '@lurad/protocol';
import type { ContextWindow } from '@lurad/protocol';
import { describe, expect, it } from 'vitest';

import type { AgentProfile } from '../src/config.js';
import {
  ATTACK_BOX_NODE,
  buildOverlay,
  compactionConfig,
  MODEL_CONTEXT_WINDOW,
} from '../src/overlay.js';

const PROMPT_SECTIONS = [
  { name: 'lurad:identity', order: 0, text: 'You are Lurad.' },
  { name: 'lurad:safety', order: 20, text: 'Everything runs in the lab.' },
];

const make = (
  profile: AgentProfile,
  instructions?: string,
  scope?: string,
  contextWindow: ContextWindow = DEFAULT_CONTEXT_WINDOW,
  learnMode = false,
) =>
  buildOverlay({
    profile,
    contextWindow,
    learnMode,
    ssh: {
      dir: 'C:\\state\\labs\\lab-1',
      configFile: 'C:\\state\\labs\\lab-1\\config',
      identityFile: 'C:\\state\\labs\\lab-1\\client_ed25519',
      knownHostsFile: 'C:\\state\\labs\\lab-1\\known_hosts',
      dshKnownHostsFile: 'C:\\state\\labs\\lab-1\\known_hosts_dsh',
    },
    hostKeyFingerprint: 'SHA256:abc',
    workdir: '/home/student/work',
    sshCommand: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
    sshKeygenCommand: 'ssh-keygen',
    labPlugin: 'C:\\repo\\packages\\plugins\\dist\\lab.js',
    bridgePlugin: '/repo/packages/plugins/dist/bridge.js',
    instructionsPlugin: 'C:\\repo\\packages\\plugins\\dist\\instructions.js',
    promptPlugin: '/repo/packages/plugins/dist/prompt.js',
    scopePlugin: 'C:\\repo\\packages\\plugins\\dist\\scope.js',
    toolsPlugin: 'C:\\repo\\packages\\plugins\\dist\\tools.js',
    promptSections: PROMPT_SECTIONS,
    ...(instructions !== undefined ? { instructions } : {}),
    ...(scope !== undefined ? { scope } : {}),
  });

const overlay = make('lurad');
const inserted = overlay.flatMap((entry) => ('insert' in entry ? entry.insert : []));
const byId = (id: string) => inserted.find((entry) => entry.id === id);
const topConfig = (id: string) =>
  overlay.find((entry) => 'id' in entry && entry.id === id && 'config' in entry);

const withInstructions = make('lurad', 'AGENTS rules\n\nLURAD rules').flatMap((entry) =>
  'insert' in entry ? entry.insert : [],
);

const withScope = make('lurad', undefined, '# Authorised scope\n- web: ports 8080').flatMap(
  (entry) => ('insert' in entry ? entry.insert : []),
);

const baselineInserts = make('dsh-baseline').flatMap((entry) =>
  'insert' in entry ? entry.insert : [],
);

describe('buildOverlay', () => {
  it('turns off every shell that would run on this computer', () => {
    for (const id of ['persistent-bash', 'persistent-pwsh', 'terminal-bash', 'terminal-pwsh']) {
      expect(overlay).toContainEqual({ id, disabled: true });
    }
  });

  it('binds the agent to the lab through SSH with the pinned key', () => {
    expect(byId('exec-host-ssh')?.config).toEqual({
      handle: 'lab',
      displayName: 'Student lab',
      host: 'lab',
      configFile: 'C:/state/labs/lab-1/config',
      hostKeys: ['SHA256:abc'],
      knownHostsFile: 'C:/state/labs/lab-1/known_hosts_dsh',
      ssh: ['C:/Windows/System32/OpenSSH/ssh.exe'],
      sshKeygen: ['ssh-keygen'],
      node: ATTACK_BOX_NODE,
    });
    expect(byId('lurad-lab')).toEqual({
      id: 'lurad-lab',
      name: 'C:/repo/packages/plugins/dist/lab.js',
      config: {
        host: 'lab',
        cwd: '/home/student/work',
        independentTools: ['run_scan', 'submit_flag', 'read_spill'],
      },
    });
    expect(byId('lurad-bridge')?.config).toEqual({ out: 3, in: 4 });
  });

  it('keeps host switching at its default (off)', () => {
    expect(byId('tool-exec-host')).toEqual({
      id: 'tool-exec-host',
      name: '@deepseek-ai/dsh-tool-exec-host',
    });
  });

  it('is plain JSON', () => {
    expect(JSON.parse(JSON.stringify(overlay))).toEqual(overlay);
  });

  it('injects the Host-read instruction text for Lurad through lurad-instructions', () => {
    const entry = withInstructions.find((item) => item.id === 'lurad-instructions');
    expect(entry).toEqual({
      id: 'lurad-instructions',
      name: 'C:/repo/packages/plugins/dist/instructions.js',
      config: { text: 'AGENTS rules\n\nLURAD rules' },
    });
    const ids = withInstructions.map((item) => item.id);
    expect(ids.indexOf('lurad-instructions')).toBeLessThan(ids.indexOf('lurad-lab'));
    // Lurad never loads dsh's own instruction plugin.
    expect(withInstructions.some((item) => item.id === 'agent-instructions')).toBe(false);
  });

  it('adds no instruction plugin for Lurad when the lab has no instruction files', () => {
    expect(byId('lurad-instructions')).toBeUndefined();
    expect(byId('agent-instructions')).toBeUndefined();
  });

  it('injects the exercise scope for Lurad as policy, after the persona and before instructions', () => {
    const entry = withScope.find((item) => item.id === 'lurad-scope');
    expect(entry).toEqual({
      id: 'lurad-scope',
      name: 'C:/repo/packages/plugins/dist/scope.js',
      config: { text: '# Authorised scope\n- web: ports 8080' },
    });
    const ids = withScope.map((item) => item.id);
    expect(ids.indexOf('lurad-prompt')).toBeLessThan(ids.indexOf('lurad-scope'));
    expect(ids.indexOf('lurad-scope')).toBeLessThan(ids.indexOf('lurad-lab'));
  });

  it('adds no scope plugin for Lurad when the exercise sets no scope', () => {
    expect(byId('lurad-scope')).toBeUndefined();
  });

  it('never gives the baseline a scope plugin', () => {
    const baselineWithScope = make(
      'dsh-baseline',
      undefined,
      '# Authorised scope\n- web: ports 8080',
    );
    expect(
      baselineWithScope.some(
        (entry) => 'insert' in entry && entry.insert.some((i) => i.id === 'lurad-scope'),
      ),
    ).toBe(false);
  });

  it("inserts Lurad's toolset after the bridge and lists its tools as independent", () => {
    expect(byId('lurad-tools')).toEqual({
      id: 'lurad-tools',
      name: 'C:/repo/packages/plugins/dist/tools.js',
    });
    const ids = inserted.map((entry) => entry.id);
    // lurad-tools injects luradBridge, which lurad-bridge provides, so it comes after the bridge.
    expect(ids.indexOf('lurad-bridge')).toBeLessThan(ids.indexOf('lurad-tools'));
    // lurad-lab's guard admits the independent tools only because they are listed.
    expect(byId('lurad-lab')?.config?.independentTools).toEqual([
      'run_scan',
      'submit_flag',
      'read_spill',
    ]);
  });

  it('gives the baseline no toolset and no independent-tool allowance', () => {
    expect(baselineInserts.some((entry) => entry.id === 'lurad-tools')).toBe(false);
    const baselineLab = baselineInserts.find((entry) => entry.id === 'lurad-lab');
    expect(baselineLab?.config).toEqual({ host: 'lab', cwd: '/home/student/work' });
    expect(baselineLab?.config?.independentTools).toBeUndefined();
  });

  it('gives the baseline dsh its own AGENTS.md/CLAUDE.md loader instead', () => {
    const baselineById = (id: string) => baselineInserts.find((entry) => entry.id === id);
    expect(baselineById('agent-instructions')).toEqual({
      id: 'agent-instructions',
      name: '@deepseek-ai/dsh-agent-instructions',
      config: { maxBytes: 65_536 },
    });
    // Both profiles keep the same lab-safety transport.
    expect(baselineById('exec-host-ssh')?.config).toEqual(byId('exec-host-ssh')?.config);
    expect(baselineById('lurad-bridge')).toEqual(byId('lurad-bridge'));
  });

  it("registers Lurad's prompt sections and blanks dsh's default persona for Lurad", () => {
    expect(byId('lurad-prompt')).toEqual({
      id: 'lurad-prompt',
      name: '/repo/packages/plugins/dist/prompt.js',
      config: { sections: PROMPT_SECTIONS },
    });
    expect(topConfig('system-prompt')).toEqual({
      id: 'system-prompt',
      config: { personaPrefix: '' },
    });
    // The prompt sits before instruction files and the lab-binding plugin.
    const ids = inserted.map((entry) => entry.id);
    expect(ids.indexOf('lurad-prompt')).toBeLessThan(ids.indexOf('lurad-lab'));
  });

  it('leaves dsh its own persona for the baseline (no lurad-prompt, no persona patch)', () => {
    expect(baselineInserts.some((entry) => entry.id === 'lurad-prompt')).toBe(false);
    expect(
      make('dsh-baseline').some((entry) => 'id' in entry && entry.id === 'system-prompt'),
    ).toBe(false);
  });
});

describe('buildOverlay learn mode', () => {
  const learn = make('lurad', undefined, undefined, DEFAULT_CONTEXT_WINDOW, true);
  const learnInserts = learn.flatMap((entry) => ('insert' in entry ? entry.insert : []));
  const learnById = (id: string) => learnInserts.find((entry) => entry.id === id);

  it('gives lurad-tools the learn-mode config so it registers ask_student', () => {
    expect(learnById('lurad-tools')).toEqual({
      id: 'lurad-tools',
      name: 'C:/repo/packages/plugins/dist/tools.js',
      config: { learnMode: true },
    });
  });

  it('lists ask_student as an independent tool only in learn mode', () => {
    expect(learnById('lurad-lab')?.config?.independentTools).toEqual([
      'run_scan',
      'submit_flag',
      'read_spill',
      'ask_student',
    ]);
  });

  it('leaves the toolset insert byte-identical when learn mode is off', () => {
    expect(byId('lurad-tools')).toEqual({
      id: 'lurad-tools',
      name: 'C:/repo/packages/plugins/dist/tools.js',
    });
    expect(byId('lurad-lab')?.config?.independentTools).toEqual([
      'run_scan',
      'submit_flag',
      'read_spill',
    ]);
  });

  it('never gives the baseline ask_student, even nominally in learn mode', () => {
    const baselineLearn = make('dsh-baseline', undefined, undefined, DEFAULT_CONTEXT_WINDOW, true);
    const baselineLab = baselineLearn
      .flatMap((entry) => ('insert' in entry ? entry.insert : []))
      .find((entry) => entry.id === 'lurad-lab');
    expect(baselineLab?.config?.independentTools).toBeUndefined();
  });
});

describe('compactionConfig', () => {
  it('starts compaction near 80% of each working window and keeps ~16% verbatim', () => {
    // thresholdRatio is a fraction of the model window, so window × ratio = 0.8 × working window.
    expect(compactionConfig(262_144)).toEqual({ thresholdRatio: 0.2, retainTokens: 41_943 });
    expect(compactionConfig(524_288)).toEqual({ thresholdRatio: 0.4, retainTokens: 83_886 });
    expect(compactionConfig(786_432)).toEqual({ thresholdRatio: 0.6, retainTokens: 125_829 });
  });

  it('puts the trigger at 80% of the chosen window against the model capacity', () => {
    for (const window of CONTEXT_WINDOWS) {
      const { thresholdRatio } = compactionConfig(window);
      expect(Math.round(thresholdRatio * MODEL_CONTEXT_WINDOW)).toBe(Math.round(0.8 * window));
    }
  });
});

describe('buildOverlay compression slider', () => {
  it('inserts the tool-result pruner and patches compaction-basic for the chosen window', () => {
    const overlay512 = make('lurad');
    const inserts512 = overlay512.flatMap((entry) => ('insert' in entry ? entry.insert : []));
    expect(inserts512.find((entry) => entry.id === 'compaction-tool-result-pruner')).toEqual({
      id: 'compaction-tool-result-pruner',
      name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
    });
    expect(overlay512.find((entry) => 'id' in entry && entry.id === 'compaction-basic')).toEqual({
      id: 'compaction-basic',
      config: { thresholdRatio: 0.4, retainTokens: 83_886 },
    });
  });

  it('uses the given working window in the compaction patch', () => {
    const overlay256 = make('lurad', undefined, undefined, 262_144);
    expect(overlay256.find((entry) => 'id' in entry && entry.id === 'compaction-basic')).toEqual({
      id: 'compaction-basic',
      config: { thresholdRatio: 0.2, retainTokens: 41_943 },
    });
  });

  it('leaves the baseline stock dsh compaction (no pruner, no patch)', () => {
    const baseline = make('dsh-baseline');
    expect(
      baseline.some(
        (entry) =>
          'insert' in entry && entry.insert.some((i) => i.id === 'compaction-tool-result-pruner'),
      ),
    ).toBe(false);
    expect(baseline.some((entry) => 'id' in entry && entry.id === 'compaction-basic')).toBe(false);
  });
});
