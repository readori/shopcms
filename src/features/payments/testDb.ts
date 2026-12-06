import type { D1Database } from '@cloudflare/workers-types';

/**
 * Test-only: an in-memory stand-in for the one D1 table the redirect rails touch
 * (`pending_payments`), plus a recording `fetch` stub. Nothing in the app imports it.
 */
export type Row = Record<string, unknown>;

export function fakePendingDb(): { db: D1Database; rows: Row[] } {
  const rows: Row[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              const m = /FROM pending_payments WHERE (\w+) = \?/.exec(sql);
              if (!m) throw new Error(`fakePendingDb: unsupported SELECT: ${sql}`);
              return rows.find((r) => r[m[1]] === args[0]) ?? null;
            },
            async run() {
              if (/^\s*INSERT INTO pending_payments/.test(sql)) {
                const cols = /\(([^)]+)\)\s*VALUES/.exec(sql)![1].split(',').map((c) => c.trim());
                const row: Row = { status: 'pending', capture_attempts: 0, last_checked_at: null };
                cols.forEach((c, i) => (row[c] = args[i]));
                // Map the SQL column names onto what SELECT * would return.
                row.items = row.items ?? null;
                rows.push(row);
                return { success: true };
              }
              if (/UPDATE pending_payments SET status = 'settled'/.test(sql)) {
                const row = rows.find((r) => r.payment_hash === args[0]);
                if (row) row.status = 'settled';
                return { success: true };
              }
              if (/UPDATE pending_payments SET last_checked_at/.test(sql)) {
                const [at, hash, before] = args as string[];
                const row = rows.find((r) => r.payment_hash === hash);
                const due = row && row.status === 'pending' && (!row.last_checked_at || String(row.last_checked_at) <= before);
                if (due) row!.last_checked_at = at;
                return { success: true, meta: { changes: due ? 1 : 0 } };
              }
              if (/UPDATE pending_payments SET capture_attempts/.test(sql)) {
                const row = rows.find((r) => r.payment_hash === args[0]);
                if (row) row.capture_attempts = Number(row.capture_attempts ?? 0) + 1;
                return { success: true };
              }
              throw new Error(`fakePendingDb: unsupported statement: ${sql}`);
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as D1Database, rows };
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** A `fetch` that answers from `handler` and records every call it receives. */
export function stubFetch(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetch: impl, calls };
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
