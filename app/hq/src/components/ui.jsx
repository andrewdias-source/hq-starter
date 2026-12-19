import { createContext, useContext, useState, useCallback } from 'react';
import * as Icons from 'lucide-react';
import { KINDS, STAGES, STAGE_PROGRESS } from '../lib/meta.js';
import { thumbSrc, dur, fmt } from '../lib/api.js';

export const Icon = ({ name, size = 16, strokeWidth = 1.5, ...p }) => {
  const C = Icons[name] || Icons.Circle;
  return <C size={size} strokeWidth={strokeWidth} {...p} />;
};

// The signature: a thin line under every post, filled from Idea to Live.
export function ProgressLine({ stage, style }) {
  const p = STAGE_PROGRESS[stage] ?? 0;
  return <span className={`pline ${stage === 'published' ? 'live' : stage === 'failed' ? 'bad' : ''}`} style={style}><i style={{ width: `${p * 100}%` }} /></span>;
}

// Single goal ring, kept for the DM reply window.
export function MiniRing({ value, size = 18, stroke = 2, color = 'var(--text-2)' }) {
  const r = size / 2 - stroke / 2, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} style={{ transform: 'rotate(-90deg)', flex: 'none' }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity=".15" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${c * Math.max(0, Math.min(1, value))} ${c}`} />
    </svg>
  );
}

export function Delta({ value, vs }) {
  if (value === null || value === undefined || !isFinite(value)) return null;
  const cls = Math.abs(value) < 0.005 ? '' : value > 0 ? 'up' : 'down';
  return <span className={`delta ${cls}`}>{value > 0 ? '+' : ''}{(value * 100).toFixed(Math.abs(value) < 0.1 ? 1 : 0)}%{vs ? ` vs ${vs}` : ''}</span>;
}

export function KindChip({ kind, sm }) {
  const k = KINDS[kind] || KINDS.post;
  return <span className={`chip ${sm ? 'sm' : ''}`}><Icon name={k.icon} size={12} />{k.label}</span>;
}
export function StageChip({ stage, sm }) {
  const s = STAGES[stage] || STAGES.idea;
  return <span className={`chip ${sm ? 'sm' : ''}`}><span className="dot" style={{ '--c': s.color }} />{s.label}</span>;
}
export const TrialChip = ({ sm }) => <span className={`chip ${sm ? 'sm' : ''}`}><Icon name="FlaskConical" size={12} />Trial</span>;

export function Thumb({ src, kind, count, duration, trial, stage, style, className = '', children, onClick }) {
  const k = KINDS[kind];
  const s = thumbSrc(src);
  return (
    <div className={`thumb ${s ? '' : 'empty'} ${className}`} style={style} onClick={onClick}>
      {s ? <img src={s} alt="" loading="lazy" draggable={false} /> : <Icon name={k?.icon || 'Image'} size={20} />}
      {k && s && <span className="k"><Icon name={k.icon} size={12} /></span>}
      {count > 1 && <span className="n"><Icon name="Copy" size={10} />{count}</span>}
      {!count && duration ? <span className="n">{dur(duration)}</span> : null}
      {trial && <span className="t">Trial</span>}
      {stage && <ProgressLine stage={stage} />}
      {children}
    </div>
  );
}

export function Actor({ actor, size = '' }) {
  const glyph = { claude: 'C', owner: 'Y', instagram: null, system: null }[actor];
  return (
    <span className={`av ${size}`} title={{ claude: 'Claude', owner: 'You', instagram: 'Instagram', system: 'HQ' }[actor] || 'HQ'}>
      {glyph || <Icon name={actor === 'instagram' ? 'Instagram' : 'Circle'} size={12} />}
    </span>
  );
}

export function UserAv({ name = '?', size = '', src }) {
  return <span className={`av ${size}`}>{src ? <img src={src} alt="" /> : (name.replace(/[^a-z0-9]/gi, '')[0] || '?').toUpperCase()}</span>;
}

export function Empty({ icon = 'Inbox', title, sub, children }) {
  return (
    <div className="empty">
      <div className="ic"><Icon name={icon} size={20} /></div>
      {title && <b>{title}</b>}
      {sub && <div style={{ maxWidth: 340 }}>{sub}</div>}
      {children}
    </div>
  );
}

export const Num = ({ v }) => <>{fmt(v)}</>;

// ---- toasts ----
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const push = useCallback((text, kind = 'ok') => {
    const id = Math.random();
    setList((l) => [...l, { id, text, kind }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === 'err' ? 6000 : 2800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {list.map((t) => (
          <div className="toast" key={t.id}>
            <Icon name={t.kind === 'err' ? 'CircleX' : 'Check'} size={16} color={t.kind === 'err' ? 'var(--bad)' : 'var(--text-2)'} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
