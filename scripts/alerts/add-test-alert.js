#!/usr/bin/env node
/**
 * Add one fresh TEST disturbance alert and (with --notify) email it, to check
 * alert emails end to end.
 *
 * The alert is a copy of a real NISAR part (loaded by ingest-nisar.js) that
 * lies in the place below, so the email's link opens that part in the app
 * with its images. If no part lies there, it is a ~9 ha square instead (its
 * link opens the module). Either way it carries `mock: true`, and the email
 * says it is test data.
 *
 * Where, first match wins:
 *   --lng <x> --lat <y>     an explicit point
 *   --email <address>       that user's first saved area, else their watched FMUs
 *   (neither)               the Wabigoon Forest
 *
 * With --email, --notify emails that one user about this one alert, and
 * nobody else: other people's pending alerts wait for the real daily run.
 * Without --email it is the normal run, limited to this alert (everyone
 * watching the place gets it).
 *
 * Usage:
 *   node scripts/alerts/add-test-alert.js --db foresttrace_dev --email you@example.com --notify
 *   node scripts/alerts/add-test-alert.js --db foresttrace --email you@example.com --notify --dry-run
 *   node scripts/alerts/add-test-alert.js --db foresttrace_dev --lng -92.5 --lat 49.9 --region wabigoon
 *   node scripts/alerts/add-test-alert.js --db foresttrace_dev --remove     # delete test alerts
 *
 * Options:
 *   --region <fmu>    FMU of a made-up square (default wabigoon); FMU watches match on it
 *   --notify          run the notifier right after inserting
 *   --dry-run         with --notify: report who would be emailed, send nothing
 *   --app-url <url>   origin for links in the email (default http://localhost:3000 for
 *                   foresttrace_dev, else APP_URL)
 *
 * Emails go through Resend when RESEND_API_KEY is set, otherwise they are
 * printed here. Credentials: VERCEL_MONGODB_URI or MONGODB_URI from .env.
 */

const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i !== -1 ? args[i + 1] : null; };
const dbName = opt('--db');
if (!dbName) {
  console.error('Usage: node scripts/alerts/add-test-alert.js --db <foresttrace_dev|foresttrace_preview|foresttrace> [--email you@x] [--lng x --lat y] [--region fmu] [--notify [--dry-run]] [--remove]');
  process.exit(1);
}
process.env.MONGODB_DB_NAME = dbName;
const { getCollection, getMongoUri, closeDb } = require(path.join(ROOT, 'api', '_db'));
const { runAlertNotifications } = require(path.join(ROOT, 'api', '_alertNotify'));

const TEST_PREFIX = 'NISAR-TEST-';
const OLD_TEST_PREFIX = 'DIST-TEST-';
const REAL_PART = /^NISAR-\d+_\d+$/;
// The centroid of a real 2025 cut block in client/public/data/patches/wabigoon_2025.json.
const WABIGOON_POINT = [-92.466182, 49.988867];

// A ~300 m square around a point: about 9 ha, a small cut block.
function squareAround([lng, lat], halfMetres = 150) {
  const dLat = halfMetres / 111320;
  const dLng = halfMetres / (111320 * Math.cos((lat * Math.PI) / 180));
  return {
    type: 'Polygon',
    coordinates: [[
      [lng - dLng, lat - dLat], [lng + dLng, lat - dLat],
      [lng + dLng, lat + dLat], [lng - dLng, lat + dLat], [lng - dLng, lat - dLat],
    ]],
  };
}

