/** One event of a stream as the client sees it. A comment (`: ping`) has the name `comment` and the text as data. */
export interface SseEvent {
  readonly name: string;
  readonly data: unknown;
}

/** An open stream of server-sent events, read by a test. */
export interface SseClient {
  readonly status: number;
  readonly headers: Headers;
  /** Every event received so far, in order (comments included). */
  readonly events: SseEvent[];
  /** The events that are not comments. */
  named(): SseEvent[];
  /** Settles with the first event, from the start, that satisfies the test; rejects after `timeoutMs`. */
  waitFor(test: (event: SseEvent) => boolean, timeoutMs?: number): Promise<SseEvent>;
  /** Settles when the server ended the stream (or it was aborted); rejects after `timeoutMs`. */
  ended(timeoutMs?: number): Promise<void>;
  /** How the reading ended: `end` when the server ended the stream, `error` when the connection broke or was aborted, `null` while it is open. */
  how(): 'end' | 'error' | null;
  /** Aborts the request. */
  abort(): void;
}

const POLL_MS = 10;

/**
 * Opens a stream with `fetch` and reads it in the background. `abort` (or the end of the stream) stops the reading; the caller aborts every stream it opened, so no socket is left behind.
 *
 * @param url The address.
 * @param headers The headers of the request.
 * @returns The client, once the headers arrived.
 */
export async function openSse(url: string, headers: Record<string, string>): Promise<SseClient> {
  const controller = new AbortController();
  const response = await fetch(url, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
  const events: SseEvent[] = [];
  let received = '';
  let how: 'end' | 'error' | null = null;
  const parse = (frame: string): SseEvent => {
    const lines = frame.split('\n');
    if (lines.length === 1 && lines[0]!.startsWith(':')) {
      return { name: 'comment', data: lines[0]!.slice(1).trim() };
    }
    const name = lines.find((line) => line.startsWith('event: '))?.slice('event: '.length) ?? 'message';
    const data = lines.find((line) => line.startsWith('data: '))?.slice('data: '.length);
    return { name, data: data === undefined ? undefined : JSON.parse(data) };
  };
  const reading = (async () => {
    if (response.body === null || response.status !== 200 || !(response.headers.get('content-type') ?? '').startsWith('text/event-stream')) {
      return;
    }
    const decoder = new TextDecoder();
    try {
      for await (const chunk of response.body) {
        received += decoder.decode(chunk as Uint8Array, { stream: true });
        for (let end = received.indexOf('\n\n'); end >= 0; end = received.indexOf('\n\n')) {
          events.push(parse(received.slice(0, end)));
          received = received.slice(end + 2);
        }
      }
      how = 'end';
    } catch {
      // An aborted request or a socket reset ends the stream: the test sees it through `how`.
      how = 'error';
    }
  })();
  const until = async <T>(read: () => T | undefined, what: string, timeoutMs: number): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = read();
      if (found !== undefined) {
        return found;
      }
      if (Date.now() > deadline) {
        throw new Error(`timed out after ${String(timeoutMs)} ms waiting for ${what}; received: ${JSON.stringify(events)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  };
  return {
    status: response.status,
    headers: response.headers,
    events,
    named: () => events.filter((event) => event.name !== 'comment'),
    waitFor: (test, timeoutMs = 3000) => until(() => events.find(test), 'an event', timeoutMs),
    ended: async (timeoutMs = 3000) => {
      await until(() => (how === null ? undefined : true), 'the end of the stream', timeoutMs);
      await reading;
    },
    how: () => how,
    abort: () => controller.abort(),
  };
}
