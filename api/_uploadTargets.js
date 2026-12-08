/**
 * The production COG folders that users can be granted upload access to, and
 * the file-name rules each one enforces.
 *
 * Uploads go live as soon as they finish. Replacing an existing file requires
 * a separate per-user, per-layer grant. The rules below stop naming mistakes
 * before upload: names must match what the COG manifest indexes
 * (scripts/storage/generate-cog-manifest-vercel.js) or the app never sees the
 * file.
 *
 *   yearly  cogs/<prefix>/<region>_<year>.tif
 *   static  cogs/<prefix>/<region>.tif   (one file covering every year)
 *
 * `regions` names the region ids a province-wide target accepts (its tiles,
 * e.g. ontario1..ontario4), which are not FMUs and so not yet in the manifest;
 * 'fmu' means any Ontario FMU id (client/src/data/ontarioFmus.json).
 *
 * `extras` lets a target hold the other files its module reads, beside the
 * COGs: { ext: allowed extensions, dirs: allowed sub-folders (one level),
 * last: names to upload after everything else }. They are not in the
 * manifest. `cacheMaxAge` (seconds) is for targets whose files are replaced
 * in place, release after release; the default is a year.
 *
 * Adding a module: add its prefix here. Removing a prefix here revokes it for
 * everyone, even users whose stored list still names it.
 */

const UPLOAD_TARGETS = [
  { prefix: 'caribou-fmu-v1', label: 'Caribou habitat (per FMU)', module: 'caribou', kind: 'yearly' },
  { prefix: 'caribou-v1', label: 'Caribou habitat (per range)', module: 'caribou', kind: 'yearly' },
  { prefix: 'wildfire-v3', label: 'Wildfire burned area', module: 'wildfire', kind: 'yearly' },
  { prefix: 'clearcut-status-v2', label: 'Clearcut AI status (annual)', module: 'clearcut', kind: 'yearly' },
  { prefix: 'clearcut-status-acc-v2', label: 'Clearcut AI status (accumulated)', module: 'clearcut', kind: 'yearly' },
  { prefix: 'clearcut-annual-ari', label: 'Clearcut ARI (annual)', module: 'clearcut', kind: 'yearly' },
  { prefix: 'clearcut-accumulated-ari', label: 'Clearcut ARI (accumulated)', module: 'clearcut', kind: 'yearly' },
  { prefix: 'ari-ground-truth-v1', label: 'ARI ground truth', module: 'clearcut', kind: 'static' },
  { prefix: 'logging-scars-v1', label: 'Logging scars', module: 'clearcut', kind: 'static' },
  { prefix: 'scanfi-v1', label: 'SCANFI', module: 'clearcut', kind: 'static' },
  // Province-wide SCANFI v2 biomass, <tile>_<snapshot year>.tif (build-scanfi-ontario.py)
  { prefix: 'scanfi-ontario-v2', label: 'SCANFI biomass (Ontario)', module: 'biomass', kind: 'yearly', regions: /^ontario\d*$/ },
  // Forest Typology 2020 (ForTy v1) classes, <tile>_2020.tif (build-forest-typology-ontario.py):
  // the primary-forest overlay of the clearcut and Disturbance Alerts modules
  { prefix: 'forest-typology-v1', label: 'Forest typology 2020 (Ontario)', module: 'clearcut', kind: 'yearly', regions: /^ontario\d*$/ },
  // Clearcuts from 2021 on in 2020 primary forest, <fmu>.tif (build-primary-clearcut.py)
  { prefix: 'primary-clearcut-v1', label: 'Primary forest cut (2021+)', module: 'clearcut', kind: 'static' },
  // NISAR radar alerts (Disturbance Alerts module), one release every two
  // weeks from the NISAR NRT project: <fmu>_<year>.tif plus the panel's files
  // (areas_<year>.pmtiles, summary_<year>.json, p/ f/ img/ s2/ evidence).
  // Upload the whole release folder with scripts/storage/upload-cogs.js.
  {
    prefix: 'nisar-v1',
    label: 'NISAR radar alerts (release)',
    module: 'nisar',
    kind: 'yearly',
    regions: 'fmu',
    extras: { ext: ['.json', '.webp', '.pmtiles'], dirs: ['p', 'f', 'img', 's2'], last: /^(summary_\d{4}\.json|areas_\d{4}\.pmtiles)$/ },
    // primary_<year>.json (scripts/data/nisar-primary-forest.py) is a top-level .json too
    cacheMaxAge: 300,
  },
];

const TARGETS_BY_PREFIX = new Map(UPLOAD_TARGETS.map((t) => [t.prefix, t]));
const FMU_IDS = new Set(require('../client/src/data/ontarioFmus.json').map((u) => u.value));

const CONTENT_TYPES = {
  '.tif': 'image/tiff',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.pmtiles': 'application/vnd.pmtiles',
};
const EXTRA_NAME = /^(?:([a-z0-9]+)\/)?([A-Za-z0-9][A-Za-z0-9_.-]*)$/;

/** Content type for an upload's file name, by extension. */
function contentTypeFor(fileName) {
  const ext = String(fileName).toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  return CONTENT_TYPES[ext] || null;
}

/** True for a file a target keeps beside its COGs (not a .tif). */
function isExtraFile(fileName) {
  return !/\.tif$/i.test(String(fileName));
}

