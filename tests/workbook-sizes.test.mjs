/**
 * Generated sizes match the metric (BMD-1278, business rule BR1): a hedgerow
 * or watercourse drawn from a workbook row measures the row's length, and an
 * area parcel the row's area, as the service measures them (bng-library's
 * measure module), at baseline and post-intervention.
 *
 * Tolerance: 1 mm in length and 0.01 m² in area. Floating-point noise is
 * far inside both.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

import { areaSquareMetres, lengthMetres } from '../src/measure/index.mjs'
import { clearSeed, pointInRing, setSeed } from '../src/geometry.mjs'
import {
  drawWorkbookSite,
  generateFromWorkbook
} from '../src/orchestration.mjs'
import {
  derivePostInterventionLinearCoords,
  generateBaselineRiverGeometry,
  redLineRingFromArea
} from '../src/workbook/workbook-layers.mjs'

const LENGTH_TOLERANCE_M = 0.001
const AREA_TOLERANCE_M2 = 0.01
const SQ_M_PER_HA = 10_000
const CENTRE = [530000, 180000]
const SEEDS = [1, 2, 3, 17, 42]

const WORKBOOKS = {
  'hedgerow-created': JSON.parse(
    readFileSync(
      new URL('./fixtures/workbook-hedgerow-created.json', import.meta.url),
      'utf8'
    )
  ),
  ...JSON.parse(
    readFileSync(
      new URL('./fixtures/scenario-workbooks.json', import.meta.url),
      'utf8'
    )
  )
}

const line = (coordinates) => ({ type: 'LineString', coordinates })
const polygon = (cell) =>
  typeof cell[0][0] === 'number'
    ? { type: 'Polygon', coordinates: [cell] }
    : { type: 'Polygon', coordinates: cell }

/** Every drawn feature's measured size beside the size its row gives. */
function sizes(rows, drawn, measure, rowSize) {
  return rows.flatMap((row, i) =>
    drawn[i]
      ? [
          {
            ref: row.baselineRef ?? row.ref,
            want: rowSize(row),
            got: measure(drawn[i])
          }
        ]
      : []
  )
}

const lengthOf = (coords) => lengthMetres(line(coords))
const areaOf = (cell) => areaSquareMetres(polygon(cell))
const rowLength = (row) => row.lengthM
const rowArea = (row) => row.area * SQ_M_PER_HA

function expectWithin(measured, tolerance) {
  for (const { ref, want, got } of measured) {
    expect(Math.abs(got - want), `${ref}: ${got} for ${want}`).toBeLessThan(
      tolerance
    )
  }
}

describe('a workbook site measures the sizes in its workbook', () => {
  for (const [id, workbook] of Object.entries(WORKBOOKS)) {
    describe(id, () => {
      for (const seed of SEEDS) {
        const site = () => {
          const drawn = drawWorkbookSite(workbook, `${id}.xlsx`, {
            centre: CENTRE,
            seed
          })
          expect(drawn.success).toBe(true)
          return drawn
        }

        it(`hedgerows and watercourses, seed ${seed}`, () => {
          const { baselineRows: b, postRows: p, baseline, post } = site()
          expectWithin(
            [
              ...sizes(b.hedgerows, baseline.hedgeCoords, lengthOf, rowLength),
              ...sizes(b.rivers, baseline.riverCoords, lengthOf, rowLength),
              ...sizes(p.hedgerows, post.hedgeCoords, lengthOf, rowLength),
              ...sizes(p.rivers, post.riverCoords, lengthOf, rowLength)
            ],
            LENGTH_TOLERANCE_M
          )
        })

        it(`area habitats, seed ${seed}`, () => {
          const { baselineRows: b, postRows: p, baseline, post } = site()
          expectWithin(
            [
              ...sizes(b.habitats, baseline.habitatCells, areaOf, rowArea),
              ...sizes(p.habitats, post.habitatCells, areaOf, rowArea)
            ],
            AREA_TOLERANCE_M2
          )
        })
      }
    })
  }
})

