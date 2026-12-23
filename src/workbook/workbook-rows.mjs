/**
 * Workbook → row builders. Two flavours:
 *   - buildBaselineRows(wb)         — what an ecologist would upload at the
 *                                     baseline stage. Only A-1 / B-1 / C-1
 *                                     rows, no proposed data, no retention.
 *   - buildPostInterventionRows(wb) — the proposed end-state, derived row by
 *                                     row from A-1 / B-1 / C-1 per-fate
 *                                     columns (areaRetained / areaEnhanced /
 *                                     areaLost and the length equivalents)
 *                                     plus A-2 / B-2 / C-2 created entries
 *                                     and A-3 / B-3 / C-3 enhancement
 *                                     attributes.
 *
 * Pure data transformations. No SQL, no geometry — just shaping workbook
 * rows into the structure the writer modules consume.
 */

import {
  CONDITION_SCORES as metricConditionScores,
  DISTINCTIVENESS_CATEGORIES as metricDistinctiveness,
  WATERCOURSE_ENCROACHMENT_MULTIPLIER,
  WATERCOURSE_RIPARIAN_ENCROACHMENT_MULTIPLIER,
  isRecognisedEncroachmentValue
} from '../metric/index.mjs'

// ---------------------------------------------------------------------------
// Ref formatting
// ---------------------------------------------------------------------------

// Width of the zero-padded numeric suffix used in feature reference codes
// (e.g. H001, HG003, T012). Kept consistent across all layers and generators.
export const FEATURE_REF_PAD = 3
export const FEATURE_REF_PAD_CHAR = '0'

// Pad helper for letter-suffix derived refs (e.g. H001 → H001a / H001b).
export function makeRef(prefix, baselineRef, suffix) {
  const num = String(baselineRef).padStart(
    FEATURE_REF_PAD,
    FEATURE_REF_PAD_CHAR
  )
  return `${prefix}${num}${suffix ?? ''}`
}

// ---------------------------------------------------------------------------
// Fate-area reconciliation
// ---------------------------------------------------------------------------

// 0.5% relative, with a 1 m² absolute floor (0.0001 ha). See plan decision 4.
export const FATE_AREA_RELATIVE_TOLERANCE = 0.005
export const FATE_AREA_ABSOLUTE_FLOOR_HA = 0.0001

export function fateReconciles(total, retained, enhanced, lost) {
  const sum = (retained ?? 0) + (enhanced ?? 0) + (lost ?? 0)
  const tol = Math.max(
    total * FATE_AREA_RELATIVE_TOLERANCE,
    FATE_AREA_ABSOLUTE_FLOOR_HA
  )
  return Math.abs(total - sum) <= tol
}

// ---------------------------------------------------------------------------
// Habitat metric-table validation
// ---------------------------------------------------------------------------

export function isHabitatConditionValid(broad, type, condition) {
  const key = `${broad} - ${type}`
  if (!metricDistinctiveness[key]) {
    return false
  }
  const conds = metricConditionScores[key]
  if (!conds) {
    return false
  }
  const v = conds[condition]
  return typeof v === 'number'
}

// ---------------------------------------------------------------------------
// Shared shape builders. The baseline + proposed sub-objects are constructed
// many times across the row builders; centralising the shapes keeps the
// builders short and the column-set obvious.
// ---------------------------------------------------------------------------

export function habitatBaselineShape(b) {
  return {
    broad: b.broad,
    type: b.type,
    distinctiveness: b.distinctiveness,
    condition: b.condition,
    strategicSig: b.strategicSignificance
  }
}

export function habitatProposedFromBaseline(b) {
  return { ...habitatBaselineShape(b), advanceYears: 0, delayYears: 0 }
}

export function habitatProposedFromCreated(c) {
  return {
    broad: c.broad,
    type: c.type,
    distinctiveness: c.distinctiveness,
    condition: c.condition,
    strategicSig: c.strategicSignificance,
    advanceYears: c.advanceYears ?? 0,
    delayYears: c.delayYears ?? 0
  }
}

