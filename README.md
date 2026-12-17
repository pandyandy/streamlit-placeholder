# streamlit-placeholder

Placeholder Keboola data app for testing row-level security. Despite the repo name it is a Node app now:
React + Vite on the client and Express on the server, from Keboola's data app template (`ai-kit`,
`templates/react-vite-app`).

- `GET /api/table` reads `in.c-archive.archive1` through Query Service as the signed-in user
  (`@keboola/api-client/sdk/dataAppServer`), so row-level security returns only that user's rows.
- `GET /api/runtime` feeds the "Runtime environment" panel: which variables are set, whether the
  workspace is governed, the user's RLS subject (`<idp>|<sub>`) and the request headers, with
  token, cookie and authorization values masked.
- The app is read only: a workspace governed by row-level security refuses every INSERT, UPDATE and DELETE.

## Local development

```bash
npm install
# .env with KBC_URL, KBC_TOKEN, BRANCH_ID, WORKSPACE_ID
PORT=3100 npm run dev:api   # terminal 1
npm run dev                 # terminal 2
```

## Keboola deployment

`keboola-config/setup.sh` runs `npm install` and `vite build`, supervisord runs `node server/index.ts`
on port 3000, and nginx proxies it on port 8888 (and answers the platform's startup POST on `/`).
