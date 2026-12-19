// Reels from the swipe file play inside HQ, without bouncing out to Instagram. Instagram's own embed won't play most
// reels (licensed music shows "Watch on Instagram"), so HQ plays the reel's own video file.
// - HQ asks yt-dlp for the reel's own video link (`yt-dlp -g`, about 2 s; no login, public posts) and the player
//   streams it straight away. Instagram keeps a link working for about a day and a half (its oe= is the expiry); HQ
//   remembers each link until then.
// - Hovering over a tile asks for the link only, never the file, so the opened reel is often ready before the click.
// - Behind an opened reel, HQ saves a copy on the Mac (one at a time) so it opens from the Mac next time. The copies live
//   in ~/Library/Caches/HQ-<appId>/swipe-videos (the Mac may clear them) and the folder keeps the newest 500 MB.
// - Low-disk switch: under 5 GB free (SWIPE_LOW_DISK_GB), HQ saves nothing and empties the folder.
// - No yt-dlp on this Mac: the viewer falls back to Instagram's own player. `brew install yt-dlp` (or pip) turns it on.
// Covers are never saved (swipeposter.js streams them).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { CONFIG } from './config.js';

// This HQ's own cache and app-support folders, so two HQs on one Mac never share or clear each other's files.
export const APP_DIR_NAME = `HQ-${String(CONFIG.appId || 'myhq').replace(/[^A-Za-z0-9_-]/g, '') || 'myhq'}`;
export const VIDEO_DIR = path.join(os.homedir(), 'Library', 'Caches', APP_DIR_NAME, 'swipe-videos');
const CAP = 500 * 1024 * 1024;
const AT_ONCE = 3; // link lookups at a time (an opened reel gets one more)
const LOW = (Number(process.env.SWIPE_LOW_DISK_GB) || 5) * 1e9;
const FORMAT = 'best[ext=mp4][vcodec!=none][acodec!=none]/best[ext=mp4]/best';
const links = new Map(); // code -> { url, exp }
const jobs = new Map(); // code -> link lookup in progress
const failed = new Map(); // code -> { at, msg } (tried again after 10 minutes)
const queue = [];
let active = 0;

const bin = (n) => [path.join(os.homedir(), '.local/bin', n), `/opt/homebrew/bin/${n}`, `/usr/local/bin/${n}`].find((p) => fs.existsSync(p)) || n;
// yt-dlp from this HQ's own Python copy if there is one (~/Library/Application Support/HQ-<appId>/yt-dlp, made with
// `python3 -m venv … && …/bin/pip install 'yt-dlp[default]'`): it starts in 0.2 s. The single-file yt-dlp unpacks
// itself and macOS scans it on every run (about 11 s to start), so a Homebrew or pip yt-dlp is the next choice.
const YTDLP = [path.join(os.homedir(), 'Library', 'Application Support', APP_DIR_NAME, 'yt-dlp', 'bin', 'yt-dlp')].find((p) => fs.existsSync(p)) || bin('yt-dlp');
const okCode = (code) => /^[A-Za-z0-9_-]{5,80}$/.test(String(code || ''));
export const videoFile = (code) => (okCode(code) ? path.join(VIDEO_DIR, `${code}.mp4`) : null);
const why = (stderr, err) => (err?.code === 'ENOENT' ? 'yt-dlp isn\'t installed on this Mac' : /login|private|unavailable/i.test(stderr || '') ? 'Instagram wants a login for this one' : 'Instagram didn\'t send the video');

// Under 5 GB free on the Mac (checked at most once a minute). Turning low empties the reel folder.
let diskAt = 0;
let diskLow = false;
export function lowDisk() {
  if (Date.now() - diskAt > 60e3) {
    diskAt = Date.now();
    try {
      const s = fs.statfsSync(os.homedir());
      const was = diskLow;
      diskLow = s.bavail * s.bsize < LOW;
      if (diskLow && !was) emptyCache();
    } catch {}
  }
  return diskLow;
}
function emptyCache() {
  try { for (const n of fs.readdirSync(VIDEO_DIR)) if (n.endsWith('.mp4')) try { fs.unlinkSync(path.join(VIDEO_DIR, n)); } catch {} } catch {}
}

