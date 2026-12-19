import { useCallback, useEffect, useRef, useState } from 'react';
import { translatedThumb } from './meta.js';

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const isFile = body instanceof Blob;
  const res = await fetch(path, {
    method,
    headers: { 'x-hq-ui': 'owner', ...(isFile ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new Error(data?.error || res.statusText);
  return data;
}

// Live updates: the server pushes a "change" event whenever anything happens (Claude logs work, a sync lands...).
const subs = new Set();
let timer = null;
let es = null;
let retry = null; // a pending reconnect
// Catch up: reload every live view now (after a dropped connection, when the window comes back, and as a safety net).
const refreshAll = () => { clearTimeout(timer); timer = setTimeout(() => subs.forEach((f) => f()), 60); };
function connect() {
  es = new EventSource('/api/events');
  es.onmessage = (e) => {
    // "ui:#/review" = Claude asked the window to open a screen (hq review).
    try {
      const d = JSON.parse(e.data);
      if (typeof d.what === 'string' && d.what.startsWith('ui:#/')) { location.hash = d.what.slice(3); return; }
      // A new HQ build went live (rebuild + restart): reload so the window never runs old code.
      // Every (re)connect says hello: a new build reloads the page; the same build means we may have missed changes, so catch up.
      if (d.what === 'hello') { if (window.__hqBuild && window.__hqBuild !== d.build) location.reload(); else if (window.__hqBuild) refreshAll(); window.__hqBuild = d.build; return; }
    } catch {}
    clearTimeout(timer);
    timer = setTimeout(() => subs.forEach((f) => f()), 180);
  };
  es.onerror = () => { es.close(); if (!retry) retry = setTimeout(() => { retry = null; connect(); }, 3000); };
}
connect();
// macOS pauses background windows and can drop the event stream: catch up when the window is back,
// reconnect a dead stream, and refresh every 15 s while it's on screen.
const wake = () => { if (document.visibilityState !== 'visible') return; if (!retry && (!es || es.readyState === 2)) connect(); refreshAll(); };
document.addEventListener('visibilitychange', wake);
window.addEventListener('focus', wake);
window.addEventListener('pageshow', wake);
setInterval(() => { if (document.visibilityState === 'visible') { if (!retry && (!es || es.readyState === 2)) connect(); refreshAll(); } }, 15000);

export function useLive(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);
  const pathRef = useRef(path);
  pathRef.current = path;
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    subs.add(f);
    return () => subs.delete(f);
  }, []);
  const load = useCallback(() => {
    if (!path) return Promise.resolve();
    return api(path).then((d) => { if (pathRef.current === path) { setData(d); setError(null); } }).catch(setError);
  }, [path]);
  useEffect(() => { load(); }, [load, tick]);
  return { data, error, reload: load, setData };
}

// ---- formatting ----
export function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 0) return until(iso);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
}
export function until(iso) {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  if (s <= 0) return 'now';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
export const fmt = (n) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (Math.abs(n) >= 1e4) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return Math.round(n).toLocaleString('en-CA');
};
export const pct = (n) => (n === null || n === undefined ? '–' : `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`);
export const delta = (v, prev) => (prev ? (v - prev) / prev : null);
export const dayLabel = (iso, opts = { weekday: 'short' }) => new Date(iso).toLocaleDateString('en-CA', opts);
export const timeLabel = (iso) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
export const thumbSrc = (t) => (!t ? null : t.startsWith('http') ? t : `/thumbs/${t}`);
export const dur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

// Hue from a username, for avatar circles.
export const hue = (s = '') => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

// Posts imported from Drive without a title ("Reel · Nov 19") read better as their caption's first line.
const PLAIN = /^(Reel|Carousel|Post|Story) · /;
const firstLine = (i) => (i.captions?.instagram || i.caption || '').split('\n').map((l) => l.trim()).find((l) => l.replace(/[^\p{L}\p{N}]/gu, '').length > 8) || '';
export function niceTitle(i) {
  if (!i) return '';
  if (!PLAIN.test(i.title || '')) return i.title;
  const l = firstLine(i).replace(/\s+[\p{Extended_Pictographic}\uFE0F]+$/u, '');
  return l ? (l.length > 64 ? l.slice(0, 62).replace(/\s\S*$/, '') + '…' : l) : i.title;
}
export const titleFromCaption = (i) => PLAIN.test(i?.title || '') && !!firstLine(i);

// A post's picture: its first file, or for a planned post (no files yet) the still picked for it.
// The cover the owner picked (Suggested, a frame or an upload) wins; else the video's own first thumbnail.
// A picture only for posts that exist: a planned post's placeholder cover (from the month plan) stays hidden until the post has files.
export const coverOf = (i) => (i?.meta?.coverSource && i?.meta?.cover) || translatedThumb(i) || i?.media?.[0]?.thumb || (i?.media?.length ? i?.meta?.cover : null) || null;
// "Planned" = a dated idea that isn't made yet.
export const isPlanned = (i) => i?.stage === 'idea' && !!i?.scheduled_at;

// Media address with a version stamp (file time + size), so a replaced video or slide never plays from the cache.
// The file name is in it too: a slide put back moves the others along, and without it an image the browser already
// holds at that position (the end slide) showed in its place, duplicating it.
export function mediaUrl(id, i = 0, m) {
  const v = m ? `${Math.round(m.mtime || 0)}-${m.size || 0}-${encodeURIComponent(m.name || (m.path || '').split('/').pop() || '')}` : '';
  return `/media/${id}/${i}${v ? `?v=${v}` : ''}`;
}

// A nightly bench piece (server/bench.js): finished, no day. The owner judges these on the client page's Bench, so they stay
// out of the Review queue and Home's "needs you" until one is swapped onto a day.
export const onBench = (i) => !i.scheduled_at && !!i.meta?.bench;
