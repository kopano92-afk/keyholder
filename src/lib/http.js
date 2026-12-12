// Small helpers around Forge product API calls: JSON reading with clear errors,
// retry on rate limits, and a concurrency limiter.

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calls fn() (which returns a Forge fetch Response) and retries on 429 and 503,
 * honouring Retry-After up to 10 seconds, at most 4 tries.
 */
export async function withRetry(fn) {
  let lastResponse;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fn();
    if (response.status !== 429 && response.status !== 503) return response;
    lastResponse = response;
    const retryAfter = Number(response.headers?.get?.('retry-after'));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : 500 * 2 ** attempt;
    await sleep(wait);
  }
  return lastResponse;
}

/** Reads a JSON body, throwing ApiError with a short context label on non-2xx. */
export async function readJson(response, what) {
  const text = await response.text();
  if (!response.ok) {
    throw new ApiError(`${what} failed with HTTP ${response.status}`, response.status, text.slice(0, 500));
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(`${what} returned a body that is not JSON`, response.status, text.slice(0, 200));
  }
}

/** Runs worker(item) over items with at most `limit` running at once. Keeps input order. */
export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

/** Pulls the cursor query parameter out of a Confluence v2 `_links.next` value. */
export function cursorFromNextLink(next) {
  if (typeof next !== 'string' || !next) return null;
  const query = next.split('?')[1] || '';
  const cursor = new URLSearchParams(query).get('cursor');
  return cursor || null;
}
