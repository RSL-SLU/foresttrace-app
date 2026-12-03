#!/usr/bin/env python3
"""
Harvested hectares per FMU and AR year -> client/public/data/ari_stats.json.

Counts the published ari-ground-truth-v1 COGs, the rasters the map draws, so the
panel's figures and the map agree. Areas are stored per harvest year; the app
sums them into its accumulated window (ARI_WINDOW_YEARS in borealLayers.js), so
changing the window needs no new stats. Where a stand was cut twice only the
latest year counts, as on the map.

Usage (needs rasterio):
  python scripts/stats/generate-ari-stats.py --base https://<id>.public.blob.vercel-storage.com
  python scripts/stats/generate-ari-stats.py --region dryden --dry-run
--base defaults to VERCEL_BLOB_BASE_URL. Normally run through
  node scripts/stats/refresh-stats.js ari
"""

import argparse
import json
import os
import ssl
import time
import urllib.request

import certifi
import numpy as np
import rasterio

PREFIX = 'ari-ground-truth-v1'
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'client', 'public', 'data', 'ari_stats.json')
A = 6378137.0
E2 = 0.00669437999014


def row_hectares(d):
    """Ground area of one pixel in each row of an EPSG:3857 raster (WGS84 ellipsoid)."""
    y = d.transform.f + (np.arange(d.height) + 0.5) * d.transform.e
    phi = 2 * np.arctan(np.exp(y / A)) - np.pi / 2
    w = 1 - E2 * np.sin(phi) ** 2
    n, m = 1 / np.sqrt(w), (1 - E2) / w ** 1.5          # radii of curvature / A
    return d.transform.a * -d.transform.e * n * m * np.cos(phi) ** 2 / 1e4


def region_stats(url):
    with rasterio.open(url) as d:
        if d.crs.to_epsg() != 3857:
            raise ValueError(f'{url}: expected EPSG:3857, got {d.crs}')
        a, ha = d.read(1), row_hectares(d)
    return {str(y): round(float(((a == y).sum(axis=1) * ha).sum()), 1) for y in np.unique(a[a > 0])}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--base', default=os.environ.get('VERCEL_BLOB_BASE_URL'))
    ap.add_argument('--region', action='append', help='only these FMUs; the others keep their figures')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()
    if not args.base:
        ap.error('--base (or VERCEL_BLOB_BASE_URL) is required')
    base = args.base.rstrip('/')
    # certifi's CAs: the Windows store can hold entries Python fails to parse
    tls = ssl.create_default_context(cafile=certifi.where())
    with urllib.request.urlopen(f'{base}/cogs/manifest.json?t={int(time.time())}', context=tls) as r:
        manifest = json.load(r)
    published = manifest['static'][PREFIX]
    wanted = args.region or published
    missing = sorted(set(wanted) - set(published))
    if missing:
        ap.error(f'not published: {", ".join(missing)}')

    regions = {}
    if args.region and os.path.exists(OUT):
        with open(OUT, encoding='utf-8') as fh:
            regions = json.load(fh)['regions']
    for fmu in wanted:
        key = f'cogs/{PREFIX}/{fmu}.tif'
        # The version stamp gets past the CDN's year-long cache after a replacement
        regions[fmu] = region_stats(f'{base}/{key}?version={manifest["versions"].get(key, "")}')
        print(f'  {fmu}: {sum(regions[fmu].values()):,.0f} ha, {min(regions[fmu], default="-")}-{max(regions[fmu], default="-")}', flush=True)

    out = {
        'source': 'Ontario Annual Report harvest records (SILVSYS = CC, HARVCAT = REGULAR)',
        'unit': 'ha harvested per AR_YEAR',
        # Years after this one have no records yet, which is not the same as no harvest
        'lastRecordYear': max(int(y) for r in regions.values() for y in r),
        'regions': dict(sorted(regions.items())),
    }
    if args.dry_run:
        return
    with open(OUT, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, indent=1)
        fh.write('\n')
    print(f'wrote {OUT} ({len(regions)} FMUs)')


if __name__ == '__main__':
    main()
