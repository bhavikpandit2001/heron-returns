import { vi } from 'vitest';

type Handler = (req: Request) => { status: number; body?: unknown } | undefined;

/** Routes fetch calls by "METHOD /path" to canned responses; records every request. */
export function mockApi(routes: Record<string, Handler | { status: number; body?: unknown }>) {
  const calls: Request[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    calls.push(req.clone());
    const url = new URL(req.url);
    const key = `${req.method} ${url.pathname}`;
    const route = routes[key];
    const res = typeof route === 'function' ? route(req) : route;
    if (!res)
      return new Response(JSON.stringify({ error: { message: `No mock for ${key}` } }), {
        status: 404,
      });
    return new Response(res.body === undefined ? null : JSON.stringify(res.body), {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return calls;
}
