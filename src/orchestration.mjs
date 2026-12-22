/**
 * Workbook-driven orchestration. Lays out the baseline geometry, optionally
 * derives the post-intervention pair, and returns write statistics for the
 * caller's banner. Lives in the package so the CLI and the web handler share
 * a single code path — only the surrounding file-management differs.
 */

import {
  createAllTables,
  createLayerStyles,
  openGeoPackage
} from './bng-schema.mjs'
import { clearFixedTimestamp, setFixedTimestamp } from './gpkg-io/index.mjs'
import { clearSeed, polygonArea, setSeed } from './geometry.mjs'
import {
  buildVerticalRows,
  drawVerticalLines,
  separateVerticalHabitats
} from './bng-service/native/vertical-from-workbook.mjs'
import { color, header, info, warn } from './log.mjs'
import {
  buildBaselineRows,
  buildPostInterventionRows
} from './workbook/workbook-rows.mjs'
import { linesNotDrawn } from './workbook/linear-not-drawn.mjs'
import {
  MIN_GENERATED_AREA_SQ_M,
  computeWorkbookFixturePlan,
  derivePostInterventionHabitatCells,
  derivePostInterventionLinearCoords,
  derivePostInterventionTreePoints,
  generateBaselineHedgerowGeometry,
  generateBaselineRiverGeometry,
  generateBaselineTreePoints,
  drawPostHabitatSpatialRisks,
  partitionBaselineHabitats,
  redLineRingFromArea,
  writeHabitatsBaseline,
  writeHabitatsPostIntervention,
  writeHedgerowsBaseline,
  writeHedgerowsPostIntervention,
  writeRiversBaseline,
  writeRiversPostIntervention,
  writeRedLineBoundary,
  writeUrbanTreesBaseline,
  writeUrbanTreesPostIntervention
} from './workbook/workbook-layers.mjs'

export const MODE_BASELINE = 'baseline'
export const MODE_POST_INTERVENTION = 'post-intervention'
export const MODE_BOTH = 'both'
export const VALID_MODES = new Set([
  MODE_BASELINE,
  MODE_POST_INTERVENTION,
  MODE_BOTH
])

// Fixed metadata timestamp for seeded generation, as the synthetic route uses.
const DETERMINISTIC_TIMESTAMP = '2020-01-01T00:00:00.000Z'

/**
 * Draw the baseline geometry: the red line sized to the habitat area, the
 * habitat parcels, the linear feature routes and the tree positions.
 */
export function drawBaselineGeometry(baselineRows, plan, centre) {
  const [cx, cy] = centre
  const ring = redLineRingFromArea(cx, cy, plan.totalAreaM2)
  const habitats = partitionBaselineHabitats(ring, baselineRows.habitats)
  const hedgerows = generateBaselineHedgerowGeometry(
    ring,
    baselineRows.hedgerows
  )
  const rivers = generateBaselineRiverGeometry(ring, baselineRows.rivers)
  const trees = generateBaselineTreePoints(ring, baselineRows.trees)
  return {
    ring,
    habitatCells: habitats.cells,
    habitatCellsByRef: habitats.byRef,
    hedgeCoords: hedgerows.coordsList,
    hedgeCoordsByRef: hedgerows.byRef,
    riverCoords: rivers.coordsList,
    riverCoordsByRef: rivers.byRef,
    treeInstances: trees.instances,
    treePointsByRef: trees.byRef
  }
}

/**
 * Derive the post-intervention geometry from the baseline's, and draw the
 * spatial risk each parcel records.
 */
export function drawPostInterventionGeometry(workbook, postRows, baselineGeom) {
  const { ring } = baselineGeom
  const { cells: habitatCells, extraRows: sealedSurfaceRows } =
    derivePostInterventionHabitatCells(
      baselineGeom.habitatCellsByRef,
      workbook.habitats.baseline,
      postRows.habitats,
      postRows.warnings
    )
  // Sealed-surface parcels cover the leftover lost-area footprint so the
  // post-intervention file tessellates the redline like its baseline does.
  // They're appended after the workbook-derived rows; habitatCells already
  // carries their geometry in the same trailing positions.
  const habitatRows =
    sealedSurfaceRows.length > 0
      ? postRows.habitats.concat(sealedSurfaceRows)
      : postRows.habitats
  const spatialRisks = drawPostHabitatSpatialRisks(habitatCells)
  return {
    habitatCells,
    habitatRows,
    spatialRisks,
    hedgeCoords: derivePostInterventionLinearCoords(
      ring,
      baselineGeom.hedgeCoordsByRef,
      postRows.hedgerows
    ),
    riverCoords: derivePostInterventionLinearCoords(
      ring,
      baselineGeom.riverCoordsByRef,
      postRows.rivers
    ),
    treeInstances: derivePostInterventionTreePoints(
      ring,
      baselineGeom.treePointsByRef,
      postRows.trees
    )
  }
}

