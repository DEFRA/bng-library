/**
 * Moving a watercourse of the default site outside the red line by a set
 * distance, for the site-change flaws (see flaws.mjs).
 *
 * The service lets a watercourse lie outside the red line by a distance set
 * by its type: 10 m for a canal, 5 m for a ditch and none for a culvert
 * (BMD-1109). One with no type is given the most any type is, 10 m. Each flaw
 * here puts one watercourse a known distance outside, measured square to the
 * red line's nearest edge, so a file sits on a limit, just over it, or wholly
 * outside and within it.
 */

import { pointInRing } from '../geometry.mjs'
import { lengthMetres } from '../measure/index.mjs'
import { HABITAT_REF } from './schema.mjs'

const RIVER_TYPE = 'Baseline River Type'
// What a watercourse with no type holds, as the template leaves the row when
// its River Type is emptied (template/gpkg-spec.json): the type's
// distinctiveness is blanked with it, and so are a condition and
// encroachments that are no longer among the choices for the row's type,
// which none is. Its Strategic Significance does not depend on the type.
const UNTYPED_BLANK_COLUMNS = Object.freeze([
  RIVER_TYPE,
  'Baseline Distinctiveness',
  'Baseline Condition',
  'Baseline Encroachment into Watercourse',
  'Baseline Encroachment into riparian zone'
])
// Half a metre outside the edge tells its outward side from its inward one.
const SIDE_PROBE_M = 0.5
// How near the distance asked for a moved point must be: a micrometre.
const DISTANCE_TOLERANCE_M = 1e-6
// A watercourse drawn wholly outside the red line runs this far each way
// along the edge, from the point nearest where it was.
const WHOLLY_OUTSIDE_HALF_LENGTH_M = 10
const TRY_ANOTHER_SEED = '(try another seed)'

/** The point of `ring` nearest `point`, and the edge it is on. */
export function nearestOnRing(point, ring) {
  let best = null
  for (let i = 1; i < ring.length; i += 1) {
    const a = ring[i - 1]
    const b = ring[i]
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const squared = ex * ex + ey * ey
    if (squared === 0) {
      continue
    }
    const t = Math.min(
      1,
      Math.max(0, ((point[0] - a[0]) * ex + (point[1] - a[1]) * ey) / squared)
    )
    const at = [a[0] + ex * t, a[1] + ey * t]
    const distance = Math.hypot(point[0] - at[0], point[1] - at[1])
    if (!best || distance < best.distance) {
      best = { at, a, b, distance }
    }
  }
  return best
}

/**
 * Where the red line is nearest `point`: the place on it, the unit vector
 * along that edge, and the unit vector square to the edge, pointing out.
 */
function nearestEdge(point, ring) {
  const { at, a, b } = nearestOnRing(point, ring)
  const edge = Math.hypot(b[0] - a[0], b[1] - a[1])
  const normal = [(a[1] - b[1]) / edge, (b[0] - a[0]) / edge]
  const probe = [
    at[0] + normal[0] * SIDE_PROBE_M,
    at[1] + normal[1] * SIDE_PROBE_M
  ]
  const side = pointInRing(probe, ring) ? -1 : 1
  return {
    at,
    along: [(b[0] - a[0]) / edge, (b[1] - a[1]) / edge],
    outward: [normal[0] * side, normal[1] * side]
  }
}

/**
 * The point `distance` metres outside the red line `ring`, square to the
 * edge nearest `point`.
 */
export function pointOutside(point, ring, distance) {
  const { at, outward } = nearestEdge(point, ring)
  return [at[0] + outward[0] * distance, at[1] + outward[1] * distance]
}

/**
 * Refuse a point that is not outside the red line by the distance asked
 * for: at a corner that turns inwards another edge is nearer, and a file
 * meant to sit on a limit would sit inside it.
 */
function assertOutsideBy(flaw, point, ring, distance) {
  const measured = nearestOnRing(point, ring).distance
  if (
    pointInRing(point, ring) ||
    Math.abs(measured - distance) > DISTANCE_TOLERANCE_M
  ) {
    throw new Error(
      `${flaw} could not put a watercourse ${distance} m outside the red line: the red line turns back towards it on this site ${TRY_ANOTHER_SEED}`
    )
  }
}

