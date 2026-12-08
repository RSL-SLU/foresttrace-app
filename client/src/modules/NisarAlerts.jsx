import { useEffect, useMemo, useState } from 'react';
import NisarEvidenceChart from '../components/NisarEvidenceChart';
import AlertWatches from '../components/AlertWatches';
import {
  causeOf, dm, dmy, dayMs, fetchFillEvidence, fetchNisarSummary, fetchPartEvidence, fetchS2, imgUrl, isPrimary, iso8,
  MONTH_NAMES, NISAR_CAUSES, NISAR_FILL, parseId, PRIMARY_MIN_SHARE, s2Url, showId, TEXT,
} from '../utils/nisarAlerts';
import '../styles/alerts.css';
import '../styles/nisar.css';

/**
 * NISAR Radar Alerts (product v1): forest disturbance of 10 ha or more from
 * NASA-ISRO NISAR L-band radar, Ontario north of 47°N, from June 17, 2026,
 * labelled fire / clear-cut / cause not confirmed, plus a separate
 * burned-area completion layer. The same areas, IDs, dates and evidence as
 * the project's public site; updated every two weeks.
 *
 * Overview: release facts, find by ID, cause and month filters (they also
 * filter the map), totals and a list. Detail (area clicked on the map or in
 * the list): date, cause, Sentinel-2 before / after, NISAR images and the
 * radar time series.
 */

const num = (v) => Math.round(v).toLocaleString('en-US');
const pct = (v) => `${Math.round(v * 100)}%`;

function Copy({ text, label }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="alert-link"
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }).catch(() => {})}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

const ringsPath = (rings) => (rings || []).map((r) => `M${r.map(([x, y]) => `${x * 100} ${y * 100}`).join('L')}Z`).join('');

function Chip({ src, alt, path, stroke, title, sub }) {
  return (
    <figure>
      <div className="nd-img">
        <img src={src} alt={alt} loading="lazy" />
        <svg className="nd-ol" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} stroke={stroke} /></svg>
      </div>
      <figcaption><b>{title}</b> {sub}</figcaption>
    </figure>
  );
}

function Sentinel2({ id }) {
  const [v, setV] = useState('t');
  const [j, setJ] = useState(undefined);
  useEffect(() => {
    let live = true;
    setJ(undefined);
    fetchS2(id).then((x) => live && setJ(x)).catch(() => live && setJ(null));
    return () => { live = false; };
  }, [id]);
  const path = ringsPath(j?.rings);
  const yrs = j ? [...new Set(['b', 'a'].filter((t) => j[t]).map((t) => j[t].date.slice(0, 4)))].join('–') : '';
  const fig = (t, title) => (j?.[t]
    ? <Chip key={t} src={s2Url(j.id, t, v)} alt={`Sentinel-2 ${title.toLowerCase()} the change`} path={path} stroke="#fde047" title={title} sub={dmy(j[t].date)} />
    : (
      <figure key={t}>
        <div className="nd-img nd-none"><span>{t === 'a' ? 'No clear view after the change yet' : 'No clear view before the change'}</span></div>
        <figcaption><b>{title}</b></figcaption>
      </figure>
    ));
  return (
    <div className="module-section">
      <div className="alert-detail-head">
        <h3>Sentinel-2</h3>
        <div className="nd-by" role="group" aria-label="Sentinel-2 colours">
          <button type="button" className={v === 't' ? 'on' : ''} onClick={() => setV('t')}>True colour</button>
          <button type="button" className={v === 'f' ? 'on' : ''} onClick={() => setV('f')}>False colour</button>
        </div>
      </div>
      {j === undefined && <p className="stat-sub">Loading</p>}
      {j === null && <p className="stat-sub">No Sentinel-2 view for this area.</p>}
      {j && (
        <>
          <div className="nd-imgs nd-s2">{fig('b', 'Before')}{fig('a', 'After')}</div>
          <p className="nd-cap">
            {v === 't' ? TEXT.s2t : TEXT.s2f} {TEXT.s2end}{yrs ? ` Contains modified Copernicus Sentinel data ${yrs}.` : ''}
          </p>
        </>
      )}
    </div>
  );
}

