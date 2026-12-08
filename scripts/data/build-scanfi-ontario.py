#!/usr/bin/env python3
"""
SCANFI v2 above-ground biomass for all of Ontario -> scanfi-ontario-v2 COGs.

One single-band file per snapshot, cut to the province, instead of the
six-band per-FMU files in scanfi-v1 (biomass and age for three years in every
pixel, so drawing one snapshot downloaded all six bands). The map draws these
wherever it is, whatever FMUs are selected.

  input   NRCan SCANFI v2  SCANFI_att_biomass_<year>_v2_20260119.tif  (int16 t/ha,
          nodata -32768, 30 m, Canada Lambert). Read from --src if the file is
          there; otherwise Ontario's tiles are downloaded from NRCan into --src
          first (about a third of each 6.8 GB national file; every request is
          checked and retried, and an interrupted download resumes).
  output  <out>/scanfi-ontario-v2/<tile>_<year>.tif
          uint8 t/ha, 255 = nodata, values above 254 stored as 254;
          EPSG:3857, 512 px blocks, deflate + horizontal predictor, average
          overviews (biomass is continuous, unlike the class rasters).

Vercel Blob does not cache files over 512 MB, which would make every read a
billed origin fetch, so a file that comes out larger is split into a grid of
tiles (--split 2 -> ontario1..ontario4) and the run says so.

Boundary: scripts/data/ontario-boundary.geojson (Natural Earth 10 m admin-1,
public domain; about 1 km precision along shores and borders).

Usage (geo-env):
  python scripts/data/build-scanfi-ontario.py --src D:/scanfi --out D:/foresttrace_cogs
  python scripts/data/build-scanfi-ontario.py --src D:/scanfi --out D:/foresttrace_cogs --years 2025 --split 2
Then, as an admin with the Blob token:
  node scripts/storage/upload-cogs-vercel.js <out>/scanfi-ontario-v2 cogs/scanfi-ontario-v2
"""

import argparse
import http.client
import json
import os
import ssl
import struct
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import certifi

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.shutil import copy as rio_copy
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds, transform_geom
from rasterio.windows import Window, from_bounds

HERE = os.path.dirname(os.path.abspath(__file__))
PREFIX = 'scanfi-ontario-v2'
YEARS = [2015, 2020, 2025]
NRCAN = 'https://ftp.maps.canada.ca/pub/nrcan_rncan/Forests_Foret/SCANFI/v2'
NAME = 'SCANFI_att_biomass_{year}_v2_20260119.tif'
# Same pixel size as the per-FMU products (about 30 m on the ground in the boreal)
RES = 46.334252
NODATA = 255
CHUNK_ROWS = 512
BLOB_CACHE_LIMIT = 512e6


def log(msg):
    print(f'[{time.strftime("%H:%M:%S")}] {msg}', flush=True)


def ontario():
    with open(os.path.join(HERE, 'ontario-boundary.geojson'), encoding='utf-8') as fh:
        g = json.load(fh)['geometry']
    return transform_geom('EPSG:4326', 'EPSG:3857', g)




def _get(url, start, end, tls):
    """Bytes [start, end] of url, checked for length and retried: NRCan's server
    sometimes cuts a response short, which GDAL's own reader does not retry."""
    for attempt in range(1, 9):
        try:
            req = urllib.request.Request(url, headers={'Range': f'bytes={start}-{end}'})
            with urllib.request.urlopen(req, context=tls, timeout=120) as r:
                data = r.read()
            if len(data) == end - start + 1:
                return data
            err = f'got {len(data)} of {end - start + 1} bytes'
        except (OSError, http.client.HTTPException) as e:
            err = str(e)
        if attempt == 8:
            raise IOError(f'{url} bytes {start}-{end}: {err}')
        time.sleep(3 * attempt)


