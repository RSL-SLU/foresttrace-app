#!/usr/bin/env node
/**
 * Load a NISAR release's parts into MongoDB, so alert emails cover them.
 *
 * The Disturbance Alerts panel reads the release straight from Blob
 * (cogs/nisar-v1/, uploaded with scripts/storage/upload-cogs.js). The emails
 * (api/_alertNotify.js) match alerts against users' saved areas and FMUs in
 * MongoDB, so each release's parts also go into `disturbance_alerts`, one
 * document per part, alertId NISAR-<part id> (e.g. NISAR-439_1).
 *
 * Part IDs are stable between releases (the NISAR project's promise), so a
 * re-run updates the parts it already has and inserts only the new ones.
 * New parts are what the next notification run emails about; parts already
 * loaded are never emailed twice.
 *
 * Input: parts.geojson from the delivery package (gis/parts.geojson, WGS84).
 * The release folder holds the same parts without outlines, so it can't be
 * used here.
 *
 * Usage:
 *   node scripts/alerts/ingest-nisar.js <parts.geojson> --db <name> [options]
 *
 *   # first load: everything already happened, email nobody about it
 *   node scripts/alerts/ingest-nisar.js .../gis/parts.geojson --db foresttrace --backfill
 *   # every release after that (v1.1, v1.2, ...): new parts get emailed
 *   node scripts/alerts/ingest-nisar.js .../gis/parts.geojson --db foresttrace --release v1.1
 *
 * Options:
 *   --db <name>          foresttrace_dev | foresttrace_preview | foresttrace (required)
 *   --release <tag>      release label stored on each part (default: from the file name, else "unknown")
 *   --backfill           mark newly inserted parts as already notified (first load)
 *   --remove-mock        also delete the old mock OPERA alerts (mock: true)
 *   --dry-run            count what would change, write nothing
 *
 * Credentials: VERCEL_MONGODB_URI or MONGODB_URI from .env.
 */

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i !== -1 ? args[i + 1] : null; };
const flag = (name) => args.includes(name);
const file = args.find((a, i) => !a.startsWith('--') && !['--db', '--release'].includes(args[i - 1]));
const dbName = opt('--db');
if (!file || !dbName) {
  console.error('Usage: node scripts/alerts/ingest-nisar.js <parts.geojson> --db <foresttrace_dev|foresttrace_preview|foresttrace> [--release v1.1] [--backfill] [--remove-mock] [--dry-run]');
  process.exit(1);
}
process.env.MONGODB_DB_NAME = dbName;
const { getCollection, getMongoUri, closeDb } = require(path.join(ROOT, 'api', '_db'));
const FMUS = require(path.join(ROOT, 'client', 'src', 'data', 'ontarioFmus.json'));

const PREFIX = 'NISAR-';
const BATCH = 200;
const SOURCE = 'NISAR L-band radar (NISAR NRT product v1)';

// FMU display name (as in the delivery: "Wabigoon Forest") -> FMU id ("wabigoon")
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const FMU_BY_NAME = new Map(FMUS.flatMap((u) => [[norm(u.label), u.value], [norm(u.value), u.value]]));
function fmuId(name) {
  if (!name || name === 'Far North') return null;
  const n = norm(name);
  return FMU_BY_NAME.get(n) || FMU_BY_NAME.get(n.replace(/forest$/, '')) || null;
}

// A point for the notifier's fallback match (it uses the outline first):
// the middle of the largest ring's bounding box, which is close enough for a
// pixel-staircase outline of a few hectares.
function centroid(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let best = null;
  for (const poly of polys) {
    const ring = poly[0];
    if (!best || ring.length > best.length) best = ring;
  }
  const xs = best.map((c) => c[0]);
  const ys = best.map((c) => c[1]);
  const r = (v) => Math.round(v * 1e6) / 1e6;
  return { type: 'Point', coordinates: [r((Math.min(...xs) + Math.max(...xs)) / 2), r((Math.min(...ys) + Math.max(...ys)) / 2)] };
}

