/**
 * A created area habitat is drawn on the ground its metric loses (BMD-1268).
 *
 * - One no lost parcel has room for, but the lost ground left on several
 *   does, is split across them, one linked piece on each, as the template
 *   records a habitat created over more than one lost parcel. It used to be
 *   drawn on the largest piece of leftover lost ground only, smaller than its
 *   row, with the rest written as sealed surface.
 * - One there is not lost ground enough for (more created than lost) fails
 *   the BNG Service run, naming it, rather than being drawn smaller than its
 *   row with the run reporting success.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it } from 'vitest'

import { buildPostInterventionRows } from '../index.mjs'
import { checkLineage } from '../src/bng-service/check-lineage.mjs'
import { generateBngServiceFromWorkbook } from '../src/bng-service/generate.mjs'
import { wkbToGeoJSON } from '../src/gpkg-io/index.mjs'
import { areaSquareMetres } from '../src/measure/index.mjs'

const CENTRE = [530000, 180000]
const SEEDS = [1, 2, 3]
const SQ_M_PER_HA = 10_000
const AREA_TOLERANCE_M2 = 0.01
const SS = 'Area/compensation not in local strategy/ no local strategy'
const POST = 'Area Habitats Post-Intervention'

const habitat = (ref, type, area, fate) => ({
  ref: String(ref),
  broad: 'Grassland',
  type,
  fullName: `Grassland - ${type}`,
  area,
  distinctiveness: 'Low',
  condition: 'Poor',
  strategicSignificance: SS,
  irreplaceable: false,
  isIndividualTree: false,
  areaRetained: fate.retained ?? 0,
  areaEnhanced: 0,
  areaLost: fate.lost ?? 0
})

const created = (ref, broad, type, area) => ({
  ref: String(ref),
  broad,
  type,
  fullName: `${broad} - ${type}`,
  area,
  distinctiveness: 'Medium',
  condition: 'Moderate',
  strategicSignificance: SS,
  advanceYears: 0,
  delayYears: 0,
  isIndividualTree: false
})

const linear = () => ({ baseline: [], created: [], enhancements: [] })

/**
 * 1 ha kept, 0.3 ha and 0.5 ha lost. `grassland` ha of neutral grassland is
 * created, and `scrub` ha of scrub (none for 0), which by default takes half
 * of the 0.5 ha lost parcel.
 */
function workbook(grassland, scrub = 0.25) {
  return {
    siteInfo: { totalSiteAreaHa: 1.8, projectName: 'Shortfall site' },
    habitats: {
      baseline: [
        habitat(1, 'Other neutral grassland', 1, { retained: 1 }),
        habitat(2, 'Modified grassland', 0.3, { lost: 0.3 }),
        habitat(3, 'Modified grassland', 0.5, { lost: 0.5 })
      ],
      created: [
        created(1, 'Grassland', 'Other neutral grassland', grassland),
        created(2, 'Heathland and shrub', 'Mixed scrub', scrub)
      ].filter((row) => row.area > 0),
      enhancements: []
    },
    hedgerows: linear(),
    watercourses: linear(),
    trees: { baseline: [], created: [] },
    summary: { warnings: [], skipped: [] }
  }
}

const createdRows = (wb) =>
  buildPostInterventionRows(wb).habitats.filter(
    (row) => row.retention === 'Created'
  )

