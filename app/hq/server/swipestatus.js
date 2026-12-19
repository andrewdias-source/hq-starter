// The swipe file's live status: the treg balance as treg has it right now, and the Refresh button.
// - Balance: `treg balance --json` (about 0.5 s), asked again whenever it is more than a minute old, so a top-up shows
//   at once. No treg on this Mac: { missing: true } and the screen says how to get it.
// - Refresh: runs the same scripts/swipe/daily.sh the 4:30 am job runs (scripts/swipe/install-nightly.sh sets that up:
//   watchlist through treg, ingest, scoring, exports), in the background, into the same data/swipe/daily.log. Only one
//   runs at a time, the nightly one included. Cost is the nightly run's: about half a cent of treg credit per account.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { REPO, DATA_DIR } from './env.js';
import { changed } from './db.js';

const HOME = os.homedir();
const PATH = [path.join(HOME, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
const TREG = [path.join(HOME, '.local/bin/treg'), '/opt/homebrew/bin/treg', '/usr/local/bin/treg'].find((p) => fs.existsSync(p)) || 'treg';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LOG = path.join(DATA_DIR, 'swipe', 'daily.log');
const SCRIPT = path.join(REPO, 'scripts', 'swipe', 'daily.sh');

let bal = null; // { usd, at } or { error, at }
let balJob = null;
export function tregBalance({ fresh = false } = {}) {
  if (!fresh && bal && Date.now() - bal.at < 60e3) return Promise.resolve(bal);
  if (balJob) return balJob;
  balJob = new Promise((resolve) => {
    execFile(TREG, ['balance', '--json', '--limit', '1'], { timeout: 20e3, env: { ...process.env, PATH } }, (err, out) => {
      try {
        const d = JSON.parse(String(out).slice(String(out).indexOf('{')));
        bal = { usd: d.balance_micro / 1e6, at: Date.now() };
      } catch {
        const missing = err?.code === 'ENOENT';
        bal = { error: missing ? 'treg isn\'t installed on this Mac' : err?.killed ? 'treg didn\'t answer' : 'Couldn\'t read the treg balance', missing, usd: bal?.usd ?? null, at: Date.now() };
      }
      balJob = null;
      resolve(bal);
    });
  });
  return balJob;
}

// Is this HQ's daily.sh running (from HQ or the 4:30 job)? Its pid, or null. Matched on this folder's own path, so
// another HQ on the same Mac doesn't count.
const sh = (cmd, args) => new Promise((resolve) => execFile(cmd, args, (err, out) => resolve(err ? '' : String(out).trim())));
const runningPid = async () => (await sh('/usr/bin/pgrep', ['-f', `^/bin/bash ${esc(SCRIPT)}`])).split('\n')[0] || null;
const running = async () => !!(await runningPid());

// Which step daily.sh is on, in words, from the command it is running now (the scripts print little while they work,
// so without this a long pull looks stuck).
const STEPS = [
  ['swipe.py watchlist', 'Reading the watchlist'], ['swipe.py own', 'Reading your own posts'],
  ['treg_pull.py', 'Pulling new posts and covers'], ['meta_pull.py', 'Pulling from Meta'], ['apify_pull.py', 'Pulling from Apify'],
  ['swipe.py ingest', 'Loading saved posts'], ['swipe.py breakdown', 'Writing breakdowns'], ['swipe.py analyse', 'Scoring every post'],
  ['swipe.py export', 'Writing the exports'], ['swipe.py daily', 'Writing today\'s page'], ['swipe.py status', 'Finishing'],
];
const MAIN = [0, 1, 2, 5, 6, 7, 8, 9, 10]; // the 9 steps every run has
const mins = (etime) => { // ps etime: [[dd-]hh:]mm:ss
  const [d, rest] = etime.includes('-') ? etime.split('-') : [0, etime];
  const p = rest.split(':').map(Number);
  const sec = p.reduce((a, x) => a * 60 + x, 0) + Number(d) * 86400;
  return Math.max(0, Math.round(sec / 60));
};

let run = null; // { startedAt, endedAt, ok, by }
export async function refreshState() {
  const pid = await runningPid();
  let step = '', of = '', minutes = null;
  if (pid) {
    const child = await sh('/usr/bin/pgrep', ['-lf', '-P', pid]);
    const i = STEPS.findIndex(([k]) => child.includes(k));
    if (i >= 0) { step = STEPS[i][1]; if (MAIN.includes(i)) of = `Step ${MAIN.indexOf(i) + 1} of ${MAIN.length}`; }
    const et = await sh('/bin/ps', ['-o', 'etime=', '-p', pid]);
    if (et) minutes = mins(et.trim());
  }
  return { running: !!pid, step, of, minutes, startedAt: run?.startedAt || null, endedAt: run?.endedAt || null, ok: run?.ok ?? null, by: pid ? (run && !run.endedAt ? run.by : new Date(Date.now() - (minutes || 0) * 60e3).getHours() === 4 ? 'the nightly run' : 'a refresh') : null };
}

export async function startRefresh() {
  if (await running()) return { ...(await refreshState()), already: true };
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `\n--- Refresh from HQ, ${new Date().toLocaleString('en-CA')} ---\n`);
  const fd = fs.openSync(LOG, 'a');
  const p = spawn('/bin/bash', [SCRIPT], { cwd: REPO, env: { ...process.env, HOME, PATH, PYTHONUNBUFFERED: '1' }, stdio: ['ignore', fd, fd], detached: true });
  fs.closeSync(fd);
  run = { startedAt: new Date().toISOString(), endedAt: null, ok: null, by: 'HQ' };
  changed('swipe');
  p.on('exit', (code) => {
    run = { ...run, endedAt: new Date().toISOString(), ok: code === 0 };
    bal = null; // the run spent credit: read the balance again
    changed('swipe');
  });
  p.unref();
  return refreshState();
}
