#!/usr/bin/env python3
"""
Share of each NISAR alert that was primary forest in 2020 -> primary_<year>.json.

Feeds the "Only in primary forest" option of the Disturbance Alerts panel and
the "Primary forest" line of an alert's details. Run it once per NISAR
release, before uploading the release folder:

  input   gis/parts.geojson and gis/burned_area_completion.geojson of the
          release (NISAR delivery package), and the forest-typology-v1 COGs
          (build-forest-typology-ontario.py): class 1 = primary forest
  output  <release>/primary_<year>.json, next to summary_<year>.json:
            { "source": ..., "minShare": 0.5,
              "parts": { "439_1": 0.62, ... }, "fill": { "F0001": 0.0, ... } }
          share = primary-forest pixels / mapped pixels inside the outline.
          An alert with no mapped pixel (outside the ForTy tiles) is left out.

Usage (geo-env):
  python scripts/data/nisar-primary-forest.py \\
      --gis <package>/gis --typology E:/boreal-canada-mapping/foresttrace_cogs/forest-typology-v1 \\
      --release <package>/foresttrace/upload/cogs/nisar-v1
Then upload the release as usual (upload-cogs.js), which picks the file up.
"""

import argparse
import glob
import json
import os

import numpy as np
import rasterio
from rasterio.mask import mask
from rasterio.warp import transform_geom
from shapely.geometry import box, shape

YEAR = 2026            # the NISAR release year (summary_<year>.json)
TYPOLOGY_YEAR = 2020
PRIMARY = 1


def shares(features, tiles):
    out = {}
    for ft in features:
        g = transform_geom('EPSG:4326', 'EPSG:3857', ft['geometry'])
        gs = shape(g)
        prim = total = 0
        for ds, bounds in tiles:
            if not gs.intersects(bounds):
                continue
            try:
                a, _ = mask(ds, [g], crop=True, all_touched=False, filled=True, nodata=0)
            except ValueError:          # outline smaller than a pixel / no overlap
                continue
            a = a[0]
            total += int((a > 0).sum())
            prim += int((a == PRIMARY).sum())
        if total:
            out[ft['properties']['id']] = round(prim / total, 3)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--gis', required=True, help='the release gis/ folder (parts.geojson, burned_area_completion.geojson)')
    ap.add_argument('--typology', required=True, help='folder with forest-typology-v1 ontario<n>_2020.tif')
    ap.add_argument('--release', required=True, help='the release nisar-v1 folder to write primary_<year>.json into')
    ap.add_argument('--min-share', type=float, default=0.5, help='share the panel option uses (informational)')
    args = ap.parse_args()

    paths = sorted(glob.glob(os.path.join(args.typology, f'ontario*_{TYPOLOGY_YEAR}.tif')))
    if not paths:
        raise SystemExit(f'No ontario*_{TYPOLOGY_YEAR}.tif in {args.typology}')
    tiles = [(ds, box(*ds.bounds)) for ds in (rasterio.open(p) for p in paths)]

    def load(name):
        with open(os.path.join(args.gis, name), encoding='utf-8') as fh:
            return json.load(fh)['features']

    parts, fill = load('parts.geojson'), load('burned_area_completion.geojson')
    res = {
        'source': f'Forest Typology {TYPOLOGY_YEAR} (ForTy v1, CC BY 4.0), class 1 primary forest',
        'minShare': args.min_share,
        'parts': shares(parts, tiles),
        'fill': shares(fill, tiles),
    }
    dst = os.path.join(args.release, f'primary_{YEAR}.json')
    with open(dst, 'w', encoding='utf-8') as fh:
        json.dump(res, fh, separators=(',', ':'))

    for kind, feats in (('parts', parts), ('fill', fill)):
        m = res[kind]
        over = [k for k, v in m.items() if v >= args.min_share]
        ha = {f['properties']['id']: f['properties']['ha'] for f in feats}
        print(f'{kind}: {len(m)}/{len(feats)} scored, {len(over)} at least {args.min_share:.0%} primary '
              f'({sum(ha[k] for k in over):,.0f} ha of {sum(ha.values()):,.0f})')
    print(f'wrote {dst} ({os.path.getsize(dst) / 1e3:.0f} kB)')


if __name__ == '__main__':
    main()
