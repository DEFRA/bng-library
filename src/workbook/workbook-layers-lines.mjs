/**
 * Workbook-driven writers for the line-feature layers (Hedgerows + Rivers).
 *
 * Both layers share:
 *   - the same random linestring generator
 *   - the same baseline-line derivation (cursor walks consecutive segments)
 *   - the same loop shape via `writeLineFeatureLayer`
 *
 * Per-layer specifics (column order, default values) live in small
 * `*Bindings` helpers — Sonar's S4144 duplicate-bodies rule is satisfied
 * because the loop is shared.
 */

import {
  envelopeFromCoords,
  expandEnvelope,
  filledArray,
  gpkgLineString,
  placeholders
} from '../gpkg-io/index.mjs'
import {
  HEDGEROWS_INSERT_COLUMNS,
  RIVERS_INSERT_COLUMNS,
  SRS_ID,
  registerLayer
} from '../bng-schema.mjs'
import {
  linestringLength,
  pickInteriorPoint,
  pointInRing,
  polygonArea,
  polygonCentroid,
  randBetween,
  randInt,
  randomAngle
} from '../geometry.mjs'
import {
  BASE_MAP,
  LOCATION_ON_SITE,
  SITE_NAME,
  SPATIAL_RISK_INSIDE_LPA,
  SURVEY_DATE,
  WORKBOOK_IMPORT_LABEL,
  WORKBOOK_SURVEY_DETAILS
} from './workbook-layers-shared.mjs'
import {
  CULVERT_ENCROACHMENT,
  CULVERT_TYPE
} from '../data/watercourse-encroachment.mjs'
import { baselineLinearAttribute, baselineLinearType } from '../retention.mjs'
import { lengthMetres } from '../measure/index.mjs'

// A baseline line's length as the service measures it, unrounded:
// linestringLength rounds to whole metres, which would cut the last piece of
// a line short of its row's length.
const measuredLength = (coords) =>
  lengthMetres({ type: 'LineString', coordinates: coords })

// ---------------------------------------------------------------------------
// Tunables for the random linestring sampler.
// ---------------------------------------------------------------------------

const LINESTRING_DEFAULT_MAX_ATTEMPTS = 20

// How many attempts at a gently bending walk before falling back to a folded
// path. A line that fits that way (the common case) is placed so; only lines
// too long to fit inside the compact boundary fold.
const WALK_ATTEMPTS_BEFORE_FOLD = 8

// Walk tunables. A line is laid leg by leg, turning a little at each vertex,
// so it bends like a hedgerow or stream yet measures exactly the length it
// was given: its length is the sum of its legs, however it turns. (Bending a
// line by pushing points sideways off a straight one, as this did before,
// always lengthens it: BMD-1278.)
const WALK_MIN_LEGS = 2
// randInt's upper bound is exclusive: 2 + randInt(0, 3) is 2, 3 or 4 legs.
const WALK_EXTRA_LEGS = 3
const WALK_MAX_TURN = Math.PI / 9
// Each leg's share of the length is drawn from [1, 1 + this] and normalised,
// so no leg is more than twice as long as another.
const WALK_LEG_SHARE_SPREAD = 1

// A row kept or enhanced from a baseline line that runs past the line's end
// by no more than this is cut to the line, which floating-point noise in the
// workbook's lengths can make a hair short. 1 mm, the tolerance a line is
// measured to.
const PIECE_LENGTH_TOLERANCE_M = 0.001

// Folded-path tunables. The boundary is no longer oversized to swallow the
// longest linear feature, so a long line is laid as a path that bends to stay
// inside it (hedgerows / rivers meander in reality). Because the boundary is
// convex, every leg between two interior vertices is itself fully interior, so
// the whole line is guaranteed inside the redline.
const FOLD_STEP_FRACTION = 0.4
const FOLD_MIN_STEP_M = 0.5
const FOLD_HEADING_TRIES = 12
// When a leg would leave the boundary, redirect back toward the interior
// (centroid) within ±this spread, then retry.
const FOLD_REDIRECT_SPREAD = Math.PI / 2
// Guard against runaway loops for pathological length-to-boundary ratios.
const FOLD_MAX_SEGMENTS = 256

