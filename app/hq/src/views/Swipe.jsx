import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Empty, useToast } from '../components/ui.jsx';
import { KINDS } from '../lib/meta.js';
import { api, useLive, fmt } from '../lib/api.js';
import { FormatsView, LooksView, RemixView } from './SwipeLayers.jsx';

// The swipe file: big posters like the client calendars, no tab per client, and one tap turns a post you like into a
// card for one client or all of them. Posts play inside HQ instead of bouncing out to Instagram.
// Two files ("For my clients" and "For me", your own business from hq.config.json), one big poster grid ranked by
// "beat their usual", every number under the poster. Groups come from the headings in swipe/watchlist.md. Click a
// poster: reels play right here (server/swipevideo.js), carousels and photos open in Instagram's own embed (swipe the
// slides, caption underneath), and one tap makes it for one client or all of them.

const KIND = { reel: 'reel', carousel: 'carousel', image: 'post', post: 'post', story: 'story' };
// Public settings from hq.config.json (main.jsx puts them on window.HQ); every field is optional.
const HQ = () => (typeof window !== 'undefined' && window.HQ) || {};
const feat = (k) => !!HQ().features?.[k];
const houseName = () => HQ().house?.name || 'me';
// "Clients" (or whatever this HQ calls them): plural and singular, lower case.
export const clientWords = () => {
  const pl = String(HQ().clientsLabel || 'Clients').trim().toLowerCase() || 'clients';
  return { pl, one: pl.endsWith('s') ? pl.slice(0, -1) : pl };
};
const fileMeta = (file) => {
  const h = HQ();
  const handle = h.house?.handle ? `@${String(h.house.handle).replace(/^@/, '')}` : 'your own account';
  return file === 'house'
    ? ['house', 'For me', `For ${houseName()}`, `What to post on ${handle} to win more ${clientWords().pl}.`]
    : ['clients', 'For my clients', 'For my clients', `Posts${h.niche ? ` from ${h.niche} and accounts like them` : ''} that beat their own usual. Make any of them for every ${clientWords().one} in one tap.`];
};
const FILES = ['clients', 'house'];
const SORTS = [['top', 'Beat their usual'], ['views', 'Most views'], ['comments', 'Most comments'], ['shares', 'Most shares'], ['likes', 'Most likes'], ['engagement', 'Engagement rate']];
const FORMATS = [['', 'All'], ['reel', 'Reels'], ['carousel', 'Carousels'], ['image', 'Photos']];
const FORMAT_TIP = { carousel: 'Several pictures or videos in one post, swiped through', image: 'One single picture' };
const TIMES = [[30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'All time']];
const date = (s) => (s ? new Date(s.replace(' ', 'T')) : null);
const day = (s) => (s ? date(s).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
// "today 6:12 p.m." / "Dec 1, 4:31 a.m."
const stamp = (s) => {
  const d = date(s);
  if (!d || Number.isNaN(+d)) return '';
  const t = d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `today ${t}` : `${d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}, ${t}`;
};
const shortDay = (s) => {
  if (!s) return '';
  const d = date(s);
  return d.toLocaleDateString('en-CA', d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' });
};
export const dur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
const r1 = (x) => (x >= 10 ? Math.round(x) : Math.round(x * 10) / 10);
export const times = (p) => {
  const c = (p.cOk ?? (p.comments || 0) >= 25) && (p.cscore || 0) > (p.score || 0) ? { v: p.cscore, k: 'comments' } : p.score ? { v: p.score, k: p.metric === 'views' ? 'views' : p.metric } : null;
  return c && c.v >= 1 ? { text: `${r1(c.v)}×`, k: c.k, hot: c.v >= 10, warm: c.v >= 5 } : null;
};
const nums = (p) => [
  p.views != null && { ic: 'Play', v: p.views, k: 'views' }, p.reach != null && { ic: 'Radar', v: p.reach, k: 'reach' },
  { ic: 'Heart', v: p.likes, hidden: p.likesHidden && p.likes == null, k: 'likes' }, { ic: 'MessageCircle', v: p.comments, k: 'comments' },
  p.shares != null && { ic: 'Send', v: p.shares, k: 'shares' }, p.saves != null && { ic: 'Bookmark', v: p.saves, k: 'saves' },
].filter(Boolean);
const firstName = (n = '') => n.split(' ')[0];
const hashQs = () => new URLSearchParams(location.hash.split('?')[1] || '');
export const isReel = (p) => p.format === 'reel' || (p.format !== 'carousel' && p.format !== 'image' && p.duration > 0);
export const kindOf = (p) => KINDS[KIND[p.format]] || KINDS.post;

// A post's picture; if the file can't load, the kind icon shows instead of a broken image.
export function Pic({ src, icon, size = 24, className = 'sb-ph' }) {
  const [bad, setBad] = useState(null);
  return src && bad !== src ? <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBad(src)} /> : <span className={className}><Icon name={icon} size={size} /></span>;
}

// Hovering a reel for a moment fetches its Instagram video link (about 2 s, the request answers at once), so it plays at
// once when clicked. The open viewer does the same for the posts either side, so Next and Previous play at once too.
const fetched = new Set();
const prefetch = (code) => {
  if (fetched.has(code)) return;
  fetched.add(code);
  api(`/api/swipe/post/${encodeURIComponent(code)}/video`, { method: 'POST' }).catch(() => fetched.delete(code));
};

export function useClients() {
  const { data } = useLive('/api/clients');
  return useMemo(() => {
    const list = [...(data || [])].sort((x, y) => (x.house ? 1 : 0) - (y.house ? 1 : 0) || x.name.localeCompare(y.name));
    return { list, by: Object.fromEntries(list.map((c) => [c.slug, c])) };
  }, [data]);
}
const poolFor = (file, clients) => (file === 'house' ? clients.list.filter((c) => c.house) : clients.list.filter((c) => !c.house));

const STATUS = {
  planning: { icon: 'Loader', label: 'Claude is planning it', spin: true },
  waiting: { icon: 'Clock', label: 'Waiting for Claude' },
  planned: { icon: 'CircleCheck', label: 'Planned' },
  idea: { icon: 'Lightbulb', label: 'Idea' },
};
const when = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }) : 'no date');

