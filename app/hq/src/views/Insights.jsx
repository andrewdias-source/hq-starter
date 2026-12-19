import { useState } from 'react';
import { Icon, Thumb, Delta, Empty } from '../components/ui.jsx';
import { KINDS } from '../lib/meta.js';
import { useLive, fmt, pct, delta } from '../lib/api.js';

const kindOf = (p) => (p.type === 'REELS' ? 'reel' : p.type === 'STORY' ? 'story' : p.mediaType === 'CAROUSEL_ALBUM' ? 'carousel' : 'post');
const METRICS = [['views', 'Views', 'Play'], ['reach', 'Reach', 'Radar'], ['total_interactions', 'Interactions', 'Heart'], ['saved', 'Saves', 'Bookmark'], ['shares', 'Shares', 'Send']];

export default function Insights({ dash }) {
  const { data } = useLive('/api/insights');
  const [metric, setMetric] = useState('views');
  if (!dash?.connected) {
    return (
      <div className="page">
        <div className="ph"><div><div className="eyebrow">What's working</div><h1>Insights</h1></div></div>
        <div className="card"><Empty icon="ChartNoAxesColumnIncreasing" title="Connect Instagram to see what's working" sub="Views, reach, saves and shares for every post, colour-coded so winners jump out.">
          <a className="btn ig" href="#/connect"><Icon name="Instagram" size={16} />Connect</a>
        </Empty></div>
      </div>
    );
  }
  const posts = (data?.posts || []).filter((p) => p.type !== 'STORY');
  const snaps = data?.snapshots || [];
  const in30 = posts.filter((p) => Date.parse(p.time) > Date.now() - 30 * 864e5);
  const prev30 = posts.filter((p) => { const t = Date.parse(p.time); return t <= Date.now() - 30 * 864e5 && t > Date.now() - 60 * 864e5; });
  const sum = (arr, k) => arr.reduce((a, p) => a + (p[k] || 0), 0);
  const eng = (arr) => { const r = sum(arr, 'reach'); return r ? sum(arr, 'total_interactions') / r : null; };
  const sorted = [...posts].sort((a, b) => (b[metric] || 0) - (a[metric] || 0));
  const max = sorted[0]?.[metric] || 1;
  const median = (() => { const v = posts.map((p) => p[metric] || 0).sort((a, b) => a - b); return v[Math.floor(v.length / 2)] || 0; })();
  const byKind = Object.keys(KINDS).filter((k) => k !== 'story').map((k) => {
    const ps = posts.filter((p) => kindOf(p) === k);
    return { k, n: ps.length, avg: ps.length ? sum(ps, metric) / ps.length : 0 };
  });
  byKind.sort((a, b) => b.avg - a.avg);
  const kmax = Math.max(1, ...byKind.map((b) => b.avg));
  const reach30 = snaps.slice(-30);
  const rmax = Math.max(1, ...reach30.map((s) => s.reach || 0));
  const followers = snaps.map((s) => s.followers).filter((x) => x != null);

  return (
    <div className="page">
      <div className="ph">
        <div><span className="eyebrow">Last 30 days</span><h1>Insights</h1></div>
        <div className="acts">
          <div className="seg">{METRICS.map(([k, l, ic]) => <button key={k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>{l}</button>)}</div>
        </div>
      </div>
      <div className="today">
        <Tile label="Followers" value={fmt(followers.at(-1) ?? data?.profile?.followers_count)} d={followers.length > 1 ? delta(followers.at(-1), followers[0]) : null} vs="30 days ago" />
        <Tile label="Views" value={fmt(sum(in30, 'views'))} d={delta(sum(in30, 'views'), sum(prev30, 'views'))} vs="the 30 days before" />
        <Tile label="Reach" value={fmt(sum(reach30, 'reach'))} />
        <Tile label="Engagement" value={pct(eng(in30))} d={delta(eng(in30), eng(prev30))} vs="the 30 days before" />

        {sorted.length > 0 && (
          <div className="span-12">
            <div className="card-h"><span className="eyebrow">Top 10 this month · by {METRICS.find((m) => m[0] === metric)[1].toLowerCase()}</span></div>
            <div className="top10">
              {sorted.slice(0, 10).map((p, i) => (
                <a key={p.id} className="t10" href={p.permalink} target="_blank" rel="noreferrer" title={p.caption}>
                  <span className="num">{i + 1}</span>
                  <Thumb src={p.thumb} kind={kindOf(p)} />
                </a>
              ))}
            </div>
          </div>
        )}

        <div className="card pad span-8">
          <div className="card-h"><span className="eyebrow">Daily reach</span></div>
          {reach30.some((s) => s.reach) ? (
            <div className="bars">{reach30.map((s) => <div key={s.day} data-v={`${new Date(s.day + 'T12:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })} · ${fmt(s.reach)}`} style={{ height: `${((s.reach || 0) / rmax) * 100}%` }} />)}</div>
          ) : <Empty icon="ChartColumn" title="Building history" sub="Daily reach fills in as the HQ syncs" />}
        </div>
        <div className="card pad span-4">
          <div className="card-h"><span className="eyebrow">Average {METRICS.find((m) => m[0] === metric)[1].toLowerCase()} by type</span></div>
          <div className="hbars">
            {byKind.map((b) => (
              <div className="hbar" key={b.k}>
                <span className="row" style={{ gap: 8 }}><Icon name={KINDS[b.k].icon} size={16} color="var(--text-3)" />{KINDS[b.k].label}s</span>
                <span className="tr"><i style={{ width: `${(b.avg / kmax) * 100}%` }} /></span>
                <b>{b.n ? fmt(b.avg) : '–'}</b>
              </div>
            ))}
          </div>
        </div>

        <div className="card pad span-12">
          <div className="card-h">
            <span className="eyebrow">Every post, best first</span>
          </div>
          <div className="heat">
            {sorted.map((p) => (
              <a key={p.id} href={p.permalink} target="_blank" rel="noreferrer" title={p.caption}>
                <Thumb src={p.thumb} kind={kindOf(p)} />
                <span className="hb"><i style={{ width: `${((p[metric] || 0) / max) * 100}%` }} /></span>
                <span className="ms"><span>{fmt(p[metric])}</span><span className="faint">{new Date(p.time).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</span></span>
              </a>
            ))}
          </div>
          {!sorted.length && <Empty icon="Images" title="No posts synced yet" />}
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, d, vs }) {
  return (
    <div className="card kpi span-3">
      <div className="top">{label}</div>
      <div className="val"><span className="big">{value}</span></div>
      {d !== undefined && d !== null && isFinite(d) ? <Delta value={d} vs={vs} /> : <span className="delta">no earlier data</span>}
    </div>
  );
}
