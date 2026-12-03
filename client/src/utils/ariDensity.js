/**
 * Harvest density overview: clearcut patches are too small to see when zoomed
 * out, so the map shades grid cells by the share of their area harvested and
 * hands over to the real patches at PATCH_MIN_ZOOM.
 *
 * /data/ari_density.json is counted from the published ari-ground-truth-v1
 * COGs by scripts/stats/generate-ari-density.py. It holds hectares per harvest
 * year; the accumulated window is applied here, with the same constant as the
 * map's color function.
 */

import { ARI_WINDOW_YEARS } from './borealLayers';

export const PATCH_MIN_ZOOM = 7.25;

// Base cells merged by `factor` between two zooms, so a cell stays about
// 10-20 px wide on screen.
export const DENSITY_LEVELS = [
  { factor: 4, minzoom: 0, maxzoom: 5.25 },
  { factor: 2, minzoom: 5.25, maxzoom: 6.25 },
  { factor: 1, minzoom: 6.25, maxzoom: PATCH_MIN_ZOOM },
];

// Lower bound of each class after the first, in % of the cell's FMU area
export const DENSITY_CLASSES = {
  accumulated: { breaks: [0.5, 1, 2, 4], colors: ['#fde68a', '#fbbf24', '#ea8a0b', '#b45309', '#6b2f0b'] },
  annual: { breaks: [0.2, 0.5, 1, 2], colors: ['#fecaca', '#f98080', '#e53e3e', '#b91c1c', '#6f1414'] },
};

// Cells barely touching the selected FMUs are left out: a percentage of a
// sliver says little.
const MIN_COVER = 0.05;

let _promise = null;

export function loadAriDensity() {
  if (!_promise) {
    _promise = fetch(`${process.env.PUBLIC_URL || ''}/data/ari_density.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`ari_density.json: HTTP ${r.status}`);
        return r.json();
      })
      .catch((err) => {
        _promise = null;
        throw err;
      });
  }
  return _promise;
}

const R = 6378137;
const toLon = (x) => (x / R) * (180 / Math.PI);
const toLat = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI);

/** Squares with `pct` (harvested share of the selected FMUs' area in the cell). */
export function densityGeoJson(grid, regions, mode, year, factor) {
  const wanted = new Set(regions.map((r) => grid.fmus.indexOf(r)).filter((i) => i >= 0));
  const size = grid.cellMeters * factor;
  const y = Number(year);
  const first = mode === 'annual' ? y : y - ARI_WINDOW_YEARS + 1;

  const merged = new Map();
  grid.cells.forEach(([col, row, parts]) => {
    parts.forEach(([fmu, area, byYear]) => {
      if (!wanted.has(fmu)) return;
      const c = Math.floor(col / factor);
      const r = Math.floor(row / factor);
      const key = `${c},${r}`;
      let cell = merged.get(key);
      if (!cell) merged.set(key, cell = { c, r, area: 0, ha: 0 });
      cell.area += area;
      for (let k = first; k <= y; k += 1) cell.ha += byYear[k - 2000] || 0;
    });
  });

  const features = [];
  merged.forEach(({ c, r, area, ha }) => {
    if (ha <= 0) return;
    const [w, e] = [toLon(c * size), toLon((c + 1) * size)];
    const [s, n] = [toLat(r * size), toLat((r + 1) * size)];
    const groundHa = (size * Math.cos(((s + n) / 2) * (Math.PI / 180))) ** 2 / 1e4;
    if (area < MIN_COVER * groundHa) return;
    features.push({
      type: 'Feature',
      properties: { pct: (100 * ha) / area },
      geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
    });
  });
  return { type: 'FeatureCollection', features };
}

/** One entry per zoom level, ready for <MapLibreMap densityLevels>. */
export function densityLevels(grid, regions, mode, year) {
  return DENSITY_LEVELS.map((level) => ({ ...level, mode, data: densityGeoJson(grid, regions, mode, year, level.factor) }));
}

export function densityColorExpression(mode) {
  const { breaks, colors } = DENSITY_CLASSES[mode];
  return ['step', ['get', 'pct'], colors[0], ...breaks.flatMap((b, i) => [b, colors[i + 1]])];
}

/** [{ color, label }] for the legend, low to high. */
export function densityLegend(mode) {
  const { breaks, colors } = DENSITY_CLASSES[mode];
  return colors.map((color, i) => ({
    color,
    label: i === 0 ? `< ${breaks[0]}%` : i === breaks.length ? `> ${breaks[i - 1]}%` : `${breaks[i - 1]}–${breaks[i]}%`,
  }));
}