// Middle of a polygon's bounding box, nudged onto the shape if that misses it
// (an L-shaped area): falls back to the first vertex's neighbourhood.
function pointInside(geometry) {
  const rings = geometry.type === 'Polygon' ? [geometry.coordinates[0]] : geometry.coordinates.map((p) => p[0]);
  const ring = rings[0];
  const xs = ring.map((c) => c[0]); const ys = ring.map((c) => c[1]);
  const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const inside = (pt, r) => {
    let hit = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i]; const [xj, yj] = r[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  if (inside(mid, ring)) return mid;
  // Average of three consecutive vertices lies inside for most simple shapes.
  return [(ring[0][0] + ring[1][0] + ring[2][0]) / 3, (ring[0][1] + ring[1][1] + ring[2][1]) / 3];
}

(async () => {
  if (!getMongoUri()) {
    console.error('Neither VERCEL_MONGODB_URI nor MONGODB_URI is configured.');
    process.exit(1);
  }
  const alerts = await getCollection('disturbance_alerts');

  if (args.includes('--remove')) {
    const { deletedCount } = await alerts.deleteMany({
      alertId: { $regex: `^(${TEST_PREFIX}|${OLD_TEST_PREFIX})` }, mock: true,
    });
    console.log(`Removed ${deletedCount} test alert(s) from "${dbName}".`);
    await closeDb();
    return;
  }

  // Where: a point, a user's area or FMUs, or the default
  let user = null;
  let point = WABIGOON_POINT;
  let where = 'the Wabigoon Forest (default)';
  let partQuery = { region: 'wabigoon' };
  if (opt('--email')) {
    const users = await getCollection('users');
    user = await users.findOne({ email: opt('--email').trim().toLowerCase() });
    if (!user) { console.error(`No user with email ${opt('--email')} in "${dbName}".`); process.exit(1); }
    if (user.alertEmails === false) console.log(`Note: ${user.email} has alert emails turned off, so nothing will be sent.`);
  }
  if (opt('--lng') && opt('--lat')) {
    point = [Number(opt('--lng')), Number(opt('--lat'))];
    where = `${point[1]}, ${point[0]}`;
    partQuery = { centroid: { $geoWithin: { $geometry: squareAround(point, 2000) } } };
  } else if (user) {
    const watches = await getCollection('alert_watches');
    const area = await watches.findOne({ userId: user._id.toString(), kind: 'area' }, { sort: { createdAt: 1 } });
    const fmus = (await watches.findOne({ userId: user._id.toString(), kind: 'fmus' }))?.fmus || [];
    if (area) {
      point = pointInside(area.geometry);
      where = `"${area.name}" (${user.email})`;
      partQuery = { centroid: { $geoWithin: { $geometry: area.geometry } } };
    } else if (fmus.length) {
      where = `the FMUs ${user.email} watches (${fmus.join(', ')})`;
      partQuery = { region: { $in: fmus } };
    } else {
      console.error(`${user.email} watches nothing yet. In the app: Disturbance Alerts > Email notifications, `
        + 'save a drawn area or an FMU. Or pass --lng/--lat.');
      process.exit(1);
    }
  }

  // A real part there, newest first, to copy
  const part = await alerts.find({ alertId: { $regex: REAL_PART.source }, ...partQuery })
    .sort({ firstDetected: -1 }).limit(1).next();

  const now = new Date();
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
  let doc;
  if (part) {
    const { _id, notifiedAt, backfilled, ...copy } = part;
    doc = {
      ...copy,
      alertId: `${TEST_PREFIX}${stamp}-${part.nisar?.id || part.alertId.slice(6)}`,
      mock: true,
      copyOf: part.alertId,
      createdAt: now,
    };
    console.log(`Test alert: a copy of NISAR part ${part.alertId} (${part.areaHa} ha, ${part.cause}) in ${where}.`);
  } else {
    // A point given explicitly lands where asked; otherwise inside the area
    doc = {
      alertId: `${TEST_PREFIX}${stamp}`,
      source: 'NISAR L-band radar (NISAR NRT product v1)',
      mock: true,
      region: opt('--region') || (partQuery.region?.$in?.[0] ?? partQuery.region ?? 'wabigoon'),
      geometry: squareAround(point),
      centroid: { type: 'Point', coordinates: point },
      areaHa: 9,
      firstDetected: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      cause: 'harvest',
      nisar: { src: 'coh', label: 'test' },
      createdAt: now,
    };
    console.log(`No NISAR part in ${where} (is the release loaded? scripts/alerts/ingest-nisar.js), `
      + `so the test alert is a made-up 9 ha square there; its email link opens the module, not an alert.`);
  }
  await alerts.insertOne(doc);
  console.log(`Added ${doc.alertId} to "${dbName}".`);

  if (args.includes('--notify')) {
    // The dev database is only read by a local server, so its links go there, not to APP_URL.
    const appUrl = (opt('--app-url') || (dbName === 'foresttrace_dev' ? null : process.env.APP_URL) || 'http://localhost:3000').replace(/\/+$/, '');
    const summary = await runAlertNotifications({
      appUrl,
      dryRun: args.includes('--dry-run'),
      alertIds: [doc.alertId],
      onlyUserId: user ? user._id.toString() : null,
    });
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.matchedUsers) {
      console.log('Nobody watches this place, so no email. Save an area or FMU in the app first (or check --email).');
    }
    if (args.includes('--dry-run')) {
      console.log('--dry-run: nothing sent and the test alert is still pending; delete it with --remove.');
    }
  } else {
    console.log('Not notified yet: run with --notify, use "Check for new alerts now" in the app (admins), or wait for the daily cron.');
  }
  await closeDb();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
