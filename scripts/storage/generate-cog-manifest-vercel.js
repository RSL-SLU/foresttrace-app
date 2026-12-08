#!/usr/bin/env node
/**
 * Rebuild the COG availability manifest from what is stored in Vercel Blob.
 *
 * Why a manifest
 * --------------
 * The app has to know which region/year COGs exist before it requests one, or
 * it asks for all of them: with 39 FMUs selected that was ~195 HEAD probes
 * issued at once, against a browser limit of roughly 6 per origin, and everything
 * else -- including the FMU boundaries -- queued behind lookups for regions that
 * have no COGs at all. One compact manifest replaces the lot.
 *
 * It describes the Vercel Blob store, not the source tree. It is derived from
 * Vercel Blob and published back to Vercel Blob as `cogs/manifest.json`.
 *
 * RUN THIS AFTER EVERY COG UPLOAD to Vercel Blob.
 *
 * Usage:
 *   node scripts/storage/generate-cog-manifest-vercel.js            # rebuild and publish
 *   node scripts/storage/generate-cog-manifest-vercel.js --dry-run  # print what it would publish
 */

const path = require('path');
// Repo root: this file lives in scripts/<group>/.
const ROOT = path.resolve(__dirname, '..', '..');
try { require('dotenv').config({ path: path.join(ROOT, '.env.vercel') }); } catch (_) {}
try { require('dotenv').config({ path: path.join(ROOT, '.env') }); } catch (_) {}
try { require('dotenv').config({ path: path.join(ROOT, '.env.r2') }); } catch (_) {}

const { list, put, head } = require('@vercel/blob');

const MANIFEST_KEY = 'cogs/manifest.json';

// cogs/<prefix>/<region>_<year>.tif -- the layout clearcutCogUrl() builds.
const COG_KEY = /^cogs\/([^/]+)\/([a-z0-9]+)_(\d{4})\.tif$/;
// cogs/<prefix>/<region>.tif -- one file covering every year (ARI, logging
// scars, SCANFI); listed under manifest.static[prefix] as region ids.
const STATIC_KEY = /^cogs\/([^/]+)\/([a-z0-9]+)\.tif$/;

function blobVersion(blob) {
  const uploadedAt = blob.uploadedAt ? new Date(blob.uploadedAt).getTime() : NaN;
  return Number.isFinite(uploadedAt) ? uploadedAt : Date.now();
}

/**
 * Rebuild the manifest from Vercel Blob and (unless dryRun) publish it.
 *
 * @param {Object} options
 * @param {string} [options.token] - Vercel Blob read-write token
 * @param {boolean} [options.dryRun] - Print manifest without uploading
 * @param {boolean} [options.quiet] - Suppress informational logs
 * @returns {Promise<Object>} The generated manifest object
 */
