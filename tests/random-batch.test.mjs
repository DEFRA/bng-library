import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  FORMAT_BNG_SERVICE,
  FORMAT_LEGACY,
  FlawSelectionError,
  MAX_RANDOM_BATCH_COUNT,
  MIN_RANDOM_BATCH_COUNT,
  RANDOM_BATCH_PARCELS,
  RANDOM_BATCH_TREES,
  RANDOM_BATCH_WORSE_PER_KIND,
  WORSE_KINDS,
  checkLineage,
  checkTemplateValues,
  generateRandomBatch,
  generateSyntheticGpkg,
  listFlaws,
  randomBatchFlaws,
  setMode
} from '../index.mjs'

const CENTRE = [530000, 180000]
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0')
// Large enough that both a file with the template's features and one
// without them are all but certain to be drawn.
const CHECKED_BATCH = 20
const IRREPLACEABLE_COLUMN = 'Irreplaceable Habitat'
// A flawed batch kept small, so the test stays well inside its time limit.
// A batch large enough, from seed 1, to vary every setting it draws.
const VARIED_BATCH = 8
// A seed whose first draw for tree-count-not-whole has no trees.
const TREE_COUNT_REDRAW_SEED = 71
const FLAWED_CHECKED_BATCH = 30

beforeAll(() => setMode('silent'))
afterAll(() => setMode('cli'))

const inRange = (value, { min, max }) =>
  Number.isInteger(value) && value >= min && value <= max

// Every value the file's Irreplaceable Habitat columns hold, across its
// habitat and tree tables.
function irreplaceableValues(db) {
  const tables = db
    .prepare('SELECT table_name FROM gpkg_contents')
    .all()
    .map((row) => row.table_name)
    .filter((table) =>
      db
        .prepare('SELECT name FROM pragma_table_info(?)')
        .all(table)
        .some((column) => column.name === IRREPLACEABLE_COLUMN)
    )
  const values = new Set(
    tables.flatMap((table) =>
      db
        .prepare(
          `SELECT DISTINCT "${IRREPLACEABLE_COLUMN}" AS v FROM "${table}"`
        )
        .all()
        .map((row) => row.v)
    )
  )
  return [...values].sort()
}

