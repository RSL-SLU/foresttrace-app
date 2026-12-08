import { useEffect, useRef } from 'react';
import { nisarAreasUrl, NISAR_CAUSES, NISAR_FILL } from '../utils/nisarAlerts';

/**
 * NISAR product v1 outlines on the MapLibre map, read straight from the
 * PMTiles archive (cogs/nisar-v1/areas_<year>.pmtiles, layers `parts` and
 * `fill`), and click-to-select.
 *
 * Kept outside MapLibreMap on purpose: the layers are added to the map
 * instance directly, so the shared map component and its click handling stay
 * untouched. The per-FMU COG (the module's other layer) does the fill inside
 * the 39 FMUs; these layers draw every area (the Far North too) and take the
 * clicks. Filters follow the panel: FMUs, causes and the period.
 *
 * Primary forest (ForestTrace, from primary_<year>.json): `primary` is
 * { mode: 'highlight' | 'only', ids: { parts, fill } } or null. Highlight
 * rings the areas in primary forest in teal and fades the others; only
 * hides the others.
 */

const SOURCE = 'nisar-v1';
const P_FILL = 'nisar-v1-parts-fill';
const P_LINE = 'nisar-v1-parts-line';
const F_FILL = 'nisar-v1-fill-fill';
const F_LINE = 'nisar-v1-fill-line';
const SEL = 'nisar-v1-selected';
const FSEL = 'nisar-v1-fill-selected';
const PH = 'nisar-v1-parts-primary';
const FH = 'nisar-v1-fill-primary';
const LAYERS = [P_FILL, F_FILL, F_LINE, P_LINE, PH, FH, SEL, FSEL];
const PRIMARY_COLOR = '#0d9488';
const NONE = { parts: [], fill: [] };

const causeColor = ['match', ['get', 'cause'],
  ...NISAR_CAUSES.flatMap((c) => [c.key, c.color]), NISAR_CAUSES[2].color];

function filters({ fmus, causes, from, to, primary }) {
  const region = fmus?.length ? ['in', ['get', 'region'], ['literal', fmus]] : true;
  const period = ['all', ['>=', ['get', 'date'], from || '0'], ['<=', ['get', 'date'], to || '9']];
  const early = !from ? true : ['!=', ['get', 'src'], 'early'];
  const part = ['all', region, ['in', ['coalesce', ['get', 'cause'], 'unconfirmed'], ['literal', causes]],
    ['any', ['==', ['get', 'src'], 'early'], period], early];
  const fill = ['all', region, period, causes.includes('fire')];
  const ids = primary?.ids || NONE;
  const inPart = ['in', ['get', 'id'], ['literal', ids.parts]];
  const inFill = ['in', ['get', 'id'], ['literal', ids.fill]];
  if (primary?.mode === 'only') { part.push(inPart); fill.push(inFill); }
  // the teal rings: drawn in both modes, empty when the option is off
  const on = !!primary;
  return { part, fill, partHi: ['all', on, inPart, ...part.slice(1)], fillHi: ['all', on, inFill, ...fill.slice(1)] };
}

// Highlight: areas outside primary forest fade to a third
function partOpacity(primary) {
  const dim = primary?.mode === 'highlight';
  const v = (x) => (dim ? ['case', ['in', ['get', 'id'], ['literal', primary.ids.parts]], x, x / 3] : x);
  return ['interpolate', ['linear'], ['zoom'], 5, v(0.85), 11, v(0.35), 14, v(0.15)];
}
function fillOpacity(primary) {
  return primary?.mode === 'highlight' ? ['case', ['in', ['get', 'id'], ['literal', primary.ids.fill]], 0.18, 0.06] : 0.18;
}
function lineOpacity(primary, kind) {
  return primary?.mode === 'highlight' ? ['case', ['in', ['get', 'id'], ['literal', primary.ids[kind]]], 1, 0.35] : 1;
}

