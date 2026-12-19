#!/usr/bin/env node
// hq: how Claude Code (and any script) reports work into HQ.
// Everything shows up live in the app's Activity feed and Pipeline.
// There is deliberately NO publish command: posting only happens from the app, by you.
//
//   hq status
//   hq list [--stage review]
//   hq add "Title" --kind reel|carousel|post|story [--stage idea|script|produce|review]
//          [--hook "…"] [--caption-file f.txt] [--script-file f.md] [--notes "…"] [--files a.jpg b.jpg]
//          [--day 2026-12-04 [--time 19:00]]   (planned day: puts it on the calendar; it does NOT schedule or post)
//   hq update <id> [--stage …] [--title …] [--hook …] [--caption-file …] [--script-file …] [--notes …] [--day … [--time …]]
//   hq attach <id> file1 [file2 …]        (copies into the post's Drive folder)
//   hq log "Cut the Inglewood reel to the beat" [--item <id>] [--verb edited]
//   hq plan <client-slug> plan.json        (one planned post per day; skips days that already have a post)
//   hq scan                                (re-read the Drive folder)
//   hq open [id]
//   hq queue                               (posts you approved in HQ that Claude must still send to Cook)
//   hq sent <id> <cook-post-id> [--platforms instagram,facebook]   (after scheduling it in Cook)
//   hq posted <id> instagram=https://… facebook=https://… …   (once it's live: card → published with the links)
//   hq translation <id> <folder> [--label English]   (a French carousel's English slides, same file names: the English
//                                    cover shows on the calendar and both versions side by side; --off takes it off)
//   hq refresh <id> [files…]              (after re-rendering a card's slides: HQ reads every file again; files = a new slide list)
//   hq cover <id> [--video posting-copy.mp4]   (the ONLY cover to send as cover_url: your pick, else the card's frame)
//   hq check <id> | --client <slug> [--day 2026-11-28] [--all]   (pre-flight: your rules as checks; exit 1 if any ✗)
//   hq restart [--open]                   (after ANY change to HQ: builds what changed, restarts the server and
//                                    reopens the app on the page you were on, so you never have to quit it yourself)
//   hq review [--day 2026-11-25] [--client jo-smith]   (brings the HQ app forward on Review mode: today's posts
//                                    one by one with Approve · next and Edits buttons; nothing is approved for you)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONFIG, PORT } from '../server/config.js';

const BASE = process.env.HQ_URL || `http://127.0.0.1:${PORT}`;
const [cmd, ...rest] = process.argv.slice(2);
const pos = [];
const opt = {};
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    if (k === 'files') { opt.files = []; while (rest[i + 1] && !rest[i + 1].startsWith('--')) opt.files.push(path.resolve(rest[++i])); }
    else opt[k] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  } else pos.push(a);
}
const read = (f) => (f ? fs.readFileSync(f, 'utf8') : undefined);
// --day YYYY-MM-DD [--time HH:MM] → an ISO time in this Mac's time zone (default 19:00, when posts usually go out)
const planned = () => (opt.day ? new Date(`${opt.day}T${opt.time || '19:00'}:00`).toISOString() : undefined);

async function call(p, method = 'GET', body, headers = {}) {
  let res;
  try {
    res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  } catch {
    console.error(`${CONFIG.appName} is not running. Start it: open the ${CONFIG.appName} app, or \`npm start\` in app/hq.`);
    process.exit(2);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) { console.error('HQ error:', data.error || res.statusText); process.exit(1); }
  return data;
}
const line = (i) => `${i.id}  ${i.stage.padEnd(10)} ${i.kind.padEnd(9)} ${i.title}${i.media?.length ? `  [${i.media.length} file${i.media.length > 1 ? 's' : ''}]` : ''}`;

