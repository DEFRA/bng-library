import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openGeoPackageReadonly } from '../src/gpkg-io/index.mjs'
import {
  FORMAT_BNG_SERVICE,
  generateOne,
  generateSyntheticGpkg
} from '../index.mjs'
import { computeLayerCounts, drawSite } from '../src/synthetic/draw/site.mjs'

const CENTRE = [530000, 180000]
const NUM_PARCELS = 5
const NO_EMPTY_LAYERS = new Set()

describe('explicit hedgerow and river counts', () => {
  it('derives each from the parcel count when absent', () => {
    expect(computeLayerCounts(150, NO_EMPTY_LAYERS)).toMatchObject({
      numHedgerows: 50,
      numRivers: 10
    })
  })

  it.each([
    [
      { numHedgerows: 40, numRivers: 30 },
      { numHedgerows: 40, numRivers: 30 }
    ],
    [
      { numHedgerows: 0, numRivers: 0 },
      { numHedgerows: 0, numRivers: 0 }
    ],
    [
      { numHedgerows: 7.9, numRivers: -3 },
      { numHedgerows: 7, numRivers: 0 }
    ]
  ])('honours %j as %j', (explicit, expected) => {
    expect(
      computeLayerCounts(NUM_PARCELS, NO_EMPTY_LAYERS, explicit)
    ).toMatchObject(expected)
  })

  it('still leaves an emptied layer empty', () => {
    expect(
      computeLayerCounts(NUM_PARCELS, new Set(['hedgerows', 'rivers']), {
        numHedgerows: 40,
        numRivers: 30
      })
    ).toMatchObject({ numHedgerows: 0, numRivers: 0 })
  })

  it('draws a site with those counts', () => {
    const site = drawSite(CENTRE, {
      numParcels: NUM_PARCELS,
      numHedgerows: 12,
      numRivers: 9
    })
    expect(site.hedgerows).toHaveLength(12)
    expect(site.rivers).toHaveLength(9)
  })
})

describe('explicit hedgerow and river counts in a generated file', () => {
  let outDir

  beforeAll(() => {
    outDir = mkdtempSync(path.join(tmpdir(), 'bng-line-counts-'))
  })

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true })
  })

  const rowCount = (file, table) => {
    const db = openGeoPackageReadonly(file)
    try {
      return db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n
    } finally {
      db.close()
    }
  }

  it('writes them to a legacy file', () => {
    const file = path.join(outDir, 'legacy.gpkg')
    generateOne(file, CENTRE, {
      numParcels: NUM_PARCELS,
      numHedgerows: 12,
      numRivers: 9,
      seed: 1
    })
    expect(rowCount(file, 'Hedgerows')).toBe(12)
    expect(rowCount(file, 'Rivers')).toBe(9)
  })

  // A Created feature with no parent has no baseline row, and a lost one no
  // post-intervention row, so neither stage holds every drawn feature. More
  // drawn gives more in both.
  it('gives a BNG Service file more of each in both stages', () => {
    const counts = (name, options) => {
      const file = path.join(outDir, name)
      const { buffer } = generateSyntheticGpkg({
        numParcels: NUM_PARCELS,
        seed: 1,
        format: FORMAT_BNG_SERVICE,
        irreplaceableLayers: [],
        ...options
      })
      writeFileSync(file, buffer)
      return [
        'Hedgerows Baseline',
        'Hedgerows Post-Intervention',
        'Watercourses Baseline',
        'Watercourses Post-Intervention'
      ].map((table) => rowCount(file, table))
    }
    const derived = counts('derived.gpkg', {})
    const explicit = counts('explicit.gpkg', {
      numHedgerows: 30,
      numRivers: 30
    })
    explicit.forEach((n, i) => expect(n).toBeGreaterThan(derived[i]))
  })
})
