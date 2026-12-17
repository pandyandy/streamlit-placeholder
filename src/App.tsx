import { useQuery } from '@tanstack/react-query';

import { fetchJson } from './lib/api.ts';

type Runtime = {
  table: string;
  env: Record<string, boolean>;
  governed: boolean | string;
  subject: string | null;
  email: string | null;
  headers: Record<string, string>;
};

type Table = { table: string; columns: string[]; rows: Record<string, unknown>[] };

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function RuntimePanel() {
  const runtime = useQuery({
    queryKey: ['runtime'],
    queryFn: ({ signal }) => fetchJson<Runtime>('/api/runtime', { signal }),
  });

  return (
    <details className="mt-6 rounded-lg border border-slate-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-medium text-slate-700">Runtime environment</summary>
      {runtime.error ? (
        <p className="mt-3 text-rose-600">{runtime.error.message}</p>
      ) : !runtime.data ? (
        <p className="mt-3 text-slate-500">loading…</p>
      ) : (
        <div className="mt-3 space-y-1">
          {Object.entries(runtime.data.env).map(([name, set]) => (
            <p key={name}>
              <code>{name}</code>: {set ? 'set' : 'not set'}
            </p>
          ))}
          <p>
            Governed by row-level security: <code>{String(runtime.data.governed)}</code>
          </p>
          <p>
            Your row-level security subject: <code>{runtime.data.subject ?? 'no signed-in user'}</code>
          </p>
          <p>
            Email (if verified by the identity provider): <code>{runtime.data.email ?? 'none'}</code>
          </p>
          <p className="pt-2 font-medium text-slate-700">Request headers:</p>
          <pre className="overflow-x-auto rounded bg-kbc-bg-alt p-3 text-xs">
            {JSON.stringify(runtime.data.headers, null, 2)}
          </pre>
        </div>
      )}
    </details>
  );
}

export function App() {
  const table = useQuery({
    queryKey: ['table'],
    queryFn: ({ signal }) => fetchJson<Table>('/api/table', { signal }),
  });

  return (
    <main className="mx-auto max-w-6xl p-8">
      <h1 className="text-3xl font-semibold text-kbc-text">🧪 JS Placeholder</h1>
      <p className="mt-2 text-slate-600">
        Table <code>{table.data?.table ?? 'in.c-archive.archive1'}</code> via Query Service, read as the signed-in user
      </p>

      <RuntimePanel />

      <section className="mt-6">
        {table.error ? (
          <p className="rounded-lg bg-rose-50 p-4 text-rose-700">Query failed: {table.error.message}</p>
        ) : !table.data ? (
          <p className="text-slate-500">Querying Keboola Query Service…</p>
        ) : (
          <>
            <p className="mb-3 text-sm text-slate-600">
              {table.data.rows.length.toLocaleString()} rows × {table.data.columns.length} columns
            </p>
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-kbc-bg-alt text-slate-700">
                  <tr>
                    {table.data.columns.map((col) => (
                      <th key={col} className="px-3 py-2 font-medium">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.data.rows.map((row, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      {table.data.columns.map((col) => (
                        <td key={col} className="px-3 py-1.5 text-slate-800">
                          {cell(row[col])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <footer className="mt-8 flex items-center justify-center gap-2 text-xs text-slate-400 opacity-80 transition-opacity hover:opacity-100">
        <span>Powered by</span>
        <img src="/keboola-logo.svg" alt="Keboola" className="h-4 w-auto" />
      </footer>
    </main>
  );
}
