import { render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { vi } from 'vitest';
import { makeStore } from '../../app/store';
import { StatusPage } from './StatusPage';

function mockFetch(routes: Record<string, { status: number; body: unknown }>) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    const match = Object.entries(routes).find(([path]) => url.endsWith(path));
    if (!match) return new Response('not found', { status: 404 });
    const [, { status, body }] = match;
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

function renderPage() {
  return render(
    <Provider store={makeStore()}>
      <StatusPage />
    </Provider>,
  );
}

describe('StatusPage', () => {
  it('shows which API instance answered and each dependency', async () => {
    mockFetch({
      '/healthz': { status: 200, body: { status: 'ok', instance: 'api1', uptimeSeconds: 12 } },
      '/readyz': {
        status: 200,
        body: {
          status: 'ok',
          instance: 'api1',
          checks: { mysql: { status: 'ok', latencyMs: 3 }, redis: { status: 'ok', latencyMs: 1 } },
        },
      },
    });
    renderPage();
    expect(await screen.findByText('api1')).toBeInTheDocument();
    expect(await screen.findByText('mysql')).toBeInTheDocument();
    expect(screen.getAllByText('OK')).toHaveLength(2);
  });

  it('shows a failing dependency from a 503 readiness answer', async () => {
    mockFetch({
      '/healthz': { status: 200, body: { status: 'ok', instance: 'api2', uptimeSeconds: 5 } },
      '/readyz': {
        status: 503,
        body: {
          status: 'fail',
          instance: 'api2',
          checks: { mysql: { status: 'fail', latencyMs: 2000, error: 'Timed out after 2000 ms' } },
        },
      },
    });
    renderPage();
    expect(await screen.findByText('Down')).toBeInTheDocument();
    expect(screen.getByText('Timed out after 2000 ms')).toBeInTheDocument();
  });

  it('says so when the API cannot be reached', async () => {
    mockFetch({});
    renderPage();
    expect(await screen.findByText('API unreachable')).toBeInTheDocument();
  });
});
