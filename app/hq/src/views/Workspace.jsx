import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, ProgressLine, Empty, useToast } from '../components/ui.jsx';
import PostViewer from '../components/PostViewer.jsx';
import { KINDS, STAGES } from '../lib/meta.js';
import { PLATFORM } from '../lib/platforms.js';
import { api, useLive, thumbSrc, coverOf, isPlanned, niceTitle, dur, mediaUrl } from '../lib/api.js';
import { Logo } from '../components/Shell.jsx';
import { appName, houseName, houseShort, cfg } from '../lib/config.js';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (i) => (i.scheduled_at || i.published_at ? ymd(new Date(i.scheduled_at || i.published_at)) : null);
const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const fmtDay = (d, o) => d.toLocaleDateString('en-CA', o);
const stageWord = (i) => (isPlanned(i) ? 'Planned' : STAGES[i.stage]?.label);
const hasCaption = (i, p) => !!(i.captions?.[p] || (p === 'instagram' && i.caption));
// What the client reads: the address (or topic), and the format in plain words.
const pTitle = (i) => i.meta?.listing || niceTitle(i).split(' · ')[0];
const pFormat = (i) => { const f = (i.title || '').split(' · ')[1]; return f ? f[0].toUpperCase() + f.slice(1) : KINDS[i.kind]?.label; };

