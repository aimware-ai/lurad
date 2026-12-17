/** Errors the Lab Controller reports to its clients, each with an HTTP status. */

export type LabErrorCode =
  'bad_request' | 'unknown_exercise' | 'not_found' | 'not_running' | 'busy' | 'backend_failed';

const STATUS: Readonly<Record<LabErrorCode, number>> = {
  bad_request: 400,
  unknown_exercise: 404,
  not_found: 404,
  not_running: 409,
  busy: 409,
  backend_failed: 502,
};

export class LabError extends Error {
  override readonly name = 'LabError';
  readonly code: LabErrorCode;

  constructor(code: LabErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }

  get status(): number {
    return STATUS[this.code];
  }
}