// Whether a line fits inside the red line is a rule of the red line's area
// alone: at most 10 km of line a hectare, a pass about every metre (1 m of
// line per m²). It takes no random draw, so the same workbook fits, or does
// not, on every run, and a line within it is always placed (BMD-1281).
const MAX_LINE_M_PER_SQ_M = 1

// Serpentine tunables (see `serpentineLinestring`): the passes are spaced to
// hold a little more than the line, so it spreads across the whole site, and
// closer if the site's shape leaves them short. Each pass stops this far
// short of the red line, so its ends are inside it.
const SERPENTINE_FILL = 0.9
const SERPENTINE_MAX_HALVINGS = 20
const SERPENTINE_MARGIN_M = 0.05
const SERPENTINE_MARGIN_FRACTION = 0.01

/** The longest line that fits inside a red line of this area. */
export function maxLineLengthM(siteAreaM2) {
  return siteAreaM2 * MAX_LINE_M_PER_SQ_M
}

// The red line is scaled to its area in floating point, and its area is
// measured at grid coordinates in the hundreds of thousands, so it can
// measure a hair under it: a line exactly at the limit still fits. A
// millionth is a centimetre of line in a hectare.
const FIT_RELATIVE_TOLERANCE = 1e-6

/** Whether a line of this length fits inside a red line of this area. */
export function lengthFits(lengthM, siteAreaM2) {
  return lengthM <= maxLineLengthM(siteAreaM2) * (1 + FIT_RELATIVE_TOLERANCE)
}

/** Whether a line of this length fits inside the red line `ring`. */
function lineFits(ring, lengthM) {
  return lengthFits(lengthM, polygonArea(ring))
}

/**
 * Generate a linestring with vertices inside `boundaryRing` whose measured
 * length is `targetLengthM`, to floating-point precision, so the service
 * measures the length the metric row gives (BMD-1278). Tries a gently bending
 * walk first; if the line is too long to fit that way, falls back to a folded
 * path that turns back from the boundary, and if that fails too, to a
 * serpentine across the site, which always fits. All lay legs of known
 * length, so all measure exactly.
 *
 * A length that is not positive gets no line, nor does one longer than
 * `maxLineLengthM` allows for the red line's area: null, so no feature is
 * written for its row, and the run fails naming it (BMD-1281). Any other
 * length gets a line.
 */
function generateLinestringOfLength(
  boundaryRing,
  targetLengthM,
  maxAttempts = LINESTRING_DEFAULT_MAX_ATTEMPTS
) {
  if (!(targetLengthM > 0) || !lineFits(boundaryRing, targetLengthM)) {
    return null
  }
  const walk = generateWalkedLinestring(
    boundaryRing,
    targetLengthM,
    Math.min(maxAttempts, WALK_ATTEMPTS_BEFORE_FOLD)
  )
  if (walk) {
    return walk
  }
  return (
    generateFoldedLinestring(boundaryRing, targetLengthM, maxAttempts) ??
    serpentineLinestring(boundaryRing, targetLengthM)
  )
}

/**
 * A line of `targetLengthM` laid back and forth across the red line in
 * evenly spaced passes, like a mown lawn, joined end to end. Each pass is a
 * chord of the red line, stopped just inside it, and the boundary is convex,
 * so every leg is inside it. It takes no random draw, and it always fits: if
 * the passes fall short of the length, they are spaced closer until they
 * don't. Cut at the length, it measures exactly that.
 */
export function serpentineLinestring(ring, targetLengthM) {
  let spacing = (SERPENTINE_FILL * polygonArea(ring)) / targetLengthM
  for (let i = 0; i <= SERPENTINE_MAX_HALVINGS; i += 1) {
    const path = serpentinePath(ring, spacing)
    if (path.length >= 2 && measuredLength(path) >= targetLengthM) {
      return sliceLinestringSegment(path, 0, targetLengthM)
    }
    spacing /= 2
  }
  return null
}

/** Passes no more than `spacing` apart, alternating in direction. */
function serpentinePath(ring, spacing) {
  const [, , minY, maxY] = envelopeFromCoords(ring)
  const count = Math.max(1, Math.ceil((maxY - minY) / spacing))
  const step = (maxY - minY) / count
  const points = []
  let leftToRight = true
  for (let k = 0; k < count; k += 1) {
    const chord = chordAt(ring, minY + (k + 0.5) * step)
    if (chord) {
      points.push(...(leftToRight ? chord : chord.reverse()))
      leftToRight = !leftToRight
    }
  }
  return points
}