(async () => {
  if (!getMongoUri()) {
    console.error('Neither VERCEL_MONGODB_URI nor MONGODB_URI is configured.');
    process.exit(1);
  }
  const abs = path.resolve(file);
  const fc = JSON.parse(fs.readFileSync(abs, 'utf8'));
  if (!Array.isArray(fc.features) || !fc.features[0]?.properties?.id) {
    console.error(`Not a NISAR parts.geojson (no features with an id): ${abs}`);
    process.exit(1);
  }
  const release = opt('--release') || abs.match(/v\d+_\d+/)?.[0]?.replace('_', '.') || 'unknown';
  const unknownFmus = new Set();

  const now = new Date();
  const docs = fc.features.map((f) => {
    const p = f.properties;
    const region = fmuId(p.fmu);
    if (p.fmu && p.fmu !== 'Far North' && !region) unknownFmus.add(p.fmu);
    return {
      alertId: `${PREFIX}${p.id}`,
      source: SOURCE,
      nisar: {
        id: p.id, n: p.n, k: p.k, parts: p.parts, nha: p.nha, src: p.src, lo: p.lo || null, hi: p.hi || null,
        label: p.label, tracks: p.tracks, release,
      },
      region,
      fmuName: p.fmu || null,
      areaHa: p.ha,
      // The change date (src says how it was found); "early" parts are older
      // than the first NISAR pass, so their date is a bound, not a day.
      firstDetected: new Date(`${p.date}T00:00:00Z`),
      cause: p.cause || 'unconfirmed',
      geometry: f.geometry,
      centroid: centroid(f.geometry),
      updatedAt: now,
    };
  });

  const alerts = await getCollection('disturbance_alerts');
  const have = new Set((await alerts.find({ alertId: { $regex: `^${PREFIX}\\d` } }, { projection: { alertId: 1 } }).toArray())
    .map((d) => d.alertId));
  const fresh = docs.filter((d) => !have.has(d.alertId));
  console.log(`${docs.length} parts in ${path.basename(abs)} (release ${release}): ${fresh.length} new, ${docs.length - fresh.length} already loaded.`);
  if (unknownFmus.size) console.log(`  FMU names not matched to an id (FMU watches won't see them): ${[...unknownFmus].join(', ')}`);
  if (fresh.length && !flag('--backfill')) {
    console.log(`  The next notification run will email whoever watches where these ${fresh.length} fall.`);
  }
  if (fresh.length && flag('--backfill')) console.log('  --backfill: the new parts are marked as already notified (no emails).');

  const mockCount = flag('--remove-mock') ? await alerts.countDocuments({ mock: true, alertId: { $not: /^NISAR-/ } }) : 0;
  if (flag('--remove-mock')) console.log(`  --remove-mock: ${mockCount} mock OPERA alert(s) to delete.`);

  if (flag('--dry-run')) {
    console.log('--dry-run: nothing written.');
    await closeDb();
    return;
  }

  for (let i = 0; i < docs.length; i += BATCH) {
    const ops = docs.slice(i, i + BATCH).map((d) => ({
      updateOne: {
        filter: { alertId: d.alertId },
        update: {
          $set: d,
          // createdAt is when ForestTrace first had the part: the notifier
          // emails parts created in the last 14 days and not yet notified.
          $setOnInsert: { createdAt: now, ...(flag('--backfill') ? { notifiedAt: now, backfilled: true } : {}) },
        },
        upsert: true,
      },
    }));
    await alerts.bulkWrite(ops, { ordered: false });
    process.stdout.write(`  ${Math.min(i + BATCH, docs.length)}/${docs.length}\r`);
  }
  console.log(`\nLoaded into "${dbName}".disturbance_alerts.`);

  if (flag('--remove-mock') && mockCount) {
    const { deletedCount } = await alerts.deleteMany({ mock: true, alertId: { $not: /^NISAR-/ } });
    console.log(`Deleted ${deletedCount} mock OPERA alert(s).`);
  }
  await closeDb();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