async function rebuildManifestVercel({
  token = process.env.BLOB_READ_WRITE_TOKEN,
  dryRun = false,
  quiet = false,
} = {}) {
  const log = quiet ? () => {} : console.log;

  if (!token) {
    throw new Error('Missing BLOB_READ_WRITE_TOKEN. Set it in .env.vercel or your environment.');
  }

  const prefixes = {};
  const statics = {};
  const versions = {};
  let scanned = 0;

  // Folder by folder, without descending further: the manifest only indexes
  // cogs/<prefix>/<file>.tif, and a layer's sub-folders (NISAR's ~27,000
  // image chips and evidence files) would otherwise be paged through on
  // every rebuild.
  async function listDir(dir) {
    const blobs = [];
    const folders = [];
    let cursor;
    do {
      const res = await list({ prefix: dir, mode: 'folded', token, cursor, limit: 1000 });
      blobs.push(...(res.blobs ?? []));
      folders.push(...(res.folders ?? []));
      cursor = res.hasMore ? res.cursor : undefined;
    } while (cursor);
    return { blobs, folders };
  }
  const top = await listDir('cogs/');
  const layerBlobs = (await Promise.all(top.folders.map((dir) => listDir(dir)))).flatMap((r) => r.blobs);

  for (const blob of layerBlobs) {
    scanned += 1;
    const single = blob.pathname.match(STATIC_KEY);
    if (single) {
      (statics[single[1]] ??= []).push(single[2]);
      versions[blob.pathname] = blobVersion(blob);
      continue;
    }
    const match = blob.pathname.match(COG_KEY);
    if (!match) continue;
    const [, prefix, region, year] = match;
    versions[blob.pathname] = blobVersion(blob);
    prefixes[prefix] ??= {};
    prefixes[prefix][region] ??= [];
    prefixes[prefix][region].push(Number(year));
  }

  for (const prefix of Object.keys(prefixes)) {
    for (const region of Object.keys(prefixes[prefix])) {
      prefixes[prefix][region].sort((a, b) => a - b);
    }
  }

  // PNG tile pyramids (tiles/<layer>/<region>_<year>[_<product>]/{z}/{x}/{y}.png)
  // live in this Blob store since the move off R2: list their folders here.
  // The app reads manifest.tiles to request only the region-years that exist;
  // without it, it asks every selected FMU and gets a 404 per missing tile.
  const TILE_DIR = /^([a-z0-9]+)_(\d{4})(?:_[a-z]+)?$/;
  let tiles = {};
  let tilesFromR2 = false;
  try {
    const top = await listDir('tiles/');
    for (const layerDir of top.folders) {
      const layer = layerDir.slice('tiles/'.length).replace(/\/$/, '');
      const byRegion = {};
      for (const dir of (await listDir(layerDir)).folders) {
        const match = dir.slice(layerDir.length).replace(/\/$/, '').match(TILE_DIR);
        if (!match) continue;
        (byRegion[match[1]] ??= []).push(Number(match[2]));
      }
      for (const region of Object.keys(byRegion)) byRegion[region].sort((a, b) => a - b);
      if (Object.keys(byRegion).length) tiles[layer] = byRegion;
    }
  } catch (err) {
    log(`Could not list tiles/ in Vercel Blob: ${err.message}`);
    tiles = {};
  }
  const tilesFromBlob = Object.keys(tiles).length > 0;

  // Older setup: tiles on R2, listed when R2 credentials are present.
  if (
    !tilesFromBlob &&
    process.env.CLOUDFLARE_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET_NAME
  ) {
    try {
      const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');
      const s3 = new S3Client({
        region: 'auto',
        endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: process.env.R2_ACCESS_KEY_ID,
          secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
        },
      });
      const layerDirs = await s3.send(new ListObjectsV2Command({
        Bucket: process.env.R2_BUCKET_NAME,
        Prefix: 'tiles/',
        Delimiter: '/',
      }));
      for (const { Prefix: layerPrefix } of layerDirs.CommonPrefixes ?? []) {
        const layer = layerPrefix.replace('tiles/', '').replace(/\/$/, '');
        const byRegion = {};
        let layerToken;
        do {
          const res = await s3.send(new ListObjectsV2Command({
            Bucket: process.env.R2_BUCKET_NAME,
            Prefix: layerPrefix,
            Delimiter: '/',
            ContinuationToken: layerToken,
          }));
          for (const { Prefix: dir } of res.CommonPrefixes ?? []) {
            const name = dir.replace(layerPrefix, '').replace(/\/$/, '');
            const match = name.match(TILE_DIR);
            if (!match) continue;
            const [, region, year] = match;
            byRegion[region] ??= [];
            byRegion[region].push(Number(year));
          }
          layerToken = res.NextContinuationToken;
        } while (layerToken);
        for (const region of Object.keys(byRegion)) byRegion[region].sort((a, b) => a - b);
        if (Object.keys(byRegion).length) tiles[layer] = byRegion;
      }
      tilesFromR2 = Object.keys(tiles).length > 0;
    } catch (_) {
      tiles = {};
    }
  }

  // Without R2 (the in-app upload route, or a machine with no .env.r2) the tile
  // listing cannot be rebuilt, so carry over the published one. Writing {} here
  // would wipe the coverage the clearcut layers read from manifest.tiles.
  // Neither found any: keep the published coverage rather than write {}, which
  // makes the app request every FMU's tiles (a 404 storm on Biomass Density).
  if (!tilesFromBlob && !tilesFromR2) {
    try {
      const meta = await head(MANIFEST_KEY, { token });
      const res = await fetch(meta.url, { cache: 'no-store' });
      if (res.ok) tiles = (await res.json()).tiles || {};
      log('No tiles listed in Blob or R2 -- kept tile coverage from the published manifest');
    } catch (_) {
      // No published manifest yet: nothing to keep.
    }
  }

  Object.values(statics).forEach((regions) => regions.sort());
  const manifest = { generatedAt: new Date().toISOString(), prefixes, static: statics, tiles, versions };
  const body = `${JSON.stringify(manifest, null, 2)}\n`;

  log(`Scanned ${scanned} objects under cogs/ in Vercel Blob\n`);
  for (const [prefix, regions] of Object.entries(prefixes)) {
    const names = Object.keys(regions);
    log(`  cog  ${prefix}: ${names.length} region(s) — ${names.join(', ')}`);
  }
  for (const [layer, regions] of Object.entries(tiles)) {
    const names = Object.keys(regions);
    log(`  tile ${layer}: ${names.length} region(s) — ${names.join(', ')}`);
  }

  if (dryRun) {
    log(`\n--dry-run: not published (${body.length} bytes)`);
    return manifest;
  }

  const result = await put(MANIFEST_KEY, body, {
    access: 'public',
    token,
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 300,
  });

  log(`\nPublished manifest to Vercel Blob: ${result.url} (${body.length} bytes)`);
  return manifest;
}

module.exports = { rebuildManifestVercel, MANIFEST_KEY };

if (require.main === module) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    console.error('Missing BLOB_READ_WRITE_TOKEN in .env.vercel or environment.');
    process.exit(1);
  }
  rebuildManifestVercel({ dryRun: process.argv.includes('--dry-run') }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
