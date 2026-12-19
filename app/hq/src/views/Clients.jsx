import { useMemo, useRef, useState } from 'react';
import { Icon, Thumb, Empty, ProgressLine, useToast } from '../components/ui.jsx';
import { KINDS, STAGES } from '../lib/meta.js';
import { PLATFORM } from '../lib/platforms.js';
import { api, useLive, fmt, ago, thumbSrc, coverOf, isPlanned, niceTitle } from '../lib/api.js';
import { WeekView, BrandTab, OnboardingTab, MusicTab } from './Workspace.jsx';
import Pipeline from './Pipeline.jsx';
import { appName, houseName, houseShort, cfg } from '../lib/config.js';

const initials = (n = '') => n.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
export const ClientAv = ({ c, size = 40 }) => (
  <span className="cav" style={{ width: size, height: size, fontSize: size * 0.38, overflow: 'hidden' }}>
    {c.avatar ? <img src={c.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 20%' }} /> : c.house ? <Icon name="Building2" size={size * 0.45} /> : initials(c.name)}
  </span>
);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---------- all clients ----------
export function ClientsGrid() {
  const { data: clients } = useLive('/api/clients');
  // Current clients first; prospects on their own tab.
  const [tab, setTab] = useState(() => (location.hash.includes('prospects') ? 'prospects' : 'clients'));
  const all = clients || [];
  const prospects = all.filter((c) => c.status === 'prospect');
  const current = all.filter((c) => c.status !== 'prospect');
  const shown = tab === 'prospects' ? prospects : current;
  return (
    <div className="page">
      <div className="ph"><div><div className="eyebrow">{shown.length} {tab === 'prospects' ? (shown.length === 1 ? 'prospect' : 'prospects') : 'accounts'}</div><h1>{tab === 'prospects' ? 'Prospects' : 'Clients'}</h1></div>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'clients'} className={tab === 'clients' ? 'on' : ''} onClick={() => setTab('clients')}>Clients<span className="mono faint">{current.length}</span></button>
          <button role="tab" aria-selected={tab === 'prospects'} className={tab === 'prospects' ? 'on' : ''} onClick={() => setTab('prospects')}>Prospects<span className="mono faint">{prospects.length}</span></button>
        </div>
      </div>
      {tab === 'prospects' && !prospects.length && <Empty icon="Users" title="No prospects" sub="A client whose profile says Status: prospect shows here." />}
      <div className="cgrid">
        {shown.map((c) => {
          const pctFill = c.days ? c.filled / c.days : 0;
          return (
            <a key={c.slug} href={`#/client/${c.slug}`} className="card ccard" style={{ '--c': c.color }}>
              <div className="ccard-cover">{c.cover ? <img src={thumbSrc(c.cover)} alt="" /> : <Icon name="Image" size={26} />}</div>
              <div className="ccard-b">
                <div className="row"><ClientAv c={c} size={44} /><div className="grow" style={{ minWidth: 0 }}><b className="ellip" style={{ display: 'block', fontSize: 16 }}>{c.name}</b><span className="faint ellip" style={{ display: 'block', fontSize: 12 }}>{c.brokerage || (c.house ? 'Your own account' : '')}</span></div>
                  {c.review > 0 && <span className="badge hot" title="To review">{c.review}</span>}</div>
                <div className="row" style={{ gap: 5 }}>
                  {c.platforms.map((p) => <span key={p} className="pchip" style={{ '--c': PLATFORM[p].color }} title={PLATFORM[p].label}><Icon name={PLATFORM[p].icon} size={12} /></span>)}
                  <span className="grow" />
                  <span className="chip sm">{c.status === 'active' ? 'Active' : c.status === 'onboarding' ? 'Onboarding' : c.status === 'prospect' ? 'Prospect' : 'Paused'}</span>
                </div>
                <div>
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}><span className="faint">This month</span><span>{c.filled}/{c.days} days</span></div>
                  <div className="fillbar"><i style={{ width: `${pctFill * 100}%` }} /></div>
                </div>
                <div className="cstats">
                  <div><b>{fmt(c.followers)}</b><span>Followers</span></div>
                  <div><b>{c.leads30}</b><span>DM leads</span></div>
                  <div><b style={{ color: c.hot30 ? 'var(--accent-ink)' : undefined }}>{c.hot30}</b><span>Hot leads</span></div>
                </div>
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
}

// ---------- one client ----------
const TABS = [['calendar', 'Calendar'], ['week', 'Week'], ['board', 'Board'], ['brand', 'Brand and rules'], ['onboarding', 'Onboarding'], ['leads', 'Leads'], ['music', 'Music']];

export function ClientPage({ slug, openItem, onNew }) {
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem(`hq-tab-${slug}`)?.replace(/^styles$/, 'calendar') || 'calendar'; } catch { return 'calendar'; } });
  const pickTab = (t) => { setTab(t); try { sessionStorage.setItem(`hq-tab-${slug}`, t); } catch {} };
  const [month, setMonth] = useState(() => ymd(new Date()).slice(0, 7));
  const { data, reload } = useLive(`/api/clients/${slug}?month=${month}`);
  const { data: ig } = useLive(`/api/clients/${slug}/stats`);
  const [span, setSpan] = useState(() => { try { return localStorage.getItem('hq-span') || 'next'; } catch { return 'next'; } });
  const pickSpan = (v) => { setSpan(v); setShift(0); try { localStorage.setItem('hq-span', v); } catch {} };
  const [shift, setShift] = useState(0); // weeks from this week, in the 30-day view
  const [over, setOver] = useState(null);
  const [drag, setDrag] = useState(null);
  const [pop, setPop] = useState(null);
  const [burst, setBurst] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [benchOver, setBenchOver] = useState(false); // a dated post dragged over the bench
  const toast = useToast();
  const prevFilled = useRef(null);

  if (!data) return <div className="page"><Empty icon="Loader" title="Loading" /></div>;
  const { client: c, summary: s, items } = data;
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const rolling = span === 'next';
  const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  // Nothing this week: start at the week of the next post instead of an empty row.
  const dates = items.map((i) => Date.parse(i.scheduled_at || i.published_at)).filter(Boolean);
  const nextPost = Math.min(...dates.filter((t) => t >= monday.getTime()));
  if (Number.isFinite(nextPost) && nextPost - monday.getTime() >= 7 * 864e5) { const n = new Date(nextPost); n.setHours(0, 0, 0, 0); n.setDate(n.getDate() - ((n.getDay() + 6) % 7)); monday.setTime(n.getTime()); }
  // Keep last week in view on every client's calendar.
  // On a Monday the week that just ended used to roll off the calendar at midnight.
  monday.setDate(monday.getDate() - 7);
  monday.setDate(monday.getDate() + shift * 7);
  const offset = rolling ? 0 : (first.getDay() + 6) % 7; // Monday first
  const days = rolling ? Array.from({ length: 35 }, (_, i) => { const d = new Date(monday); d.setDate(d.getDate() + i); return d; })
    : Array.from({ length: s.days }, (_, i) => new Date(y, m - 1, i + 1));
  const short = (d) => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  const spanLabel = rolling ? `${short(days[0])} – ${short(days.at(-1))}` : first.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
  const today = ymd(new Date());
  const byDay = {};
  for (const i of items) {
    const d = i.scheduled_at || i.published_at;
    if (!d || i.stage === 'killed') continue; // a set-aside card keeps its old date: never draw it, or a day shows two covers
    // A card on hold (e.g. its subject can no longer be advertised) keeps its date but isn't a post, so it never
    // shows as a second post on that day.
    if (i.meta?.hold && !['approved', 'scheduled', 'publishing', 'published'].includes(i.stage)) continue;
    if (isPlanned(i) && !i.media?.length) continue; // a month-plan idea not made yet: the day stays empty, like every other client
    const k = ymd(new Date(d));
    (byDay[k] ||= []).push(i);
    // A second creative scheduled on another day (e.g. the video on X + LinkedIn tonight, the carousel Saturday) shows on that day too.
    const xs = i.meta?.extraMedia?.scheduled_at;
    if (xs && ymd(new Date(xs)) !== k) (byDay[ymd(new Date(xs))] ||= []).push(i);
  }
  // The bench (server/bench.js): finished pieces with no day, tonight's best first. Drag one onto a day to swap it in.
  const bank = items.filter((i) => !i.scheduled_at && !['published', 'publishing', 'killed'].includes(i.stage) && !i.meta?.bench?.retired)
    .sort((a, b) => (b.meta?.bench?.night || '').localeCompare(a.meta?.bench?.night || '') || (a.meta?.bench?.rank ?? 99) - (b.meta?.bench?.rank ?? 99) || (b.sort || 0) - (a.sort || 0));
  const dayLabel = (d) => new Date(`${d}T12:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
  const swap = async (id, day) => {
    try {
      const r = await api(`/api/items/${id}/swap`, { method: 'POST', body: day ? { day } : {} });
      if (r?.error) return toast(r.error, 'err');
      const d = r.item?.scheduled_at && ymd(new Date(r.item.scheduled_at));
      if (d) { setPop({ key: d, t: Date.now(), label: r.replaced ? 'Swapped' : '+1 day' }); setTimeout(() => setPop(null), 900); }
      toast(r.replaced ? `On ${dayLabel(d)} · “${niceTitle(r.replaced)}” is on the bench` : `On ${dayLabel(d)}`);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const toBench = async () => {
    setBenchOver(false);
    const it = items.find((i) => i.id === drag);
    setDrag(null);
    if (!it || !it.scheduled_at) return;
    try {
      const r = await api(`/api/items/${it.id}/bench`, { method: 'POST', body: {} });
      if (r?.error) return toast(r.error, 'err');
      toast(`“${niceTitle(it)}” is on the bench`);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const filledPct = s.days ? s.filled / s.days : 0;

  const place = async (day) => {
    setOver(null);
    const it = items.find((i) => i.id === drag);
    setDrag(null);
    if (!it) return;
    if (it.stage === 'published') return toast('Already posted', 'err');
    if (!it.scheduled_at) return swap(it.id, ymd(day)); // off the bench: takes the day's time and Drive folder
    const was = new Date(it.scheduled_at); // a moved post keeps its clock time (client posts stay at 7 pm)
    const at = new Date(day); at.setHours(was.getHours(), was.getMinutes(), 0, 0);
    try {
      await api(`/api/items/${it.id}`, { method: 'PATCH', body: { scheduled_at: at.toISOString() } });
      const wasEmpty = !(byDay[ymd(day)] || []).filter((x) => x.id !== it.id).length;
      if (wasEmpty && s.filled + 1 === s.days && new Date(day).getMonth() === m - 1) setTimeout(() => setBurst(Date.now()), 300); // you just filled the month
      setPop({ key: ymd(day), t: Date.now(), label: wasEmpty ? '+1 day' : 'Moved' });
      setTimeout(() => setPop(null), 900);
      reload();
    } catch (e) { toast(e.message, 'err'); }
  };
  const step = (d) => { if (rolling) return setShift(shift + d * 4); const x = new Date(y, m - 1 + d, 1); setMonth(ymd(x).slice(0, 7)); };
  const scan = async () => { setScanning(true); const r = await api(`/api/clients/${slug}/scan`, { method: 'POST' }).catch((e) => toast(e.message, 'err')); setScanning(false); if (r) toast(r.added ? `${r.added} new from Drive` : 'Drive is up to date'); };

  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="ph">
        <ClientAv c={c} size={58} />
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">{c.brokerage || (c.house ? 'Your own account' : 'Client')}</div>
          <h1 className="ellip">{c.name}</h1>
        </div>
        <div className="acts">
          {c.platforms.map((p) => <span key={p} className="pchip lg" style={{ '--c': PLATFORM[p].color }} title={PLATFORM[p].label}><Icon name={PLATFORM[p].icon} size={15} /></span>)}
          <button className="btn icon" title="Check Drive for new posts" onClick={scan}><Icon name="FolderSync" size={16} className={scanning ? 'spin' : ''} /></button>
          {c.instagram && <a className="btn" href={`https://instagram.com/${c.instagram}`} target="_blank" rel="noreferrer"><Icon name="Instagram" size={16} />@{c.instagram}</a>}
          <a className="btn primary" href={`#/present/${slug}`}><Icon name="Play" size={16} fill="currentColor" />Present</a>
        </div>
      </div>
      {(c.links?.length > 0 || !c.house) && <SiteBar c={c} />}
      <nav className="wtabs">
        {TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => pickTab(k)}>{l}{k === 'onboarding' && !c.house ? <span className="mono faint">{data.onboarding.filter((o) => o.done).length}/{data.onboarding.length}</span> : null}</button>)}
      </nav>
      {tab === 'week' && <WeekView items={items} client={c} openItem={openItem} />}
      {tab === 'board' && <Pipeline openItem={openItem} onNew={onNew} lockClient={slug} />}
      {tab === 'brand' && <BrandTab client={c} brand={data.brand} />}
      {tab === 'onboarding' && <OnboardingTab client={c} steps={data.onboarding} />}
      {tab === 'leads' && <div style={{ maxWidth: 640 }}><Leads slug={slug} summary={s} /></div>}
      {tab === 'music' && <MusicTab client={c} items={items} openItem={openItem} />}
      {tab === 'calendar' && <>

      <div className="cpage">
        <div className="card pad">
          <div className="card-h">
            <button className="btn icon sm" onClick={() => step(-1)}><Icon name="ChevronLeft" size={16} /></button>
            <b style={{ fontSize: 18, letterSpacing: '-.01em', minWidth: 170, textAlign: 'center' }}>{spanLabel}</b>
            <button className="btn icon sm" onClick={() => step(1)}><Icon name="ChevronRight" size={16} /></button>
            <span className="grow" />
            <div className="seg"><button className={rolling ? 'on' : ''} onClick={() => pickSpan('next')}>30 days</button><button className={rolling ? '' : 'on'} onClick={() => pickSpan('month')}>Month</button></div>
          </div>
          <div className="mcal">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div className="wd" key={d}>{d}</div>)}
            {Array.from({ length: offset }, (_, i) => <div key={'s' + i} />)}
            {days.map((d) => {
              const k = ymd(d);
              // Two posts on one day (e.g. a reel and a carousel): both show, side by side, in time order, and each half opens its own post.
              const list = (byDay[k] || []).slice().sort((a, b) => Date.parse(a.scheduled_at || a.published_at) - Date.parse(b.scheduled_at || b.published_at));
              const main = list.find((i) => i.stage === 'review') || list[0];
              const pair = list.length > 1 ? list.slice(0, 2) : null;
              // One card with two creatives (meta.extraMedia, e.g. a carousel for Instagram/Facebook + the video for X/LinkedIn): same split tile.
              const xthumb = !pair && main?.meta?.extraMedia?.media?.[0]?.thumb;
              const past = k < today;
              const st = main && STAGES[main.stage];
              return (
                <div key={k} className={`mday ${k === today ? 'today' : ''} ${past ? 'past' : ''} ${main ? `has s-${main.stage}` : ''} ${main && isPlanned(main) ? 'planned' : ''} ${over === k ? 'drop' : ''} ${pop?.key === k ? 'pop' : ''}`}
                  draggable={!!main && main.stage !== 'published'} onDragStart={() => main && setDrag(main.id)} onDragEnd={() => setDrag(null)}
                  onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver((o) => (o === k ? null : o))} onDrop={() => place(d)}
                  onClick={() => main && openItem(main.id)}>
                  {main ? (
                    <>
                      {pair ? (
                        <span className="split">
                          {pair.map((it) => (
                            <span key={it.id} className="half" title={niceTitle(it)} draggable={it.stage !== 'published'}
                              onDragStart={(e) => { e.stopPropagation(); setDrag(it.id); }} onClick={(e) => { e.stopPropagation(); openItem(it.id); }}>
                              {coverOf(it) ? <img src={thumbSrc(coverOf(it))} alt="" draggable={false} /> : <span className="ph-title">{niceTitle(it)}</span>}
                              <span className="k"><Icon name={KINDS[it.kind]?.icon} size={12} /></span>
                            </span>
                          ))}
                        </span>
                      ) : xthumb ? (
                        <span className="split">
                          <span className="half" title={`${niceTitle(main)} · ${main.meta.extraMedia.label || 'second creative'}`}>{coverOf(main) ? <img src={thumbSrc(coverOf(main))} alt="" draggable={false} /> : <span className="ph-title">{niceTitle(main)}</span>}<span className="k"><Icon name={KINDS[main.kind]?.icon} size={12} /></span></span>
                          <span className="half" title={main.meta.extraMedia.label || 'second creative'}><img src={thumbSrc(xthumb)} alt="" draggable={false} /><span className="k"><Icon name={(main.meta.extraMedia.media[0].type === 'image' ? KINDS.carousel : KINDS.reel)?.icon} size={12} /></span></span>
                        </span>
                      ) : coverOf(main) ? <img src={thumbSrc(coverOf(main))} alt="" draggable={false} /> : <span className="ph-title">{niceTitle(main)}</span>}
                      {isPlanned(main) && <span className="ptag">Planned</span>}
                      {!pair && !xthumb && <span className="k"><Icon name={KINDS[main.kind]?.icon} size={12} /></span>}
                      {list.length > 2 && <span className="more-n">+{list.length - 2}</span>}
                      <span className="st">{main.stage === 'published' ? <Icon name="Check" size={11} /> : main.stage === 'review' ? <Icon name="Eye" size={11} /> : main.stage === 'approved' ? <Icon name="CircleCheck" size={11} /> : <Icon name={STAGES[main.stage]?.icon} size={11} />}</span>
                      {ig?.byItem?.[main.id] ? <PostNums p={ig.byItem[main.id]} /> : <span className="pdots" title="Captions written per platform">{c.platforms.map((p) => <i key={p} className={(main.captions?.[p] || (p === 'instagram' && main.caption)) ? 'on' : ''} />)}</span>}
                      <ProgressLine stage={main.stage} />
                    </>
                  ) : <span className="plus"><Icon name={past ? 'Minus' : 'Plus'} size={16} /></span>}
                  <span className="dn">{rolling && (d.getDate() === 1 || k === ymd(days[0])) ? short(d) : d.getDate()}</span>
                  {pop?.key === k && <span className="xp">{pop.label}</span>}
                </div>
              );
            })}
          </div>
          <div className="legend">
            {['review', 'approved', 'published'].map((st) => <span key={st}><i style={{ background: st === 'review' ? 'var(--accent)' : st === 'published' ? 'var(--good)' : 'var(--text-3)' }} />{STAGES[st].label}</span>)}
            <span><i className="dash" />Empty day</span>
          </div>
        </div>

        <div className="cunder">
          <div className={`card pad ${benchOver ? 'bench-drop' : ''}`} onDragOver={(e) => { if (items.find((i) => i.id === drag)?.scheduled_at) { e.preventDefault(); setBenchOver(true); } }}
            onDragLeave={() => setBenchOver(false)} onDrop={toBench}>
            <div className="card-h"><span className="eyebrow">Bench · ready, no day yet</span><span className="badge">{bank.length}</span></div>
            {bank.length ? (
              <div className="bank">
                {bank.map((i) => {
                  const bn = i.meta?.bench;
                  const beats = bn?.beats?.day && bn.beats.day >= today ? bn.beats : null;
                  return (
                    <div key={i.id} className={`kcard ${drag === i.id ? 'dragging' : ''}`} draggable onDragStart={() => setDrag(i.id)} onDragEnd={() => setDrag(null)} onClick={() => openItem(i.id)}
                      title={beats?.why ? `Beats ${dayLabel(beats.day)}: ${beats.why}` : undefined}>
                      <Thumb src={coverOf(i)} kind={i.kind} count={i.media.length} trial={i.trial} />
                      <div className="ti ellip">{bn?.rank ? <span className="brank">#{bn.rank}</span> : null}{niceTitle(i)}</div>
                      {(i.meta?.format || bn?.night) && <div className="bsub ellip faint">{[i.meta?.format, bn?.night && (bn.night === today ? 'made tonight' : `made ${dayLabel(bn.night)}`)].filter(Boolean).join(' · ')}</div>}
                      {beats && <button className="btn sm bswap" onClick={(e) => { e.stopPropagation(); swap(i.id, beats.day); }}><Icon name="ArrowLeftRight" size={13} />Swap in · {dayLabel(beats.day)}</button>}
                    </div>
                  );
                })}
              </div>
            ) : <div className="faint" style={{ fontSize: 13 }}>Every night's extra pieces wait here. Drag one onto a day to swap it in; drag a day's post here to take it off.</div>}
          </div>
          <Leads slug={slug} summary={s} />
          {!c.house && <ConnectClient c={c} />}
        </div>
      </div>
      <div className="today" style={{ marginTop: 16 }}>
        <Stat label="Followers" value={fmt(s.followers)} sub={s.newFollowers != null ? `${s.newFollowers >= 0 ? '+' : ''}${fmt(s.newFollowers)} vs 30 days ago` : c.connected ? 'tracking from today' : 'connect Instagram to track'} />
        <Stat label="DM leads · 30 days" value={s.leads30} sub="people who reached out" />
        <Stat label="High intent · 30 days" value={s.hot30} sub={`${s.booked30} booked a call or meeting`} />
        <div className="card kpi span-3" style={{ paddingBottom: 18 }}>
          <div className="top">Month filled</div>
          <div className="val"><span className="big">{s.filled}<span className="faint" style={{ fontSize: 20 }}>/{s.days}</span></span>{filledPct >= 1 && <span className="delta up">Full</span>}</div>
          <div className="fillbar xl" style={{ marginTop: 'auto' }}><i style={{ width: `${filledPct * 100}%` }} /></div>
        </div>
      </div>
      {!c.house && <IgNumbers ig={ig} />}
      </>}
      {burst > 0 && <Confetti key={burst} />}
    </div>
  );
}

