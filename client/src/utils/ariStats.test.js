import { summarizeAri } from './ariStats';
import { ariColorFn, ARI_WINDOW_YEARS } from './borealLayers';

const stats = {
  lastRecordYear: 2024,
  regions: {
    a: { 2021: 1, 2022: 10, 2023: 100, 2024: 1000 },
    b: { 2024: 5 },
  },
};

test('accumulated sums the 3 years ending in the viewed year', () => {
  const { rows } = summarizeAri(stats, ['a'], [2024]);
  expect(rows[0]).toMatchObject({ annual: 1000, prior: 110, accumulated: 1110, recorded: true, windowYears: 3 });
});

test('years after the last record have no annual figure and a partial window', () => {
  const { rows } = summarizeAri(stats, ['a'], [2025]);
  expect(rows[0]).toMatchObject({ accumulated: 1100, recorded: false, windowYears: 2 });
});

test('sums regions and names those without figures', () => {
  const { rows, missing } = summarizeAri(stats, ['a', 'b', 'zzz'], [2024]);
  expect(rows[0].annual).toBe(1005);
  expect(missing).toEqual(['zzz']);
});

test('the chart window is the window the map colors', () => {
  const drawn = (v) => {
    const px = new Uint8ClampedArray(4);
    ariColorFn('accumulated', 2024)([v], px);
    return px[3] > 0;
  };
  const years = Object.keys(stats.regions.a).map(Number).filter(drawn);
  expect(years).toHaveLength(ARI_WINDOW_YEARS);
  const total = years.reduce((s, y) => s + stats.regions.a[y], 0);
  expect(summarizeAri(stats, ['a'], [2024]).rows[0].accumulated).toBe(total);
});