// Where a reel stands, answered at once (the request never waits): { url } to play (the Mac's copy, or Instagram's own
// link with streamed: true), { state: 'loading' } while the link is fetched (the player asks again every second), or
// { error } after two failed tries. `now` = someone opened it: it jumps the queue and its copy gets saved behind it.
export function videoState(code, { now = false } = {}) {
  const f = videoFile(code);
  if (!f) return { error: 'Not a post code' };
  const low = lowDisk();
  if (!low && fs.existsSync(f)) { const t = new Date(); try { fs.utimesSync(f, t, t); } catch {} return { url: `/swipe-videos/${encodeURIComponent(code)}.mp4` }; }
  const link = links.get(code);
  if (link && link.exp > Date.now() + 10 * 60e3) {
    if (now && !low) save(code);
    return { url: link.url, streamed: true };
  }
  const bad = failed.get(code);
  if (bad && Date.now() - bad.at < 10 * 60e3) return { error: bad.msg };
  const q = queue.findIndex((j) => j.code === code);
  if (q >= 0) { if (now && !queue[q].now) { const [j] = queue.splice(q, 1); j.now = true; queue.unshift(j); next(); } return { state: 'loading' }; }
  if (jobs.has(code)) return { state: 'loading' };
  // One more try before giving up; a hover dropped from the queue is simply forgotten.
  const job = lookup(code, now).catch((e) => (e.message === 'skipped' ? Promise.reject(e) : lookup(code, true)));
  jobs.set(code, job);
  job.then(() => failed.delete(code), (e) => { if (e.message !== 'skipped') failed.set(code, { at: Date.now(), msg: e.message }); }).finally(() => jobs.delete(code));
  return { state: 'loading' };
}

function lookup(code, now) {
  return new Promise((resolve, reject) => {
    const j = { code, resolve, reject, now };
    if (now) queue.unshift(j);
    else {
      queue.push(j);
      // Hovering across a row shouldn't line up dozens of lookups: drop the oldest hover beyond 6 waiting.
      while (queue.filter((x) => !x.now).length > 6) queue.splice(queue.findIndex((x) => !x.now), 1)[0].reject(new Error('skipped'));
    }
    next();
  });
}

function next() {
  while (queue.length && (active < AT_ONCE || (queue[0].now && active < AT_ONCE + 1))) {
    const { code, resolve, reject } = queue.shift();
    active++;
    execFile(YTDLP, ['-q', '--no-warnings', '--no-playlist', '-g', '-f', FORMAT, `https://www.instagram.com/p/${code}/`], { timeout: 60e3 }, (err, out, stderr) => {
      active--;
      const url = String(out || '').split('\n').find((l) => l.startsWith('https://'));
      if (!err && url) {
        const oe = url.match(/[?&]oe=([0-9A-Fa-f]+)/);
        links.set(code, { url, exp: oe ? parseInt(oe[1], 16) * 1000 : Date.now() + 12 * 3600e3 });
        if (links.size > 2000) links.delete(links.keys().next().value);
        resolve(url);
      } else reject(new Error(why(stderr, err)));
      next();
    });
  }
}

// Save an opened reel's copy on the Mac from the link it is already playing, one at a time, newest first.
const saves = [];
let saving = false;
function save(code) {
  const f = videoFile(code);
  if (!f || fs.existsSync(f) || saves.includes(code)) return;
  saves.unshift(code);
  if (saves.length > 10) saves.length = 10;
  saveNext();
}
function saveNext() {
  if (saving || !saves.length || lowDisk()) return;
  const code = saves.shift();
  const link = links.get(code);
  const f = videoFile(code);
  if (!link || fs.existsSync(f)) return saveNext();
  saving = true;
  fs.mkdirSync(VIDEO_DIR, { recursive: true });
  const tmp = path.join(VIDEO_DIR, `${code}.dl.mp4`);
  execFile('/usr/bin/curl', ['-sfL', '--max-time', '180', '-o', tmp, link.url], (err) => {
    saving = false;
    if (!err && fs.existsSync(tmp) && fs.statSync(tmp).size > 10e3) { fs.renameSync(tmp, f); trim(); }
    else try { fs.unlinkSync(tmp); } catch {}
    saveNext();
  });
}

function trim() {
  const files = fs.readdirSync(VIDEO_DIR).filter((n) => n.endsWith('.mp4') && !n.endsWith('.dl.mp4'))
    .map((n) => { const p = path.join(VIDEO_DIR, n); const s = fs.statSync(p); return { p, size: s.size, t: s.mtimeMs }; })
    .sort((a, b) => b.t - a.t);
  let total = 0;
  for (const x of files) {
    total += x.size;
    if (total > CAP) try { fs.unlinkSync(x.p); } catch {}
  }
}