describe('a generated line measures the length it was given', () => {
  // A 1 ha site: short lines bend gently, lines too long to fit fold back
  // from the red line, and the lengths are not whole metres, so neither path
  // can end on a round leg by chance.
  const ring = redLineRingFromArea(CENTRE[0], CENTRE[1], SQ_M_PER_HA)
  const LENGTHS = [0.6, 1.25, 3, 12.345, 99.99, 100.4, 250.75, 1234.5]

  it.each(SEEDS)('at baseline and as a created line, seed %i', (seed) => {
    setSeed(seed)
    try {
      const rows = LENGTHS.map((lengthM, i) => ({
        baselineRef: `R${i}`,
        lengthM
      }))
      const { coordsList, byRef } = generateBaselineRiverGeometry(ring, rows)
      const created = derivePostInterventionLinearCoords(
        ring,
        byRef,
        LENGTHS.map((lengthM) => ({ retention: 'Created', lengthM }))
      )
      expectWithin(
        [
          ...sizes(rows, coordsList, lengthOf, rowLength),
          ...sizes(rows, created, lengthOf, rowLength)
        ],
        LENGTH_TOLERANCE_M
      )
      expect(coordsList.every(Boolean)).toBe(true)
    } finally {
      clearSeed()
    }
  })

  it('bends rather than running dead straight', () => {
    setSeed(7)
    try {
      const { coordsList } = generateBaselineRiverGeometry(ring, [
        { baselineRef: 'R1', lengthM: 50 }
      ])
      const [start, ...rest] = coordsList[0]
      const end = rest.at(-1)
      const chord = Math.hypot(end[0] - start[0], end[1] - start[1])
      expect(coordsList[0].length).toBeGreaterThan(2)
      expect(chord).toBeLessThan(50)
    } finally {
      clearSeed()
    }
  })

  it('draws no line for a row with no length', () => {
    setSeed(3)
    try {
      const rows = [0, -5, Number.NaN].map((lengthM, i) => ({
        baselineRef: `R${i}`,
        lengthM
      }))
      const { coordsList, byRef } = generateBaselineRiverGeometry(ring, rows)
      expect(coordsList).toEqual([null, null, null])
      expect(byRef.size).toBe(0)
    } finally {
      clearSeed()
    }
  })

  it('cuts a short piece of a baseline line at its own length', () => {
    setSeed(5)
    try {
      const pieces = [99.7, 0.3]
      const { byRef } = generateBaselineRiverGeometry(ring, [
        { baselineRef: 'R1', lengthM: 100 }
      ])
      const post = derivePostInterventionLinearCoords(
        ring,
        byRef,
        pieces.map((lengthM) => ({
          baselineRef: 'R1',
          retention: 'Retained',
          lengthM
        }))
      )
      expectWithin(
        sizes(
          pieces.map((lengthM) => ({ ref: 'R1', lengthM })),
          post,
          lengthOf,
          rowLength
        ),
        LENGTH_TOLERANCE_M
      )
    } finally {
      clearSeed()
    }
  })

  // Parts of one baseline line that together are longer than it:
  // each is drawn at its own length, inside the red line, the first cut from
  // the start of the line and the next on from where it ends, carrying on past
  // the line's end.
  describe('parts longer than their baseline line together', () => {
    const BASELINE_M = 100
    const drawParts = (pieces, seed) => {
      setSeed(seed)
      try {
        const { byRef } = generateBaselineRiverGeometry(ring, [
          { baselineRef: 'R1', lengthM: BASELINE_M }
        ])
        const post = derivePostInterventionLinearCoords(
          ring,
          byRef,
          pieces.map(([retention, lengthM]) => ({
            baselineRef: 'R1',
            retention,
            lengthM
          }))
        )
        return { baseCoords: byRef.get('R1'), post }
      } finally {
        clearSeed()
      }
    }
    const rows = (pieces) =>
      pieces.map(([, lengthM]) => ({ ref: 'R1', lengthM }))

    it.each(SEEDS)('are each drawn at their own length, seed %i', (seed) => {
      const pieces = [
        ['Retained', 60],
        ['Enhanced', 80]
      ]
      const { baseCoords, post } = drawParts(pieces, seed)
      expectWithin(
        sizes(rows(pieces), post, lengthOf, rowLength),
        LENGTH_TOLERANCE_M
      )
      expect(post.flat().every((p) => pointInRing(p, ring))).toBe(true)
      expect(post[0][0]).toEqual(baseCoords[0])
      expect(post[1][0]).toEqual(post[0].at(-1))
      expect(post[1]).toContainEqual(baseCoords.at(-1))
    })

    it('starts a part at the line’s end when the parts before it took all of it', () => {
      const pieces = [
        ['Retained', BASELINE_M],
        ['Enhanced', 40]
      ]
      const { baseCoords, post } = drawParts(pieces, 11)
      expectWithin(
        sizes(rows(pieces), post, lengthOf, rowLength),
        LENGTH_TOLERANCE_M
      )
      expect(post[1][0]).toEqual(baseCoords.at(-1))
    })

    it('draws one part longer than its baseline line alone', () => {
      const pieces = [['Enhanced', 140]]
      const { baseCoords, post } = drawParts(pieces, 13)
      expectWithin(
        sizes(rows(pieces), post, lengthOf, rowLength),
        LENGTH_TOLERANCE_M
      )
      expect(post[0][0]).toEqual(baseCoords[0])
    })

    it('draws no line for a part too long to fit inside the site', () => {
      const { post } = drawParts(
        [
          ['Retained', 60],
          ['Enhanced', 20_000]
        ],
        3
      )
      expect(post[0]).not.toBeNull()
      expect(post[1]).toBeNull()
    })
  })
})

describe('a legacy file keeps whole metres in its Length column', () => {
  // "Length" is MEDIUMINT in the legacy template: the line is drawn to the
  // row's unrounded length, but the attribute holds whole metres, at
  // baseline as at post-intervention.
  it.each(Object.keys(WORKBOOKS))('%s', (id) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'workbook-sizes-'))
    try {
      const outPaths = {
        baseline: path.join(dir, 'b.gpkg'),
        postIntervention: path.join(dir, 'pi.gpkg')
      }
      const result = generateFromWorkbook(
        outPaths,
        WORKBOOKS[id],
        `${id}.xlsx`,
        { centre: CENTRE, seed: SEEDS[0] }
      )
      expect(result.success).toBe(true)
      for (const file of Object.values(outPaths)) {
        const db = new Database(file, { readonly: true })
        try {
          for (const table of ['Hedgerows', 'Rivers']) {
            const lengths = db
              .prepare(`SELECT "Length" AS length FROM "${table}"`)
              .all()
              .map((row) => row.length)
            expect(lengths.every(Number.isInteger), `${table}`).toBe(true)
          }
        } finally {
          db.close()
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