function RadarImages({ img, p }) {
  const [ol, setOl] = useState(true);
  if (!img) return null;
  const days = (a) => (a.length > 1 ? `${dm(iso8(a[0]))} to ${dm(iso8(a[a.length - 1]))}, mean of ${a.length} passes` : dm(iso8(a[0])));
  const path = ringsPath(img.rings);
  const pair = (c) => `${dm(iso8(c.ref))} to ${dm(iso8(c.sec))} (${Math.round((dayMs(iso8(c.sec)) - dayMs(iso8(c.ref))) / 864e5)} days)`;
  const spans = (c) => p.src !== 'early' && p.src !== 'by' && iso8(c.ref) <= p.lo && iso8(c.sec) >= p.hi;
  const CY = '#00e5ff';
  const PK = '#ff2d95';
  return (
    <div className={`module-section${ol ? '' : ' nd-nool'}`}>
      <div className="alert-detail-head">
        <h3>NISAR images</h3>
        <button type="button" className="alert-link" onClick={() => setOl(!ol)}>{ol ? 'Hide outline' : 'Show outline'}</button>
      </div>
      {img.track ? (
        <>
          <div className="nd-imgs nd-3">
            <Chip src={imgUrl(p.id, 'b')} alt="Radar before" path={path} stroke={CY} title={img.first ? 'First pass' : 'Before'} sub={days(img.before)} />
            <Chip src={imgUrl(p.id, 'a')} alt="Radar after" path={path} stroke={CY} title="After" sub={days(img.after)} />
            {img.change ? <Chip src={imgUrl(p.id, 'd')} alt="HV change" path={path} stroke="#0b0b0b" title="HV change" sub="after minus before" /> : null}
          </div>
          <p className="nd-cap">Track {img.track}. {TEXT.images}{img.change ? TEXT.change : ''}</p>
        </>
      ) : <p className="stat-sub">No image for this part.</p>}
      {img.coh && (
        <>
          <p className="nd-sub">Coherence</p>
          <div className="nd-imgs">
            {img.coh0 && (
              <Chip
                src={imgUrl(p.id, 'c0')}
                alt="Coherence"
                path={path}
                stroke={PK}
                title={p.src === 'early' ? 'Another pair' : img.coh0.after ? 'After the change' : 'Before the change'}
                sub={pair(img.coh0)}
              />
            )}
            <Chip
              src={imgUrl(p.id, 'c')}
              alt="Coherence"
              path={path}
              stroke={PK}
              title={spans(img.coh) ? 'Across the change' : p.src === 'early' ? 'First pairs' : 'Around the date'}
              sub={pair(img.coh)}
            />
          </div>
          <p className="nd-cap">Track {img.coh.track}. {TEXT.coherence}</p>
        </>
      )}
    </div>
  );
}

function IdLine({ id }) {
  return (
    <div className="nd-id"><span>ID</span><code>{id}</code><Copy text={id} label="Copy" /></div>
  );
}

