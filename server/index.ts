import express, { type Request } from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ensureDb } from './db.ts';
import { easternDate } from './logic.ts';
import { toWindow } from './nhl-stats.ts';
import { refresh } from './refresh.ts';
import { isConnected, NotConnectedError } from './yahoo/oauth.ts';
import { yahooSource } from './yahoo/source.ts';
import { lastRefresh, lineupView, matchupView, setStreamerMark, streamingView, waiversView, type Status } from './views.ts';

const app = express();
const win = (req: Request) => toWindow(req.query.window, req.query.from, easternDate());
const PORT = Number(process.env.API_PORT) || 3001; // API_PORT lets a second checkout run alongside

const route = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: express.Response) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    res.status(e instanceof NotConnectedError ? 401 : 500).json({ error: (e as Error).message });
  }
};

async function status(): Promise<Status> {
  const yahooConnected = isConnected();
  try {
    await ensureDb();
    return { yahooConnected, db: 'ok', lastRefresh: await lastRefresh() };
  } catch (e) {
    return { yahooConnected, db: 'down', dbError: (e as Error).message, lastRefresh: null };
  }
}

// One refresh at a time; a second click waits for the running one.
let running: Promise<void> | null = null;

app.get('/api/status', route(status));
app.post('/api/refresh', route(async () => {
  running ??= refresh(yahooSource).finally(() => (running = null));
  await running;
  return status();
}));
app.get('/api/lineup', route((req) => lineupView(typeof req.query.day === 'string' ? req.query.day : undefined, win(req))));
app.get('/api/waivers', route((req) => waiversView(win(req))));
app.get('/api/matchup', route((req) => matchupView(win(req))));
app.get('/api/streaming', route((req) => streamingView(typeof req.query.day === 'string' ? req.query.day : undefined)));
app.put('/api/streamers/:key', express.json(), route(async (req) => {
  if (typeof req.body?.marked !== 'boolean') throw new Error('Send { "marked": true | false }');
  return setStreamerMark(String(req.params.key), req.body.marked);
}));

// The launcher serves the built web app from here; `npm run dev` uses Vite instead.
const dist = fileURLToPath(new URL('../web/dist/', import.meta.url));
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => (req.method === 'GET' && !req.path.startsWith('/api') ? res.sendFile('index.html', { root: dist }) : next()));
}

app.listen(PORT, '127.0.0.1', () => console.log(`API on http://localhost:${PORT}`));