const YEARLY_NAME = /^([a-z0-9]+)_(\d{4})\.tif$/;
const STATIC_NAME = /^([a-z0-9]+)\.tif$/;
const MIN_YEAR = 1985;

/** Prefixes a user may upload to. Admins get every target. */
function allowedPrefixesFor(userDoc) {
  if (!userDoc) return [];
  if (userDoc.role === 'admin') return UPLOAD_TARGETS.map((t) => t.prefix);
  const granted = Array.isArray(userDoc.uploadPrefixes) ? userDoc.uploadPrefixes : [];
  return granted.filter((p) => TARGETS_BY_PREFIX.has(p));
}

/** Prefixes a user may replace files in; overwrite access never grants upload access. */
function overwritePrefixesFor(userDoc) {
  const allowed = new Set(allowedPrefixesFor(userDoc));
  if (userDoc?.role === 'admin') return [...allowed];
  const granted = Array.isArray(userDoc?.uploadOverwritePrefixes)
    ? userDoc.uploadOverwritePrefixes
    : [];
  return granted.filter((p) => allowed.has(p));
}

/**
 * Check one file name against a target's naming rule.
 *
 * @param {string} prefix - target prefix, e.g. 'caribou-fmu-v1'
 * @param {string} fileName - bare file name, e.g. 'troutlake_2021.tif'
 * @param {Set<string>|null} knownRegions - region ids already in the manifest;
 *   null skips the check (manifest unavailable)
 * @returns {{ ok: true, region: string, year: number|null } | { ok: false, error: string }}
 */
function validateFileName(prefix, fileName, knownRegions) {
  const target = TARGETS_BY_PREFIX.get(prefix);
  if (!target) return { ok: false, error: `Unknown upload folder: ${prefix}` };
  if (typeof fileName !== 'string' || !fileName) return { ok: false, error: 'Missing file name' };

  const lower = fileName.toLowerCase();
  if (target.extras && isExtraFile(fileName) && !lower.endsWith('.tiff')) {
    const m = fileName.match(EXTRA_NAME);
    const ext = lower.match(/\.[a-z0-9]+$/)?.[0];
    if (!m || !target.extras.ext.includes(ext)) {
      return { ok: false, error: `Only .tif, ${target.extras.ext.join(', ')} files go in ${prefix}` };
    }
    if (m[1] && !target.extras.dirs.includes(m[1])) {
      return { ok: false, error: `Sub-folder "${m[1]}" is not part of ${prefix} (allowed: ${target.extras.dirs.join(', ')})` };
    }
    return { ok: true, region: null, year: null, extra: true };
  }
  if (lower.endsWith('.tiff')) {
    return { ok: false, error: 'Use the .tif extension, not .tiff -- the app only reads .tif' };
  }

  const rule = target.kind === 'yearly' ? YEARLY_NAME : STATIC_NAME;
  const example = target.kind === 'yearly' ? '<region>_<year>.tif' : '<region>.tif';
  const match = fileName.match(rule);
  if (!match) {
    const hint = lower !== fileName && lower.match(rule) ? ' (use lowercase)' : '';
    return { ok: false, error: `Name must be ${example}${hint}` };
  }

  const region = match[1];
  let year = null;
  if (target.kind === 'yearly') {
    year = Number(match[2]);
    const maxYear = new Date().getUTCFullYear() + 1;
    if (year < MIN_YEAR || year > maxYear) {
      return { ok: false, error: `Year ${year} is outside ${MIN_YEAR}-${maxYear}` };
    }
  }

  if (target.regions === 'fmu') {
    if (!FMU_IDS.has(region)) return { ok: false, error: `"${region}" is not an Ontario FMU id` };
  } else if (target.regions) {
    if (!target.regions.test(region)) {
      return { ok: false, error: `"${region}" is not a tile name this layer accepts (expected ${target.regions.source})` };
    }
  } else if (knownRegions && !knownRegions.has(region)) {
    return {
      ok: false,
      error: `Region "${region}" is not in any existing layer -- check the spelling, or ask an admin to add a new region`,
    };
  }

  return { ok: true, region, year };
}

/** Collect every region id the manifest mentions, across all layers. */
function regionsFromManifest(manifest) {
  const regions = new Set();
  for (const byRegion of Object.values(manifest?.prefixes || {})) {
    Object.keys(byRegion).forEach((r) => regions.add(r));
  }
  for (const list of Object.values(manifest?.static || {})) {
    list.forEach((r) => regions.add(r));
  }
  return regions;
}

/**
 * Split 'cogs/<prefix>/<file>' (or 'cogs/<prefix>/<dir>/<file>', for a
 * target's extras) into its parts, or null if it is not that shape.
 */
function parsePathname(pathname) {
  const m = typeof pathname === 'string' && pathname.match(/^cogs\/([^/]+)\/((?:[^/]+\/)?[^/]+)$/);
  return m ? { prefix: m[1], fileName: m[2] } : null;
}

module.exports = {
  UPLOAD_TARGETS,
  TARGETS_BY_PREFIX,
  allowedPrefixesFor,
  overwritePrefixesFor,
  validateFileName,
  regionsFromManifest,
  parsePathname,
  contentTypeFor,
  isExtraFile,
};
