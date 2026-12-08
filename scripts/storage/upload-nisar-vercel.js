#!/usr/bin/env node
/**
 * Upload one release of the NISAR Radar Alerts module (cogs/nisar-v1/) to
 * Vercel Blob: the per-FMU COGs plus the files the panel reads (PMTiles
 * outlines, summary JSON, evidence JSON, image chips) in sub-folders, which
 * upload-cogs-vercel.js does not handle (it is flat and .tif/.json only).
 *
 * Usage:
 *   node scripts/storage/upload-nisar-vercel.js <local nisar-v1 folder> [--dry-run] [--force]
 *
 * Example (the folder comes from the NISAR delivery package, upload/cogs/nisar-v1):
 *   node scripts/storage/upload-nisar-vercel.js ../foresttrace_nisar_v1_0/foresttrace/upload/cogs/nisar-v1 --dry-run
 *
 * Re-runnable: files already on Blob with the same size are skipped, so an
 * interrupted run resumes where it stopped. Use --force for a new release (a
 * file can change and keep its size). summary_<year>.json and
 * areas_<year>.pmtiles go last, so the panel never lists a part whose evidence
 * is not uploaded yet. The COG manifest is re-indexed at the end.
 *
 * Credentials:
 *   Reads BLOB_READ_WRITE_TOKEN from .env.vercel or .env in the project root.
 *   It writes to whichever Blob store that token belongs to: check it is the
 *   production store first. The usual route is your app account instead:
 *     node scripts/storage/upload-cogs.js <nisar-v1 folder> --overwrite --concurrency 12
 */

const path = require('path');
// Repo root: this file lives in scripts/<group>/.
const ROOT = path.resolve(__dirname, '..', '..');
try { require('dotenv').config({ path: path.join(ROOT, '.env.vercel') }); } catch (_) {}
try { require('dotenv').config({ path: path.join(ROOT, '.env') }); } catch (_) {}

const fs = require('fs');
const { put, list } = require('@vercel/blob');
const { rebuildManifestVercel } = require('./generate-cog-manifest-vercel');

const PREFIX = 'cogs/nisar-v1';

const CONTENT_TYPES = {
  '.tif': 'image/tiff',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.pmtiles': 'application/octet-stream',
};

// Releases overwrite files in place (same names every two weeks): keep the
// cache short so a new release shows within minutes.
const CACHE_MAX_AGE = 300;
const CONCURRENCY = 16;
const RETRIES = 3;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const [localFolder] = args.filter((a) => !a.startsWith('--'));

function walk(abs) {
  const stat = fs.statSync(abs);
  if (stat.isFile()) return [{ abs, size: stat.size }];
  return fs.readdirSync(abs).flatMap((name) => walk(path.join(abs, name)));
}

async function listExisting(token) {
  const existing = new Map();
  let cursor;
  do {
    const res = await list({ prefix: `${PREFIX}/`, cursor, limit: 1000, token });
    res.blobs.forEach((b) => existing.set(b.pathname, b.size));
    cursor = res.hasMore ? res.cursor : undefined;
  } while (cursor);
  return existing;
}

async function uploadFile(abs, key, token) {
  const ext = path.extname(abs).toLowerCase();
  for (let attempt = 1; ; attempt++) {
    try {
      return await put(key, fs.readFileSync(abs), {
        access: 'public',
        token,
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: CONTENT_TYPES[ext] || 'application/octet-stream',
        cacheControlMaxAge: CACHE_MAX_AGE,
      });
    } catch (err) {
      if (attempt >= RETRIES) throw err;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

async function runPool(items, token) {
  let next = 0;
  let done = 0;
  let failed = 0;
  const start = Date.now();
  async function worker() {
    while (next < items.length) {
      const f = items[next++];
      try {
        await uploadFile(f.abs, f.key, token);
      } catch (err) {
        failed++;
        console.error(`  FAIL ${f.key}: ${err.message}`);
      }
      done++;
      if (done % 1000 === 0 || done === items.length) {
        console.log(`  ${done}/${items.length} (${((Date.now() - start) / 1000).toFixed(0)}s)`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return failed;
}

(async () => {
  if (!localFolder) {
    console.error('Usage: node scripts/storage/upload-nisar-vercel.js <local nisar-v1 folder> [--dry-run] [--force]');
    process.exit(1);
  }
  const localAbs = path.resolve(localFolder);
  if (!fs.existsSync(path.join(localAbs, 'summary_2026.json'))) {
    console.error(`Not a nisar-v1 release folder (no summary_2026.json): ${localAbs}`);
    process.exit(1);
  }
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    console.error('Missing BLOB_READ_WRITE_TOKEN. Copy .env.vercel.example to .env.vercel and set your token.');
    process.exit(1);
  }

  const files = walk(localAbs)
    .filter((f) => CONTENT_TYPES[path.extname(f.abs).toLowerCase()])
    .map((f) => ({ ...f, key: `${PREFIX}/${path.relative(localAbs, f.abs).split(path.sep).join('/')}` }));
  const existing = force ? new Map() : await listExisting(token);
  const pending = files.filter((f) => existing.get(f.key) !== f.size);
  const isIndex = (f) => /^(summary_\d{4}\.json|areas_\d{4}\.pmtiles)$/.test(path.basename(f.key))
    && path.dirname(f.key) === PREFIX;
  const first = pending.filter((f) => !isIndex(f));
  const last = pending.filter(isIndex);
  const bytes = pending.reduce((sum, f) => sum + f.size, 0);
  console.log(`${files.length} local file(s); ${files.length - pending.length} already on Blob; `
    + `${pending.length} to upload (${(bytes / 1e6).toFixed(1)} MB) -> ${PREFIX}/`);
  if (dryRun || pending.length === 0) return;

  let failed = await runPool(first, token);
  if (failed > 0) {
    console.error(`${failed} file(s) failed; summary and PMTiles not uploaded. Re-run the same command.`);
    process.exit(1);
  }
  failed = await runPool(last, token);
  if (failed > 0) {
    console.error('Index files failed. Re-run the same command.');
    process.exit(1);
  }

  console.log('Re-indexing COG manifest on Vercel Blob...');
  await rebuildManifestVercel({ token, quiet: true });
  console.log('  ok  cogs/manifest.json updated.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
