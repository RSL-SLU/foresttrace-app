/**
 * NISAR Radar Alerts (product v1): data access and wording.
 *
 * Static files under one Blob prefix, written by the NISAR near-real-time
 * project's exporter (scripts/export_foresttrace_v1.py), so the module needs no
 * API, database or sign-in:
 *   cogs/nisar-v1/<fmu>_<year>.tif         class raster per FMU (map fill)
 *   cogs/nisar-v1/areas_<year>.pmtiles     layers `parts` and `fill` (outlines, click)
 *   cogs/nisar-v1/summary_<year>.json      release facts, one row per part / completion patch
 *   cogs/nisar-v1/p/<id>.json              radar evidence of a part (series, image outline)
 *   cogs/nisar-v1/f/<id>.json              image outline of a completion patch
 *   cogs/nisar-v1/img/<id>_<t>.webp        NISAR image chips (b before, a after, d change, c / c0 coherence)
 *   cogs/nisar-v1/s2/<id>.json, s2/*.webp  Sentinel-2 before / after (true and false colour)
 * Same files and rules as the project's public site (https://nisar-v4.netlify.app).
 */
import { COG_BASE_URL } from '../config';

export const NISAR_PREFIX = 'nisar-v1';
// alertId of a part in MongoDB's disturbance_alerts (scripts/alerts/ingest-nisar.js),
// as emailed links carry it: NISAR-<part id>, e.g. NISAR-439_1
export const NISAR_ALERT_PREFIX = 'NISAR-';
export const NISAR_YEAR = 2026;
export const NISAR_BASE = `${COG_BASE_URL}/cogs/${NISAR_PREFIX}`;
export const nisarAreasUrl = `${NISAR_BASE}/areas_${NISAR_YEAR}.pmtiles`;

// Cause of the change (rule tested blind on Sentinel-2, EXP-043). Codes = COG band values.
export const NISAR_CAUSES = [
  { key: 'harvest', code: 1, label: 'Clear-cut', color: '#1c7ed6' },
  { key: 'fire', code: 2, label: 'Fire', color: '#e03131' },
  { key: 'unconfirmed', code: 3, label: 'Cause not confirmed', color: '#868e96' },
];
export const NISAR_FILL = { code: 4, label: 'Burned-area completion', color: '#f97316' };

// Legend (MapLegend.jsx) and COG colours (borealLayers.js NISAR_CLASSES) share these
export const NISAR_CLASS_INFO = {
  1: { label: 'Clear-cut', color: '#1c7ed6' },
  2: { label: 'Fire', color: '#e03131' },
  3: { label: 'Cause not confirmed', color: '#868e96' },
  4: { label: 'Burned-area completion', color: '#f97316' },
};

export const causeOf = (p) => NISAR_CAUSES.find((c) => c.key === (p.cause || 'unconfirmed')) || NISAR_CAUSES[2];

// IDs: a part is "<area>-<part>" (439_1 -> 439-1), a completion patch F0001; stable across releases
export const showId = (id) => String(id).replace('_', '-');

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dm = (s) => (s ? `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}` : '');
export const dmy = (s) => (s ? `${dm(s)}, ${s.slice(0, 4)}` : '');
export const iso8 = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
export const dayMs = (s) => Date.parse(`${s}T00:00:00Z`);
export const MONTH_NAMES = MON;

const cache = new Map();
function getJson(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .catch((err) => { cache.delete(url); throw err; }));
  }
  return cache.get(url);
}

export const fetchNisarSummary = () => getJson(`${NISAR_BASE}/summary_${NISAR_YEAR}.json`);

/**
 * The release's parts as alert features for the assistant's highlight_alerts
 * (utils/mapActions.js): outline = the part's bounding box (the summary has
 * no outlines), date = change date. [] when the summary can't be read.
 */
export async function nisarAlertFeatures() {
  try {
    const { parts } = await fetchNisarSummary();
    return parts.map((p) => {
      const [w, s, e, n] = p.box;
      return {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
        properties: {
          id: p.id, region: p.region || null, areaHa: p.ha, firstDetected: p.date, cause: p.cause || 'unconfirmed',
        },
      };
    });
  } catch {
    return [];
  }
}
export const fetchPartEvidence = (id) => getJson(`${NISAR_BASE}/p/${id}.json`);

