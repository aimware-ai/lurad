/**
 * The Lab Controller's HTTP API (`/v1`), shared by the controller and its clients.
 * See docs/decisions/0005-lab-access-and-docker-backend.md.
 */

/** An exercise the controller can build a lab for. */
export interface ExerciseSummary {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
}

/**
 * `running`: every machine is up. `degraded`: some are not. `stopped`: none are.
 */
export type LabStatus = 'running' | 'degraded' | 'stopped';

export interface LabMachine {
  /** `box` for the attack box, else the target's name from the exercise. */
  readonly name: string;
  readonly role: 'attack-box' | 'target';
  readonly running: boolean;
}

/**
 * One target the exercise authorises the agent to test, and on which TCP ports. A machine on the
 * lab network that is not named here is out of scope: the agent must not scan, connect to or
 * otherwise touch it. Carried on {@link LabSummary} so the Host can state the boundary to the
 * agent and the window can show it on the lab-status panel.
 */
export interface ScopeEntry {
  /** A target's machine name (one of the lab's {@link LabMachine} names, never `box`). */
  readonly host: string;
  /** The in-scope TCP ports on that host, each 1–65535. */
  readonly ports: readonly number[];
}

export interface LabSummary {
  readonly id: string;
  readonly exercise: string;
  readonly status: LabStatus;
  /** ISO 8601. */
  readonly createdAt: string;
  /** The student's workspace inside the attack box. */
  readonly workdir: string;
  readonly machines: readonly LabMachine[];
  /** The exercise's authorised scope; empty when the exercise sets none. */
  readonly scope: readonly ScopeEntry[];
}

/**
 * Everything a client needs to open SSH sessions into a lab's attack box.
 *
 * `transport` is a command whose stdin and stdout carry one SSH connection to the box's sshd
 * (use it as an OpenSSH `ProxyCommand`). The box has no listening port. The host key is
 * pinned; the client key is issued for this lab only.
 */
export interface LabAccess {
  readonly labId: string;
  readonly user: string;
  readonly workdir: string;
  readonly transport: readonly string[];
  readonly hostKey: { readonly publicKey: string; readonly fingerprint: string };
  readonly clientKey: { readonly publicKey: string; readonly privateKey: string };
}

export interface CreateLabRequest {
  readonly exercise: string;
}

export interface LabApiErrorBody {
  readonly error: { readonly code: string; readonly message: string };
}

/** Lab and exercise ids: lowercase letters, digits and inner hyphens, at most 63 characters. */
export const LAB_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** An argv token safe to write unquoted into an OpenSSH config line. */
export const TRANSPORT_TOKEN_PATTERN = /^[A-Za-z0-9._/:=@+-]+$/;

const SSH_ED25519_PUBLIC = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}(?: [^\r\n]*)?$/;
const SHA256_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;
const OPENSSH_PRIVATE =
  /^-----BEGIN OPENSSH PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END OPENSSH PRIVATE KEY-----\n$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(record: Record<string, unknown>, key: string, pattern?: RegExp): string {
  const value = record[key];
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    (pattern !== undefined && !pattern.test(value))
  ) {
    throw new TypeError(`lab access: "${key}" is missing or malformed`);
  }
  return value;
}

/**
 * Check an untrusted `LabAccess` body. Throws `TypeError` naming the first bad field, and
 * never echoes a value (the body holds a private key).
 */
export function parseLabAccess(value: unknown): LabAccess {
  if (!isRecord(value)) throw new TypeError('lab access: body is not an object');
  const { transport, hostKey, clientKey } = value;
  if (
    !Array.isArray(transport) ||
    transport.length === 0 ||
    !transport.every(
      (token): token is string => typeof token === 'string' && TRANSPORT_TOKEN_PATTERN.test(token),
    )
  ) {
    throw new TypeError('lab access: "transport" is missing or malformed');
  }
  if (!isRecord(hostKey)) throw new TypeError('lab access: "hostKey" is missing or malformed');
  if (!isRecord(clientKey)) throw new TypeError('lab access: "clientKey" is missing or malformed');
  return {
    labId: str(value, 'labId', LAB_ID_PATTERN),
    user: str(value, 'user', /^[a-z_][a-z0-9_-]{0,31}$/),
    workdir: str(value, 'workdir', /^\/[^\0\r\n]*$/),
    transport: [...transport],
    hostKey: {
      publicKey: str(hostKey, 'publicKey', SSH_ED25519_PUBLIC),
      fingerprint: str(hostKey, 'fingerprint', SHA256_FINGERPRINT),
    },
    clientKey: {
      publicKey: str(clientKey, 'publicKey', SSH_ED25519_PUBLIC),
      privateKey: str(clientKey, 'privateKey', OPENSSH_PRIVATE),
    },
  };
}
