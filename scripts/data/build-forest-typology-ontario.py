#!/usr/bin/env python3
"""
Forest Typology 2020 (ForTy v1) for all of Ontario -> forest-typology-v1 COGs.

ForTy (Neumann et al., Google DeepMind / WRI / IIASA; CC BY 4.0;
https://doi.org/10.25452/figshare.plus.32288616) gives, at 10 m for 2020, the
probability of six classes aligned with FAO FRA / EUDR definitions. The app
needs only "which class is this pixel", so this keeps the most likely class:

  input   raster_<UTM zone><band>.zip archives from Figshare (zone 15-18,
          bands T U V cover Ontario), read in place (no unzipping). Each tile:
          5 bands uint8 0-250 (probability x 250), 255 = nodata; class 6
          "Other land" = 250 - sum(bands). Tiles are stored south-up.
  step 1  every tile that touches Ontario, read at 30 m (its overviews,
          average) -> argmax class -> a small north-up class GeoTIFF in
          <work>/classes/<zone>/ (UTM). Resumable: done tiles are skipped.
  step 2  gdalwarp of all of them onto the SCANFI grid (EPSG:3857, 46.334252 m,
          about 30 m on the ground), cut to the Ontario outline, split in
          2 x 2 tiles -> COG with nearest-neighbour overviews (it's classes).
  output  <out>/forest-typology-v1/ontario<n>_2020.tif, uint8:
          0 nodata / outside Ontario, 1 primary forest, 2 naturally
          regenerating forest, 3 planted forest, 4 plantation forest,
          5 tree crops and agroforestry, 6 other land

The year is 2020, the product's baseline: a forest cut before 2020 is not
primary forest in it. "Primary forest is being logged" is therefore read from
clearcuts and alerts after 2020 that fall in class 1.

Usage (geo-env):
  python scripts/data/build-forest-typology-ontario.py --src E:/boreal-canada-mapping/forest-typology --work D:/forty_work --out D:/foresttrace_cogs
Then, with your app account:
  node scripts/storage/upload-cogs.js D:/foresttrace_cogs/forest-typology-v1
"""

import argparse
import glob
import json
import os
import subprocess
import time
import zipfile

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.shutil import copy as rio_copy
from rasterio.transform import Affine
from rasterio.warp import transform_bounds

HERE = os.path.dirname(os.path.abspath(__file__))
PREFIX = 'forest-typology-v1'
YEAR = 2020
RES = 46.334252          # the SCANFI grid (build-scanfi-ontario.py)
STEP1_RES = 30.0         # class tiles, metres in UTM
NODATA = 0
BLOB_CACHE_LIMIT = 512e6
CLASSES = ['primary', 'naturally regenerating', 'planted', 'plantation', 'tree crops / agroforestry', 'other land']


def log(msg):
    print(f'[{time.strftime("%H:%M:%S")}] {msg}', flush=True)


def ontario_4326():
    with open(os.path.join(HERE, 'ontario-boundary.geojson'), encoding='utf-8') as fh:
        return json.load(fh)['geometry']


def touches(bounds_4326, geom):
    """Bounding box of a tile against the Ontario outline (shapely if present, else bbox)."""
    try:
        from shapely.geometry import box, shape
        if not hasattr(touches, 'shape'):
            touches.shape = shape(geom).buffer(0.05)
        return touches.shape.intersects(box(*bounds_4326))
    except ImportError:
        xs = [p[0] for poly in geom['coordinates'] for ring in poly for p in ring]
        ys = [p[1] for poly in geom['coordinates'] for ring in poly for p in ring]
        w, s, e, n = bounds_4326
        return not (e < min(xs) or w > max(xs) or n < min(ys) or s > max(ys))