// Quick links from profile.md (## Quick links) and the twice-a-day website check: are we up to date with the client's site?
const linkIcon = (l) => /dropbox|drive|footage|folder/i.test(l) ? 'FolderOpen' : /listing|shop|store|menu|book/i.test(l) ? 'House' : 'Globe';
const whenLabel = (iso) => {
  const d = new Date(iso), t = d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace(/\./g, '');
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? `today ${t}` : days === 1 ? `yesterday ${t}` : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
};
function SiteBar({ c }) {
  const s = c.sitecheck;
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const recheck = async () => {
    setBusy(true);
    try { const r = await api(`/api/clients/${c.slug}/sitecheck/run`, { method: 'POST' }); const n = r.sitecheck?.issues?.length; toast(!r.ok ? 'Check failed, try again' : n ? `${n} post${n > 1 ? 's' : ''} to fix` : 'Up to date with the website', r.ok && !n ? undefined : 'err'); }
    catch (e) { toast(e.message, 'err'); }
    setBusy(false);
  };
  const stale = s && Date.now() - Date.parse(s.at) > 14 * 36e5; // the check runs at 6 am and 4 pm
  const where = s?.sources?.join(' + ') || 'the website';
  return (
    <div className="sitebar">
      {(c.links || []).map((l) => <a key={l.url} className="btn sm" href={l.url} target="_blank" rel="noreferrer"><Icon name={linkIcon(l.label)} size={14} />{l.label}</a>)}
      {!c.house && <span className={`siteok ${!s ? '' : s.issues.length ? 'warn' : stale ? '' : 'ok'}`}>
        {!s ? <><Icon name="Globe" size={14} />Website not checked yet</>
          : s.issues.length ? <><Icon name="TriangleAlert" size={14} />{s.issues[0]}{s.issues.length > 1 ? ` · ${s.issues.length - 1} more` : ''}</>
          : <><Icon name={stale ? 'Globe' : 'CircleCheck'} size={14} />Up to date with {where}<span className="mono">checked {whenLabel(s.at)}</span></>}
      </span>}
      {!c.house && <button className="btn sm" onClick={recheck} disabled={busy} title="Check their website again now"><Icon name="RefreshCw" size={14} className={busy ? 'spin' : ''} />{busy ? 'Checking…' : 'Check now'}</button>}
    </div>
  );
}

