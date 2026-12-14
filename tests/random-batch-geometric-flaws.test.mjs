/**
 * Every file with a geometric flaw is drawn from the same small fixture
 * site, so a flawed file differing from an ordinary one shows nothing about
 * its flaw. Each file here is read instead, and its named defect looked for:
 * a flaw's detector finds it in that flaw's file, in no other geometric
 * flaw's file (so the fixture does not carry it already), and in no valid
 * file.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  FORMAT_BNG_SERVICE,
  FORMAT_LEGACY,
  generateRandomBatch,
  randomBatchFlaws,
  setMode
} from '../index.mjs'
import { polygonArea } from '../src/geometry.mjs'
import {
  GEOMETRIC_FLAW_DETECTORS,
  readGeometries
} from './geometric-flaw-detectors.mjs'

const SEED = 3
const FORMATS = [FORMAT_BNG_SERVICE, FORMAT_LEGACY]
// Every geometric fixture's parcels miss the red line's area, as it holds one
// small seeded parcel, so this defect is in every geometric flaw's file.
const IN_EVERY_FIXTURE = 'area-sum-mismatch'
// A flaw that leaves the fixture's parcels as they are.
const PARCELS_UNCHANGED = 'tree-outside'

const geometricFlaws = (format) =>
  randomBatchFlaws(format)
    .filter((f) => f.category === 'geometric')
    .map((f) => f.name)

// Each format's geometric flaws' files, and a valid file, by flaw name.
const files = {}

async function flawedGeometries(format, flaw) {
  const { files: batch } = generateRandomBatch({
    count: 1,
    flawedCount: 1,
    flawChoices: [flaw],
    format,
    seed: SEED
  })
  return readGeometries(batch[0].buffer)
}

function habitatArea(geometries) {
  return Object.entries(geometries)
    .filter(([name]) => /^(Habitats|Area Habitats Baseline)$/.test(name))
    .flatMap(([, collection]) => collection.features)
    .map((f) =>
      f.geometry.type === 'MultiPolygon'
        ? f.geometry.coordinates[0][0]
        : f.geometry.coordinates[0]
    )
    .reduce((sum, ring) => sum + Math.abs(polygonArea(ring)), 0)
}

beforeAll(async () => {
  setMode('silent')
  for (const format of FORMATS) {
    files[format] = { valid: null, flawed: {} }
    for (const flaw of geometricFlaws(format)) {
      files[format].flawed[flaw] = await flawedGeometries(format, flaw)
    }
    const { files: valid } = generateRandomBatch({
      count: 1,
      format,
      seed: SEED
    })
    files[format].valid = await readGeometries(valid[0].buffer)
  }
})
afterAll(() => setMode('cli'))

describe('a random batch file with a geometric flaw', () => {
  it.each(FORMATS)(
    'has a detector for every geometric flaw a %s batch draws',
    (format) => {
      expect(Object.keys(GEOMETRIC_FLAW_DETECTORS).sort()).toEqual(
        geometricFlaws(format).sort()
      )
    }
  )

  it.each(
    FORMATS.flatMap((format) =>
      geometricFlaws(format).map((flaw) => [format, flaw])
    )
  )('a %s file carries %s, which no valid file does', (format, flaw) => {
    const detect = GEOMETRIC_FLAW_DETECTORS[flaw]

    expect(detect(files[format].flawed[flaw])).toBe(true)
    expect(detect(files[format].valid)).toBe(false)
  })

  it.each(
    FORMATS.flatMap((format) =>
      geometricFlaws(format)
        .filter((flaw) => flaw !== IN_EVERY_FIXTURE)
        .map((flaw) => [format, flaw])
    )
  )('no other %s geometric file carries %s', (format, flaw) => {
    const detect = GEOMETRIC_FLAW_DETECTORS[flaw]
    const others = Object.entries(files[format].flawed).filter(
      ([other]) => other !== flaw
    )

    for (const [other, geometries] of others) {
      expect(detect(geometries), `${other}'s file`).toBe(false)
    }
  })

  it.each(FORMATS)(
    'a %s area-sum-mismatch file has parcel area the fixture alone does not',
    (format) => {
      const flawed = files[format].flawed
      expect(habitatArea(flawed[IN_EVERY_FIXTURE])).toBeGreaterThan(
        habitatArea(flawed[PARCELS_UNCHANGED])
      )
    }
  )
})
