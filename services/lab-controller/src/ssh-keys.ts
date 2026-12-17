/**
 * ed25519 key pairs in OpenSSH's own formats, made with node:crypto.
 *
 * The private key is the unencrypted `openssh-key-v1` container (PROTOCOL.key in OpenSSH),
 * which both OpenSSH's sshd and its client read on Linux and Windows. Keys exist only in
 * memory and in the lab they belong to.
 */
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';

export interface SshKeyPair {
  /** `ssh-ed25519 <base64> <comment>` */
  readonly publicKey: string;
  /** PEM-armoured `openssh-key-v1`, unencrypted, ending in a newline. */
  readonly privateKey: string;
  /** `SHA256:<base64 without padding>`, as `ssh-keygen -l` prints it. */
  readonly fingerprint: string;
}

const KEY_TYPE = Buffer.from('ssh-ed25519');

function sshString(data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

function uint32(value: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
}

/** The SHA-256 fingerprint of an OpenSSH public key line. */
export function fingerprintOf(publicKeyLine: string): string {
  const blob = publicKeyLine.trim().split(/\s+/)[1];
  if (blob === undefined || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob)) {
    throw new TypeError('fingerprintOf: not an OpenSSH public key line');
  }
  const digest = createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64');
  return `SHA256:${digest.replace(/=+$/, '')}`;
}

/** Generate a fresh ed25519 key pair. `comment` must be one line. */
export function generateSshKeyPair(comment: string): SshKeyPair {
  if (/[\r\n]/.test(comment)) throw new TypeError('generateSshKeyPair: comment must be one line');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const { x } = publicKey.export({ format: 'jwk' });
  const { d } = privateKey.export({ format: 'jwk' });
  if (x === undefined || d === undefined) throw new Error('generateSshKeyPair: key export failed');
  const pub = Buffer.from(x, 'base64url');
  const seed = Buffer.from(d, 'base64url');
  if (pub.length !== 32 || seed.length !== 32)
    throw new Error('generateSshKeyPair: unexpected key length');

  const publicBlob = Buffer.concat([sshString(KEY_TYPE), sshString(pub)]);
  const check = randomBytes(4);
  let privateSection = Buffer.concat([
    check,
    check,
    sshString(KEY_TYPE),
    sshString(pub),
    sshString(Buffer.concat([seed, pub])),
    sshString(Buffer.from(comment, 'utf8')),
  ]);
  const padding: number[] = [];
  for (let i = 1; (privateSection.length + padding.length) % 8 !== 0; i += 1) padding.push(i);
  privateSection = Buffer.concat([privateSection, Buffer.from(padding)]);

  const body = Buffer.concat([
    Buffer.from('openssh-key-v1\0', 'latin1'),
    sshString(Buffer.from('none')),
    sshString(Buffer.from('none')),
    sshString(Buffer.alloc(0)),
    uint32(1),
    sshString(publicBlob),
    sshString(privateSection),
  ]);
  seed.fill(0);
  privateSection.fill(0);
  const armoured = (body.toString('base64').match(/.{1,70}/g) ?? []).join('\n');
  body.fill(0);

  const publicKeyLine = `ssh-ed25519 ${publicBlob.toString('base64')}${comment.length > 0 ? ` ${comment}` : ''}`;
  return {
    publicKey: publicKeyLine,
    privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${armoured}\n-----END OPENSSH PRIVATE KEY-----\n`,
    fingerprint: fingerprintOf(publicKeyLine),
  };
}