export function habitatProposedFromEnhancement(b, enh) {
  return {
    broad: enh?.proposedBroad ?? b.broad,
    type: enh?.proposedType ?? b.type,
    distinctiveness: enh?.proposedDistinctiveness ?? b.distinctiveness,
    condition: enh?.proposedCondition ?? b.condition,
    strategicSig: enh?.proposedStrategicSignificance ?? b.strategicSignificance,
    advanceYears: enh?.advanceYears ?? 0,
    delayYears: enh?.delayYears ?? 0
  }
}

function linearAttributeShape(b) {
  return {
    type: b.type,
    distinctiveness: b.distinctiveness,
    condition: b.condition,
    strategicSig: b.strategicSignificance,
    waterEncroachment: b.waterEncroachment ?? null,
    riparianEncroachment: b.riparianEncroachment ?? null
  }
}

function linearProposedFromEnh(b, enh) {
  return {
    type: enh?.proposedType ?? b.type,
    distinctiveness: enh?.proposedDistinctiveness ?? b.distinctiveness,
    condition: enh?.proposedCondition ?? b.condition,
    strategicSig: enh?.proposedStrategicSignificance ?? b.strategicSignificance,
    advanceYears: enh?.advanceYears ?? 0,
    delayYears: enh?.delayYears ?? 0,
    // C-3 proposed encroachment when present; otherwise keep the baseline
    // values (retained rows, or an enhancement that did not record a change).
    waterEncroachment:
      enh?.proposedWaterEncroachment ?? b.waterEncroachment ?? null,
    riparianEncroachment:
      enh?.proposedRiparianEncroachment ?? b.riparianEncroachment ?? null
  }
}

function linearProposedFromCreated(c) {
  return {
    type: c.type,
    distinctiveness: c.distinctiveness,
    condition: c.condition,
    strategicSig: c.strategicSignificance,
    advanceYears: c.advanceYears ?? 0,
    delayYears: c.delayYears ?? 0,
    waterEncroachment: c.waterEncroachment ?? null,
    riparianEncroachment: c.riparianEncroachment ?? null
  }
}

// ---------------------------------------------------------------------------
// Baseline row builder
// ---------------------------------------------------------------------------

function mapBaselineHabitat(b) {
  return {
    ref: makeRef('H', b.ref),
    baselineRef: String(b.ref),
    area: b.area,
    ...habitatBaselineShape(b)
  }
}

function mapBaselineLinear(prefix, row) {
  return {
    ref: makeRef(prefix, row.ref),
    baselineRef: String(row.ref),
    type: row.type,
    lengthM: row.lengthM,
    distinctiveness: row.distinctiveness,
    condition: row.condition,
    strategicSig: row.strategicSignificance,
    waterEncroachment: row.waterEncroachment ?? null,
    riparianEncroachment: row.riparianEncroachment ?? null
  }
}

function mapBaselineTree(t) {
  return {
    ref: makeRef('T', t.ref),
    baselineRef: String(t.ref),
    type: t.type,
    distinctiveness: t.distinctiveness,
    condition: t.condition,
    strategicSig: t.strategicSignificance,
    // Total baseline area (hectares). The tree writer decomposes this into
    // size bands so each emitted point carries a realistic size.
    area: t.area
  }
}

/**
 * Build baseline rows from a workbook. Each layer's output is the raw A-1 /
 * B-1 / C-1 / individual-trees-baseline content with no post-intervention
 * data attached.
 */
export function buildBaselineRows(wb, { strict = false } = {}) {
  const skipReasons = []
  const habitats = []
  for (const b of wb.habitats.baseline) {
    if (strict && !isHabitatConditionValid(b.broad, b.type, b.condition)) {
      skipReasons.push(
        `baseline habitat ref ${b.ref}: invalid (habitat, condition) under --strict-habitats`
      )
      continue
    }
    habitats.push(mapBaselineHabitat(b))
  }
  return {
    habitats,
    hedgerows: wb.hedgerows.baseline.map((h) => mapBaselineLinear('HG', h)),
    rivers: wb.watercourses.baseline.map((r) => mapBaselineLinear('R', r)),
    trees: wb.trees.baseline.map(mapBaselineTree),
    skipReasons
  }
}

// ---------------------------------------------------------------------------
// Post-intervention row builder. Composed from small per-pass helpers; the
// public entry point just wires them together for each layer.
// ---------------------------------------------------------------------------

const SUFFIX_LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/**
 * Filter A-1 baseline rows under --strict-habitats and accumulate skip /
 * accounting warnings.
 */