const run = {
  async status() {
    const d = await call('/api/dashboard');
    console.log(`Instagram: ${d.connected ? 'connected @' + (d.profile?.username || '') : 'not connected'}`);
    console.log(`Posted this week ${d.rings.posted.value}/${d.rings.posted.goal} · Ready ${d.rings.banked.value} · Needs review ${d.needs.review.length} · Unanswered comments ${d.needs.comments} · DMs ${d.needs.dms}`);
    console.log('Pipeline:', Object.entries(d.pipeline).filter(([, n]) => n).map(([s, n]) => `${s} ${n}`).join(' · ') || 'empty');
  },
  async list() {
    const items = await call('/api/items');
    items.filter((i) => !opt.stage || i.stage === opt.stage).forEach((i) => console.log(line(i)));
  },
  async add() {
    const item = await call('/api/items', 'POST', {
      actor: 'claude', title: pos[0], kind: opt.kind || 'reel', stage: opt.stage || 'idea', hook: opt.hook, notes: opt.notes,
      caption: read(opt['caption-file']) ?? opt.caption, script: read(opt['script-file']) ?? opt.script,
      scheduled_at: planned(),
    });
    if (opt.files?.length) for (const f of opt.files) await upload(item.id, f);
    console.log(line(await call(`/api/items/${item.id}`)));
  },
  async update() {
    const body = { actor: 'claude' };
    for (const k of ['stage', 'title', 'hook', 'notes', 'kind']) if (opt[k]) body[k] = opt[k];
    if (opt['caption-file']) body.caption = read(opt['caption-file']);
    if (opt['script-file']) body.script = read(opt['script-file']);
    if (opt.day) body.scheduled_at = planned();
    if (['approved', 'scheduled', 'published'].includes(body.stage)) { console.error('Only you approve or schedule (in the app). Move it to "review" instead.'); process.exit(1); }
    console.log(line(await call(`/api/items/${pos[0]}`, 'PATCH', body)));
  },
  async attach() {
    for (const f of pos.slice(1)) await upload(pos[0], path.resolve(f));
    console.log(line(await call(`/api/items/${pos[0]}`)));
  },
  async log() {
    await call('/api/activity', 'POST', { actor: opt.actor || 'claude', verb: opt.verb || 'note', text: pos[0], item_id: opt.item });
    console.log('logged');
  },
  async plan() {
    const body = JSON.parse(fs.readFileSync(pos[1], 'utf8'));
    const r = await call(`/api/clients/${pos[0]}/plan`, 'POST', Array.isArray(body) ? { entries: body } : body);
    console.log(`planned ${r.added}, skipped ${r.skipped} (days that already had a post)`);
  },
  async scan() { console.log(await call('/api/library/scan', 'POST')); },
  // hq check <id> [<id> …] | --client <slug> [--day YYYY-MM-DD]: every pre-flight check, reading the video and slides now.
  // --audit runs every check on posted cards too (sops/daily-autonomy-review.md: would the checks have caught it?).
  // Prints ✗ (blocks posting), ! (have a look), ✓. Exit 1 while anything is ✗: fix it before `hq review`.
  async check() {
    let ids = pos;
    if (typeof opt.audit === 'string') { ids = [...ids, opt.audit]; opt.audit = true; } // `--audit <id>` reads the id as the flag's value
    if (!ids.length) {
      const items = await call('/api/items');
      const day = opt.day;
      ids = items.filter((i) => ['review', 'produce', 'approved', 'scheduled'].includes(i.stage) && (!opt.client || i.client === opt.client)
        && (!day || (i.scheduled_at || '').startsWith(day) || new Date(i.scheduled_at || 0).toLocaleDateString('en-CA') === day)).map((i) => i.id);
      if (!ids.length) { console.log('Nothing to check.'); return; }
    }
    let red = 0;
    for (const id of ids) {
      const r = await call(`/api/items/${id}/checks?wait=1${opt.audit ? '&audit=1' : ''}`);
      const fails = r.checks.filter((c) => !c.ok && c.level !== 'info');
      console.log(`\n${id}  ${r.title}  ${fails.length ? '' : '✓ all clear'}`);
      for (const c of r.checks) {
        if (c.level === 'info') continue;
        const mark = c.ok ? (c.overridden ? '✓ (you: fine)' : '✓') : c.level === 'error' ? '✗' : '!';
        if (!c.ok || opt.all) console.log(`  ${mark} ${c.label}`);
        if (!c.ok && c.level === 'error') red++;
      }
    }
    if (red) { console.log(`\n${red} red check${red > 1 ? 's' : ''}: fix before \`hq review\` (Schedule is blocked until then).`); process.exit(1); }
  },
  async refresh() {
    if (!pos[0]) { console.error('usage: hq refresh <id>'); process.exit(1); }
    const r = await call(`/api/items/${pos[0]}/media/refresh`, 'POST', { files: pos.slice(1).map((f) => path.resolve(f)) });
    if (r?.error) { console.error(r.error); process.exit(1); }
    console.log(`${r.media.length} slides read again${r.meta?.translation ? ` (+ ${r.meta.translation.media.length} ${r.meta.translation.label})` : ''}`);
  },
  async translation() {
    if (!pos[0] || (!pos[1] && !opt.off)) { console.error('usage: hq translation <id> <folder of English slides> [--label English] | --off'); process.exit(1); }
    const r = await call(`/api/items/${pos[0]}/translation`, 'POST', opt.off ? { dir: null } : { dir: path.resolve(pos[1]), label: opt.label || 'English' });
    if (r?.error && typeof r.error === 'string') { console.error(r.error); process.exit(1); }
    const t = r.meta?.translation;
    console.log(t ? `${t.label}: ${t.media.length} slides beside the card's ${r.media.length}` : 'Translation taken off');
  },
  // hq cover <id> [--video <posting copy>]: the one cover image to send as cover_url (Instagram, Facebook, TikTok).
  // your pick, else the frame HQ shows on the card. Never use meta.cover yourself. Open the file and look before sending.
  async cover() {
    if (!pos[0]) { console.error('usage: hq cover <id> [--video <posting copy>]'); process.exit(1); }
    const q = opt.video ? `?video=${encodeURIComponent(path.resolve(opt.video))}` : '';
    const r = await call(`/api/items/${pos[0]}/cover/post${q}`);
    console.log(r.file);
    console.error(`cover: ${r.source}. Open it and check it matches the card in HQ before sending.`);
  },
  async review() {
    const q = new URLSearchParams({ ...(opt.day ? { day: opt.day } : {}), ...(opt.client ? { client: opt.client } : {}), t: String(Date.now()) });
    const hash = `#/review?${q}`;
    const items = await call('/api/items');
    const local = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    const day = opt.day || local(new Date());
    const open = items.filter((i) => i.stage === 'review' && (!opt.client || i.client === opt.client));
    const dayN = open.filter((i) => i.scheduled_at && local(i.scheduled_at) === day).length;
    const n = dayN || open.length;
    await call('/api/ui/open', 'POST', { hash });
    try { execFileSync('open', ['-a', CONFIG.appName]); } catch { execFileSync('open', [`${BASE.replace('127.0.0.1', 'localhost')}/${hash}`]); }
    await new Promise((r) => setTimeout(r, 2500)); // a window that was just launched misses the first nudge
    await call('/api/ui/open', 'POST', { hash });
    console.log(`Opened ${CONFIG.appName} on Review: ${n} post${n === 1 ? '' : 's'} ${dayN ? `for ${day}` : 'waiting (none dated that day)'}${opt.client ? ` · ${opt.client}` : ''}`);
  },
  async queue() {
    const items = await call('/api/items');
    const q = items.filter((i) => ['approved', 'scheduled'].includes(i.stage) && i.meta?.cook?.status === 'waiting')
      .sort((a, b) => (a.scheduled_at || '').localeCompare(b.scheduled_at || ''));
    if (!q.length) return console.log('Nothing waiting for Cook.');
    for (const i of q) console.log(`${line(i)}  ·  ${i.meta.cook.now ? 'POST NOW' : i.scheduled_at ? 'at ' + new Date(i.scheduled_at).toLocaleString('en-CA') : 'NO DAY SET'}  ·  ${i.client}`);
  },
  async sent() {
    const it = await call(`/api/items/${pos[0]}`);
    const cook = { ...(it.meta?.cook || {}), status: 'sent', postId: pos[1], sent: new Date().toISOString(), ...(opt.platforms ? { platforms: String(opt.platforms).split(',') } : {}) };
    await call(`/api/items/${pos[0]}`, 'PATCH', { actor: 'claude', meta: { ...(it.meta || {}), cook } });
    await call('/api/activity', 'POST', { actor: 'claude', verb: 'scheduled', text: `Sent “${it.title}” to Cook${opt.platforms ? ' (' + opt.platforms + ')' : ''}`, item_id: pos[0] });
    console.log(line(await call(`/api/items/${pos[0]}`)));
  },
  async posted() {
    const posts = Object.fromEntries(pos.slice(1).map((a) => { const k = a.indexOf('='); return [a.slice(0, k), a.slice(k + 1)]; }));
    const r = await call(`/api/items/${pos[0]}/posted`, 'POST', { posts, via: opt.via || 'Cook' });
    if (r.error) { console.error(r.error); process.exit(1); }
    console.log(line(r));
  },
  restart() {
    const script = new URL('./restart.sh', import.meta.url).pathname;
    try { execFileSync('bash', [script, ...(opt.open ? ['--open'] : [])], { stdio: 'inherit' }); } catch { process.exit(1); }
  },
  async open() { execFileSync('open', [`${BASE.replace('127.0.0.1', 'localhost')}/#/today${pos[0] ? '?item=' + pos[0] : ''}`]); },
};

async function upload(id, file) {
  await call(`/api/items/${id}/media`, 'POST', fs.readFileSync(file), { 'Content-Type': 'application/octet-stream', 'x-filename': encodeURIComponent(path.basename(file)) });
}

if (!run[cmd]) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(cmd ? 1 : 0);
}
await run[cmd]();
