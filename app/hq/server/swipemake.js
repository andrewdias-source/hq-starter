// "Make it for my clients" from the swipe file: click a post, press one button, and Claude starts on that kind of content
// for every client or for the ones picked. One card per client. "claude" mode puts it on the client's next open day
// (no other post moves) and starts Claude Code (read-only tools) to write the plan for that client: hook, on-screen
// text, shot or slide list, footage. Captions follow. Nothing is approved, scheduled or posted here.
// If Claude Code isn't signed in on this Mac for the server, the card keeps its date and brief, is marked planQueued,
// and is retried every 10 minutes, so it plans itself as soon as `claude` → /login is done once.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { REPO } from './env.js';
import { CONFIG, HOUSE } from './config.js';
import { listItems, createItem, updateItem, getItem, log, changed } from './db.js';
import { parseProfile, writeCaptions } from './clients.js';
import { briefFor, readFirst } from './swipe.js';

// A client's profile, or null when its folder or profile.md is missing (never throws).
const profileOf = (slug) => { try { return parseProfile(slug); } catch { return null; } };
const nameOf = (slug) => profileOf(slug)?.name || (slug === HOUSE ? CONFIG.house?.name : null) || slug;

const planning = new Set();
export const isPlanning = (id) => planning.has(id);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// First day from `from` on that has no post for this client (the card gets 7 pm, local time). An idea card with nothing
// made yet doesn't take its day (the calendar shows that day empty), otherwise a plan full of ideas pushes the new card
// weeks out. Another Make it card still holds its day, so two swipe posts don't land together.
export function nextOpenDay(slug, from = 2) {
  const holds = (i) => i.client === slug && i.scheduled_at && i.stage !== 'killed' && (i.stage !== 'idea' || i.media?.length || i.meta?.fromSwipe);
  const taken = new Set(listItems().filter(holds).map((i) => ymd(new Date(i.scheduled_at))));
  const d = new Date();
  d.setDate(d.getDate() + from);
  for (let k = 0; k < 120 && taken.has(ymd(d)); k++) d.setDate(d.getDate() + 1);
  d.setHours(19, 0, 0, 0);
  return d;
}

export function makeFromSwipe(code, { clients = [], kind, title, mode = 'claude', note = '' } = {}) {
  const made = [];
  for (const slug of clients) {
    const c = profileOf(slug);
    if (!c?.name) continue;
    const brief = briefFor(code, c.name, slug);
    if (!brief) throw new Error('Not in the swipe file');
    const k = ['reel', 'carousel', 'post', 'story'].includes(kind) ? kind : brief.post.format === 'image' ? 'post' : (brief.post.format || 'reel').split(' ')[0];
    const at = mode === 'claude' ? nextOpenDay(slug) : null;
    const item = createItem({
      title: String(title || '').trim() || `Like @${brief.post.username}`, kind: k, stage: 'idea', client: slug,
      notes: [brief.text, note ? `\nOwner's note: ${note}` : ''].join(''), created_by: 'owner',
      scheduled_at: at ? at.toISOString() : null, sort: at ? at.getTime() : undefined,
      meta: { ref: { code, url: brief.post.url, username: brief.post.username, thumb: brief.post.thumb, x: brief.post.x }, fromSwipe: true, swipeMode: mode, swipeNote: note || undefined },
    });
    log('owner', 'created', `From the swipe file: “${item.title}” for ${c.name} (like @${brief.post.username})${at ? `, on ${at.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}` : ''}`, item.id);
    made.push(item);
    if (mode === 'claude') planWithClaude(item.id, brief, note, made.length > 1 ? 15e3 * (made.length - 1) : 0);
  }
  changed('items');
  return made;
}

// Every card made from the swipe file, by reference code, with where it stands (HQ shows it on the row and after Make it).
export function madeFromSwipe() {
  const out = {};
  for (const i of listItems()) {
    if (!i.meta?.fromSwipe || !i.meta?.ref?.code || i.stage === 'killed') continue;
    const status = planning.has(i.id) ? 'planning' : i.meta.planQueued ? 'waiting' : i.meta.plannedBy || i.stage !== 'idea' ? 'planned' : i.meta.swipeMode === 'claude' ? 'waiting' : 'idea';
    (out[i.meta.ref.code] ||= []).push({ id: i.id, client: i.client, title: i.title, stage: i.stage, scheduled_at: i.scheduled_at, status, by: i.meta.plannedBy || null });
  }
  return { signedOut, made: out };
}

let signedOut = false;
export const claudeSignedOut = () => signedOut;