// The client's own Instagram numbers (swipe file's nightly pull): views, likes, comments, shares; saves aren't public.
const kfmt = (n) => (n == null ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K` : String(Math.round(n)));
function PostNums({ p }) {
  const tip = [p.views != null && `${fmt(p.views)} plays`, p.likes != null && `${fmt(p.likes)} likes`, p.comments != null && `${fmt(p.comments)} comments`, p.shares != null && `${fmt(p.shares)} shares`, p.x != null && `${p.x}× their usual`].filter(Boolean).join(' · ');
  return (
    <a className={`nums ${p.x >= 2 ? 'hot' : ''}`} href={p.url} target="_blank" rel="noreferrer" title={tip} onClick={(e) => e.stopPropagation()}>
      <Icon name={p.views != null ? 'Play' : 'Heart'} size={10} />{kfmt(p.views ?? p.likes)}
      {p.comments ? <><Icon name="MessageCircle" size={10} />{kfmt(p.comments)}</> : null}
    </a>
  );
}
function IgNumbers({ ig }) {
  if (!ig) return null;
  if (!ig.handle) return <div className="card pad ign" style={{ marginTop: 16 }}><span className="eyebrow">Instagram numbers</span><div className="faint" style={{ fontSize: 13, marginTop: 6 }}>No Instagram handle in this client's profile yet.</div></div>;
  const pace = Math.min(1, (ig.pace90 || 0) / ig.goal);
  const kinds = Object.entries(ig.byKind || {});
  const fm = (ig.byFormat || []).filter((f) => f.posts >= 2);
  return (
    <div className="card pad ign" style={{ marginTop: 16 }}>
      <div className="card-h">
        <span className="eyebrow">Views · last {ig.days} days</span>
        <span className="faint mono" style={{ fontSize: 11 }}>@{ig.handle}{ig.pulled ? ` · pulled ${ago(ig.pulled)}` : ''}</span>
      </div>
      <div className="ign-goal">
        <span className="big">{kfmt(ig.views90)}</span><span className="faint"> of {kfmt(ig.goal)}</span>
        <span className={`delta ${pace >= 1 ? 'up' : ''}`} style={{ marginLeft: 10 }}>on pace for {kfmt(ig.pace90)}</span>
      </div>
      <div className="ign-bar" title={`Bar: views so far. Line: the last 30 days × 3 (${fmt(ig.pace90)})`}>
        <i style={{ width: `${ig.pct * 100}%` }} /><b style={{ left: `${pace * 100}%` }} />
      </div>
      <div className="ign-grid">
        <div>
          <div className="eyebrow">Usual post</div>
          {kinds.map(([k, v]) => (
            <div key={k} className="ign-row"><span>{v.posts} {k}{v.posts > 1 ? 's' : ''}</span><span className="mono">{v.views != null ? `${kfmt(v.views)} plays · ` : ''}{kfmt(v.likes)} likes · {v.comments ?? 0} comments</span></div>
          ))}
        </div>
        <div>
          <div className="eyebrow">Formats (median vs their usual)</div>
          {fm.length ? fm.slice(0, 5).map((f) => (
            <div key={f.id} className="ign-row"><span className="ellip">{f.name}</span><span className={`mono ${f.x >= 1.5 ? 'good' : f.x < 1 ? 'faint' : ''}`}>{f.x}× · {f.posts} posts</span></div>
          )) : <div className="faint" style={{ fontSize: 13 }}>Not enough tagged posts yet</div>}
        </div>
        <div>
          <div className="eyebrow">Best posts</div>
          {(ig.best || []).map((p) => (
            <a key={p.code} className="ign-row link" href={p.url} target="_blank" rel="noreferrer"><span className="ellip">{p.line || p.code}</span><span className="mono">{kfmt(p.views ?? p.likes)} · {p.x}×</span></a>
          ))}
        </div>
      </div>
      <div className="faint" style={{ fontSize: 12, marginTop: 10 }}>Public numbers from the swipe file's nightly pull. Saves and reach need the client's own Instagram insights. {ig.unlinked ? `${ig.unlinked} posts in the last ${ig.days} days aren't on an HQ card.` : ''}</div>
    </div>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="card kpi span-3">
      <div className="top">{label}</div>
      <div className="val"><span className="big">{value ?? '–'}</span></div>
      <div className="faint mono" style={{ marginTop: 4 }}>{sub}</div>

    </div>
  );
}