describe('a created habitat no one lost parcel has room for', () => {
  it('is split across the lost ground left on each, one piece on each', () => {
    const rows = createdRows(workbook(0.55)).map(
      ({ ref, baselineRef, area, proposed }) => ({
        ref,
        baselineRef,
        area,
        type: proposed.type
      })
    )
    expect(rows).toEqual([
      {
        ref: 'H002',
        baselineRef: '2',
        area: 0.3,
        type: 'Other neutral grassland'
      },
      {
        ref: 'H003a',
        baselineRef: '3',
        area: expect.closeTo(0.25, 12),
        type: 'Other neutral grassland'
      },
      { ref: 'H003b', baselineRef: '3', area: 0.25, type: 'Mixed scrub' }
    ])
  })

  it('is not split when one parcel has room for it', () => {
    // Largest first, each onto the parcel with the most lost ground left.
    const rows = createdRows(workbook(0.25))
    expect(rows.map((row) => [row.ref, row.baselineRef, row.area])).toEqual([
      ['H002', '2', 0.25],
      ['H003', '3', 0.25]
    ])
  })

  describe('in a BNG Service file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'created-split-'))
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    it.each(SEEDS)(
      'its pieces add up to its area, with no sealed surface, seed %i',
      (seed) => {
        const out = path.join(dir, `split-${seed}.gpkg`)
        const result = generateBngServiceFromWorkbook(
          out,
          workbook(0.55),
          'split.xlsx',
          { centre: CENTRE, seed }
        )
        expect(result.success).toBe(true)
        expect(checkLineage(out)).toEqual([])

        const db = new Database(out, { readonly: true })
        try {
          const parcels = db
            .prepare(
              `SELECT "Habitat Ref" AS ref, "Parent Ref" AS parent, "Proposed Habitat Type" AS type, geom FROM "${POST}"`
            )
            .all()
            .map(({ geom, ...rest }) => ({
              ...rest,
              m2: areaSquareMetres(wkbToGeoJSON(geom))
            }))
          expect(parcels.map((p) => p.type)).not.toContain(
            'Developed land; sealed surface'
          )
          const grassland = parcels.filter(
            (p) => p.type === 'Other neutral grassland' && p.ref !== 'H001'
          )
          expect(grassland.map((p) => p.parent).sort()).toEqual([
            'H002',
            'H003'
          ])
          const total = grassland.reduce((sum, p) => sum + p.m2, 0)
          expect(Math.abs(total - 0.55 * SQ_M_PER_HA)).toBeLessThan(
            AREA_TOLERANCE_M2
          )
        } finally {
          db.close()
        }
      }
    )
  })
})

describe('more area habitat created than lost', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'created-short-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('fails the BNG Service run, naming the habitat and the exact difference, and writes no file', () => {
    const out = path.join(dir, 'over.gpkg')
    // 0.75 + 0.25 ha created on 0.8 ha lost.
    const result = generateBngServiceFromWorkbook(
      out,
      workbook(0.75),
      'over.xlsx',
      { centre: CENTRE, seed: 1 }
    )
    expect(result.success).toBe(false)
    expect(result.missing).toEqual([
      'Area Habitats Post-Intervention H004, Other neutral grassland created as 0.75 ha (A-2 Ref 1), but only 0.3 ha could be drawn, 0.45 ha (4,500 m²) short: the metric creates more area habitat than it loses, so reduce the created area by that much. The metric\'s own check allows up to 0.01 ha between them, so it may still say "Area Acceptable"'
    ])
    expect(existsSync(out)).toBe(false)
  })

  it('fails when it is over by no more than a rounding, giving the difference', () => {
    // 0.00005 ha (0.5 m²) more created than lost: the metric itself calls
    // that acceptable, but the file could not hold the habitats at their
    // area. The parcel both share comes up short, on one or the other.
    const result = generateBngServiceFromWorkbook(
      path.join(dir, 'rounding.gpkg'),
      workbook(0.55005),
      'rounding.xlsx',
      { centre: CENTRE, seed: 1 }
    )
    expect(result.success).toBe(false)
    expect(result.missing).toEqual([
      expect.stringMatching(
        /^Area Habitats Post-Intervention H003b, Mixed scrub created as 0\.25 ha \(A-2 Ref 2\), but only 0\.24995 ha could be drawn, 0\.00005 ha \(0\.5 m²\) short: /
      )
    ])
  })

  it('names a short piece of a split habitat by the metric row it comes from', () => {
    // 0.80005 ha of grassland alone on 0.3 + 0.5 ha lost: split 0.5 + 0.30005
    // ha, and the piece on the 0.3 ha parcel comes up 0.5 m² short. The user
    // finds the A-2 row and its whole area in their workbook, not the piece.
    const result = generateBngServiceFromWorkbook(
      path.join(dir, 'piece.gpkg'),
      workbook(0.80005, 0),
      'piece.xlsx',
      { centre: CENTRE, seed: 1 }
    )
    expect(result.success).toBe(false)
    expect(result.missing).toEqual([
      expect.stringMatching(
        /^Area Habitats Post-Intervention H002, a 0\.30005 ha piece of the Other neutral grassland created as 0\.80005 ha \(A-2 Ref 1\), split across lost parcels, but only 0\.3 ha could be drawn, 0\.00005 ha \(0\.5 m²\) short: /
      )
    ])
  })

  it('writes the file when created and lost area match exactly', () => {
    const result = generateBngServiceFromWorkbook(
      path.join(dir, 'exact.gpkg'),
      workbook(0.55),
      'exact.xlsx',
      { centre: CENTRE, seed: 1 }
    )
    expect(result.success).toBe(true)
  })
})