function withDatabase(buffer, fn) {
  const db = new Database(buffer)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

describe('generateRandomBatch', () => {
  it.each([0, MAX_RANDOM_BATCH_COUNT + 1, 2.5, '10', undefined])(
    'refuses %j as the count',
    (count) => {
      expect(() => generateRandomBatch({ count })).toThrow(FlawSelectionError)
    }
  )

  it('refuses a format it does not know, and a seed that is not an integer', () => {
    expect(() =>
      generateRandomBatch({ count: 1, format: 'shapefile' })
    ).toThrow(/format must be one of: legacy, bng-service/)
    expect(() => generateRandomBatch({ count: 1, seed: 1.5 })).toThrow(
      /seed must be an integer/
    )
  })

  it('names the files in order, numbered to the width of the count', () => {
    const { files, manifest } = generateRandomBatch({ count: 12, seed: 1 })

    expect(files.map((f) => f.filenameHint)).toEqual(
      Array.from(
        { length: 12 },
        (_, i) => `random-${String(i + 1).padStart(2, '0')}.gpkg`
      )
    )
    expect(manifest.files.map((f) => f.file)).toEqual(
      files.map((f) => f.filenameHint)
    )
    for (const { buffer } of files) {
      expect(buffer.subarray(0, SQLITE_MAGIC.length)).toEqual(SQLITE_MAGIC)
    }
  })

  it('writes one file for the fewest asked for', () => {
    const { files } = generateRandomBatch({
      count: MIN_RANDOM_BATCH_COUNT,
      seed: 2
    })
    expect(files.map((f) => f.filenameHint)).toEqual(['random-1.gpkg'])
  })

  it('draws BNG Service settings in range, with habitats that get worse only among the template features', () => {
    const { manifest } = generateRandomBatch({
      count: CHECKED_BATCH,
      centre: CENTRE,
      seed: 3
    })

    expect(manifest.format).toBe(FORMAT_BNG_SERVICE)
    expect(manifest.centre).toEqual(CENTRE)
    expect(manifest.seed).toBe(3)
    for (const entry of manifest.files) {
      expect(Number.isInteger(entry.seed)).toBe(true)
      expect(inRange(entry.numParcels, RANDOM_BATCH_PARCELS)).toBe(true)
      expect(inRange(entry.numTrees, RANDOM_BATCH_TREES)).toBe(true)
      expect(entry.irreplaceableLayers).toEqual([])
      if (entry.templateFeatures) {
        expect(Object.keys(entry.worseHabitatCounts)).toEqual(WORSE_KINDS)
        for (const n of Object.values(entry.worseHabitatCounts)) {
          expect(inRange(n, RANDOM_BATCH_WORSE_PER_KIND)).toBe(true)
        }
      } else {
        expect(entry.templateFeatures).toBe(false)
        expect(entry).not.toHaveProperty('worseHabitatCounts')
      }
    }
    const withFeatures = manifest.files.map((f) => f.templateFeatures)
    expect(new Set(withFeatures)).toEqual(new Set([true, false]))
  })

  // The ranges alone would pass if every file had the same size: a seeded
  // batch must vary each setting it draws, worse-habitat counts of every
  // kind among the files with the template's features included.
  it('varies each setting it draws from file to file', () => {
    const { manifest } = generateRandomBatch({ count: VARIED_BATCH, seed: 1 })
    const distinct = (values) => new Set(values).size
    const withWorse = manifest.files.filter((e) => e.worseHabitatCounts)

    expect(distinct(manifest.files.map((e) => e.numParcels))).toBeGreaterThan(1)
    expect(distinct(manifest.files.map((e) => e.numTrees))).toBeGreaterThan(1)
    expect(distinct(manifest.files.map((e) => e.templateFeatures))).toBe(2)
    expect(withWorse.length).toBeGreaterThan(1)
    for (const kind of WORSE_KINDS) {
      expect(
        distinct(withWorse.map((e) => e.worseHabitatCounts[kind])),
        kind
      ).toBeGreaterThan(1)
    }
  })

  it('draws only the shared settings in the legacy format', () => {
    const { manifest } = generateRandomBatch({
      count: 3,
      format: FORMAT_LEGACY,
      seed: 4
    })

    expect(manifest.format).toBe(FORMAT_LEGACY)
    for (const entry of manifest.files) {
      expect(Object.keys(entry).sort()).toEqual(
        ['file', 'numParcels', 'numTrees', 'seed'].sort()
      )
    }
  })

  it('gives the same batch again for the same seed', () => {
    const a = generateRandomBatch({ count: 3, seed: 5 })
    const b = generateRandomBatch({ count: 3, seed: 5 })

    expect(b.manifest).toEqual(a.manifest)
    a.files.forEach((file, i) => {
      expect(Buffer.compare(file.buffer, b.files[i].buffer)).toBe(0)
    })
  })

  it('draws a different batch each time without a seed', () => {
    const a = generateRandomBatch({ count: 2 })
    const b = generateRandomBatch({ count: 2 })

    expect(a.manifest).not.toHaveProperty('seed')
    expect(b.manifest.files).not.toEqual(a.manifest.files)
  })

  it.each([FORMAT_BNG_SERVICE, FORMAT_LEGACY])(
    'rebuilds a %s file byte for byte from its manifest entry',
    (format) => {
      const { files, manifest } = generateRandomBatch({
        count: 2,
        format,
        centre: CENTRE
      })

      manifest.files.forEach(({ file, ...settings }, i) => {
        const again = generateSyntheticGpkg({
          ...settings,
          centre: manifest.centre,
          format
        })
        expect(file).toBe(files[i].filenameHint)
        expect(Buffer.compare(again.buffer, files[i].buffer)).toBe(0)
      })
    }
  )

  it('writes BNG Service files whose lineage and values the template accepts', () => {
    const { files } = generateRandomBatch({ count: CHECKED_BATCH, seed: 6 })

    for (const { buffer, filenameHint, messages } of files) {
      expect(
        messages.filter((m) => m.level === 'warn'),
        filenameHint
      ).toEqual([])
      withDatabase(buffer, (db) => {
        expect(checkLineage(db), filenameHint).toEqual([])
        expect(checkTemplateValues(db), filenameHint).toEqual([])
        expect(irreplaceableValues(db), filenameHint).toEqual(['No'])
      })
    }
  })

  it.each([-1, 4, 1.5, '2'])(
    'refuses %j as the number of flawed files',
    (flawedCount) => {
      expect(() => generateRandomBatch({ count: 3, flawedCount })).toThrow(
        FlawSelectionError
      )
    }
  )

  it.each([FORMAT_BNG_SERVICE, FORMAT_LEGACY])(
    'gives %s files exactly the number of flawed files asked for, each named for its flaw',
    (format) => {
      const { files, manifest } = generateRandomBatch({
        count: 12,
        flawedCount: 5,
        format,
        seed: 8
      })
      const codes = new Map(
        randomBatchFlaws(format).map((f) => [f.name, f.errorCode])
      )
      const flawed = manifest.files.filter((entry) => entry.flaws)

      expect(flawed).toHaveLength(5)
      for (const entry of flawed) {
        expect(entry.flaws).toHaveLength(1)
        const [flaw] = entry.flaws
        expect(entry.file).toMatch(new RegExp(`^random-\\d+-${flaw}\\.gpkg$`))
        expect(entry.expectedError).toBe(codes.get(flaw))
      }
      for (const entry of manifest.files.filter((e) => !e.flaws)) {
        expect(entry.file).toMatch(/^random-\d+\.gpkg$/)
        expect(entry).not.toHaveProperty('expectedError')
      }
      expect(files.map((f) => f.filenameHint)).toEqual(
        manifest.files.map((e) => e.file)
      )
    }
  )

  it('draws only flaws the service refuses, and none that needs a baseline-only file', () => {
    for (const format of [FORMAT_BNG_SERVICE, FORMAT_LEGACY]) {
      const drawable = randomBatchFlaws(format)
      const listed = listFlaws({ format })

      expect(drawable.length).toBeGreaterThan(0)
      for (const flaw of drawable) {
        const entry = listed.find((f) => f.name === flaw.name)
        expect(entry.baselineOnly, flaw.name).toBe(false)
        expect(flaw.errorCode, flaw.name).toMatch(/^[A-Z_]+$/)
      }
      expect(
        listed.filter((f) => !f.baselineOnly && /^[A-Z_]+$/.test(f.errorCode))
          .length
      ).toBe(drawable.length)
    }
  })

  // Each flaw a batch may draw, forced through the batch on its own: the
  // batch must give the file what the flaw needs (template features for a
  // site-change flaw, a tree for a tree's count, a site with a canal) and the
  // file must carry the flaw, so it differs from its settings without it.
  it.each(
    [FORMAT_BNG_SERVICE, FORMAT_LEGACY].flatMap((format) =>
      randomBatchFlaws(format).map((f) => [format, f.name])
    )
  )('writes a %s file carrying %s', (format, name) => {
    const { files, manifest } = generateRandomBatch({
      count: 1,
      flawedCount: 1,
      flawChoices: [name],
      format,
      seed: 3
    })
    const { file, expectedError, flaws, ...settings } = manifest.files[0]

    expect(flaws).toEqual([name])
    expect(file).toBe(`random-1-${name}.gpkg`)
    const unflawed = generateSyntheticGpkg({
      ...settings,
      centre: manifest.centre,
      format
    })
    expect(Buffer.compare(unflawed.buffer, files[0].buffer)).not.toBe(0)
  })

  it.each([
    [[], /at least one flaw/],
    [['no-such-flaw'], /Not one: no-such-flaw/],
    // Accepted by the service, so not one a batch draws.
    [['tiny-gap'], /Not one: tiny-gap/],
    // A BNG Service flaw, asked for in the legacy format.
    [['lineage-parent-missing'], /Not one: lineage-parent-missing/]
  ])('refuses flawChoices %j', (flawChoices, message) => {
    expect(() =>
      generateRandomBatch({
        count: 1,
        flawedCount: 1,
        flawChoices,
        format: FORMAT_LEGACY
      })
    ).toThrow(message)
  })

  it('records flawChoices in the manifest, so the batch can be made again from it', () => {
    const flawChoices = ['tree-outside', 'parcel-too-small']
    const options = { count: 4, flawedCount: 4, flawChoices, seed: 9 }
    const { manifest } = generateRandomBatch(options)
    const again = generateRandomBatch({
      count: manifest.files.length,
      flawedCount: manifest.files.length,
      flawChoices: manifest.flawChoices,
      seed: manifest.seed
    })

    expect(manifest.flawChoices).toEqual(flawChoices)
    expect(again.manifest).toEqual(manifest)
    expect(generateRandomBatch({ count: 1 }).manifest).not.toHaveProperty(
      'flawChoices'
    )
  })

  // Drawn from the choices, not always the first: each seed's batch draws
  // both, and the two seeds draw them in a different order.
  it('draws each of the flaws flawChoices names, in an order drawn from the seed', () => {
    const flawChoices = ['lineage-parent-missing', 'version-record-missing']
    const sequence = (seed) =>
      generateRandomBatch({
        count: 8,
        flawedCount: 8,
        flawChoices,
        seed
      }).manifest.files.map((entry) => entry.flaws[0])
    const a = sequence(2)
    const b = sequence(5)

    // Only the choices, and each of them.
    for (const drawn of [a, b]) {
      expect(new Set(drawn)).toEqual(new Set(flawChoices))
    }
    expect(a).not.toEqual(b)
    expect(sequence(2)).toEqual(a)
  })

  // Which files are flawed is drawn, not the first `flawedCount`: different
  // seeds flaw different files, and some file past the first few.
  it('flaws files at positions drawn from the seed', () => {
    const flawedCount = 3
    const positions = (seed) =>
      generateRandomBatch({
        count: 10,
        flawedCount,
        format: FORMAT_LEGACY,
        seed
      }).manifest.files.flatMap((entry, i) => (entry.flaws ? [i + 1] : []))
    const a = positions(1)
    const b = positions(2)

    expect(a).toHaveLength(flawedCount)
    expect(b).toHaveLength(flawedCount)
    expect(a).not.toEqual(b)
    expect([...a, ...b].some((position) => position > flawedCount)).toBe(true)
    expect(positions(1)).toEqual(a)
  })

  it('gives the same flawed batch again for the same seed', () => {
    const a = generateRandomBatch({ count: 6, flawedCount: 3, seed: 4 })
    const b = generateRandomBatch({ count: 6, flawedCount: 3, seed: 4 })

    expect(b.manifest).toEqual(a.manifest)
    a.files.forEach((file, i) => {
      expect(Buffer.compare(file.buffer, b.files[i].buffer)).toBe(0)
    })
  })

  it('rebuilds a flawed file byte for byte from its manifest entry', () => {
    const { files, manifest } = generateRandomBatch({
      count: 3,
      flawedCount: 3,
      seed: 12
    })

    manifest.files.forEach(({ file, expectedError, ...settings }, i) => {
      const again = generateSyntheticGpkg({
        ...settings,
        centre: manifest.centre
      })
      expect(expectedError).toBeTruthy()
      expect(file).toBe(files[i].filenameHint)
      expect(Buffer.compare(again.buffer, files[i].buffer)).toBe(0)
    })
  })

  // A flaw that sets a value on a tree row needs a tree to set it on: with
  // none drawn, the file was written without its flaw, though the manifest
  // named it. Seed 71's first draw has no trees, so the file draws again
  // (random-batch-draws.test.mjs checks that redraw).
  it('draws a tree for a flaw that sets a tree count, and writes the count', () => {
    const { files, manifest } = generateRandomBatch({
      count: 1,
      flawedCount: 1,
      flawChoices: ['tree-count-not-whole'],
      format: FORMAT_LEGACY,
      seed: TREE_COUNT_REDRAW_SEED
    })
    const [entry] = manifest.files

    expect(entry.flaws).toEqual(['tree-count-not-whole'])
    expect(entry.numTrees).toBeGreaterThan(0)
    withDatabase(files[0].buffer, (db) => {
      const counts = db
        .prepare('SELECT "Count" AS count FROM "Urban Trees"')
        .all()
        .map((row) => row.count)
      expect(counts.some((count) => !Number.isInteger(count))).toBe(true)
    })
  })

  // A flaw that changes nothing leaves the file byte for byte the one its
  // settings give without it, as a seeded file is reproducible.
  it.each([FORMAT_BNG_SERVICE, FORMAT_LEGACY])(
    'writes each flawed %s file differently from the same settings without its flaw',
    (format) => {
      const { files, manifest } = generateRandomBatch({
        count: FLAWED_CHECKED_BATCH,
        flawedCount: FLAWED_CHECKED_BATCH,
        format,
        seed: 41
      })

      manifest.files.forEach(
        ({ file, expectedError, flaws, ...settings }, i) => {
          const unflawed = generateSyntheticGpkg({
            ...settings,
            centre: manifest.centre,
            format
          })
          expect(
            Buffer.compare(unflawed.buffer, files[i].buffer),
            `${file} carries ${flaws[0]}`
          ).not.toBe(0)
        }
      )
    }
  )
})