/**
 * The red line's chord along the horizontal line at `y`, stopped just
 * inside it at each end, as `[[x0, y], [x1, y]]`; null if too short.
 */
function chordAt(ring, y) {
  let x0 = Infinity
  let x1 = -Infinity
  // Every edge, the closing one too, whether or not the ring repeats its
  // first point (a repeated point makes an edge of no height, skipped).
  for (let i = 0; i < ring.length; i += 1) {
    const [ax, ay] = ring[i]
    const [bx, by] = ring[(i + 1) % ring.length]
    if ((ay <= y && y < by) || (by <= y && y < ay)) {
      const x = ax + ((y - ay) / (by - ay)) * (bx - ax)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
    }
  }
  const margin = Math.min(
    SERPENTINE_MARGIN_M,
    (x1 - x0) * SERPENTINE_MARGIN_FRACTION
  )
  if (!(x1 - x0 > 2 * margin)) {
    return null
  }
  return [
    [x0 + margin, y],
    [x1 - margin, y]
  ]
}

/**
 * Gently bending linestring: from a random interior start, 2–4 legs whose
 * lengths add up to `targetLengthM`, turning up to ±20° at each vertex.
 * Retries if any vertex falls outside the boundary; returns null if it never
 * fits.
 */
function generateWalkedLinestring(boundaryRing, targetLengthM, maxAttempts) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const start = pickInteriorPoint(boundaryRing)
    if (!start) {
      return null
    }
    const candidate = tryWalkFromStart(start, targetLengthM, boundaryRing)
    if (candidate) {
      return candidate
    }
  }
  return null
}

/** Diagonal extent of a ring's bounding box — a cheap "diameter" proxy. */
function boundaryDiameter(ring) {
  const [minX, maxX, minY, maxY] = envelopeFromCoords(ring)
  return Math.hypot(maxX - minX, maxY - minY)
}

/**
 * Fold a path of total length `targetLengthM` inside the boundary. Walks in
 * legs capped at a fraction of the boundary diameter, redirecting toward the
 * interior whenever a leg would escape, until the full length is laid down.
 */
function generateFoldedLinestring(boundaryRing, targetLengthM, maxAttempts) {
  const centroid = polygonCentroid(boundaryRing)
  const maxStep = foldMaxStep(boundaryRing)
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const start = pickInteriorPoint(boundaryRing)
    if (!start) {
      return null
    }
    const path = tryFoldedFromStart(
      boundaryRing,
      start,
      targetLengthM,
      maxStep,
      centroid
    )
    if (path) {
      return path
    }
  }
  return null
}

/**
 * A folded path of `targetLengthM` that starts at `start`, or null if none
 * stays inside the boundary in `maxAttempts` tries, each heading off a fresh
 * random way.
 */
function foldedLinestringFrom(boundaryRing, start, targetLengthM, maxAttempts) {
  const centroid = polygonCentroid(boundaryRing)
  const maxStep = foldMaxStep(boundaryRing)
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const path = tryFoldedFromStart(
      boundaryRing,
      start,
      targetLengthM,
      maxStep,
      centroid
    )
    if (path) {
      return path
    }
  }
  return null
}

/** The longest leg of a folded path: a share of the boundary's diameter. */
function foldMaxStep(boundaryRing) {
  return Math.max(
    FOLD_MIN_STEP_M,
    boundaryDiameter(boundaryRing) * FOLD_STEP_FRACTION
  )
}

function tryFoldedFromStart(ring, start, targetLengthM, maxStep, centroid) {
  const points = [start]
  let cur = start
  let heading = randomAngle()
  let remaining = targetLengthM
  let segments = 0
  while (remaining > 0 && segments < FOLD_MAX_SEGMENTS) {
    const len = foldLegLength(remaining, maxStep)
    const next = advanceInside(ring, cur, heading, len, centroid)
    if (!next) {
      return null
    }
    points.push(next.point)
    cur = next.point
    heading = next.heading
    // The last leg takes all that remains, so the legs add up to the target
    // exactly, without a rounding remainder left over.
    remaining = len === remaining ? 0 : remaining - len
    segments += 1
  }
  return remaining === 0 && points.length >= 2 ? points : null
}