const redlineRing = (site) => site.redline.geometry.coordinates[0]

const samePoint = (p, q) => p[0] === q[0] && p[1] === q[1]

function setLine(feature, coordinates) {
  feature.geometry = { type: 'LineString', coordinates }
  feature.values.Length = lengthMetres(feature.geometry)
}

/** The first baseline watercourse of `type` that `wanted` accepts. */
function baselineWatercourse(site, flaw, type, wanted = () => true) {
  const feature = site.layers.rivers.baseline.find(
    (f) => f.values[RIVER_TYPE] === type && wanted(f)
  )
  if (!feature) {
    throw new Error(
      `${flaw} found no baseline watercourse of type ${type} to move on this site ${TRY_ANOTHER_SEED}`
    )
  }
  return feature
}

const childrenOf = (site, parent) =>
  site.layers.rivers.postIntervention.filter((f) => f.parent === parent)

/**
 * Run a baseline watercourse on from its end, across the red line, to
 * `distance` metres outside it. Each post-intervention watercourse that
 * continues it to the same end is run on with it, so the two stages still
 * agree.
 */
function runOnOutside(site, flaw, feature, distance) {
  const ring = redlineRing(site)
  const end = feature.geometry.coordinates.at(-1)
  const outside = pointOutside(end, ring, distance)
  assertOutsideBy(flaw, outside, ring, distance)
  for (const line of [feature, ...childrenOf(site, feature)]) {
    const { coordinates } = line.geometry
    if (samePoint(coordinates.at(-1), end)) {
      setLine(line, [...coordinates, outside])
    }
  }
}

/**
 * Run the first baseline watercourse of `type` on from its end to `distance`
 * metres outside the red line, at both stages. Returns its Habitat Ref.
 */
export function extendOutside(site, flaw, type, distance) {
  const feature = baselineWatercourse(site, flaw, type)
  runOnOutside(site, flaw, feature, distance)
  return feature.values[HABITAT_REF]
}

/**
 * Leave a baseline watercourse with no type, and none of the values the
 * template blanks with it, and run it on from its end to `distance` metres
 * outside the red line. It takes the first with no
 * post-intervention part, so the missing type is at the baseline stage
 * alone; on a site where every watercourse has one, the first of them.
 * Returns its Habitat Ref.
 */
export function extendUntypedOutside(site, flaw, distance) {
  const { baseline } = site.layers.rivers
  const feature =
    baseline.find((f) => childrenOf(site, f).length === 0) ?? baseline[0]
  if (!feature) {
    throw new Error(
      `${flaw} found no baseline watercourse to leave untyped on this site ${TRY_ANOTHER_SEED}`
    )
  }
  for (const column of UNTYPED_BLANK_COLUMNS) {
    feature.values[column] = null
  }
  runOnOutside(site, flaw, feature, distance)
  return feature.values[HABITAT_REF]
}

const sameLine = (a, b) =>
  a.coordinates.length === b.coordinates.length &&
  a.coordinates.every((point, i) => samePoint(point, b.coordinates[i]))

/**
 * Redraw a baseline watercourse of `type` wholly outside the red line: along
 * the edge nearest its end, `distance` metres out. It takes the first whose
 * post-intervention parts, if it has any, follow its whole line, and redraws
 * them with it, so the two stages still agree. Returns its Habitat Ref.
 */
export function moveWhollyOutside(site, flaw, type, distance) {
  const feature = baselineWatercourse(site, flaw, type, (f) =>
    childrenOf(site, f).every((child) => sameLine(child.geometry, f.geometry))
  )
  const ring = redlineRing(site)
  const { at, along, outward } = nearestEdge(
    feature.geometry.coordinates.at(-1),
    ring
  )
  const coordinates = [-1, 1].map((way) => [
    at[0] +
      outward[0] * distance +
      along[0] * way * WHOLLY_OUTSIDE_HALF_LENGTH_M,
    at[1] +
      outward[1] * distance +
      along[1] * way * WHOLLY_OUTSIDE_HALF_LENGTH_M
  ])
  for (const point of coordinates) {
    assertOutsideBy(flaw, point, ring, distance)
  }
  for (const line of [feature, ...childrenOf(site, feature)]) {
    setLine(line, coordinates)
  }
  return feature.values[HABITAT_REF]
}
