// The bench: extra finished pieces the owner can swap onto the calendar when one beats what's already there. The 1 am build makes 2 reels + 2 carousels per client every night, whatever the
// calendar holds. The calendar stays 4 days full; every other finished, checked piece waits here with no day:
//   meta.bench = { night: 'YYYY-MM-DD', rank: 1-4 (the checker's order for that client that night, 1 = best),
//                  format, beats: { day, id, why } | null, retired?: 'YYYY-MM-DD' }
// The owner drags a bench piece onto a day (or taps Swap in): it takes that day's time and Drive day folder, and the post it
// beats goes back to the bench. Dragging a dated post onto the bench takes it off its day. Nothing is deleted: Drive day
// folders taken off a day go to "<Internal (not shared)>/Clients/<client>/01 Weekly/_bench/", which the client
// never sees and the Drive scan skips.
import fs from 'node:fs';
import path from 'node:path';
import { getItem, listItems, updateItem, log } from './db.js';
import { parseProfile, driveFolder } from './clients.js';
import { roots, weekStart, weekEnd, weekName, PAST, tidyWeekly } from './weekfolders.js';

const LOCKED = new Set(['scheduled', 'publishing', 'published']); // in Cook or out: only the owner, in Cook, takes those back
const HIDDEN = new Set(['published', 'publishing', 'killed']);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (iso) => (iso ? ymd(new Date(iso)) : null); // the server runs on local time: 7 pm stays on its own day
const label = (day) => new Date(`${day}T12:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });

// A nightly bench piece: no day, not posted or killed, not retired. Kept out of the Review queue and the review counts:
// The owner judges these on the client page's Bench (the page also lists older undated cards there).
export const onBench = (i) => !i.scheduled_at && !!i.meta?.bench && !HIDDEN.has(i.stage) && !i.meta.bench.retired;

// Swap a bench piece onto a day. day: 'YYYY-MM-DD' (default: the day its checker said it beats). replace: the card it
// takes the place of (default: the day's post it beats, else the day's first post not yet in Cook).
export function swapIn(id, opts = {}) {
  let { day, replace, actor = 'owner' } = opts;
  const b = getItem(id);
  if (!b) return null;
  if (LOCKED.has(b.stage)) return { error: 'Already in Cook or posted' };
  day ||= b.meta?.bench?.beats?.day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return { error: 'Pick a day: drag it onto the calendar' };
  if (day < ymd(new Date())) return { error: 'That day has passed' };
  const client = parseProfile(b.client);
  const others = listItems().filter((i) => i.client === b.client && i.id !== id && dayOf(i.scheduled_at) === day && i.stage !== 'killed')
    .sort((x, y) => Date.parse(x.scheduled_at) - Date.parse(y.scheduled_at));
  const target = replace ? others.find((i) => i.id === replace)
    : others.find((i) => i.id === b.meta?.bench?.beats?.id && !LOCKED.has(i.stage)) || others.find((i) => !LOCKED.has(i.stage));
  if (replace && !target) return { error: 'That post isn’t on that day' };
  if (target && LOCKED.has(target.stage)) return { error: `${label(day)}’s post is already in Cook or posted: take it back there first` };
  if (!target && others.length) return { error: `${label(day)}’s post is already in Cook or posted: pick another day` };
  let at;
  if (target) at = new Date(target.scheduled_at);
  else { at = new Date(`${day}T00:00`); at.setHours(client.house ? 10 : 19, 0, 0, 0); } // client posts go at 7 pm
  const when = new Date().toISOString();
  const notes = [];
  const folder = client.house ? null : (opts.folder ?? driveFolder(client));

  // The post it beats goes back to the bench, its Drive day folder out of the client's sight.
  if (target) {
    const off = { ...(target.meta || {}), bench: { ...(target.meta?.bench || {}), back: { from: day, at: when, for: id } } };
    updateItem(target.id, { scheduled_at: null, meta: off });
    const moved = folder ? driveOff(getItem(target.id), folder) : null;
    if (moved?.error) notes.push(moved.error);
    log(actor, 'moved', `“${target.title}” back to the bench (${b.title} took ${label(day)})`, target.id);
  }

  const meta = { ...(b.meta || {}), bench: { ...(b.meta?.bench || {}), in: { day, at: when, replaced: target?.id || null } } };
  updateItem(id, { scheduled_at: at.toISOString(), sort: at.getTime(), meta });
  if (folder) {
    const put = driveOn(getItem(id), folder, at);
    if (put?.error) notes.push(put.error);
    else if (put?.dir) notes.push(`Drive: ${path.basename(put.dir)} (its Caption Doc is made at the next website check, 6 am or 4 pm)`);
    try { tidyWeekly(b.client, folder); } catch (e) { notes.push(`Drive tidy: ${e.message}`); }
  }
  log(actor, 'scheduled', `“${b.title}” off the bench onto ${label(day)}${target ? `, in place of “${target.title}”` : ''}`, id);
  return { item: getItem(id), replaced: target ? getItem(target.id) : null, notes };
}

// Take a dated post off its day, back to the bench.
export function toBench(id, opts = {}) {
  const { actor = 'owner' } = opts;
  const i = getItem(id);
  if (!i) return null;
  if (LOCKED.has(i.stage)) return { error: 'Already in Cook or posted: take it back there first' };
  if (!i.scheduled_at) return { item: i };
  const day = dayOf(i.scheduled_at);
  updateItem(id, { scheduled_at: null, meta: { ...(i.meta || {}), bench: { ...(i.meta?.bench || {}), back: { from: day, at: new Date().toISOString() } } } });
  const client = parseProfile(i.client);
  const folder = client.house ? null : (opts.folder ?? driveFolder(client));
  const moved = folder ? driveOff(getItem(id), folder) : null;
  log(actor, 'moved', `“${i.title}” off ${label(day)}, back to the bench`, id);
  return { item: getItem(id), notes: moved?.error ? [moved.error] : [] };
}

// ---- Drive ----------------------------------------------------------------------------------------------------------

function weekDirFor(root, day) {
  if (!root || !fs.existsSync(root)) return null;
  for (const name of fs.readdirSync(root)) {
    const s = weekStart(name), e = s && weekEnd(name);
    if (s && ymd(s) <= day && day <= ymd(e)) return path.join(root, name);
  }
  return null;
}

// "…/01 Weekly/[Past weeks/]<week>/<Dec10>[/…]" → the day folder (or loose day file) the path belongs to.
function unitOf(p, R) {
  for (const root of [R.shared, R.internal].filter(Boolean)) {
    if (typeof p !== 'string' || !p.startsWith(root + '/')) continue;
    let parts = p.slice(root.length + 1).split('/');
    const lead = parts[0] === PAST ? [PAST] : [];
    if (lead.length) parts = parts.slice(1);
    if (parts.length < 2 || !weekStart(parts[0]) || parts[1].startsWith('_')) return null;
    return path.join(root, ...lead, parts[0], parts[1]);
  }
  return null;
}

// Rewrite every path on a card that pointed into `from` (media, source_dir, meta), the way weekfolders.js does.
function repath(item, from, to) {
  const esc = (s) => JSON.stringify(s).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patch = {};
  for (const field of ['media', 'source_dir', 'meta']) {
    const s = JSON.stringify(item[field] ?? null);
    const t = s.replace(new RegExp(esc(from) + '(?=[/"])', 'g'), JSON.stringify(to).slice(1, -1));
    if (t !== s) patch[field] = JSON.parse(t);
  }
  if (Object.keys(patch).length) updateItem(item.id, patch);
}

function driveOff(item, folder) {
  const R = roots(folder);
  if (!R.internal) return null;
  const units = new Set([item.meta?.driveFolder, item.meta?.driveFile, item.source_dir, ...(item.media || []).map((m) => m.path)]
    .map((p) => unitOf(p, R)).filter((u) => u && fs.existsSync(u)));
  for (const u of units) {
    const to = path.join(R.internal, '_bench', `${item.id} ${path.basename(u)}`);
    if (fs.existsSync(to)) return { error: `Drive: ${path.basename(to)} is already on the bench folder; left ${path.basename(u)} where it was` };
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(u, to);
    repath(getItem(item.id), u, to);
  }
  return { moved: units.size };
}

// A new day folder for the post, in the week's internal folder; tidyClientWeekly() shows it in the client's folder once
// the card is in Review. Copies, never moves, the card's own files (they stay where HQ plays them from).
function driveOn(item, folder, at) {
  const R = roots(folder);
  if (!R.internal) return null;
  const day = ymd(at);
  const monday = new Date(at); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const week = weekDirFor(R.internal, day) || path.join(R.internal, path.basename(weekDirFor(R.shared, day) || weekName(monday)));
  const shared = weekDirFor(R.shared, day);
  const base = `${MON[at.getMonth()]}${at.getDate()}`;
  const taken = (n) => fs.existsSync(path.join(week, n)) || (shared && fs.existsSync(path.join(shared, n)));
  const words = (item.title || '').split('·')[0].replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 3).join(' ');
  let name = base;
  if (taken(name)) name = `${base} ${words || item.id}`;
  if (taken(name)) name = `${base} ${item.id}`;
  const dir = path.join(week, name);
  // Cover options ("1 option B (…).jpg") are choices, not slides: copying them numbered them as slide 2 and shifted
  // every slide after it.
  // But the cover is still a slide: when one option of a slide is left (the owner picked it, the rest went to _removed),
  // it goes in, unless a plain slide holds that number ("1.jpg" + "1 option B"); when several are left, the first (option A) stands in and the rest stay out.
  const have = (item.media || []).filter((m) => m.path && fs.existsSync(m.path));
  const slot = (m) => (path.basename(m.name || m.path).match(/^\s*(\d+)/) || [])[1];
  const isOpt = (m) => /\boption\b/i.test(m.name || path.basename(m.path));
  const files = have.filter((m) => !isOpt(m) || (!have.some((o) => !isOpt(o) && slot(o) === slot(m)) && have.find((o) => isOpt(o) && slot(o) === slot(m)) === m));
  if (!files.length) return { error: 'Drive: the card has no files on this Mac to copy into its day folder' };
  fs.mkdirSync(dir, { recursive: true });
  const video = files.length === 1 && files[0].type === 'video';
  files.forEach((m, n) => {
    const ext = path.extname(m.path).toLowerCase() || (m.type === 'video' ? '.mp4' : '.jpg');
    fs.copyFileSync(m.path, path.join(dir, video ? `${base}${ext}` : `${n + 1}${ext}`), fs.constants.COPYFILE_EXCL);
  });
  const meta = { ...(item.meta || {}), driveFolder: dir };
  if (video) meta.driveFile = path.join(dir, `${base}${path.extname(files[0].path).toLowerCase() || '.mp4'}`);
  else delete meta.driveFile;
  delete meta.captionDoc; // the old day's Doc names the old day: a new one is made for this folder
  updateItem(item.id, { meta });
  return { dir };
}