function writeBaselineGeometry(outPath, baselineRows, geom) {
  const db = openGeoPackage(outPath)
  createAllTables(db)
  writeRedLineBoundary(db, geom.ring)
  const written = {
    habitats: writeHabitatsBaseline(
      db,
      geom.habitatCells,
      baselineRows.habitats
    ),
    hedgerows: writeHedgerowsBaseline(
      db,
      geom.hedgeCoords,
      baselineRows.hedgerows
    ),
    rivers: writeRiversBaseline(db, geom.riverCoords, baselineRows.rivers),
    trees: writeUrbanTreesBaseline(db, geom.treeInstances, baselineRows.trees)
  }
  createLayerStyles(db)
  db.close()
  return written
}

function writePostInterventionGeometry(outPath, postRows, geom, ring, plan) {
  const db = openGeoPackage(outPath)
  createAllTables(db)
  writeRedLineBoundary(db, ring, plan.siteName)
  const written = {
    habitats: writeHabitatsPostIntervention(
      db,
      geom.habitatCells,
      geom.habitatRows,
      geom.spatialRisks
    ),
    hedgerows: writeHedgerowsPostIntervention(
      db,
      geom.hedgeCoords,
      postRows.hedgerows
    ),
    rivers: writeRiversPostIntervention(db, geom.riverCoords, postRows.rivers),
    trees: writeUrbanTreesPostIntervention(
      db,
      geom.treeInstances,
      postRows.trees
    )
  }
  createLayerStyles(db)
  db.close()
  return written
}

/**
 * Generate the baseline GeoPackage. Lays out the RLB, partitions habitats,
 * picks linear feature routes and tree positions. Returns the geometry it
 * produced so the post-intervention pass can derive from it.
 */
export function generateBaselineFile(
  outPath,
  _workbook,
  baselineRows,
  plan,
  centre
) {
  const geom = drawBaselineGeometry(baselineRows, plan, centre)
  return {
    ...geom,
    written: writeBaselineGeometry(outPath, baselineRows, geom)
  }
}

/**
 * Generate the post-intervention GeoPackage, reusing the baseline RLB and
 * deriving each layer's geometry from the baseline's.
 */
export function generatePostInterventionFile(
  outPath,
  workbook,
  postRows,
  baselineGeom,
  plan
) {
  const geom = drawPostInterventionGeometry(workbook, postRows, baselineGeom)
  return {
    written: writePostInterventionGeometry(
      outPath,
      postRows,
      geom,
      baselineGeom.ring,
      plan
    )
  }
}

function logWorkbookFixtureBanner({
  workbook,
  sourceLabel,
  centre,
  outPath,
  habitatRows,
  plan,
  mode,
  verticalRows
}) {
  header(`Generating BNG GeoPackage from workbook`, 'cyan')
  info(`  source: ${sourceLabel}`)
  info(
    `  site: ${plan.siteName} (${workbook.siteInfo.planningAuthority ?? 'unknown LPA'})`
  )
  info(`  mode: ${mode ?? MODE_BOTH}`)
  info(
    `  total area: ${plan.totalAreaHa.toFixed(4)} ha (${Math.round(plan.totalAreaM2)} m²)`
  )
  info(
    `  habitats: ${habitatRows.length} (${workbook.habitats.baseline.length} baseline, ` +
      `${workbook.habitats.created.length} created, ${workbook.habitats.enhancements.length} enhanced)`
  )
  info(
    `  hedgerows: ${workbook.hedgerows.baseline.length} baseline + ${workbook.hedgerows.created.length} created`
  )
  info(
    `  rivers: ${workbook.watercourses.baseline.length} baseline + ${workbook.watercourses.created.length} created`
  )
  info(
    `  trees: ${workbook.trees.baseline.length} baseline + ${workbook.trees.created.length} created`
  )
  if (verticalRows) {
    const created = verticalRows.post.filter((r) => r.parentIndex === null)
    info(
      `  vertical area habitats: ${verticalRows.baseline.length} baseline + ${created.length} created`
    )
  }
  info(`  centre: ${centre[0]},${centre[1]} (BNG)`)
  info(`  → ${outPath}`)
}

function logWorkbookFileSummary(label, written, outPath) {
  info(
    `  ${label}: ${written.habitats} habitats, ${written.hedgerows} hedgerows, ${written.rivers} rivers, ${written.trees} trees → ${outPath}`
  )
}