def classify(path, dst):
    """One ForTy tile -> north-up uint8 class GeoTIFF at STEP1_RES."""
    with rasterio.open(path) as src:
        f = max(1, int(round(STEP1_RES / abs(src.transform.a))))
        h, w = max(1, src.height // f), max(1, src.width // f)
        a = src.read(out_shape=(5, h, w), resampling=Resampling.average)
        t = src.transform * Affine.scale(src.width / w, src.height / h)
        crs = src.crs
    nodata = (a == 255).any(0)
    other = np.clip(250 - a.astype(np.int16).sum(0), 0, 250).astype(np.uint8)
    cls = (np.concatenate([a, other[None]], 0).argmax(0) + 1).astype(np.uint8)
    cls[nodata] = NODATA
    if t.e > 0:                 # south-up -> north-up (gdalbuildvrt refuses south-up)
        cls = cls[::-1]
        t = Affine(t.a, t.b, t.c, t.d, -t.e, t.f + t.e * h)
    with rasterio.open(dst, 'w', driver='GTiff', width=w, height=h, count=1, dtype='uint8', crs=crs,
                       transform=t, nodata=NODATA, compress='deflate', tiled=True) as out:
        out.write(cls, 1)


def step1(src_dir, work, geom):
    """Class tiles per UTM zone; returns {zone: [paths]}."""
    by_zone = {}
    zips = sorted(glob.glob(os.path.join(src_dir, 'raster_*.zip')))
    if not zips:
        raise SystemExit(f'No raster_*.zip in {src_dir}')
    for z in zips:
        cell = os.path.basename(z)[len('raster_'):-len('.zip')]      # e.g. 15U
        zone = cell[:-1]
        out_dir = os.path.join(work, 'classes', cell)
        os.makedirs(out_dir, exist_ok=True)
        names = [n for n in zipfile.ZipFile(z).namelist() if n.endswith('.tif')]
        made = skipped = outside = 0
        t0 = time.time()
        for name in names:
            dst = os.path.join(out_dir, name)
            if os.path.exists(dst):
                by_zone.setdefault(zone, []).append(dst)
                skipped += 1
                continue
            path = f'/vsizip/{z}/{name}'
            with rasterio.open(path) as src:
                b = src.bounds
                w4 = transform_bounds(src.crs, 'EPSG:4326', min(b.left, b.right), min(b.bottom, b.top),
                                      max(b.left, b.right), max(b.bottom, b.top))
            if not touches(w4, geom):
                outside += 1
                continue
            classify(path, dst + '.part')
            os.replace(dst + '.part', dst)
            by_zone.setdefault(zone, []).append(dst)
            made += 1
        log(f'{cell}: {made} classified, {skipped} already done, {outside} outside Ontario ({time.time() - t0:.0f}s)')
    return by_zone


def step2(by_zone, work, out_dir, split, overwrite):
    """Zone VRTs -> gdalwarp to the SCANFI grid, per output tile, then COG."""
    vrts = []
    for zone, paths in sorted(by_zone.items()):
        lst = os.path.join(work, f'zone{zone}.txt')
        with open(lst, 'w') as fh:
            fh.write('\n'.join(paths))
        vrt = os.path.join(work, f'zone{zone}.vrt')
        subprocess.run(['gdalbuildvrt', '-q', '-overwrite', '-srcnodata', '0', '-vrtnodata', '0',
                        '-input_file_list', lst, vrt], check=True)
        vrts.append(vrt)

    geom = ontario_4326()
    from rasterio.warp import transform_geom
    g3857 = transform_geom('EPSG:4326', 'EPSG:3857', geom)
    xs = [p[0] for poly in g3857['coordinates'] for ring in poly for p in ring]
    ys = [p[1] for poly in g3857['coordinates'] for ring in poly for p in ring]
    left, right = np.floor(min(xs) / RES) * RES, np.ceil(max(xs) / RES) * RES
    bottom, top = np.floor(min(ys) / RES) * RES, np.ceil(max(ys) / RES) * RES
    n = split
    cols = np.round(np.linspace(0, (right - left) / RES, n + 1)) * RES + left
    rows = np.round(np.linspace(0, (top - bottom) / RES, n + 1)) * RES + bottom
    cutline = os.path.join(HERE, 'ontario-boundary.geojson')

    for i in range(n):
        for j in range(n):
            tile = 'ontario' if n == 1 else f'ontario{i * n + j + 1}'
            dst = os.path.join(out_dir, f'{tile}_{YEAR}.tif')
            if os.path.exists(dst) and not overwrite:
                log(f'skip (exists) {dst}')
                continue
            t0 = time.time()
            te = [cols[j], rows[n - 1 - i], cols[j + 1], rows[n - i]]
            tmp = os.path.join(work, f'{tile}_warped.tif')
            subprocess.run([
                'gdalwarp', '-q', '-overwrite', '-t_srs', 'EPSG:3857', '-tr', str(RES), str(RES),
                '-te', *[f'{v:.6f}' for v in te], '-r', 'near', '-srcnodata', '0', '-dstnodata', '0',
                '-cutline', cutline, '-wo', 'NUM_THREADS=ALL_CPUS', '-multi', '-wm', '2048',
                '-co', 'TILED=YES', '-co', 'COMPRESS=DEFLATE', '-co', 'BIGTIFF=YES', *vrts, tmp,
            ], check=True)
            rio_copy(tmp, dst, driver='COG', compress='DEFLATE', level=9, blocksize=512,
                     overview_resampling='nearest', bigtiff='IF_SAFER', num_threads='ALL_CPUS')
            os.remove(tmp)
            size = os.path.getsize(dst)
            with rasterio.open(dst) as ds:
                ov = ds.read(1, out_shape=(ds.height // 16, ds.width // 16), resampling=Resampling.nearest)
            counts = np.bincount(ov.ravel(), minlength=7)[1:]
            shares = ', '.join(f'{c} {100 * k / max(1, counts.sum()):.0f}%' for c, k in zip(CLASSES, counts))
            log(f'ok   {PREFIX}/{os.path.basename(dst)}  {size / 1e6:.0f} MB  {time.time() - t0:.0f}s  ({shares})')
            if size > BLOB_CACHE_LIMIT:
                log(f'warn: over {BLOB_CACHE_LIMIT / 1e6:.0f} MB, Vercel Blob will not cache it: re-run with --split {n + 1}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', required=True, help='folder with the raster_<cell>.zip archives')
    ap.add_argument('--work', required=True, help='scratch folder for the class tiles (resumable)')
    ap.add_argument('--out', required=True, help='output root; files go in <out>/forest-typology-v1/')
    ap.add_argument('--split', type=int, default=2, help='N: cut the province into N x N tiles (default 2)')
    ap.add_argument('--overwrite', action='store_true')
    args = ap.parse_args()

    os.makedirs(args.work, exist_ok=True)
    out_dir = os.path.join(args.out, PREFIX)
    os.makedirs(out_dir, exist_ok=True)
    by_zone = step1(args.src, args.work, ontario_4326())
    for zone in ('15', '16', '17', '18'):
        if zone not in by_zone:
            log(f'note: no tiles from UTM zone {zone}; the part of Ontario in it stays empty')
    step2(by_zone, args.work, out_dir, args.split, args.overwrite)


if __name__ == '__main__':
    main()
