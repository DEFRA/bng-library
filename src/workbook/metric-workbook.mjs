/**
 * Reader for filled-in Defra Statutory Biodiversity Metric workbooks
 * (the "BNG500" corpus and similar). Targets Metric v4 layout — sheets
 * named "A-1 On-Site Habitat Baseline", "A-2 On-Site Habitat Creation",
 * etc. Older v3.x layouts are detected and rejected with a clear error.
 *
 * Usage:
 *   import { readMetricWorkbook } from "./lib/metric-workbook.mjs";
 *   const wb = readMetricWorkbook("path/to/file.xlsx");
 *   // wb = { siteInfo, version, habitats: { baseline, created, enhancements },
 *   //        hedgerows: { baseline, created, enhancements },
 *   //        watercourses: { baseline, created, enhancements },
 *   //        trees: { baseline, created }, summary }
 *
 * The reader is tolerant: it skips rows it can't understand, logs them in
 * `summary.skipped`, and never throws on a bad row.
 *
 * This file is the orchestrator. Per-sheet readers live in:
 *   - lib/metric-workbook-helpers.mjs   — header + value parsers, sheet names
 *   - lib/metric-workbook-habitats.mjs  — Start / A-1 / A-2 / A-3 readers
 *   - lib/metric-workbook-linear.mjs    — B-1 / B-2 / B-3 / C-1 / C-2 / C-3
 */

import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const XLSX = require('xlsx')

import { SHEETS } from './metric-workbook-helpers.mjs'
import {
  readBaselineHabitats,
  readCreatedHabitats,
  readEnhancementMappings,
  readSiteInfo
} from './metric-workbook-habitats.mjs'
import {
  readLinearEnhancements,
  readLinearFeatures
} from './metric-workbook-linear.mjs'

const METRIC_V4 = '4.0'
const METRIC_UNKNOWN = 'unknown'

// Only the sheets the readers use are parsed; the metric has 43, and
// parsing every one of them takes several times as long. SheetNames still
// lists them all, so the version check is unchanged. SheetJS writes to the
// options it is given, so each call gets a copy.
const READ_SHEETS = Object.values(SHEETS)
const READ_OPTIONS = { cellDates: true, cellNF: false, sheets: READ_SHEETS }

/**
 * Detect which version of the metric template the workbook uses. Currently
 * we recognise v4 by the presence of the v4 sheet names; anything else is
 * "unknown" and the caller should bail out.
 */
export function detectMetricVersion(workbook) {
  const names = new Set(workbook.SheetNames)
  if (
    names.has(SHEETS.habitatsBaseline) &&
    names.has(SHEETS.habitatsCreation)
  ) {
    return METRIC_V4
  }
  return METRIC_UNKNOWN
}

/**
 * Read a metric workbook from disk and return a normalised object suitable
 * for driving the GeoPackage generator.
 */
export function readMetricWorkbook(filePath) {
  const workbook = XLSX.readFile(filePath, { ...READ_OPTIONS })
  return normaliseWorkbook(workbook, filePath)
}

/**
 * Same as readMetricWorkbook but reads from an in-memory buffer. Used by the
 * web form path so the workbook never has to touch disk.
 */
export function readMetricWorkbookFromBuffer(buffer, sourceLabel = '<buffer>') {
  const workbook = XLSX.read(buffer, { ...READ_OPTIONS, type: 'buffer' })
  return normaliseWorkbook(workbook, sourceLabel)
}

/**
 * Shrink a sheet's declared range to the cells it holds, keeping its start.
 *
 * A workbook saved by Excel can declare a range far wider than its data: in
 * the Statutory Metric 1.1.1, B-1, B-3, C-1 and C-3 reach column XEZ or
 * beyond, about 16,000 columns. `sheet_to_json` with `defval` makes a cell
 * for every column of that range, which took up to 4 seconds a sheet and made
 * a 1.1.1 workbook take over 20 seconds to read. The start stays where it
 * was, so the readers' row and column positions do not move.
 */