// Cards whose plan is waiting (Claude Code wasn't signed in). One try at a time; stop at the first sign-in failure.
export function retryQueued() {
  const waiting = listItems().filter((i) => i.meta?.fromSwipe && i.meta?.planQueued && i.stage === 'idea' && !planning.has(i.id));
  if (!waiting.length || planning.size) return 0;
  const i = waiting[0];
  const brief = briefFor(i.meta.ref?.code, nameOf(i.client), i.client);
  if (!brief) return 0;
  planWithClaude(i.id, brief, i.meta.swipeNote || '', 0, () => { if (!signedOut) retryQueued(); });
  return waiting.length;
}
// unref: these timers never keep a script that only imports this file alive (the server stays up on its own).
setTimeout(retryQueued, 30e3).unref?.();
setInterval(retryQueued, 10 * 60e3).unref?.();

function planWithClaude(id, brief, note, delay = 0, done = () => {}) {
  if (delay) return void setTimeout(() => planWithClaude(id, brief, note, 0, done), delay);
  const item = getItem(id);
  const slug = item.client;
  const own = slug === HOUSE;
  const docs = readFirst(slug);
  const niche = CONFIG.niche ? ` This business works with ${CONFIG.niche}.` : '';
  const prompt = [
    `You are in this HQ folder (the business's content calendar). Plan ONE ${item.kind} for ${nameOf(slug)}, modelled on a post from the swipe file. Do not build it, schedule it or post it; only plan it.${niche}`,
    own
      ? `This is for the business's own account, ${CONFIG.house?.name || 'our own business'}${CONFIG.house?.handle ? ` (@${CONFIG.house.handle})` : ''}: content that wins more clients.${docs.length ? ` Read ${docs.join(', ')} first.` : ''}`
      : `This is for the client ${nameOf(slug)}.${docs.length ? ` Read ${docs.join(', ')} first (the client's own rules win).` : ''} If clients/${slug}/weeks/ exists, read its newest file so you don't repeat a recent hook, song or angle.`,
    'Learn the reference\'s structure, pacing and hook pattern; never copy its words or claims. Every fact must be one the HQ folder, the client\'s own website or a public source you fetch can back up; leave out what you cannot verify. Follow any posting or compliance rules in the client\'s profile.',
    `Reference brief:\n${brief.text}`,
    note ? `Owner's note: ${note}` : '',
    item.kind === 'reel'
      ? 'Pick real footage this client already has (anything their profile or folder in clients/ points to) and say which file and roughly which shots. If none fits, say what to film.'
      : 'Pick real photos this client already has (anything their profile or folder in clients/ points to) and say which. If none fits, say what to shoot.',
    'Reply with ONLY a JSON object with these keys: "title" (short card title), "hook" (the first line or on-screen hook), "onScreen" (exact on-screen text), "script" (markdown: the shot list or slide list with timings, the footage or photos to use, the song idea, and what to check), "why" (one sentence: why this format suits this client). No markdown fences, no commentary.',
  ].filter(Boolean).join('\n\n');
  planning.add(id);
  changed('items');
  if (!item.meta?.planQueued) log('claude', 'writing', `Planning “${item.title}” for ${nameOf(slug)} from the swipe file`, id);
  const claude = [path.join(process.env.HOME, '.local/bin/claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude'].find((p) => fs.existsSync(p)) || 'claude';
  const p = spawn(claude, ['-p', prompt, '--output-format', 'json', '--allowedTools', 'Read,Glob,Grep,WebFetch'], { cwd: REPO, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  const timer = setTimeout(() => p.kill('SIGTERM'), 8 * 60e3);
  p.on('close', () => {
    clearTimeout(timer);
    planning.delete(id);
    try {
      const res = JSON.parse(out);
      if (res.is_error && /not logged in/i.test(res.result || '')) {
        signedOut = true;
        const cur = getItem(id);
        if (!cur.meta?.planQueued) {
          updateItem(id, { meta: { ...cur.meta, planQueued: true } });
          log('system', 'queued', `Claude can't start from HQ yet (Claude Code isn't signed in on this Mac: open Terminal, run \`claude\`, type /login once). “${cur.title}” keeps its date and brief and plans itself as soon as that's done.`, id);
        }
        return;
      }
      if (res.is_error) throw new Error(String(res.result || 'Claude error'));
      signedOut = false;
      const text = String(res.result || '');
      const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      const cur = getItem(id);
      updateItem(id, {
        title: j.title || cur.title, hook: j.hook || cur.hook, stage: 'script',
        script: [j.script, j.why ? `\n**Why this format:** ${j.why}` : ''].join(''),
        meta: { ...cur.meta, onScreen: j.onScreen || cur.meta?.onScreen, plannedBy: 'claude (swipe file)', planQueued: false },
      });
      log('claude', 'planned', `Planned “${j.title || cur.title}” from the swipe file; writing captions next`, id);
      writeCaptions(id, 'This post is modelled on a swipe-file reference; the plan is in the script.');
    } catch (e) {
      log('system', 'failed', `Planning from the swipe file failed for “${item.title}”: ${(e.message || err || out).slice(0, 200)}`, id);
    } finally {
      changed('items');
      done();
    }
  });
}