const LEAD = {
  new: { label: 'New DM', color: 'var(--text-3)', icon: 'MessageCircle' },
  engaged: { label: 'Talking', color: 'var(--text-2)', icon: 'MessagesSquare' },
  hot: { label: 'High intent', color: 'var(--accent-ink)', icon: 'Flame' },
  booked: { label: 'Booked', color: 'var(--good)', icon: 'CalendarCheck' },
};
const NEXT = { new: 'engaged', engaged: 'hot', hot: 'booked', booked: 'new' };

function Leads({ slug, summary }) {
  const [name, setName] = useState('');
  const toast = useToast();
  const max = Math.max(1, summary.funnel[0]?.n || 0);
  const add = async () => {
    if (!name.trim()) return;
    await api('/api/leads', { method: 'POST', body: { client: slug, name: name.trim().replace(/^@/, ''), handle: name.trim().startsWith('@') ? name.trim().slice(1) : null } }).catch((e) => toast(e.message, 'err'));
    setName('');
  };
  return (
    <div className="card pad">
      <div className="card-h"><span className="eyebrow">Leads · 30 days</span></div>
      <div className="funnel">
        {summary.funnel.map((f) => (
          <div key={f.stage} className="frow" style={{ '--c': LEAD[f.stage].color }}>
            <span className="row" style={{ gap: 7 }}><Icon name={LEAD[f.stage].icon} size={14} color={LEAD[f.stage].color} />{LEAD[f.stage].label}</span>
            <span className="ftrack"><i style={{ width: `${(f.n / max) * 100}%` }} /></span>
            <b>{f.n}</b>
          </div>
        ))}
      </div>
      <div className="row" style={{ marginTop: 14 }}>
        <input className="input" placeholder="Add a lead: name or @handle" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} style={{ height: 34 }} />
        <button className="btn sm icon" onClick={add}><Icon name="Plus" size={15} /></button>
      </div>
      <div className="leads">
        {summary.leads.slice(0, 12).map((l) => (
          <div key={l.id} className="lead">
            <span className="grow ellip"><b>{l.name}</b>{l.listing ? <span className="faint"> · {l.listing}</span> : null}</span>
            <span className="faint" style={{ fontSize: 11.5 }}>{ago(l.created_at)}</span>
            <button className="chip sm" style={{ '--c': LEAD[l.stage].color }} title="Tap to move forward" onClick={() => api(`/api/leads/${l.id}`, { method: 'PATCH', body: { stage: NEXT[l.stage] } })}>
              <Icon name={LEAD[l.stage].icon} size={11} />{LEAD[l.stage].label}
            </button>
          </div>
        ))}
        {!summary.leads.length && <div className="faint" style={{ fontSize: 12.5, paddingTop: 8 }}>Tap a lead's chip to move it: New → Talking → High intent → Booked.</div>}
      </div>
    </div>
  );
}

