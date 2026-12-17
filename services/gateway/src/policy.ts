/**
 * What the gateway enforces on every model request, whatever the caller sent.
 *
 * Fixed spec (LURAD.md): temperature 1.0 and top_p 0.95; effort is the only knob. The model
 * must be one the gateway serves; it may map to a different upstream id (vLLM later).
 */

export const FIXED_SAMPLING = { temperature: 1.0, top_p: 0.95 } as const;

/** dsh's effort levels: `off` turns thinking off; the rest go to `output_config.effort`. */
export const EFFORTS = ['off', 'low', 'high', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface ModelRoute {
  /** The id the Host asks for. */
  readonly id: string;
  /** The id sent upstream. */
  readonly upstreamId: string;
}

export class PolicyError extends Error {
  override readonly name = 'PolicyError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface PolicyOutcome {
  readonly body: Record<string, unknown>;
  readonly model: string;
  readonly effort: Effort;
}

/**
 * Check a Messages request and rewrite it for the upstream: route the model, fix sampling, and
 * check thinking and effort agree. Throws `PolicyError` with a message safe to return.
 */
export function applyPolicy(raw: unknown, models: ReadonlyMap<string, ModelRoute>): PolicyOutcome {
  if (!isRecord(raw)) throw new PolicyError('the request body must be a JSON object');
  const { model, thinking, output_config: outputConfig } = raw;
  if (typeof model !== 'string') throw new PolicyError('"model" must be a string');
  const route = models.get(model);
  if (route === undefined) throw new PolicyError(`model "${model}" is not served by this gateway`);
  if (raw.stream !== true)
    throw new PolicyError('only streaming requests are served ("stream": true)');

  let thinkingType: 'enabled' | 'disabled' = 'enabled';
  if (thinking !== undefined) {
    if (!isRecord(thinking) || (thinking.type !== 'enabled' && thinking.type !== 'disabled')) {
      throw new PolicyError('"thinking.type" must be "enabled" or "disabled"');
    }
    thinkingType = thinking.type;
  }
  let effort: Effort;
  if (thinkingType === 'disabled') {
    if (outputConfig !== undefined) throw new PolicyError('"output_config" needs thinking enabled');
    effort = 'off';
  } else {
    const requested = isRecord(outputConfig) ? outputConfig.effort : undefined;
    if (
      outputConfig !== undefined &&
      (!isRecord(outputConfig) || Object.keys(outputConfig).some((key) => key !== 'effort'))
    ) {
      throw new PolicyError('"output_config" may hold only "effort"');
    }
    if (requested === undefined) effort = 'high';
    else if (requested === 'low' || requested === 'high' || requested === 'max') effort = requested;
    else throw new PolicyError('"output_config.effort" must be "low", "high" or "max"');
  }

  const body: Record<string, unknown> = { ...raw, model: route.upstreamId };
  delete body.top_k;
  body.temperature = FIXED_SAMPLING.temperature;
  body.top_p = FIXED_SAMPLING.top_p;
  return { body, model: route.id, effort };
}

/** Parse `LURAD_GATEWAY_MODELS`: comma-separated `id` or `id=upstreamId`. */
export function parseModelRoutes(spec: string): Map<string, ModelRoute> {
  const routes = new Map<string, ModelRoute>();
  for (const part of spec.split(',').map((item) => item.trim())) {
    if (part === '') continue;
    const pieces = part.split('=').map((item) => item.trim());
    const id = pieces[0] ?? '';
    const upstreamId = pieces[1] ?? id;
    const valid = /^[A-Za-z0-9._:/-]{1,128}$/;
    if (pieces.length > 2 || !valid.test(id) || !valid.test(upstreamId)) {
      throw new Error(`model route "${part}" is malformed`);
    }
    if (routes.has(id)) throw new Error(`model "${id}" is listed twice`);
    routes.set(id, { id, upstreamId });
  }
  if (routes.size === 0) throw new Error('no models are configured');
  return routes;
}
