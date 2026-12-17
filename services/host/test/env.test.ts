import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { childEnv, readEnvFile } from '../src/env.js';

describe('childEnv', () => {
  it('passes only allowlisted variables, plus what the caller adds', () => {
    const env = childEnv(
      { EXTRA: 'yes' },
      {
        PATH: '/bin',
        ProgramData: 'C:\\ProgramData',
        DEEPSEEK_API_KEY: 'secret',
        NODE_OPTIONS: '--inspect',
        EMPTY: '',
      },
    );
    expect(env).toEqual({ PATH: '/bin', ProgramData: 'C:\\ProgramData', EXTRA: 'yes' });
  });

  it('lets the caller remove an inherited variable', () => {
    expect(childEnv({ PATH: undefined }, { PATH: '/bin', HOME: '/h' })).toEqual({ HOME: '/h' });
  });

  it('never forwards a secret from the parent environment', () => {
    const env = childEnv(
      {},
      { DEEPSEEK_API_KEY: 'k', LURAD_GATEWAY_TOKEN: 't', GITHUB_TOKEN: 'g' },
    );
    expect(env).toEqual({});
  });
});

describe('readEnvFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lurad-host-env-'));

  it('reads values without touching process.env', () => {
    const file = join(dir, '.env');
    writeFileSync(file, '# comment\nDEEPSEEK_API_KEY="abc"\nOTHER=1\n');
    expect(readEnvFile(file)).toEqual({ DEEPSEEK_API_KEY: 'abc', OTHER: '1' });
    expect(process.env.OTHER).toBeUndefined();
  });

  it('reads a missing file as empty', () => {
    expect(readEnvFile(join(dir, 'missing.env'))).toEqual({});
  });
});