export default function useNisarPatches({
  mapRef, mapReady, enabled, fillOn, fmus, causes, from, to, selectedId, onSelect, primary = null,
}) {
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const stateRef = useRef({});
  stateRef.current = { fmus, causes, from, to, selectedId, fillOn, primary };

  useEffect(() => {
    const map = mapRef?.current;
    if (!mapReady || !map?.addSource || !enabled) return undefined;

    const add = () => {
      if (!map.getStyle?.()) return;
      if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'vector', url: `pmtiles://${nisarAreasUrl}` });
      const f = filters(stateRef.current);
      const pr = stateRef.current.primary;
      const vis = stateRef.current.fillOn ? 'visible' : 'none';
      const add1 = (spec) => { if (!map.getLayer(spec.id)) map.addLayer(spec); };
      // completion patches: hatch-like light fill + dashed orange line
      add1({ id: F_FILL, type: 'fill', source: SOURCE, 'source-layer': 'fill', filter: f.fill, layout: { visibility: vis },
        paint: { 'fill-color': NISAR_FILL.color, 'fill-opacity': fillOpacity(pr) } });
      add1({ id: F_LINE, type: 'line', source: SOURCE, 'source-layer': 'fill', filter: f.fill, layout: { visibility: vis },
        paint: { 'line-color': NISAR_FILL.color, 'line-width': 1.2, 'line-dasharray': [2, 1.5], 'line-opacity': lineOpacity(pr, 'fill') } });
      // parts: fill by cause (visible below z11, where the COG pixels are tiny), outline from z9
      add1({ id: P_FILL, type: 'fill', source: SOURCE, 'source-layer': 'parts', filter: f.part,
        paint: { 'fill-color': causeColor, 'fill-opacity': partOpacity(pr) } });
      add1({ id: P_LINE, type: 'line', source: SOURCE, 'source-layer': 'parts', filter: f.part, minzoom: 8,
        paint: { 'line-color': causeColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 14, 2], 'line-opacity': lineOpacity(pr, 'parts') } });
      // primary forest: a teal ring outside the cause colour, from province zoom
      add1({ id: FH, type: 'line', source: SOURCE, 'source-layer': 'fill', filter: f.fillHi, layout: { visibility: vis },
        paint: { 'line-color': PRIMARY_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.5, 14, 3.5], 'line-offset': -1 } });
      add1({ id: PH, type: 'line', source: SOURCE, 'source-layer': 'parts', filter: f.partHi,
        paint: { 'line-color': PRIMARY_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 2, 14, 4], 'line-gap-width': ['interpolate', ['linear'], ['zoom'], 8, 0, 14, 2] } });
      add1({ id: SEL, type: 'line', source: SOURCE, 'source-layer': 'parts',
        filter: ['==', ['get', 'id'], stateRef.current.selectedId || ''], paint: { 'line-color': '#00e5ff', 'line-width': 3.5 } });
      add1({ id: FSEL, type: 'line', source: SOURCE, 'source-layer': 'fill',
        filter: ['==', ['get', 'id'], stateRef.current.selectedId || ''], paint: { 'line-color': '#00e5ff', 'line-width': 3.5 } });
    };

    const onPart = (e) => {
      const f = e.features?.[0];
      if (f) onSelectRef.current?.({ kind: 'part', id: f.properties.id });
    };
    const onFill = (e) => {
      // a click inside a part also hits the completion layer below it: the part wins
      const hitPart = map.queryRenderedFeatures(e.point, { layers: [P_FILL] }).length;
      const f = e.features?.[0];
      if (f && !hitPart) onSelectRef.current?.({ kind: 'fill', id: f.properties.id });
    };
    const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const leave = () => { map.getCanvas().style.cursor = ''; };

    add();
    // A basemap switch can replace the style and drop runtime layers
    const onStyle = () => { if (!map.getLayer(P_FILL)) add(); };
    map.on('styledata', onStyle);
    map.on('click', P_FILL, onPart);
    map.on('click', F_FILL, onFill);
    [P_FILL, F_FILL].forEach((l) => { map.on('mouseenter', l, enter); map.on('mouseleave', l, leave); });

    return () => {
      map.off('styledata', onStyle);
      map.off('click', P_FILL, onPart);
      map.off('click', F_FILL, onFill);
      [P_FILL, F_FILL].forEach((l) => { map.off('mouseenter', l, enter); map.off('mouseleave', l, leave); });
      if (!map.getStyle?.()) return;
      LAYERS.forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [mapRef, mapReady, enabled]);

  const causeKey = (causes || []).join(',');
  useEffect(() => {
    const map = mapRef?.current;
    if (!enabled || !map?.getLayer?.(P_FILL)) return;
    const f = filters({ fmus, causes: causeKey ? causeKey.split(',') : [], from, to, primary });
    [P_FILL, P_LINE].forEach((l) => map.setFilter(l, f.part));
    [F_FILL, F_LINE].forEach((l) => map.setFilter(l, f.fill));
    map.setFilter(PH, f.partHi);
    map.setFilter(FH, f.fillHi);
    map.setPaintProperty(P_FILL, 'fill-opacity', partOpacity(primary));
    map.setPaintProperty(P_LINE, 'line-opacity', lineOpacity(primary, 'parts'));
    map.setPaintProperty(F_LINE, 'line-opacity', lineOpacity(primary, 'fill'));
    map.setPaintProperty(F_FILL, 'fill-opacity', fillOpacity(primary));
  }, [mapRef, enabled, fmus, causeKey, from, to, primary]);

  useEffect(() => {
    const map = mapRef?.current;
    if (!enabled || !map?.getLayer?.(F_FILL)) return;
    [F_FILL, F_LINE, FH].forEach((l) => map.setLayoutProperty(l, 'visibility', fillOn ? 'visible' : 'none'));
  }, [mapRef, enabled, fillOn]);

  useEffect(() => {
    const map = mapRef?.current;
    if (!enabled || !map?.getLayer?.(SEL)) return;
    map.setFilter(SEL, ['==', ['get', 'id'], selectedId || '']);
    map.setFilter(FSEL, ['==', ['get', 'id'], selectedId || '']);
    map.moveLayer(SEL);
    map.moveLayer(FSEL);
  }, [mapRef, enabled, selectedId]);
}
