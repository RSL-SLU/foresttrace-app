# Scripts

Offline tools for data, storage and admin tasks. None of these run in the app.
Run them from anywhere — paths resolve from the repo root — e.g.
`node scripts/storage/upload-cogs-vercel.js <folder> <prefix>`.

| Folder | What's in it |
|---|---|
| `storage/` | Publishing to Vercel Blob: COG uploads with an app account (`upload-cogs.js`, for students; see CONTRIBUTING.md) or with the Blob token (`upload-cogs-vercel.js`, admins), static data and biomass tiles (`upload-data-vercel.js`), and the COG availability manifest (`generate-cog-manifest-vercel.js`). |
| `stats/` | Precomputed chart statistics in `client/public/data/`. `refresh-stats.js` runs the right generator for a module. |
| `data/` | FMU boundary download (`pull_ontario_fmu_boundaries.py`) and simplification; COG preparation: `prepare-boreal-cogs.py` (per-FMU clearcut, scars, SCANFI) and `build-scanfi-ontario.py` (province-wide SCANFI v2 biomass, `scanfi-ontario-v2`), `build-forest-typology-ontario.py` (ForTy 2020 classes, `forest-typology-v1`, the primary-forest overlay) `build-primary-clearcut.py` (clearcuts from 2021 in that primary forest, `primary-clearcut-v1`) and `nisar-primary-forest.py` (each NISAR alert's primary-forest share, `primary_<year>.json` in the release folder, run before each release upload). |
| `admin/` | Account maintenance: `reset-password.js` (any account, including the admin); `create-user.js <email> --db <name> [--fmus a,b] [--role analyst] [--invite] [--google-only]` creates an account and the FMUs it watches for alert emails (adds the FMUs if the account exists); `--invite` emails a one-time link (7 days) to choose a password instead of setting one here, and resends it for an existing account; `announce-features.js --db <name> (--dry-run | --to <you> | --send)` emails registered users about new features once each (recorded per user). |
| `alerts/` | Disturbance Alerts emails. The panel reads each NISAR release from Blob (`cogs/nisar-v1/`, uploaded with `storage/upload-cogs.js`); the emails need its parts in MongoDB: `ingest-nisar.js <package>/gis/parts.geojson --db <name>` loads them (`--backfill` on the first load so nothing already mapped is emailed, `--release v1.1` after that, `--remove-mock` deletes the old demo alerts, `--dry-run`). `add-test-alert.js --db <name> --email <you> --notify` copies a real NISAR part in your first saved area (or watched FMU) as a test alert and emails only you; `--dry-run` reports without sending, `--remove` deletes test alerts. `seed-mock-alerts.js` is the old OPERA-shaped demo data, no longer shown in the app. |
| `legacy/` | The earlier PNG-tile pipeline, kept for reference. Not part of the current workflow. |

## Before uploading COGs

Production COGs are one file per FMU (and per year), and the browser reads
them in pieces with HTTP range requests. That only works for a real COG in
EPSG:3857, with 512×512 blocks and nearest-neighbour overviews. Neither upload
tool checks this. `data/prepare-boreal-cogs.py` produces the clearcut products
correctly; for anything else, see "How COGs are stored and read" in
CONTRIBUTING.md and compare a new file against an existing one with `gdalinfo`.

## When a module's data changes

The charts read precomputed JSON, not the rasters, so they go stale whenever a
module's COGs are regenerated or gain a region or year.

Uploading COGs with `storage/upload-cogs-vercel.js` refreshes them automatically
for the regions in the upload (`--no-stats` to skip). To refresh by hand:

```bash
node scripts/stats/refresh-stats.js clearcut --region wabigoon
node scripts/stats/refresh-stats.js clearcut --region wabigoon -- --dry-run   # preview only
node scripts/stats/refresh-stats.js wildfire
```

| Module | Stats files | Generator | Inputs (`.env`) |
|---|---|---|---|
| Clearcut (AI model) | `clearcut_stats.json` | `compute_clearcut_stats_cog.py` in **boreal-canada-mapping**, from the classified rasters the COGs are made from | `BOREAL_REPO_DIR`, `CLEARCUT_RESULTS_DIR` (default: sibling repo and its `results/`), `PYTHON` (an environment with rasterio) |
| Wildfire | `wildfire_stats.json`, `wildfire_years.json` | `stats/generate-wildfire-stats.js`, `stats/generate-wildfire-years.js` | `WILDFIRE_PLAN_CSV`, `WILDFIRE_TILES_DIR` |
| Clearcut (ARI inventory) | `ari_stats.json`, `ari_density.json` | `stats/generate-ari-stats.py`, `stats/generate-ari-density.py`, from the published `ari-ground-truth-v1` COGs | `VERCEL_BLOB_BASE_URL`, `PYTHON` (an environment with rasterio) |
| Caribou | `caribou_stats.json`, `caribou_years.json` | none in either repo; update by hand | — |

The stats files are served from the deployment, so **commit and push** them to
publish.

`legacy/compute-clearcut-stats.js` and `legacy/precompute_clearcut_stats.py`
count pixels in the old PNG tiles. Don't use them: they would overwrite the
chart's stats with tile-based numbers and none of the window/entering fields.
