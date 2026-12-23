/**
 * Workbook-driven Habitats writers + geometry derivation. The other layers
 * (Hedgerows, Rivers, Urban Trees) live in their own sibling modules so no
 * file balloons past Sonar's 500-line ceiling:
 *
 *   - lib/workbook-layers-shared.mjs  — site-metadata constants, RLB,
 *                                       fixture-sizing
 *   - lib/workbook-layers-lines.mjs   — Hedgerows + Rivers
 *   - lib/workbook-layers-trees.mjs   — Urban Trees
 *
 * This file re-exports everything as a convenience so callers can import
 * from `./workbook-layers.mjs` without caring about the per-layer split.
 *
 * Function-name convention used throughout:
 *   generate*  — produces fresh geometry from scratch (random sampling
 *                inside the RLB). Used for the baseline pass.
 *   derive*    — shapes the post-intervention geometry FROM the baseline
 *                geometry the caller passes in. Never invents shapes for
 *                retained/enhanced rows — only Created rows get fresh
 *                geometry inside derive*, and only when no baseline
 *                ancestor exists to reuse.
 */

import {
  envelopeFromCoords,
  expandEnvelope,
  filledArray,
  gpkgPolygon,
  placeholders
} from '../gpkg-io/index.mjs'
import {
  HABITATS_INSERT_COLUMNS,
  SRS_ID,
  registerLayer
} from '../bng-schema.mjs'
import {
  carveTargetArea,
  partitionPolygonByAreas,
  pick,
  polygonArea
} from '../geometry.mjs'
import {
  BASE_MAP,
  HECTARES_TO_SQ_M,
  LOCATION_ON_SITE,
  SITE_NAME,
  SPATIAL_RISK_HABITAT,
  SURVEY_DATE,
  WORKBOOK_IMPORT_LABEL,
  WORKBOOK_SURVEY_DETAILS
} from './workbook-layers-shared.mjs'
import { gpkgAreaRetention } from '../retention.mjs'
import { makeRef } from './workbook-rows.mjs'

// Re-export so callers can keep their existing `import { ... } from "./workbook-layers.mjs"`.
export {
  HECTARES_TO_SQ_M,
  MIN_GENERATED_AREA_SQ_M,
  computeWorkbookFixturePlan,
  redLineRingFromArea,
  writeRedLineBoundary
} from './workbook-layers-shared.mjs'
export {
  derivePostInterventionLinearCoords,
  generateBaselineHedgerowGeometry,
  generateBaselineRiverGeometry,
  writeHedgerowsBaseline,
  writeHedgerowsPostIntervention,
  writeRiversBaseline,
  writeRiversPostIntervention
} from './workbook-layers-lines.mjs'
export {
  derivePostInterventionTreePoints,
  generateBaselineTreePoints,
  writeUrbanTreesBaseline,
  writeUrbanTreesPostIntervention
} from './workbook-layers-trees.mjs'

// ---------------------------------------------------------------------------
// Habitats — baseline / post-intervention split
// ---------------------------------------------------------------------------

/**
 * Partition the boundary ring into baseline habitat cells, one per row. The
 * returned `byRef` map lets the post-intervention pass slice and reuse the
 * same cells.
 */
export function partitionBaselineHabitats(boundaryRing, baselineRows) {
  const targets = baselineRows.map((r) => r.area * HECTARES_TO_SQ_M)
  const cells = partitionPolygonByAreas(boundaryRing, targets)
  const byRef = new Map()
  cells.forEach((cell, i) => {
    if (cell && baselineRows[i]) {
      byRef.set(baselineRows[i].baselineRef, cell)
    }
  })
  return { cells, byRef }
}

