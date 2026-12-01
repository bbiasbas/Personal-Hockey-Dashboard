// Double-click launcher: update, start Docker, build, serve on port 3000, open the browser.
// Close the window or press Ctrl+C to stop. Plan: docs/launcher-plan.md.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 3000;
const URL_ = `http://localhost:${PORT}`;
const win = process.platform === 'win32';

// Why we won't pull, or null when it's safe to fast-forward main.
export function updateBlocker(s: { branch: string; dirty: boolean; ahead: number }): string | null {
  if (s.branch !== 'main') return `on branch ${s.branch || '(detached)'}`;
  if (s.dirty) return 'uncommitted changes';
  if (s.ahead > 0) return `${s.ahead} unpushed commit${s.ahead > 1 ? 's' : ''}`;
  return null;
}

const out = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: win && cmd === 'npm' });
  return r.status === 0 ? r.stdout.trim() : null;
};
const ok = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
function must(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: win && cmd === 'npm' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed.\nRetry: ${cmd} ${args.join(' ')}`);
}

async function update() {
  if (!ok('git', ['fetch', '--quiet', 'origin', 'main'])) return console.log("Couldn't check for updates.");
  const blocker = updateBlocker({
    branch: out('git', ['branch', '--show-current']) ?? '',
    dirty: (out('git', ['status', '--porcelain']) ?? 'x') !== '',
    ahead: Number(out('git', ['rev-list', '--count', 'origin/main..HEAD']) ?? 0),
  });
  if (blocker) return console.log(`Not updating: ${blocker}.`);
  const log = out('git', ['log', '--oneline', 'HEAD..origin/main']);
  if (!log) return console.log('Up to date.');
  console.log(`Update available:\n${log}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question('Install? [Y/n] ')).trim().toLowerCase();
  rl.close();
  if (answer.startsWith('n')) return;
  const old = out('git', ['rev-parse', 'HEAD'])!;
  must('git', ['pull', '--ff-only', 'origin', 'main']);
  const changed = (out('git', ['diff', '--name-only', `${old}..HEAD`]) ?? '').split('\n');
  if (changed.includes('package-lock.json')) must('npm', ['ci']);
  if (changed.some((f) => f.startsWith('scraper/')) && hasDocker()) must('docker', ['compose', 'build', 'scraper']);
}

const hasDocker = () => ok('docker', ['--version']);

async function startDocker() {
  if (ok('docker', ['info'])) return;
  console.log('Starting Docker Desktop…');
  if (win) {
    // docker.exe lives in <install>\resources\bin; Docker Desktop.exe sits at <install>.
    const docker = out('where', ['docker'])?.split(/\r?\n/).find((p) => p.endsWith('.exe'));
    const exe = docker ? join(dirname(docker), '..', '..', 'Docker Desktop.exe') : 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe';
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('open', ['-a', 'Docker'], { stdio: 'ignore' });
  }
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    if (ok('docker', ['info'])) return;
  }
  throw new Error("Docker Desktop didn't start within 2 minutes.\nStart it yourself, then run Start Hockey again.");
}

// 'ours' = the dashboard already answers, 'other' = something else has the port, 'free' = nothing listening.
async function probe(): Promise<'ours' | 'other' | 'free'> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/status`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json().catch(() => null);
    return body && typeof body === 'object' && 'db' in body ? 'ours' : 'other';
  } catch {
    return 'free';
  }
}

async function dbReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const s = await (await fetch(`http://127.0.0.1:${PORT}/api/status`)).json();
      if (s.db === 'ok') return;
    } catch { /* server still starting */ }
    await sleep(1000);
  }
  throw new Error("The database didn't come up within 60 seconds.\nCheck Docker Desktop, then run Start Hockey again.");
}

const openBrowser = () =>
  spawn(win ? 'cmd' : 'open', win ? ['/c', 'start', '', URL_] : [URL_], { stdio: 'ignore', detached: true }).unref();

let server: ChildProcess | null = null;
let docker = false;
let stopping = false;

function stop(code: number) {
  if (stopping) return;
  stopping = true;
  server?.kill();
  // Detached so it finishes after the console window is gone.
  if (docker) spawn('docker', ['compose', 'stop'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  console.log('Stopped.');
  process.exit(code);
}

async function main() {
  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  await update();
  // Before Docker and the build, so a second window doesn't rebuild under the running one.
  const state = await probe();
  if (state === 'ours') {
    console.log(`Already running at ${URL_}.`);
    openBrowser();
    return;
  }
  if (state === 'other') throw new Error(`Port ${PORT} is in use by something else.`);

  docker = hasDocker();
  if (docker) {
    await startDocker();
    must('docker', ['compose', 'up', '-d']);
  } else {
    console.log('Docker not found: skipping the database and scraper containers.');
  }
  must('npm', ['run', 'build']);

  for (const sig of ['SIGINT', 'SIGHUP', 'SIGBREAK', 'SIGTERM'] as const) process.on(sig, () => stop(0));
  server = spawn(process.execPath, ['--env-file=.env', 'server/index.ts'], {
    stdio: 'inherit',
    env: { ...process.env, API_PORT: String(PORT) },
  });
  server.on('exit', (code) => {
    if (stopping) return;
    console.error(`The server stopped (exit ${code}).\nRetry: npm start`);
    stop(1);
  });
  await dbReady();
  openBrowser();
  console.log(`Dashboard at ${URL_}. Close this window or press Ctrl+C to stop.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`\n${(e as Error).message}`);
    if (server) stop(1);
    else process.exit(1);
  });
}
