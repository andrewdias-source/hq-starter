// HQ server: API + UI on http://localhost:<port> (hq.config.json; bound to this Mac only).
import http from 'node:http';
import { removedDir } from './removedbin.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, env, writeEnv } from './env.js';
import { CONFIG, PORT, feature, publicConfig, musicDir, REPO_ROOT } from './config.js';
import {
  db, bus, now, log, activity, getItem, listItems, createItem, updateItem, deleteItem,
  getSetting, setSetting, allSettings, changed,
} from './db.js';
import { checkItem, STAGE_ORDER, optionGroups, translatedThumb } from '../src/lib/meta.js';
import * as IG from './instagram.js';
import { probe, THUMB_DIR, UPLOAD_DIR, COVER_DIR, isDataless, freeGB, grabFrame, suggestedFrames, coverFromImage } from './media.js';
import { scanLibrary } from './library.js';
import { publishItem, startScheduler } from './publisher.js';
import { syncAll, startSync } from './sync.js';
import { hostStatus } from './mediahost.js';
import * as EditsApi from './edits.js';
import { preflight, captionStamp } from './preflight.js';
import { listPhotoSets, getPhotoSet, savePicks, photoThumb } from './photos.js';
import { swipeHome, swipePosts, swipePost, swipeAccounts, briefFor, SWIPE_THUMBS, swipeBoard, swipeBoardAccounts, swipeStats } from './swipe.js';
import { tregBalance, refreshState, startRefresh } from './swipestatus.js';
import { makeFromSwipe, isPlanning, claudeSignedOut, madeFromSwipe } from './swipemake.js';
import { videoFile, videoState } from './swipevideo.js';
import { streamCover } from './swipeposter.js';
import { listStylePicks, saveStylePick, stylePickFile, editSlide, fontFile } from './stylepicks.js';
import { listTests, saveTest, labFile, copyPicks } from './videolab.js';
import { listListings, listProjects, getProject, createProject, saveProject, queueRender, cancelRender, renderQueue, markShot, attachClip, useTake, buildVideo, saveToDrive, describePhotos, needLook, reelFile, copyToEdits, startRenderWorker } from './reelmaker.js';
import { formatsBoard, formatDetail, looksBoard, makeFromFormat, tagCard, formatsOfPost } from './formats.js';
import { clientStats } from './clientstats.js';
import { startRemix, remixBuilt, remixYes, remixNo, remixBoard } from './remix.js';
import { slidePages, cardPageFile, editCardSlide } from './slidepages.js';
import { swapIn, toBench, onBench } from './bench.js';
import { tidyClientWeekly, listClients, parseProfile, scanClient, scanAllClients, clientSummary, addLead, updateLead, writeCaptions, isWriting, syncClientFollowers, profileSections, onboarding, setOnboarding, importPlan, avatarPath, brandPath, setSitecheck } from './clients.js';

const DIST = path.join(ROOT, 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.json': 'application/json', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.webmanifest': 'application/manifest+json' };

// ---------- helpers ----------
const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
const readJson = async (req) => { const b = await readBody(req); return b.length ? JSON.parse(b.toString()) : {}; };

function streamFile(req, res, file, cache = 'no-cache') {
  if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? +range[1] : 0;
    const end = range[2] ? +range[2] : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': cache });
    return fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': cache });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

const startOfWeek = (d = new Date()) => { const x = new Date(d); const wd = (x.getDay() + 6) % 7; x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - wd); return x; };
const parse = (s) => (s ? JSON.parse(s) : null);

function mediaRows() {
  return db.prepare('SELECT * FROM ig_media ORDER BY timestamp DESC').all().map((m) => ({ ...m, insights: parse(m.insights) || {}, children: parse(m.children) }));
}

// ---------- aggregates ----------
function inboxList() {
  const media = new Map(db.prepare('SELECT id, thumbnail_url, media_url, media_type, permalink, caption FROM ig_media').all().map((m) => [m.id, m]));
  const comments = db.prepare('SELECT * FROM ig_comments WHERE parent_id IS NULL AND mine = 0 ORDER BY timestamp DESC LIMIT 300').all()
    .map((c) => {
      const m = media.get(c.media_id) || {};
      return { type: 'comment', id: c.id, username: c.username, text: c.text, time: c.timestamp, hidden: !!c.hidden, likes: c.like_count,
        needsReply: !c.answered && !c.done && !c.hidden, done: !!c.done,
        post: { id: c.media_id, thumb: m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url || m.thumbnail_url, permalink: m.permalink, caption: (m.caption || '').slice(0, 90) } };
    });
  const dms = db.prepare('SELECT * FROM ig_threads ORDER BY updated_time DESC LIMIT 100').all().map((t) => ({
    type: 'dm', id: t.id, username: t.other_username || 'Instagram user', text: t.last_text, time: t.updated_time,
    needsReply: !t.last_from_me && !t.done, done: !!t.done, lastFromMe: !!t.last_from_me,
    windowEnds: t.last_inbound ? new Date(Date.parse(t.last_inbound) + 24 * 3600e3).toISOString() : null,
  }));
  return [...dms, ...comments].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

function dashboard() {
  const all = listItems();
  const items = all.filter((i) => i.client === IG.HOUSE);
  const weekStart = startOfWeek();
  const week = (d) => d && Date.parse(d) >= weekStart.getTime();
  const posts = mediaRows();
  const postedThisWeek = IG.connected()
    ? posts.filter((p) => week(p.timestamp) && p.product_type !== 'STORY').length
    : items.filter((i) => i.stage === 'published' && week(i.published_at)).length;
  const banked = items.filter((i) => ['approved', 'scheduled'].includes(i.stage)).length;
  const inbox = inboxList();
  const recent = inbox.filter((x) => Date.parse(x.time) > Date.now() - 7 * 86400e3);
  const replied = recent.filter((x) => !x.needsReply).length;

  const snaps = db.prepare('SELECT * FROM snapshots ORDER BY day DESC LIMIT 60').all().reverse();
  const sum = (arr, k) => arr.reduce((a, s) => a + (s[k] || 0), 0);
  const last7 = posts.filter((p) => Date.parse(p.timestamp) > Date.now() - 7 * 86400e3);
  const prev7 = posts.filter((p) => { const t = Date.parse(p.timestamp); return t <= Date.now() - 7 * 86400e3 && t > Date.now() - 14 * 86400e3; });
  const views = (arr) => arr.reduce((a, p) => a + (p.insights.views || 0), 0);
  const reachSeries = snaps.slice(-30).map((s) => s.reach || 0);

  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(weekStart); d.setDate(d.getDate() + i); return d; });
  const sameDay = (iso, d) => iso && new Date(iso).toDateString() === d.toDateString();
  const weekDays = days.map((d) => ({
    date: d.toISOString(),
    items: items.filter((i) => sameDay(i.scheduled_at, d) || sameDay(i.published_at, d))
      .map((i) => ({ id: i.id, title: i.title, kind: i.kind, stage: i.stage, thumb: (i.meta?.coverSource && i.meta?.cover) || translatedThumb(i) || i.media[0]?.thumb, trial: i.trial })),
    posts: posts.filter((p) => sameDay(p.timestamp, d) && !items.some((i) => i.ig_media_id === p.id))
      .map((p) => ({ id: p.id, thumb: p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url, type: p.product_type, permalink: p.permalink, views: p.insights.views })),
  }));

  const nextUp = items.filter((i) => i.stage === 'scheduled' && i.scheduled_at).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at))[0]
    || items.filter((i) => i.stage === 'approved')[0] || null;

  return {
    connected: IG.connected(),
    freeGB: +freeGB().toFixed(1),
    profile: getSetting('profile') || null,
    settings: allSettings(),
    rings: {
      posted: { value: postedThisWeek, goal: getSetting('goal_posts_per_week') },
      banked: { value: banked, goal: getSetting('goal_bank_days') },
      replied: { value: replied, total: recent.length },
    },
    needs: {
      review: all.filter((i) => i.stage === 'review' && !onBench(i)).map(slim), // bench pieces wait on the client page (bench.js)
      failed: all.filter((i) => i.stage === 'failed').map(slim),
      comments: inbox.filter((x) => x.type === 'comment' && x.needsReply).length,
      dms: inbox.filter((x) => x.type === 'dm' && x.needsReply).length,
    },
    nextUp: nextUp && slim(nextUp),
    kpis: {
      followers: { value: snaps.at(-1)?.followers ?? getSetting('profile')?.followers_count ?? null, series: snaps.map((s) => s.followers).filter((x) => x != null) },
      views7: { value: views(last7), prev: views(prev7), series: last7.map((p) => p.insights.views || 0).reverse() },
      reach: { value: sum(snaps.slice(-7), 'reach'), prev: sum(snaps.slice(-14, -7), 'reach'), series: reachSeries },
      engagement: (() => {
        const r = last7.reduce((a, p) => a + (p.insights.reach || 0), 0);
        const i = last7.reduce((a, p) => a + (p.insights.total_interactions || 0), 0);
        const r2 = prev7.reduce((a, p) => a + (p.insights.reach || 0), 0);
        const i2 = prev7.reduce((a, p) => a + (p.insights.total_interactions || 0), 0);
        return { value: r ? i / r : null, prev: r2 ? i2 / r2 : null, series: last7.map((p) => (p.insights.reach ? (p.insights.total_interactions || 0) / p.insights.reach : 0)).reverse() };
      })(),
    },
    pipeline: Object.fromEntries(STAGE_ORDER.map((s) => [s, items.filter((i) => i.stage === s).length])),
    week: weekDays,
    activity: activity({ limit: 40 }),
    syncedAt: getSetting('synced_at') || null,
    syncStatus: getSetting('sync_status') || {},
  };
}
const slim = (i) => ({ id: i.id, client: i.client, title: i.title, kind: i.kind, stage: i.stage, thumb: (i.meta?.coverSource && i.meta?.cover) || translatedThumb(i) || i.media[0]?.thumb || (i.media.length ? i.meta?.cover : null), count: i.media.length,
  trial: i.trial, scheduled_at: i.scheduled_at, created_by: i.created_by, error: i.error, duration: i.media[0]?.duration, cover: (i.media.length && i.meta?.cover) || null });