function filterEligibleBaselines(baseline, strict, skipReasons, warnings) {
  const out = []
  for (const b of baseline) {
    if (strict && !isHabitatConditionValid(b.broad, b.type, b.condition)) {
      skipReasons.push(
        `baseline habitat ref ${b.ref}: invalid (habitat, condition) under --strict-habitats`
      )
      continue
    }
    if (!fateReconciles(b.area, b.areaRetained, b.areaEnhanced, b.areaLost)) {
      warnings.push(
        `habitat ref ${b.ref}: area accounting off (total=${b.area} retained=${b.areaRetained} enhanced=${b.areaEnhanced} lost=${b.areaLost})`
      )
    }
    out.push(b)
  }
  return out
}

/** Filter A-2 created rows under --strict-habitats. */
function filterEligibleCreated(created, strict, skipReasons) {
  const idxs = []
  for (let i = 0; i < created.length; i++) {
    const c = created[i]
    if (strict && !isHabitatConditionValid(c.broad, c.type, c.condition)) {
      skipReasons.push(
        `created habitat ref ${c.ref}: invalid (habitat, condition) under --strict-habitats`
      )
      continue
    }
    idxs.push(i)
  }
  return idxs
}

/**
 * Greedy lost→created matching. Each created row (largest first) goes whole
 * onto the baseline parcel whose remaining lost area is the largest
 * sufficient match. A created row no single parcel has room for, but that
 * the lost area left on all of them together does, is then split across
 * them, largest first: one piece on each, as the template records a habitat
 * created over more than one lost parcel. A row there is not room for at
 * all is left unassigned (more is created than lost), and is drawn from
 * whatever lost ground is left, so it fails as drawn short.
 *
 * Returns Map<createdIdx, Array<{ ref, area }>>: the baseline parcels a
 * created row is placed on, and how much of it (ha) goes on each.
 */
function assignCreatedToBaselines(
  eligibleBaselines,
  created,
  eligibleCreatedIdxs
) {
  const lostRemaining = new Map()
  for (const b of eligibleBaselines) {
    if (b.areaLost > 0) {
      lostRemaining.set(String(b.ref), b.areaLost)
    }
  }
  const assignment = new Map()
  const sortedByAreaDesc = eligibleCreatedIdxs
    .slice()
    .filter((idx) => (created[idx].area ?? 0) > 0)
    .sort((a, b) => created[b].area - created[a].area)
  for (const idx of sortedByAreaDesc) {
    const needed = created[idx].area
    const best = findBestBaselineForCreated(lostRemaining, needed)
    if (best != null) {
      assignment.set(idx, [{ ref: best.ref, area: needed }])
      lostRemaining.set(best.ref, best.remaining - needed)
    }
  }
  for (const idx of sortedByAreaDesc) {
    if (!assignment.has(idx)) {
      const pieces = splitAcrossLostArea(lostRemaining, created[idx].area)
      if (pieces) {
        assignment.set(idx, pieces)
      }
    }
  }
  return assignment
}

/**
 * Split `needed` ha across the parcels' remaining lost area, largest first,
 * taking it from `lostRemaining`; null, taking nothing, if they do not hold
 * it all between them. A last piece smaller than the floor (1 m²) is left
 * off, as the reader's own area accounting allows.
 */
function splitAcrossLostArea(lostRemaining, needed) {
  const byRoom = [...lostRemaining]
    .filter(([, remaining]) => remaining > FATE_AREA_ABSOLUTE_FLOOR_HA)
    .sort(([, a], [, b]) => b - a)
  const room = byRoom.reduce((sum, [, remaining]) => sum + remaining, 0)
  if (byRoom.length < 2 || room + FATE_AREA_ABSOLUTE_FLOOR_HA < needed) {
    return null
  }
  const pieces = []
  let left = needed
  for (const [ref, remaining] of byRoom) {
    if (left <= FATE_AREA_ABSOLUTE_FLOOR_HA) {
      break
    }
    const take =
      left - remaining <= FATE_AREA_ABSOLUTE_FLOOR_HA ? left : remaining
    pieces.push({ ref, area: take })
    lostRemaining.set(ref, remaining - take)
    left -= take
  }
  return pieces
}