function ConnectClient({ c }) {
  const [token, setToken] = useState('');
  const toast = useToast();
  if (c.connected) return <div className="card pad row"><span className="dot" style={{ '--c': 'var(--good)' }} /><span className="grow">Instagram connected · trial reels on</span></div>;
  const save = async () => {
    try { const r = await api('/api/connect/token', { method: 'POST', body: { token, client: c.slug } }); setToken(''); toast(`Connected @${r.username}`); }
    catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div className="card pad">
      <div className="card-h"><span className="eyebrow">Post + trial reels from the HQ</span><span className="dot" /></div>
      <div className="faint" style={{ fontSize: 12.5, marginBottom: 10 }}>{c.name.split(' ')[0]} accepts the tester invite for the {appName()} app, then paste the token from the Meta dashboard.</div>
      <div className="row"><input className="input" type="password" placeholder="Access token" value={token} onChange={(e) => setToken(e.target.value)} style={{ height: 34 }} /><button className="btn sm primary" disabled={!token} onClick={save}>Connect</button></div>
    </div>
  );
}

function Confetti() {
  const bits = useMemo(() => Array.from({ length: 70 }, (_, i) => ({
    l: Math.random() * 100, d: Math.random() * 0.4, r: Math.random() * 360, c: ['#2563eb', '#ededed', '#a1a1a6', '#5b8ff7'][i % 4], s: 6 + Math.random() * 6,
  })), []);
  return <div className="confetti">{bits.map((b, i) => <i key={i} style={{ left: `${b.l}%`, animationDelay: `${b.d}s`, background: b.c, width: b.s, height: b.s * 1.6, transform: `rotate(${b.r}deg)` }} />)}</div>;
}