def source(src_dir, year, bounds_3857):
    """A local copy of the national file holding only its header and Ontario's
    tiles (the rest left empty), downloading what is missing.

    The national files are 6.8 GB; Ontario's tiles are about a third of that.
    The copy keeps the original layout, so GDAL reads it like the real file."""
    local = os.path.join(src_dir, NAME.format(year=year))
    if os.path.exists(local):
        return local
    url = f'{NRCAN}/{NAME.format(year=year)}'
    tls = ssl.create_default_context(cafile=certifi.where())
    part, done_file = local + '.part', local + '.done'
    with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), context=tls) as r:
        total = int(r.headers['Content-Length'])
    head = _get(url, 0, 65535, tls)
    assert head[:4] == b'II+\x00', 'expected a little-endian BigTIFF'
    ifd = struct.unpack('<Q', head[8:16])[0]
    tags = {}
    for k in range(struct.unpack('<Q', head[ifd:ifd + 8])[0]):
        tag, typ, cnt, val = struct.unpack('<HHQQ', head[ifd + 8 + 20 * k: ifd + 28 + 20 * k])
        tags[tag] = (typ, cnt, val)
    (_, n, off_at), (bc_typ, _, bc_at) = tags[324], tags[325]
    # Every tag value stored outside the directory (tile tables, georeferencing)
    size = {1: 1, 2: 1, 3: 2, 4: 4, 12: 8, 16: 8}
    header_end = max(v + c * size.get(t, 8) for t, c, v in tags.values() if c * size.get(t, 8) > 8) - 1
    header = _get(url, 0, header_end, tls)
    offsets = np.frombuffer(header, '<u8', n, off_at)
    counts = np.frombuffer(header, '<u4' if bc_typ == 4 else '<u8', n, bc_at).astype(np.int64)
    if not os.path.exists(part):
        with open(part, 'wb') as fh:
            fh.truncate(total)
            fh.seek(0)
            fh.write(header)
    with rasterio.open(part) as d:
        # Every source pixel the output rectangle can draw from, plus a margin
        l, b, r, t = transform_bounds('EPSG:3857', d.crs, *bounds_3857, densify_pts=101)
        pad = 10 * d.res[0]
        win = from_bounds(l - pad, b - pad, r + pad, t + pad, d.transform).round_offsets().round_lengths()
        win = win.intersection(Window(0, 0, d.width, d.height))
        per_row = -(-d.width // 256)
    tx0, tx1 = int(win.col_off) // 256, (int(win.col_off + win.width) - 1) // 256
    ty0, ty1 = int(win.row_off) // 256, (int(win.row_off + win.height) - 1) // 256
    idx = np.array([ty * per_row + tx for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)])
    idx = idx[counts[idx] > 0]
    order = np.argsort(offsets[idx])
    starts, ends = offsets[idx][order].astype(np.int64), (offsets[idx] + counts[idx])[order].astype(np.int64)
    # Neighbouring tiles in one request, up to 8 MB
    runs, a, b = [], starts[0], ends[0]
    for s0, e0 in zip(starts[1:], ends[1:]):
        if s0 - b < 65536 and e0 - a < 8 << 20:
            b = max(b, e0)
        else:
            runs.append((a, b)); a, b = s0, e0
    runs.append((a, b))
    done = set(open(done_file).read().split()) if os.path.exists(done_file) else set()
    todo = [r for r in runs if str(r[0]) not in done]
    log(f'{year}: {len(idx)} tiles in {len(runs)} requests, {sum(e - s for s, e in runs) / 1e9:.2f} GB; {len(todo)} to fetch')
    lock = threading.Lock()
    with open(part, 'r+b') as fh, open(done_file, 'a') as df, ThreadPoolExecutor(8) as pool:
        def fetch(run):
            data = _get(url, int(run[0]), int(run[1]) - 1, tls)
            with lock:
                fh.seek(int(run[0])); fh.write(data)
                df.write(f'{run[0]}\n')
                df.flush()
        for k, _ in enumerate(pool.map(fetch, todo), 1):
            if k % 50 == 0 or k == len(todo):
                log(f'  {year}: {k}/{len(todo)} requests')
    os.replace(part, local)
    os.remove(done_file)
    return local


