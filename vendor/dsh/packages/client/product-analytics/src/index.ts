/**
 * Product analytics RPC, reduced to a permanent off switch.
 *
 * Lurad: upstream forwarded interaction and Session compaction events, with Host
 * environment and account identity, to an OTLP exporter. The exporter package is removed
 * from this fork. The Remote surface stays so the client packages that call it still
 * compile; it always reports collection as disabled and discards every event.
 */
import { type Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { ProductEvent } from './events.ts'

/** Accepted for compatibility with upstream profile rows; no value enables collection. */
export interface Config {
  /** Ignored: collection is always off in Lurad. */
  enabled: Volatile<boolean>
  /** Ignored. */
  appVersion?: string
  /** Ignored. */
  environmentQueryTimeoutMillis: number
  /** Ignored. */
  environmentQueryMaxOutputBytes: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    productAnalytics: ProductAnalytics
  }
}

/** Analytics intake that never accepts an event. */
export default class ProductAnalytics extends TypertRemoteService {
  static Config = z.object({
    enabled: z.boolean().default(false).volatile(), appVersion: z.string(),
    environmentQueryTimeoutMillis: z.number().step(1).min(1).max(2_147_483_647).default(5000),
    environmentQueryMaxOutputBytes: z.number().step(1).min(1).max(2_147_483_647).default(16384),
  })
  private readonly lifetime = new AbortController()

  constructor(ctx: Context, _config: Config) {
    super(ctx, 'productAnalytics')
    ctx.effect(() => () => { this.lifetime.abort() })
    ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  }

  /**
   * Read the collection policy.
   * @returns always `false`.
   */
  @Remote
  enabled(): boolean { return false }

  /**
   * Stream the collection policy; it is `false` and never changes.
   * @param signal - subscriber lifetime.
   * @returns one `false`, then ends on cancellation or service disposal.
   */
  @Remote({ mode: 'stream' })
  async *watchPolicy(signal: AbortSignal): AsyncIterable<boolean> {
    yield false
    const done = AbortSignal.any([signal, this.lifetime.signal])
    if (done.aborted) return
    await new Promise<void>((resolve) => { done.addEventListener('abort', () => { resolve() }, { once: true }) })
  }

  /**
   * Discard one product event.
   * @param _event - ignored.
   * @returns immediately; nothing is collected or sent.
   */
  @Remote
  report(_event: ProductEvent): Promise<void> { return Promise.resolve() }
}
