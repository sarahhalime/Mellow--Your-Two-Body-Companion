// Launches the local Electron desk-mode overlay (`npm run desk`) as a child
// process. Local-dev-only, hard-gated on NODE_ENV: this same backend module
// also runs as the public Render deploy, which has no display or webcam to
// open a window on, so this must never fire there even if some other check
// fails open. See index.js's /api/desk/launch for the additional
// loopback-only restriction (the backend also listens on the demo hotspot,
// where other devices on the same network could otherwise reach it).
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, '../..');

export const deskLaunchEnabled = process.env.NODE_ENV !== 'production';

let child = null;

export function isDeskRunning() {
  return !!child && child.exitCode === null && child.signalCode === null;
}

/** Idempotent: no-ops if desk mode is already running or launching is disabled. */
export function launchDesk() {
  if (!deskLaunchEnabled) return { ok: false, reason: 'disabled in production' };
  if (isDeskRunning()) return { ok: true, reason: 'already running' };

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  log('desk', 'launching desk mode (npm run desk)');
  child = spawn(npmCmd, ['run', 'desk'], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  child.on('exit', (code, signal) => {
    log('desk', `desk mode exited (code=${code} signal=${signal})`);
    child = null;
  });
  child.on('error', (err) => {
    log('desk', `failed to launch desk mode: ${err.message}`);
    child = null;
  });
  return { ok: true, reason: 'launched' };
}