// Both baseline and post-intervention writers use the same INSERT — only the
// per-row column values differ.
const HABITATS_SQL = `
  INSERT INTO "Habitats" (
    geom, "Parcel Ref", "Baseline Broad Habitat Type", "Baseline Habitat Type",
    "Area", "Baseline Condition", "Baseline Strategic Significance",
    "Retention Category", "Proposed Broad Habitat Type", "Proposed Habitat Type",
    "Proposed Condition", "Proposed Strategic Significance",
    "Habitat created in advance/years", "Delay in starting habitat creation/years",
    "Spatial risk category", "Location", "Site Name", "Survey Date",
    "Survey Details", "Comment", "Mapped by", "Company", "Base Map",
    "Baseline Distinctiveness", "Proposed Distinctiveness"
  ) VALUES (${placeholders(HABITATS_INSERT_COLUMNS)})
`

function writeHabitatLayer(db, cells, rows, bindings) {
  if (rows.length === 0) {
    registerLayer(db, 'Habitats', 'POLYGON', null)
    return 0
  }
  const stmt = db.prepare(HABITATS_SQL)
  const allEnvelope = [Infinity, -Infinity, Infinity, -Infinity]
  let written = 0
  for (let i = 0; i < rows.length; i += 1) {
    const cell = cells[i]
    if (cell) {
      expandEnvelope(allEnvelope, envelopeFromCoords(cell))
      stmt.run(...bindings(rows[i], cell, i))
      written += 1
    }
  }
  registerLayer(db, 'Habitats', 'POLYGON', written > 0 ? allEnvelope : null)
  return written
}

function habitatBaselineBindings(r, cell) {
  return [
    gpkgPolygon(SRS_ID, cell),
    r.ref,
    r.broad,
    r.type,
    Math.round(polygonArea(cell)),
    r.condition,
    r.strategicSig,
    null, // Retention Category
    null, // Proposed Broad Habitat Type
    null, // Proposed Habitat Type
    null, // Proposed Condition
    null, // Proposed Strategic Significance
    null, // advance/years
    null, // delay/years
    null, // Spatial risk category
    null, // Location
    SITE_NAME,
    SURVEY_DATE,
    WORKBOOK_SURVEY_DETAILS,
    null, // Comment
    WORKBOOK_IMPORT_LABEL,
    WORKBOOK_IMPORT_LABEL,
    BASE_MAP,
    r.distinctiveness,
    null // Proposed Distinctiveness
  ]
}

/**
 * The spatial risk category of each post-intervention parcel that has a
 * cell, drawn in row order: the legacy file records one per parcel.
 */
export function drawPostHabitatSpatialRisks(cells) {
  return cells.map((cell) => (cell ? pick(SPATIAL_RISK_HABITAT) : null))
}

function habitatPostBindings(r, cell, spatialRisk) {
  return [
    gpkgPolygon(SRS_ID, cell),
    r.ref,
    r.baseline?.broad ?? null,
    r.baseline?.type ?? null,
    Math.round(polygonArea(cell)),
    r.baseline?.condition ?? null,
    r.baseline?.strategicSig ?? null,
    gpkgAreaRetention(r.retention),
    r.proposed.broad,
    r.proposed.type,
    r.proposed.condition,
    r.proposed.strategicSig,
    String(r.proposed.advanceYears ?? 0),
    String(r.proposed.delayYears ?? 0),
    spatialRisk,
    LOCATION_ON_SITE,
    SITE_NAME,
    SURVEY_DATE,
    WORKBOOK_SURVEY_DETAILS,
    null,
    WORKBOOK_IMPORT_LABEL,
    WORKBOOK_IMPORT_LABEL,
    BASE_MAP,
    r.baseline?.distinctiveness ?? null,
    r.proposed.distinctiveness
  ]
}

export function writeHabitatsBaseline(db, cells, rows) {
  return writeHabitatLayer(db, cells, rows, habitatBaselineBindings)
}

/** `spatialRisks` as `drawPostHabitatSpatialRisks` draws them for `cells`. */
export function writeHabitatsPostIntervention(db, cells, rows, spatialRisks) {
  return writeHabitatLayer(db, cells, rows, (r, cell, i) =>
    habitatPostBindings(r, cell, spatialRisks[i])
  )
}