/**
 * The next fold leg: a full step, or all that remains when that is no more
 * than a step. Where a full step would leave a stub shorter than
 * FOLD_MIN_STEP_M, the two legs share what remains instead, so the path
 * neither stops short nor ends in a sliver.
 */
function foldLegLength(remaining, maxStep) {
  if (remaining <= maxStep) {
    return remaining
  }
  if (remaining - maxStep < FOLD_MIN_STEP_M) {
    return remaining / 2
  }
  return maxStep
}

/**
 * Advance `len` metres from `from`. Continue along `heading` if that stays
 * inside the ring; otherwise aim back toward the interior (centroid) within a
 * spread and take the first heading that lands inside. Returns the new point +
 * heading, or null if no interior-bound leg of this length could be found.
 */
function advanceInside(ring, from, heading, len, centroid) {
  const straight = [
    from[0] + len * Math.cos(heading),
    from[1] + len * Math.sin(heading)
  ]
  if (pointInRing(straight, ring)) {
    return { point: straight, heading }
  }
  const toInterior = Math.atan2(centroid[1] - from[1], centroid[0] - from[0])
  for (let k = 0; k < FOLD_HEADING_TRIES; k += 1) {
    const h =
      toInterior + randBetween(-FOLD_REDIRECT_SPREAD, FOLD_REDIRECT_SPREAD)
    const point = [from[0] + len * Math.cos(h), from[1] + len * Math.sin(h)]
    if (pointInRing(point, ring)) {
      return { point, heading: h }
    }
  }
  return null
}

/**
 * Split `totalM` into `count` legs of random share. The last leg takes what
 * the others leave, so the legs add up to `totalM` exactly.
 */
function splitLength(totalM, count) {
  const shares = Array.from(
    { length: count },
    () => 1 + randBetween(0, WALK_LEG_SHARE_SPREAD)
  )
  const sum = shares.reduce((a, b) => a + b, 0)
  const legs = shares.map((share) => (totalM * share) / sum)
  legs[count - 1] = totalM - legs.slice(0, -1).reduce((a, b) => a + b, 0)
  return legs
}

function tryWalkFromStart(start, targetLengthM, boundaryRing) {
  const legs = splitLength(
    targetLengthM,
    WALK_MIN_LEGS + randInt(0, WALK_EXTRA_LEGS)
  )
  let heading = randomAngle()
  let cur = start
  const points = [start]
  for (const leg of legs) {
    heading += randBetween(-WALK_MAX_TURN, WALK_MAX_TURN)
    cur = [cur[0] + leg * Math.cos(heading), cur[1] + leg * Math.sin(heading)]
    // The boundary is convex, so a leg between two interior vertices is
    // interior too.
    if (!pointInRing(cur, boundaryRing)) {
      return null
    }
    points.push(cur)
  }
  return points
}

// ---------------------------------------------------------------------------
// Baseline-line slicing for the post-intervention derivation.
// ---------------------------------------------------------------------------

/**
 * Bucket baseline-derived post rows by baselineRef. Created rows are written
 * out directly with fresh geometry and don't appear in the returned groups.
 */
function bucketLinearPostRowsForDerivation(postRows, boundaryRing, out) {
  const groupsByBaseline = new Map()
  for (let i = 0; i < postRows.length; i += 1) {
    const r = postRows[i]
    if (r.retention === 'Created') {
      out[i] = generateLinestringOfLength(boundaryRing, r.lengthM)
    } else if (r.baselineRef) {
      if (!groupsByBaseline.has(r.baselineRef)) {
        groupsByBaseline.set(r.baselineRef, [])
      }
      groupsByBaseline.get(r.baselineRef).push({ row: r, postIndex: i })
    } else {
      // baseline-less, non-Created rows can't carry geometry — defensive no-op
    }
  }
  return groupsByBaseline
}

