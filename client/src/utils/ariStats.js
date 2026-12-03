/**
 * Harvested area (ha) from the official inventory, per FMU and harvest year.
 *
 * /data/ari_stats.json is counted from the published ari-ground-truth-v1 COGs
 * by scripts/stats/generate-ari-stats.py, i.e. the rasters the map draws. It
 * holds hectares per AR_YEAR; the accumulated window is applied here, with the
 * same constant as the map's color function, so the two cannot disagree.
 */

import { ARI_WINDOW_YEARS } from './borealLayers';

let _promise = null;

export function loadAriStats() {
  if (!_promise) {
    _promise = fetch(`${process.env.PUBLIC_URL || ''}/data/ari_stats.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`ari_stats.json: HTTP ${r.status}`);
        return r.json();
      })
      .catch((err) => {
        _promise = null;
        throw err;
      });
  }
  return _promise;
}

/**
 * Annual and accumulated hectares for each year, summed over the regions.
 * `recorded` is false past the last record year: no figure, rather than zero.
 * `windowYears` is how many of the window's years have records at all.
 *
 * @returns {{ rows: Array<{ year, annual, prior, accumulated, recorded, windowYears }>,
 *   missing: string[], lastRecordYear: number }}
 */
export function summarizeAri(stats, regions, years) {
  const last = stats.lastRecordYear;
  const known = regions.filter((r) => stats.regions[r]);
  const harvested = (y) => known.reduce((sum, r) => sum + (stats.regions[r][y] || 0), 0);
  const rows = years.map((year) => {
    let prior = 0;
    let windowYears = 0;
    for (let y = year - ARI_WINDOW_YEARS + 1; y <= year; y += 1) {
      if (y <= last) windowYears += 1;
      if (y < year) prior += harvested(y);
    }
    const recorded = year <= last;
    const annual = recorded ? harvested(year) : 0;
    return { year, annual, prior, accumulated: prior + annual, recorded, windowYears };
  });
  return { rows, missing: regions.filter((r) => !stats.regions[r]), lastRecordYear: last };
}
