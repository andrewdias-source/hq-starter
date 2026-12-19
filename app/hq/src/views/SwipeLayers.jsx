// Swipe file → Formats and Looks: which formats of content are working right now, and the visual styles that live in
// the swipe file. A format is a repeatable idea ("What people get wrong about [topic]"), tagged on every post in the
// file by its caption; a look is a visual style with the template we build it from and the clients it's approved for.
// Our own cards join them with meta.format / meta.look. Both lists ship empty (swipe/formats.json, swipe/looks.json).
// The way a piece starts: pick a format → facts with sources → pick a look → build from its template.
// Data: GET /api/swipe/formats, /api/swipe/formats/:id, /api/swipe/looks (server/formats.js; definitions in swipe/*.json).
import { useEffect, useState } from 'react';
import { Icon, Empty, useToast } from '../components/ui.jsx';
import { api, useLive, fmt } from '../lib/api.js';
import { STAGES } from '../lib/meta.js';
import { Pic, times, kindOf, isReel, dur } from './Swipe.jsx';
import { StylePicksList } from './StylePicks.jsx';

const TREND = {
  rising: ['TrendingUp', 'Rising', 'Its posts from the last 60 days beat its older posts by a quarter or more'],
  new: ['Sparkles', 'New', 'Only posted in the last 60 days'],
  steady: ['MoveRight', 'Steady', 'Its last 60 days do about as well as before'],
  cooling: ['TrendingDown', 'Cooling', 'Its posts from the last 60 days do worse than its older ones'],
  quiet: ['Minus', 'Quiet', 'Fewer than 3 posts in the last 60 days'],
};
const KINDS = [['', 'All'], ['reel', 'Reels'], ['carousel', 'Carousels']];
const kindWord = { reel: 'reels', carousel: 'carousels', image: 'photos' };
const first = (n = '') => n.split(' ')[0];
const stageLabel = (s) => STAGES[s]?.label || s;

function Poster({ p, onOpen }) {
  const t = times(p);
  const k = kindOf(p);
  return (
    <button className="fl-poster" onClick={(e) => { e.stopPropagation(); onOpen(p.code); }}title={`@${p.username}${p.hook ? ` · ${p.hook}` : ''}`}>
      <Pic src={p.thumb} icon={k.icon} />
      <span className="sb-k"><Icon name={k.icon} size={12} />{p.format === 'carousel' && p.slides > 1 ? p.slides : isReel(p) && p.duration ? dur(p.duration) : ''}</span>
      {t && <span className={`sb-xb ${t.hot ? 'hot' : ''}`}>{t.text}<i>{t.k}</i></span>}
    </button>
  );
}

function Trend({ t }) {
  const [ic, label, tip] = TREND[t] || TREND.quiet;
  return <span className={`chip sm fl-trend ${t}`} title={tip}><Icon name={ic} size={12} />{label}</span>;
}

// Our own cards in a format or look: the post's cover, the client, where it is.
function Ours({ list, editItem }) {
  if (!list?.length) return null;
  return (
    <div className="fl-ours">
      {list.map((c) => (
        <button key={c.id} className="fl-our" onClick={() => editItem?.(c.id)} title={c.title}>
          <span className="fl-our-pic">{c.thumb ? <img src={c.thumb} alt="" loading="lazy" /> : <Icon name={c.kind === 'reel' ? 'Clapperboard' : 'GalleryHorizontal'} size={20} />}</span>
          <b>{first(c.clientName)}</b>
          <span className="faint">{stageLabel(c.stage)}{c.scheduled_at ? ` · ${new Date(c.scheduled_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` : ''}</span>
        </button>
      ))}
    </div>
  );
}

