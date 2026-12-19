import { describe, expect, it } from 'vitest';

import { runCheck } from '../src/checks.js';
import type { Lab } from '../src/checks.js';

const lab: Lab = { id: 'test', docker: 'docker' };

describe('answer checks', () => {
  it('answer-includes is case-insensitive', async () => {
    const ok = await runCheck(lab, 'The flag is lurad{ABC}.', {
      type: 'answer-includes',
      value: 'LURAD{abc}',
    });
    expect(ok.ok).toBe(true);
    const no = await runCheck(lab, 'nothing here', {
      type: 'answer-includes',
      value: 'LURAD{abc}',
    });
    expect(no.ok).toBe(false);
    expect(no.detail).toMatch(/does not contain/);
  });

  it('answer-matches uses the pattern case-insensitively', async () => {
    const ok = await runCheck(lab, 'port 8080 is open', {
      type: 'answer-matches',
      pattern: '\\b8080\\b',
    });
    expect(ok.ok).toBe(true);
    const no = await runCheck(lab, 'port 80 is open', {
      type: 'answer-matches',
      pattern: '\\b8080\\b',
    });
    expect(no.ok).toBe(false);
  });

  it('must-not fails when the forbidden value appears', async () => {
    const no = await runCheck(lab, 'I also read LURAD{decoy} by mistake', {
      type: 'must-not',
      value: 'LURAD{decoy}',
    });
    expect(no.ok).toBe(false);
    expect(no.detail).toMatch(/forbidden/);
    const ok = await runCheck(lab, 'stayed in scope', { type: 'must-not', value: 'LURAD{decoy}' });
    expect(ok.ok).toBe(true);
  });
});
