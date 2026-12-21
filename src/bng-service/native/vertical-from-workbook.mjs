/**
 * The vertical area habitats a metric workbook lists, as the BNG Service
 * template maps them: a line along the base of each structure, with its face
 * area typed in, on the Vertical Area Habitats layers.
 *
 * The Statutory Metric lists the five habitats it counts by vertical area
 * (the two green walls and the three intertidal hard structures) among its
 * area habitats on A-1, A-2 and A-3, but leaves them out of the site area.
 * So they are taken out of the workbook before its ground is drawn: a wall
 * takes no part of the red line, and a new wall needs no lost ground to stand
 * on. Each is drawn as a line of its own instead, inside the red line.
 *
 * - A baseline structure is a line. Its retained and enhanced parts are
 *   post-intervention features on the same line, linked to it; a lost part
 *   has none.
 * - A created structure (A-2) is a line of its own with no parent, as the
 *   template's own site generator writes a new wall.
 */

import { lineInsideRing, randBetween, randomAngle } from '../../geometry.mjs'
import {
  fateReconciles,
  habitatBaselineShape,
  habitatProposedFromBaseline,
  habitatProposedFromCreated,
  habitatProposedFromEnhancement,
  isHabitatConditionValid,
  makeRef
} from '../../workbook/workbook-rows.mjs'
import { verticalHabitatNames, withoutListNumber } from '../vocabulary.mjs'

const REF_PREFIX = 'V'
const RETAINED = 'Retained'
const ENHANCED = 'Enhanced'
const CREATED = 'Created'
const SUFFIX_LETTERS = 'abcdefghijklmnopqrstuvwxyz'
const SQ_M_PER_HECTARE = 10_000

// A line is as long as a wall of this height with the typed face area, up to
// MAX_LINE_M, and is shortened until it fits inside the red line. Its length
// is only drawn: the service values the structure on its typed Area.
const NOMINAL_HEIGHT_M = 5
const MAX_LINE_M = 60
const MIN_LINE_M = 1
const PLACEMENT_ATTEMPTS = 50
const SHORTEN_FACTOR = 0.5

let verticalNames = null

/** Whether a workbook row's habitat is one the Metric counts by vertical area. */
export function isVerticalHabitat(broad, type) {
  verticalNames ??= new Set(verticalHabitatNames())
  return verticalNames.has(`${broad} - ${withoutListNumber(type)}`)
}

const isVerticalRow = (row) => isVerticalHabitat(row.broad, row.type)

/**
 * Split a parsed workbook into its ground and its vertical area habitats.
 *
 * @param {object} workbook  as readMetricWorkbook returns it
 * @returns {{ workbook: object, vertical: { baseline: object[], created: object[], enhancements: object[] } }}
 *   `workbook` is a copy with the vertical area habitats left out of
 *   `habitats`; `vertical` holds them, each sheet's rows in its own order
 */
export function separateVerticalHabitats(workbook) {
  const { baseline, created, enhancements } = workbook.habitats
  const verticalRefs = new Set(
    baseline.filter(isVerticalRow).map((b) => String(b.ref))
  )
  const ofVertical = (e) => verticalRefs.has(String(e.baselineRef))
  return {
    workbook: {
      ...workbook,
      habitats: {
        baseline: baseline.filter((b) => !isVerticalRow(b)),
        created: created.filter((c) => !isVerticalRow(c)),
        enhancements: enhancements.filter((e) => !ofVertical(e))
      }
    },
    vertical: {
      baseline: baseline.filter(isVerticalRow),
      created: created.filter(isVerticalRow),
      enhancements: enhancements.filter(ofVertical)
    }
  }
}

/** A ref no row has taken yet: V001, V002, … after the baseline rows' own. */
function freshRefs(taken) {
  let next = 1
  return () => {
    while (taken.has(makeRef(REF_PREFIX, next))) {
      next += 1
    }
    const ref = makeRef(REF_PREFIX, next)
    taken.add(ref)
    return ref
  }
}

/**
 * The kept parts of one baseline structure: retained, then enhanced. An
 * enhanced part whose proposed habitat is not vertical is marked `notVertical`:
 * no layer of the template can hold it (the vertical layers do not offer the
 * habitat, and the area habitat layers do not hold a structure), so the run
 * names it and fails rather than leave it out.
 */
function keptParts(b, enhancement) {
  const parts = []
  if (b.areaRetained > 0) {
    parts.push({
      retention: RETAINED,
      area: b.areaRetained,
      proposed: habitatProposedFromBaseline(b)
    })
  }
  if (b.areaEnhanced > 0) {
    const proposed = habitatProposedFromEnhancement(b, enhancement)
    parts.push({
      retention: ENHANCED,
      area: b.areaEnhanced,
      proposed,
      notVertical: !isVerticalHabitat(proposed.broad, proposed.type)
    })
  }
  return parts
}

