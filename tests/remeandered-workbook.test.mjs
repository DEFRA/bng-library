/**
 * A re-meandered watercourse drawn from a workbook (BMD-1278): the Metric
 * counts a re-meandered channel's whole new length as enhanced, with no loss
 * (BMD-1212), so an enhanced row can be longer than the baseline it comes
 * from. Its line must still measure the row's length, keep to the red line,
 * and stay linked to its baseline in a BNG Service file. It follows the rest
 * of its baseline line, then carries on past the line's end (BMD-1285).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it } from 'vitest'

import { checkLineage } from '../src/bng-service/check-lineage.mjs'
import { generateBngServiceFromWorkbook } from '../src/bng-service/generate.mjs'
import { clearSeed, pointInRing, setSeed } from '../src/geometry.mjs'
import { wkbToGeoJSON } from '../src/gpkg-io/index.mjs'
import { lengthMetres } from '../src/measure/index.mjs'
import {
  derivePostInterventionLinearCoords,
  generateBaselineRiverGeometry,
  redLineRingFromArea
} from '../src/workbook/workbook-layers.mjs'
import { buildPostInterventionRows } from '../src/workbook/workbook-rows.mjs'

const LENGTH_TOLERANCE_M = 0.001
const CENTRE = [530000, 180000]
const SEEDS = [1, 2, 3, 17, 42]
const HECTARE_M2 = 10_000
const KM_TO_M = 1000
// The harness's re-meandered scenarios lengthen a channel by 30% to 50%.
const REMEANDER_FACTOR = 1.3
// 40% of the channel retained, the other 60% re-meandered into a channel 90%
// as long as the whole baseline.
const RETAINED_SHARE = 0.4
const ENHANCED_SHARE = 0.9
const LOST_M = 10

const length = (coords) =>
  lengthMetres({ type: 'LineString', coordinates: coords })
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1]
const nearPoint = (a, b) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) < LENGTH_TOLERANCE_M
const passesThrough = (coords, point) =>
  coords.some((vertex) => nearPoint(vertex, point))

/** A 100 m baseline watercourse and its post-intervention lines. */
function derive(seed, postRows) {
  setSeed(seed)
  try {
    const ring = redLineRingFromArea(CENTRE[0], CENTRE[1], HECTARE_M2)
    const { byRef } = generateBaselineRiverGeometry(ring, [
      { baselineRef: 'R1', lengthM: 100 }
    ])
    const rows = postRows.map((row) => ({ baselineRef: 'R1', ...row }))
    const post = derivePostInterventionLinearCoords(ring, byRef, rows)
    return { ring, baseline: byRef.get('R1'), post }
  } finally {
    clearSeed()
  }
}

function expectLength(coords, lengthM) {
  expect(Math.abs(length(coords) - lengthM)).toBeLessThan(LENGTH_TOLERANCE_M)
}

describe('an enhanced row longer than its baseline runs on past its end', () => {
  it.each(SEEDS)('a whole channel, seed %i', (seed) => {
    const { ring, baseline, post } = derive(seed, [
      { retention: 'Enhanced', lengthM: 130 }
    ])
    const [line] = post
    expectLength(line, 130)
    // It starts where the baseline starts and follows it to its end...
    expect(samePoint(line[0], baseline[0])).toBe(true)
    expect(passesThrough(line, baseline.at(-1))).toBe(true)
    // ...and stays inside the red line as it carries on.
    expect(line.every((point) => pointInRing(point, ring))).toBe(true)
  })

  it.each(SEEDS)('the rest of a part-retained channel, seed %i', (seed) => {
    const { ring, baseline, post } = derive(seed, [
      { retention: 'Retained', lengthM: 40 },
      { retention: 'Enhanced', lengthM: 90 }
    ])
    const [retained, enhanced] = post
    expectLength(retained, 40)
    expectLength(enhanced, 90)
    // The enhanced part carries on from where the retained part stops,
    // through the baseline's end, inside the red line.
    expect(samePoint(enhanced[0], retained.at(-1))).toBe(true)
    expect(passesThrough(enhanced, baseline.at(-1))).toBe(true)
    expect(enhanced.every((point) => pointInRing(point, ring))).toBe(true)
  })

  it.each(SEEDS)('a row with no baseline left, seed %i', (seed) => {
    const { ring, baseline, post } = derive(seed, [
      { retention: 'Retained', lengthM: 100 },
      { retention: 'Enhanced', lengthM: 30 }
    ])
    expectLength(post[0], 100)
    expectLength(post[1], 30)
    // It starts where the baseline ends.
    expect(nearPoint(post[1][0], baseline.at(-1))).toBe(true)
    expect(post[1].every((point) => pointInRing(point, ring))).toBe(true)
  })
})

