import { densityGeoJson, densityLegend, DENSITY_LEVELS, PATCH_MIN_ZOOM } from './ariDensity';

// Two neighbouring base cells that merge at factor 2; b has no harvest, c is a sliver
const grid = {
  cellMeters: 10000,
  fmus: ['a', 'b'],
  cells: [
    [-1000, 600, [[0, 4000, { 21: 40, 22: 20, 24: 60 }]]],
    [-999, 600, [[0, 4000, {}], [1, 100, { 24: 50 }]]],
  ],
};
const pcts = (...args) => densityGeoJson(grid, ...args).features.map((f) => f.properties.pct);

test('accumulated covers the 3-year window, annual one year', () => {
  expect(pcts(['a'], 'accumulated', 2024, 1)).toEqual([2]);       // 22 + 24, not 21
  expect(pcts(['a'], 'annual', 2024, 1)).toEqual([1.5]);
  expect(pcts(['a'], 'annual', 2025, 1)).toEqual([]);
});

test('merged cells count the area of cells without harvest', () => {
  expect(pcts(['a'], 'accumulated', 2024, 2)).toEqual([1]);
});

test('only selected FMUs count, and slivers are left out', () => {
  expect(pcts(['b'], 'annual', 2024, 1)).toEqual([]);
  expect(pcts([], 'annual', 2024, 1)).toEqual([]);
  expect(pcts(['unknown'], 'annual', 2024, 1)).toEqual([]);
});

test('levels are contiguous up to the real patches, and the legend covers them', () => {
  DENSITY_LEVELS.slice(1).forEach((l, i) => expect(l.minzoom).toBe(DENSITY_LEVELS[i].maxzoom));
  expect(DENSITY_LEVELS[DENSITY_LEVELS.length - 1].maxzoom).toBe(PATCH_MIN_ZOOM);
  expect(densityLegend('accumulated').map((l) => l.label)).toEqual(['< 0.5%', '0.5–1%', '1–2%', '2–4%', '> 4%']);
});
