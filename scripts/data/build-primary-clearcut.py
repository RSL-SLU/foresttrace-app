#!/usr/bin/env python3
"""
Clearcuts in primary forest, per FMU -> primary-clearcut-v1/<fmu>.tif.

The overlap of the clearcut layers with Forest Typology 2020 (ForTy v1,
class 1 primary forest): only pixels cut from 2021 on, in forest that was
primary in 2020. Drawn by the Clearcut Detection layer "Primary forest cut".

  inputs  <cogs>/ari-ground-truth-v1/<fmu>.tif       harvest year (AR_YEAR), uint16
          <cogs>/clearcut-status-v2/<fmu>_<year>.tif  AI detections new that year:
                                                      STATUS, CONFIDENCE, DETECTION_YEAR,
                                                      CONFIRMATION_YEAR (65535 nodata)
          <cogs>/forest-typology-v1/ontario<n>_2020.tif (build-forest-typology-ontario.py)
  output  <cogs>/primary-clearcut-v1/<fmu>.tif, on the FMU's harvest-record grid,
          uint16, 0 = none:
            band 1  harvest-record year (2021+)
            band 2  AI first detection year (2021+)
            band 3  AI STATUS of that detection (1 provisional, 2 / 4 confirmed)
            band 4  AI CONFIDENCE (0-100)
            band 5  AI CONFIRMATION_YEAR
  stats   hectares of primary forest cut per year and source, printed and written
          to <cogs>/primary-clearcut-v1-stats.json (beside the folder, not uploaded)

Only files from 2021 on count, so the yearly AI files are used, not the
accumulated ones (their first window year lumps older detections in).

Usage (geo-env):
  python scripts/data/build-primary-clearcut.py --cogs E:/boreal-canada-mapping/foresttrace_cogs
Then, with your app account:
  node scripts/storage/upload-cogs.js E:/boreal-canada-mapping/foresttrace_cogs/primary-clearcut-v1
"""

import argparse
import glob
import json
import os
import re

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.shutil import copy as rio_copy
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject

PREFIX = 'primary-clearcut-v1'
FIRST_YEAR = 2021        # ForTy shows 2020: only later cuts are primary forest logged
U16_NODATA = 65535
PRIMARY = 1


def on_grid(path, ref, bands, resampling=Resampling.nearest, nodata=0):
    """Read `path` onto the grid of open dataset `ref` (as is if it matches)."""
    with rasterio.open(path) as src:
        if src.crs == ref.crs and src.transform == ref.transform and src.shape == ref.shape:
            return src.read(bands)
        out = np.full((len(bands), ref.height, ref.width), nodata, dtype=src.dtypes[0])
        for i, b in enumerate(bands):
            reproject(rasterio.band(src, b), out[i], dst_transform=ref.transform, dst_crs=ref.crs,
                      resampling=resampling, src_nodata=src.nodata, dst_nodata=nodata)
        return out


def typology_on_grid(tiles, ref):
    """ForTy classes (0 = none) on the grid of `ref`, from every tile that overlaps."""
    cls = np.zeros(ref.shape, dtype=np.uint8)
    for t in tiles:
        with rasterio.open(t) as src, WarpedVRT(src, crs=ref.crs, transform=ref.transform,
                                                 width=ref.width, height=ref.height,
                                                 resampling=Resampling.nearest, nodata=0) as v:
            a = v.read(1)
        cls = np.where(cls == 0, a, cls)
    return cls