/**
 * Walk a cursor along `baseCoords` handing out consecutive segments to each
 * row in `group`, writing into `out`, each at its row's own length. Where
 * the rows together are longer than the baseline line, the row that runs
 * past its end carries on beyond it, and any row after starts where the line
 * ends: no length is cut to fit. Whether they are too long is
 * the service's to judge.
 */
function distributeBaselineLinestring(boundaryRing, baseCoords, group, out) {
  const totalLen = measuredLength(baseCoords)
  let cursor = 0
  for (const { row, postIndex } of group) {
    out[postIndex] = baselinePiece(
      boundaryRing,
      baseCoords,
      totalLen,
      cursor,
      row.lengthM
    )
    cursor += row.lengthM
  }
}

/**
 * The line for one post-intervention row kept or enhanced from a baseline
 * line: the next `lengthM` of the baseline line from `cursor`, or, where
 * that runs past the line's end, what is left of it and a folded path on
 * from its end for the rest. A row too long to fit inside the site gets no
 * line, as a baseline line does.
 */
function baselinePiece(boundaryRing, baseCoords, totalLen, cursor, lengthM) {
  // A row of no length, or a baseline line of none, has nothing to cut.
  if (totalLen === 0 || !(lengthM > 0)) {
    return baseCoords
  }
  if (cursor + lengthM <= totalLen + PIECE_LENGTH_TOLERANCE_M) {
    return (
      sliceLinestringSegment(baseCoords, cursor, cursor + lengthM) ?? baseCoords
    )
  }
  if (!lineFits(boundaryRing, lengthM)) {
    return null
  }
  return (
    pieceRunningPastEnd(boundaryRing, baseCoords, totalLen, cursor, lengthM) ??
    generateLinestringOfLength(boundaryRing, lengthM)
  )
}

/**
 * What is left of the baseline line after `cursor`, joined to a folded path
 * from its end that makes up the rest of `lengthM`; null if no such path
 * stays inside the boundary.
 */
function pieceRunningPastEnd(
  boundaryRing,
  baseCoords,
  totalLen,
  cursor,
  lengthM
) {
  const left = totalLen - cursor
  const kept =
    left > PIECE_LENGTH_TOLERANCE_M
      ? sliceLinestringSegment(baseCoords, cursor, totalLen)
      : null
  const head = kept ?? [baseCoords.at(-1)]
  const onward = foldedLinestringFrom(
    boundaryRing,
    head.at(-1),
    kept ? lengthM - left : lengthM,
    LINESTRING_DEFAULT_MAX_ATTEMPTS
  )
  return onward ? [...head, ...onward.slice(1)] : null
}

/**
 * Derive post-intervention linear coords (hedgerows / rivers) — reuses each
 * baseline linestring by walking a cursor along it and handing out
 * consecutive, non-overlapping segments to its post rows. No fresh sampling
 * for retained/enhanced rows that fit along their baseline line; Created
 * rows generate fresh, and rows that together run past the baseline line's
 * end carry on beyond it.
 */
export function derivePostInterventionLinearCoords(
  boundaryRing,
  baselineCoordsByRef,
  postRows
) {
  const out = filledArray(postRows.length)
  const groupsByBaseline = bucketLinearPostRowsForDerivation(
    postRows,
    boundaryRing,
    out
  )
  for (const [baselineRef, group] of groupsByBaseline) {
    const baseCoords = baselineCoordsByRef.get(baselineRef)
    if (baseCoords) {
      distributeBaselineLinestring(boundaryRing, baseCoords, group, out)
    }
  }
  return out
}

/**
 * Return the sub-linestring between distances `startM` and `endM` along
 * `coords`. Walks vertex-to-vertex, interpolating on the segments that the
 * start and end points fall on.
 */
function sliceLinestringSegment(coords, startM, endM) {
  if (!coords || coords.length < 2 || endM <= startM) {
    return null
  }
  const totalLen = measuredLength(coords)
  const sStart = Math.max(0, Math.min(startM, totalLen))
  const sEnd = Math.max(sStart, Math.min(endM, totalLen))
  // Any piece with length is drawn at that length, however short: a piece
  // given null would be drawn as the whole baseline line instead.
  if (sEnd <= sStart) {
    return null
  }
  return walkLinestringSlice(coords, sStart, sEnd)
}

