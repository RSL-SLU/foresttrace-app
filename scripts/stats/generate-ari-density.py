#!/usr/bin/env python3
"""
Harvest density grid -> client/public/data/ari_density.json.

Clearcut patches are too small to see when zoomed out, so the map shows cells
shaded by the share of their area harvested. Counted from the same published
ari-ground-truth-v1 COGs as ari_stats.json, on a square Web Mercator lattice
(about 6.5 km on the ground) that the app can merge into larger cells.

  cells: [col, row, [[fmu index, FMU hectares in the cell, {year - 2000: ha}], ...]]

Split by FMU so the map can shade only the selected ones. Cells without any
harvest are kept (empty year map): their area counts when cells are merged. Normally run through  node scripts/stats/refresh-stats.js ari
"""

import argparse
import importlib.util
import json
import os
import ssl
import time
import urllib.request

import certifi
import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.warp import transform_geom

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('ari_stats', os.path.join(HERE, 'generate-ari-stats.py'))
ari = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ari)
OUT = os.path.join(ari.ROOT, 'client', 'public', 'data', 'ari_density.json')
CELL = 10000            # Web Mercator metres


def cells_of(url, fmu):
    with rasterio.open(url) as d:
        a, ha, t = d.read(1), ari.row_hectares(d), d.transform
    with open(os.path.join(ari.ROOT, 'client', 'public', 'data', 'regions', f'{fmu}.json'), encoding='utf-8') as fh:
        gj = json.load(fh)
    feats = gj['features'] if 'features' in gj else [gj]
    inside = geometry_mask([transform_geom('EPSG:4326', 'EPSG:3857', f['geometry']) for f in feats],
                           a.shape, t, invert=True)
    col = np.floor((t.c + (np.arange(a.shape[1]) + 0.5) * t.a) / CELL).astype(int)
    row = np.floor((t.f + (np.arange(a.shape[0]) + 0.5) * t.e) / CELL).astype(int)
    c0, r0 = col.min(), row.min()
    nc = col.max() - c0 + 1
    key = (row[:, None] - r0) * nc + (col[None, :] - c0)
    weight = np.broadcast_to(ha[:, None], a.shape)
    n = (row.max() - r0 + 1) * nc
    area = np.bincount(key[inside], weights=weight[inside], minlength=n)
    cut = a > 0
    out = {int(k): {} for k in np.flatnonzero(area >= 1)}
    for y in np.unique(a[cut]):
        m = a == y
        for k, v in enumerate(np.bincount(key[m], weights=weight[m], minlength=n)):
            if v > 0:
                out.setdefault(int(k), {})[str(int(y) - 2000)] = round(float(v), 1)
    # Harvest pixels on the boundary can fall just outside the mask
    return {(int(k % nc + c0), int(k // nc + r0)): [int(round(max(float(area[k]), sum(v.values())))), v] for k, v in out.items()}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--base', default=os.environ.get('VERCEL_BLOB_BASE_URL'))
    args = ap.parse_args()
    if not args.base:
        ap.error('--base (or VERCEL_BLOB_BASE_URL) is required')
    base = args.base.rstrip('/')
    tls = ssl.create_default_context(cafile=certifi.where())
    with urllib.request.urlopen(f'{base}/cogs/manifest.json?t={int(time.time())}', context=tls) as r:
        manifest = json.load(r)
    fmus = sorted(manifest['static'][ari.PREFIX])
    grid = {}
    for i, fmu in enumerate(fmus):
        key = f'cogs/{ari.PREFIX}/{fmu}.tif'
        for cell, v in cells_of(f'{base}/{key}?version={manifest["versions"].get(key, "")}', fmu).items():
            grid.setdefault(cell, []).append([i, *v])
    out = {'cellMeters': CELL, 'fmus': fmus, 'cells': [[c, r, v] for (c, r), v in sorted(grid.items())]}
    with open(OUT, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, separators=(',', ':'))
        fh.write('\n')
    print(f'wrote {OUT}: {len(grid)} cells, {os.path.getsize(OUT) / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