def build(fmu, cogs, tiles, out_dir):
    ari_path = os.path.join(cogs, 'ari-ground-truth-v1', f'{fmu}.tif')
    with rasterio.open(ari_path) as ref:
        profile = ref.profile
        ari = ref.read(1)
        pf = typology_on_grid(tiles, ref) == PRIMARY
        px_ha = abs(ref.transform.a * ref.transform.e) / 1e4

        # the ARI grid is Web Mercator: area per pixel shrinks with cos(lat)^2
        from rasterio.warp import transform as tr
        cy = ref.bounds.bottom + (ref.bounds.top - ref.bounds.bottom) / 2
        _, (lat,) = tr(ref.crs, 'EPSG:4326', [ref.bounds.left], [cy])
        px_ha *= np.cos(np.radians(lat)) ** 2

        out = np.zeros((5, ref.height, ref.width), dtype=np.uint16)
        out[0] = np.where(pf & (ari >= FIRST_YEAR), ari, 0)

        ai_files = []
        for p in glob.glob(os.path.join(cogs, 'clearcut-status-v2', f'{fmu}_*.tif')):
            y = int(re.search(r'_(\d{4})\.tif$', p).group(1))
            if y >= FIRST_YEAR:
                ai_files.append((y, p))
        for _, p in sorted(ai_files):
            s, c, dy, cy_ = on_grid(p, ref, [1, 2, 3, 4], nodata=U16_NODATA)
            new = pf & (out[1] == 0) & np.isin(s, (1, 2, 4)) & (dy >= FIRST_YEAR) & (dy != U16_NODATA)
            out[1][new] = dy[new]
            out[2][new] = s[new]
            out[3][new] = np.minimum(c[new], 100)
            out[4][new] = np.where(cy_[new] == U16_NODATA, 0, cy_[new])

    dst = os.path.join(out_dir, f'{fmu}.tif')
    tmp = dst + '.tmp.tif'
    profile.update(count=5, dtype='uint16', nodata=0, compress='deflate', tiled=True,
                   blockxsize=512, blockysize=512, driver='GTiff')
    with rasterio.open(tmp, 'w', **profile) as o:
        o.write(out)
        for i, d in enumerate(['HARVEST_RECORD_YEAR', 'AI_DETECTION_YEAR', 'AI_STATUS',
                               'AI_CONFIDENCE', 'AI_CONFIRMATION_YEAR'], 1):
            o.set_band_description(i, d)
    rio_copy(tmp, dst, driver='COG', compress='DEFLATE', blocksize=512, overview_resampling='nearest')
    os.remove(tmp)

    def per_year(a):
        ys, n = np.unique(a[a > 0], return_counts=True)
        return {int(y): round(float(k * px_ha), 1) for y, k in zip(ys, n)}

    stats = {
        'primaryForestHa': round(float(pf.sum()) * px_ha),
        'harvestRecordHa': per_year(out[0]),
        'aiHa': per_year(out[1]),
        'aiYears': [y for y, _ in sorted(ai_files)],
    }
    return dst, stats


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--cogs', required=True, help='folder holding ari-ground-truth-v1/, clearcut-status-v2/, forest-typology-v1/')
    ap.add_argument('--fmus', nargs='*', help='only these FMUs (default: every harvest-record file)')
    args = ap.parse_args()

    tiles = sorted(glob.glob(os.path.join(args.cogs, 'forest-typology-v1', 'ontario*_2020.tif')))
    if not tiles:
        raise SystemExit('No forest-typology-v1/ontario*_2020.tif: run build-forest-typology-ontario.py first')
    fmus = args.fmus or sorted(os.path.basename(p)[:-4]
                               for p in glob.glob(os.path.join(args.cogs, 'ari-ground-truth-v1', '*.tif')))
    out_dir = os.path.join(args.cogs, PREFIX)
    os.makedirs(out_dir, exist_ok=True)

    all_stats = {}
    for fmu in fmus:
        dst, s = build(fmu, args.cogs, tiles, out_dir)
        all_stats[fmu] = s
        rec = sum(s['harvestRecordHa'].values())
        ai = sum(s['aiHa'].values())
        print(f'ok   {PREFIX}/{fmu}.tif  {os.path.getsize(dst) / 1e6:.1f} MB  primary forest {s["primaryForestHa"]:,} ha; '
              f'cut since {FIRST_YEAR}: records {rec:,.0f} ha {s["harvestRecordHa"]}, AI {ai:,.0f} ha {s["aiHa"]}'
              f'{"" if s["aiYears"] else " (no AI files)"}')
    with open(os.path.join(args.cogs, f'{PREFIX}-stats.json'), 'w', encoding='utf-8') as fh:
        json.dump(all_stats, fh, indent=1)


if __name__ == '__main__':
    main()