export function trimToUsedRange(ws) {
  if (!ws?.['!ref']) {
    return
  }
  const range = XLSX.utils.decode_range(ws['!ref'])
  let lastRow = range.s.r
  let lastCol = range.s.c
  for (const key of Object.keys(ws)) {
    if (!key.startsWith('!')) {
      const { r, c } = XLSX.utils.decode_cell(key)
      lastRow = Math.max(lastRow, r)
      lastCol = Math.max(lastCol, c)
    }
  }
  range.e = {
    r: Math.min(range.e.r, lastRow),
    c: Math.min(range.e.c, lastCol)
  }
  ws['!ref'] = XLSX.utils.encode_range(range)
}

function normaliseWorkbook(workbook, sourceLabel) {
  const version = detectMetricVersion(workbook)
  if (version === METRIC_UNKNOWN) {
    throw new Error(
      `Unrecognised metric workbook layout in ${sourceLabel}. ` +
        "Expected sheets like 'A-1 On-Site Habitat Baseline'. " +
        'v3.x and other older layouts are not supported.'
    )
  }

  for (const name of READ_SHEETS) {
    trimToUsedRange(workbook.Sheets[name])
  }

  const summary = { warnings: [], skipped: [] }
  const siteInfo = readSiteInfo(workbook)
  const baselineHabitats = readBaselineHabitats(workbook, summary)
  const createdHabitats = readCreatedHabitats(workbook, summary)
  const enhancements = readEnhancementMappings(workbook, summary)

  // Split out individual-tree rows; they belong on the Urban Trees layer,
  // not Habitats. Hedge/river sheets have their own dedicated layers.
  const trees = {
    baseline: baselineHabitats.filter((h) => h.isIndividualTree),
    created: createdHabitats.filter((h) => h.isIndividualTree)
  }
  const habitats = {
    baseline: baselineHabitats.filter((h) => !h.isIndividualTree),
    created: createdHabitats.filter((h) => !h.isIndividualTree),
    enhancements
  }

  const hedgerows = {
    baseline: readLinearFeatures(
      workbook,
      SHEETS.hedgesBaseline,
      'hedge',
      summary,
      { withFate: true }
    ),
    created: readLinearFeatures(
      workbook,
      SHEETS.hedgesCreation,
      'hedge',
      summary
    ),
    enhancements: readLinearEnhancements(
      workbook,
      SHEETS.hedgesEnhancement,
      summary
    )
  }
  const watercourses = {
    baseline: readLinearFeatures(
      workbook,
      SHEETS.watercoursesBaseline,
      'river',
      summary,
      { withFate: true }
    ),
    created: readLinearFeatures(
      workbook,
      SHEETS.watercoursesCreation,
      'river',
      summary
    ),
    enhancements: readLinearEnhancements(
      workbook,
      SHEETS.watercoursesEnhancement,
      summary
    )
  }

  return {
    siteInfo,
    version,
    habitats,
    hedgerows,
    watercourses,
    trees,
    summary
  }
}

// ---------------------------------------------------------------------------
// Direct invocation: print a JSON summary of a workbook without writing any
// GeoPackage. Run `node packages/bng-lib/src/workbook/metric-workbook.mjs <file>`.
// ---------------------------------------------------------------------------

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2]
  if (!file) {
    console.error(
      'Usage: node packages/bng-lib/src/workbook/metric-workbook.mjs <workbook.xlsx>'
    )
    process.exit(1)
  }
  const wb = readMetricWorkbook(file)
  const tally = {
    version: wb.version,
    siteInfo: wb.siteInfo,
    counts: {
      habitats: {
        baseline: wb.habitats.baseline.length,
        created: wb.habitats.created.length,
        enhancements: wb.habitats.enhancements.length
      },
      hedgerows: {
        baseline: wb.hedgerows.baseline.length,
        created: wb.hedgerows.created.length,
        enhancements: wb.hedgerows.enhancements.length
      },
      watercourses: {
        baseline: wb.watercourses.baseline.length,
        created: wb.watercourses.created.length,
        enhancements: wb.watercourses.enhancements.length
      },
      trees: {
        baseline: wb.trees.baseline.length,
        created: wb.trees.created.length
      }
    },
    summary: wb.summary
  }
  console.log(JSON.stringify(tally, null, 2))
}