function surfaceWorkbookWarnings(workbook, baselineRows, postRows) {
  for (const w of workbook.summary.warnings) {
    warn(`  ${w}`)
  }
  for (const s of workbook.summary.skipped) {
    warn(`  skipped ${s.sheet}:${s.row} (${s.reason})`)
  }
  for (const r of baselineRows.skipReasons) {
    warn(`  ${r}`)
  }
  if (postRows) {
    for (const r of postRows.skipReasons) {
      warn(`  ${r}`)
    }
    for (const r of postRows.warnings) {
      warn(`  ${r}`)
    }
  }
}

function bannerOutPath(outPaths, mode) {
  if (mode === MODE_BOTH) {
    return `${outPaths.baseline} + ${outPaths.postIntervention}`
  }
  return outPaths.baseline ?? outPaths.postIntervention
}

/**
 * Top-level workbook → gpkg orchestration. Caller picks file paths. Returns
 * { success, plan } so the caller can decide what to do with the produced
 * files (e.g. read them back as buffers, attach to a zip, etc).
 *
 * When `mode === MODE_POST_INTERVENTION` the baseline geometry is still
 * drawn — it is the input to post-intervention derivation — but only
 * outPaths.postIntervention is written.
 *
 * When a hedgerow or watercourse in either stage could not be drawn (one too
 * long to fit inside the site, say), no file is written: it fails with
 * { success: false, plan, missing }, `missing` naming each such row and why.
 *
 * `seed` (a 32-bit integer) makes the output reproducible: the same workbook
 * and seed give the same files to the byte. Omit it for fresh draws.
 */
export function generateFromWorkbook(
  outPaths,
  workbook,
  sourceLabel,
  { strict = false, centre, mode = MODE_BOTH, seed } = {}
) {
  const seeded = Number.isInteger(seed)
  if (seeded) {
    // Pin both randomness (tree positions and line routes) and the
    // metadata clock, so the same workbook and seed give the same bytes.
    setSeed(seed)
    setFixedTimestamp(DETERMINISTIC_TIMESTAMP)
  }
  try {
    return generateFromWorkbookInner(outPaths, workbook, sourceLabel, {
      strict,
      centre,
      mode
    })
  } finally {
    if (seeded) {
      clearSeed()
      clearFixedTimestamp()
    }
  }
}

/**
 * The workbook's rows and the site plan, with the banner logged. When the
 * workbook maps too little area to draw, which is logged too, only the plan
 * comes back, with `aborted: true`.
 */
function prepareWorkbookSite(workbook, sourceLabel, options) {
  const { strict, centre, mode, outPath, verticalRows } = options
  const baselineRows = buildBaselineRows(workbook, { strict })
  const postRows =
    mode === MODE_BASELINE
      ? null
      : buildPostInterventionRows(workbook, { strict })
  const plan = computeWorkbookFixturePlan(
    workbook,
    baselineRows.habitats.map((r) => ({ area: r.area }))
  )
  logWorkbookFixtureBanner({
    workbook,
    sourceLabel,
    centre,
    outPath,
    habitatRows: baselineRows.habitats,
    plan,
    mode,
    verticalRows
  })
  if (plan.totalAreaM2 < MIN_GENERATED_AREA_SQ_M) {
    warn(
      `  total area is < ${MIN_GENERATED_AREA_SQ_M} m² — workbook may be empty or unparseable; aborting`
    )
    return { plan, aborted: true }
  }
  return { plan, baselineRows, postRows, aborted: false }
}

function generateFromWorkbookInner(
  outPaths,
  workbook,
  sourceLabel,
  { strict, centre, mode }
) {
  const prepared = prepareWorkbookSite(workbook, sourceLabel, {
    strict,
    centre,
    mode,
    outPath: bannerOutPath(outPaths, mode)
  })
  const { plan, baselineRows, postRows } = prepared
  if (prepared.aborted) {
    return { success: false, plan }
  }

  // Both stages are drawn before either is written, so a row that could not
  // be drawn fails the whole run with no file written (BMD-1281). The
  // baseline is drawn in every mode: its geometry is the input to the
  // post-intervention derivation.
  const baselineGeom = drawBaselineGeometry(baselineRows, plan, centre)
  const postGeom =
    mode === MODE_BASELINE
      ? null
      : drawPostInterventionGeometry(workbook, postRows, baselineGeom)
  const missing = legacyLinesNotDrawn({
    baselineRows,
    baselineGeom,
    postRows,
    postGeom,
    siteAreaM2: polygonArea(baselineGeom.ring)
  })
  if (missing.length > 0) {
    warnRowsNotDrawn(missing)
    return { success: false, plan, missing }
  }

  if (mode !== MODE_POST_INTERVENTION) {
    const written = writeBaselineGeometry(
      outPaths.baseline,
      baselineRows,
      baselineGeom
    )
    logWorkbookFileSummary('baseline', written, outPaths.baseline)
  }

  if (mode !== MODE_BASELINE) {
    const written = writePostInterventionGeometry(
      outPaths.postIntervention,
      postRows,
      postGeom,
      baselineGeom.ring,
      plan
    )
    logWorkbookFileSummary(
      'post-intervention',
      written,
      outPaths.postIntervention
    )
  }

  surfaceWorkbookWarnings(workbook, baselineRows, postRows)
  info(color('green', `✔ Done.`))
  return { success: true, plan }
}