/** Interpolate the point at distance `target` along a segment descriptor. */
function interpOnSegment(segment, target) {
  const { a, dx, dy, seg, segStart } = segment
  const t = seg === 0 ? 0 : (target - segStart) / seg
  return [a[0] + dx * t, a[1] + dy * t]
}

function walkLinestringSlice(coords, sStart, sEnd) {
  const out = []
  let acc = 0
  for (let i = 1; i < coords.length; i += 1) {
    const a = coords[i - 1]
    const b = coords[i]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const seg = Math.hypot(dx, dy)
    const segment = { a, b, dx, dy, seg, segStart: acc, segEnd: acc + seg }
    const result = appendSliceSegment(out, segment, sStart, sEnd)
    if (result === SLICE_DONE) {
      return out
    }
    if (result === SLICE_BREAK) {
      break
    }
    acc += seg
  }
  return out.length >= 2 ? out : null
}

const SLICE_CONTINUE = 0
const SLICE_DONE = 1
const SLICE_BREAK = 2

/**
 * One iteration of walkLinestringSlice: emits the start interpolation, any
 * pass-through vertex, and the end interpolation. Returns a marker telling
 * the caller whether to keep walking, stop with the result, or break out.
 */
function appendSliceSegment(out, segment, sStart, sEnd) {
  const { b, segStart, segEnd } = segment
  if (segEnd < sStart) {
    return SLICE_CONTINUE
  }
  if (segStart > sEnd) {
    return SLICE_BREAK
  }
  if (out.length === 0) {
    out.push(interpOnSegment(segment, sStart))
  }
  if (segEnd >= sEnd) {
    out.push(interpOnSegment(segment, sEnd))
    return SLICE_DONE
  }
  out.push([b[0], b[1]])
  return SLICE_CONTINUE
}

// ---------------------------------------------------------------------------
// Shared writer loop. Each per-mode writer just supplies a bindings function.
// ---------------------------------------------------------------------------

function writeLineFeatureLayer(db, sql, tableName, coordsList, rows, bindings) {
  const stmt = db.prepare(sql)
  const allEnvelope = [Infinity, -Infinity, Infinity, -Infinity]
  let written = 0
  for (let i = 0; i < rows.length; i += 1) {
    const coords = coordsList[i]
    if (coords) {
      expandEnvelope(allEnvelope, envelopeFromCoords(coords))
      stmt.run(...bindings(rows[i], coords))
      written += 1
    }
  }
  registerLayer(db, tableName, 'LINESTRING', written > 0 ? allEnvelope : null)
  return written
}

// ---------------------------------------------------------------------------
// Hedgerows
// ---------------------------------------------------------------------------

const HEDGEROWS_SQL = `
  INSERT INTO "Hedgerows" (
    geom, "Parcel Ref", "Baseline Hedge Type", "Baseline Condition",
    "Baseline Strategic Significance", "Retention Category",
    "Proposed Hedge Type", "Proposed Condition", "Proposed Strategic Significance",
    "Length", "Habitat created in advance/years",
    "Delay in starting habitat creation/years", "Spatial risk category",
    "Location", "Site Name", "Survey Date", "Survey Details", "Comments",
    "Mapped by", "Company", "Base Map",
    "Baseline Distinctiveness", "Proposed Distinctiveness"
  ) VALUES (${placeholders(HEDGEROWS_INSERT_COLUMNS)})
`

export function generateBaselineHedgerowGeometry(boundaryRing, baselineRows) {
  return generateBaselineLineGeometry(boundaryRing, baselineRows)
}

function generateBaselineLineGeometry(boundaryRing, baselineRows) {
  const coordsList = []
  const byRef = new Map()
  for (const row of baselineRows) {
    const coords = generateLinestringOfLength(boundaryRing, row.lengthM)
    coordsList.push(coords)
    if (coords) {
      byRef.set(row.baselineRef, coords)
    }
  }
  return { coordsList, byRef }
}

