#!/usr/bin/env python3
"""
SCANFI v2 above-ground biomass for all of Ontario -> scanfi-ontario-v2 COGs.

One single-band file per snapshot, cut to the province, instead of the
six-band per-FMU files in scanfi-v1 (biomass and age for three years in every
pixel, so drawing one snapshot downloaded all six bands). The map draws these
wherever it is, whatever FMUs are selected.

  input   NRCan SCANFI v2  SCANFI_att_biomass_<year>_v2_20260119.tif  (int16 t/ha,
          nodata -32768, 30 m, Canada Lambert). Read from --src if the file is
          there; otherwise Ontario's part is downloaded from NRCan into --src
          first (the national files are 6.8 GB each; only Ontario's blocks are
          fetched, in strips that are retried when the server drops a read,
          and an interrupted download resumes where it stopped).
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
import json
import os
import tempfile
import time

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.shutil import copy as rio_copy
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_geom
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


# Ontario in the source's Canada Lambert grid, with a margin
LAMBERT_BOUNDS = (-13000, 5859000, 1621000, 7468000)
STRIP_ROWS = 1024


def source(src_dir, year):
    """Local path of Ontario's part of the national file, downloading it if needed."""
    local = os.path.join(src_dir, NAME.format(year=year))
    if os.path.exists(local):
        return local
    os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
    os.environ.setdefault('GDAL_HTTP_MAX_RETRY', '8')
    os.environ.setdefault('GDAL_HTTP_RETRY_DELAY', '5')
    url = f'/vsicurl/{NRCAN}/{NAME.format(year=year)}'
    part, done_file = local + '.part', local + '.rows'
    with rasterio.open(url) as remote:
        win = from_bounds(*LAMBERT_BOUNDS, remote.transform).round_offsets().round_lengths()
        win = win.intersection(Window(0, 0, remote.width, remote.height))
        profile = remote.profile.copy()
        profile.update(width=int(win.width), height=int(win.height), transform=remote.window_transform(win),
                       driver='GTiff', tiled=True, blockxsize=256, blockysize=256, compress='deflate',
                       predictor=2, BIGTIFF='YES')
    done = int(open(done_file).read()) if os.path.exists(part) and os.path.exists(done_file) else 0
    with rasterio.open(part, 'r+' if done else 'w', **({} if done else profile)) as out:
        for row in range(done, int(win.height), STRIP_ROWS):
            rows = min(STRIP_ROWS, int(win.height) - row)
            strip = Window(win.col_off, win.row_off + row, win.width, rows)
            for attempt in range(1, 11):
                try:
                    with rasterio.open(url) as remote:   # a fresh handle: no half-read block cached
                        data = remote.read(1, window=strip)
                    break
                except rasterio.errors.RasterioIOError as err:
                    if attempt == 10:
                        raise
                    log(f'  {year} rows {row}+: {err}; retry {attempt}')
                    time.sleep(10 * attempt)
            out.write(data, 1, window=Window(0, row, int(win.width), rows))
            with open(done_file, 'w') as fh:
                fh.write(str(row + rows))
            log(f'  downloaded {year}: {row + rows}/{int(win.height)} rows')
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
        src = source(args.src, year)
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
