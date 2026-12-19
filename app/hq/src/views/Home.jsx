import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Thumb, Actor, Empty, ProgressLine, Delta, useToast } from '../components/ui.jsx';
import { Row, Poster, PeekProvider } from '../components/Rows.jsx';
import { initials } from '../components/Shell.jsx';
import { KINDS, STAGES, ACTORS } from '../lib/meta.js';
import { api, useLive, ago, fmt, pct, delta, thumbSrc, dur, niceTitle, titleFromCaption, coverOf, mediaUrl, onBench } from '../lib/api.js';
import { appName, houseName, houseShort, cfg, on as featureOn } from '../lib/config.js';

const t = (iso) => (iso ? Date.parse(iso) : 0);
const recentIds = () => { try { return JSON.parse(localStorage.getItem('hq-recent') || '[]'); } catch { return []; } };

export default function Home({ dash, openItem, onNew, clients }) {
  const { data: items } = useLive('/api/items');
  const { data: photoSets } = useLive('/api/photos');
  const pickWaiting = (photoSets || []).filter((s) => s.status === 'waiting');
  const [feedFilter, setFeedFilter] = useState('all');
  const [pick, setPick] = useState(0);
  const toast = useToast();

  const rows = useMemo(() => {
    const all = items || [];
    const notLive = (i) => !['published', 'publishing'].includes(i.stage);
    const needs = all.filter((i) => (i.stage === 'review' && !onBench(i)) || i.stage === 'failed').sort((a, b) => (t(a.scheduled_at) || 9e15) - (t(b.scheduled_at) || 9e15));
    const rec = recentIds();
    const pickup = rec.map((id) => all.find((i) => i.id === id)).filter((i) => i && notLive(i)).slice(0, 12);
    const upNext = all.filter((i) => ['approved', 'scheduled'].includes(i.stage)).sort((a, b) => (t(a.scheduled_at) || 9e15) - (t(b.scheduled_at) || 9e15));
    const ideas = all.filter((i) => ['idea', 'script', 'produce'].includes(i.stage));
    const live = all.filter((i) => i.stage === 'published').sort((a, b) => t(b.published_at) - t(a.published_at)).slice(0, 24);
    const now = Date.now();
    const perClient = (clients || []).map((c) => {
      const mine = all.filter((i) => i.client === c.slug);
      const ahead = mine.filter((i) => t(i.scheduled_at) >= now - 864e5 || (!i.scheduled_at && notLive(i))).sort((a, b) => (t(a.scheduled_at) || 9e15) - (t(b.scheduled_at) || 9e15));
      const behind = mine.filter((i) => !ahead.includes(i)).sort((a, b) => t(b.scheduled_at || b.published_at) - t(a.scheduled_at || a.published_at));
      return { c, list: [...ahead, ...behind].slice(0, 24) };
    }).filter((x) => x.list.length);
    return { needs, pickup, upNext, ideas, live, perClient };
  }, [items, clients]);

  if (!dash || !items) return <div className="page"><Empty icon="Loader" title="Loading" /></div>;
  const cmap = Object.fromEntries((clients || []).map((c) => [c.slug, c]));
  const queue = rows.needs.length ? rows.needs : rows.upNext.length ? rows.upNext : rows.live;
  const hero = queue[Math.min(pick, queue.length - 1)] || null;
  const { rings, kpis } = dash;
  const feed = dash.activity.filter((a) => feedFilter === 'all' || a.actor === feedFilter);

  const approve = async () => {
    try {
      await api(`/api/items/${hero.id}`, { method: 'PATCH', body: { stage: 'approved' } });
      toast(rows.needs.length > 1 ? `Approved · next up: ${niceTitle(rows.needs[1])}` : 'Approved · review queue clear');
      setPick(0);
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <PeekProvider openItem={openItem} clients={clients}>
      <div className="home">
        <Billboard item={hero} client={hero && cmap[hero.client]} total={rows.needs.length} idx={pick} setIdx={setPick} queueLen={queue.length}
          onOpen={() => hero && openItem(hero.id)} onApprove={approve} onNew={onNew} needsMode={!!rows.needs.length} />

        <div className="rows">
          <Row title="Pick photos" meta={pickWaiting.length ? `${pickWaiting.length} new photo set${pickWaiting.length > 1 ? 's' : ''}` : null} href="#/photos" count={pickWaiting.length}>
            {pickWaiting.map((s) => (
              <a key={s.id} href={`#/photos/${s.id}`} className="pk-home" title={`Pick the photos for ${s.listing}`}>
                <img src={`/photo-thumbs/${encodeURIComponent(s.id)}/${encodeURIComponent(s.cover)}`} alt="" />
                <span><b>{s.listing.split(',')[0]}</b>{s.count} photos · Claude chose {s.claude}</span>
              </a>
            ))}
          </Row>
          <Row title="Needs you" meta={rows.needs.length ? `${rows.needs.length} to review` : null} href={featureOn('pipeline') ? '#/pipeline' : '#/review'} count={rows.needs.length}>
            {rows.needs.map((i) => <Poster key={i.id} item={i} client={cmap[i.client]} onOpen={openItem} />)}
          </Row>
          <Row title="Pick up where you left off" count={rows.pickup.length}>
            {rows.pickup.map((i) => <Poster key={i.id} item={i} client={cmap[i.client]} onOpen={openItem} />)}
          </Row>

          <div className="strip-stats">
            <Stat label="Posted this week" v={rings.posted.value} of={rings.posted.goal} />
            <Stat label="Ready to post" v={rings.banked.value} of={rings.banked.goal} />
            <Stat label="Replied · 7 days" v={rings.replied.total ? Math.round((rings.replied.value / rings.replied.total) * 100) : 100} unit="%" c={rings.replied.total ? `${rings.replied.value} of ${rings.replied.total}` : 'nothing waiting'} />
            <Stat label="Followers" v={fmt(kpis.followers.value)} c={dash.connected ? `@${dash.profile?.username || ''}` : 'connect Instagram'} />
            <Stat label="Views · 7 days" v={fmt(kpis.views7.value)} d={delta(kpis.views7.value, kpis.views7.prev)} />
            <Stat label="Reach · 7 days" v={fmt(kpis.reach.value)} d={delta(kpis.reach.value, kpis.reach.prev)} />
          </div>

          <Row title="Up next" meta={rows.upNext.length ? `${rows.upNext.length} ready` : null} href={featureOn('planner') ? '#/planner' : undefined} count={rows.upNext.length}>
            {rows.upNext.map((i) => <Poster key={i.id} item={i} client={cmap[i.client]} onOpen={openItem} />)}
          </Row>
          {rows.perClient.map(({ c, list }) => (
            <Row key={c.slug} title={c.house ? houseName() : c.name} meta={`${c.filled}/${c.days} days this month`} href={`#/client/${c.slug}`} count={list.length}>
              {list.map((i) => <Poster key={i.id} item={i} client={c} onOpen={openItem} />)}
              {c.house && <button className="add-tile" onClick={() => onNew()} title="New post"><Icon name="Plus" size={24} /></button>}
            </Row>
          ))}
          <Row title="Ideas" meta={`${rows.ideas.length}`} count={rows.ideas.length + 1}>
            {rows.ideas.map((i) => <Poster key={i.id} item={i} client={cmap[i.client]} onOpen={openItem} />)}
            <button className="add-tile" onClick={() => onNew('reel', 'idea')} title="New idea"><Icon name="Plus" size={24} /></button>
          </Row>
          <Row title="Live" meta="last posts" count={rows.live.length}>
            {rows.live.map((i) => <Poster key={i.id} item={i} client={cmap[i.client]} onOpen={openItem} />)}
          </Row>

          <div className="duo">
            <div className="card pad">
              <div className="card-h"><span className="eyebrow">This week · {houseShort()}</span>{featureOn('planner') && <a className="btn ghost sm" href="#/planner">Planner<Icon name="ChevronRight" size={14} /></a>}</div>
              <div className="week">
                {dash.week.map((d) => {
                  const date = new Date(d.date);
                  const isToday = date.toDateString() === new Date().toDateString();
                  const past = date < new Date() && !isToday;
                  const n = d.items.length + d.posts.length;
                  return (
                    <div key={d.date} className={`wday ${isToday ? 'today' : ''} ${past ? 'past' : ''}`}>
                      <div className="d"><span>{date.toLocaleDateString('en-CA', { weekday: 'short' })}</span><b>{date.getDate()}</b></div>
                      {d.items.map((i) => <Thumb key={i.id} src={i.thumb} kind={i.kind} stage={i.stage} onClick={() => openItem(i.id)} style={{ cursor: 'pointer' }} />)}
                      {d.posts.map((p) => <a key={p.id} href={p.permalink} target="_blank" rel="noreferrer"><Thumb src={p.thumb} kind={p.type === 'REELS' ? 'reel' : 'post'} stage="published" /></a>)}
                      {!n && <div className="hole"><Icon name={past ? 'Minus' : 'Plus'} size={16} /></div>}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="card pad">
              <div className="card-h">
                <span className="eyebrow">Activity</span>
                <div className="seg">
                  {['all', 'claude', 'owner', 'instagram'].map((f) => (
                    <button key={f} className={feedFilter === f ? 'on' : ''} onClick={() => setFeedFilter(f)}>{f === 'all' ? 'All' : f === 'owner' ? 'You' : ACTORS[f].label}</button>
                  ))}
                </div>
              </div>
              <div className="feed feed-scroll">
                {feed.map((a) => (
                  <div className="ev" key={a.id} onClick={() => a.item_id && openItem(a.item_id)} style={{ cursor: a.item_id ? 'pointer' : 'default' }}>
                    <Actor actor={a.actor} size="sm" />
                    <div className="tx"><b>{a.actor === 'owner' ? 'You' : ACTORS[a.actor]?.label}</b> {a.text}</div>
                    <time>{ago(a.ts)}</time>
                  </div>
                ))}
                {!feed.length && <Empty icon="Activity" title="Nothing yet" sub="What Claude and you do shows up here" />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </PeekProvider>
  );
}

function Stat({ label, v, of, unit, c, d }) {
  return (
    <div className="stat">
      <span className="l">{label}</span>
      <span className="v">{v ?? '–'}{of ? <small> / {of}</small> : unit ? <small>{unit}</small> : null}</span>
      {d !== undefined ? <span className={`c ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`}>{d === null || !isFinite(d) ? 'no data last week' : `${d > 0 ? '+' : ''}${(d * 100).toFixed(0)}% vs last week`}</span> : c ? <span className="c">{c}</span> : null}
      {of ? <span className="goal"><i style={{ width: `${Math.min(100, ((+v || 0) / of) * 100)}%` }} /></span> : null}
    </div>
  );
}

function Billboard({ item, client, total, idx, setIdx, queueLen, onOpen, onApprove, onNew, needsMode }) {
  const [full, setFull] = useState(false);
  const [play, setPlay] = useState(false);
  const vid = useRef();
  useEffect(() => { setFull(false); setPlay(false); }, [item?.id]);
  useEffect(() => {
    if (!item || item.kind !== 'reel' || !item.media[0]?.thumb) return;
    const tm = setTimeout(() => setPlay(true), 1600); // like a trailer: the reel starts on its own, muted
    return () => clearTimeout(tm);
  }, [item?.id]);

  if (!item) {
    return (
      <section className="bill empty">
        <div className="fade" />
        <div className="copy">
          <h2>Nothing waiting on you</h2>
          <p>New posts from Claude and Drive land here first</p>
          <div className="acts"><button className="btn primary lg" onClick={() => onNew()}><Icon name="Plus" size={20} />New post</button></div>
        </div>
      </section>
    );
  }
  const m = item.media[0];
  const cover = coverOf(item);
  const k = KINDS[item.kind];
  const lines = (item.captions?.instagram || item.caption || item.hook || item.notes || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const caption = (titleFromCaption(item) ? lines.slice(1) : lines).slice(0, 3).join('\n');
  const vertical = item.kind === 'reel' || item.kind === 'story' || (m?.h && m?.w && m.h / m.w > 1.5);
  const label = { review: 'Review', failed: 'Fix and retry', approved: 'Schedule', scheduled: 'Open', published: 'View' }[item.stage] || 'Open';
  return (
    <section className="bill">
      <div className="art">
        {cover && <img className="amb" src={thumbSrc(cover)} alt="" />}
        <div className={`frame ${vertical ? 'v' : ''}`} onClick={onOpen}>
          {cover ? <img src={thumbSrc(cover)} alt="" /> : <span className="ph-ic"><Icon name={k?.icon} size={32} /></span>}
          {m?.type === 'image' && <img src={mediaUrl(item.id, 0, item.media?.[0])} alt={niceTitle(item)} onLoad={() => setFull(true)} style={{ opacity: full ? 1 : 0, transition: 'opacity 400ms var(--ease)' }} />}
          {play && m?.type === 'video' && <video ref={vid} src={mediaUrl(item.id, 0, item.media?.[0])} muted loop playsInline autoPlay className={full ? 'on' : ''} onCanPlay={() => setFull(true)} />}
        </div>
      </div>
      <div className="fade" />
      <div className="copy enter" key={item.id}>
        <div className="who">
          {client && !client.house ? <span className="cav" style={{ width: 24, height: 24, fontSize: 10 }}>{initials(client.name)}</span> : <span className="cav" style={{ width: 24, height: 24 }}><Icon name="Building2" size={12} /></span>}
          <span>{client ? client.name : houseName()}</span>·<span>{k?.label}{item.media.length > 1 ? ` · ${item.media.length} slides` : m?.duration ? ` · ${dur(m.duration)}` : ''}</span>
        </div>
        <h2>{niceTitle(item)}</h2>
        <p>{caption || 'No caption yet'}</p>
        <div className="acts">
          <button className="btn primary lg" onClick={onOpen}><Icon name="Play" size={20} fill="currentColor" />{label}</button>
          {item.stage === 'review' ? <button className="btn lg" onClick={onApprove}><Icon name="Check" size={20} />Approve</button>
            : item.permalink ? <a className="btn lg" href={item.permalink} target="_blank" rel="noreferrer"><Icon name="ArrowUpRight" size={20} />Instagram</a> : null}
        </div>
      <div className="side">
        <ProgressLine stage={item.stage} />
        <span>{STAGES[item.stage]?.label}</span>
        {queueLen > 1 && <>
          <span className="mono">{idx + 1} / {queueLen}{needsMode ? ' need you' : ''}</span>
          <button className="ibtn" onClick={() => setIdx((idx - 1 + queueLen) % queueLen)} aria-label="Previous"><Icon name="ChevronLeft" size={18} /></button>
          <button className="ibtn" onClick={() => setIdx((idx + 1) % queueLen)} aria-label="Next"><Icon name="ChevronRight" size={18} /></button>
        </>}
      </div>
      </div>
    </section>
  );
}