function PartDetail({ p, area, nisar, meta }) {
  const [ev, setEv] = useState(undefined);
  useEffect(() => {
    let live = true;
    setEv(undefined);
    fetchPartEvidence(p.id).then((x) => live && setEv(x)).catch(() => live && setEv(null));
    return () => { live = false; };
  }, [p.id]);
  const c = causeOf(p);
  const note = TEXT.note[p.src];
  return (
    <>
      <div className="module-section alert-detail">
        <div className="alert-detail-head">
          <h3>{TEXT.head(p)}</h3>
          <button type="button" className="alert-link" onClick={() => nisar.select(null)}>Close</button>
        </div>
        <IdLine id={showId(p.id)} />
        {area.length > 1 && (
          <div className="alert-filter-row">
            {area.map((q) => (
              <button
                key={q.id}
                type="button"
                className={`alert-chip-button${q.id === p.id ? ' alert-chip-button--active' : ''}`}
                title={`ID ${showId(q.id)}`}
                onClick={() => nisar.select({ kind: 'part', id: q.id })}
              >
                {q.label}
              </button>
            ))}
          </div>
        )}
        <dl className="alert-facts">
          <dt>Area</dt><dd>{p.ha < 1 ? 'under 1' : num(p.ha)} ha{area.length > 1 ? ` (${num(p.nha)} ha in ${area.length} parts)` : ''}</dd>
          {(p.src === 'coh' || p.src === 'opera') && <><dt>Range</dt><dd>{dm(p.lo)} to {dm(p.hi)}</dd></>}
          <dt>Cause</dt><dd><span className="nd-cdot" style={{ background: c.color }} />{c.label}</dd>
          <dt>Date source</dt><dd>{TEXT.src[p.src]}</dd>
          <dt>Tracks</dt><dd>{p.tracks}</dd>
          <dt>Unit</dt><dd>{p.fmu}</dd>
          {nisar.primary?.parts?.[p.id] != null && <><dt>Primary forest</dt><dd>{pct(nisar.primary.parts[p.id])} of it in 2020</dd></>}
        </dl>
        {note && <p className="stat-sub">{note}</p>}
        <button type="button" className="alert-button" onClick={() => nisar.zoomToBox(p.box)}>Zoom to area</button>
      </div>
      <Sentinel2 id={p.id} />
      {ev === undefined && <div className="module-section"><p className="stat-sub">Loading radar evidence</p></div>}
      {ev === null && <div className="module-section"><p className="alert-error">Could not load the radar evidence.</p></div>}
      {ev && <RadarImages img={ev.img} p={p} />}
      {ev && (
        <div className="module-section">
          <h3>Radar time series</h3>
          <NisarEvidenceChart ev={ev} p={p} color={c.color} first={meta.first} last={meta.last} />
          <p className="nd-cap">{TEXT.chart}</p>
        </div>
      )}
    </>
  );
}

function FillDetail({ f, nisar }) {
  const [img, setImg] = useState(undefined);
  useEffect(() => {
    let live = true;
    setImg(undefined);
    fetchFillEvidence(f.id).then((x) => live && setImg(x)).catch(() => live && setImg(null));
    return () => { live = false; };
  }, [f.id]);
  return (
    <>
      <div className="module-section alert-detail">
        <div className="alert-detail-head">
          <h3>About {dm(f.date)}</h3>
          <button type="button" className="alert-link" onClick={() => nisar.select(null)}>Close</button>
        </div>
        <IdLine id={f.id} />
        <p className="nd-tag"><span className="nd-hatch" />Burned-area completion</p>
        <dl className="alert-facts">
          <dt>Area</dt><dd>{num(f.ha)} ha</dd>
          <dt>Range</dt><dd>{dm(f.lo)} to {dm(f.hi)}</dd>
          <dt>Date source</dt><dd>NISAR coherence</dd>
          <dt>Unit</dt><dd>{f.fmu}</dd>
          {nisar.primary?.fill?.[f.id] != null && <><dt>Primary forest</dt><dd>{pct(nisar.primary.fill[f.id])} of it in 2020</dd></>}
          <dt>Coherence</dt><dd>{f.coh.toFixed(2)}</dd>
          <dt>HV</dt><dd>{f.step.toFixed(1)} dB</dd>
        </dl>
        <p className="stat-sub">{TEXT.fill}</p>
        <button type="button" className="alert-button" onClick={() => nisar.zoomToBox(f.box)}>Zoom to area</button>
      </div>
      <Sentinel2 id={f.id} />
      {img && <RadarImages img={img} p={{ id: f.id, src: 'coh', lo: f.lo, hi: f.hi }} />}
    </>
  );
}

// Email notifications for new alerts in drawn areas or FMUs (ForestTrace's
// own, not part of the NISAR delivery): the saved watches, or a sign-in prompt.
function EmailWatches({ alerts }) {
  if (!alerts) return null;
  if (!alerts.signedIn) {
    return (
      <div className="module-section">
        <h3>Email notifications</h3>
        <p className="stat-sub">Sign in to get an email when a new alert falls in an area you draw or an FMU you pick.</p>
        <button type="button" className="alert-button" onClick={alerts.signIn}>Sign in</button>
      </div>
    );
  }
  return (
    <AlertWatches
      drawnFeatures={alerts.drawnFeatures}
      selectedFMUs={alerts.selectedFMUs}
      zoomToGeometry={alerts.zoomToGeometry}
      focus={alerts.focusWatches}
    />
  );
}

