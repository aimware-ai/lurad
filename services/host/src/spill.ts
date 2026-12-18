/**
 * The Host's spill store for lossless context compression (decision 0012).
 *
 * dsh trims oversized tool outputs from the model's view as the conversation nears the working
 * window, keeping the full originals in its durable session log. The Host already receives every
 * `tool/result` with its full content (it caps only what the window renders, see `agent-events.ts`),
 * so it records large outputs here keyed by the tool call id. The `read_spill` tool (over the bridge)
 * asks the Host to bring one back, so a shortened or dropped output is recoverable on demand.
 *
 * The store is per agent session and in memory: a new conversation clears it, and dsh's session log
 * remains the durable copy. It is bounded by total bytes and evicts the oldest entries first.
 */
import { createHash } from 'node:crypto';

/** A recorded tool output and its identity. */
export interface SpillEntry {
  readonly text: string;
  /** UTF-8 byte length of the full text. */
  readonly bytes: number;
  /** SHA-256 of the full text, hex. */
  readonly sha256: string;
}

/** What `read_spill` returns: the recovered text (capped), with the full size and hash. */
export interface SpillReadResult {
  readonly text: string;
  readonly bytes: number;
  readonly sha256: string;
  /** Whether `text` was cut to the return cap; the full output stays in dsh's session log. */
  readonly truncated: boolean;
}

/**
 * Output at least this many characters is worth spilling. Matches the dsh tool-result pruner's
 * default trim threshold, so what the pruner shortens is what the store has kept.
 */
export const SPILL_THRESHOLD = 8_192;

/** The most text one `read_spill` call returns; the full size and hash are always reported. */
export const SPILL_READ_CAP = 100_000;

/** Total bytes the store holds before evicting the oldest entries. */
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

export interface SpillStoreOptions {
  readonly maxBytes?: number;
  readonly threshold?: number;
}

export class SpillStore {
  /** Insertion order is age: the first key is the oldest. */
  readonly #entries = new Map<string, SpillEntry>();
  readonly #maxBytes: number;
  readonly #threshold: number;
  #totalBytes = 0;

  constructor(options: SpillStoreOptions = {}) {
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.#threshold = options.threshold ?? SPILL_THRESHOLD;
  }

  /** Record a tool output under its call id when it is large enough to be worth recovering. */
  record(callId: string, text: string): void {
    if (callId === '' || text.length < this.#threshold) return;
    const previous = this.#entries.get(callId);
    if (previous !== undefined) {
      this.#totalBytes -= previous.bytes;
      this.#entries.delete(callId);
    }
    const bytes = Buffer.byteLength(text, 'utf8');
    const sha256 = createHash('sha256').update(text).digest('hex');
    this.#entries.set(callId, { text, bytes, sha256 });
    this.#totalBytes += bytes;
    this.#evict();
  }

  /** The recovered output for `callId`, capped to `cap` characters, or `undefined` if not spilled. */
  read(callId: string, cap: number = SPILL_READ_CAP): SpillReadResult | undefined {
    const entry = this.#entries.get(callId);
    if (entry === undefined) return undefined;
    const truncated = entry.text.length > cap;
    return {
      text: truncated ? entry.text.slice(0, cap) : entry.text,
      bytes: entry.bytes,
      sha256: entry.sha256,
      truncated,
    };
  }

  /** Forget everything (a new conversation). */
  clear(): void {
    this.#entries.clear();
    this.#totalBytes = 0;
  }

  /** Evict the oldest entries until the store is within its byte budget. Keeps at least one. */
  #evict(): void {
    while (this.#totalBytes > this.#maxBytes && this.#entries.size > 1) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      const entry = this.#entries.get(oldest.value);
      if (entry === undefined) break;
      this.#totalBytes -= entry.bytes;
      this.#entries.delete(oldest.value);
    }
  }
}
