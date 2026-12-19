// Every swipe-file post shows its cover, streamed from Instagram and never saved on the Mac.
// A page can't load Instagram's images itself (Instagram refuses most of them when HQ's page asks directly), so HQ asks
// for it: /swipe-ig/<code>.jpg fetches https://www.instagram.com/p/<code>/media/?size=l (public cover, no login) and
// passes the bytes straight through. Nothing is written to disk; the browser keeps each cover for a day. Six fetches run
// at a time; a cover Instagram won't send is a 404 and the tile shows the post's kind icon instead.
// (The nightly run can still save covers into data/swipe/thumbs with treg_pull.py --covers N; daily.sh doesn't.)
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const okCode = (c) => /^[A-Za-z0-9_-]{5,80}$/.test(String(c || ''));
export const coverUrl = (code) => (okCode(code) ? `/swipe-ig/${encodeURIComponent(code)}.jpg` : null);

const AT_ONCE = 6;
let active = 0;
const waiting = [];
const slot = () => new Promise((r) => { if (active < AT_ONCE) { active++; r(); } else waiting.push(r); });
const free = () => { const n = waiting.shift(); if (n) n(); else active--; };
let pausedUntil = 0; // Instagram said slow down

export async function streamCover(code, res) {
  if (!okCode(code) || Date.now() < pausedUntil) { res.writeHead(404); return res.end(); }
  await slot();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15e3);
  res.on('close', () => ctl.abort()); // tile scrolled away / page closed
  try {
    const r = await fetch(`https://www.instagram.com/p/${code}/media/?size=l`, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ctl.signal });
    if (r.status === 429) pausedUntil = Date.now() + 10 * 60e3;
    const type = String(r.headers.get('content-type') || '');
    if (!r.ok || !type.startsWith('image/')) { res.writeHead(404, { 'Cache-Control': 'max-age=3600' }); return res.end(); }
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'max-age=86400' });
    res.end(buf);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  } finally {
    clearTimeout(t);
    free();
  }
}
