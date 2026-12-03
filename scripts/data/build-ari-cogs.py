#!/usr/bin/env python3
"""
Build the clearcut module's ARI layer (ari-ground-truth-v1) for Ontario FMUs.

boreal-canada-mapping's generate_ari_ground_truth_cogs.py needs a satellite
composite per region for its grid, so it only covers the modelled FMUs. This
needs only the harvest database and the FMU boundary, so it covers all of them:

  AnalysisReadyAR.gdb, layer HRV_All_02_n_up
    -> records with SILVSYS = CC and HARVCAT = REGULAR (same filter)
    -> AR_YEAR rasterized at 30 m in the FMU's UTM zone, latest year on overlap
    -> EPSG:3857 COG clipped to the FMU (convert() in prepare-boreal-cogs.py)
    -> <out>/<fmu>.tif   uint16, 0 = no harvest record

FMUs already published are skipped unless named: their files sit on the AI
model's grid, which the reporting-lag panel needs pixel for pixel.

Usage (needs rasterio and geopandas, e.g. the geo-env conda environment):
  python scripts/data/build-ari-cogs.py
  python scripts/data/build-ari-cogs.py --fmus dryden kenora --overwrite
  node scripts/storage/upload-cogs.js <out> --dry-run
"""

import argparse
import importlib.util
import os
import tempfile

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely import make_valid
from shapely.geometry import shape

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('prepare_boreal_cogs', os.path.join(HERE, 'prepare-boreal-cogs.py'))
pbc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pbc)

ON_MODEL_GRID = {'wabigoon', 'dogrivermatawin', 'gordoncosens', 'bancroftminden'}
NOT_FMUS = {'ontario-index', 'ontario-overview'}
RES = 30
BUFFER_M = 300      # so warping never samples off the edge of the grid
DEFAULT_GDB = os.path.join(pbc.REPO_ROOT, '..', 'boreal-canada-mapping', 'dataset',
                           'AnalysisReadyAR_202605', 'AnalysisReadyAR.gdb')


def build(fmu, geom, gdb, dst):
    boundary = gpd.GeoSeries([make_valid(shape(geom))], crs='EPSG:4326')
    utm = boundary.estimate_utm_crs()
    minx, miny, maxx, maxy = boundary.to_crs(utm).total_bounds
    minx, miny = np.floor((np.array([minx, miny]) - BUFFER_M) / RES) * RES
    maxx, maxy = np.ceil((np.array([maxx, maxy]) + BUFFER_M) / RES) * RES
    width, height = int((maxx - minx) / RES), int((maxy - miny) / RES)
    transform = from_origin(minx, maxy, RES, RES)

    bbox = tuple(boundary.to_crs('EPSG:3161').buffer(5000).total_bounds)
    hv = gpd.read_file(gdb, layer='HRV_All_02_n_up', bbox=bbox, engine='pyogrio',
                       columns=['SILVSYS', 'HARVCAT', 'AR_YEAR'])
    clean = lambda c: hv[c].astype(str).str.strip().str.upper()
    hv = hv[clean('SILVSYS').eq('CC') & clean('HARVCAT').eq('REGULAR')].copy()
    hv['ar'] = pd.to_numeric(hv['AR_YEAR'], errors='coerce')
    hv = hv[hv['ar'].notna() & hv.geometry.notna() & ~hv.geometry.is_empty].to_crs(utm)
    hv['geometry'] = hv.geometry.apply(make_valid)

    # Ascending years: the latest record wins where harvests overlap
    hv = hv.sort_values('ar', kind='stable')
    shapes = [(g, int(y)) for g, y in zip(hv.geometry, hv['ar']) if not g.is_empty]
    grid = (rasterize(shapes, out_shape=(height, width), transform=transform, fill=0, dtype='int16')
            if shapes else np.zeros((height, width), 'int16'))

    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, 'ar_year.tif')
        with rasterio.open(src, 'w', driver='GTiff', width=width, height=height, count=1, dtype='int16',
                           nodata=0, crs=utm, transform=transform, compress='deflate', tiled=True) as d:
            d.write(grid, 1)
        pbc.convert(src, dst, pbc.ari_fn, 'uint16', 0, None, geom)

    with rasterio.open(dst) as d:
        a = d.read(1)
    years = np.unique(a[a > 0])
    span = f'{years.min()}-{years.max()}' if years.size else 'NO RECORDS'
    pbc.log(f'{fmu}: {len(hv)} records in bbox, {int((a > 0).sum())} px, {span}, {os.path.getsize(dst) / 1e6:.2f} MB')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--gdb', default=DEFAULT_GDB)
    ap.add_argument('--out', default='E:/boreal-canada-mapping/foresttrace_cogs/_stage-ari/ari-ground-truth-v1')
    ap.add_argument('--fmus', nargs='*', help='default: every FMU not on the AI model grid')
    ap.add_argument('--overwrite', action='store_true')
    args = ap.parse_args()
    regions = os.path.join(pbc.REPO_ROOT, 'client', 'public', 'data', 'regions')
    every = sorted(f[:-5] for f in os.listdir(regions) if f.endswith('.json') and f[:-5] not in NOT_FMUS)
    fmus = args.fmus or [f for f in every if f not in ON_MODEL_GRID]
    unknown = set(fmus) - set(every)
    if unknown:
        ap.error(f'unknown FMU(s): {", ".join(sorted(unknown))}')
    for fmu in fmus:
        dst = os.path.join(args.out, f'{fmu}.tif')
        if os.path.exists(dst) and not args.overwrite:
            pbc.log(f'skip (exists) {fmu}')
            continue
        build(fmu, pbc.load_fmu_geometry(regions, fmu), args.gdb, dst)


if __name__ == '__main__':
    main()
