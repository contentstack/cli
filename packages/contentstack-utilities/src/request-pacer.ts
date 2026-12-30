type Bucket = {
  /** Requests per second the API allows, from its headers once known. */
  limit: number;
  /** Share of the target rate in use: 1 normally, lower after a 429. */
  factor: number;
  nextAt: number;
  /** No request starts before this moment. */
  heldUntil: number;
  successes: number;
  /** Resolves when the last waiting request has been let through. */
  queue: Promise<void>;
};

type PacedRequest = { method?: string; url?: string; baseURL?: string };
type PacedResult = {
  status?: number;
  headers?: any;
  config?: PacedRequest;
  response?: { status?: number; headers?: any };
};

// Documented defaults per organization: https://www.contentstack.com/docs/developers/apis
const DEFAULT_LIMITS = {
  read: 10, // Content Management API
  write: 10, // Content Management API
  file: 100, // asset files that the CDN has to fetch from the origin
};
const TARGET_SHARE = 0.9; // leave room for other clients of the same organization
const MIN_FACTOR = 0.1;
const RECOVER_AFTER = 20;
const MAX_HOLD_MS = 60_000;
const TIMER_DRIFT_MS = 20; // timers fire a little late, which is made up on the next request

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Spaces requests evenly just under the API's rate limit, with separate allowances for reads, writes
 * and file downloads.
 * It follows the `x-ratelimit-limit` response header, and slows down for a while after a 429.
 */
export class RequestPacer {
  private readonly buckets = new Map<string, Bucket>();

  /** Resolves when the request may be sent. */
  acquire(request?: PacedRequest): Promise<void> {
    const bucket = this.bucketFor(request);
    bucket.queue = bucket.queue.then(() => this.waitForTurn(bucket));
    return bucket.queue;
  }

  private async waitForTurn(bucket: Bucket): Promise<void> {
    // A 429 may extend the wait while a request is waiting, so look again after each pause.
    let wait: number;
    while ((wait = Math.max(bucket.nextAt, bucket.heldUntil) - Date.now()) > 0) await sleep(wait);

    const interval = 1000 / (bucket.limit * TARGET_SHARE * bucket.factor);
    bucket.nextAt = Math.max(bucket.nextAt, Date.now() - TIMER_DRIFT_MS) + interval;
  }

  /** Learns from a response or an error of the API client. */
  observe(result: PacedResult): void {
    const response = result?.response ?? result;
    const bucket = this.bucketFor(result?.config);
    const limit = Number(this.header(response?.headers, 'x-ratelimit-limit'));
    if (limit > 0) bucket.limit = limit;

    if (response?.status === 429) {
      // Requests sent together are refused together, which counts as one slowdown.
      if (bucket.heldUntil <= Date.now()) bucket.factor = Math.max(MIN_FACTOR, bucket.factor / 2);
      bucket.successes = 0;
      const retryAfter = Number(this.header(response.headers, 'retry-after')) || 0;
      bucket.heldUntil = Date.now() + Math.min(MAX_HOLD_MS, Math.max(1000, retryAfter * 1000));
      return;
    }

    if (bucket.factor < 1 && ++bucket.successes % RECOVER_AFTER === 0) {
      bucket.factor = Math.min(1, bucket.factor * 1.5);
    }
  }

  private header(headers: any, name: string): string | undefined {
    return headers?.[name] ?? headers?.get?.(name) ?? undefined;
  }

  private bucketFor({ method = 'get', url = '', baseURL = '' }: PacedRequest = {}): Bucket {
    let key: keyof typeof DEFAULT_LIMITS = /^(get|head)$/i.test(method) ? 'read' : 'write';
    // API calls use paths; only downloads name a full address on another host.
    if (key === 'read' && /^https?:/i.test(url) && !(baseURL && url.startsWith(baseURL))) key = 'file';

    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { limit: DEFAULT_LIMITS[key], factor: 1, nextAt: 0, heldUntil: 0, successes: 0, queue: Promise.resolve() };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }
}

/** Shared by every paced client in the process, because the limit applies to the organization as a whole. */
export const requestPacer = new RequestPacer();

/** The pacer as a plugin for the management SDK, whose request hook may return a promise. */
export const requestPacerPlugin = {
  onRequest: async (request: PacedRequest): Promise<PacedRequest> => {
    await requestPacer.acquire(request);
    return request;
  },
  onResponse: (result: PacedResult): PacedResult => {
    requestPacer.observe(result);
    return result;
  },
};
