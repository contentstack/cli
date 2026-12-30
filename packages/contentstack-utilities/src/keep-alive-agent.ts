import { Agent } from 'node:https';
import type { Duplex } from 'node:stream';

/** Idle connections are closed after this time, before the servers' own idle limits (60 s or more). */
const IDLE_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * HTTPS agent that keeps connections open between requests.
 *
 * The SDKs deep clone their options. A cloned agent hands finished connections to the agent it was
 * copied from and never finds them again, so every request opened a new connection. The clone
 * helper leaves objects with a tag it does not know as they are, which is what the tag is for.
 */
export class KeepAliveAgent extends Agent {
  constructor() {
    super({ keepAlive: true, maxSockets: 100, maxFreeSockets: 10, timeout: REQUEST_TIMEOUT_MS });
  }

  get [Symbol.toStringTag](): string {
    return 'KeepAliveAgent';
  }

  keepSocketAlive(socket: Duplex): boolean {
    const keep = (super.keepSocketAlive as (socket: Duplex) => boolean | void)(socket);
    if (keep !== false) (socket as any).setTimeout(IDLE_TIMEOUT_MS);
    return keep !== false;
  }

  reuseSocket(socket: Duplex, request: any): void {
    super.reuseSocket(socket, request);
    (socket as any).setTimeout(REQUEST_TIMEOUT_MS);
  }
}

/** Shared by all SDK clients of a process, so they also share connections. */
export const keepAliveAgent = new KeepAliveAgent();