// ---------------------------------------------------------------------------
// Post-intervention habitat geometry derivation
// ---------------------------------------------------------------------------

const LOST_POOL = 'lostPool'
const ORPHAN_UNDERSIZE_WARN_RATIO = 0.7

// Post-intervention parcels for baseline area that is lost with nothing
// created in its place: the lost-area footprint no created row claimed. The
// baseline tessellates the redline; the post-intervention pass must too, so
// that ground is written as a parcel rather than dropped. Without it the file
// fails the AREA_SUM_MISMATCH check (Σ area-habitat polygons ≠ redline area).
//
// The parcel carries no habitat details: no broad habitat, habitat type,
// condition, distinctiveness or strategic significance (BMD-1284). The
// metric records nothing for that ground, which its own check flags ("Area
// created must match area lost"), so the generator invents nothing either:
// the service lists the parcel as incomplete, and the user chooses what it
// becomes. It used to be written as "Developed land; sealed surface", which
// no user chose. Like every created row, it is written as Created in the
// BNG Service template, and paired to the baseline parcel whose lost area it
// covers by shape, which gives it that parcel as its Parent Ref.
const LOST_PARCEL_REF_PREFIX = 'HD'
// Skip leftover crumbs below this — too small to matter against the 0.5 m²
// area-sum tolerance, and not worth a degenerate parcel.
const MIN_LOST_PARCEL_AREA_SQ_M = 1

/**
 * Build the post-intervention row for a leftover lost-area parcel: created
 * ground with every habitat detail blank. Shaped to satisfy
 * `habitatPostBindings` and `habitatPosts` (`site-from-workbook.mjs`), which
 * write the blanks as nulls.
 */
function makeBlankLostParcelRow(seq) {
  return {
    ref: makeRef(LOST_PARCEL_REF_PREFIX, seq),
    baselineRef: null,
    retention: 'Lost',
    baseline: null,
    proposed: {
      broad: null,
      type: null,
      distinctiveness: null,
      condition: null,
      strategicSig: null,
      advanceYears: 0,
      delayYears: 0
    }
  }
}

/**
 * Group post rows by baselineRef. Assigned-created rows (lineage linkage)
 * carry a baselineRef so they land in their parent baseline's group;
 * unmatched created rows fall out into the second return value.
 */
function groupPostRowsForGeometry(postRows) {
  const groupedByBaseline = new Map()
  const unassignedCreated = []
  for (let i = 0; i < postRows.length; i += 1) {
    const r = postRows[i]
    if (r.baselineRef != null) {
      if (!groupedByBaseline.has(r.baselineRef)) {
        groupedByBaseline.set(r.baselineRef, [])
      }
      groupedByBaseline.get(r.baselineRef).push({ row: r, postIndex: i })
    } else if (r.retention === 'Created') {
      unassignedCreated.push({ row: r, postIndex: i })
    } else {
      // baseline-less, non-Created rows are unreachable in the current row
      // builder — defensive no-op for forward compatibility.
    }
  }
  return { groupedByBaseline, unassignedCreated }
}

/**
 * Compute the per-sub-cell area targets and their post-row assignments for
 * one baseline parcel. Lost residual gets the sentinel "lostPool" assignment.
 */