function insights() {
  const posts = mediaRows().map((p) => ({
    id: p.id, type: p.product_type, mediaType: p.media_type, permalink: p.permalink, time: p.timestamp,
    thumb: p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url || p.thumbnail_url, caption: (p.caption || '').slice(0, 140),
    likes: p.like_count, comments: p.comments_count, ...p.insights,
  }));
  return { posts, snapshots: db.prepare('SELECT * FROM snapshots ORDER BY day DESC LIMIT 90').all().reverse(), profile: getSetting('profile') };
}

// Drive folder name for new items: "Nov19 Title"
const folderName = (title) => `${new Date().toLocaleString('en-US', { month: 'short' })}${new Date().getDate()} ${title}`.replace(/[\\/:*?"<>|]/g, '-').slice(0, 80);

// ---------- routes ----------
const routes = [];
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

on('GET', '/api/dashboard', () => dashboard());
// The app's name, your own account, the label for clients and which screens are on (hq.config.json; no secrets).
on('GET', '/api/config', () => publicConfig());
on('GET', '/api/items', (_, req, url) => { const c = url.searchParams.get('client'); return listItems().filter((i) => !c || i.client === c); });
// Checks = Instagram's own limits (checkItem) + the owner's rules as pre-flight checks (server/preflight.js).
const allChecks = async (i, opts) => [...checkItem(i).filter((c) => !['caption', 'caption-len'].includes(c.id)), ...await preflight(i, parseProfile(i.client), opts)];
// Clients with no channels in Cook are posted by hand by the owner, so the post viewer shows Approve instead of
// Schedule / Post now.
// Optional: cook-accounts.json at the top of the HQ folder lists which clients post through Cook ({ clients: { <slug>: { accounts: {…} } } }).
const COOK_FILE = path.join(REPO_ROOT, 'cook-accounts.json');
function postsByHand(slug) {
  if (!slug) return false;
  try { return !Object.keys(JSON.parse(fs.readFileSync(COOK_FILE, 'utf8')).clients?.[slug]?.accounts || {}).length; } catch { return false; }
}
on('GET', '/api/items/:id', async ({ id }) => { const i = getItem(id); return i && { ...i, byHand: postsByHand(i.client), checks: await allChecks(i), activity: activity({ itemId: id, limit: 30 }), writing: isWriting(id) || isPlanning(id), clientInfo: parseProfile(i.client) }; });
// hq check: run every check now, reading the files if needed (slower; for Claude before `hq review`).
// ?video=<path> reads another export in place of the card's video, card unchanged (e.g. to re-run the checks on an
// earlier, flawed version against the card it belonged to).
on('GET', '/api/items/:id/checks', async ({ id }, req, url) => {
  let i = getItem(id); if (!i) return null;
  const alt = url.searchParams.get('video');
  if (alt && !fs.existsSync(alt)) return { error: `No such file: ${alt}` };
  if (alt) i = { ...i, media: (i.media || []).map((m) => (m.type === 'video' ? { ...m, path: alt, size: fs.statSync(alt).size } : m)) };
  return { id, title: i.title, checks: await allChecks(i, { wait: url.searchParams.get('wait') === '1', audit: url.searchParams.get('audit') === '1' }) };
});
// The owner's "It's fine" on one failed line: it counts as passed for this post from now on.
on('POST', '/api/items/:id/checks/ok', async ({ id }, req) => {
  const b = await readJson(req); const i = getItem(id); if (!i || !b.check) return null;
  const meta = { ...(i.meta || {}), checksOk: { ...(i.meta?.checksOk || {}), [b.check]: b.ok === false ? undefined : true } };
  updateItem(id, { meta });
  log('owner', 'checked', b.ok === false ? `Unmarked “${b.label || b.check}” on “${i.title}”` : `Marked “${b.label || b.check}” as fine on “${i.title}”`, id);
  return { ok: true };
});
// ---- Open in Edits (Meta's video editor on this Mac) ----
// Edits' own automation server opens the exact project (server/edits.js). Without it: bring Edits forward,
// or pass the post's video file to Edits through macOS.
const EDITS = feature('edits') ? EditsApi.EDITS_APP : '/nonexistent/Edits.app'; // the Edits app integration is off unless features.edits
// Pull the HQ window to a screen (Claude uses this through `hq review` when content is ready).
// Only in-app routes ("#/..."): the window just changes its hash, nothing else happens.
on('POST', '/api/ui/open', async (_, req) => {
  const { hash } = await readJson(req);
  if (!/^#\/[\w\-\/?=&.%]*$/.test(hash || '')) return { error: 'hash must look like #/review' };
  bus.emit('change', `ui:${hash}`);
  return { ok: true, hash };
});
on('GET', '/api/items/:id/edits', async ({ id }) => {
  const item = getItem(id);
  if (!item) return null;
  if (!fs.existsSync(EDITS)) return { installed: false };
  try {
    const p = EditsApi.matchProject(item, parseProfile(item.client), await EditsApi.projects());
    return { installed: true, running: true, project: p && { id: p.id, name: p.name } };
  } catch { return { installed: true, running: false, project: null }; }
});
on('POST', '/api/items/:id/edits', async ({ id }, req) => {
  const { mode } = await readJson(req);
  const item = getItem(id);
  if (!item) return null;
  if (!fs.existsSync(EDITS)) return { error: 'Edits is not installed on this Mac' };
  const run = (args) => new Promise((res, rej) => execFile('open', args, (e) => (e ? rej(e) : res())));
  if (mode !== 'file') {
    try {
      const r = await EditsApi.openForItem(item, parseProfile(item.client));
      if (r.project) log('owner', 'edits', `Opened “${r.project.name}” in Edits`, id);
      return { ok: true, ...r };
    } catch (e) { await run(['-a', EDITS]); return { ok: true, project: null, reason: e.message }; }
  }
  if (mode === 'file') {
    const v = item.media.find((m) => m.type === 'video');
    if (!v || !fs.existsSync(v.path)) return { error: 'This post has no video file on this Mac' };
    if (isDataless(v.path) && freeGB() < 5) return { error: 'The video is in the cloud and the disk is too full to download it' };
    await run(['-a', EDITS, v.path]);
    log('owner', 'edits', `Sent the video of “${item.title}” to Edits`, id);
    return { ok: true, file: path.basename(v.path) };
  }
});
// The Edits app icon, for the button (converted once from the app bundle; not stored in the repo).
on('GET', '/api/edits/available', () => ({ installed: fs.existsSync(EDITS) }));

on('POST', '/api/items/:id/captions', async ({ id }, req) => { const b = await readJson(req); writeCaptions(id, b.ask || '', b.only || null); return { ok: true, writing: true }; });

// Clients
on('GET', '/api/clients', () => listClients().map((c) => {
  const s = clientSummary(c.slug);
  const items = listItems().filter((i) => i.client === c.slug);
  const next = items.filter((i) => i.scheduled_at && Date.parse(i.scheduled_at) > Date.now()).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at))[0];
  const last = items.filter((i) => i.stage === 'published').sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
  return { ...c, days: s.days, filled: s.filled, leads30: s.leads30, hot30: s.hot30, followers: s.followers, newFollowers: s.newFollowers,
    review: items.filter((i) => i.stage === 'review' && !onBench(i)).length, count: items.length,
    cover: ((next || last)?.meta?.coverSource && (next || last)?.meta?.cover) || translatedThumb(next || last) || (next || last)?.media?.[0]?.thumb || ((next || last)?.media?.length ? (next || last)?.meta?.cover : null) || null, nextAt: next?.scheduled_at || null };
}));
on('GET', '/api/clients/:slug', ({ slug }, req, url) => {
  const client = listClients().find((c) => c.slug === slug);
  if (!client) return null;
  const summary = clientSummary(slug, url.searchParams.get('month'));
  return { client, summary, items: listItems().filter((i) => i.client === slug), brand: profileSections(slug), onboarding: onboarding(slug) };
});
on('PATCH', '/api/clients/:slug/onboarding/:step', async ({ slug, step }, req) => setOnboarding(slug, step, await readJson(req)));
on('POST', '/api/clients/:slug/plan', async ({ slug }, req) => { const b = await readJson(req); return importPlan(slug, b.entries || [], b); });
on('POST', '/api/clients/:slug/scan', ({ slug }) => scanClient(slug));
on('GET', '/api/clients/:slug/scan-preview', ({ slug }) => scanClient(slug, { dryRun: true }));
on('GET', '/api/clients/:slug/stats', ({ slug }) => clientStats(slug));
on('GET', '/api/clients/:slug/stylepicks', ({ slug }) => listStylePicks(slug));
// Video lab (server/videolab.js): AI video models side by side on the same photos
on('GET', '/api/videolab', () => listTests());
on('POST', '/api/videolab/:id', async ({ id }, req) => saveTest(id, await readJson(req)));
on('POST', '/api/videolab/:id/edits', ({ id }) => copyPicks(id));
// Reel maker (server/reelmaker.js, #/make): listing photos → picked shots with a crop and a camera move → AI clips → one video
on('GET', '/api/reelmaker', () => ({ projects: listProjects(), listings: listListings() }));
on('GET', '/api/reelmaker/queue', () => renderQueue());
on('GET', '/api/reelmaker/look', () => needLook());
on('POST', '/api/reelmaker', async (_, req) => createProject(await readJson(req)));
on('GET', '/api/reelmaker/:id', ({ id }) => getProject(id));
on('POST', '/api/reelmaker/:id', async ({ id }, req) => saveProject(id, await readJson(req)));
on('POST', '/api/reelmaker/:id/render', async ({ id }, req) => queueRender(id, await readJson(req)));
on('POST', '/api/reelmaker/:id/look', async ({ id }, req) => describePhotos(id, await readJson(req)));
on('POST', '/api/reelmaker/:id/video', async ({ id }) => buildVideo(id));
on('POST', '/api/reelmaker/:id/drive', ({ id }) => saveToDrive(id));
on('POST', '/api/reelmaker/:id/edits', ({ id }) => copyToEdits(id));
if (feature('reelMaker')) startRenderWorker(); // sends queued shots to the video-model APIs, makes test clips (server/reelproviders.js)
on('POST', '/api/reelmaker/:id/shots/:shot', async ({ id, shot }, req) => markShot(id, shot, await readJson(req)));
on('POST', '/api/reelmaker/:id/shots/:shot/cancel', ({ id, shot }) => cancelRender(id, shot));
on('POST', '/api/reelmaker/:id/shots/:shot/take', async ({ id, shot }, req) => useTake(id, shot, (await readJson(req)).file));
on('POST', '/api/reelmaker/:id/shots/:shot/clip', async ({ id, shot }, req) => {
  let meta = {};
  try { meta = JSON.parse(decodeURIComponent(req.headers['x-meta'] || '{}')); } catch {}
  return attachClip(id, shot, await readBody(req), meta);
});
on('POST', '/api/clients/:slug/stylepicks/:id', async ({ slug, id }, req) => saveStylePick(slug, id, await readJson(req), PORT));
on('POST', '/api/clients/:slug/stylepicks/:id/edit', async ({ slug, id }, req) => editSlide(slug, id, await readJson(req), PORT));
on('POST', '/api/clients/:slug/sitecheck', async ({ slug }, req) => setSitecheck(slug, await readJson(req)));
// "Check now" on a client page: run the website check for that one client (it saves its own result through the route above).
const checking = new Set();
on('POST', '/api/clients/:slug/sitecheck/run', ({ slug }) => {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('Bad client');
  if (checking.has(slug)) return { running: true };
  if (!fs.existsSync(path.join(REPO_ROOT, 'scripts', 'listings-check.py'))) return { error: 'No website check is set up (scripts/listings-check.py)' };
  checking.add(slug);
  return new Promise((resolve) => execFile('python3', [path.join(ROOT, '..', '..', 'scripts', 'listings-check.py'), slug], { cwd: path.join(ROOT, '..', '..'), timeout: 240e3, maxBuffer: 4e6 }, (err, out) => {
    checking.delete(slug);
    resolve({ ok: !err, report: String(out || '').slice(-4000), error: err ? String(err.message).slice(0, 300) : null, sitecheck: parseProfile(slug).sitecheck });
  }));
});
on('POST', '/api/leads', async (_, req) => addLead(await readJson(req)));
on('PATCH', '/api/leads/:id', async ({ id }, req) => updateLead(id, await readJson(req)));
on('DELETE', '/api/leads/:id', ({ id }) => { db.prepare('DELETE FROM leads WHERE id = ?').run(id); changed('clients'); return { ok: true }; });
on('POST', '/api/items', async (_, req) => {
  const b = await readJson(req);
  // Same rule as PATCH: any named agent (hub, a builder…) is Claude. A card made for a client keeps its client and
  // day (without them, option cards would land on the house calendar with no day).
  const actor = b.actor && b.actor !== 'owner' ? 'claude' : 'owner';
  const item = createItem({ title: b.title || 'Untitled', kind: b.kind || 'reel', stage: b.stage || 'idea', hook: b.hook, caption: b.caption,
    script: b.script, notes: b.notes, pillar: b.pillar, created_by: actor, source_dir: b.source_dir,
    ...(b.client ? { client: b.client } : {}), ...(b.scheduled_at ? { scheduled_at: b.scheduled_at } : {}) });
  if (b.files?.length) {
    const media = [];
    for (const f of b.files) if (fs.existsSync(f)) media.push(await probe(f));
    updateItem(item.id, { media });
  }
  log(actor, 'created', `New ${item.kind}: “${item.title}”`, item.id);
  return getItem(item.id);
});
on('PATCH', '/api/items/:id', async ({ id }, req) => {
  const b = await readJson(req);
  const before = getItem(id);
  if (!before) return null;
  // The owner's own edits come from the HQ app with no actor. Anything that names itself (claude, content-checker,
  // a builder, spec…) is an agent, so an agent's caption fix is never recorded as the owner's edit (meta.edited) and the
  // meta it sends (hook options) is kept.
  const actor = b.actor && b.actor !== 'owner' ? 'claude' : 'owner';
  delete b.actor;
  if (b.captions && actor === 'owner') b.meta = { ...before.meta, ...(b.meta || {}), edited: true };
  if (b.captions?.instagram !== undefined) b.caption = b.captions.instagram;
  if (b.stage === 'published' || b.stage === 'publishing') delete b.stage; // only the publisher sets these
  if (b.stage === 'scheduled' && !b.scheduled_at && !before.scheduled_at) return { error: 'Pick a time first' };
  // Rule 2 for captions (preflight.js approvedCaptionsCheck): the owner approving or scheduling a card, or editing a caption
  // on one they approved, stamps the captions they saw; any other stage move clears the stamp.
  const okStage = (s) => ['approved', 'scheduled'].includes(s);
  if (actor === 'owner' && ((b.stage && b.stage !== before.stage && okStage(b.stage)) || (b.captions && !b.stage && okStage(before.stage)))) {
    b.meta = { ...(b.meta || before.meta || {}), approvedCaptions: { at: new Date().toISOString(), h: captionStamp(b.captions || before.captions) } };
  } else if (b.stage && b.stage !== before.stage && (b.meta || before.meta)?.approvedCaptions && !(okStage(b.stage) && okStage(before.stage))) {
    const { approvedCaptions, ...rest } = b.meta || before.meta;
    b.meta = rest;
  }
  // Unschedule (or moved back) before Claude sent it to Cook: off the queue.
  if (actor === 'owner' && b.stage && b.stage !== 'scheduled' && before.meta?.cook?.status === 'waiting') {
    const { cook, via, ...rest } = b.meta || before.meta || {};
    b.meta = rest; // taken back before Claude sent it: off the queue
  }
  const item = updateItem(id, b);
  if (b.stage && b.stage !== before.stage) log(actor, 'moved', `“${item.title}” → ${b.stage}`, id, { from: before.stage, to: b.stage });
  // Approved: its files appear in the client's Drive week folder; un-approved: they leave it (weekfolders.js).
  if (b.stage && b.stage !== before.stage && item.client) setTimeout(() => { try { tidyClientWeekly(item.client); } catch (e) { console.error('weekly', e.message); } }, 0);
  else if (b.scheduled_at && b.scheduled_at !== before.scheduled_at) log(actor, 'scheduled', `“${item.title}” set for ${new Date(b.scheduled_at).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`, id);
  if (feature('edits') && b.scheduled_at && b.scheduled_at !== before.scheduled_at && item.kind === 'reel') renameEditsProject(before, item);
  return { ...item, checks: checkItem(item) };
});
// The reel's Edits project follows its card's day (edits.js renameForMove). Edits closed: the rename waits on the card.
async function renameEditsProject(before, item) {
  const client = listClients().find((c) => c.slug === item.client);
  try {
    const r = await EditsApi.renameForMove(before, item, client);
    const { editsRename, ...meta } = getItem(item.id).meta || {};
    if (r.project?.id) updateItem(item.id, { meta: { ...meta, editsProject: r.project.id, editsName: r.project.name || r.project.from } });
    else if (editsRename) updateItem(item.id, { meta });
    if (r.project?.from) log('claude', 'renamed', `Edits project “${r.project.from}” → “${r.project.name}”`, item.id);
  } catch (e) {
    if (e.code === 'down' || e.code === 'nosetup') {
      const cur = getItem(item.id);
      updateItem(item.id, { meta: { ...cur.meta, editsRename: { from: cur.meta?.editsRename?.from || before.scheduled_at, to: item.scheduled_at } } });
    }
  }
}
async function retryEditsRenames() {
  for (const i of listItems().filter((x) => x.meta?.editsRename)) {
    await renameEditsProject({ ...i, scheduled_at: i.meta.editsRename.from }, i);
  }
}

// A post that went out through Cook (Claude published it on the owner's go-ahead): record it as posted, with its live links.
// The PATCH route never sets 'published' (only a real publish may); this does, and only for a post the owner approved or scheduled.
// The bench (server/bench.js): a finished piece with no day swaps onto one; a dated post goes back to the bench.
on('POST', '/api/items/:id/swap', async ({ id }, req) => {
  const b = await readJson(req);
  const before = getItem(id);
  const r = swapIn(id, { day: b.day, replace: b.replace, actor: b.actor && b.actor !== 'owner' ? 'claude' : 'owner' });
  if (r?.item && before?.kind === 'reel') renameEditsProject(before, r.item);
  return r;
});
on('POST', '/api/items/:id/bench', async ({ id }, req) => toBench(id, { actor: ((await readJson(req)).actor || 'owner') === 'owner' ? 'owner' : 'claude' }));
on('POST', '/api/items/:id/posted', async ({ id }, req) => {
  const b = await readJson(req);
  const item = getItem(id);
  if (!item) return null;
  if (!['approved', 'scheduled', 'publishing'].includes(item.stage)) return { error: 'Only a post you approved or scheduled can be marked posted' };
  const posts = b.posts || {};
  if (!Object.keys(posts).length) return { error: 'Give the live links: {"posts": {"instagram": "https://…"}}' };
  const meta = { ...(item.meta || {}), posts: { ...(item.meta?.posts || {}), ...posts }, postedVia: b.via || 'Cook' };
  if (meta.cook) meta.cook = { ...meta.cook, status: 'sent' };
  const at = b.at || new Date().toISOString();
  const updated = updateItem(id, { stage: 'published', published_at: at, permalink: posts.instagram || Object.values(posts)[0], meta, error: null });
  log('claude', 'published', `Posted “${item.title}” on ${Object.keys(posts).join(', ')}`, id);
  return updated;
});
on('DELETE', '/api/items/:id', ({ id }) => { const i = getItem(id); deleteItem(id); log('owner', 'deleted', `Deleted “${i?.title}”`); return { ok: true }; });

// ---- reel cover: Suggested · Choose frame · Upload image ----
const coverVideo = (item) => item?.media?.find((m) => m.type === 'video');
const setCover = (item, c) => {
  const meta = { ...item.meta };
  for (const k of ['cover', 'coverFile', 'coverSec', 'coverSource']) delete meta[k];
  return updateItem(item.id, { meta: c ? { ...meta, ...c } : meta });
};
// A carousel's second language (meta.translation, src/lib/meta.js `translated`): every image in `dir`, matched to the
// card's own slides by file name. { dir: null } takes it off.
on('POST', '/api/items/:id/translation', async ({ id }, req) => {
  const b = await readJson(req); const item = getItem(id);
  if (!item) return null;
  const meta = { ...item.meta };
  if (!b.dir) { delete meta.translation; return updateItem(id, { meta }); }
  if (!fs.existsSync(b.dir)) return { error: `No folder ${b.dir}` };
  const files = fs.readdirSync(b.dir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && !f.startsWith('.')).sort();
  const media = [];
  for (const f of files) media.push(await probe(path.join(b.dir, f)));
  const missing = item.media.filter((m) => m.type === 'image' && !media.some((t) => t.name === m.name)).map((m) => m.name);
  meta.translation = { label: b.label || 'English', baseLabel: b.baseLabel || 'Français', dir: b.dir, media };
  log('claude', 'edited', `${meta.translation.label} version beside “${item.title}” (${media.length} slides${missing.length ? `, ${missing.length} with no match: ${missing.join(', ')}` : ''})`, id);
  return updateItem(id, { meta });
});
on('GET', '/api/items/:id/cover/suggested', async ({ id }) => {
  const item = getItem(id); const v = coverVideo(item);
  if (!v) return { error: 'This post has no video' };
  if (isDataless(v.path)) return { error: 'The video is still downloading from Drive. Try again in a minute.' };
  return { frames: await suggestedFrames(v.path, v.duration) };
});
on('POST', '/api/items/:id/cover', async ({ id }, req) => {
  const item = getItem(id); const v = coverVideo(item);
  const b = await readJson(req);
  if (!v) return { error: 'This post has no video' };
  const sec = Math.min(Math.max(0, +b.sec || 0), (v.duration || 1) - 0.05);
  const key = crypto.createHash('sha1').update(v.path + (v.mtime || '')).digest('hex').slice(0, 12);
  const f = await grabFrame(v.path, sec, `${key}-${Math.round(sec * 1000)}`);
  log('owner', 'cover', `Cover for “${item.title}”: frame at ${sec.toFixed(1)} s`, id);
  return setCover(item, { cover: f.thumb, coverFile: f.full, coverSec: +sec.toFixed(3), coverSource: b.source === 'suggested' ? 'suggested' : 'frame' });
});
on('POST', '/api/items/:id/cover/upload', async ({ id }, req) => {
  const item = getItem(id);
  const name = path.basename(decodeURIComponent(req.headers['x-filename'] || 'cover.jpg'));
  const src = path.join(COVER_DIR, `${id}-upload-${Date.now()}-${name}`);
  fs.writeFileSync(src, await readBody(req));
  const f = await coverFromImage(src, `${id}-upload-${Date.now()}`);
  fs.rmSync(src, { force: true });
  log('owner', 'cover', `Cover for “${item.title}”: uploaded image`, id);
  return setCover(item, { cover: f.thumb, coverFile: f.full, coverSource: 'upload' });
});
on('DELETE', '/api/items/:id/cover', ({ id }) => setCover(getItem(id), null));
// The ONE cover image to send to Cook / Instagram / Facebook / TikTok (`hq cover <id>`).
// The owner's pick (meta.coverSource) if there is one; otherwise the exact frame HQ shows on the card
// (the video at min(1 s, a third of the way in), the same time as media.js thumbnail()).
// meta.cover on its own is never used: on old cards it was a stale frame from an earlier draft
// (a post once went out with one). ?video=<path> grabs that frame from the posting copy instead.
on('GET', '/api/items/:id/cover/post', async ({ id }, req) => {
  const item = getItem(id); const v = coverVideo(item);
  if (!item) return { error: 'No such post' };
  if (!v) return { error: 'This post has no video' };
  const m = item.meta || {};
  const alt = new URL(req.url, 'http://x').searchParams.get('video');
  const file = alt || v.path;
  if (alt && !fs.existsSync(alt)) return { error: `No such file: ${alt}` };
  if (m.coverSource === 'upload') {
    if (!m.coverFile || !fs.existsSync(m.coverFile)) return { error: 'A cover was uploaded but its file is missing: upload it again in HQ' };
    return { file: m.coverFile, thumb: m.cover, source: 'The owner uploaded this cover in HQ' };
  }
  const picked = m.coverSource && m.coverSec != null;
  // No pick = the opening frame, the very first frame. It used to be 1 s, which on a fast cut is already shot 2.
  const sec = picked ? m.coverSec : 0;
  if (picked && !alt && m.coverFile && fs.existsSync(m.coverFile)) return { file: m.coverFile, thumb: m.cover, sec, source: `The owner picked the frame at ${sec.toFixed(1)} s in HQ` };
  if (isDataless(file)) return { error: 'The video is cloud-only in Drive: pass --video <the local posting copy>' };
  const st = fs.statSync(file);
  const key = crypto.createHash('sha1').update(file + st.mtimeMs).digest('hex').slice(0, 12);
  const f = await grabFrame(file, sec, `${key}-${Math.round(sec * 1000)}`);
  return { file: f.full, thumb: f.thumb, sec, source: picked ? `The owner picked the frame at ${sec.toFixed(1)} s in HQ` : `no cover picked: the opening frame at ${sec.toFixed(1)} s, the same one HQ shows on the card` };
});

// Edit text on a carousel slide (post viewer → Edit text): server/slidepages.js
on('GET', '/api/items/:id/pages', async ({ id }) => slidePages(id));
on('POST', '/api/items/:id/slides/:idx/edit', async ({ id, idx }, req) => editCardSlide(id, idx, await readJson(req), PORT));

on('POST', '/api/items/:id/media', async ({ id }, req) => {
  let item = getItem(id);
  const name = path.basename(decodeURIComponent(req.headers['x-filename'] || 'upload.bin'));
  let dir = item.source_dir && fs.existsSync(item.source_dir) && fs.statSync(item.source_dir).isDirectory() ? item.source_dir : null;
  const lib = getSetting('library_dir');
  // The house account's own posts get a folder in its Drive library folder; client posts keep attachments in the HQ's
  // uploads folder (their Drive 01 Weekly is imported by date, so files there would create a second post).
  if (!dir && item.client === IG.HOUSE && lib && fs.existsSync(lib)) {
    dir = path.join(lib, folderName(item.title));
    fs.mkdirSync(dir, { recursive: true });
    item = updateItem(id, { source_dir: dir });
  }
  if (!dir) { dir = path.join(UPLOAD_DIR, id); fs.mkdirSync(dir, { recursive: true }); }
  let dest = path.join(dir, name);
  if (fs.existsSync(dest)) dest = path.join(dir, `${Date.now()}-${name}`);
  fs.writeFileSync(dest, await readBody(req));
  const m = await probe(dest);
  const media = [...item.media, m];
  const kind = item.media.length === 0 && item.stage === 'idea' ? (m.type === 'video' ? 'reel' : item.kind) : item.kind;
  log('owner', 'added', `Added ${m.type} to “${item.title}”`, id);
  return updateItem(id, { media, kind });
});
// A build re-rendered its slides in place (same paths): read every file again so the card's thumbnails, sizes and
// cache keys follow, English beside it too (meta.translation). Nothing is added or reordered.
// {files:[paths]}: the rebuild changed the slide list itself (a slide added or renamed): those files, in that order.
on('POST', '/api/items/:id/media/refresh', async ({ id }, req) => {
  const item = getItem(id);
  if (!item) return null;
  const { files } = await readJson(req);
  const media = [];
  if (files?.length) {
    const gone = files.filter((f) => !fs.existsSync(f));
    if (gone.length) return { error: `Not on this Mac: ${gone.map((f) => path.basename(f)).join(', ')}. Nothing changed.` }; // a missing file must never empty a card
    for (const f of files) media.push(await probe(f));
  }
  else for (const m of item.media) media.push(m.path && fs.existsSync(m.path) ? { ...m, ...(await probe(m.path)) } : m);
  const tr = item.meta?.translation;
  const patch = { media };
  if (tr?.media?.length) {
    const tmedia = [];
    for (const m of tr.media) tmedia.push(m.path && fs.existsSync(m.path) ? { ...m, ...(await probe(m.path)) } : m);
    patch.meta = { ...item.meta, translation: { ...tr, media: tmedia } };
  }
  log('claude', 'refreshed', `Read the slides of “${item.title}” again`, id);
  return updateItem(id, patch);
});
on('POST', '/api/items/:id/media/order', async ({ id }, req) => {
  const { order } = await readJson(req);
  const item = getItem(id);
  return updateItem(id, { media: order.map((i) => item.media[i]).filter(Boolean) });
});
// Keep one option slide (a cover, an end) and move the others in its group to _removed (never deleted); {undo: true}
// puts the last pick back, so approving options is quick.
on('POST', '/api/items/:id/media/pick', async ({ id }, req) => {
  const b = await readJson(req);
  const item = getItem(id);
  const meta = { ...(item.meta || {}) };
  const undo = [...(meta.optionUndo || [])];
  if (b.undo) {
    const last = undo.pop();
    if (!last) return { error: 'Nothing to undo' };
    const media = [...item.media];
    for (const r of [...last.removed].sort((a, z) => a.index - z.index)) {
      if (fs.existsSync(r.binPath) && !fs.existsSync(r.entry.path)) fs.renameSync(r.binPath, r.entry.path);
      media.splice(Math.min(r.index, media.length), 0, r.entry);
    }
    if (meta.coverOptions && last.coverOptions) meta.coverOptions = last.coverOptions;
    meta.optionUndo = undo;
    log('owner', 'edited', `Brought back the other options on “${item.title}”`, id);
    return updateItem(id, { media, meta });
  }
  const keep = +b.keep;
  const g = optionGroups(item.media).get(keep);
  if (!g) return { error: 'That slide has no other options' };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const removed = [];
  for (const i of g.members.filter((i) => i !== keep)) {
    const m = item.media[i];
    let binPath = null;
    if (m && fs.existsSync(m.path)) {
      const bin = removedDir(path.dirname(m.path));
      fs.mkdirSync(bin, { recursive: true });
      binPath = path.join(bin, fs.existsSync(path.join(bin, m.name)) ? `${path.parse(m.name).name} ${stamp}${path.extname(m.name)}` : m.name);
      fs.renameSync(m.path, binPath);
    }
    removed.push({ index: i, entry: m, binPath });
  }
  const kept = item.media[keep];
  const coverOptions = meta.coverOptions;
  if (coverOptions && g.label === 'Cover') meta.coverOptions = coverOptions.map((o) => ({ ...o, current: o.file === kept.name }));
  undo.push({ at: new Date().toISOString(), keep: kept.path, label: g.label, letter: g.letter, removed, coverOptions });
  meta.optionUndo = undo.slice(-10);
  log('owner', 'picked', `${g.label} option ${g.letter} kept on “${item.title}”`, id);
  return updateItem(id, { media: item.media.filter((_, i) => !removed.some((r) => r.index === i)), meta });
});
on('DELETE', '/api/items/:id/media/:idx', ({ id, idx }) => {
  const item = getItem(id);
  const m = item.media[+idx];
  // Never delete the owner's files: move them to a _removed folder (outside a client's shared Drive folder: removedbin.js).
  if (m && fs.existsSync(m.path)) {
    const bin = removedDir(path.dirname(m.path));
    fs.mkdirSync(bin, { recursive: true });
    fs.renameSync(m.path, path.join(bin, path.basename(m.path)));
  }
  return updateItem(id, { media: item.media.filter((_, i) => i !== +idx) });
});

// Cut slides from a carousel right in the post viewer, and bring them back. The file moves to _removed (never
// deleted); meta.removedSlides remembers where it sat. meta.xImages counts slides by number, so it follows every cut.
// The carousel's order as built: kept from the first cut on, so a slide put back lands in its own place.
const slideOrder = (item) => {
  const known = item.meta?.slideOrder || [];
  const gone = (item.meta?.removedSlides || []).map((r) => r.entry?.path).filter(Boolean);
  const all = known.length ? [...known] : [...item.media.map((x) => x.path)];
  // a slide added since: after the slide before it on the card
  item.media.forEach((x, k) => { if (!all.includes(x.path)) { const prev = item.media[k - 1]?.path; all.splice(prev ? all.indexOf(prev) + 1 : 0, 0, x.path); } });
  for (const g of gone) if (!all.includes(g)) all.push(g);
  return all;
};
const shiftX = (xi, from, by) => (Array.isArray(xi) ? xi.map((x) => (+x >= from ? +x + by : +x)) : xi);
on('POST', '/api/items/:id/slides/remove', async ({ id }, req) => {
  const { index, path: want } = await readJson(req);
  const item = getItem(id);
  if (item.stage === 'published') return { error: 'This post is already live' };
  // By the slide's file, not only its position: a second quick tap must never cut the slide that moved into that place
  const i = want ? item.media.findIndex((x) => x.path === want) : +index, m = item.media[i];
  if (want && i < 0) return { error: 'That slide is already removed' };
  if (!m || m.type !== 'image') return { error: 'No such slide' };
  if (item.media.filter((x) => x.type === 'image').length < 2) return { error: 'That is the last slide' };
  let binPath = null;
  if (fs.existsSync(m.path)) {
    const bin = removedDir(path.dirname(m.path));
    fs.mkdirSync(bin, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    binPath = path.join(bin, `${path.parse(m.name || m.path).name} ${stamp}${path.extname(m.path)}`);
    fs.renameSync(m.path, binPath);
  }
  const meta = { ...(item.meta || {}) };
  meta.slideOrder = slideOrder(item);
  const n = i + 1, xi = meta.xImages, inX = Array.isArray(xi) && xi.some((x) => +x === n);
  if (Array.isArray(xi)) meta.xImages = shiftX(xi.filter((x) => +x !== n), n + 1, -1);
  meta.removedSlides = [...(meta.removedSlides || []), { entry: m, binPath, index: i, after: item.media[i - 1]?.path || null, inX, at: new Date().toISOString() }].slice(-40);
  log('owner', 'edited', `Removed slide ${n} from “${item.title}”`, id);
  return updateItem(id, { media: item.media.filter((_, k) => k !== i), meta });
});
on('POST', '/api/items/:id/slides/restore', async ({ id }, req) => {
  const { n, key } = await readJson(req);
  const item = getItem(id);
  if (item.stage === 'published') return { error: 'This post is already live' };
  const meta = { ...(item.meta || {}) };
  const list = [...(meta.removedSlides || [])];
  // By the removed file (key), not its place in the list: the list shifts after every put-back, so a quick second tap
  // could bring back a different slide
  const k = key ? list.findIndex((x) => (x.binPath || x.entry?.path) === key) : +n;
  const r = list[k];
  if (!r) return { error: key ? 'That slide is already back' : 'Nothing to bring back' };
  if (item.media.some((x) => x.path === r.entry.path)) { list.splice(k, 1); meta.removedSlides = list; updateItem(id, { meta }); return { error: 'That slide is already in the post' }; }
  if (r.binPath && fs.existsSync(r.binPath) && !fs.existsSync(r.entry.path)) fs.renameSync(r.binPath, r.entry.path);
  if (!fs.existsSync(r.entry.path)) return { error: `The file is gone: ${r.binPath || r.entry.path}` };
  // Fresh size and time, so its picture address is its own (a slide added without them showed another slide's image)
  const fresh = await probe(r.entry.path, { force: true }).catch(() => null);
  if (fresh) r.entry = { ...r.entry, size: fresh.size, mtime: fresh.mtime, w: fresh.w || r.entry.w, h: fresh.h || r.entry.h };
  const media = [...item.media];
  // Back where it was in the carousel as built, even when the slide before it was cut too (otherwise a slide could
  // come back after the one that followed it)
  const order = slideOrder(item);
  const rank = (x) => { const k = order.indexOf(x.path); return k < 0 ? Infinity : k; };
  const mine = rank(r.entry);
  let at = mine === Infinity ? Math.min(r.index, media.length) : media.findIndex((x) => rank(x) > mine);
  if (at < 0) at = media.length;
  media.splice(at, 0, r.entry);
  meta.slideOrder = order;
  if (Array.isArray(meta.xImages)) {
    meta.xImages = shiftX(meta.xImages, at + 1, 1);
    if (r.inX) meta.xImages = [...meta.xImages, at + 1].sort((x, z) => x - z);
  }
  list.splice(k, 1);
  meta.removedSlides = list;
  log('owner', 'edited', `Brought slide ${at + 1} back on “${item.title}”`, id);
  return updateItem(id, { media, meta });
});

on('POST', '/api/items/:id/publish', async ({ id }, req) => {
  // Posting goes through Cook. Cook has no API key for outside apps, so HQ can't
  // call it: Schedule / Post now mark the post approved + scheduled with meta.cook.status 'waiting', and Claude sends it
  // to Cook (`hq queue`, then social_schedule / social_publish with full-quality files), then sets status 'sent'.
  // HQ's own Instagram-API publisher (publisher.js) only runs for meta.via === 'instagram', which nothing sets now.
  const b = await readJson(req);
  if (req.headers['x-hq-ui'] !== 'owner') return { error: 'Publishing only happens from the HQ app, by the owner.' };
  const item = getItem(id);
  const red = (await allChecks(item)).filter((c) => !c.ok && c.level === 'error');
  if (red.length) return { error: `Fix first: ${red.map((c) => c.label).join(' · ')}` };
  const at = b.at || new Date().toISOString();
  const meta = { ...(item.meta || {}), via: 'cook', cook: { status: 'waiting', now: !b.at, asked: new Date().toISOString() }, approvedCaptions: { at: new Date().toISOString(), h: captionStamp(item.captions) } };
  updateItem(id, { stage: 'scheduled', scheduled_at: at, error: null, meta });
  const when = new Date(at).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  log('owner', 'scheduled', b.at ? `Approved + scheduled “${item.title}” for ${when} · waiting for Claude to send it to Cook` : `Approved “${item.title}” to post now · waiting for Claude to send it to Cook`, id);
  return getItem(id);
});

on('GET', '/api/activity', (_, req, url) => activity({ limit: +(url.searchParams.get('limit') || 80) }));
on('POST', '/api/activity', async (_, req) => {
  const b = await readJson(req);
  log(b.actor || 'claude', b.verb || 'note', b.text, b.item_id || null, b.meta || null);
  return { ok: true };
});

// Inbox
on('GET', '/api/inbox', () => inboxList());
on('GET', '/api/inbox/dm/:id', ({ id }) => ({
  thread: db.prepare('SELECT * FROM ig_threads WHERE id = ?').get(id),
  messages: db.prepare('SELECT * FROM ig_messages WHERE thread_id = ? ORDER BY created_time ASC').all(id).map((m) => ({ ...m, attachments: parse(m.attachments) })),
}));
on('GET', '/api/inbox/comment/:id', ({ id }) => ({
  comment: db.prepare('SELECT * FROM ig_comments WHERE id = ?').get(id),
  replies: db.prepare('SELECT * FROM ig_comments WHERE parent_id = ? ORDER BY timestamp ASC').all(id),
}));
on('POST', '/api/inbox/comment/:id/reply', async ({ id }, req) => {
  const { text } = await readJson(req);
  const r = await IG.replyToComment(id, text);
  const c = db.prepare('SELECT * FROM ig_comments WHERE id = ?').get(id);
  db.prepare('INSERT OR IGNORE INTO ig_comments(id, media_id, parent_id, username, text, timestamp, mine, answered) VALUES(?,?,?,?,?,?,1,1)')
    .run(r.id, c?.media_id, id, getSetting('profile')?.username || 'me', text, now());
  db.prepare('UPDATE ig_comments SET answered = 1 WHERE id = ?').run(id);
  log('owner', 'replied', `Replied to @${c?.username}: “${text.slice(0, 60)}”`);
  changed('inbox');
  return { ok: true };
});
on('POST', '/api/inbox/comment/:id/hide', async ({ id }, req) => {
  const { hide } = await readJson(req);
  await IG.hideComment(id, !!hide);
  db.prepare('UPDATE ig_comments SET hidden = ? WHERE id = ?').run(hide ? 1 : 0, id);
  changed('inbox');
  return { ok: true };
});
on('DELETE', '/api/inbox/comment/:id', async ({ id }) => {
  await IG.deleteComment(id);
  db.prepare('DELETE FROM ig_comments WHERE id = ? OR parent_id = ?').run(id, id);
  log('owner', 'deleted', 'Deleted a comment');
  changed('inbox');
  return { ok: true };
});
on('POST', '/api/inbox/:type/:id/done', async ({ type, id }, req) => {
  const { done } = await readJson(req);
  db.prepare(`UPDATE ${type === 'dm' ? 'ig_threads' : 'ig_comments'} SET done = ? WHERE id = ?`).run(done ? 1 : 0, id);
  changed('inbox');
  return { ok: true };
});
on('POST', '/api/inbox/dm/:id/send', async ({ id }, req) => {
  const { text } = await readJson(req);
  const t = db.prepare('SELECT * FROM ig_threads WHERE id = ?').get(id);
  const r = await IG.sendMessage(t.other_id, text);
  db.prepare('INSERT OR IGNORE INTO ig_messages(id, thread_id, from_id, text, created_time, mine) VALUES(?,?,?,?,?,1)').run(r.message_id || crypto.randomUUID(), id, env('IG_USER_ID'), text, now());
  db.prepare('UPDATE ig_threads SET last_text = ?, last_from_me = 1, updated_time = ? WHERE id = ?').run(text, now(), id);
  log('owner', 'replied', `DM to @${t.other_username}: “${text.slice(0, 60)}”`);
  changed('inbox');
  return { ok: true };
});

// Photo picks for new posts (server/photos.js, #/photos): Claude picks first, the owner taps yes/no.
on('GET', '/api/photos', () => listPhotoSets());
on('GET', '/api/photos/:id', ({ id }) => getPhotoSet(id));
on('POST', '/api/photos/:id/picks', async ({ id }, req) => savePicks(id, await readJson(req)));

// Swipe file (read-only library from scripts/swipe/) + "Make it like this"
on('GET', '/api/swipe', () => swipeHome());
on('GET', '/api/swipe/posts', (_, req, url) => swipePosts({ view: url.searchParams.get('view') || 'saves', q: url.searchParams.get('q') || '',
  group: url.searchParams.get('group') || '', by: url.searchParams.get('by') || '' }));
on('GET', '/api/swipe/accounts', () => swipeAccounts());
on('GET', '/api/swipe/post/:code', ({ code }) => swipePost(code) || { error: 'Not in the swipe file' });
on('GET', '/api/swipe/board', (_, req, url) => {
  const g = (k, d = '') => url.searchParams.get(k) ?? d;
  const b = swipeBoard({ file: g('file', 'clients'), sort: g('sort', 'top'), format: g('format'), days: +g('days', '365'), fit: g('fit'), group: g('group'),
    saved: g('saved') === '1', q: g('q'), hits: g('hits'), offset: +g('offset', '0'), limit: Math.min(+g('limit', '60'), 200) });
  for (const p of b.posts || []) p.formats = formatsOfPost(g('file', 'clients'), p.code);
  return b;
});
on('GET', '/api/swipe/made', () => madeFromSwipe());
// Formats and Looks (formats.js): the swipe file's repeatable ideas and visual styles, with our cards in each.
on('GET', '/api/swipe/formats', (_, req, url) => formatsBoard({ file: url.searchParams.get('file') || 'clients', clients: listClients() }));
on('GET', '/api/swipe/formats/:id', ({ id }, req, url) => formatDetail(id, { file: url.searchParams.get('file') || 'clients', clients: listClients(), kind: url.searchParams.get('kind') || '' }));
on('POST', '/api/swipe/formats/:id/make', async ({ id }, req) => { const b = await readJson(req); return makeFromFormat(id, { clients: b.clients || [], kind: b.kind || '', all: listClients() }); });
on('GET', '/api/remix', () => remixBoard(listClients()));
on('POST', '/api/remix/start', async (_, req) => { const b = await readJson(req); return startRemix(String(b.code || ''), { clients: b.clients || [], run: b.run, kind: b.kind, why: b.why }); });
on('POST', '/api/remix/:id/built', async ({ id }, req) => remixBuilt(id, await readJson(req)));
on('POST', '/api/remix/:id/yes', ({ id }) => remixYes(id));
on('POST', '/api/remix/:id/no', async ({ id }, req) => remixNo(id, (await readJson(req)).reason));
on('GET', '/api/swipe/looks', (_, req, url) => looksBoard({ clients: listClients(), client: url.searchParams.get('client') || '' }));
on('POST', '/api/items/:id/tag', async ({ id }, req) => tagCard(id, await readJson(req)));
// The numbers, the live treg balance and the Refresh button's state (swipestatus.js).
on('GET', '/api/swipe/stats', async (_, req, url) => ({
  ...swipeStats(url.searchParams.get('file') || 'clients'),
  treg: await tregBalance({ fresh: url.searchParams.get('fresh') === '1' }), refresh: await refreshState(),
}));
on('POST', '/api/swipe/refresh', async () => { const r = await startRefresh(); return { refresh: r, treg: await tregBalance({ fresh: true }) }; });
// A reel plays inside HQ: download it once (swipevideo.js), then /swipe-videos/<code>.mp4 streams it.
on('POST', '/api/swipe/post/:code/video', ({ code }, _req, url) => videoState(code, { now: url.searchParams.get('now') === '1' }));
on('GET', '/api/swipe/board/accounts', (_, req, url) => swipeBoardAccounts({ file: url.searchParams.get('file') || 'clients', fit: url.searchParams.get('fit') || '' }));
// Make it for one or more clients: {clients: [...], kind, title, mode: 'claude' | 'idea', note}
on('POST', '/api/swipe/post/:code/make-many', async ({ code }, req) => {
  const b = await readJson(req);
  const known = new Set(listClients().map((x) => x.slug));
  const clients = (b.clients || []).filter((s) => known.has(s));
  if (!clients.length) return { error: 'Pick at least one client' };
  const made = makeFromSwipe(code, { clients, kind: b.kind, title: b.title, mode: b.mode === 'idea' ? 'idea' : 'claude', note: String(b.note || '').slice(0, 1000) });
  return { made: made.map((i) => ({ id: i.id, client: i.client, title: i.title, scheduled_at: i.scheduled_at })), signedOut: claudeSignedOut() };
});
on('POST', '/api/swipe/post/:code/make', async ({ code }, req) => {
  const b = await readJson(req);
  const c = listClients().find((x) => x.slug === b.client);
  if (!c) return { error: 'Pick a client' };
  const brief = briefFor(code, c.name, c.slug);
  if (!brief) return { error: 'Not in the swipe file' };
  const kind = ['reel', 'carousel', 'post', 'story'].includes(b.kind) ? b.kind : brief.post.format === 'image' ? 'post' : brief.post.format;
  const item = createItem({ title: String(b.title || '').trim() || `Like @${brief.post.username}`, kind, stage: 'idea', client: c.slug,
    notes: brief.text, created_by: 'owner', meta: { ref: { code, url: brief.post.url, username: brief.post.username, thumb: brief.post.thumb, x: brief.post.x } } });
  log('owner', 'created', `New idea from the swipe file: “${item.title}” (like @${brief.post.username})`, item.id);
  return item;
});

// Insights + Instagram feed
on('GET', '/api/insights', () => insights());
on('GET', '/api/ig/media', () => mediaRows());
on('GET', '/api/ig/limit', () => IG.publishingLimit());

// Sync + library
on('POST', '/api/sync', () => { syncAll({ full: true }); return { ok: true }; });
on('POST', '/api/library/scan', async () => scanLibrary());

// Settings + connection
on('GET', '/api/disk', () => ({ freeGB: +freeGB().toFixed(1) }));
// Song library (Drive, names only, nothing downloaded) + an optional ranking file (rankFile below).
on('GET', '/api/music', () => {
  const dir = musicDir();
  if (!dir) return { library: [], top: [], unknown: [], updated: null };
  const library = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mp3|m4a|wav|aac)$/i.test(f) && !/dryrun|hook-/i.test(f))
    .map((f) => f.replace(/\.(mp3|m4a|wav|aac)$/i, '').replace(/\s*\((Official|Lyric|Lyrics|Remaster|From|from|feat)[^)]*\)/g, '').replace(/\s+\d$/, '').replace(/_/g, ':').trim()).sort() : [];
  const rankFile = path.join(ROOT, '..', '..', 'docs', 'music-library.json');
  const rank = fs.existsSync(rankFile) ? JSON.parse(fs.readFileSync(rankFile, 'utf8')) : {};
  return { library, top: rank.top || [], unknown: rank.unknown_top || [], updated: rank.updated || null };
});
on('GET', '/api/settings', async () => ({
  settings: allSettings(), connected: IG.connected(), username: env('IG_USERNAME') || null,
  tokenExpires: env('IG_TOKEN_EXPIRES_AT') || null, hasApp: !!env('IG_APP_ID'),
  appId: env('IG_APP_ID') || null, host: await hostStatus(), redirectUri: `http://localhost:${PORT}/auth/instagram/callback`,
  syncStatus: getSetting('sync_status') || {}, syncedAt: getSetting('synced_at') || null,
}));
on('PATCH', '/api/settings', async (_, req) => {
  const b = await readJson(req);
  const allowed = ['goal_posts_per_week', 'goal_bank_days', 'default_post_time', 'library_dir', 'handle', 'quick_replies'];
  for (const [k, v] of Object.entries(b)) if (allowed.includes(k)) setSetting(k, v);
  changed('settings');
  return allSettings();
});
on('POST', '/api/connect/token', async (_, req) => {
  const { token, client } = await readJson(req);
  const acct = client || IG.HOUSE;
  // One token can cover several Instagram accounts: pick the one that belongs to this client.
  const want = acct === IG.HOUSE ? getSetting('handle') : (listClients().find((c) => c.slug === acct)?.instagram || undefined);
  const profile = await IG.saveToken(String(token || '').trim(), null, acct, want);
  log('owner', 'connected', `Instagram connected: @${profile.username}${acct === IG.HOUSE ? '' : ` (${acct})`}`);
  if (acct === IG.HOUSE) syncAll({ full: true }); else syncClientFollowers();
  return { ok: true, username: profile.username };
});
on('POST', '/api/connect/app', async (_, req) => {
  const { appId, appSecret } = await readJson(req);
  writeEnv({ IG_APP_ID: String(appId || '').trim(), IG_APP_SECRET: String(appSecret || '').trim() });
  return { ok: true };
});
on('POST', '/api/connect/disconnect', async (_, req) => {
  const { client } = await readJson(req);
  IG.forget(client || IG.HOUSE);
  log('owner', 'disconnected', `Instagram disconnected${client && client !== IG.HOUSE ? ` (${client})` : ''}`);
  changed('settings');
  return { ok: true };
});