// The fixture's canal R001 is enhanced whole; here it is re-meandered to
// 1.3 times its baseline length, as the Metric would record it.
const fixture = JSON.parse(
  readFileSync(
    new URL('./fixtures/scenario-workbooks.json', import.meta.url),
    'utf8'
  )
)['intervention/watercourse-enhanced']
const workbook = structuredClone(fixture)
const canal = workbook.watercourses.baseline[0]
canal.lengthEnhancedKm = canal.lengthKm * REMEANDER_FACTOR
canal.lengthEnhancedM = canal.lengthEnhancedKm * KM_TO_M

/** The fixture workbook with its canal and hedgerow lengths changed. */
function withLengths({ canalLengths = {}, hedgeLengths = {} }) {
  const copy = structuredClone(fixture)
  Object.assign(copy.watercourses.baseline[0], canalLengths)
  Object.assign(copy.hedgerows.baseline[0], hedgeLengths)
  return copy
}

const accountingWarnings = (wb) =>
  buildPostInterventionRows(wb).warnings.filter((warning) =>
    warning.includes('length accounting off')
  )

describe('reading a re-meandered watercourse', () => {
  it('gives no length accounting warning', () => {
    expect(accountingWarnings(workbook)).toEqual([])
  })

  it('gives none when part of it is retained', () => {
    const { lengthM } = fixture.watercourses.baseline[0]
    const split = withLengths({
      canalLengths: {
        lengthRetainedM: lengthM * RETAINED_SHARE,
        lengthEnhancedM: lengthM * ENHANCED_SHARE
      }
    })
    expect(accountingWarnings(split)).toEqual([])
  })

  it('still warns for a watercourse that records a loss as well', () => {
    const { lengthM } = fixture.watercourses.baseline[0]
    const withLoss = withLengths({
      canalLengths: {
        lengthEnhancedM: lengthM * REMEANDER_FACTOR,
        lengthLostM: LOST_M
      }
    })
    expect(accountingWarnings(withLoss)).toEqual([
      expect.stringMatching(/^R ref 1: length accounting off/)
    ])
  })

  it('still warns for a watercourse lengthened past any re-meander', () => {
    const { lengthM } = fixture.watercourses.baseline[0]
    const unitsMixedUp = withLengths({
      canalLengths: { lengthEnhancedM: lengthM * KM_TO_M }
    })
    expect(accountingWarnings(unitsMixedUp)).toEqual([
      expect.stringMatching(/^R ref 1: length accounting off/)
    ])
  })

  it('still warns for a hedgerow enhanced past its length', () => {
    const { lengthM } = fixture.hedgerows.baseline[0]
    const longHedge = withLengths({
      hedgeLengths: { lengthEnhancedM: lengthM * REMEANDER_FACTOR }
    })
    expect(accountingWarnings(longHedge)).toEqual([
      expect.stringMatching(/^HG ref 1: length accounting off/)
    ])
  })
})

describe('a re-meandered watercourse in a BNG Service file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'remeandered-workbook-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it.each(SEEDS)('measures its enhanced length, linked, seed %i', (seed) => {
    const out = path.join(dir, `seed-${seed}.gpkg`)
    const result = generateBngServiceFromWorkbook(
      out,
      workbook,
      'remeandered.xlsx',
      { centre: CENTRE, seed }
    )
    expect(result.success).toBe(true)
    expect(checkLineage(out)).toEqual([])

    const db = new Database(out, { readonly: true })
    try {
      const rows = db
        .prepare(
          `SELECT "Habitat Ref" AS ref, "Retention Category" AS retention, geom FROM "Watercourses Post-Intervention"`
        )
        .all()
      const enhanced = rows.find(
        (row) => row.ref === 'R001' && row.retention === 'Enhanced'
      )
      expect(enhanced).toBeDefined()
      expect(
        Math.abs(
          lengthMetres(wkbToGeoJSON(enhanced.geom)) - canal.lengthEnhancedM
        )
      ).toBeLessThan(LENGTH_TOLERANCE_M)
    } finally {
      db.close()
    }
  })
})