function planBaselineCellPartition(baseline, cellArea, group) {
  const subTargets = []
  const subAssignments = []

  const retainedRow = group.find((g) => g.row.retention === 'Retained')
  if (baseline.areaRetained > 0 && retainedRow) {
    subTargets.push((baseline.areaRetained / baseline.area) * cellArea)
    subAssignments.push(retainedRow.postIndex)
  }

  const enhancedRow = group.find((g) => g.row.retention === 'Enhanced')
  if (baseline.areaEnhanced > 0 && enhancedRow) {
    subTargets.push((baseline.areaEnhanced / baseline.area) * cellArea)
    subAssignments.push(enhancedRow.postIndex)
  }

  let assignedCreatedM2 = 0
  const createdEntries = group.filter(
    (entry) => entry.row.retention === 'Created'
  )
  for (const entry of createdEntries) {
    const target = entry.row.area * HECTARES_TO_SQ_M
    subTargets.push(target)
    subAssignments.push(entry.postIndex)
    assignedCreatedM2 += target
  }

  const residualLostM2 =
    (baseline.areaLost / baseline.area) * cellArea - assignedCreatedM2
  // Capture the lost residual down to the lost-parcel write threshold (not
  // MIN_GENERATED_AREA_SQ_M): it's now written as a blank lost parcel
  // rather than dropped, so a small fully-lost cell that previously produced no
  // sub-target — and so leaked its whole area — must still be carved out.
  if (residualLostM2 > MIN_LOST_PARCEL_AREA_SQ_M) {
    subTargets.push(residualLostM2)
    subAssignments.push(LOST_POOL)
  }
  return { subTargets, subAssignments }
}

/**
 * Slice one baseline cell into sub-cells and distribute them to post-row
 * indices (or the orphan lost pool).
 */
function distributeBaselineCell(
  cell,
  subTargets,
  subAssignments,
  cellsForPost,
  orphanedLostPool
) {
  if (subTargets.length === 0) {
    return
  }
  const subCells =
    subTargets.length === 1 ? [cell] : partitionPolygonByAreas(cell, subTargets)
  for (let i = 0; i < subAssignments.length; i += 1) {
    const assignment = subAssignments[i]
    const sub = subCells[i]
    if (!sub) {
      continue
    }
    if (assignment === LOST_POOL) {
      orphanedLostPool.push(sub)
    } else {
      cellsForPost[assignment] = sub
    }
  }
}

/**
 * Allocate geometry for unmatched created rows from the orphan lost pool.
 * Pushes warnings when the pool can't satisfy a request (fragmented). Returns
 * the pool polygons (and carve remainders) left over once every unassigned
 * created row has been served — the caller turns those into blank lost
 * parcels so no lost-area footprint is dropped.
 */
function fillUnassignedCreatedFromOrphanPool(
  unassignedCreated,
  orphanedLostPool,
  cellsForPost,
  warnings
) {
  if (unassignedCreated.length === 0) {
    // Nothing claims the lost footprint — all of it is leftover.
    return orphanedLostPool
  }
  if (orphanedLostPool.length === 0) {
    for (const u of unassignedCreated) {
      warnings.push(
        `created habitat ${u.row.ref}: no lost-area pool available — geometry omitted`
      )
    }
    return []
  }
  const targets = unassignedCreated.map((u) => u.row.area * HECTARES_TO_SQ_M)
  const { allocated, leftover } = allocateAcrossPool(orphanedLostPool, targets)
  for (let i = 0; i < unassignedCreated.length; i += 1) {
    warnOrAssignOrphanCell(
      unassignedCreated[i],
      allocated[i],
      targets[i],
      cellsForPost,
      warnings
    )
  }
  return leftover
}

function warnOrAssignOrphanCell(
  unassigned,
  cell,
  target,
  cellsForPost,
  warnings
) {
  if (!cell) {
    warnings.push(
      `created habitat ${unassigned.row.ref}: orphan lost-area pool exhausted — geometry omitted`
    )
    return
  }
  cellsForPost[unassigned.postIndex] = cell
  const actualM2 = polygonArea(cell)
  if (actualM2 < target * ORPHAN_UNDERSIZE_WARN_RATIO) {
    warnings.push(
      `created habitat ${unassigned.row.ref}: orphan-pool carve produced ${(actualM2 / HECTARES_TO_SQ_M).toFixed(4)} ha, requested ${(target / HECTARES_TO_SQ_M).toFixed(4)} ha (lost-area pool is fragmented)`
    )
  }
}