function findBestBaselineForCreated(lostRemaining, needed) {
  let bestRef = null
  let bestRemaining = -Infinity
  for (const [ref, remaining] of lostRemaining) {
    if (
      remaining + FATE_AREA_ABSOLUTE_FLOOR_HA >= needed &&
      remaining > bestRemaining
    ) {
      bestRef = ref
      bestRemaining = remaining
    }
  }
  return bestRef == null ? null : { ref: bestRef, remaining: bestRemaining }
}

/** Build the proposed-side payload for an A-3 enhancement, applying strict. */
function planEnhancementProposed(b, baselineRef, habEnh, strict, skipReasons) {
  if (b.areaEnhanced <= 0) {
    return null
  }
  const proposed = habitatProposedFromEnhancement(b, habEnh.get(baselineRef))
  if (
    strict &&
    !isHabitatConditionValid(proposed.broad, proposed.type, proposed.condition)
  ) {
    skipReasons.push(
      `enhanced habitat ref ${baselineRef}: invalid proposed (habitat, condition) under --strict-habitats`
    )
    return null
  }
  return proposed
}

/** Emit a retained-slice row. */
function emitRetainedRow(b, baselineRef, suffix) {
  return {
    ref: makeRef('H', baselineRef, suffix),
    baselineRef,
    retention: 'Retained',
    area: b.areaRetained,
    baseline: habitatBaselineShape(b),
    proposed: habitatProposedFromBaseline(b)
  }
}

/** Emit an enhanced-slice row. */
function emitEnhancedRow(b, baselineRef, suffix, proposed) {
  return {
    ref: makeRef('H', baselineRef, suffix),
    baselineRef,
    retention: 'Enhanced',
    area: b.areaEnhanced,
    baseline: habitatBaselineShape(b),
    proposed
  }
}

/** The metric's A-2 row a created row comes from: its ref and whole area. */
function createdSource(c) {
  return { ref: String(c.ref), area: c.area }
}

/**
 * Emit a created-slice row (lineage-linked to a baseline parcel). Internal
 * retention stays "Created" so the writer's geometry partitioner can match
 * it against the parent's lost-area budget; the gpkg-written retention
 * column is translated to "Lost" at write time (NE-template convention).
 *
 * `area` is the part of the created habitat placed on this parcel's lost
 * area: all of it, or one piece of a habitat split across more than one
 * lost parcel. `created` names the metric's A-2 row it comes from, by its
 * own ref and whole area, so a message about the row can point the user at
 * the figure in their workbook rather than at a generated ref or a piece.
 */
function emitLinkedCreatedRow(b, c, baselineRef, suffix, area = c.area) {
  return {
    ref: makeRef('H', baselineRef, suffix),
    baselineRef,
    retention: 'Created',
    area,
    created: createdSource(c),
    baseline: habitatBaselineShape(b),
    proposed: habitatProposedFromCreated(c)
  }
}

/** Emit a created-only row with a fresh sequential ref. Self-similar baseline
 *  shape keeps the row self-contained for downstream calculators. */
function emitUnassignedCreatedRow(c, freshRefIndex) {
  return {
    ref: makeRef('H', freshRefIndex),
    baselineRef: null,
    retention: 'Created',
    area: c.area,
    created: createdSource(c),
    baseline: habitatBaselineShape(c),
    proposed: habitatProposedFromCreated(c)
  }
}

/**
 * Per-baseline emission: retained, enhanced, then any assigned-created in
 * original A-2 order. Suffix letters allocated only when a baseline expands
 * to more than one surviving row.
 */
function emitRowsForBaseline(
  b,
  baselineRef,
  assignedCreated,
  created,
  habEnh,
  strict,
  skipReasons
) {
  const proposed = planEnhancementProposed(
    b,
    baselineRef,
    habEnh,
    strict,
    skipReasons
  )
  const sliceCount =
    (b.areaRetained > 0 ? 1 : 0) + (proposed ? 1 : 0) + assignedCreated.length
  const useSuffix = sliceCount > 1
  let suffixIdx = 0
  const nextSuffix = () => {
    if (!useSuffix) {
      return ''
    }
    const s = SUFFIX_LETTERS[suffixIdx]
    suffixIdx += 1
    return s
  }

  const rows = []
  if (b.areaRetained > 0) {
    rows.push(emitRetainedRow(b, baselineRef, nextSuffix()))
  }
  if (proposed) {
    rows.push(emitEnhancedRow(b, baselineRef, nextSuffix(), proposed))
  }
  for (const { idx, area } of assignedCreated) {
    rows.push(
      emitLinkedCreatedRow(b, created[idx], baselineRef, nextSuffix(), area)
    )
  }
  return rows
}