export function FormatsView({ file, onOpen, editItem, clients, openId, setOpenId }) {
  const { data } = useLive(`/api/swipe/formats?file=${file}`);
  if (openId) return <FormatDetail id={openId} file={file} onBack={() => setOpenId(null)} onOpen={onOpen} editItem={editItem} clients={clients} />;
  if (!data) return <div className="page"><div className="card"><Empty icon="Loader" title="Loading" /></div></div>;
  if (!data.formats.length) return <div className="page"><div className="card"><Empty icon="Shapes" title="No formats yet" sub="A format is a repeatable idea, found in captions by a pattern. Add one to swipe/formats.json (copy the _example there) and the posts that match show up here, with which formats are rising." /></div></div>;
  return (
    <div className="page fl-page">
      <p className="faint fl-note">
        Repeatable ideas that work as reels or carousels. {fmt(data.posts - data.untagged)} of the {fmt(data.posts)} posts here are tagged by their caption.
        Rising = its posts from the last {data.recentDays} days beat its older ones. The × is the median post against its account's usual.
      </p>
      <div className="fl-grid">
        {data.formats.map((f) => (
          <div key={f.id} className="card fl-card" onClick={() => setOpenId(f.id)}>
            <div className="fl-strip">{f.examples.map((p) => <Poster key={p.code} p={p} onOpen={(code) => onOpen(code, f.examples.map((x) => x.code))} />)}</div>
            <div className="fl-body">
              <div className="fl-row"><Trend t={f.stats.trend} />{f.ours > 0 && <span className="chip sm" title="Our cards in this format"><Icon name="Check" size={11} />{f.ours} ours</span>}</div>
              <h3>{f.name}</h3>
              <p className="faint">{f.pattern}</p>
              <div className="fl-nums">
                <span><b>{fmt(f.stats.posts)}</b> posts</span>
                <span title="The middle post against its account's usual"><b>{f.stats.median ?? '–'}×</b> median</span>
                <span title="Posts at 5× their account's usual or more"><b>{f.stats.hits}</b> hits</span>
                <span><b>{f.stats.recent}</b> in 60 days</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FormatDetail({ id, file, onBack, onOpen, editItem, clients }) {
  const [kind, setKind] = useState('');
  const { data, reload } = useLive(`/api/swipe/formats/${id}?file=${file}${kind ? `&kind=${kind}` : ''}`);
  const [pick, setPick] = useState([]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { window.scrollTo(0, 0); }, [id]);
  if (!data) return <div className="page"><div className="card"><Empty icon="Loader" title="Loading" /></div></div>;
  if (data.error) return <div className="page"><div className="card"><Empty icon="SearchX" title={data.error} /></div></div>;
  const s = data.stats;
  const pool = clients.list.filter((c) => (file === 'house' ? c.house : !c.house));
  const make = async () => {
    setBusy(true);
    try {
      const r = await api(`/api/swipe/formats/${id}/make`, { method: 'POST', body: { clients: pick, kind } });
      toast(`${r.made.length} idea card${r.made.length === 1 ? '' : 's'} made`);
      setPick([]); reload();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const codes = data.posts.map((p) => p.code);
  return (
    <div className="page fl-page">
      <button className="btn sm ghost fl-back" onClick={onBack}><Icon name="ChevronLeft" size={14} />All formats</button>
      <div className="fl-head">
        <div>
          <div className="fl-row"><Trend t={s.trend} /><span className="faint">{Object.entries(s.kinds).map(([k, n]) => `${n} ${kindWord[k] || k}`).join(' · ')} · {s.accounts} accounts</span></div>
          <h2>{data.name}</h2>
          <p className="muted">{data.pattern}</p>
          {data.how && <p className="fl-how"><Icon name="ListChecks" size={14} />{data.how}</p>}
          {data.why && <p className="fl-how"><Icon name="TrendingUp" size={14} />{data.why}</p>}
        </div>
        <div className="card fl-band">
          <div><b>{s.median ?? '–'}×</b><i>median</i></div>
          <div><b>{s.hits}</b><i>at 5×+</i></div>
          <div><b>{s.recentMedian ?? '–'}×</b><i>last 60 days</i></div>
          <div><b>{s.olderMedian ?? '–'}×</b><i>before</i></div>
        </div>
      </div>
      <div className="card fl-make">
        <b>Make it for</b>
        <div className="fl-pick">
          {pool.map((c) => (
            <button key={c.slug} className={`chip ${pick.includes(c.slug) ? 'on' : ''}`} onClick={() => setPick(pick.includes(c.slug) ? pick.filter((x) => x !== c.slug) : [...pick, c.slug])}>
              {pick.includes(c.slug) && <Icon name="Check" size={12} />}{first(c.name)}
            </button>
          ))}
        </div>
        <button className="btn primary sm" disabled={!pick.length || busy} onClick={make}><Icon name="Sparkles" size={14} />{busy ? 'Making…' : 'Make idea cards'}</button>
      </div>
      {data.ours.length > 0 && <section><h3 className="fl-h3">Ours</h3><Ours list={data.ours} editItem={editItem} /></section>}
      <section>
        <div className="fl-row fl-h3row">
          <h3 className="fl-h3">In the swipe file · {fmt(data.total)}</h3>
          <div className="seg">{KINDS.map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l}</button>)}</div>
        </div>
        {!data.posts.length ? <div className="card"><Empty icon="SearchX" title="None of this kind yet" /></div> : (
          <div className="sb-grid">
            {data.posts.map((p) => (
              <div key={p.code} className="sb-tile" onClick={() => onOpen(p.code, codes)}>
                <Poster p={p} onOpen={() => onOpen(p.code, codes)} />
                <div className="sb-info">
                  <div className="sb-u"><b>@{p.username}</b>{p.wonder && <span title="A viral hit"><Icon name="Zap" size={12} /></span>}</div>
                  {p.hook && <div className="faint fl-hook">{p.hook}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function LooksView({ onOpen, editItem, clients }) {
  const [client, setClient] = useState('');
  const { data, reload } = useLive(`/api/swipe/looks${client ? `?client=${client}` : ''}`);
  if (!data) return <div className="page"><div className="card"><Empty icon="Loader" title="Loading" /></div></div>;
  return (
    <div className="page fl-page">
      <div className="fl-row fl-h3row">
        <p className="faint fl-note">Styles we copied from the swipe file, each with the template the next one starts from and the clients it's approved for. A new piece picks a look here before anyone designs from scratch.</p>
        <div className="seg">{[['', 'All'], ...clients.list.map((c) => [c.slug, first(c.name)])].map(([k, l]) => <button key={k} className={client === k ? 'on' : ''} onClick={() => setClient(k)}>{l}</button>)}</div>
      </div>
      {!data.looks.length && <div className="card"><Empty icon="Palette" title={client ? 'No looks for this one yet' : 'No looks yet'} sub={client ? undefined : 'A look is a visual style you copy from the swipe file, with its template. Add one to swipe/looks.json (copy the _example there).'} /></div>}
      <div className="lk-list">
        {data.looks.map((l) => {
          const codes = l.refs.filter((r) => !r.missing).map((r) => r.code);
          return (
            <div key={l.id} className="card lk-card">
              <div className="lk-head">
                <span className="chip sm"><Icon name={l.kind === 'reel' ? 'Clapperboard' : 'GalleryHorizontal'} size={12} />{l.kind}</span>
                <h3>{l.name}</h3>
                <p className="faint">{l.line}</p>
                <div className="lk-clients">
                  {l.clients.map((c) => <span key={c.slug} className="chip sm" title={c.note}><Icon name="Check" size={11} />{first(c.name)} · {c.since}</span>)}
                </div>
                {l.template && (
                  <div className="lk-tpl mono" title={l.template.note}>
                    <Icon name={l.template.type === 'edits' ? 'Film' : 'FileCode'} size={13} />
                    {l.template.type === 'edits' ? `Edits: ${l.template.project}` : l.template.kit ? `${l.template.kit} · ${l.template.path}` : l.template.path}
                  </div>
                )}
                {l.template?.note && <p className="faint lk-tnote">{l.template.note}</p>}
              </div>
              <div className="lk-rows">
                {l.refs.length > 0 && (
                  <div><i className="lk-lbl">From the swipe file</i>
                    <div className="lk-strip">
                      {l.refs.map((r) => r.missing
                        ? <a key={r.code} className="fl-poster miss" href={r.url} target="_blank" rel="noreferrer"><Icon name="Instagram" size={20} /></a>
                        : <Poster key={r.code} p={r} onOpen={(code) => onOpen(code, codes)} />)}
                    </div>
                  </div>
                )}
                {(l.examples.length > 0 || l.ours.length > 0) && (
                  <div><i className="lk-lbl">Ours</i>
                    <Ours list={[...l.examples, ...l.ours.filter((o) => !l.examples.some((e) => e.id === o.id))]} editItem={editItem} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {data.picks.length > 0 && (
        <section className="lk-picks">
          <h3 className="fl-h3">Style picks</h3>
          <p className="faint fl-note">Competitor styles tried on one post, side by side. The one you pick becomes a look above.</p>
          <StylePicksList picks={data.picks} reload={reload} openItem={editItem} />
        </section>
      )}
    </div>
  );
}

// Made for you (only when the remix feature is on): what the morning remix run built from the swipe file, each reference beside every
// client's finished version. Yes puts a version on that client's next open day for Review; no takes it off with a reason.
const STATUS = { building: ['Loader', 'Building'], ready: ['Sparkles', 'Ready for you'], failed: ['TriangleAlert', 'Couldn’t build'], yes: ['CircleCheck', 'Yes'], no: ['X', 'No'] };
export function RemixView({ onOpen, editItem }) {
  const { data, reload } = useLive('/api/remix');
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const [why, setWhy] = useState({});
  const act = async (v, yes) => {
    setBusy(v.id);
    try {
      const r = await api(`/api/remix/${v.id}/${yes ? 'yes' : 'no'}`, { method: 'POST', body: yes ? {} : { reason: why[v.id] || '' } });
      if (r.error) throw new Error(r.error);
      toast(yes ? `On ${new Date(r.scheduled_at).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })} for ${first(v.clientName)}, in Review` : 'Taken off');
      reload();
    } catch (e) { toast(e.message, 'err'); }
    setBusy(null);
  };
  if (!data) return <div className="page"><div className="card"><Empty icon="Loader" title="Loading" /></div></div>;
  if (!data.groups.length) return <div className="page"><div className="card"><Empty icon="Sparkles" title="Nothing made yet" sub="When the morning remix run is set up, it takes the swipe file's best new carousels and makes one for each client. They show up here, beside the post they came from." /></div></div>;
  let lastRun = null;
  return (
    <div className="page rx">
      {data.groups.map((g) => {
        const head = g.run !== lastRun;
        lastRun = g.run;
        return (
          <div key={`${g.run}${g.code}`}>
            {head && <div className="eyebrow rx-run">{new Date(`${g.run}T12:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })}</div>}
            <div className="card pad rx-group">
              <div className="rx-ref">
                {g.ref?.username ? <Poster p={g.ref} onOpen={(c) => onOpen(c, [c])} /> : null}
                <div className="rx-ref-t">
                  <b>@{g.ref?.username || '?'}</b>
                  <span className="faint mono">{g.ref?.x || ''}{g.ref?.comments ? ` · ${fmt(g.ref.comments)} comments` : ''}</span>
                  {g.why && <span className="rx-why">{g.why}</span>}
                  {g.ref?.url && <a className="faint" href={g.ref.url} target="_blank" rel="noreferrer">Open on Instagram</a>}
                </div>
              </div>
              <div className="rx-versions">
                {g.versions.map((v) => {
                  const [ic, label] = STATUS[v.status] || STATUS.building;
                  const done = v.status === 'yes' || v.status === 'no';
                  return (
                    <div key={v.id} className={`rx-v ${v.status}`}>
                      <button className="rx-pic" onClick={() => editItem?.(v.id)} title="Open the card: every slide and the caption">
                        {v.thumb ? <img src={v.thumb} alt="" loading="lazy" /> : <Icon name={v.kind === 'reel' ? 'Clapperboard' : 'GalleryHorizontal'} size={22} />}
                        {v.slides > 1 && <span className="sb-k"><Icon name="GalleryHorizontal" size={12} />{v.slides}</span>}
                      </button>
                      <b>{first(v.clientName)}</b>
                      <span className={`rx-st ${v.status}`}><Icon name={ic} size={12} className={v.status === 'building' ? 'spin' : ''} />{label}{v.status === 'yes' && v.scheduled_at ? ` · ${new Date(v.scheduled_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` : ''}</span>
                      {v.status === 'no' && v.reason && <span className="faint rx-reason">“{v.reason}”</span>}
                      {v.status === 'failed' && v.note && <span className="faint rx-reason">{v.note}</span>}
                      {!done && v.status === 'ready' && (
                        <>
                          <input className="input sm" placeholder="Why not? (optional)" value={why[v.id] || ''} onChange={(e) => setWhy({ ...why, [v.id]: e.target.value })} />
                          <div className="rx-btns">
                            <button className="btn sm primary" disabled={busy === v.id} onClick={() => act(v, true)}><Icon name="Check" size={14} />Yes</button>
                            <button className="btn sm" disabled={busy === v.id} onClick={() => act(v, false)}><Icon name="X" size={14} />No</button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