/**
 * The hedgerows and watercourses, in either stage drawn, that got no line,
 * so would be left out of the legacy files: each named, with its length and
 * the site's area when it is too long to fit inside the site. A row of no
 * length is left out: the legacy files have always written it with no
 * feature, and still do.
 */
function legacyLinesNotDrawn({
  baselineRows,
  baselineGeom,
  postRows,
  postGeom,
  siteAreaM2
}) {
  const layers = [
    ['Hedgerows', 'hedgerows', 'hedgeCoords', 'hedgeCoordsByRef'],
    ['Watercourses', 'rivers', 'riverCoords', 'riverCoordsByRef']
  ]
  const baseline = layers.flatMap(([name, rowsKey, coordsKey]) =>
    linesNotDrawn({
      rows: baselineRows[rowsKey],
      coords: baselineGeom[coordsKey],
      label: `${name} Baseline`,
      siteAreaM2,
      includeLengthless: false
    })
  )
  if (!postGeom) {
    return baseline
  }
  const post = layers.flatMap(([name, rowsKey, coordsKey, byRefKey]) =>
    linesNotDrawn({
      rows: postRows[rowsKey],
      coords: postGeom[coordsKey],
      label: `${name} Post-Intervention`,
      siteAreaM2,
      baselineCoordsByRef: baselineGeom[byRefKey],
      includeLengthless: false
    })
  )
  return [...baseline, ...post]
}

/** Warn of each row that could not be drawn, and that no file is written. */
export function warnRowsNotDrawn(missing) {
  for (const row of missing) {
    warn(`  ${row}: could not be placed, so would be left out of the file`)
  }
  warn(
    `  ${missing.length} of the workbook's rows could not be placed; no file is written`
  )
}

/**
 * Draw the site a workbook describes, for the BNG Service template, without
 * writing it: its rows, and the geometry the legacy route would write, drawn
 * in the same order from the same seed. `mode: 'baseline'` draws the
 * baseline only. The banner and the workbook's warnings are logged, naming
 * `outPath`.
 *
 * The vertical area habitats are taken out of the workbook first, as the
 * Metric leaves them out of the site area, and drawn after everything else
 * as lines of their own (vertical-from-workbook.mjs): they take no ground.
 *
 * @returns {{ success: boolean, plan: object, baselineRows?: object,
 *   postRows?: object | null, baseline?: object, post?: object | null,
 *   vertical?: { rows: object, lines: object } }}
 */
export function drawWorkbookSite(
  workbook,
  sourceLabel,
  { strict = false, centre, mode = MODE_BOTH, seed, outPath } = {}
) {
  const separated = separateVerticalHabitats(workbook)
  const ground = separated.workbook
  const verticalRows = buildVerticalRows(separated.vertical, {
    strict,
    postIntervention: mode !== MODE_BASELINE
  })
  const prepared = prepareWorkbookSite(ground, sourceLabel, {
    strict,
    centre,
    mode,
    outPath,
    verticalRows
  })
  const { plan, baselineRows, postRows } = prepared
  if (prepared.aborted) {
    return { success: false, plan }
  }
  const seeded = Number.isInteger(seed)
  if (seeded) {
    setSeed(seed)
  }
  try {
    const baseline = drawBaselineGeometry(baselineRows, plan, centre)
    const post =
      mode === MODE_BASELINE
        ? null
        : drawPostInterventionGeometry(ground, postRows, baseline)
    const vertical = {
      rows: verticalRows,
      lines: drawVerticalLines(baseline.ring, verticalRows)
    }
    surfaceWorkbookWarnings(ground, baselineRows, postRows)
    surfaceVerticalWarnings(verticalRows)
    return {
      success: true,
      plan,
      baselineRows,
      postRows,
      baseline,
      post,
      vertical
    }
  } finally {
    if (seeded) {
      clearSeed()
    }
  }
}

function surfaceVerticalWarnings(verticalRows) {
  for (const r of [...verticalRows.skipReasons, ...verticalRows.warnings]) {
    warn(`  ${r}`)
  }
}