// ---------- server ----------
let oauthState = null;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = decodeURIComponent(url.pathname);
  try {
    if (p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      // Tell the window which UI build is live; after a rebuild + restart it sees a new one and reloads itself.
      try { res.write(`data: ${JSON.stringify({ what: 'hello', build: String(fs.statSync(path.join(DIST, 'index.html')).mtimeMs) })}\n\n`); } catch {}
      const fn = (what) => res.write(`data: ${JSON.stringify({ what, at: now() })}\n\n`);
      bus.on('change', fn);
      const ping = setInterval(() => res.write(': ping\n\n'), 25e3);
      req.on('close', () => { bus.off('change', fn); clearInterval(ping); });
      return;
    }
    if (p === '/auth/instagram/start') {
      oauthState = crypto.randomBytes(12).toString('hex');
      res.writeHead(302, { Location: IG.authorizeUrl(`http://localhost:${PORT}/auth/instagram/callback`, oauthState) });
      return res.end();
    }
    if (p === '/auth/instagram/callback') {
      const code = url.searchParams.get('code');
      if (!code || url.searchParams.get('state') !== oauthState) { res.writeHead(302, { Location: '/#/connect?error=denied' }); return res.end(); }
      const profile = await IG.exchangeCode(code, `http://localhost:${PORT}/auth/instagram/callback`);
      log('owner', 'connected', `Instagram connected: @${profile.username}`);
      syncAll({ full: true });
      res.writeHead(302, { Location: '/#/connect?connected=1' });
      return res.end();
    }
    // The card's second creative (meta.extraMedia: e.g. a video for X + LinkedIn beside the carousel).
    // A version to compare against (meta.compare: e.g. a reel at saturation −20 beside the current export, side by side).
    const cm = p.match(/^\/media\/([^/]+)\/c$/);
    if (cm) return streamFile(req, res, getItem(cm[1])?.meta?.compare?.media?.path);
    const cn = p.match(/^\/media\/([^/]+)\/c\/(\d+)$/); // one of several versions (meta.compare.list)
    if (cn) return streamFile(req, res, getItem(cn[1])?.meta?.compare?.list?.[+cn[2]]?.media?.path);
    // A slide the owner cut from a carousel (meta.removedSlides[k]), to look at it big before putting it back
    const rm = p.match(/^\/media\/([^/]+)\/r\/(\d+)$/);
    if (rm) { const r = getItem(rm[1])?.meta?.removedSlides?.[+rm[2]]; return streamFile(req, res, r?.binPath && fs.existsSync(r.binPath) ? r.binPath : r?.entry?.path); }
    // The same slide in the other language (meta.translation.media[n]: the English beside the French)
    const tm = p.match(/^\/media\/([^/]+)\/t\/(\d+)$/);
    if (tm) return streamFile(req, res, getItem(tm[1])?.meta?.translation?.media?.[+tm[2]]?.path);
    const xm = p.match(/^\/media\/([^/]+)\/x\/(\d+)$/);
    if (xm) return streamFile(req, res, getItem(xm[1])?.meta?.extraMedia?.media?.[+xm[2]]?.path);
    const media = p.match(/^\/media\/([^/]+)\/(\d+)$/);
    if (media) {
      const f = getItem(media[1])?.media[+media[2]]?.path;
      if (f && isDataless(f) && freeGB() < 5) { res.writeHead(507); return res.end(); }
      return streamFile(req, res, f);
    }
    if (p.startsWith('/thumbs/')) return streamFile(req, res, path.join(THUMB_DIR, path.basename(p)), 'max-age=31536000, immutable');
    if (p.startsWith('/avatars/')) return streamFile(req, res, avatarPath(p), 'no-cache');
    if (p.startsWith('/brand/')) return streamFile(req, res, brandPath(p), 'no-cache');
    if (p.startsWith('/photo-thumbs/')) return streamFile(req, res, photoThumb(p), 'max-age=86400');
    if (p.startsWith('/stylepicks/')) return streamFile(req, res, stylePickFile(p), 'no-cache');
    if (p.startsWith('/videolab/')) return streamFile(req, res, labFile(p), 'no-cache');
    if (p.startsWith('/reelmaker/')) return streamFile(req, res, reelFile(p), 'no-cache');
    if (p.startsWith('/fonts/')) return streamFile(req, res, fontFile(p), 'max-age=86400');
    if (p.startsWith('/cardpages/')) return streamFile(req, res, cardPageFile(p), 'no-cache');
    if (p.startsWith('/swipe-thumbs/')) return streamFile(req, res, path.join(SWIPE_THUMBS, path.basename(p)), 'no-cache');
    if (p.startsWith('/swipe-ig/')) return streamCover(path.basename(decodeURIComponent(p), '.jpg'), res);
    if (p.startsWith('/swipe-videos/')) return streamFile(req, res, videoFile(path.basename(decodeURIComponent(p), '.mp4')), 'max-age=86400');
    if (p === '/app-icons/edits.png') {
      const out = path.join(ROOT, 'data', 'edits-icon.png');
      if (!fs.existsSync(out) && fs.existsSync(EDITS)) {
        const icns = path.join(EDITS, 'Contents/Resources/BaselMacAppIcon.icns');
        await new Promise((r) => execFile('sips', ['-s', 'format', 'png', '-Z', '128', icns, '--out', out], () => r()));
      }
      return streamFile(req, res, out, 'max-age=86400');
    }

    if (p.startsWith('/api/')) {
      for (const r of routes) {
        const m = r.method === req.method && p.match(r.re);
        if (!m) continue;
        const out = await r.fn(m.groups || {}, req, url);
        if (out === null || out === undefined) return send(res, 404, { error: 'Not found' });
        return send(res, out.error ? 400 : 200, out);
      }
      return send(res, 404, { error: 'No such endpoint' });
    }

    // UI
    let file = path.join(DIST, p === '/' ? 'index.html' : p);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('Run `npm run build` in app/hq first.'); }
    return streamFile(req, res, file, p.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache');
  } catch (e) {
    console.error(p, e);
    send(res, e.status && e.status < 500 ? 400 : 500, { error: e.message, code: e.code || null });
  }
});

server.listen(PORT, '127.0.0.1', async () => {
  console.log(`${CONFIG.appName} → http://localhost:${PORT}`);
  setSetting('server_started', now());
  // Recover anything stuck mid-publish from a previous run.
  for (const i of listItems().filter((x) => x.stage === 'publishing')) updateItem(i.id, { stage: 'failed', error: 'HQ restarted while publishing. Check Instagram before retrying.' });
  scanLibrary().catch((e) => console.error('library', e.message));
  scanAllClients().catch((e) => console.error('clients', e.message));
  setInterval(() => scanLibrary().catch(() => {}), 5 * 60e3);
  if (feature('edits')) setInterval(() => retryEditsRenames().catch(() => {}), 10 * 60e3);
  setInterval(() => scanAllClients().catch(() => {}), 10 * 60e3);
  setTimeout(() => syncClientFollowers(), 8000);
  setInterval(() => syncClientFollowers(), 60 * 60e3);
  startScheduler();
  startSync();
});
