/**
 * A scripted model upstream speaking the Anthropic Messages streaming format DeepSeek serves
 * at `/anthropic/v1/messages`, plus the `/models` listing dsh reads at start-up. Loopback only.
 *
 * Script, decided from the last message of each request:
 * - a tool result: a reply that quotes the first `NNNN/tcp open` line it finds;
 * - a prompt containing `RUN-SCAN-DENY-MARK`: a `run_scan` call for the out-of-scope `printer`;
 * - a prompt containing `RUN-SCAN-MARK`: a `run_scan` call for the in-scope `web`;
 * - a prompt containing `SCAN-MARK`: reasoning, then a bash call running nmap on the target;
 * - a prompt containing `SLEEP-MARK`: a bash call running `sleep 120`;
 * - anything else: a short text reply.
 */
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const SCAN_MARK = 'LURAD-E2E-SCAN';
export const SLEEP_MARK = 'LURAD-E2E-SLEEP';
export const SCAN_COMMAND = 'nmap -sT -Pn -p 8000-8100 target';
/** Drives a `run_scan` call for the in-scope host; DENY drives one for the out-of-scope decoy. */
export const RUN_SCAN_MARK = 'LURAD-E2E-RUNSCAN';
export const RUN_SCAN_DENY_MARK = 'LURAD-E2E-RUNSCAN-DENY';

type Block =
  | { type: 'text'; pieces: string[] }
  | { type: 'thinking'; pieces: string[] }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };

export interface SeenRequest {
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function stream(response: ServerResponse, blocks: Block[]): Promise<void> {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const send = (event: string, data: unknown) => {
    response.write(
      `event: ${event}\ndata: ${JSON.stringify({ type: event, ...(data as object) })}\n\n`,
    );
  };
  send('message_start', {
    message: {
      id: `msg_${String(Date.now())}`,
      type: 'message',
      role: 'assistant',
      model: 'deepseek-flash',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 0 },
    },
  });
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'tool_use') {
      send('content_block_start', {
        index,
        content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
      });
      const json = JSON.stringify(block.input);
      const half = Math.floor(json.length / 2);
      for (const part of [json.slice(0, half), json.slice(half)]) {
        send('content_block_delta', {
          index,
          delta: { type: 'input_json_delta', partial_json: part },
        });
        await pause(30);
      }
    } else {
      send('content_block_start', {
        index,
        content_block:
          block.type === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '' },
      });
      for (const piece of block.pieces) {
        send('content_block_delta', {
          index,
          delta:
            block.type === 'text'
              ? { type: 'text_delta', text: piece }
              : { type: 'thinking_delta', thinking: piece },
        });
        await pause(30);
      }
    }
    send('content_block_stop', { index });
  }
  const usesTool = blocks.some((block) => block.type === 'tool_use');
  send('message_delta', {
    delta: { stop_reason: usesTool ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 20 },
  });
  send('message_stop', {});
  response.end();
}

function script(body: Record<string, unknown>, callIds: { next: number }): Block[] {
  const messages = Array.isArray(body.messages) ? (body.messages as unknown[]) : [];
  const last = JSON.stringify(messages.at(-1) ?? null);
  if (last.includes('"tool_result"')) {
    const open = /(\d+\/tcp\s+open)/.exec(last.replace(/\\n/g, '\n'));
    return [{ type: 'text', pieces: ['The scan ', 'is done: ', open?.[1] ?? 'nothing open', '.'] }];
  }
  // DENY is checked before RUN_SCAN_MARK, which is a prefix of it.
  if (last.includes(RUN_SCAN_DENY_MARK)) {
    return [
      {
        type: 'tool_use',
        id: `toolu_${String(callIds.next++)}`,
        name: 'run_scan',
        input: { target: 'printer' },
      },
    ];
  }
  if (last.includes(RUN_SCAN_MARK)) {
    return [
      {
        type: 'tool_use',
        id: `toolu_${String(callIds.next++)}`,
        name: 'run_scan',
        input: { target: 'web' },
      },
    ];
  }
  if (last.includes(SCAN_MARK)) {
    return [
      { type: 'thinking', pieces: ['I will ', 'scan the target.'] },
      {
        type: 'tool_use',
        id: `toolu_${String(callIds.next++)}`,
        name: 'bash',
        input: { description: 'Scan the target', command: SCAN_COMMAND },
      },
    ];
  }
  if (last.includes(SLEEP_MARK)) {
    return [
      {
        type: 'tool_use',
        id: `toolu_${String(callIds.next++)}`,
        name: 'bash',
        input: { description: 'Wait', command: 'sleep 120' },
      },
    ];
  }
  return [{ type: 'text', pieces: ['ok'] }];
}

export interface FakeModel {
  readonly baseUrl: string;
  readonly requests: SeenRequest[];
  close(): Promise<void>;
}

export async function startFakeModel(): Promise<FakeModel> {
  const requests: SeenRequest[] = [];
  const callIds = { next: 1 };
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const body = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
      requests.push({ path: request.url ?? '', headers: request.headers, body });
      if (request.method === 'GET' && request.url === '/models') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            object: 'list',
            data: [
              {
                id: 'deepseek-flash',
                object: 'model',
                name: 'Fake Flash',
                context_window: 1_048_576,
                max_output_tokens: 65_536,
                input_modalities: ['text'],
                output_modalities: ['text'],
                api_capabilities: { anthropic_messages: {} },
              },
            ],
          }),
        );
        return;
      }
      if (request.method === 'POST' && request.url === '/anthropic/v1/messages') {
        void stream(response, script(body, callIds)).catch(() => response.destroy());
        return;
      }
      response.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}/anthropic`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
