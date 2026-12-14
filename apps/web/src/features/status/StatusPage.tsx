import { useGetHealthQuery, useGetReadinessQuery } from './statusApi';

/** Phase 0 page: proves web → nginx → API works and which API container answered. */
export function StatusPage() {
  const health = useGetHealthQuery();
  const ready = useGetReadinessQuery();

  const refresh = () => {
    void health.refetch();
    void ready.refetch();
  };

  return (
    <main className="status">
      <h1>Heron Returns</h1>
      <p className="muted">System status</p>

      <section className="card">
        <h2>API</h2>
        {health.isLoading && <p>Checking…</p>}
        {health.isError && <p className="fail">API unreachable</p>}
        {health.data && (
          <p>
            <span className="ok">Live</span> · answered by <code>{health.data.instance}</code> · up{' '}
            {health.data.uptimeSeconds}s
          </p>
        )}
      </section>

      <section className="card">
        <h2>Dependencies</h2>
        {ready.isLoading && <p>Checking…</p>}
        {ready.isError && <p className="fail">Readiness check failed</p>}
        {ready.data && (
          <table>
            <tbody>
              {Object.entries(ready.data.checks).map(([name, check]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td className={check.status}>{check.status === 'ok' ? 'OK' : 'Down'}</td>
                  <td className="muted">{check.error ?? `${check.latencyMs} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <button onClick={refresh}>Refresh</button>
    </main>
  );
}