function buildHabitatPostRows(wb, strict, skipReasons, warnings) {
  const habEnh = new Map()
  for (const e of wb.habitats.enhancements) {
    habEnh.set(String(e.baselineRef), e)
  }
  const eligibleBaselines = filterEligibleBaselines(
    wb.habitats.baseline,
    strict,
    skipReasons,
    warnings
  )
  const eligibleCreatedIdxs = filterEligibleCreated(
    wb.habitats.created,
    strict,
    skipReasons
  )
  const createdAssignment = assignCreatedToBaselines(
    eligibleBaselines,
    wb.habitats.created,
    eligibleCreatedIdxs
  )

  const habitats = []
  for (const b of eligibleBaselines) {
    const baselineRef = String(b.ref)
    const assignedCreated = [...createdAssignment.entries()]
      .flatMap(([idx, pieces]) =>
        pieces
          .filter((piece) => piece.ref === baselineRef)
          .map((piece) => ({ idx, area: piece.area }))
      )
      .sort((a, b2) => a.idx - b2.idx)
    habitats.push(
      ...emitRowsForBaseline(
        b,
        baselineRef,
        assignedCreated,
        wb.habitats.created,
        habEnh,
        strict,
        skipReasons
      )
    )
  }

  let createdSeq = wb.habitats.baseline.length + 1
  for (const idx of eligibleCreatedIdxs) {
    if (createdAssignment.has(idx)) {
      continue
    }
    habitats.push(
      emitUnassignedCreatedRow(wb.habitats.created[idx], createdSeq)
    )
    createdSeq += 1
  }
  return habitats
}

/**
 * Build post-intervention rows from a workbook. Each baseline row may expand
 * into multiple rows: a retained slice, an enhanced slice, plus any A-2
 * created parcels matched against that baseline's lost-area budget.
 *
 * Suffix scheme:
 *   - A baseline parcel with a single surviving slice keeps its ref unchanged
 *     (`H001`).
 *   - Multiple slices get suffix letters in order: retained → `H001a`,
 *     enhanced → `H001b`, then any assigned-created → `H001c`, `H001d`, …
 *   - Unassigned created parcels (workbook A-2 rows that didn't fit any
 *     baseline's lost-area budget) get fresh refs continuing the numeric
 *     sequence after the highest baseline ref.
 *
 * Lost→created matching is greedy: sort created rows largest-first, then
 * for each pick the baseline parcel whose remaining lost capacity is the
 * largest sufficient match. Capacity is tracked in hectares and decremented
 * per assignment. A created row no one parcel has room for is split across
 * the lost area left on several, one linked piece on each (`H005c`,
 * `H006b`), when together they hold it.
 */
export function buildPostInterventionRows(wb, { strict = false } = {}) {
  const skipReasons = []
  const warnings = []

  const hedgeEnh = new Map()
  for (const e of wb.hedgerows.enhancements) {
    hedgeEnh.set(String(e.baselineRef), e)
  }
  const riverEnh = new Map()
  for (const e of wb.watercourses.enhancements) {
    riverEnh.set(String(e.baselineRef), e)
  }

  const habitats = buildHabitatPostRows(wb, strict, skipReasons, warnings)
  const hedgerows = buildLinearPostIntervention({
    baseline: wb.hedgerows.baseline,
    created: wb.hedgerows.created,
    enhMap: hedgeEnh,
    refPrefix: 'HG',
    warnings
  })
  const rivers = buildLinearPostIntervention({
    baseline: wb.watercourses.baseline,
    created: wb.watercourses.created,
    enhMap: riverEnh,
    refPrefix: 'R',
    mayRemeander: true,
    warnings
  })
  const trees = buildTreePostRows(wb)

  return { habitats, hedgerows, rivers, trees, skipReasons, warnings }
}

// ---------------------------------------------------------------------------
// Linear features (hedgerows, rivers)
// ---------------------------------------------------------------------------