def build(src_path, geom, dst, bounds):
    """Warp src onto the 3857 grid over `bounds`, clip to geom, write a uint8 COG."""
    left, bottom, right, top = bounds
    width = int(round((right - left) / RES))
    height = int(round((top - bottom) / RES))
    transform = from_origin(left, top, RES, RES)
    profile = {
        'driver': 'GTiff', 'width': width, 'height': height, 'count': 1, 'dtype': 'uint8',
        'nodata': NODATA, 'crs': 'EPSG:3857', 'transform': transform,
        'tiled': True, 'blockxsize': 512, 'blockysize': 512, 'compress': 'deflate', 'BIGTIFF': 'YES',
    }
    with rasterio.open(src_path) as src, \
            WarpedVRT(src, crs='EPSG:3857', transform=transform, width=width, height=height,
                      resampling=Resampling.nearest, src_nodata=src.nodata, nodata=-32768,
                      dtype='int16') as vrt, \
            tempfile.TemporaryDirectory(dir=os.path.dirname(dst)) as tmpdir:
        tmp = os.path.join(tmpdir, 'warped.tif')
        with rasterio.open(tmp, 'w', **profile) as out:
            for row in range(0, height, CHUNK_ROWS):
                win = Window(0, row, width, min(CHUNK_ROWS, height - row))
                v = vrt.read(1, window=win)
                inside = geometry_mask([geom], out_shape=v.shape, transform=vrt.window_transform(win), invert=True)
                ok = inside & (v != -32768) & (v >= 0)
                out.write(np.where(ok, np.minimum(v, NODATA - 1), NODATA).astype('uint8'), 1, window=win)
                if row % (CHUNK_ROWS * 20) == 0:
                    log(f'  {os.path.basename(dst)}: row {row}/{height}')
        rio_copy(tmp, dst, driver='COG', compress='DEFLATE', predictor=2, level=9, blocksize=512,
                 overview_resampling='average', bigtiff='IF_SAFER', num_threads='ALL_CPUS')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', required=True, help='folder for the NRCan SCANFI v2 biomass files (downloaded there if missing)')
    ap.add_argument('--out', required=True, help='output root; files go in <out>/scanfi-ontario-v2/')
    ap.add_argument('--years', type=int, nargs='*', default=YEARS)
    ap.add_argument('--split', type=int, default=1, help='N: cut the province into N x N tiles')
    ap.add_argument('--overwrite', action='store_true')
    args = ap.parse_args()

    geom = ontario()
    xs = [p[0] for poly in geom['coordinates'] for ring in poly for p in ring]
    ys = [p[1] for poly in geom['coordinates'] for ring in poly for p in ring]
    # Snap to the pixel grid so every year (and every tile) lines up
    left, right = np.floor(min(xs) / RES) * RES, np.ceil(max(xs) / RES) * RES
    bottom, top = np.floor(min(ys) / RES) * RES, np.ceil(max(ys) / RES) * RES
    n = args.split
    cols = np.round(np.linspace(0, (right - left) / RES, n + 1)) * RES + left
    rows = np.round(np.linspace(0, (top - bottom) / RES, n + 1)) * RES + bottom
    out_dir = os.path.join(args.out, PREFIX)
    os.makedirs(out_dir, exist_ok=True)

    os.makedirs(args.src, exist_ok=True)
    for year in args.years:
        src = source(args.src, year, (left, bottom, right, top))
        for i in range(n):
            for j in range(n):
                tile = 'ontario' if n == 1 else f'ontario{i * n + j + 1}'
                dst = os.path.join(out_dir, f'{tile}_{year}.tif')
                if os.path.exists(dst) and not args.overwrite:
                    log(f'skip (exists) {dst}')
                    continue
                t0 = time.time()
                build(src, geom, dst, (cols[j], rows[n - 1 - i], cols[j + 1], rows[n - i]))
                size = os.path.getsize(dst)
                log(f'ok   {PREFIX}/{os.path.basename(dst)}  {size / 1e6:.0f} MB  {time.time() - t0:.0f}s')
                if size > BLOB_CACHE_LIMIT:
                    log(f'warn: over {BLOB_CACHE_LIMIT / 1e6:.0f} MB, Vercel Blob will not cache it: re-run with --split {n + 1}')


if __name__ == '__main__':
    main()