/**
 * Derive post-intervention habitat geometry from the baseline cells —
 * i.e. SLICE existing baseline polygons rather than generate fresh ones,
 * so retained/enhanced post rows occupy the same ground as their parent
 * baseline parcel. Assigned-created cells come straight out of the same
 * partition as their parent baseline (lineage preservation); unmatched
 * created rows fall back to the orphan lost pool with a warning when
 * fragmentation produces undersized cells.
 *
 * Returns `{ cells, extraRows }`: `cells` is parallel to `postRows` with any
 * blank lost-parcel cells appended; `extraRows` are the synthetic rows for those
 * appended cells, which the caller writes alongside `postRows` so the indices
 * stay aligned. Appending blank lost parcels for the leftover lost-area
 * footprint is what keeps the post-intervention file tessellating the redline.
 */
export function derivePostInterventionHabitatCells(
  baselineCellsByRef,
  baselineRowsRaw,
  postRows,
  warnings = []
) {
  const cellsForPost = filledArray(postRows.length)
  const orphanedLostPool = []
  const { groupedByBaseline, unassignedCreated } =
    groupPostRowsForGeometry(postRows)

  for (const b of baselineRowsRaw) {
    const baselineRef = String(b.ref)
    const cell = baselineCellsByRef.get(baselineRef)
    if (!cell || b.area <= 0) {
      continue
    }
    const group = groupedByBaseline.get(baselineRef) ?? []
    const { subTargets, subAssignments } = planBaselineCellPartition(
      b,
      polygonArea(cell),
      group
    )
    distributeBaselineCell(
      cell,
      subTargets,
      subAssignments,
      cellsForPost,
      orphanedLostPool
    )
  }

  const leftoverLostPool = fillUnassignedCreatedFromOrphanPool(
    unassignedCreated,
    orphanedLostPool,
    cellsForPost,
    warnings
  )
  const extraRows = emitBlankLostParcels(leftoverLostPool, cellsForPost)
  return { cells: cellsForPost, extraRows }
}

/**
 * Turn every leftover lost-area polygon into a written blank lost parcel.
 * Each cell is appended to `cellsForPost`; one synthetic row is returned per
 * appended cell so the caller can write rows and cells as aligned arrays.
 */
function emitBlankLostParcels(leftoverLostPool, cellsForPost) {
  const extraRows = []
  for (const cell of leftoverLostPool) {
    if (!cell || polygonArea(cell) <= MIN_LOST_PARCEL_AREA_SQ_M) {
      continue
    }
    extraRows.push(makeBlankLostParcelRow(extraRows.length + 1))
    cellsForPost.push(cell)
  }
  return extraRows
}

/**
 * Distribute carve targets across a pool of polygons. For each target, picks
 * the largest available pool polygon, carves the target out, and pushes the
 * remainder back. Returns `{ allocated, leftover }`: `allocated` is one cell
 * per target (null if unsatisfiable); `leftover` is the pool polygons and
 * carve remainders no target consumed.
 */
function allocateAcrossPool(pool, targets) {
  const out = filledArray(targets.length)
  const live = pool.slice()
  for (let i = 0; i < targets.length; i += 1) {
    if (live.length === 0) {
      break
    }
    if (targets[i] > 0) {
      live.sort((a, b) => polygonArea(b) - polygonArea(a))
      allocateOneTarget(live, targets[i], out, i)
    }
  }
  return { allocated: out, leftover: live }
}

function allocateOneTarget(live, target, out, idx) {
  const big = live[0]
  if (polygonArea(big) <= target + 1) {
    out[idx] = big
    live.shift()
    return
  }
  const carved = carveTargetArea(big, target)
  if (!carved) {
    out[idx] = big
    live.shift()
    return
  }
  out[idx] = carved.piece
  live[0] = carved.rest
}