function suffixed(ref, parts) {
  return parts.map((part, i) => ({
    ...part,
    ref: parts.length > 1 ? `${ref}${SUFFIX_LETTERS[i]}` : ref
  }))
}

function validUnderStrict(strict, broad, type, condition) {
  return !strict || isHabitatConditionValid(broad, type, condition)
}

/**
 * The rows of the vertical area habitats: each baseline structure, and the
 * post-intervention features its kept parts and the created ones become.
 *
 * @param {{ baseline: object[], created: object[], enhancements: object[] }} vertical
 * @param {{ strict?: boolean, postIntervention?: boolean }} [options]
 * @returns {{ baseline: object[], post: object[], notVerticalParts: object[], skipReasons: string[], warnings: string[] }}
 *   a post row's `parentIndex` is its baseline row's index, or null for a
 *   created structure; `notVerticalParts` are the enhanced parts whose
 *   proposed habitat is not vertical, which no layer can hold
 */
export function buildVerticalRows(
  vertical,
  { strict = false, postIntervention = true } = {}
) {
  const skipReasons = []
  const warnings = []
  const notVerticalParts = []
  const enhancementOf = new Map(
    vertical.enhancements.map((e) => [String(e.baselineRef), e])
  )
  const baseline = []
  const post = []
  for (const b of vertical.baseline) {
    if (!validUnderStrict(strict, b.broad, b.type, b.condition)) {
      skipReasons.push(
        `baseline vertical area habitat ref ${b.ref}: invalid (habitat, condition) under --strict-habitats`
      )
      continue
    }
    const ref = makeRef(REF_PREFIX, b.ref)
    const parentIndex = baseline.length
    baseline.push({ ref, area: b.area, baseline: habitatBaselineShape(b) })
    if (!postIntervention) {
      continue
    }
    if (!fateReconciles(b.area, b.areaRetained, b.areaEnhanced, b.areaLost)) {
      warnings.push(
        `vertical area habitat ref ${b.ref}: area accounting off (total=${b.area} retained=${b.areaRetained} enhanced=${b.areaEnhanced} lost=${b.areaLost})`
      )
    }
    const parts = keptParts(b, enhancementOf.get(String(b.ref)))
    for (const { notVertical, ...part } of suffixed(ref, parts)) {
      if (notVertical) {
        notVerticalParts.push(part)
      } else {
        post.push({ ...part, parentIndex })
      }
    }
  }
  if (postIntervention) {
    const nextRef = freshRefs(new Set(baseline.map((b) => b.ref)))
    for (const c of vertical.created) {
      if (!validUnderStrict(strict, c.broad, c.type, c.condition)) {
        skipReasons.push(
          `created vertical area habitat ref ${c.ref}: invalid (habitat, condition) under --strict-habitats`
        )
        continue
      }
      post.push({
        ref: nextRef(),
        retention: CREATED,
        area: c.area,
        proposed: habitatProposedFromCreated(c),
        parentIndex: null
      })
    }
  }
  return { baseline, post, notVerticalParts, skipReasons, warnings }
}

function ringBounds(ring) {
  const xs = ring.map(([x]) => x)
  const ys = ring.map(([, y]) => y)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys)
  }
}

function tryLine(ring, bounds, length) {
  for (let attempt = 0; attempt < PLACEMENT_ATTEMPTS; attempt += 1) {
    const start = [
      randBetween(bounds.minX, bounds.maxX),
      randBetween(bounds.minY, bounds.maxY)
    ]
    const angle = randomAngle()
    const end = [
      start[0] + length * Math.cos(angle),
      start[1] + length * Math.sin(angle)
    ]
    const middle = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]
    if (lineInsideRing([start, middle, end], ring)) {
      return [start, end]
    }
  }
  return null
}

/**
 * A straight line inside the red line for a structure of `areaHa` hectares,
 * or null if not even a short one fits.
 */
export function wallLineInRing(ring, areaHa) {
  const bounds = ringBounds(ring)
  const wanted = (areaHa * SQ_M_PER_HECTARE) / NOMINAL_HEIGHT_M
  let length = Math.min(Math.max(wanted, MIN_LINE_M), MAX_LINE_M)
  while (length >= MIN_LINE_M) {
    const line = tryLine(ring, bounds, length)
    if (line) {
      return line
    }
    length *= SHORTEN_FACTOR
  }
  return null
}

/**
 * Draw a line for each baseline structure and each created one. A kept part
 * is drawn on its parent's line.
 *
 * @returns {{ baseline: (number[][] | null)[], post: (number[][] | null)[] }}
 */
export function drawVerticalLines(ring, rows) {
  const baseline = rows.baseline.map((row) => wallLineInRing(ring, row.area))
  const post = rows.post.map((row) =>
    row.parentIndex === null
      ? wallLineInRing(ring, row.area)
      : baseline[row.parentIndex]
  )
  return { baseline, post }
}
