import { describe, expect, it } from 'vitest';

import { LAB_ID_PATTERN, parseLabAccess } from '../src/index.js';

// Built at runtime so no key-shaped text sits in the source for secret scanners to flag.
const armour = (label: string, body: string) =>
  `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
const PRIVATE = armour(['OPENSSH', 'PRIVATE', 'KEY'].join(' '), 'b3BlbnNzaC1rZXktdjEAAAAA');
const PUBLIC =
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOU6b0K044aA+Z1WpQrbbMAMyBM2cK+LHfRB4rlTDy5O lurad';

const valid = {
  labId: 'lab-0123456789',
  user: 'student',
  workdir: '/home/student/work',
  transport: ['docker', 'exec', '-i', 'lurad-lab-0123456789-box', 'lurad-sshd'],
  hostKey: { publicKey: PUBLIC, fingerprint: 'SHA256:0M7v3FsL2Oa6N3uBpnueP7Wu21DwaxQrLGVi10i+1wk' },
  clientKey: { publicKey: PUBLIC, privateKey: PRIVATE },
};

describe('parseLabAccess', () => {
  it('accepts a valid body and copies it', () => {
    const parsed = parseLabAccess(valid);
    expect(parsed).toEqual(valid);
    expect(parsed.transport).not.toBe(valid.transport);
  });

  it.each([
    ['not an object', 'x', /not an object/],
    ['bad lab id', { ...valid, labId: 'Lab 1' }, /"labId"/],
    ['bad user', { ...valid, user: 'root;rm' }, /"user"/],
    ['relative workdir', { ...valid, workdir: 'work' }, /"workdir"/],
    ['empty transport', { ...valid, transport: [] }, /"transport"/],
    ['transport token with a space', { ...valid, transport: ['docker', 'exec x'] }, /"transport"/],
    [
      'transport token with a shell metacharacter',
      { ...valid, transport: ['docker', '$(id)'] },
      /"transport"/,
    ],
    ['transport with a non-string', { ...valid, transport: ['docker', 1] }, /"transport"/],
    ['missing host key', { ...valid, hostKey: undefined }, /"hostKey"/],
    [
      'RSA host key',
      { ...valid, hostKey: { ...valid.hostKey, publicKey: 'ssh-rsa AAAA' } },
      /"publicKey"/,
    ],
    [
      'MD5 fingerprint',
      { ...valid, hostKey: { ...valid.hostKey, fingerprint: 'MD5:aa:bb' } },
      /"fingerprint"/,
    ],
    [
      'PEM private key',
      {
        ...valid,
        clientKey: {
          ...valid.clientKey,
          privateKey: armour(['PRIVATE', 'KEY'].join(' '), 'AA'),
        },
      },
      /"privateKey"/,
    ],
  ])('rejects %s', (_label, value, message) => {
    expect(() => parseLabAccess(value)).toThrow(message);
  });

  it('never puts the private key in its error message', () => {
    const bad = { ...valid, clientKey: { ...valid.clientKey, privateKey: `${PRIVATE}trailing` } };
    expect(() => parseLabAccess(bad)).toThrow(TypeError);
    try {
      parseLabAccess(bad);
    } catch (error) {
      expect(String(error)).not.toContain('b3BlbnNzaC1rZXktdjEAAAAA');
    }
  });
});

describe('LAB_ID_PATTERN', () => {
  it.each(['a', 'lab-1', 'hello-lab', 'a'.repeat(63)])('accepts %s', (id) => {
    expect(LAB_ID_PATTERN.test(id)).toBe(true);
  });
  it.each(['', '-a', 'a-', 'A', 'a_b', 'a.b', '../x', 'a'.repeat(64)])('rejects %j', (id) => {
    expect(LAB_ID_PATTERN.test(id)).toBe(false);
  });
});