function MadeChips({ list, clients, editItem }) {
  if (!list?.length) return null;
  return list.map((m) => {
    const st = STATUS[m.status] || STATUS.idea;
    return (
      <button key={m.id} className={`chip sm sb-made ${m.status}`} title={`${st.label} · ${when(m.scheduled_at)} · open the card`}
        onClick={(e) => { e.stopPropagation(); editItem?.(m.id); }}>
        <Icon name={st.icon} size={10} className={st.spin ? 'spin' : ''} />{firstName(clients.by[m.client]?.name || m.client)}
      </button>
    );
  });
}

export default function Swipe({ editItem }) {
  const qs0 = hashQs();
  const remixOn = feat('remix');
  const [file, setFile] = useState(qs0.get('file') === 'house' ? 'house' : 'clients');
  const [view, setView] = useState(['accounts', 'formats', 'looks', ...(remixOn ? ['made'] : [])].includes(qs0.get('view')) ? qs0.get('view') : qs0.get('view') === 'viral' ? 'viral' : 'posts');
  const [fmtId, setFmtId] = useState(qs0.get('fmt'));
  const { data: remix } = useLive(remixOn ? '/api/remix' : null);
  const remixWaiting = remix?.waiting || 0;
  const [openList, setOpenList] = useState(null); // the posts Next / Previous step through when a post opens from Formats or Looks
  const [sort, setSort] = useState(qs0.get('sort') || 'top');
  const [format, setFormat] = useState(qs0.get('format') || '');
  const [days, setDays] = useState(+(qs0.get('days') ?? 365));
  const [group, setGroup] = useState(qs0.get('group') || '');
  const [saved, setSaved] = useState(qs0.get('saved') === '1');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [limit, setLimit] = useState(63);
  const [open, setOpen] = useState(qs0.get('post'));
  const [make, setMake] = useState(null);
  const clients = useClients();
  const { data: made } = useLive('/api/swipe/made');
  useEffect(() => { const t = setTimeout(() => setDq(q), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setLimit(63); }, [file, view, sort, format, days, group, saved, dq]);
  useEffect(() => { setGroup(''); }, [file]);
  useEffect(() => {
    const f = () => { const p = hashQs().get('post'); if (p) setOpen(p); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  useEffect(() => {
    const s = new URLSearchParams();
    if (file !== 'clients') s.set('file', file);
    if (view !== 'posts') s.set('view', view);
    if (sort !== 'top') s.set('sort', sort);
    if (format) s.set('format', format);
    if (days !== 365) s.set('days', days);
    if (group) s.set('group', group);
    if (saved) s.set('saved', '1');
    if (view === 'formats' && fmtId) s.set('fmt', fmtId);
    if (open) s.set('post', open);
    const h = `#/swipe${s.toString() ? `?${s}` : ''}`;
    if (location.hash !== h) history.replaceState(null, '', h);
  }, [file, view, sort, format, days, group, saved, open, fmtId]);

  const grid = view === 'posts' || view === 'viral';
  const query = new URLSearchParams({ file, sort, days, limit, ...(view === 'viral' ? { hits: 'wonders' } : {}), ...(format ? { format } : {}), ...(group ? { group } : {}), ...(saved ? { saved: '1' } : {}), ...(dq ? { q: dq } : {}) });
  const { data } = useLive(grid ? `/api/swipe/board?${query}` : null);
  const { data: accounts } = useLive(view === 'accounts' ? `/api/swipe/board/accounts?file=${file}` : null);
  const { data: totals, setData: setTotals } = useLive(`/api/swipe/stats?file=${file}`);
  const meta = fileMeta(file);
  const codes = data?.posts?.map((p) => p.code) || [];
  const groups = totals?.groups || [];
  const groupLabel = Object.fromEntries([...groups.map((g) => [g.id, g.label]), ['own', 'Ours']]);
  const unset = totals && !totals.watchedAll && !totals.library;
  const TABS = [...(remixOn ? [['made', 'Made for you']] : []), ['posts', 'Posts'], ['viral', 'Viral hits'], ['formats', 'Formats'], ['looks', 'Looks'], ['accounts', 'Accounts']];

  return (
    <div className="swipe sb">
      <div className="page sb-head">
        <div className="ph">
          <div>
            <span className="eyebrow">Swipe file</span>
            <h1>{meta[2]}</h1>
            <p className="faint sb-sub">{meta[3]}</p>
          </div>
          <div className="acts">
            <div className="seg sb-files">{FILES.map((k) => <button key={k} className={file === k ? 'on' : ''} onClick={() => { setFile(k); setOpen(null); }}>{fileMeta(k)[1]}</button>)}</div>
          </div>
        </div>
        <div className="sb-top">
          <Stats st={totals} view={view} format={format} pick={(v, f) => { setView(v); setFormat(f); }} />
          <Updates st={totals} setSt={setTotals} />
        </div>
        <PullWarning st={totals} />
        {unset && <SetupNote />}
        <div className="sb-filters">
          <div className="seg">{TABS.map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => { setView(k); if (k === 'formats') setFmtId(null); }}
            title={k === 'viral' ? 'Posts that went viral: far beyond anything the account does again and again' : k === 'formats' ? 'Repeatable ideas and which ones are rising' : k === 'looks' ? 'Visual styles with their templates and the clients they are approved for' : k === 'made' ? `What the morning remix run made for each ${clientWords().one} from the best new posts: yes or no` : undefined}>{k === 'viral' && <Icon name="Zap" size={13} />}{k === 'made' && <Icon name="Sparkles" size={13} />}{l}{k === 'made' && remixWaiting ? <span className="badge" style={{ marginLeft: 6 }}>{remixWaiting}</span> : null}</button>)}</div>
          {grid && groups.length > 1 && <div className="seg">{[{ id: '', label: 'All' }, ...groups].map((g) => <button key={g.id} className={group === g.id ? 'on' : ''} onClick={() => setGroup(g.id)}>{g.label}</button>)}</div>}
          {grid && <>
            <div className="seg">{FORMATS.map(([k, l]) => <button key={k} className={format === k ? 'on' : ''} title={FORMAT_TIP[k]} onClick={() => setFormat(k)}>{l}</button>)}</div>
            <div className="seg">{TIMES.map(([k, l]) => <button key={k} className={days === k ? 'on' : ''} onClick={() => setDays(k)}>{l}</button>)}</div>
            <select className="input sb-sort" value={sort} onChange={(e) => setSort(e.target.value)}>{SORTS.map(([k, l]) => <option key={k} value={k}>Sort: {l}</option>)}</select>
            <button className={`btn sm ${saved ? 'primary' : 'ghost'}`} onClick={() => setSaved(!saved)}><Icon name="Bookmark" size={14} />My saves</button>
            <div className="sw-search sb-search"><Icon name="Search" size={16} /><input className="input" placeholder="Search captions and accounts" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </>}
        </div>
      </div>

      {grid && (
        <div className="page sb-grid-page">
          {view === 'viral' && (
            <p className="sb-wonder-note"><Icon name="Zap" size={14} />Viral hits: posts that went far beyond anything the account does again and again. At least 20× its usual, and at least 3× its fifth-best post, so an account's lucky spikes sit here together. Timing and luck play a part; steal the hook. Posts is what accounts do well again and again.</p>
          )}
          {!data ? <div className="card"><Empty icon="Loader" title="Loading" /></div>
            : !data.posts.length ? <div className="card">{unset || !totals?.posts
              ? <Empty icon="Inbox" title="Nothing in this swipe file yet" sub={totals?.watched ? 'Press Refresh now to pull the watched accounts.' : `Add accounts under "# ${meta[1]}" in swipe/watchlist.md, then press Refresh now.`} />
              : <Empty icon="SearchX" title="Nothing matches" sub="Try a longer time range or another filter." />}</div>
            : <>
              <div className="sb-grid">
                {data.posts.map((p) => <Tile key={p.code} p={p} wonders={view === 'viral'} clients={clients} made={made?.made?.[p.code]} onOpen={setOpen} onMake={setMake} editItem={editItem} onFormat={(id) => { setFmtId(id); setView('formats'); window.scrollTo(0, 0); }} />)}
              </div>
              {data.total > data.posts.length && (
                <button className="sb-more" onClick={() => setLimit(limit + 63)}>Show more · {fmt(data.total - data.posts.length)} left</button>
              )}
            </>}
          <p className="faint sb-note">
            The × badge = this post's views (likes for photos) ÷ what the account usually got around the same time, so a small account's hit ranks with a big account's. {view === 'posts' ? 'One-off spikes are in Viral hits. ' : ''}Saves aren't public on other people's posts; shares show when Instagram gives them.
          </p>
        </div>
      )}
      {view === 'accounts' && <AccountList list={accounts} onOpen={setOpen} />}
      {view === 'formats' && <FormatsView file={file} clients={clients} editItem={editItem} openId={fmtId} setOpenId={setFmtId} onOpen={(code, list) => { setOpenList(list); setOpen(code); }} />}
      {view === 'made' && remixOn && <RemixView editItem={editItem} onOpen={(code, list) => { setOpenList(list); setOpen(code); }} />}
      {view === 'looks' && <LooksView clients={clients} editItem={editItem} onOpen={(code, list) => { setOpenList(list); setOpen(code); }} />}
      {open && <Viewer code={open} base={data?.posts?.find((x) => x.code === open)} list={(view === 'formats' || view === 'looks' || view === 'made') && openList ? openList : codes} file={file} groupLabel={groupLabel} onClose={() => setOpen(null)} onOpen={setOpen} onMore={setMake} made={made} clients={clients}
        editItem={(id) => { setOpen(null); editItem?.(id); }} />}
      {make && <MakeMany p={make} file={file} clients={clients} made={made} editItem={(id) => { setMake(null); setOpen(null); editItem?.(id); }} onClose={() => setMake(null)} />}
    </div>
  );
}

// The file's numbers, big and clear. Each one opens that part of the file: Reels, Carousels and Photos set the filter, Viral hits and Accounts open their tab.
function Stats({ st, view, format, pick }) {
  const n = [
    ['posts', 'Posts', st?.posts, () => pick('posts', ''), view === 'posts' && !format],
    ['accounts', 'Accounts', st?.accounts, () => pick('accounts', ''), view === 'accounts'],
    ['reels', 'Reels', st?.reels, () => pick('posts', 'reel'), view === 'posts' && format === 'reel'],
    ['carousels', 'Carousels', st?.carousels, () => pick('posts', 'carousel'), view === 'posts' && format === 'carousel', 'Several pictures or videos in one post, swiped through'],
    ['photos', 'Photos', st?.photos, () => pick('posts', 'image'), view === 'posts' && format === 'image', 'One single picture'],
    ['viral', 'Viral hits', st?.viral, () => pick('viral', ''), view === 'viral', 'Posts far beyond anything the account does again and again'],
  ];
  return (
    <div className="card sb-band">
      {n.map(([k, l, v, go, on, tip]) => (
        <button key={k} className={`sb-stat ${on ? 'on' : ''}`} onClick={go} title={tip}>
          <b>{v == null ? '–' : fmt(v)}</b>
          <i>{k === 'viral' && <Icon name="Zap" size={12} />}{l}</i>
        </button>
      ))}
    </div>
  );
}

// treg credit as treg has it now (asked again every minute), when the file last updated, and Refresh.
// Refresh runs the nightly job now: every watched account's newest posts through treg, then the scoring (about half a
// cent of credit per account, a few minutes for a short watchlist). While it runs: the step it is on and how long.
function Updates({ st, setSt }) {
  const toast = useToast();
  const r = st?.refresh;
  const t = st?.treg;
  const low = t?.usd != null && t.usd < 1;
  const was = useRef(false);
  useEffect(() => {
    if (was.current && r && !r.running) toast(r.ok === false ? 'The refresh stopped early: see data/swipe/daily.log' : 'Swipe file refreshed', r.ok === false ? 'err' : undefined);
    was.current = !!r?.running;
  }, [r?.running]);
  const go = async () => {
    try {
      const res = await api('/api/swipe/refresh', { method: 'POST' });
      setSt((d) => (d ? { ...d, ...res } : d));
      toast(res.refresh?.already ? 'Already refreshing' : 'Refreshing the swipe file');
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div className="card sb-upd">
      {t?.missing ? (
        <div className="sb-credit" title="treg reads the watched accounts' public posts. Sign up, install it and run treg login once.">
          <b className="low">–</b>
          <i><a href="https://treg.to" target="_blank" rel="noreferrer">Set up treg</a> to pull posts</i>
        </div>
      ) : (
        <div className="sb-credit" title={t?.error || 'Live from treg. treg pays for pulling the watched accounts (about half a cent per account per refresh).'}>
          <b className={low ? 'low' : ''}>{t?.usd != null ? `$${t.usd.toFixed(2)}` : '–'}</b>
          <i>treg credit{t?.error ? ' (not read just now)' : ''}</i>
        </div>
      )}
      {r?.running ? (
        <div className="sb-prog">
          <div className="sb-bar"><span /></div>
          <div className="sb-step">{r.step || 'Starting'}</div>
          <div className="faint">{[r.of, r.minutes != null ? `${r.minutes} min so far` : ''].filter(Boolean).join(' · ')}{r.by === 'the nightly run' ? ' (the nightly run)' : ''}</div>
        </div>
      ) : (
        <div className="sb-when faint" title="Turn the nightly refresh on once with: bash scripts/swipe/install-nightly.sh">{st?.lastRun ? `Updated ${stamp(st.lastRun)}` : 'Not updated yet'}<br />Refreshes every night at 4:30</div>
      )}
      <button className="btn sb-refbtn" onClick={go} disabled={!st || r?.running} title="Pull every watched account's newest posts through treg and score them again (about half a cent of credit per account)">
        <Icon name="RefreshCw" size={15} className={r?.running ? 'spin' : ''} />{r?.running ? 'Refreshing…' : 'Refresh now'}
      </button>
    </div>
  );
}

// A new HQ: nothing watched and nothing collected yet. Says how to start.
function SetupNote() {
  return (
    <div className="card sb-warn">
      <Icon name="Info" size={16} />
      <span><b>Your swipe file is empty.</b> List the accounts to watch in <code>swipe/watchlist.md</code> (the steps are at the top of the file),
        set up <a href="https://treg.to" target="_blank" rel="noreferrer">treg</a> once, then press Refresh now.
        To refresh every night at 4:30, run <code>bash scripts/swipe/install-nightly.sh</code> once.</span>
    </div>
  );
}

// The last pull stopped: say why, with the balance as it is now (not the one from when it stopped).
function PullWarning({ st }) {
  const s = st?.pullStop;
  if (!s || st.refresh?.running) return null;
  if (st.lastRun && s.at < st.lastRun && !s.treg) return null;
  const usd = st.treg?.usd;
  if (s.treg && usd != null && usd >= 1) {
    return <div className="card sb-warn"><Icon name="Info" size={16} /><span><b>The last refresh ({stamp(s.at)}) stopped because treg ran out of credit.</b> There's ${usd.toFixed(2)} now: press Refresh now to pull the accounts it missed.</span></div>;
  }
  if (s.treg) {
    return <div className="card sb-warn"><Icon name="TriangleAlert" size={16} /><span><b>treg is out of credit (${(usd ?? 0).toFixed(2)} left), so the last refresh ({stamp(s.at)}) couldn't pull new posts.</b> Add credit at <a href="https://treg.to/app#billing" target="_blank" rel="noreferrer">treg.to</a>, then press Refresh now.</span></div>;
  }
  return <div className="card sb-warn"><Icon name="TriangleAlert" size={16} /><span><b>The last refresh stopped ({day(s.at)}).</b> {s.note}</span></div>;
}

// One poster, the same size and look as a day on the client calendar: the post fills it, rank top left,
// kind top right, how far it beat the account's usual bottom left. Every number underneath.
function Tile({ p, wonders, clients, made, onOpen, onMake, editItem, onFormat }) {
  const t = times(p);
  const k = kindOf(p);
  const reel = isReel(p);
  const hov = useRef(null);
  return (
    <div className="sb-tile" onClick={() => onOpen(p.code)}
      onMouseEnter={() => { if (reel) hov.current = setTimeout(() => prefetch(p.code), 350); }}
      onMouseLeave={() => clearTimeout(hov.current)}>
      <div className="sb-poster">
        <Pic src={p.thumb} icon={k.icon} />
        <span className={`sb-rk ${p.rank <= 3 ? 'top' : ''}`}>{p.rank}</span>
        <span className="sb-k"><Icon name={k.icon} size={12} />{p.format === 'carousel' && p.slides > 1 ? p.slides : reel && p.duration ? dur(p.duration) : ''}</span>
        {t && <span className={`sb-xb ${t.hot ? 'hot' : t.warm ? 'warm' : ''}`} title={`${t.text} the account's usual ${t.k}${p.wonder ? ' · a viral hit' : ''}`}>{p.wonder && !wonders && <Icon name="Zap" size={11} />}{t.text}<i>{t.k}</i></span>}
        <span className="sb-pl"><Icon name={reel ? 'Play' : 'GalleryHorizontal'} size={22} /></span>
        <button className="sb-mk" onClick={(e) => { e.stopPropagation(); onMake(p); }}><Icon name="Sparkles" size={14} />Make it</button>
      </div>
      <div className="sb-info">
        <div className="sb-u"><b>@{p.username}</b><span>{shortDay(p.posted)}</span></div>
        <div className="sb-st">
          {nums(p).filter((n) => n.k !== 'reach' && n.k !== 'saves').map((n) => (
            <span key={n.k} title={n.k}><Icon name={n.ic} size={12} />{n.hidden ? 'hidden' : fmt(n.v)}</span>
          ))}
        </div>
        {(made?.length > 0 || p.saved || p.formats?.length > 0) && (
          <div className="sb-tags">
            {p.saved && <span className="chip sm" title="You saved this"><Icon name="Bookmark" size={10} />saved</span>}
            {p.formats?.slice(0, 2).map((f) => <button key={f.id} className="chip sm sb-fmt" title={`Format: ${f.name} · open it`} onClick={(e) => { e.stopPropagation(); onFormat?.(f.id); }}><Icon name="Shapes" size={10} />{f.name}</button>)}
            <MadeChips list={made} clients={clients} editItem={editItem} />
          </div>
        )}
      </div>
    </div>
  );
}

function AccountList({ list, onOpen }) {
  if (!list) return <div className="page"><div className="card"><Empty icon="Loader" title="Loading" /></div></div>;
  return (
    <div className="page sb-list-page">
      <div className="card sb-list">
        <div className="sb-arow head"><span>Account</span><span>Posts</span><span>Usual views</span><span>Best views</span><span title="Posts at 5× their usual or more">Hits</span><span>Their best posts</span></div>
        {list.map((a) => (
          <div key={a.username} className="sb-arow">
            <span className="sb-main">
              <span className="sb-who"><a href={`https://www.instagram.com/${a.username}/`} target="_blank" rel="noreferrer"><b>@{a.username}</b></a></span>
              <span className="sb-line">{a.why || a.niche || ''}</span>
              {a.name && <span className="sb-meta faint">{a.name}{a.perWeek ? ` · ${a.perWeek} posts a week` : ''}</span>}
            </span>
            <span className="mono sb-n">{fmt(a.posts)}</span>
            <span className="mono sb-n">{fmt(a.usualViews)}</span>
            <span className="mono sb-n">{fmt(a.bestViews)}</span>
            <span className="mono sb-n">{a.outliers || 0}</span>
            <span className="sb-tops">{a.top.map((p) => <button key={p.code} onClick={() => onOpen(p.code)} title={p.x || ''}><Mini p={p} /></button>)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Mini({ p }) {
  const k = kindOf(p);
  return (
    <span className="sb-thumb">
      <Pic src={p.thumb} icon={k.icon} size={18} className="sb-ic" />
      <span className="sb-kind"><Icon name={k.icon} size={10} />{p.format === 'carousel' && p.slides > 1 ? p.slides : isReel(p) && p.duration ? dur(p.duration) : ''}</span>
    </span>
  );
}

// The longer way in (from a poster's Make it, or "More choices" in the viewer): every client picked to start with,
// change the kind, add a note, or only add ideas with no date.
function MakeMany({ p, file, clients, made, editItem, onClose }) {
  const toast = useToast();
  const pool = file === 'house' ? clients.list : poolFor(file, clients);
  const cw = clientWords();
  const already = new Set((made?.made?.[p.code] || []).map((m) => m.client));
  const [pick, setPick] = useState(() => new Set(poolFor(file, clients).map((c) => c.slug).filter((s) => !already.has(s))));
  const [kind, setKind] = useState(KIND[p.format] || 'reel');
  const [mode, setMode] = useState('claude');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const all = pool.length && pool.every((c) => pick.has(c.slug));
  const toggle = (s) => { const n = new Set(pick); n.has(s) ? n.delete(s) : n.add(s); setPick(n); };
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  const go = async () => {
    if (!pick.size) return toast(`Pick at least one ${cw.one}`, 'err');
    setBusy(true);
    try {
      const r = await api(`/api/swipe/post/${encodeURIComponent(p.code)}/make-many`, { method: 'POST', body: { clients: [...pick], kind, mode, note, title: `Like @${p.username}` } });
      setDone((r.made || []).map((m) => m.id));
      setBusy(false);
    } catch (e) { toast(e.message, 'err'); setBusy(false); }
  };
  const t = times(p);
  return (
    <>
      <div className="scrim" style={{ zIndex: 59 }} onClick={onClose} />
      <div className="modal sb-make" style={{ zIndex: 60 }}>
        <div className="row" style={{ gap: 12, marginBottom: 16 }}>
          <Mini p={p} />
          <div className="grow" style={{ minWidth: 0 }}>
            <b style={{ fontSize: 16, fontWeight: 500 }}>{done ? (mode === 'claude' ? 'On the calendar' : 'Added') : 'Make it like this'}</b>
            <div className="faint ellip" style={{ fontSize: 13 }}>@{p.username}{t ? ` · ${t.text} their usual` : ''}{p.views ? ` · ${fmt(p.views)} views` : ''}</div>
            <div className="ellip" style={{ fontSize: 13, marginTop: 4 }}>{p.line || p.hook}</div>
          </div>
          <button className="btn ghost icon" onClick={onClose}><Icon name="X" size={18} /></button>
        </div>
        {done ? (
          <div className="sb-done">
            {done.map((id) => {
              const m = Object.values(made?.made || {}).flat().find((x) => x.id === id);
              const st = STATUS[m?.status] || STATUS.planning;
              return (
                <div key={id} className="sb-done-row">
                  <Icon name={st.icon} size={16} className={st.spin ? 'spin' : ''} />
                  <span className="grow">
                    <b>{m ? clients.by[m.client]?.name : 'Making the card'}</b>
                    <i className="faint">{m ? `${when(m.scheduled_at)}${m.scheduled_at ? ', 7 pm' : ''} · ${st.label}` : ''}</i>
                    {m?.status === 'waiting' && made?.signedOut && <i className="faint">Claude Code isn't signed in on this Mac yet, so HQ can't start it. The hub plans waiting cards, or sign in once (Terminal: claude, then /login) and it starts by itself.</i>}
                  </span>
                  {m && <button className="btn sm" onClick={() => editItem(id)}>Open card</button>}
                </div>
              );
            })}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}><button className="btn sm ghost" onClick={onClose}>Done</button></div>
          </div>
        ) : <>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="label">For</div>
          <button className="btn sm ghost" onClick={() => setPick(all ? new Set() : new Set(pool.map((c) => c.slug)))}>{all ? 'Clear' : file === 'house' ? 'Everyone' : `All ${cw.pl}`}</button>
        </div>
        <div className="sw-clients">
          {pool.map((c) => (
            <button key={c.slug} className={pick.has(c.slug) ? 'on' : ''} onClick={() => toggle(c.slug)}>
              <span className="sav">{c.avatar ? <img src={c.avatar} alt="" /> : c.name[0]}</span>{c.name}{already.has(c.slug) && <i className="faint"> · made</i>}
            </button>
          ))}
        </div>
        <div className="row" style={{ marginTop: 16, gap: 12 }}>
          <div className="seg">{['reel', 'carousel', 'post'].map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}><Icon name={KINDS[k].icon} size={14} />{KINDS[k].label}</button>)}</div>
        </div>
        <div className="sb-modes">
          <button className={mode === 'claude' ? 'on' : ''} onClick={() => setMode('claude')}>
            <b><Icon name="Sparkles" size={14} />Claude makes it</b>
            <span>Goes on each {cw.one}'s next open day (nothing else moves). Claude writes the plan from their own footage or photos, then the captions.</span>
          </button>
          <button className={mode === 'idea' ? 'on' : ''} onClick={() => setMode('idea')}>
            <b><Icon name="Lightbulb" size={14} />Just add ideas</b>
            <span>An Idea card per {cw.one} with this post as the brief, no date. Nothing else happens.</span>
          </button>
        </div>
        <input className="input" style={{ marginTop: 12 }} placeholder="Anything to change for them? (optional)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
        <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end', gap: 8 }}>
          <span className="faint grow" style={{ fontSize: 12 }}>Nothing is approved, scheduled or posted.</span>
          <button className="btn primary" disabled={busy || !pick.size} onClick={go}><Icon name={mode === 'claude' ? 'Sparkles' : 'Plus'} size={16} />{mode === 'claude' ? `Make it for ${pick.size || ''} ${pick.size === 1 ? cw.one : cw.pl}` : `Add ${pick.size || ''} idea${pick.size === 1 ? '' : 's'}`}</button>
        </div>
        </>}
      </div>
    </>
  );
}

// The post, big, the way Instagram shows it, with Make it, the numbers and the breakdown beside it.
// ← → step through the grid, Esc closes.
// Opens at once from the tile's own data (picture, player, numbers); the breakdown fills in when the post loads.
// If the post can't load, it says so with Retry instead of spinning.
// The same post viewer, opened from elsewhere in HQ (client page → Styles: a style's reference posts).
export function SwipePostViewer({ code, list, onClose, onOpen, editItem }) {
  const clients = useClients();
  const { data: made } = useLive('/api/swipe/made');
  return <Viewer code={code} base={null} list={list} file="clients" onClose={onClose} onOpen={onOpen} onMore={() => {}} made={made} clients={clients} editItem={editItem || (() => {})} />;
}

function Viewer({ code, base, list, file, groupLabel = {}, onClose, onOpen, onMore, made, clients, editItem }) {
  const { data, error, reload } = useLive(`/api/swipe/post/${encodeURIComponent(code)}`);
  const full = data?.code === code ? data : null;
  const p = full || (base?.code === code ? base : null);
  const toast = useToast();
  const i = list.indexOf(code);
  const prev = i > 0 ? list[i - 1] : null;
  const next = i >= 0 && i < list.length - 1 ? list[i + 1] : null;
  useEffect(() => {
    const t = setTimeout(() => { if (next) prefetch(next); if (prev) prefetch(prev); }, 800);
    return () => clearTimeout(t);
  }, [code]);
  useEffect(() => {
    const k = (e) => {
      if (document.querySelector('.sb-make') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && prev) onOpen(prev);
      else if (e.key === 'ArrowRight' && next) onOpen(next);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [prev, next]);
  const copy = async () => {
    const r = await api(`/api/swipe/post/${encodeURIComponent(code)}`);
    const b = r.breakdown;
    const text = [`Reference: ${r.url} (@${r.username}${r.x ? `, ${r.x} its usual` : ''})`, b.hook && `Hook: ${b.hook}`,
      b.structure.length && `Structure:\n${b.structure.map((x, n) => `${n + 1}. ${x}`).join('\n')}`, b.text && `Text on screen: ${b.text}`,
      b.layout && `Layout: ${b.layout}`, b.fonts && `Fonts (closest): ${b.fonts}`, b.pacing && `Pacing: ${b.pacing}`, b.song && `Song: ${b.song}`,
      b.ask && `Ask: ${b.ask}`, b.why && `Why it works: ${b.why}`].filter(Boolean).join('\n');
    await navigator.clipboard.writeText(text).then(() => toast('Breakdown copied')).catch(() => toast('Could not copy', 'err'));
  };
  const reel = p && isReel(p);
  const t = p && times(p);
  return (
    <>
      <div className="scrim sb-scrim" onClick={onClose} />
      {prev && <button className="sb-nav l" onClick={() => onOpen(prev)} aria-label="Previous post"><Icon name="ChevronLeft" size={22} /></button>}
      {next && <button className="sb-nav r" onClick={() => onOpen(next)} aria-label="Next post"><Icon name="ChevronRight" size={22} /></button>}
      <div className="sb-view">
        <div className={`sb-media ${reel ? 'reel' : 'embed'}`}>
          {!p ? (error ? <Failed onRetry={reload} /> : <Icon name="Loader" className="spin" />) : reel ? <ReelPlayer key={p.code} p={p} /> : <EmbedPlayer key={p.code} p={p} />}
        </div>
        <div className="sb-side">
          <div className="sb-side-h">
            {!p ? <span className="grow" /> : (
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row sw-hrow" style={{ gap: 8 }}>
                  <a className="sb-user" href={`https://www.instagram.com/${p.username}/`} target="_blank" rel="noreferrer">@{p.username}</a>
                  {t && <span className={`sb-xchip ${t.hot ? 'hot' : t.warm ? 'warm' : ''}`}>{t.text} their usual {t.k}</span>}
                  {p.saved && <span className="chip sm" title={p.savedBy.length ? `Saved on @${p.savedBy.join(' and @')}` : 'Saved'}><Icon name="Bookmark" size={10} />saved</span>}
                </div>
                <div className="faint" style={{ fontSize: 13, marginTop: 2 }}>{[kindOf(p).label, p.slides > 1 ? `${p.slides} slides` : null, reel && p.duration ? dur(p.duration) : null, day(p.posted), p.account?.followers ? `${fmt(p.account.followers)} followers` : null].filter(Boolean).join(' · ')}</div>
              </div>
            )}
            {p && <button className="btn sm ghost" onClick={copy} title="Copy the breakdown"><Icon name="Copy" size={16} />Copy</button>}
            {p && <a className="btn sm ghost icon" href={p.url} target="_blank" rel="noreferrer" title="Open on Instagram"><Icon name="ArrowUpRight" size={16} /></a>}
            <button className="btn ghost icon" onClick={onClose} aria-label="Close"><Icon name="X" size={18} /></button>
          </div>
          {!full ? <div className="empty">{error ? <Failed onRetry={reload} /> : <Icon name="Loader" className="spin" />}</div> : (
            <div className="sb-side-b">
              <MakeBar p={p} file={file} clients={clients} made={made} editItem={editItem} onMore={() => onMore({ ...p, line: p.line || (p.caption || '').split('\n')[0] })} />
              <div className="sb-nums">
                {nums(p).map((n) => <span key={n.k}><b className="mono">{n.hidden ? 'hidden' : fmt(n.v)}</b><i>{n.k}</i></span>)}
                {p.keyword != null && <span title="People who commented the keyword"><b className="mono">{fmt(p.keyword)}</b><i>keyword</i></span>}
              </div>
              {reel && p.caption && <Caption p={p} />}
              <div className="sb-sec">
                <div className="eyebrow">Why it works</div>
                <Breakdown b={p.breakdown} />
              </div>
              {p.account?.username && (
                <div className="card pad sw-accbox">
                  <div className="eyebrow" style={{ marginBottom: 10 }}>@{p.account.username}{p.account.group && groupLabel[p.account.group] ? ` · ${groupLabel[p.account.group]}` : ''}</div>
                  <div className="kv">
                    <span>Usual</span><span className="mono">{[p.account.usualViews != null && `▶ ${fmt(p.account.usualViews)}`, p.account.usualLikes != null && `♥ ${fmt(p.account.usualLikes)}`, p.account.usualComments != null && `💬 ${fmt(p.account.usualComments)}`].filter(Boolean).join('  ') || '–'}</span>
                    <span>Per week</span><span className="mono">{p.account.perWeek ?? '–'}</span>
                  </div>
                  {p.account.share && <p className="sw-share" style={{ marginTop: 12 }}>{p.account.share}</p>}
                </div>
              )}
              {p.more?.length > 0 && (
                <div>
                  <div className="eyebrow" style={{ margin: '4px 0 8px' }}>More hits from @{p.username}</div>
                  <div className="sb-moregrid">{p.more.map((m) => (
                    <button key={m.code} onClick={() => onOpen(m.code)} title={m.x || ''}>
                      <Pic src={m.thumb} icon={kindOf(m).icon} size={18} className="sb-ic" />
                    </button>
                  ))}</div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Failed({ onRetry }) {
  return <div className="sb-fail"><Icon name="CircleAlert" size={18} /><span>HQ couldn't load this post.</span><button className="btn sm" onClick={onRetry}>Retry</button></div>;
}

// Reels: downloaded once to the Mac and played here, with sound (muted only if the window won't allow it yet).
// The download request answers at once and is asked again every 1.5 s until the file is ready. If Instagram won't
// send the file (two tries on the server), Instagram's own player takes over in the same place.
function ReelPlayer({ p }) {
  const [src, setSrc] = useState(null);
  const [err, setErr] = useState(null);
  const [muted, setMuted] = useState(false);
  const [broken, setBroken] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    let on = true, timer = null, tries = 0;
    const ask = () => api(`/api/swipe/post/${encodeURIComponent(p.code)}/video?now=1`, { method: 'POST' })
      .then((r) => { if (!on) return; if (r.url) setSrc(r.url); else if (++tries < 150) timer = setTimeout(ask, 1000); else setErr('Instagram is taking too long'); })
      .catch((e) => { if (!on) return; if (++tries < 4 && !/login|didn't send|Not a post/.test(e.message)) timer = setTimeout(ask, 2000); else setErr(e.message); });
    ask();
    return () => { on = false; clearTimeout(timer); };
  }, [p.code]);
  useEffect(() => {
    const v = ref.current;
    if (!v || !src) return;
    v.muted = false;
    v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(() => {}); });
  }, [src]);
  if (err || broken) return <EmbedPlayer p={p} note={err ? `${err}, so this is Instagram's own player.` : "The saved copy wouldn't play, so this is Instagram's own player."} />;
  return (
    <div className="sb-reel">
      {src ? (
        <video ref={ref} src={src} poster={p.thumb || undefined} controls playsInline loop onError={() => setBroken(true)} onVolumeChange={(e) => setMuted(e.currentTarget.muted)} />
      ) : (
        <>
          {p.thumb && <img src={p.thumb} alt="" />}
          <div className="sb-load"><Icon name="Loader" size={18} className="spin" /><span>Loading the reel</span></div>
        </>
      )}
      {src && muted && <button className="sb-sound" onClick={() => { ref.current.muted = false; setMuted(false); }}><Icon name="VolumeX" size={14} />Tap for sound</button>}
    </div>
  );
}

// Carousels and photos: Instagram's own embed. The slides swipe in place and the caption sits underneath.
function EmbedPlayer({ p, note }) {
  const [h, setH] = useState(820);
  const ref = useRef(null);
  useEffect(() => {
    const f = (e) => {
      if (e.source !== ref.current?.contentWindow) return;
      try {
        const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        if (d?.type === 'MEASURE' && d.details?.height > 200) setH(Math.ceil(d.details.height));
      } catch {}
    };
    window.addEventListener('message', f);
    return () => window.removeEventListener('message', f);
  }, []);
  const frame = <iframe ref={ref} className="sb-embed" style={{ height: h }} title={`@${p.username} on Instagram`} src={`https://www.instagram.com/p/${p.code}/embed/captioned/`} scrolling="no" allow="autoplay; encrypted-media; clipboard-write" />;
  return note ? <div className="sb-embedwrap"><div className="sb-embednote">{note}</div>{frame}</div> : frame;
}

function Caption({ p }) {
  const [all, setAll] = useState(false);
  const long = (p.caption || '').length > 320 || (p.caption || '').split('\n').length > 6;
  return (
    <div className="sb-caption">
      <p className={all || !long ? '' : 'clamp'}><b>{p.username}</b> {p.caption}</p>
      {long && <button className="sb-link" onClick={() => setAll(!all)}>{all ? 'less' : 'more'}</button>}
    </div>
  );
}

// One tap per client (or all of them): the card goes on that client's next open day and Claude plans it from their
// own footage. A client who already has one shows where it stands; tap it to open the card.
function MakeBar({ p, file, clients, made, editItem, onMore }) {
  const toast = useToast();
  const pool = poolFor(file, clients);
  const cw = clientWords();
  const [kind, setKind] = useState(KIND[p.format] || 'reel');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  useEffect(() => { setKind(KIND[p.format] || 'reel'); setNote(''); }, [p.code]);
  const byClient = Object.fromEntries((made?.made?.[p.code] || []).map((m) => [m.client, m]));
  const left = pool.filter((c) => !byClient[c.slug]);
  const go = async (slugs, key) => {
    setBusy(key);
    try {
      await api(`/api/swipe/post/${encodeURIComponent(p.code)}/make-many`, { method: 'POST', body: { clients: slugs, kind, mode: 'claude', note, title: `Like @${p.username}` } });
      toast(slugs.length > 1 ? `On ${slugs.length} calendars. Claude is planning them.` : `On ${firstName(clients.by[slugs[0]]?.name)}'s calendar. Claude is planning it.`);
    } catch (e) { toast(e.message, 'err'); }
    setBusy(null);
  };
  return (
    <div className="sb-makebar">
      <div className="sb-mb-h">
        <b>Make it for</b>
        <div className="seg sm">{['reel', 'carousel', 'post'].map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}><Icon name={KINDS[k].icon} size={13} />{KINDS[k].label}</button>)}</div>
      </div>
      <div className="sb-cl">
        {pool.map((c) => {
          const m = byClient[c.slug];
          const st = m && (STATUS[m.status] || STATUS.idea);
          return (
            <button key={c.slug} className={`sb-c ${m ? 'made' : ''}`} disabled={!m && !!busy}
              onClick={() => (m ? editItem(m.id) : go([c.slug], c.slug))} title={m ? 'Open the card' : `Make it for ${c.name}`}>
              <span className="sav">{c.avatar ? <img src={c.avatar} alt="" /> : c.name[0]}</span>
              <span className="sb-cn"><b>{firstName(c.name)}</b>
                <i>{m ? <><Icon name={st.icon} size={11} className={st.spin ? 'spin' : ''} />{when(m.scheduled_at)}</> : busy === c.slug || busy === 'all' ? <><Icon name="Loader" size={11} className="spin" />Adding</> : 'Tap to make'}</i>
              </span>
            </button>
          );
        })}
      </div>
      {left.length > 1 && (
        <button className="btn primary sb-all" disabled={!!busy} onClick={() => go(left.map((c) => c.slug), 'all')}>
          <Icon name="Sparkles" size={16} />{left.length === pool.length ? `Make it for all ${pool.length} ${cw.pl}` : `Make it for the other ${left.length}`}
        </button>
      )}
      <input className="input" placeholder="Anything to change for them? (optional, before you tap)" value={note} onChange={(e) => setNote(e.target.value)} />
      {!pool.length && <div className="faint">{file === 'house' ? `Add your own business as a ${cw.one} folder in clients/ to make posts for it here.` : `Add a ${cw.one} in clients/ first.`}</div>}
      <div className="sb-mb-f">Each card goes on that {cw.one}'s next open day; nothing else moves. Claude plans it from their own footage or photos. Nothing is approved, scheduled or posted. <button className="sb-link" onClick={onMore}>More choices</button></div>
    </div>
  );
}

function Breakdown({ b }) {
  if (!b || !b.level) return <Empty icon="FileQuestion" title="No breakdown yet" />;
  const F = ({ k, v }) => (v ? <div className="sw-f"><span>{k}</span><p>{v}</p></div> : null);
  return (
    <div className="sw-bd">
      {b.why && <p className="sw-why">{b.why}</p>}
      <F k="Hook" v={b.hook} />
      {b.structure.length > 0 && (
        <div className="sw-f"><span>Structure</span><ol>{b.structure.map((x, i) => <li key={i}>{x}</li>)}</ol></div>
      )}
      <F k="Text on screen" v={b.text} />
      <F k="Layout" v={b.layout} />
      <F k="Fonts (closest)" v={b.fonts} />
      <F k="Pacing" v={b.pacing} />
      <F k="Song" v={b.song} />
      <F k="Ask" v={b.ask} />
      {b.tags.length > 0 && <div className="row wrap" style={{ gap: 4 }}>{b.tags.map((t) => <span key={t} className="chip sm">{t}</span>)}</div>}
      <div className="faint" style={{ fontSize: 12 }}>
        {b.level === 'full' ? 'Looked at slide by slide (reels: 14 frames, no sound). Fonts are the closest match by eye.'
          : b.level === 'from-doc' ? 'Carried over from a seed file or our own data.' : 'From the caption only; not looked at yet.'}
      </div>
    </div>
  );
}