function makeLinearRow(
  b,
  lengthM,
  retention,
  refPrefix,
  suffix = '',
  enh = null
) {
  return {
    ref: makeRef(refPrefix, b.ref, suffix),
    baselineRef: String(b.ref),
    retention,
    lengthM,
    baseline: linearAttributeShape(b),
    proposed: linearProposedFromEnh(b, enh)
  }
}

function makeCreatedLinearRow(c, refPrefix, freshRefIndex) {
  return {
    ref: makeRef(refPrefix, freshRefIndex),
    baselineRef: null,
    retention: 'Created',
    lengthM: c.lengthM,
    baseline: linearAttributeShape(c),
    proposed: linearProposedFromCreated(c)
  }
}

// The most a re-meander may lengthen a channel before its lengths are
// warned about anyway. A highly sinuous river runs about 3 times the length
// of its valley; a length entered in metres where kilometres belong is 1000
// times too long.
const MAX_REMEANDER_FACTOR = 3

/**
 * A re-meandered watercourse, as the Metric records one: no loss, and an
 * enhanced length that takes it past its baseline length, while what is
 * retained does not (user guide, Watercourse enhancement; BMD-1212). One
 * lengthened more than MAX_REMEANDER_FACTOR times is not taken as one.
 */
function isRemeandered(b, { retainedM, enhancedM, lostM }, tol) {
  const totalM = retainedM + enhancedM
  return (
    lostM === 0 &&
    enhancedM > 0 &&
    retainedM <= b.lengthM + tol &&
    totalM > b.lengthM &&
    totalM <= b.lengthM * MAX_REMEANDER_FACTOR
  )
}

function warnIfLinearAccountingOff(
  b,
  { retainedM, enhancedM, lostM },
  { refPrefix, mayRemeander },
  warnings
) {
  const totalReconciled = retainedM + enhancedM + lostM
  if (totalReconciled <= 0) {
    return
  }
  const tol = Math.max(b.lengthM * FATE_AREA_RELATIVE_TOLERANCE, 1)
  if (mayRemeander && isRemeandered(b, { retainedM, enhancedM, lostM }, tol)) {
    return
  }
  if (Math.abs(totalReconciled - b.lengthM) > tol) {
    warnings.push(
      `${refPrefix} ref ${b.ref}: length accounting off (total=${b.lengthM}m retained=${retainedM} enhanced=${enhancedM} lost=${lostM})`
    )
  }
}

function linearSuffix(retainedM, enhancedM, fate) {
  const split = retainedM > 0 && enhancedM > 0
  if (!split) {
    return ''
  }
  return fate === 'Retained' ? 'a' : 'b'
}

function expandBaselineLinearRow(
  b,
  enhMap,
  { refPrefix, mayRemeander },
  warnings
) {
  const retainedM = b.lengthRetainedM ?? 0
  const enhancedM = b.lengthEnhancedM ?? 0
  const lostM = b.lengthLostM ?? 0
  // No fate columns populated — treat the whole length as retained so
  // the linear feature still appears post-intervention.
  if (retainedM === 0 && enhancedM === 0 && lostM === 0 && b.lengthM > 0) {
    return [makeLinearRow(b, b.lengthM, 'Retained', refPrefix)]
  }
  warnIfLinearAccountingOff(
    b,
    { retainedM, enhancedM, lostM },
    { refPrefix, mayRemeander },
    warnings
  )
  const rows = []
  if (retainedM > 0) {
    rows.push(
      makeLinearRow(
        b,
        retainedM,
        'Retained',
        refPrefix,
        linearSuffix(retainedM, enhancedM, 'Retained')
      )
    )
  }
  if (enhancedM > 0) {
    rows.push(
      makeLinearRow(
        b,
        enhancedM,
        'Enhanced',
        refPrefix,
        linearSuffix(retainedM, enhancedM, 'Enhanced'),
        enhMap.get(String(b.ref))
      )
    )
  }
  return rows
}

