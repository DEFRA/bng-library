/**
 * The BMD-1182 scenarios draw what they say they draw: each enhances a
 * baseline the service cannot enhance at all, by the rule it names, and
 * nothing else in the file does. Their companions, the same moves from a
 * condition that can still improve, enhance no such baseline, so the service
 * nulls them rather than refusing the file.
 *
 * Checked against the generated BNG Service GeoPackages, rather than
 * against the catalogue's overrides: a generator that
 * drops or rewrites a subject (as the BNG Service one writes an Enhanced tree
 * in Good condition as Retained) fails here, where a snapshot update would let
 * it through.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { generatePermutations, setMode } from '../index.mjs'
import {
  ENHANCEMENT_KIND,
  checkEnhancement
} from '../src/metric/enhancement-rules.mjs'
import {
  UNENHANCEABLE_BASELINE,
  unenhanceableBaseline
} from '../src/metric/unenhanceable-baselines.mjs'
import { SCENARIOS, scenarioInFormat } from '../src/permutations/catalogue.mjs'
import { workbookRowsFromGeoPackage } from '../src/workbook-writer/gpkg-rows.mjs'

const PURPOSE = 'invalid-interventions'
// The committed corpus's seed.
const SEED = 1
// A metric workbook is derived only from a BNG Service template file.
const FORMAT = 'bng-service'
const GENERATE_TIMEOUT_MS = 60_000

/** Each workbook module's sheets, and the enhancement rules it is held to. */
const MODULES = Object.freeze({
  habitat: {
    kind: ENHANCEMENT_KIND.area,
    habitatOf: (row) => `${row.broadHabitat} - ${row.habitatType}`
  },
  hedgerow: {
    kind: ENHANCEMENT_KIND.hedgerow,
    habitatOf: (row) => row.habitatType
  },
  watercourse: {
    kind: ENHANCEMENT_KIND.watercourse,
    habitatOf: (row) => row.habitatType
  }
})

/**
 * The scenarios the service refuses, and the rule each subject breaks.
 * invalid-tree-good-enhanced is not here: the BNG Service format cannot draw
 * it (see below), and the legacy golden snapshot pins its subject.
 */
const REFUSED = [
  [
    'invalid-area-medium-good-enhanced',
    'H001',
    UNENHANCEABLE_BASELINE.MEDIUM_AREA_GOOD
  ],
  [
    'invalid-hedgerow-medium-good-enhanced',
    'HG001',
    UNENHANCEABLE_BASELINE.MEDIUM_HEDGEROW_GOOD
  ],
  [
    'invalid-watercourse-medium-good-enhanced',
    'R001',
    UNENHANCEABLE_BASELINE.MEDIUM_WATERCOURSE_GOOD
  ],
  [
    'invalid-hedgerow-very-low-enhanced',
    'HG001',
    UNENHANCEABLE_BASELINE.VERY_LOW_HEDGEROW
  ],
  [
    'invalid-hedgerow-low-good-no-medium-target',
    'HG001',
    UNENHANCEABLE_BASELINE.LOW_HEDGEROW_GOOD_NO_MEDIUM_TARGET
  ]
]

/** The same moves from a condition that can still improve: nulled, not refused. */
const NULLED = [
  'invalid-hedgerow-bank-or-ditch-dropped',
  'invalid-watercourse-medium-condition-reduced'
]

let dir
/** @type {Record<string, object>} workbook rows by scenario */
const rowsById = {}

beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-unenhanceable-'))
  const { scenarios } = generatePermutations({
    seed: SEED,
    only: PURPOSE,
    format: FORMAT
  })
  for (const s of scenarios) {
    const file = path.join(dir, `${s.id}.gpkg`)
    writeFileSync(file, s.geoPackage.buffer)
    rowsById[s.id] = workbookRowsFromGeoPackage(file).rows
  }
}, GENERATE_TIMEOUT_MS)

afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Every enhanced feature in a file: its baseline and proposed sides, and the
 * BMD-1182 rule its baseline breaks, if any.
 */
function enhancements(rows) {
  return Object.entries(MODULES).flatMap(([module, { kind, habitatOf }]) => {
    const baselines = new Map(
      rows[`${module}Baseline`].map((row) => [row.reference, row])
    )
    return rows[`${module}Enhancement`].map((proposedRow) => {
      const baselineRow = baselines.get(proposedRow.reference)
      const baseline = {
        habitat: habitatOf(baselineRow),
        condition: baselineRow.condition
      }
      const proposed = {
        habitat: habitatOf(proposedRow),
        condition: proposedRow.condition
      }
      return {
        ref: proposedRow.reference,
        kind,
        baseline,
        proposed,
        rule: unenhanceableBaseline(kind, baseline)?.rule ?? null
      }
    })
  })
}

function scenario(id) {
  return SCENARIOS.find((s) => s.id === id)
}

describe('the BMD-1182 scenarios', () => {
  it('are all in the catalogue', () => {
    for (const [id] of REFUSED) {
      expect(scenario(id)?.purpose).toBe(PURPOSE)
    }
  })

  it.each(REFUSED)(
    '%s: only %s is enhanced from a baseline the service cannot enhance (%s)',
    (id, ref, rule) => {
      const refused = enhancements(rowsById[id]).filter((e) => e.rule)
      expect(refused.map((e) => [e.ref, e.rule])).toEqual([[ref, rule]])
      expect(scenario(id).subject.ref).toBe(ref)
    }
  )

  it('invalid-area-medium-good-enhanced: H002 beside it is a valid enhancement', () => {
    const h002 = enhancements(
      rowsById['invalid-area-medium-good-enhanced']
    ).find((e) => e.ref === 'H002')
    expect(h002.rule).toBeNull()
    expect(
      checkEnhancement(h002.kind, h002.baseline, h002.proposed).valid
    ).toBe(true)
  })

  it('leave the tree out of the BNG Service format, which cannot draw it', () => {
    expect(
      scenarioInFormat(scenario('invalid-tree-good-enhanced'), FORMAT)
    ).toBe(false)
  })

  it.each(NULLED)(
    '%s: enhances no baseline the service cannot enhance, only invalidly',
    (id) => {
      const found = enhancements(rowsById[id])
      const subject = found.find((e) => e.ref === scenario(id).subject.ref)
      expect(found.filter((e) => e.rule)).toEqual([])
      expect(
        checkEnhancement(subject.kind, subject.baseline, subject.proposed).valid
      ).toBe(false)
    }
  )
})