// ---------- Week: seven big posters ----------
export function WeekView({ items, client, openItem }) {
  const first = useMemo(() => {
    const next = items.filter((i) => i.scheduled_at && Date.parse(i.scheduled_at) >= Date.now() - 864e5).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at))[0];
    return monday(next ? new Date(next.scheduled_at) : new Date());
  }, [items.length]);
  const [start, setStart] = useState(first);
  useEffect(() => setStart(first), [first.getTime()]);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d; });
  const shift = (n) => { const d = new Date(start); d.setDate(d.getDate() + n * 7); setStart(d); };
  return (
    <div className="card pad">
      <div className="card-h">
        <button className="btn icon sm" onClick={() => shift(-1)} aria-label="Previous week"><Icon name="ChevronLeft" size={16} /></button>
        <b style={{ fontSize: 18, fontWeight: 500, minWidth: 220, textAlign: 'center' }}>Week of {fmtDay(start, { month: 'long', day: 'numeric' })}</b>
        <button className="btn icon sm" onClick={() => shift(1)} aria-label="Next week"><Icon name="ChevronRight" size={16} /></button>
        <span className="grow" />
        <span className="mono faint">{days.filter((d) => items.some((i) => dayOf(i) === ymd(d))).length}/7 days</span>
      </div>
      <div className="weekgrid">
        {days.map((d) => {
          const list = items.filter((i) => dayOf(i) === ymd(d));
          const i = list[0];
          return (
            <div key={ymd(d)} className="wcol">
              <div className="wd"><span>{fmtDay(d, { weekday: 'short' })}</span><b>{d.getDate()}</b></div>
              {i ? (
                <button className="wposter" onClick={() => openItem(i.id)}>
                  {coverOf(i) ? <img src={thumbSrc(coverOf(i))} alt="" /> : <span className="ph-title">{niceTitle(i)}</span>}
                  {list.length > 1 && <span className="tag" style={{ position: 'absolute', top: 8, right: 8 }}>+{list.length - 1}</span>}
                  <ProgressLine stage={i.stage} />
                </button>
              ) : <div className="wposter empty"><Icon name="Plus" size={18} /></div>}
              {i && <>
                <div className="wt">{niceTitle(i)}</div>
                <div className="wm"><Icon name={KINDS[i.kind]?.icon} size={12} />{KINDS[i.kind]?.label} · {stageWord(i)}</div>
                <div className="wp">{client.platforms.map((p) => <Icon key={p} name={PLATFORM[p].icon} size={13} style={{ opacity: hasCaption(i, p) ? 1 : 0.3 }} />)}</div>
              </>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- Brand and rules ----------
export function BrandTab({ client, brand }) {
  const card = (title, list, ordered) => list?.length ? (
    <div className="card pad">
      <div className="card-h"><span className="eyebrow">{title}</span><span className="mono faint">{list.length}</span></div>
      {ordered ? <ol className="rules">{list.map((r, i) => <li key={i}>{r}</li>)}</ol> : <ul className="rules">{list.map((r, i) => <li key={i}>{r}</li>)}</ul>}
    </div>
  ) : null;
  return (
    <div className="brand-grid">
      {client.board && (
        <a className="card dsboard" href={client.board} target="_blank" rel="noreferrer" title="Open full size">
          <div className="card-h"><span className="eyebrow">Design system</span><span className="faint" style={{ fontSize: 12.5 }}>clients/{client.slug}/design.md · every carousel starts here</span></div>
          <img src={client.board} alt={`${client.name} design system`} />
        </a>
      )}
      <div className="col" style={{ gap: 16 }}>
        {card('Posting rules', brand.rules, true)}
        {card('Compliance', brand.compliance)}
      </div>
      <div className="col" style={{ gap: 16 }}>
        <div className="card pad">
          <div className="card-h"><span className="eyebrow">Posting to</span></div>
          <div className="row wrap" style={{ gap: 8 }}>{client.platforms.map((p) => <span key={p} className="chip"><Icon name={PLATFORM[p].icon} size={12} />{PLATFORM[p].label}</span>)}</div>
          <div className="kv" style={{ marginTop: 16 }}>
            <span>Business</span><span>{client.brokerage || '–'}</span>
            <span>Posts</span><span>{client.postsPerWeek ? `${client.postsPerWeek} a week` : '–'}</span>
            <span>Status</span><span style={{ textTransform: 'capitalize' }}>{client.status}</span>
          </div>
        </div>
        {card('Voice', brand.voice)}
        {card('Audience', brand.audience)}
        {card('Links', brand.links)}
        <div className="faint" style={{ fontSize: 13 }}>From clients/{client.slug}/profile.md. Change it there and it updates here.</div>
      </div>
    </div>
  );
}

// ---------- Onboarding checklist ----------
export function OnboardingTab({ client, steps, compact }) {
  const toast = useToast();
  const done = steps.filter((s) => s.done).length;
  const set = (id, patch) => api(`/api/clients/${client.slug}/onboarding/${id}`, { method: 'PATCH', body: patch }).catch((e) => toast(e.message, 'err'));
  return (
    <div className={compact ? '' : 'card pad'} style={compact ? {} : { maxWidth: 720 }}>
      {!compact && <div className="card-h"><span className="eyebrow">Onboarding</span><span className="mono faint">{done} of {steps.length}</span></div>}
      <div className="goalbar"><i style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <div className="checks-list">
        {steps.map((s) => (
          <div key={s.id} className={`checkrow ${s.done ? 'done' : ''}`}>
            <button className="cbox" aria-label={s.done ? 'Mark not done' : 'Mark done'} onClick={() => set(s.id, { done: !s.done })}>{s.done && <Icon name="Check" size={14} />}</button>
            <span className="grow">{s.label}</span>
            {!compact && <input className="note" defaultValue={s.note} placeholder="Note" onBlur={(e) => e.target.value !== s.note && set(s.id, { note: e.target.value })} />}
            {compact && s.note && <span className="faint" style={{ fontSize: 13 }}>{s.note}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Music ----------
export function MusicTab({ client, items, openItem }) {
  const { data } = useLive('/api/music');
  const planned = items.filter((i) => i.meta?.music && dayOf(i) >= ymd(new Date())).sort((a, b) => dayOf(a).localeCompare(dayOf(b)));
  const top = data?.top || [];
  return (
    <div className="brand-grid">
      <div className="card pad">
        <div className="card-h"><span className="eyebrow">Best songs across your clients</span><span className="mono faint">{top.length ? 'by early views' : ''}</span></div>
        {top.length ? (
          <div className="songs">
            {top.map((t, i) => (
              <div key={t.song} className="song">
                <span className="mono faint" style={{ width: 20 }}>{i + 1}</span>
                <span className="grow" style={{ minWidth: 0 }}><b>{t.song}</b><span className="faint"> · {t.artist}</span><div className="faint" style={{ fontSize: 12 }}>{t.where}</div></span>
                <span className="mono">{t.pace}</span>
              </div>
            ))}
          </div>
        ) : <Empty icon="Music" title="Ranking coming" sub="Songs ranked by how the reels that used them performed" />}
        {data?.updated && <div className="faint mono" style={{ marginTop: 12 }}>Updated {data.updated}</div>}
        {data?.unknown?.length > 0 && <>
          <div className="card-h" style={{ marginTop: 24 }}><span className="eyebrow">Top reels with no song on record</span></div>
          <div className="songs">{data.unknown.map((u) => <a key={u.reel} className="song" href={u.reel} target="_blank" rel="noreferrer"><span className="grow">{u.client} · {u.posted}</span><span className="mono">{Intl.NumberFormat('en-CA', { notation: 'compact' }).format(u.views)} views</span><Icon name="ArrowUpRight" size={14} color="var(--text-3)" /></a>)}</div>
        </>}
      </div>
      <div className="col" style={{ gap: 16 }}>
        <div className="card pad">
          <div className="card-h"><span className="eyebrow">Songs planned for {client.name.split(' ')[0]}</span><span className="mono faint">{planned.length}</span></div>
          {planned.length ? planned.map((i) => (
            <button key={i.id} className="song" onClick={() => openItem(i.id)}>
              <span className="mono faint" style={{ width: 56 }}>{fmtDay(new Date(i.scheduled_at), { month: 'short', day: 'numeric' })}</span>
              <span className="grow ellip">{i.meta.music}</span>
              <span className="faint ellip" style={{ maxWidth: 180, fontSize: 13 }}>{niceTitle(i)}</span>
            </button>
          )) : <div className="faint">No songs picked yet</div>}
        </div>
        <div className="card pad">
          <div className="card-h"><span className="eyebrow">Library</span><span className="mono faint">{data?.library?.length || 0} songs · Drive / Agency Shared / 01 Reel Music</span></div>
          <div className="songs small">{(data?.library || []).map((s) => <div key={s} className="song"><Icon name="Music2" size={14} color="var(--text-3)" /><span className="ellip">{s}</span></div>)}</div>
        </div>
      </div>
    </div>
  );
}

// A finished reel the client can watch, and the place written on it.
const isReel = (i) => i.kind === 'reel' && i.media?.[0]?.type === 'video' && !i.media[0].cloud;
const placeOf = (i) => i.meta?.place || '';
const COUNT = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

// ---------- Present: what the client sees, locked to them ----------
export function PresentMode({ slug }) {
  const [month, setMonth] = useState(null);
  const { data } = useLive(`/api/clients/${slug}${month ? `?month=${month}` : ''}`);
  const [open, setOpen] = useState(null);
  const [weekStart, setWeekStart] = useState(null);
  const [show, setShow] = useState(null); // index of the reel playing full screen
  const reelRef = useRef(); const weekRef = useRef(); const monthRef = useRef(); const listRef = useRef();
  useEffect(() => {
    const k = (e) => { if (e.key !== 'Escape' || show !== null || open) return; location.hash = `#/client/${slug}`; };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, slug, show]);

  const items = data?.items || [];
  const ahead = useMemo(() => items.filter((i) => i.scheduled_at && Date.parse(i.scheduled_at) >= Date.now() - 864e5).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at)), [items]);
  useEffect(() => {
    if (!ahead.length || weekStart) return;
    setWeekStart(monday(new Date(ahead[0].scheduled_at)));
    const last = new Date(ahead[ahead.length - 1].scheduled_at);
    if (!month) setMonth(ymd(new Date(last.getFullYear(), last.getMonth(), 1)).slice(0, 7));
  }, [ahead.length]);
  if (!data) return <div className="present"><Empty icon="Loader" title="Loading" /></div>;

  const c = data.client;
  const first = c.name.split(' ')[0];
  const hero = ahead[0];
  const reels = ahead.filter(isReel);
  const n = reels.length;
  const word = items.some((i) => i.published_at) ? 'next' : 'first';
  const listings = new Set(ahead.map((i) => i.meta?.listing).filter(Boolean)).size;
  const plats = c.platforms.map((p) => PLATFORM[p].label);
  const platLine = plats.length > 1 ? `${plats.slice(0, -1).join(', ')} and ${plats.at(-1)}` : plats[0];
  const wk = weekStart || monday(new Date());
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(wk); d.setDate(d.getDate() + i); return d; });
  const [y, m] = (month || ymd(new Date()).slice(0, 7)).split('-').map(Number);
  const mdays = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => new Date(y, m - 1, i + 1));
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const go = (r) => r.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const shiftWeek = (n) => { const d = new Date(wk); d.setDate(d.getDate() + n * 7); setWeekStart(d); };
  const shiftMonth = (n) => setMonth(ymd(new Date(y, m - 1 + n, 1)).slice(0, 7));

  return (
    <div className="present">
      <header className="pbar">
        <span className="wordmark"><Logo />{houseName()}</span>
        <span className="grow" />
        {n > 0 && <button className="btn ghost sm" onClick={() => go(reelRef)}>Reels</button>}
        <button className="btn ghost sm" onClick={() => go(weekRef)}>This week</button>
        <button className="btn ghost sm" onClick={() => go(monthRef)}>The month</button>
        <button className="btn ghost sm" onClick={() => go(listRef)}>Getting started</button>
        <a className="btn sm" href={`#/client/${slug}`} title="Exit (Esc)"><Icon name="X" size={14} />Exit</a>
      </header>

      <section className="phero">
        {hero && coverOf(hero) && <img className="amb" src={thumbSrc(coverOf(hero))} alt="" />}
        <div className="fade" />
        <div className="copy">
          <div className="who">{c.avatar && <img src={c.avatar} alt="" />}<span>Prepared for {c.name}</span></div>
          {n > 0 ? <>
            <h1>Your {word} {n === 1 ? 'reel' : `${COUNT[n] || n} reels`}</h1>
            <p>{n === 1 ? 'One reel' : `${(COUNT[n] || String(n)).replace(/^./, (x) => x.toUpperCase())} reels`}, ready to watch. Turn your sound on.</p>
            <div className="acts">
              <button className="btn primary lg" onClick={() => setShow(0)}><Icon name="Play" size={20} fill="currentColor" />Watch</button>
              <button className="btn lg" onClick={() => go(monthRef)}><Icon name="CalendarDays" size={20} />See the month</button>
            </div>
          </> : <>
            <h1>Your next {ahead.length} posts, planned</h1>
            <p>One post a day on {platLine}. Every topic gets its turn{listings ? `: ${listings} so far` : ''}. Tap any post to see it on each app.</p>
            <div className="acts">
              <button className="btn primary lg" onClick={() => go(weekRef)}><Icon name="Play" size={20} fill="currentColor" />Start with this week</button>
              <button className="btn lg" onClick={() => go(monthRef)}><Icon name="CalendarDays" size={20} />See the month</button>
            </div>
          </>}
        </div>
        {n > 0
          ? <button className="pframe tall" onClick={() => setShow(0)} aria-label={`Watch ${pTitle(reels[0])}`}>{show === null && <video src={mediaUrl(reels[0].id, 0, reels[0].media?.[0])} poster={thumbSrc(coverOf(reels[0]))} muted loop autoPlay playsInline />}</button>
          : hero && coverOf(hero) && <button className="pframe" onClick={() => setOpen(hero)}><img src={thumbSrc(coverOf(hero))} alt="" /></button>}
      </section>

      {n > 0 && (
        <section className="psec" ref={reelRef}>
          <div className="psh"><h2>Reels</h2><span className="mono faint">{n}</span></div>
          <div className="preels" style={{ '--n': Math.min(n, 6) }}>
            {reels.map((r, k) => <ReelCard key={r.id} item={r} onPlay={() => setShow(k)} />)}
          </div>
        </section>
      )}

      <section className="psec" ref={weekRef}>
        <div className="psh">
          <h2>Week of {fmtDay(wk, { month: 'long', day: 'numeric' })}</h2>
          <span className="grow" />
          <button className="btn icon sm" onClick={() => shiftWeek(-1)} aria-label="Previous week"><Icon name="ChevronLeft" size={16} /></button>
          <button className="btn icon sm" onClick={() => shiftWeek(1)} aria-label="Next week"><Icon name="ChevronRight" size={16} /></button>
        </div>
        <div className="pweek">
          {days.map((d) => {
            const i = items.find((x) => dayOf(x) === ymd(d));
            return (
              <div key={ymd(d)} className="pday">
                <div className="wd"><span>{fmtDay(d, { weekday: 'long' })}</span><b>{fmtDay(d, { month: 'short', day: 'numeric' })}</b></div>
                {i ? (
                  <button className="wposter" onClick={() => setOpen(i)}>
                    {coverOf(i) ? <img src={thumbSrc(coverOf(i))} alt="" /> : <span className="ph-title">{niceTitle(i)}</span>}
                    <span className="shade" /><span className="pcap">{pFormat(i)}</span>
                  </button>
                ) : <div className="wposter empty" />}
                {i && <div className="wt">{pTitle(i)}</div>}
              </div>
            );
          })}
        </div>
      </section>

      <section className="psec" ref={monthRef}>
        <div className="psh">
          <h2>{new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</h2>
          <span className="mono faint">{mdays.filter((d) => items.some((i) => dayOf(i) === ymd(d))).length} of {mdays.length} days planned</span>
          <span className="grow" />
          <button className="btn icon sm" onClick={() => shiftMonth(-1)} aria-label="Previous month"><Icon name="ChevronLeft" size={16} /></button>
          <button className="btn icon sm" onClick={() => shiftMonth(1)} aria-label="Next month"><Icon name="ChevronRight" size={16} /></button>
        </div>
        <div className="mcal pcal">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div className="wd" key={d}>{d}</div>)}
          {Array.from({ length: offset }, (_, i) => <div key={'s' + i} />)}
          {mdays.map((d) => {
            const i = items.find((x) => dayOf(x) === ymd(d));
            return (
              <div key={ymd(d)} className={`mday ${i ? 'has' : ''}`} onClick={() => i && setOpen(i)}>
                {i && (coverOf(i) ? <img src={thumbSrc(coverOf(i))} alt="" /> : <span className="ph-title">{pTitle(i)}</span>)}
                <span className="dn">{d.getDate()}</span>
              </div>
            );
          })}
        </div>
      </section>

      {!c.house && (
        <section className="psec narrow" ref={listRef}>
          <div className="psh"><h2>Getting started</h2></div>
          <OnboardingTab client={c} steps={data.onboarding} compact />
        </section>
      )}

      <footer className="pfoot">
        <span className="wordmark"><Logo size={14} />{houseName()}</span>
        <span className="faint">{[cfg().owner?.email, cfg().owner?.phone].filter(Boolean).join(' · ')}</span>
      </footer>

      {open && <PostViewer id={open.id} item={open} ids={ahead.map((x) => x.id)} onGo={(id) => setOpen(items.find((x) => x.id === id))} onClose={() => setOpen(null)} clientInfo={c} clientMode />}
      {show !== null && n > 0 && <Screening reels={reels} at={Math.min(show, n - 1)} setAt={setShow} onClose={() => setShow(null)} />}
    </div>
  );
}

// One reel in the row: its cover, and the reel itself (muted) while you point at it.
function ReelCard({ item, onPlay }) {
  const [hot, setHot] = useState(false);
  return (
    <button className="preel" onClick={onPlay} onMouseEnter={() => setHot(true)} onMouseLeave={() => setHot(false)}>
      <span className="pv">
        <img src={thumbSrc(coverOf(item))} alt="" />
        {hot && <video src={mediaUrl(item.id, 0, item.media?.[0])} muted loop autoPlay playsInline />}
        <span className="len mono">{dur(item.media[0].duration)}</span>
      </span>
      <b>{pTitle(item)}</b>
      {placeOf(item) && <span className="faint ellip">{placeOf(item)}</span>}
      <span className="faint">{fmtDay(new Date(item.scheduled_at), { weekday: 'short', month: 'short', day: 'numeric' })}</span>
    </button>
  );
}

// Full screen, with sound. Arrows move between reels, space pauses, Esc leaves; the next one starts by itself.
function Screening({ reels, at, setAt, onClose }) {
  const vid = useRef();
  const [stuck, setStuck] = useState(false);
  const item = reels[at];
  const step = (d) => { const k = at + d; if (k >= 0 && k < reels.length) setAt(k); };
  const start = () => vid.current?.play().then(() => setStuck(false)).catch(() => setStuck(true));
  const toggle = () => { const v = vid.current; if (!v) return; if (v.paused) start(); else v.pause(); };
  useEffect(() => { setStuck(false); start(); }, [item.id]);
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === ' ') { e.preventDefault(); toggle(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  return (
    <div className="screening" role="dialog" aria-label={pTitle(item)}>
      <img className="amb" src={thumbSrc(coverOf(item))} alt="" />
      <div className="sc-info">
        <span className="mono faint">{at + 1} of {reels.length}</span>
        <h2>{pTitle(item)}</h2>
        {placeOf(item) && <p>{placeOf(item)}</p>}
        <div className="sc-meta">
          <span><Icon name="CalendarDays" size={16} />{fmtDay(new Date(item.scheduled_at), { weekday: 'long', month: 'long', day: 'numeric' })}</span>
          {item.meta?.music && <span><Icon name="Music2" size={16} />{item.meta.music}</span>}
        </div>
      </div>
      <div className="sc-stage" onClick={toggle}>
        <video ref={vid} src={mediaUrl(item.id, 0, item.media?.[0])} poster={thumbSrc(coverOf(item))} playsInline preload="auto" onEnded={() => step(1)} />
        {stuck && <span className="sc-play"><Icon name="Play" size={32} fill="currentColor" /></span>}
      </div>
      <div className="sc-side">
        <button className="btn ghost icon sc-x" onClick={onClose} aria-label="Close"><Icon name="X" size={20} /></button>
        <div className="sc-list">
          {reels.map((r, k) => <button key={r.id} className={k === at ? 'on' : ''} onClick={() => setAt(k)} aria-label={pTitle(r)}><img src={thumbSrc(coverOf(r))} alt="" /></button>)}
        </div>
      </div>
      <button className="sc-nav l" disabled={at === 0} onClick={() => step(-1)} aria-label="Previous reel"><Icon name="ChevronLeft" size={28} /></button>
      <button className="sc-nav r" disabled={at === reels.length - 1} onClick={() => step(1)} aria-label="Next reel"><Icon name="ChevronRight" size={28} /></button>
    </div>
  );
}