function hedgerowBaselineBindings(r, coords) {
  return [
    gpkgLineString(SRS_ID, coords),
    r.ref,
    r.type,
    r.condition,
    r.strategicSig,
    null, // Retention Category
    null, // Proposed Hedge Type
    null, // Proposed Condition
    null, // Proposed Strategic Significance
    // The legacy "Length" column is MEDIUMINT: whole metres, as the
    // post-intervention bindings write it. The line itself is drawn to the
    // row's unrounded length.
    Math.round(r.lengthM),
    null, // advance/years
    null, // delay/years
    null, // Spatial risk category
    null, // Location
    SITE_NAME,
    SURVEY_DATE,
    WORKBOOK_SURVEY_DETAILS,
    null, // Comments
    WORKBOOK_IMPORT_LABEL,
    WORKBOOK_IMPORT_LABEL,
    BASE_MAP,
    r.distinctiveness,
    null // Proposed Distinctiveness
  ]
}

function hedgerowPostBindings(r, coords) {
  return [
    gpkgLineString(SRS_ID, coords),
    r.ref,
    baselineLinearType(r.retention, r.baseline?.type),
    baselineLinearAttribute(r.retention, r.baseline?.condition),
    baselineLinearAttribute(r.retention, r.baseline?.strategicSig),
    r.retention,
    r.proposed.type,
    r.proposed.condition,
    r.proposed.strategicSig,
    Math.round(linestringLength(coords)),
    String(r.proposed.advanceYears ?? 0),
    String(r.proposed.delayYears ?? 0),
    SPATIAL_RISK_INSIDE_LPA,
    LOCATION_ON_SITE,
    SITE_NAME,
    SURVEY_DATE,
    WORKBOOK_SURVEY_DETAILS,
    null,
    WORKBOOK_IMPORT_LABEL,
    WORKBOOK_IMPORT_LABEL,
    BASE_MAP,
    baselineLinearAttribute(r.retention, r.baseline?.distinctiveness),
    r.proposed.distinctiveness
  ]
}

export function writeHedgerowsBaseline(db, coordsList, rows) {
  return writeLineFeatureLayer(
    db,
    HEDGEROWS_SQL,
    'Hedgerows',
    coordsList,
    rows,
    hedgerowBaselineBindings
  )
}

export function writeHedgerowsPostIntervention(db, coordsList, rows) {
  return writeLineFeatureLayer(
    db,
    HEDGEROWS_SQL,
    'Hedgerows',
    coordsList,
    rows,
    hedgerowPostBindings
  )
}

// ---------------------------------------------------------------------------
// Rivers
// ---------------------------------------------------------------------------

const RIVERS_SQL = `
  INSERT INTO "Rivers" (
    geom, "Parcel Ref", "Baseline River Type", "Baseline Condition",
    "Baseline Strategic Significance",
    "Baseline Encroachment into Watercourse",
    "Baseline Encroachment into riparian zone",
    "Retention Category", "Proposed River Type", "Proposed Condition",
    "Proposed Strategic Significance", "Length",
    "Habitat created in advance/years",
    "Delay in starting habitat creation/years",
    "Spatial risk category", "Location",
    "Proposed Encroachment into Watercourse",
    "Proposed Encroachment into riparian zone",
    "Site Name", "Survey Date", "Survey Details", "Comments",
    "Mapped by", "Company", "Base Map",
    "Enhancement Type", "Baseline Distinctiveness", "Proposed Distinctiveness"
  ) VALUES (${placeholders(RIVERS_INSERT_COLUMNS)})
`

const RIVER_ENCROACHMENT_NONE = 'No Encroachment'
const RIVER_ENCROACHMENT_RIPARIAN_NONE = 'No Encroachment/No Encroachment'
const RIVER_SPATIAL_RISK_DEFAULT = 'Within waterbody catchment'

export function generateBaselineRiverGeometry(boundaryRing, baselineRows) {
  return generateBaselineLineGeometry(boundaryRing, baselineRows)
}

