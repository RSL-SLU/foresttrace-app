import { dayMs, MONTH_NAMES } from '../utils/nisarAlerts';

/**
 * NISAR radar series of one part (p/<id>.json): HV of every pass minus intact
 * forest nearby, one colour per track, and 12-day coherence pairs below.
 * Same drawing as the project's public site.
 */
const TRACKS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#22a02c', '#8b7cf0', '#e34948'];

function months(t0, t1) {
  const out = [];
  const d = new Date(t0);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth() + 1;
  for (;;) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    const s = `${y}-${String(m).padStart(2, '0')}-01`;
    if (dayMs(s) >= t1) break;
    out.push(s);
  }
  return out;
}

export default function NisarEvidenceChart({ ev, p, color, first, last }) {
  const W = 326; const L = 26; const R = 4; const T = 14; const H1 = 120; const C0 = T + H1 + 24; const H2 = 74;
  const H = C0 + H2 + 16;
  const hv = ev.obs.map(([tr, d], i) => [tr, d, ev.hv[i]]).filter((x) => x[2] !== null && x[2] !== undefined);
  const coh = ev.pairs.map(([tr, a, b], i) => [tr, a, b, ev.coh[i]]).filter((x) => x[3] !== null && x[3] !== undefined);
  if (!hv.length) return <p className="stat-sub">No radar series for this part.</p>;
  const t0 = dayMs(first) - 5 * 864e5;
  const t1 = dayMs(last) + 4 * 864e5;
  const X = (s) => L + ((dayMs(s) - t0) / (t1 - t0)) * (W - L - R);
  const s0 = new Date(t0).toISOString().slice(0, 10);
  const ms = months(t0, t1);
  const every = Math.ceil(ms.length / 8);
  const lo = Math.min(-4, ...hv.map((x) => x[2])) - 0.2;
  const hi = Math.max(1.5, ...hv.map((x) => x[2])) + 0.2;
  const Y = (v) => T + ((hi - v) / (hi - lo)) * H1;
  const CY = (v) => C0 + (0.3 - Math.max(-0.7, Math.min(0.3, v))) * H2;
  const tracks = [...new Set(hv.map((x) => x[0]))].sort();
  const col = (k) => TRACKS[tracks.indexOf(k) % TRACKS.length];
  const hvTicks = [];
  for (let v = Math.ceil(lo / 2) * 2; v <= hi; v += 2) hvTicks.push(v);
  const b = p.lo && p.lo < s0 ? s0 : p.lo;

  return (
    <>
      <svg className="nd-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="HV and coherence series">
        {(p.src === 'coh' || p.src === 'opera') && b && p.hi && (
          <rect x={X(b)} y={T} width={Math.max(3, X(p.hi) - X(b))} height={C0 + H2 - T} fill={color} fillOpacity=".3" />
        )}
        {p.src === 'by' && (
          <line x1={X(p.date)} x2={X(p.date)} y1={T} y2={C0 + H2} stroke={color} strokeWidth="1.5" strokeDasharray="4 3" />
        )}
        {ms.map((t, i) => (
          <g key={t}>
            <line className="grid" x1={X(t)} x2={X(t)} y1={T} y2={C0 + H2} />
            {i % every ? null : <text x={X(t)} y={H - 3} textAnchor="middle">{MONTH_NAMES[+t.slice(5, 7) - 1]}</text>}
          </g>
        ))}
        {hvTicks.map((v) => (
          <g key={`h${v}`}>
            <line className={v === 0 ? 'zero' : 'grid'} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} />
            <text x={L - 4} y={Y(v) + 3} textAnchor="end">{v}</text>
          </g>
        ))}
        <text x={L} y={T - 4}>HV (dB)</text>
        <text x={L} y={C0 - 5}>Coherence</text>
        {[0.2, 0, -0.2, -0.4, -0.6].map((v) => (
          <g key={`c${v}`}>
            <line className={v === 0 ? 'zero' : 'grid'} x1={L} x2={W - R} y1={CY(v)} y2={CY(v)} />
            <text x={L - 4} y={CY(v) + 3} textAnchor="end">{v}</text>
          </g>
        ))}
        {hv.map(([k, d, v]) => (
          <circle key={`${k}${d}`} cx={X(d)} cy={Y(v)} r="2.6" fill={col(k)}><title>{`${d}, track ${k}: ${v} dB`}</title></circle>
        ))}
        {coh.map(([k, a, bb, v]) => (
          <line key={`${k}${a}${bb}`} className={`pair${v < -0.15 ? ' drop' : ''}`} x1={X(a)} x2={X(bb)} y1={CY(v)} y2={CY(v)}>
            <title>{`Track ${k}, ${a} to ${bb}: ${v}`}</title>
          </line>
        ))}
      </svg>
      <p className="nd-cap">
        {tracks.map((k) => <span className="nd-key" key={k}><i style={{ background: col(k) }} />{k}</span>)}
      </p>
    </>
  );
}
