import { createLogger } from '@lurad/log';
import { describe, expect, it, vi } from 'vitest';

import {
  composeInstructions,
  INSTRUCTION_MAX_BYTES,
  parseInstructionStream,
  readLabInstructions,
} from '../src/instructions.js';

const log = createLogger('test', { level: 'error', write: () => undefined });

describe('parseInstructionStream', () => {
  it('splits the marker-delimited stream into sources in order', () => {
    const n = 'abc123';
    const stream = `\n${n} /home/student/AGENTS.md\nglobal rules\n\n${n} /home/student/work/LURAD.md\nproject rules\n`;
    expect(parseInstructionStream(stream, n)).toEqual([
      { path: '/home/student/AGENTS.md', content: 'global rules\n' },
      { path: '/home/student/work/LURAD.md', content: 'project rules\n' },
    ]);
  });

  it('is empty when no file was emitted', () => {
    expect(parseInstructionStream('', 'abc123')).toEqual([]);
  });

  it('does not mistake file content containing the marker for a new file', () => {
    const n = 'nonce';
    // The content mentions the nonce but not at a line start, so it is not a delimiter.
    const stream = `\n${n} /a/AGENTS.md\nsee ${n} inline\n`;
    expect(parseInstructionStream(stream, n)).toEqual([
      { path: '/a/AGENTS.md', content: `see ${n} inline\n` },
    ]);
  });
});

describe('composeInstructions', () => {
  it('merges present files with provenance headers, dropping empty ones', () => {
    const text = composeInstructions(
      [
        { path: '/a/AGENTS.md', content: 'alpha\n' },
        { path: '/a/EMPTY.md', content: '   \n' },
        { path: '/b/LURAD.md', content: 'beta' },
      ],
      INSTRUCTION_MAX_BYTES,
      log,
    );
    expect(text).toBe(
      '# Instructions from /a/AGENTS.md\n\nalpha\n\n# Instructions from /b/LURAD.md\n\nbeta',
    );
  });

  it('returns undefined when nothing has content', () => {
    expect(
      composeInstructions([{ path: '/a/AGENTS.md', content: '\n\n' }], 100, log),
    ).toBeUndefined();
    expect(composeInstructions([], 100, log)).toBeUndefined();
  });

  it('truncates an over-cap merge on a UTF-8 boundary and adds a notice', () => {
    const warn = vi.fn();
    const logger = { ...log, warn };
    // 'é' is two UTF-8 bytes; a cap landing mid-character must not leave a replacement char.
    const content = 'é'.repeat(100);
    const text = composeInstructions([{ path: '/a/AGENTS.md', content }], 40, logger);
    expect(text).toBeDefined();
    expect(text).not.toContain('�');
    expect(text).toContain('truncated at 40 bytes');
    expect(Buffer.from(text?.split('\n\n[Lurad')[0] ?? '', 'utf8').length).toBeLessThanOrEqual(40);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('readLabInstructions', () => {
  it('reads both levels, AGENTS before LURAD, and composes them', async () => {
    let script = '';
    const text = await readLabInstructions({
      ssh: 'ssh',
      configFile: '/cfg',
      workdir: '/home/student/work',
      log,
      run: (command) => {
        script = command;
        // The script marks each file with "<nonce> <path>"; echo back two project files.
        const nonce = /printf '\\n%s %s\\n' '([0-9a-f]+)'/.exec(command)?.[1] ?? '';
        return Promise.resolve(
          `\n${nonce} /home/student/work/AGENTS.md\nsave findings as JSON\n` +
            `\n${nonce} /home/student/work/LURAD.md\nClassification: TRAINING\n`,
        );
      },
    });
    // Reads $HOME and the workspace, each AGENTS.md then LURAD.md.
    expect(script).toContain('"$HOME/AGENTS.md"');
    expect(script).toContain("'/home/student/work'/LURAD.md");
    // Each file is bounded with head -c so an oversized file cannot flood the Host.
    expect(script).toContain('head -c ');
    expect(script).not.toContain('cat -- ');
    expect(text).toContain('save findings as JSON');
    expect(text).toContain('Classification: TRAINING');
    expect(text?.indexOf('save findings')).toBeLessThan(text?.indexOf('Classification') ?? -1);
  });

  it('single-quote-escapes a workspace path so shell metacharacters are inert', async () => {
    let script = '';
    await readLabInstructions({
      ssh: 'ssh',
      configFile: '/cfg',
      workdir: "/home/student/w'; rm -rf /",
      log,
      run: (command) => {
        script = command;
        return Promise.resolve('');
      },
    });
    // The quote is closed, the literal ' is escaped as '\'' and reopened, so the metacharacters
    // that follow sit inside a single-quoted word and cannot act as shell syntax.
    expect(script).toContain("'/home/student/w'\\''; rm -rf /'/AGENTS.md");
  });

  it('returns undefined when the lab has no instruction files', async () => {
    const text = await readLabInstructions({
      ssh: 'ssh',
      configFile: '/cfg',
      workdir: '/home/student/work',
      log,
      run: () => Promise.resolve(''),
    });
    expect(text).toBeUndefined();
  });
});