// The encroachment fallbacks below are repeated by the native BNG Service
// workbook route (bng-service/native/site-from-workbook.mjs): change both.
function riverBaselineBindings(r, coords) {
  // Prefer the real encroachment read from the workbook. Fall back to the
  // fixed "N/A - Culvert" category for culverts (the workbook stores that same
  // literal, so this only matters if the column was blank), and otherwise leave
  // it null — the backend treats blank as the default multiplier.
  const isCulvert = r.type === CULVERT_TYPE
  const baselineWaterEncroachment =
    r.waterEncroachment ?? (isCulvert ? CULVERT_ENCROACHMENT : null)
  const baselineRiparianEncroachment =
    r.riparianEncroachment ?? (isCulvert ? CULVERT_ENCROACHMENT : null)
  return [
    gpkgLineString(SRS_ID, coords),
    r.ref,
    r.type,
    r.condition,
    r.strategicSig,
    baselineWaterEncroachment,
    baselineRiparianEncroachment,
    null,
    null,
    null,
    null,
    Math.round(r.lengthM), // MEDIUMINT, as for hedgerows
    null,
    null,
    null,
    null,
    null,
    null,
    SITE_NAME,
    SURVEY_DATE,
    WORKBOOK_SURVEY_DETAILS,
    null,
    WORKBOOK_IMPORT_LABEL,
    WORKBOOK_IMPORT_LABEL,
    BASE_MAP,
    null,
    r.distinctiveness,
    null
  ]
}

// Repeated by proposedEncroachment in bng-service/native/site-from-workbook.mjs.
function riverPostBindings(r, coords) {
  // Baseline side: prefer the real encroachment carried from the baseline
  // workbook row, then culvert-by-type, then the "No Encroachment" default. A
  // created watercourse has no baseline at all, so both baseline encroachment
  // columns end up "N/A" whatever is resolved here.
  // Proposed side: C-2 / C-3 carry the post-intervention encroachment; fall
  // back to culvert-by-type, then "No Encroachment". Baseline and proposed
  // are resolved from their own type, since retention may change it.
  const baselineIsCulvert = r.baseline?.type === CULVERT_TYPE
  const proposedIsCulvert = r.proposed.type === CULVERT_TYPE
  const baselineWaterEncroachment =
    r.baseline?.waterEncroachment ??
    (baselineIsCulvert ? CULVERT_ENCROACHMENT : RIVER_ENCROACHMENT_NONE)
  const baselineRiparianEncroachment =
    r.baseline?.riparianEncroachment ??
    (baselineIsCulvert
      ? CULVERT_ENCROACHMENT
      : RIVER_ENCROACHMENT_RIPARIAN_NONE)
  const proposedWaterEncroachment = proposedIsCulvert
    ? CULVERT_ENCROACHMENT
    : (r.proposed.waterEncroachment ?? RIVER_ENCROACHMENT_NONE)
  const proposedRiparianEncroachment = proposedIsCulvert
    ? CULVERT_ENCROACHMENT
    : (r.proposed.riparianEncroachment ?? RIVER_ENCROACHMENT_RIPARIAN_NONE)
  return [
    gpkgLineString(SRS_ID, coords),
    r.ref,
    baselineLinearType(r.retention, r.baseline?.type),
    baselineLinearAttribute(r.retention, r.baseline?.condition),
    baselineLinearAttribute(r.retention, r.baseline?.strategicSig),
    baselineLinearAttribute(r.retention, baselineWaterEncroachment),
    baselineLinearAttribute(r.retention, baselineRiparianEncroachment),
    r.retention,
    r.proposed.type,
    r.proposed.condition,
    r.proposed.strategicSig,
    Math.round(linestringLength(coords)),
    String(r.proposed.advanceYears ?? 0),
    String(r.proposed.delayYears ?? 0),
    RIVER_SPATIAL_RISK_DEFAULT,
    LOCATION_ON_SITE,
    proposedWaterEncroachment,
    proposedRiparianEncroachment,
    SITE_NAME,
    SURVEY_DATE,
    WORKBOOK_SURVEY_DETAILS,
    null,
    WORKBOOK_IMPORT_LABEL,
    WORKBOOK_IMPORT_LABEL,
    BASE_MAP,
    null,
    baselineLinearAttribute(r.retention, r.baseline?.distinctiveness),
    r.proposed.distinctiveness
  ]
}

export function writeRiversBaseline(db, coordsList, rows) {
  return writeLineFeatureLayer(
    db,
    RIVERS_SQL,
    'Rivers',
    coordsList,
    rows,
    riverBaselineBindings
  )
}

export function writeRiversPostIntervention(db, coordsList, rows) {
  return writeLineFeatureLayer(
    db,
    RIVERS_SQL,
    'Rivers',
    coordsList,
    rows,
    riverPostBindings
  )
}
