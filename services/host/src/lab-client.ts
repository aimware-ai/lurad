/**
 * A client for the Lab Controller's HTTP API (`/v1`, decision 0005). The Host talks to the
 * controller only through this API, so the controller can later run on another machine.
 */
import { parseLabAccess } from '@lurad/protocol';
import type { ExerciseSummary, LabAccess, LabApiErrorBody, LabSummary } from '@lurad/protocol';

/** A failed controller call, with the controller's error code when it sent one. */
export class LabApiError extends Error {
  override readonly name = 'LabApiError';
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

export interface LabControllerClientOptions {
  /** The controller's base URL, e.g. `http://127.0.0.1:1234`. */
  readonly baseUrl: string;
  readonly token: string;
  /** Per-call limit; creating a lab can build images, so the default is generous. */
  readonly timeoutMs?: number;
}

function isErrorBody(value: unknown): value is LabApiErrorBody {
  if (typeof value !== 'object' || value === null) return false;
  const error = (value as { error?: unknown }).error;
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

export class LabControllerClient {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #timeoutMs: number;

  constructor(options: LabControllerClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#token = options.token;
    this.#timeoutMs = options.timeoutMs ?? 900_000;
  }

  async #call(method: string, path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.#baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw new LabApiError(
        `the Lab Controller could not be reached (${error instanceof Error ? error.message : String(error)})`,
        0,
        'unreachable',
      );
    }
    if (response.status === 204) return undefined;
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      if (isErrorBody(parsed)) {
        throw new LabApiError(parsed.error.message, response.status, parsed.error.code);
      }
      throw new LabApiError(
        `the Lab Controller answered ${String(response.status)}`,
        response.status,
        'http_error',
      );
    }
    return parsed;
  }

  async exercises(): Promise<ExerciseSummary[]> {
    const body = (await this.#call('GET', '/v1/exercises')) as { exercises: ExerciseSummary[] };
    return body.exercises;
  }

  async labs(): Promise<LabSummary[]> {
    const body = (await this.#call('GET', '/v1/labs')) as { labs: LabSummary[] };
    return body.labs;
  }

  async create(exercise: string): Promise<LabSummary> {
    return (await this.#call('POST', '/v1/labs', { exercise })) as LabSummary;
  }

  async get(labId: string): Promise<LabSummary> {
    return (await this.#call('GET', `/v1/labs/${encodeURIComponent(labId)}`)) as LabSummary;
  }

  async delete(labId: string): Promise<void> {
    await this.#call('DELETE', `/v1/labs/${encodeURIComponent(labId)}`);
  }

  async reset(labId: string): Promise<LabSummary> {
    return (await this.#call('POST', `/v1/labs/${encodeURIComponent(labId)}/reset`)) as LabSummary;
  }

  /**
   * SSH material for the lab. The controller issues the client key on its first `access` call
   * for a lab (replacing any key from an earlier controller run) and returns the same key after.
   */
  async access(labId: string): Promise<LabAccess> {
    return parseLabAccess(await this.#call('POST', `/v1/labs/${encodeURIComponent(labId)}/access`));
  }
}