/**
 * Warn when an encroachment value won't match the engine's exact-key
 * multiplier tables. The backend defaults an unrecognised value to multiplier
 * 1 (fully unencroached) and only logs it far downstream, so surface it here
 * at generation time instead. Null / empty values are treated as recognised
 * (hedgerow rows always carry null, so they never warn).
 *
 * @param {{ waterEncroachment?: unknown, riparianEncroachment?: unknown } | null | undefined} attrs
 * @param {string} refPrefix
 * @param {string} ref
 * @param {'baseline' | 'proposed'} side
 * @param {string[]} warnings
 * @param {{ waterEncroachment?: unknown, riparianEncroachment?: unknown } | null} [skipIfSameAs]
 */
function warnIfEncroachmentUnrecognised(
  attrs,
  refPrefix,
  ref,
  side,
  warnings,
  skipIfSameAs = null
) {
  if (!attrs) {
    return
  }
  const checks = [
    [
      'watercourse',
      attrs.waterEncroachment,
      WATERCOURSE_ENCROACHMENT_MULTIPLIER,
      skipIfSameAs?.waterEncroachment
    ],
    [
      'riparian',
      attrs.riparianEncroachment,
      WATERCOURSE_RIPARIAN_ENCROACHMENT_MULTIPLIER,
      skipIfSameAs?.riparianEncroachment
    ]
  ]
  for (const [label, value, table, alreadyWarned] of checks) {
    if (alreadyWarned !== undefined && value === alreadyWarned) {
      continue
    }
    if (!isRecognisedEncroachmentValue(value, table)) {
      warnings.push(
        `${refPrefix} ref ${ref}: unrecognised ${side} ${label} encroachment "${value}" — the backend will fall back to multiplier 1`
      )
    }
  }
}

function buildLinearPostIntervention({
  baseline,
  created,
  enhMap,
  refPrefix,
  mayRemeander = false,
  warnings
}) {
  const rows = []
  for (const b of baseline) {
    // C-1 values, including fully-lost parcels that emit no post-intervention row.
    warnIfEncroachmentUnrecognised(
      b,
      refPrefix,
      String(b.ref),
      'baseline',
      warnings
    )
    rows.push(
      ...expandBaselineLinearRow(
        b,
        enhMap,
        { refPrefix, mayRemeander },
        warnings
      )
    )
  }
  let seq = baseline.length + 1
  for (const c of created) {
    rows.push(makeCreatedLinearRow(c, refPrefix, seq))
    seq += 1
  }
  for (const row of rows) {
    // Created rows have no C-1 ancestor; skip-if-same would hide the C-2 typo.
    const alreadyWarned = row.retention === 'Created' ? null : row.baseline
    warnIfEncroachmentUnrecognised(
      row.proposed,
      refPrefix,
      row.baselineRef ?? row.ref,
      'proposed',
      warnings,
      alreadyWarned
    )
  }
  return rows
}

// ---------------------------------------------------------------------------
// Trees (point features)
// ---------------------------------------------------------------------------

function treeRetentionForRow(t) {
  const retained = t.areaRetained ?? 0
  const enhanced = t.areaEnhanced ?? 0
  const lost = t.areaLost ?? 0
  // Fully-lost row: emit nothing post-intervention.
  if (retained === 0 && enhanced === 0 && lost > 0) {
    return null
  }
  return enhanced > retained ? 'Enhanced' : 'Retained'
}

function makeRetainedTreeRow(t, retention) {
  const attrs = linearAttributeShape(t)
  return {
    ref: makeRef('T', t.ref),
    baselineRef: String(t.ref),
    retention,
    baseline: attrs,
    proposed: { ...attrs, advanceYears: 0, delayYears: 0 }
  }
}

function makeCreatedTreeRow(c, freshRefIndex) {
  return {
    ref: makeRef('T', freshRefIndex),
    baselineRef: null,
    retention: 'Created',
    // Created area (hectares) — decomposed into proposed-side size bands.
    area: c.area,
    baseline: linearAttributeShape(c),
    proposed: linearProposedFromCreated(c)
  }
}

function buildTreePostRows(wb) {
  const trees = []
  for (const t of wb.trees.baseline) {
    const retention = treeRetentionForRow(t)
    if (retention) {
      trees.push(makeRetainedTreeRow(t, retention))
    }
  }
  let treeCreatedSeq = wb.trees.baseline.length + 1
  for (const c of wb.trees.created) {
    trees.push(makeCreatedTreeRow(c, treeCreatedSeq))
    treeCreatedSeq += 1
  }
  return trees
}