function NisarAlerts({ data }) {
  const nisar = data?.nisar;
  const fmus = data?.selectedFMUs;
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  const [sort, setSort] = useState('ha');
  const [shown, setShown] = useState(25);
  const [q, setQ] = useState('');
  const [qmsg, setQmsg] = useState('');

  useEffect(() => {
    fetchNisarSummary().then(setSummary).catch((err) => setError(err.message));
  }, []);

  const idx = useMemo(() => {
    if (!summary) return null;
    const byId = new Map(summary.parts.map((p) => [p.id, p]));
    const areas = new Map();
    summary.parts.forEach((p) => { if (!areas.has(p.n)) areas.set(p.n, []); areas.get(p.n).push(p); });
    areas.forEach((a) => a.sort((x, y) => x.k - y.k));
    const fills = new Map(summary.fill.map((f) => [f.id, f]));
    const months = [...new Set(summary.parts.filter((p) => p.src !== 'early').map((p) => p.date.slice(0, 7)))].sort();
    return { byId, areas, fills, months };
  }, [summary]);

  const { causes = [], month = null } = nisar || {};
  const inRegion = (x) => !fmus?.length || fmus.includes(x.region);
  const inMonth = (x) => !month || (x.src !== 'early' && x.date.slice(0, 7) === month);

  const primaryMode = nisar?.primaryMode || 'off';
  const primaryOnly = primaryMode === 'only';
  const isPf = (x, kind) => isPrimary(nisar?.primary?.[kind]?.[x.id]);
  const inPrimary = (x, kind) => !primaryOnly || isPf(x, kind);

  const view = useMemo(() => {
    if (!idx) return null;
    const base = summary.parts.filter((p) => inRegion(p) && inMonth(p) && inPrimary(p, 'parts'));
    const v = base.filter((p) => causes.includes(p.cause || 'unconfirmed'));
    const ids = [...new Set(v.map((p) => p.n))];
    const rows = ids.map((n) => {
      const a = idx.areas.get(n).filter((p) => v.includes(p));
      return { n, a, ha: a.reduce((s, p) => s + p.ha, 0), d: a.reduce((m, p) => (p.date > m ? p.date : m), '') };
    });
    rows.sort((x, y) => (sort === 'ha' ? y.ha - x.ha : y.d.localeCompare(x.d) || y.ha - x.ha));
    const causeHa = Object.fromEntries(NISAR_CAUSES.map((c) => [c.key, base.filter((p) => (p.cause || 'unconfirmed') === c.key).reduce((s, p) => s + p.ha, 0)]));
    const fv = summary.fill.filter((f) => inRegion(f) && inPrimary(f, 'fill') && (!month || f.date.slice(0, 7) === month));
    return {
      rows, ha: v.reduce((s, p) => s + p.ha, 0), units: new Set(v.map((p) => p.fmu)).size, causeHa,
      fillN: fv.length, fillHa: fv.reduce((s, f) => s + f.ha, 0),
      // in primary forest, within the current filters
      pfN: new Set(v.filter((p) => isPf(p, 'parts')).map((p) => p.n)).size,
      pfHa: v.filter((p) => isPf(p, 'parts')).reduce((s, p) => s + p.ha, 0),
      pfCutHa: v.filter((p) => isPf(p, 'parts') && p.cause === 'harvest').reduce((s, p) => s + p.ha, 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, summary, fmus, causes, month, sort, primaryMode, nisar?.primary]);

  if (!nisar) return null;
  const meta = summary?.meta;

  const find = () => {
    const r = parseId(q);
    if (r?.kind === 'fill' && idx.fills.has(r.id)) {
      setQmsg(''); nisar.select(r); nisar.zoomToBox(idx.fills.get(r.id).box); return;
    }
    if (r?.kind === 'part' && idx.areas.has(r.n)) {
      const a = idx.areas.get(r.n);
      const p = r.k ? a.find((x) => x.k === r.k) : a[0];
      if (p) { setQmsg(''); nisar.select({ kind: 'part', id: p.id }); nisar.zoomToBox(p.box); return; }
    }
    setQmsg(`No area with ID ${q}.`);
  };

  const pickCause = (k, shift) => {
    let next;
    if (shift) next = causes.includes(k) ? causes.filter((x) => x !== k) : [...causes, k];
    else next = causes.length === 1 && causes[0] === k ? NISAR_CAUSES.map((c) => c.key) : [k];
    nisar.setCauses(next.length ? next : NISAR_CAUSES.map((c) => c.key));
    setShown(25);
  };

  const sel = nisar.selected;
  let detail = null;
  if (sel && idx) {
    if (sel.kind === 'fill' && idx.fills.has(sel.id)) detail = <FillDetail key={sel.id} f={idx.fills.get(sel.id)} nisar={nisar} />;
    if (sel.kind === 'part' && idx.byId.has(sel.id)) {
      const p = idx.byId.get(sel.id);
      detail = <PartDetail key={sel.id} p={p} area={idx.areas.get(p.n)} nisar={nisar} meta={meta} />;
    }
  }

  return (
    <div className="alerts-module nisar-module">
      {error && <div className="module-section"><p className="alert-error">Couldn’t load the NISAR summary: {error}</p></div>}
      {error && !detail && <EmailWatches alerts={data.alerts} />}
      {detail}
      {!detail && summary && (
        <>
          <div className="module-section">
            <p className="alert-source">Source: NASA-ISRO NISAR L-band radar</p>
            <p className="stat-sub">{TEXT.intro}</p>
            <p className="stat-sub nd-release">
              {summary.release} · acquisitions {dm(meta.first)} to {dmy(meta.last)} · updated every two weeks
            </p>
            <div className="nd-find">
              <input
                type="search"
                value={q}
                placeholder="Find by ID, e.g. 439-1 or F0012"
                aria-label="Find an area by its ID"
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') find(); }}
              />
              <button type="button" className="alert-link" onClick={find}>Find</button>
            </div>
            {qmsg && <p className="nd-cap">{qmsg}</p>}
          </div>

          {/* Near the top so it is found: it was easy to miss below a long list */}
          <EmailWatches alerts={data.alerts} />

          <div className="module-section">
            <h3>Month</h3>
            <div className="alert-filter-row">
              <button type="button" className={`alert-chip-button${!month ? ' alert-chip-button--active' : ''}`} onClick={() => { nisar.setMonth(null); setShown(25); }}>All</button>
              {idx.months.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`alert-chip-button${month === m ? ' alert-chip-button--active' : ''}`}
                  onClick={() => { nisar.setMonth(month === m ? null : m); setShown(25); }}
                >
                  {MONTH_NAMES[+m.slice(5) - 1]}
                </button>
              ))}
            </div>
          </div>

          <div className="module-section">
            <div className="alert-stats">
              <div className="alert-stat"><span className="alert-stat-value">{num(view.rows.length)}</span><span className="alert-stat-label">Areas</span></div>
              <div className="alert-stat"><span className="alert-stat-value">{num(view.ha)}</span><span className="alert-stat-label">Hectares</span></div>
              <div className="alert-stat"><span className="alert-stat-value">{num(view.units)}</span><span className="alert-stat-label">Units</span></div>
            </div>
          </div>

          <div className="module-section">
            <h3>Cause</h3>
            <div className="alert-filter-row nd-cause">
              {NISAR_CAUSES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={causes.includes(c.key)}
                  className={`alert-chip-button${causes.includes(c.key) ? ' alert-chip-button--active' : ''}`}
                  onClick={(e) => pickCause(c.key, e.shiftKey)}
                >
                  <i style={{ background: c.color }} />{c.label} · {num(view.causeHa[c.key])} ha
                </button>
              ))}
            </div>
            <p className="nd-cap">Click a cause to show only it, click it again for all; shift-click adds or removes one. {TEXT.cause}</p>
          </div>

          <div className="module-section">
            <label className="alert-checkbox">
              <input type="checkbox" checked={nisar.fillOn} onChange={nisar.toggleFill} />
              <span><span className="nd-hatch" />{NISAR_FILL.label}: {num(view.fillN)} more areas, {num(view.fillHa)} ha inside 2026 fire perimeters</span>
            </label>
            <p className="nd-cap">Shown apart: it did not pass every accuracy check.</p>
          </div>

          {nisar.primary && (
            <div className="module-section">
              <h3>In primary forest</h3>
              <div className="alert-filter-row" role="group" aria-label="Areas in primary forest">
                {[['off', 'Off'], ['highlight', 'Highlight'], ['only', 'Only these']].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={primaryMode === k}
                    className={`alert-chip-button${primaryMode === k ? ' alert-chip-button--active' : ''}`}
                    onClick={() => { nisar.setPrimaryMode(k); setShown(25); }}
                  >
                    {k === 'highlight' && <span className="nd-pf-ring" />}{label}
                  </button>
                ))}
              </div>
              <p className="stat-sub">{num(view.pfN)} areas, {num(view.pfHa)} ha ({num(view.pfCutHa)} ha clear-cut) at least {pct(PRIMARY_MIN_SHARE)} primary forest in 2020, in this selection.</p>
              <label className="alert-checkbox">
                <input type="checkbox" checked={nisar.primaryLayerOn} onChange={nisar.togglePrimaryLayer} />
                <span><span className="nd-pf" />Show primary forest (2020) on the map</span>
              </label>
              <p className="nd-cap">Highlight rings these areas in teal and fades the rest; Only these hides the rest, here and on the map. Primary forest: naturally regenerated, of native species, with no clearly visible sign of human activity (Forest Typology 2020, Google DeepMind / WRI / IIASA, about 30 m here). An alert there is primary forest being cleared, or burned.</p>
            </div>
          )}

          <div className="module-section">
            <h3>Areas ({num(view.rows.length)})</h3>
            <div className="alert-filter-row">
              <button type="button" className={`alert-chip-button${sort === 'ha' ? ' alert-chip-button--active' : ''}`} onClick={() => { setSort('ha'); setShown(25); }}>Largest</button>
              <button type="button" className={`alert-chip-button${sort === 'd' ? ' alert-chip-button--active' : ''}`} onClick={() => { setSort('d'); setShown(25); }}>Latest</button>
            </div>
            {view.rows.length === 0 && <p className="stat-sub">No areas in this selection.</p>}
            <ul className="alert-list">
              {view.rows.slice(0, shown).map((r) => {
                const byDate = [...r.a].sort((x, y) => (x.src === 'early' ? '0' : x.date).localeCompare(y.src === 'early' ? '0' : y.date));
                const t = [...new Set(byDate.map((p) => (p.src === 'by' ? `first seen ${dm(p.date)}` : p.label)))];
                return (
                  <li key={r.n}>
                    <button
                      type="button"
                      className="alert-row"
                      onClick={() => { nisar.select({ kind: 'part', id: r.a[0].id }); nisar.zoomToBox(r.a[0].box); }}
                    >
                      <span className="alert-row-dot" style={{ background: causeOf(r.a[0]).color }} aria-hidden="true" />
                      <span className="alert-row-main">
                        <span className="alert-row-title"><span className="nd-rid">{r.n}</span>{num(r.ha)} ha · {t.length > 2 ? `${t[0]} to ${t[t.length - 1]}` : t.join(', ')}</span>
                        <span className="alert-row-sub">{r.a[0].fmu} · {[...new Set(r.a.map((p) => causeOf(p).label))].join(', ')}{primaryMode !== 'off' && r.a.some((p) => isPf(p, 'parts')) && <span className="nd-pf-tag">primary forest</span>}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {view.rows.length > shown && <button type="button" className="alert-link" onClick={() => setShown(shown + 25)}>Show 25 more</button>}
          </div>

          <div className="module-section">
            <h3>Accuracy</h3>
            <p className="stat-sub">{TEXT.accuracy}</p>
            <p className="nd-cap">
              Research product, not an official record. Contains modified NISAR data (NASA / ISRO, ASF DAAC) and
              Copernicus Sentinel data. Public site with method and accuracy pages:{' '}
              <a href="https://nisar-v4.netlify.app" target="_blank" rel="noopener noreferrer">nisar-v4.netlify.app</a>
            </p>
          </div>
        </>
      )}
    </div>
  );
}

export default NisarAlerts;
