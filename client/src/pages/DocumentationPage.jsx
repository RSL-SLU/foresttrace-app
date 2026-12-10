import { useState, useEffect, useRef } from 'react';
import '../styles/infopage.css';

const NAV_ITEMS = [
  { id: 'overview',  label: 'What is on the map' },
  { id: 'clearcut',  label: 'Clearcut Detection' },
  { id: 'scars',     label: 'Logging Scars & Reporting Lag' },
  { id: 'alerts',    label: 'Disturbance Alerts' },
  { id: 'biomass',   label: 'Biomass (SCANFI)' },
  { id: 'wildfire',  label: 'Wildfire' },
  { id: 'caribou',   label: 'Caribou Habitat' },
  { id: 'imagery',   label: 'Satellite Imagery' },
  { id: 'training',  label: 'Training Data' },
  { id: 'model',     label: 'Model Architecture' },
  { id: 'ai',        label: 'AI Assistant' },
  { id: 'stories',   label: 'Stories' },
  { id: 'tiles',     label: 'Data Delivery' },
  { id: 'stats',     label: 'Area Statistics' },
  { id: 'auth',      label: 'Accounts & Security' },
  { id: 'crs',       label: 'Coordinate System' },
  { id: 'oss',       label: 'Open Source' },
];

function DefTable({ rows }) {
  return (
    <table className="docs-def-table">
      <tbody>
        {rows.map(([term, def]) => (
          <tr key={term}>
            <td>{term}</td>
            <td>{def}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// initialSection: a section id to open at, from a link such as ?docs=alerts
function DocumentationPage({ onBack, initialSection = null }) {
  const [active, setActive] = useState(initialSection || 'overview');
  const refs   = useRef({});
  const box    = useRef(null);

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => { if (e.isIntersecting) setActive(e.target.id); });
      },
      { root, rootMargin: '-10% 0px -65% 0px', threshold: 0 },
    );
    Object.values(refs.current).forEach((el) => { if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, []);

  const s = (id) => (el) => { refs.current[id] = el; };
  const go = (id) => refs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  useEffect(() => {
    if (initialSection) refs.current[initialSection]?.scrollIntoView({ block: 'start' });
  }, [initialSection]);

  return (
    <div className="infopage" ref={box}>
      <div className="docs-layout">

        {/* ── Left nav ───────────────────────────────────── */}
        <nav className="docs-nav">
          <p className="docs-nav-heading">Contents</p>
          {NAV_ITEMS.map(({ id, label }) => (
            <button
              key={id}
              className={`docs-nav-link${active === id ? ' docs-nav-link--active' : ''}`}
              onClick={() => go(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* ── Content ────────────────────────────────────── */}
        <div className="docs-content">
          <button className="infopage-back" onClick={onBack}>← Back to Map</button>
          <p className="infopage-tag">Documentation</p>
          <h1 className="infopage-title">Technical Documentation</h1>
          <p className="infopage-lead">
            The datasets behind each map layer, how they were processed, how accurate they are,
            and how the figures in the panels are calculated.
          </p>
          <hr className="infopage-divider" />

          {/* ── Overview ── */}
          <div id="overview" ref={s('overview')} className="infopage-section">
            <h2>What Is on the Map</h2>
            <p>
              ForestTrace covers Ontario’s 39 Forest Management Units (FMUs). Coverage differs by
              layer, because each comes from a different source:
            </p>
            <DefTable rows={[
              ['Harvest records',   'Official clearcut records (Ontario Annual Reports), 2002–2024, all 39 FMUs.'],
              ['AI clearcut model', 'Satellite detections, 2015–2025, in 4 FMUs: Wabigoon, Dog River-Matawin, Gordon Cosens and Bancroft-Minden.'],
              ['Logging scars',     'Harvested stands whose biomass has not recovered, in 9 FMUs (the four above plus five Wildlands League study FMUs).'],
              ['Biomass',           'NRCan SCANFI v2 above-ground biomass, 2015, 2020 and 2025, across all of Ontario.'],
              ['Wildfire',          'Burned area from the National Burned Area Composite (NBAC), 2010–2025.'],
              ['Caribou habitat',   'Core habitat by caribou range or FMU, 2015–2025.'],
              ['Disturbance alerts','Recent clear-cuts and burns from NISAR radar, Ontario north of 47°N, with date and cause; new release every two weeks.'],
              ['Primary forest',    'Forest Typology 2020 (ForTy): where Ontario’s forest was primary in 2020, as an overlay in Clearcut Detection and Disturbance Alerts.'],
            ]} />
            <p>
              Each page of the app has its own link (for example <code>?page=stories</code>), and so
              does each documentation section (<code>?docs=alerts</code>), so you can share them directly.
            </p>
          </div>

          <hr className="infopage-divider" />

          {/* ── 1. Clearcut Detection ── */}
          <div id="clearcut" ref={s('clearcut')} className="infopage-section">
            <h2>Clearcut Detection</h2>
            <p>
              Two independent sources, chosen under <strong>Clearcut Sources</strong> in the panel:
              official harvest records (filled areas) and AI model estimates (outlines). Both can be on
              at once to compare them. They are different measurements, so the panel gives each its own
              figures and never adds them together.
            </p>

            <p className="docs-subsection-title">Official harvest records (ARI)</p>
            <DefTable rows={[
              ['Source',      'Ontario Annual Report harvest blocks (MNRF), regular clearcuts only (SILVSYS = CC, HARVCAT = REGULAR), by year of harvest (AR_YEAR).'],
              ['Coverage',    'All 39 FMUs, harvests from 2002 to 2024. Later years have no records yet.'],
              ['Annual',      'Stands harvested in the selected year.'],
              ['Accumulated', 'Stands harvested in the selected year or the two before it (a 3-year window), the same window the AI model is scored against. A year near the end of the records has an incomplete window, and the panel says so.'],
              ['Zoomed out',  'Clearcuts are too small to see at province scale, so the map first shows a grid shaded by the share of each cell harvested. Cells are about 26 km wide at the widest zoom, then 13 km and 6.5 km, and the clearcuts themselves appear when you zoom in further. Cells only count the selected FMUs; cells that barely touch them are left out. The grid can be switched off in the panel.'],
              ['Harvest year','In Wabigoon, Inspect harvest year shows each harvest block with its year when clicked.'],
              ['Figures',     'Hectares are counted from the same rasters the map draws, so the panel and the map agree. Percentages are of the selected FMUs’ total area.'],
            ]} />

            <p className="docs-subsection-title">AI model estimates</p>
            <DefTable rows={[
              ['Coverage',    'Wabigoon, Dog River-Matawin, Gordon Cosens and Bancroft-Minden, 2015–2025. Before 2015 the map shows harvest records only.'],
              ['Models',      'Wabigoon has a model trained on its own imagery; Dog River-Matawin uses the Wabigoon model (same ecozone, transfer validated); Gordon Cosens and Bancroft-Minden have their own models. Bancroft-Minden is the least certain: few harvest records to train and validate against.'],
              ['Status',      'Provisional (amber): a model detection only. Confirmed by a harvest record (deep red). Confirmed by persistence (purple): the model flagged it again in a later year. Each pixel is shown as it was known in the selected year, so stepping through the timeline shows detections being confirmed.'],
              ['Confidence',  'Provisional outlines fade with the model’s confidence. The legend slider hides provisional detections below a chosen confidence; confirmed ones always show. Clicking a stand reads its status.'],
              ['Annual',      'Detections new in the selected year, not flagged in the four years before.'],
              ['Accumulated', 'Detections from the selected year and the four before it (a 5-year window), keeping the strongest status for each pixel.'],
              ['Wabigoon model', 'Since November 2026, Wabigoon 2019–2025 uses a two-date U-Net: each year Y is compared with the composite three years earlier (Y−3), after radiometric normalization of both composites onto the training years\' levels. One model, trained once on 2022 imagery, is applied to every year. 2015–2018 (no earlier composite to pair with) and the other FMUs still use the single-date model.'],
              ['Accuracy',    'Per-year precision, recall, F1 and IoU, scored on spatially held-out test blocks against official harvest records (a clearcut in year Y = a harvest recorded in Y−2…Y). Wabigoon F1 for 2019–2025 ranges from 0.36 to 0.92: highest in 2022 (the training year) and 2019, lowest in 2021, 2024 and 2025, where most false alarms are harvests from the comparison year (Y−3) that still look freshly cut. Scores count only labelled pixels, so they flatter precision.'],
              ['Known weak spots', 'Wabigoon 2016 has no earlier composite to compare with and the worst sensor contamination; its clearcut rate reads about double its neighbours’. Bancroft-Minden figures are indicative only.'],
            ]} />

            <p className="docs-subsection-title">AI timeline chart</p>
            <p>
              The chart in the AI section splits accumulated clearcut into <strong>new</strong> (not
              detected the year before) and <strong>historical</strong> (still standing from earlier
              years). Error bars are asymmetric: the lower bound comes from precision, the upper from
              recall. Years near the start of the record have fewer than five years in their window and
              read low for that reason alone; they are shaded rather than hidden.
            </p>

            <p className="docs-subsection-title">Sensor comparability</p>
            <p>
              2010 used <strong>Landsat 5 TM</strong> and 2015 used{' '}
              <strong>Landsat 8 OLI only</strong> (HLS L30, before Sentinel-2 was available), so
              neither matches the dual-sensor HLS record from 2016 onward. Their area estimates are not
              directly comparable to later years and are excluded from the trend fit.
            </p>
          </div>

          <hr className="infopage-divider" />

          {/* ── Logging scars, field sites, reporting lag ── */}
          <div id="scars" ref={s('scars')} className="infopage-section">
            <h2>Logging Scars &amp; Reporting Lag</h2>
            <p className="docs-subsection-title">Logging scars</p>
            <DefTable rows={[
              ['What',       'Harvested stands whose biomass has not recovered: SCANFI biomass compared with stands of the same age, at the 2015, 2020 and 2025 snapshots. Darker means further below its peers.'],
              ['Which stands','Only stands with a 2002–2010 harvest record, old enough (15+ years) to judge.'],
              ['Persistent', 'Stands flagged at two or more snapshots. A stand flagged once may just be a poor year; the panel can show persistent ones only.'],
              ['Coverage',   '9 FMUs: the four AI-model FMUs and Black Spruce, Caribou, English River, Lac Seul and Wabadowgang Noopming.'],
            ]} />
            <p className="docs-subsection-title">Field-verified logging scars</p>
            <p>
              Sites from Wildlands League (<a href="https://loggingscars.ca" target="_blank" rel="noopener noreferrer">loggingscars.ca</a>)
              where roads and landings from clearcut logging left productive forest barren. The scar layer
              is an independent estimate: it does not validate these sites, and they do not validate it.
              Flags near the sites are about as common as near random points in the same FMUs.
            </p>
            <p className="docs-subsection-title">Reporting lag</p>
            <p>
              Harvest that the AI model saw from space a year or more before it appeared in the harvest
              records, in FMUs that have both. A gap of 1–3 years fits a late report. At 4 or more years
              it can still be a long reporting delay, but another disturbance before the harvest, or a
              model error, become as likely. The first AI year is a baseline and left out, and detections
              after the last record year cannot show a lag yet. Areas come from ~100 m overviews and are
              approximate.
            </p>
            <p className="docs-subsection-title">Primary forest being logged</p>
            <p>
              The <em>Primary forest (2020)</em> layer, in Clearcut Detection and in Disturbance Alerts,
              shades in teal the forest that was primary in 2020: naturally regenerated, of native species,
              with no clearly visible sign of human activity. A clearcut or alert after 2020 on teal ground
              is primary forest being logged (or burned).
            </p>
            <ul>
              <li><strong>Primary forest cut (2021+)</strong>, in Clearcut Detection, shows only that
                overlap, in magenta: clearcuts from 2021 on, from the sources picked in the panel (harvest
                records, AI model), in forest that was primary in 2020. It follows the year and the
                accumulated or annual view. Available where the clearcut layers are.</li>
              <li>In Disturbance Alerts, <em>In primary forest</em> either highlights the areas that are at
                least half primary forest (a teal ring, the others faded) or shows only them. Each area’s
                details give its share.</li>
            </ul>
            <DefTable rows={[
              ['Source',  'Forest Typology 2020, ForTy v1 (Neumann et al., Google DeepMind, World Resources Institute and IIASA; CC BY 4.0; doi:10.25452/figshare.plus.32288616): 10 m probabilities of six classes aligned with FAO and EUDR definitions. ForestTrace keeps the most likely class at about 30 m.'],
              ['Year',    'It shows 2020 only. Forest cut before 2020 is not primary in it, so older clearcuts on it are not expected; only change after 2020 counts.'],
              ['Limits',  'A model estimate, not an inventory: the boundary between primary and naturally regenerating forest is uncertain, above all in old managed stands.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── Disturbance Alerts & email notifications ──
              Linked from account invitations as ?docs=alerts, so written for
              someone opening ForestTrace for the first time. */}
          <div id="alerts" ref={s('alerts')} className="infopage-section">
            <h2>Disturbance Alerts &amp; Email Notifications</h2>
            <p>
              Disturbance Alerts show where Ontario’s forest was recently cleared or burned, mapped from
              NASA–ISRO NISAR radar, with a date and a likely cause for each area. You can watch any Forest
              Management Unit (FMU) or an area you draw yourself, and ForestTrace emails you when a new
              alert falls inside it.
            </p>

            <div className="infopage-callout">
              <p>
                <strong>Current status:</strong> release v1.0 of the NISAR near-real-time project (radar
                passes from June 17 to November 23, 2026): 1,337 areas, 44,890 ha, across Ontario north of
                47°N, including the Far North. A new release comes every second Friday. It is a research
                product, not an official record of harvest or fire.
              </p>
            </div>

            <p className="docs-subsection-title">Getting started</p>
            <ol>
              <li>In the left panel, open <strong>Modules</strong> and choose <strong>Disturbance Alerts</strong>.
                Areas appear on the map coloured by cause, and in the list on the right. No account is
                needed to look.</li>
              <li>Filter by month or cause; the filters apply to the map and the list. Find an area by its
                ID (e.g. <em>439-1</em>, or <em>F0012</em> for a burned-area completion patch).</li>
              <li>Click an area, on the map or in the list, for its date, cause, Sentinel-2 views before and
                after, NISAR radar images and the radar time series.</li>
              <li>
                To get emails, sign in and use the <strong>Email notifications</strong> section near the
                top of the right-hand panel:
                <ul>
                  <li><strong>Watch FMUs:</strong> select one or more FMUs in the province selector over
                    the map, then click <em>Watch …</em>.</li>
                  <li><strong>Watch your own area:</strong> draw a polygon or rectangle with the drawing
                    tools at the bottom left of the map and click <em>Get alerts</em> next to them. Name
                    the area and save it.</li>
                </ul>
              </li>
              <li>Use <em>Send me a test email</em> to check that emails reach you.</li>
            </ol>

            <p className="docs-subsection-title">How notifications work</p>
            <DefTable rows={[
              ['When',        'New alerts are checked once a day. Alerts arrive with each NISAR release (every second Friday), so emails come about every two weeks. If any new areas fall in what you watch, you get one email listing them all, never one email per alert.'],
              ['What',        'Each entry gives the area, FMU, cause and change date, and links straight to the area on the map.'],
              ['Matching',    'An alert counts when its outline touches a saved area, or when it lies in a watched FMU. Areas in the Far North have no FMU: watch them with a drawn area.'],
              ['Stopping',    'Untick “Email me” in the Email notifications section, or use the link at the bottom of any alert email. Your saved areas and FMUs are kept.'],
              ['Limits',      'Up to 20 saved areas per account. Circles drawn on the map can’t be saved as areas yet; use a polygon or rectangle.'],
            ]} />

            <p className="docs-subsection-title">Reading an alert</p>
            <DefTable rows={[
              ['Source',      'NISAR L-band radar (NASA–ISRO, from the ASF DAAC): HH/HV backscatter and 12-day coherence. Radar sees through cloud and smoke, day and night, and its long wavelength responds to the trunks and branches a harvest or fire removes. Every place is seen by several tracks, each every 12 days.'],
              ['Detection',   'Each 30 m pixel is compared with intact forest nearby, pass by pass. A lasting drop in HV backscatter, confirmed by a second track, marks a disturbance. Areas under 10 ha and non-forest (water, wetland, treed swamp) are left out, and an area is kept only if an optical alert (OPERA DIST-ALERT), a planned harvest block or a fire perimeter also supports it.'],
              ['Date',        'About a day: the 12-day coherence pair in which coherence dropped. Optical: burned areas without a coherence date take the OPERA DIST-ALERT date. First detected: radar saw the change by this day. Before June 17: older than the first NISAR pass used. An area that changed in stages is split into parts, each with its own date.'],
              ['Cause',       'Fire: at least half inside a 2026 fire perimeter (CWFIS). Clear-cut: outside 2026 fires, and at least a quarter inside a 2026 planned harvest block or within 250 m of a mapped forest road. Cause not confirmed: neither (mostly clear-cuts on new, unmapped roads).'],
              ['Burned-area completion', 'A separate layer (dashed orange) inside 2026 fire perimeters, where the first pass misses burns because nearby reference forest burned too. Shown apart because it did not pass every accuracy check.'],
              ['Updates',     'Each release adds new radar passes; areas can be added, split or re-dated, but keep their IDs. Over winter few new areas appear: detection stops at each tile’s first frost until thaw.'],
            ]} />

            <p className="docs-subsection-title">Accuracy</p>
            <DefTable rows={[
              ['Areas',       '98.9% of mapped area is real forest disturbance (90.4% if unclear points count as wrong), from random points read on Sentinel-2.'],
              ['Dates',       '83% within 12 days and 92% within 30 days of the change seen on Sentinel-2 (141 points).'],
              ['Cause',       'In a blind test set before the rule was checked: fire 50 of 50, clear-cut 45 of 48.'],
              ['Who checked', 'The points were read by an AI model (Claude) that did not see the map label, not by a person: a strong internal check, not an independent field validation.'],
              ['Limits',      'Precision first: many disturbances are missed, above all inside large fires, so an empty place is not proof of no change. South of 47°N is not mapped. Salvage logging is not a class of its own yet.'],
            ]} />
            <p>
              Method, accuracy pages and the GIS files of each release: the project’s public site,{' '}
              <a href="https://nisar-v4.netlify.app" target="_blank" rel="noopener noreferrer">nisar-v4.netlify.app</a>.
              Contains modified NISAR data (NASA / ISRO, ASF DAAC) and Copernicus Sentinel data.
            </p>
          </div>
          <hr className="infopage-divider" />

          {/* ── 2. Satellite Imagery & Basemaps ── */}
          <div id="imagery" ref={s('imagery')} className="infopage-section">
            <h2>Satellite Imagery &amp; Basemaps</h2>
            <p>
              Training and inference use raw satellite composites processed by the research team.
              The in-app basemap is sourced separately and is{' '}
              <strong>not</strong> guaranteed to match the imagery used for model training or
              inference.
            </p>

            <p className="docs-subsection-title">HLS v2 — Primary sensor (2016–2024)</p>
            <DefTable rows={[
              ['Product',       'Harmonized Landsat and Sentinel-2 (HLS) v2, NASA LP DAAC (HLSS30 / HLSL30).'],
              ['Sensors',       'Sentinel-2 MSI (10–20 m native) + Landsat 8/9 OLI (30 m native), resampled to a common 30 m grid.'],
              ['Compositing',   'Annual spring median composite (March 16 – May 31). Cloud-masked at scene level (≤ 30–45 % cloud cover) and at pixel level using the HLS QA_PIXEL band before compositing.'],
              ['Bands used',    'Blue (B02), Green (B03), Red (B04), NIR (B08), SWIR1 (B11), SWIR2 (B12) — 6 bands total. Reflectance scale: DN ÷ 10 000.'],
              ['Label cleaning','Per-stand K-means (2 clusters) on NBR = (NIR − SWIR2) / (NIR + SWIR2) to isolate spectrally pure pixels within training polygons before chip extraction.'],
            ]} />

            <p className="docs-subsection-title">Planet NICFI PlanetScope — 2025</p>
            <DefTable rows={[
              ['Programme',     "Norway's International Climate and Forests Initiative (NICFI) via Planet Labs."],
              ['Sensor',        'PlanetScope (PSScene), 3 m native resolution.'],
              ['Bands used',    'Blue, Red, NIR — 4-band product (no SWIR available). Label cleaning uses NDVI = (NIR − Red) / (NIR + Red) in place of NBR.'],
              ['Coverage',      '~2.3 billion pixels over the Wabigoon FMU (~35 GB float32). Inference uses windowed rasterio disk reads to avoid memory limits.'],
              ['CRS',           'EPSG:32615 (UTM Zone 15N) — differs from HLS tiles which use EPSG:32616 (Zone 16N).'],
            ]} />

            <p className="docs-subsection-title">Landsat 8 OLI — 2015 baseline</p>
            <DefTable rows={[
              ['Sensor',  'Landsat 8 OLI, Collection-2 SR, 30 m; 16-day revisit (not the harmonised ~5-day revisit of HLS).'],
              ['Note',    'Single-sensor baseline year. Results are not directly comparable to HLS years due to differences in revisit frequency, compositing methodology, and cross-calibration status.'],
            ]} />

            <p className="docs-subsection-title">In-App Basemap Sources</p>
            <div className="infopage-callout">
              <p>
                The background satellite imagery displayed in the app is provided for visual
                orientation only. It is <strong>not</strong> the same imagery used to train or run
                the clearcut models. Training used raw HLS composites from NASA Earthdata and Planet
                NICFI mosaics — neither of which is displayed directly in the app.
              </p>
            </div>
            <DefTable rows={[
              ['2018–2024',       'EOX Sentinel-2 cloudless composites (tiles.maps.eox.at) — annually updated, cloud-free mosaics from the Copernicus Sentinel-2 programme.'],
              ['Other years',     'Esri World Imagery — high-resolution commercial mosaic with no guaranteed date match to the selected year.'],
              ['Training source', 'Raw HLS composites accessed via NASA Earthdata (earthaccess library); Planet NICFI mosaics via NICFI API. Neither source is publicly viewable in the basemap.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── 3. Training Data & Ontario Datasets ── */}
          <div id="training" ref={s('training')} className="infopage-section">
            <h2>Training Data &amp; Ontario Datasets</h2>
            <p>
              Training labels are derived from provincial geospatial datasets maintained by the
              Ontario Ministry of Natural Resources and Forestry (MNRF) and related agencies.
              Labels are spatially cleaned using per-stand unsupervised clustering before chip
              extraction, and validation is done with spatial blocking to prevent data leakage.
            </p>
            <DefTable rows={[
              ['Forest — FRI',
               'Ontario Forest Resource Inventory (FRI) stand-level polygons. Positive forest samples selected from stands with DEVSTAGE ∈ {FTGNAT, FTGPLANT, FTGSEED} and YRDEP < 2000. Survey vintage: 2008–2012.'],
              ['Clearcut — harvest blocks',
               'Ontario Annual Report harvest block layer (MNRF). Samples from SILVSYS = "CC" (clearcut) and HARVCAT = "REGULAR", AR_YEAR 2002–2024. Covers all of Ontario.'],
              ['Fire disturbance',
               'Ontario Fire Disturbance Area service (MNRF / Land Information Ontario WFS). Actively updated polygon layer; samples drawn from fires within a 6-year recency window of the target year.'],
              ['FMU boundaries',
               'Forest Management Unit (FMU) polygons from MNRF — used to clip tile outputs and define the denominator for clearcut percentage calculations in the app.'],
              ['Label quality control',
               'Each training polygon is split into 2 clusters via K-means on spectral indices (NBR for HLS; NDVI for Planet). Only the cluster whose mean matches the expected class signature is retained, reducing mislabelled pixels from stand boundary errors.'],
              ['Chip extraction',
               '224 × 224 px chips. Spatial validation split on 4 × 4 chip blocks (896 × 896 px); 20 % of blocks assigned to validation so no adjacent chips straddle the train/val boundary.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── 4. Model Architecture ── */}
          <div id="model" ref={s('model')} className="infopage-section">
            <h2>Model Architecture</h2>
            <p>
              A compact U-Net (SimpleUNet) performs per-pixel semantic segmentation. Separate
              model instances are trained per year and sensor to account for spectral differences,
              cloud patterns, and land-cover change through time.
            </p>
            <DefTable rows={[
              ['Architecture',
               'SimpleUNet — encoder-decoder with skip connections. 3 encoder blocks (32 → 64 → 128 channels), 1 bottleneck (256 channels), 3 decoder blocks with transposed convolutions (stride 2) and concatenated skip connections. 1 × 1 final convolution to class logits.'],
              ['Block structure',
               '2 × [Conv2d(3 × 3) + BatchNorm2d + ReLU] per block.'],
              ['Input',
               '6-band HLS chip (224 × 224 px); 4-band PlanetScope chip for 2025.'],
              ['Output classes',
               '6 — Background (0), Forest (1), Clearcut (2), Fire (3), Water (4), Other (5). Only Clearcut pixels are exported for display.'],
              ['Loss',
               'CrossEntropyLoss with ignore_index = 0 (Background excluded from gradient). Inverse-frequency class weights, capped at 5.0, to handle class imbalance.'],
              ['Optimizer',
               'AdamW (lr = 1 × 10⁻³, weight_decay = 1 × 10⁻⁴). 30 training epochs. Best checkpoint selected by validation F1 on the Clearcut class.'],
              ['Inference',
               'Sliding window — 224 × 224 px, stride 224 (non-overlapping). Planet composites use windowed rasterio reads from disk due to file size.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── Biomass ── */}
          <div id="biomass" ref={s('biomass')} className="infopage-section">
            <h2>Biomass (SCANFI)</h2>
            <p>
              Above-ground tree biomass from Natural Resources Canada’s SCANFI v2 (Spatialized
              CAnadian National Forest Inventory, Guindon et al., 2026). SCANFI estimates forest
              attributes from Landsat time series, calibrated on National Forest Inventory ground plots.
            </p>
            <DefTable rows={[
              ['Variable',    'Above-ground biomass, tonnes per hectare (t/ha).'],
              ['Coverage',    'All of Ontario, whatever FMUs are selected.'],
              ['Snapshots',   '2015, 2020 and 2025. The map shows the latest snapshot not after the selected year.'],
              ['Resolution',  '30 m.'],
              ['Display',     'The colour scale runs from 0 to 180 t/ha; denser stands share the darkest colour. Pixels with no tree biomass (water, bare ground) are left clear. Values above 254 t/ha are stored as 254, which is rare in Ontario.'],
              ['2010',        'The 2010 layer is an earlier biomass product (SAR and optical imagery fusion), kept for reference. It is not comparable with SCANFI.'],
            ]} />
            <p className="docs-subsection-title">Accuracy</p>
            <p>From NRCan’s SCANFI v2 update report:</p>
            <DefTable rows={[
              ['NFI ground plots', '525 independent plots: R² 0.43, RMSE 66 t/ha, mean absolute error 45 t/ha.'],
              ['Quebec ground plots', '2,749 independent plots (MFFP): R² 0.41, RMSE 42 t/ha, mean absolute error 32 t/ha.'],
              ['Cross-validation', 'Leave-one-plot-out on its own plots: R² 0.72, RMSE 44 t/ha, bias close to zero.'],
            ]} />
            <div className="infopage-callout">
              <p>
                NRCan describes SCANFI v2 as suited to regional and national analysis, not to single
                stands or fine change detection. Small year-to-year differences in one place are mostly
                noise, and it has not been evaluated for biomass change or carbon accounting. Averages
                over larger areas are more reliable.
              </p>
            </div>
          </div>

          <hr className="infopage-divider" />

          {/* ── Wildfire ── */}
          <div id="wildfire" ref={s('wildfire')} className="infopage-section">
            <h2>Wildfire</h2>
            <DefTable rows={[
              ['Source',   'National Burned Area Composite (NBAC), Natural Resources Canada: burned-area polygons mapped from satellite imagery.'],
              ['Years',    '2010–2025, one year at a time.'],
              ['Figures',  'Burned area is calculated from the NBAC polygons themselves, not from the map’s pixels.'],
              ['Colour',   'Burned areas are drawn dark on the light basemap and light on satellite imagery, so they stay visible on both.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── Caribou ── */}
          <div id="caribou" ref={s('caribou')} className="infopage-section">
            <h2>Caribou Habitat</h2>
            <DefTable rows={[
              ['What',     'Core woodland caribou habitat: undisturbed forest patches classified by Morphological Spatial Pattern Analysis (MSPA), shown in five size classes.'],
              ['Units',    'By FMU, or by caribou range when ranges are selected in the panel. A range shows only its own habitat, even where it shares an FMU with others.'],
              ['Years',    '2015–2025. Disturbance only adds up over time, so year-to-year change is small; compare years far apart. 2023–2025 are nearly flat because the disturbance inputs do not appear to extend past 2023.'],
              ['Other species', 'Bird and mammal layers are listed but have no data yet.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── 7. Forestry AI Assistant ── */}
          <div id="ai" ref={s('ai')} className="infopage-section">
            <h2>Forestry AI Assistant</h2>
            <DefTable rows={[
              ['Model',           'Qwen 3.8 27B, served by Groq.'],
              ['What it sees',    'The modules and layers that are on, the selected year and FMUs, and the published figures for them. Ask about a shape you draw, or right-click a point on the map to ask about that place.'],
              ['Map actions',     'It can highlight the largest clearcut patches, areas of a layer, or disturbance alerts on the map. It never draws outlines it made up: highlighted areas always come from published data.'],
              ['Limits',          'Answers are generated and can be wrong. Check figures against the panels and this documentation.'],
              ['History',         'Signed-in users can review earlier conversations in "My AI Chats".'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── Stories ── */}
          <div id="stories" ref={s('stories')} className="infopage-section">
            <h2>Stories</h2>
            <DefTable rows={[
              ['Featured stories', 'Story maps by the lab and partners, such as the caribou range story and the Wabigoon NISAR monitoring pilot, open inside ForestTrace. “Open on map” sets up the same area and layers in the app, and related stories are suggested in the module panels.'],
              ['Your own story maps', 'Signed-in users can turn what is on the map into a shareable story page. By default it is written from the figures alone, so every number matches the data. With an angle or audience given, Claude Haiku 5.5 (Anthropic) drafts the text instead. Each story has a public link with a preview image.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── Data delivery ── */}
          <div id="tiles" ref={s('tiles')} className="infopage-section">
            <h2>Data Delivery</h2>
            <DefTable rows={[
              ['Map renderer',    'MapLibre GL (WebGL). Map layers are read straight from Cloud-Optimized GeoTIFFs (COGs) in the browser.'],
              ['COGs',            'Web Mercator files with 512-pixel blocks and built-in overviews. The browser reads only the blocks in view over HTTP, so a whole FMU loads from a few small low-resolution blocks when zoomed out. Most products have one file per FMU (and per year where they change yearly); SCANFI biomass has one file per snapshot for all of Ontario.'],
              ['Hosting',         'Vercel Blob storage, indexed by cogs/manifest.json so the app knows which files exist without probing for them.'],
              ['URL patterns',    'cogs/<product>/<FMU>.tif  |  cogs/<product>/<FMU>_<year>.tif'],
              ['PNG tiles',       'The older XYZ tile pyramids remain for a few layers without COGs, such as the 2010 biomass layer.'],
              ['Uploads',         'Lab members can be given upload access to specific layers and publish files from the app or the command line. Replacing an existing file needs a separate permission.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── 9. Area Statistics ── */}
          <div id="stats" ref={s('stats')} className="infopage-section">
            <h2>Area Statistics</h2>
            <DefTable rows={[
              ['Precomputed',
               'Panel figures come from JSON files built from the published data and committed with the app, so the panels load instantly: ari_stats.json and ari_density.json (harvest records), clearcut_stats.json (AI model), wildfire_stats.json and caribou_stats.json.'],
              ['Pixel area',
               'Hectares are counted pixel by pixel with each pixel’s true ground area, which shrinks with latitude in Web Mercator.'],
              ['FMU area',
               'Computed from the FMU boundary polygon (spherical shoelace formula), so percentages do not depend on the map view.'],
              ['Percent of area',
               'Area ÷ total area of the selected FMUs × 100.'],
              ['AI accuracy',
               'Precision, recall and F1 per year are stored next to the AI area figures and drive the error bars.'],
              ['Updates',
               'Figures are regenerated when new data is published (scripts/stats/refresh-stats.js).'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── 8. Accounts & Security ── */}
          <div id="auth" ref={s('auth')} className="infopage-section">
            <h2>User Accounts &amp; Platform Security</h2>
            <p>
              ForestTrace integrates role-based access control, secure authentication, and administrative
              oversight to facilitate research collaborations while maintaining system security.
            </p>
            <DefTable rows={[
              ['Authentication',   'Email and password, or Sign in with Google. Accounts can also be created by an administrator, who sends an invitation email with a one-time link (valid 7 days) to choose a password; following it confirms the email address. Forgot password? on the sign-in screen emails a similar one-time link, valid 1 hour.'],
              ['Role hierarchy',   'Admin (full user administration, role assignment, and platform statistics), Analyst (extended analytical tools and layer access), and Standard User (interactive maps and AI assistant).'],
              ['Admin bootstrap',  'When connecting to an empty database (such as a new deployment or dev instance), the platform provides a guided first-run setup wizard to initialize the first Administrator account.'],
              ['Session tokens',   'Signed JSON Web Tokens (JWT) with secure expiration policies, stored client-side for authenticated API requests.'],
              ['Data uploads',     'Upload access is granted per layer by an administrator; replacing existing files is a separate grant.'],
              ['Issue reporting',  'Integrated bug and feedback reporter captures interactive map context (active layers, year, FMU coordinates, and browser details) for rapid diagnostic triage.'],
            ]} />
          </div>

          <hr className="infopage-divider" />

          {/* ── 10. Coordinate System ── */}
          <div id="crs" ref={s('crs')} className="infopage-section">
            <h2>Coordinate Reference System</h2>
            <p>
              All spatial data is served in Web Mercator (EPSG:3857) for map tile compatibility.
              Area calculations account for the latitude-dependent pixel size distortion inherent to
              Web Mercator. Source data keeps its own projection until it is converted for the map:
              UTM zones 15N and 16N for the satellite composites (EPSG:32615 / 32616), and Canada
              Lambert Conformal Conic for SCANFI.
            </p>
          </div>

          {/* ── 11. Open Source ── */}
          <div id="oss" ref={s('oss')} className="infopage-section">
            <h2>Open Source</h2>
            <div className="infopage-callout">
              <p>
                ForestTrace is built with React, MapLibre GL, geotiff.js and Recharts, on Vercel
                with MongoDB Atlas. The AI assistant runs Qwen on Groq; story maps use Claude
                (Anthropic). Processing pipelines use Python with rasterio, GDAL and Google Earth
                Engine. Source code availability will
                be announced alongside the associated publication.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default DocumentationPage;
