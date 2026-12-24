/** The ground style (ART_DIRECTION §6): OpenMapTiles vector tiles from OpenFreeMap, painted with the palette tokens
 * and nothing else. No default sprites, no labels yet (the address's street name arrives with Release A), no
 * hillshade yet (a terrain source is a Release A decision). Every colour here must be a palette token; a test checks. */
import type { FillLayerSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { PALETTE as P } from '../palette';

export const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet';

export interface StyleOptions {
  /** Night mode (ART_DIRECTION §6): local solar elevation below −6° at the address. */
  night?: boolean;
  /** place names (cities, towns, villages) for the zoomed globe; the street scene stays unlabelled */
  labels?: boolean;
  /** 'on': buildings in the style; 'off': none; 'settle': the layer is added by the caller once the camera rests. */
  buildings?: 'on' | 'off' | 'settle';
}

/** The building layer, separate so it can be added after the camera settles (experiment 5 of the street-flight pass). */
export function buildingLayer(night = false): LayerSpecification {
  return {
    id: 'building',
    type: 'fill-extrusion',
    source: 'openmaptiles',
    'source-layer': 'building',
    minzoom: 14,
    paint: {
      'fill-extrusion-color': night ? nightOf(P.landRustFlat) : P.landRustFlat,
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-opacity': 1,
    },
  };
}

/** Multiply a colour by `--night-earth` at 55 % (ART_DIRECTION §6 night mode). */
export function nightOf(hex: string): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const n = [1, 3, 5].map((i) => parseInt(P.nightEarth.slice(i, i + 2), 16));
  return (
    '#' +
    c
      .map((v, k) => Math.round(v * (0.45 + 0.55 * (n[k]! / 255))))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

interface Tone {
  tone: (hex: string) => string;
  road: string;
  roadOpacity: number;
  night: boolean;
}

function toneOf(night: boolean): Tone {
  return {
    tone: (hex) => (night ? nightOf(hex) : hex),
    road: night ? P.cityGlow : P.paper,
    roadOpacity: night ? 0.45 : 0.85,
    night,
  };
}

function landLayers({ tone }: Tone): LayerSpecification[] {
  const fill = (
    id: string,
    sourceLayer: string,
    color: string,
    opacity: number,
    filter?: FilterSpecification,
  ): FillLayerSpecification => ({
    id,
    type: 'fill',
    source: 'openmaptiles',
    'source-layer': sourceLayer,
    ...(filter ? { filter } : {}),
    paint: { 'fill-color': color, 'fill-opacity': opacity, 'fill-antialias': false },
  });
  return [
    { id: 'background', type: 'background', paint: { 'background-color': tone(P.landOlive) } },
    fill('landcover-wood', 'landcover', tone(P.landForest), 1, [
      'in',
      ['get', 'class'],
      ['literal', ['wood', 'wetland']],
    ]),
    fill('landcover-farmland', 'landcover', tone(P.landSand), 0.6, ['==', ['get', 'class'], 'farmland']),
    fill('landcover-ice', 'landcover', tone(P.ice), 1, ['==', ['get', 'class'], 'ice']),
    fill('park', 'park', tone(P.landForest), 0.7),
    fill('landuse-residential', 'landuse', P.paper, 0.12, [
      'in',
      ['get', 'class'],
      ['literal', ['residential', 'suburb', 'neighbourhood']],
    ]),
  ];
}

function waterLayers({ tone }: Tone): LayerSpecification[] {
  return [
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': tone(P.ocean), 'fill-antialias': false },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: { 'line-color': tone(P.ocean), 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 16, 2] },
    },
  ];
}

/** Roads: paper lines by class, no casing, no names (ART_DIRECTION §6). */
function roadLayers({ road, roadOpacity }: Tone): LayerSpecification[] {
  const line = (
    id: string,
    minzoom: number,
    classes: string[],
    widths: [number, number, number],
  ): LayerSpecification => ({
    id,
    type: 'line',
    source: 'openmaptiles',
    'source-layer': 'transportation',
    minzoom,
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': road,
      'line-opacity': roadOpacity,
      'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], minzoom, widths[0], 16, widths[1], 18, widths[2]],
    },
  });
  return [
    line('road-minor', 12, ['minor', 'service', 'track', 'path'], [0.3, 1.2, 3]),
    line('road-street', 10, ['tertiary', 'secondary'], [0.5, 2.5, 6]),
    line('road-major', 6, ['motorway', 'trunk', 'primary'], [0.4, 4, 9]),
  ];
}

const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

/** Place names in the palette: paper text on a space halo, larger for cities, appearing as the view narrows. */
export function placeLabelLayer(): LayerSpecification {
  return {
    id: 'place-labels',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'place',
    filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
    layout: {
      'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']],
      'text-font': ['Noto Sans Regular'],
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        4,
        ['match', ['get', 'class'], 'city', 12, 10],
        10,
        ['match', ['get', 'class'], 'city', 18, 'town', 14, 12],
      ],
      'symbol-sort-key': ['match', ['get', 'class'], 'city', 0, 'town', 1, 2],
      'text-padding': 4,
    },
    minzoom: 4,
    paint: {
      'text-color': P.paper,
      'text-halo-color': P.spaceDeep,
      'text-halo-width': 1.4,
      'text-opacity': ['interpolate', ['linear'], ['zoom'], 4, ['match', ['get', 'class'], 'city', 1, 0], 7, 1],
    },
  };
}

export function groundStyle(opts: StyleOptions = {}): StyleSpecification {
  const t = toneOf(opts.night === true);
  const buildings = opts.buildings ?? 'on';
  return {
    version: 8,
    name: 'starthread-ground',
    sources: { openmaptiles: { type: 'vector', url: OPENFREEMAP_TILEJSON } },
    light: { anchor: 'map', intensity: 0.3, color: P.paper },
    layers: [
      ...landLayers(t),
      ...waterLayers(t),
      ...roadLayers(t),
      ...(buildings === 'on' ? [buildingLayer(t.night)] : []),
      ...(opts.labels ? [placeLabelLayer()] : []),
    ],
    ...(opts.labels ? { glyphs: GLYPHS } : {}),
  };
}