// Share of each part / completion patch that was primary forest in 2020
// (Forest Typology v1), from ForestTrace, not the NISAR delivery:
// scripts/data/nisar-primary-forest.py writes primary_<year>.json into the
// release folder before upload. { parts: { '439_1': 0.62 }, fill: { F0001: 0 } }.
// Resolves null when a release has none, and the panel then hides the option.
export const PRIMARY_MIN_SHARE = 0.5;
export const fetchNisarPrimary = () => getJson(`${NISAR_BASE}/primary_${NISAR_YEAR}.json`).catch(() => null);
export const isPrimary = (share) => share != null && share >= PRIMARY_MIN_SHARE;
/** IDs at or over PRIMARY_MIN_SHARE, for the map filter: { parts: [...], fill: [...] } */
export function primaryIds(primary) {
  const over = (m) => Object.entries(m || {}).filter(([, v]) => v >= PRIMARY_MIN_SHARE).map(([k]) => k);
  return { parts: over(primary?.parts), fill: over(primary?.fill) };
}
export const fetchFillEvidence = (id) => getJson(`${NISAR_BASE}/f/${id}.json`);
export const fetchS2 = (id) => getJson(`${NISAR_BASE}/s2/${id}.json`);
export const imgUrl = (id, t) => `${NISAR_BASE}/img/${id}_${t}.webp`;
export const s2Url = (id, t, v) => `${NISAR_BASE}/s2/${id}_${t}${v}.webp`;

/** "439-1", "439", "A439", "F12" -> { kind: 'part' | 'area' | 'fill', ... } or null */
export function parseId(raw) {
  const s = String(raw || '').trim().replace(/^#/, '').replace(/\s+/g, '').toUpperCase();
  let m = s.match(/^F0*(\d+)$/);
  if (m) return { kind: 'fill', id: `F${m[1].padStart(4, '0')}` };
  m = s.match(/^A?(\d+)(?:[-_.](\d+))?$/);
  if (m) return { kind: 'part', n: Number(m[1]), k: m[2] ? Number(m[2]) : null };
  return null;
}

export const TEXT = {
  src: {
    coh: 'NISAR coherence',
    opera: 'Optical (OPERA DIST-ALERT)',
    by: 'NISAR HV, first detection',
    early: 'Optical (OPERA DIST-ALERT)',
  },
  head: (p) => ({ early: 'Before June 17', by: `First detected ${dm(p.date)}` }[p.src] || `About ${dm(p.date)}`),
  note: {
    by: 'Radar saw the change by this day. It may have started before or continued after.',
    early: 'The change is older than the first NISAR acquisition used here.',
    opera: 'Inside a fire perimeter. Radar backscatter falls weeks after a fire, so the optical date is used.',
  },
  intro: 'Forest disturbance of 10 ha or more in upland forest north of 47°N, from NASA-ISRO NISAR L-band radar '
    + '(HV backscatter and 12-day coherence). Click an area for its date, cause and evidence.',
  accuracy: 'Random points read on Sentinel-2 without knowing the map (AI-interpreted, not by a person): 98.9 % of '
    + 'the mapped area is real forest disturbance (90.4 % if unclear points count as wrong); 83 % of dates within '
    + '12 days. Cause labels in a blind test: fire 50 of 50, clear-cut 45 of 48. The map misses many disturbances, '
    + 'most of all inside large fires: an empty place is not proof of no change.',
  cause: 'From 2026 fire perimeters (CWFIS), planned harvest blocks (Annual Work Schedules) and forest roads, by a '
    + 'fixed rule; checked blind on Sentinel-2.',
  fill: 'Inside a 2026 fire perimeter, coherence and HV both dropped over a large patch compared with unburned '
    + 'forest nearby. Shown apart from the main alerts: on Sentinel-2 all 58 sampled points were burned forest, '
    + 'but a control check did not pass.',
  chart: 'Difference from intact forest nearby, one colour per track. Pink bars: coherence loss over 0.15. '
    + 'Shaded band: the dated change.',
  images: 'Before and after: R HH, G HV, B HH/HV; forest is yellow-green, cut or burned forest is purple.',
  change: ' HV change: purple is a drop (5 dB or more at full colour), grey is no change, green is a rise.',
  coherence: 'White is stable, dark has changed or is water.',
  s2t: 'True colour: burned or cut forest turns brown or bare.',
  s2f: 'False colour (SWIR, NIR, red): forest is green, burned or cut ground is red-purple.',
  s2end: 'The clear scenes before and after the change that show it best; none after Oct 31 (snow, low sun).',
};
