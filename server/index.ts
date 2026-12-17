import { isApiError, readableReason } from '@keboola/api-client';
import express from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { kbc, runQuery } from './kbcQuery.ts';

const app = express();
const port = Number(process.env.PORT ?? 3000);
const mode = process.env.KBC_APP_MODE === 'dev' ? 'development' : 'production';
const clientDir = path.join(import.meta.dirname, '..', 'dist', 'client');

const TABLE_ID = 'in.c-archive.archive1';
const [BUCKET_ID, TABLE_NAME] = [TABLE_ID.slice(0, TABLE_ID.lastIndexOf('.')), TABLE_ID.slice(TABLE_ID.lastIndexOf('.') + 1)];
const TABLE_REF = `"${BUCKET_ID}"."${TABLE_NAME}"`;

const ENV_VARS = ['KBC_URL', 'KBC_TOKEN', 'STORAGE_API_TOKEN_PATH', 'QUERY_SERVICE_URL', 'BRANCH_ID', 'WORKSPACE_ID', 'KBC_WORKSPACE_MANIFEST_PATH'];
// Values that sign a user in are masked, so a screenshot of the page does not leak them
const SECRET_MARKERS = ['token', 'cookie', 'authorization', 'secret'];

/** The platform writes {"governed": <bool>, "workspaceId": "<id>"}; an older platform writes no `governed`. */
function workspaceGoverned(): boolean | string {
  const manifestPath = process.env.KBC_WORKSPACE_MANIFEST_PATH;
  if (!manifestPath) return 'unknown (no workspace manifest)';
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { governed?: unknown };
    return typeof manifest.governed === 'boolean' ? manifest.governed : 'unknown';
  } catch (err) {
    return `manifest not readable (${String(err)})`;
  }
}

app.use(kbc.server.expressMiddleware()); // first: keeps each request's signed-in user for runQuery
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode });
});

app.get('/api/runtime', (req, res) => {
  const user = kbc.server.currentUser();
  const headers = Object.fromEntries(
    Object.entries(req.headers)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, raw]) => {
        const value = Array.isArray(raw) ? raw.join(', ') : (raw ?? '');
        return [name, SECRET_MARKERS.some((m) => name.includes(m)) ? `***${value.slice(-4)}` : value];
      }),
  );
  res.json({
    table: TABLE_ID,
    env: Object.fromEntries(ENV_VARS.map((name) => [name, Boolean(process.env[name])])),
    governed: workspaceGoverned(),
    // The value a row policy's "subjects" list needs to select this user
    subject: user ? `${user.idp}|${user.sub}` : null,
    email: user?.email ?? null,
    headers,
  });
});

// Runs as the signed-in user, so row-level security returns only that user's rows. No server cache:
// a shared cache would give one user's rows to the next (the browser caches per user).
app.get('/api/table', async (_req, res) => {
  const rows = await runQuery(`SELECT * FROM ${TABLE_REF}`);
  // Storage's internal column is managed by Keboola, not the user
  const clean = rows.map(({ _timestamp, ...rest }) => rest);
  res.json({ table: TABLE_ID, columns: clean.length ? Object.keys(clean[0]) : [], rows: clean });
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: `no route ${req.method} ${req.originalUrl}` });
});

// Prod only: the built client. Vite hashes asset names, so they are cached for good.
app.use('/assets', express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y' }));
app.use(express.static(clientDir));
app.get('/{*path}', (_req, res) => {
  res.sendFile(path.join(clientDir, 'index.html'));
});

// Errors answer as JSON, so the client shows the message instead of retrying. A row-level security refusal is 403.
app.use(kbc.server.expressErrorHandler());
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(isApiError(err) ? `ApiError ${err.response.status} ${err.request.method} ${err.request.url}` : err);
  res.status(500).json({ error: readableReason(err) ?? String(err) });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`server listening on 127.0.0.1:${port} (${mode}, node ${process.version})`);
});
