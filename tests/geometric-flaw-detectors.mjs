/**
 * Detectors for the geometric flaws a test GeoPackage can carry: each reads
 * a file's geometry and says whether the named defect is there, so a test
 * can check a file carries its flaw rather than only that it differs.
 */
import { lineInsideRing, pointInRing, polygonArea } from '../src/geometry.mjs'
import { readGeoPackage } from '../src/gpkg-io/index.mjs'

// Below this, a point is on a ring's edge rather than inside or outside it.
const EDGE_TOLERANCE_M = 0.01
// The service's smallest habitat parcel, and its largest red line.
const MIN_PARCEL_SQM = 1
const MAX_REDLINE_SQM = 100_000_000
// Habitat areas this far apart from the red line's do not tile it.
const AREA_SUM_TOLERANCE = 0.001
// Easting west of which a site is in Wales, well clear of the border.
const WALES_EASTING = 300_000

// Each layer kind, by the names it has in either template.
const LAYERS = {
  redline: /^Red Line Boundary$/,
  habitats: /^(Habitats|Area Habitats Baseline)$/,
  hedgerows: /^Hedgerows( Baseline)?$/,
  watercourses: /^(Rivers|Watercourses Baseline)$/,
  trees: /^(Urban Trees|Individual Trees Baseline)$/,
  iggis: /^(iggis|Vertical Area Habitats Baseline)$/
}

function geometriesOf(geometries, kind) {
  return Object.entries(geometries)
    .filter(([name]) => LAYERS[kind].test(name))
    .flatMap(([, collection]) => collection.features.map((f) => f.geometry))
    .filter(Boolean)
}

// The outer ring of each polygon in a layer, multipolygons split.
function ringsOf(geometries, kind) {
  return geometriesOf(geometries, kind).flatMap((g) => {
    if (g.type === 'MultiPolygon') {
      return g.coordinates.map((polygon) => polygon[0])
    }
    return g.type === 'Polygon' ? [g.coordinates[0]] : []
  })
}

function linesOf(geometries, kind) {
  return geometriesOf(geometries, kind).flatMap((g) => {
    if (g.type === 'MultiLineString') {
      return g.coordinates
    }
    return g.type === 'LineString' ? [g.coordinates] : []
  })
}

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

function segmentsCross(p1, p2, q1, q2) {
  const d1 = cross(q1, q2, p1)
  const d2 = cross(q1, q2, p2)
  const d3 = cross(p1, p2, q1)
  const d4 = cross(p1, p2, q2)
  return d1 * d2 < 0 && d3 * d4 < 0
}

// Whether two edges of a closed ring that do not share a corner cross.
function selfIntersects(ring) {
  const edges = ring.slice(0, -1).map((p, i) => [p, ring[i + 1]])
  return edges.some(([a, b], i) =>
    edges.some(
      ([c, d], j) =>
        j > i + 1 &&
        !(i === 0 && j === edges.length - 1) &&
        segmentsCross(a, b, c, d)
    )
  )
}

function distanceToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax
  const dy = by - ay
  const length = dx * dx + dy * dy
  const t =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function strictlyInside(point, ring) {
  const clearOfEdges = ring
    .slice(0, -1)
    .every(
      (p, i) => distanceToSegment(point, p, ring[i + 1]) > EDGE_TOLERANCE_M
    )
  return clearOfEdges && pointInRing(point, ring)
}

function strictlyOutside(point, ring) {
  const clearOfEdges = ring
    .slice(0, -1)
    .every(
      (p, i) => distanceToSegment(point, p, ring[i + 1]) > EDGE_TOLERANCE_M
    )
  return clearOfEdges && !pointInRing(point, ring)
}

function redlineOf(geometries) {
  return ringsOf(geometries, 'redline')[0]
}

/** Whether a file shows each geometric flaw, by name. */
export const GEOMETRIC_FLAW_DETECTORS = {
  'self-intersecting-redline': (g) => selfIntersects(redlineOf(g)),
  'bowtie-parcel': (g) => ringsOf(g, 'habitats').some(selfIntersects),
  // A corner of one parcel lies inside another, clear of its edges, which
  // parcels that only share edges never do.
  'overlapping-parcels': (g) => {
    const rings = ringsOf(g, 'habitats')
    return rings.some((a, i) =>
      rings.some(
        (b, j) => i !== j && a.slice(0, -1).some((p) => strictlyInside(p, b))
      )
    )
  },
  'parcel-outside-redline': (g) => {
    const redline = redlineOf(g)
    return ringsOf(g, 'habitats').some((ring) =>
      ring.slice(0, -1).every((p) => strictlyOutside(p, redline))
    )
  },
  // A bowtie's two halves cancel to no area, so only a simple ring counts.
  'parcel-too-small': (g) =>
    ringsOf(g, 'habitats').some(
      (ring) =>
        !selfIntersects(ring) && Math.abs(polygonArea(ring)) < MIN_PARCEL_SQM
    ),
  'hedgerow-outside': (g) =>
    linesOf(g, 'hedgerows').some((line) => !lineInsideRing(line, redlineOf(g))),
  'watercourse-outside': (g) =>
    linesOf(g, 'watercourses').some(
      (line) => !lineInsideRing(line, redlineOf(g))
    ),
  'tree-outside': (g) =>
    geometriesOf(g, 'trees').some((point) =>
      strictlyOutside(point.coordinates, redlineOf(g))
    ),
  'iggi-outside': (g) => {
    const redline = redlineOf(g)
    return [...ringsOf(g, 'iggis'), ...linesOf(g, 'iggis')].some(
      (coords) => !lineInsideRing(coords, redline)
    )
  },
  // Every geometric fixture holds one small seeded parcel, so its parcels do
  // not tile the red line whichever flaw it carries: this shows the defect,
  // not that this flaw alone made it.
  'area-sum-mismatch': (g) => {
    const redlineArea = Math.abs(polygonArea(redlineOf(g)))
    const habitatArea = ringsOf(g, 'habitats').reduce(
      (sum, ring) => sum + Math.abs(polygonArea(ring)),
      0
    )
    return (
      Math.abs(habitatArea - redlineArea) > redlineArea * AREA_SUM_TOLERANCE
    )
  },
  'redline-not-in-england': (g) =>
    redlineOf(g).every(([easting]) => easting < WALES_EASTING),
  'redline-too-large': (g) =>
    Math.abs(polygonArea(redlineOf(g))) > MAX_REDLINE_SQM
}

/** A file's geometries by layer, for the detectors. */
export async function readGeometries(buffer) {
  const { geometries } = await readGeoPackage(buffer)
  return geometries
}
