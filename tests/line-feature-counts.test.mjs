import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openGeoPackageReadonly } from '../src/gpkg-io/index.mjs'
import { FORMAT_BNG_SERVICE, generateSyntheticGpkg } from '../index.mjs'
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

  const STAGE_TABLES = [
    'Hedgerows Baseline',
    'Hedgerows Post-Intervention',
    'Watercourses Baseline',
    'Watercourses Post-Intervention'
  ]

  const stageCounts = (name, options) => {
    const file = path.join(outDir, name)
    const { buffer } = generateSyntheticGpkg({
      numParcels: NUM_PARCELS,
      seed: 1,
      format: FORMAT_BNG_SERVICE,
      irreplaceableLayers: [],
      ...options
    })
    writeFileSync(file, buffer)
    return STAGE_TABLES.map((table) => rowCount(file, table))
  }

  // A Created feature with no parent has no baseline row, and a lost one no
  // post-intervention row, so neither stage holds every drawn feature; the
  // template's own site changes add watercourses. The counts are seed 1's.
  it.each([
    ['neither count', {}, [4, 4, 6, 5]],
    ['both counts', { numHedgerows: 30, numRivers: 25 }, [27, 24, 22, 23]],
    ['the hedgerow count alone', { numHedgerows: 30 }, [27, 24, 6, 5]],
    ['the river count alone', { numRivers: 25 }, [4, 4, 18, 24]]
  ])('writes a BNG Service file given %s', (label, options, expected) => {
    expect(stageCounts(`${label}.gpkg`, options)).toEqual(expected)
  })

  // The site's worse habitats and site changes add hedgerows and
  // watercourses of their own, unless the layer is empty. A count that
  // resolves to 0 (a negative, or one below 1) empties it as 0 does.
  it.each(
    [0, -3, 0.9].flatMap((count) => [
      [`no hedgerows (${count})`, { numHedgerows: count }, [0, 0, 6, 5]],
      [`no rivers (${count})`, { numRivers: count }, [4, 4, 0, 0]]
    ])
  )('writes a BNG Service file with %s', (label, options, expected) => {
    expect(stageCounts(`zero-${label}.gpkg`, options)).toEqual(expected)
  })

  it('writes a BNG Service file with neither when asked for 0 of both', () => {
    expect(
      stageCounts('zero-both.gpkg', { numHedgerows: 0, numRivers: 0 })
    ).toEqual([0, 0, 0, 0])
  })

  it('refuses a site-change flaw with no river to draw it on', () => {
    expect(() =>
      generateSyntheticGpkg({
        numParcels: NUM_PARCELS,
        seed: 1,
        format: FORMAT_BNG_SERVICE,
        irreplaceableLayers: [],
        numRivers: 0,
        flaws: ['culvert-outside']
      })
    ).toThrow(
      'culvert-outside breaks a watercourse change, so it cannot be drawn with the rivers layer empty (or numRivers 0)'
    )
  })
})
