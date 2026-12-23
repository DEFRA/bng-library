/**
 * Lost area with nothing created in its place (BMD-1284).
 *
 * The generator writes that ground as a post-intervention parcel with no
 * habitat details, so the post-intervention area habitats still add up to
 * the site. It used to write "Developed land; sealed surface", which no user
 * chose. In the BNG Service template the parcel is Created, linked to the
 * baseline parcel whose lost area it covers, and the service lists it as
 * incomplete, for the user to choose what it becomes.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it } from 'vitest'

import { checkLineage } from '../src/bng-service/check-lineage.mjs'
import { generateBngServiceFromWorkbook } from '../src/bng-service/generate.mjs'
import { wkbToGeoJSON } from '../src/gpkg-io/index.mjs'
import { areaSquareMetres } from '../src/measure/index.mjs'
import { generateFromWorkbook } from '../src/orchestration.mjs'

const CENTRE = [530000, 180000]
const SEEDS = [1, 2, 3]
const SQ_M_PER_HA = 10_000
const AREA_TOLERANCE_M2 = 0.01
const SS = 'Area/compensation not in local strategy/ no local strategy'
const SEALED_SURFACE = 'Developed land; sealed surface'
const POST = 'Area Habitats Post-Intervention'
const RED_LINE = 'Red Line Boundary'
const BLANK_COLUMNS = [
  'Proposed Broad Habitat Type',
  'Proposed Habitat Type',
  'Proposed Distinctiveness',
  'Proposed Condition',
  'Proposed Strategic Significance'
]

const baseline = (ref, area, fate) => ({
  ref: String(ref),
  broad: 'Grassland',
  type: 'Modified grassland',
  fullName: 'Grassland - Modified grassland',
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

const created = (ref, area) => ({
  ref: String(ref),
  broad: 'Grassland',
  type: 'Other neutral grassland',
  fullName: 'Grassland - Other neutral grassland',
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
 * 1 ha kept; 0.5 ha lost whole; 0.75 ha with 0.5 ha of it lost. The created
 * rows given go on that lost ground.
 */
function workbook(createdRows) {
  return {
    siteInfo: { totalSiteAreaHa: 2.25, projectName: 'Lost ground site' },
    habitats: {
      baseline: [
        baseline(1, 1, { retained: 1 }),
        baseline(2, 0.5, { lost: 0.5 }),
        baseline(3, 0.75, { retained: 0.25, lost: 0.5 })
      ],
      created: createdRows,
      enhancements: []
    },
    hedgerows: linear(),
    watercourses: linear(),
    trees: { baseline: [], created: [] },
    summary: { warnings: [], skipped: [] }
  }
}

// 0.2 ha created: 0.8 ha of the 1 ha lost has nothing created on it.
const PART_REPLACED = () => workbook([created(1, 0.2)])
// 0.5 + 0.5 ha created: all the lost ground is replaced.
const ALL_REPLACED = () => workbook([created(1, 0.5), created(2, 0.5)])

function readSite(file) {
  const db = new Database(file, { readonly: true })
  try {
    const parcels = db
      .prepare(`SELECT * FROM "${POST}"`)
      .all()
      .map(({ geom, ...row }) => ({
        ...row,
        m2: areaSquareMetres(wkbToGeoJSON(geom))
      }))
    const [redLine] = db.prepare(`SELECT geom FROM "${RED_LINE}"`).all()
    return { parcels, redLineM2: areaSquareMetres(wkbToGeoJSON(redLine.geom)) }
  } finally {
    db.close()
  }
}

const blank = (parcel) =>
  BLANK_COLUMNS.every((column) => parcel[column] === null)

describe('lost area with nothing created on it, in a BNG Service file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'blank-lost-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const generate = (wb, name, seed) => {
    const out = path.join(dir, `${name}-${seed}.gpkg`)
    const result = generateBngServiceFromWorkbook(out, wb, `${name}.xlsx`, {
      centre: CENTRE,
      seed
    })
    expect(result.success).toBe(true)
    expect(checkLineage(out)).toEqual([])
    return readSite(out)
  }

  it.each(SEEDS)(
    'is a Created parcel with no habitat details, linked to the parcel it was lost from, seed %i (AC1)',
    (seed) => {
      const { parcels } = generate(PART_REPLACED(), 'part', seed)
      const blanks = parcels.filter(blank)
      expect(blanks.length).toBeGreaterThan(0)
      for (const parcel of blanks) {
        expect(parcel['Retention Category']).toBe('Created')
        expect(['H002', 'H003']).toContain(parcel['Parent Ref'])
      }
      const blankM2 = blanks.reduce((sum, parcel) => sum + parcel.m2, 0)
      expect(Math.abs(blankM2 - 0.8 * SQ_M_PER_HA)).toBeLessThan(
        AREA_TOLERANCE_M2
      )
    }
  )

  it.each(SEEDS)(
    'writes no sealed surface, and the parcels still fill the site, seed %i (AC1)',
    (seed) => {
      const { parcels, redLineM2 } = generate(PART_REPLACED(), 'fill', seed)
      expect(parcels.map((p) => p['Proposed Habitat Type'])).not.toContain(
        SEALED_SURFACE
      )
      const totalM2 = parcels.reduce((sum, parcel) => sum + parcel.m2, 0)
      expect(Math.abs(totalM2 - redLineM2)).toBeLessThan(AREA_TOLERANCE_M2)
    }
  )

  it.each(SEEDS)(
    'is not written where created habitats take all the lost area, seed %i (AC3)',
    (seed) => {
      const { parcels } = generate(ALL_REPLACED(), 'all', seed)
      expect(parcels.filter(blank)).toEqual([])
      expect(parcels.map((p) => p['Proposed Habitat Type'])).not.toContain(
        SEALED_SURFACE
      )
      expect(
        parcels
          .filter((p) => p['Retention Category'] === 'Created')
          .map((p) => [p['Parent Ref'], p['Proposed Habitat Type']])
          .sort()
      ).toEqual([
        ['H002', 'Other neutral grassland'],
        ['H003', 'Other neutral grassland']
      ])
    }
  )
})

describe('lost area with nothing created on it, in a legacy file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'blank-lost-legacy-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('is a parcel with no habitat details, not sealed surface', () => {
    const out = {
      baseline: path.join(dir, 'baseline.gpkg'),
      postIntervention: path.join(dir, 'post.gpkg')
    }
    const result = generateFromWorkbook(out, PART_REPLACED(), 'part.xlsx', {
      centre: CENTRE,
      seed: 1
    })
    expect(result.success).toBe(true)

    const db = new Database(out.postIntervention, { readonly: true })
    try {
      const rows = db.prepare('SELECT * FROM "Habitats"').all()
      expect(rows.map((r) => r['Proposed Habitat Type'])).not.toContain(
        SEALED_SURFACE
      )
      const blanks = rows.filter((r) => r['Parcel Ref'].startsWith('HD'))
      expect(blanks.length).toBeGreaterThan(0)
      for (const row of blanks) {
        expect(BLANK_COLUMNS.map((column) => row[column])).toEqual(
          BLANK_COLUMNS.map(() => null)
        )
      }
    } finally {
      db.close()
    }
  })
})
