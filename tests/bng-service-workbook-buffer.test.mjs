import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// The buffer API parses the workbook with xlsx first. A real metric workbook
// is over 3 MB, so the parse is replaced with the parsed fixture, or with the
// workbook a test sets: what is under test is the route from a parsed
// workbook to the buffer it returns.
const parsed = vi.hoisted(() => ({ workbook: null }))
vi.mock('../src/workbook/metric-workbook.mjs', async (original) => ({
  ...(await original()),
  readMetricWorkbookFromBuffer: () =>
    parsed.workbook ??
    JSON.parse(
      readFileSync(
        new URL('./fixtures/workbook-hedgerow-created.json', import.meta.url),
        'utf8'
      )
    )
}))

const {
  checkLineage,
  checkTemplateValues,
  generateFromWorkbookBuffer,
  readVersionRecords,
  setMode
} = await import('../index.mjs')

let dir

beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-service-workbook-'))
})

afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

describe('generateFromWorkbookBuffer in the BNG Service format', () => {
  it('returns one buffer holding both stages', () => {
    const result = generateFromWorkbookBuffer({
      workbookBuffer: Buffer.from('parsed by the mock'),
      workbookFilename: 'hedgerow-created.xlsx',
      format: 'bng-service'
    })
    expect(result.success).toBe(true)
    expect(result.baseline).toBeUndefined()
    expect(result.postIntervention).toBeUndefined()
    expect(result.filenameHint).toMatch(
      /^hedgerow-created-bng-service-\d{8}-\d{4}-\d{2}\.gpkg$/
    )
    const out = path.join(dir, 'both.gpkg')
    writeFileSync(out, result.buffer)
    expect(checkTemplateValues(out)).toEqual([])
    const db = new Database(out, { readonly: true })
    expect(readVersionRecords(db)).toEqual([
      { format: 'bng-service', version: '1.0' }
    ])
    expect(
      db
        .prepare('SELECT COUNT(*) AS n FROM "Area Habitats Post-Intervention"')
        .get().n
    ).toBeGreaterThan(0)
    db.close()
  })

  it("writes the baseline-stage file for mode 'baseline'", () => {
    const result = generateFromWorkbookBuffer({
      workbookBuffer: Buffer.from('parsed by the mock'),
      workbookFilename: 'hedgerow-created.xlsx',
      format: 'bng-service',
      mode: 'baseline',
      templateVersion: '1.1'
    })
    expect(result.filenameHint).toMatch(/-bng-service-baseline-/)
    const out = path.join(dir, 'baseline.gpkg')
    writeFileSync(out, result.buffer)
    const db = new Database(out, { readonly: true })
    expect(
      db
        .prepare('SELECT COUNT(*) AS n FROM "Area Habitats Post-Intervention"')
        .get().n
    ).toBe(0)
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM "Area Habitats Baseline"').get().n
    ).toBeGreaterThan(0)
    expect(readVersionRecords(db)).toEqual([
      { format: 'bng-service', version: '1.1' }
    ])
    db.close()
  })

  it('writes the BNG Service format by default', () => {
    const result = generateFromWorkbookBuffer({
      workbookBuffer: Buffer.from('parsed by the mock'),
      workbookFilename: 'hedgerow-created.xlsx'
    })
    expect(result.buffer.length).toBeGreaterThan(0)
    expect(result.baseline).toBeUndefined()
    expect(result.filenameHint).toMatch(/-bng-service-/)
  })

  it("writes the legacy pair for format 'legacy'", () => {
    const result = generateFromWorkbookBuffer({
      workbookBuffer: Buffer.from('parsed by the mock'),
      workbookFilename: 'hedgerow-created.xlsx',
      format: 'legacy'
    })
    expect(result.baseline.buffer.length).toBeGreaterThan(0)
    expect(result.postIntervention.buffer.length).toBeGreaterThan(0)
    expect(result.buffer).toBeUndefined()
  })

  describe('with a seed', () => {
    const generate = (options) =>
      generateFromWorkbookBuffer({
        workbookBuffer: Buffer.from('parsed by the mock'),
        workbookFilename: 'hedgerow-created.xlsx',
        ...options
      })

    it('gives the same BNG Service file to the byte for the same seed', () => {
      const first = generate({ format: 'bng-service', seed: 42 })
      const second = generate({ format: 'bng-service', seed: 42 })
      expect(first.buffer.equals(second.buffer)).toBe(true)
    })

    it('gives a different BNG Service file for a different seed', () => {
      const first = generate({ format: 'bng-service', seed: 42 })
      const second = generate({ format: 'bng-service', seed: 43 })
      expect(first.buffer.equals(second.buffer)).toBe(false)
    })

    it('draws afresh without one', () => {
      const first = generate({ format: 'bng-service' })
      const second = generate({ format: 'bng-service' })
      expect(first.buffer.equals(second.buffer)).toBe(false)
    })

    it('gives the same legacy pair to the byte for the same seed', () => {
      const first = generate({ format: 'legacy', seed: 42 })
      const second = generate({ format: 'legacy', seed: 42 })
      expect(first.baseline.buffer.equals(second.baseline.buffer)).toBe(true)
      expect(
        first.postIntervention.buffer.equals(second.postIntervention.buffer)
      ).toBe(true)
    })
  })
})

describe('generateFromWorkbookBuffer when a row cannot be drawn', () => {
  const LOW = 'Area/compensation not in local strategy/ no local strategy'
  const row = (fields) => ({
    ref: '1',
    broad: 'Grassland',
    fullName: `Grassland - ${fields.type}`,
    distinctiveness: 'Low',
    condition: 'Poor',
    strategicSignificance: LOW,
    isIndividualTree: false,
    ...fields
  })

  afterAll(() => {
    parsed.workbook = null
  })

  it('fails, naming the row, with no file', () => {
    // Nothing is lost, so the created grassland has no ground to stand on.
    parsed.workbook = {
      siteInfo: { totalSiteAreaHa: null },
      version: '4.0',
      habitats: {
        baseline: [
          row({
            type: 'Modified grassland',
            area: 1,
            irreplaceable: false,
            areaRetained: 1,
            areaEnhanced: 0,
            areaLost: 0
          })
        ],
        created: [
          row({
            type: 'Other neutral grassland',
            area: 0.5,
            condition: 'Moderate',
            advanceYears: 0,
            delayYears: 0
          })
        ],
        enhancements: []
      },
      hedgerows: { baseline: [], created: [], enhancements: [] },
      watercourses: { baseline: [], created: [], enhancements: [] },
      trees: { baseline: [], created: [] },
      summary: { warnings: [], skipped: [] }
    }
    const result = generateFromWorkbookBuffer({
      workbookBuffer: Buffer.alloc(0),
      workbookFilename: 'over-created.xlsx',
      seed: 3
    })
    expect(result.success).toBe(false)
    expect(result.missing).toEqual(['Area Habitats Post-Intervention H002'])
    expect(result.buffer).toBeUndefined()
  })
})

// A 1 ha site whose hedgerow and watercourse are kilometres long: the red
// line is sized to the area habitats, so neither line fits inside it. Each
// format fails, naming the rows, their lengths and the site's area, rather
// than leaving them out of the file (BMD-1281).
describe('generateFromWorkbookBuffer when a line is too long for the site', () => {
  const LOW = 'Area/compensation not in local strategy/ no local strategy'
  const KM = 1000
  const linear = (fields) => ({
    ref: '1',
    distinctiveness: 'Medium',
    condition: 'Moderate',
    strategicSignificance: LOW,
    waterEncroachment: null,
    riparianEncroachment: null,
    advanceYears: 0,
    delayYears: 0,
    ...fields,
    lengthKm: fields.lengthM / KM
  })
  const retained = (lengthM) => ({
    lengthRetainedM: lengthM,
    lengthEnhancedM: 0,
    lengthLostM: 0,
    lengthRetainedKm: lengthM / KM,
    lengthEnhancedKm: 0,
    lengthLostKm: 0
  })
  const site = ({ hedgeM, ditchM }) => ({
    siteInfo: { totalSiteAreaHa: null },
    version: '4.0',
    habitats: {
      baseline: [
        {
          ref: '1',
          broad: 'Grassland',
          type: 'Modified grassland',
          fullName: 'Grassland - Modified grassland',
          area: 1,
          distinctiveness: 'Low',
          condition: 'Poor',
          strategicSignificance: LOW,
          isIndividualTree: false,
          irreplaceable: false,
          areaRetained: 1,
          areaEnhanced: 0,
          areaLost: 0
        }
      ],
      created: [],
      enhancements: []
    },
    hedgerows: {
      baseline: [
        linear({
          type: 'Native hedgerow',
          lengthM: hedgeM,
          ...retained(hedgeM)
        })
      ],
      created: [],
      enhancements: []
    },
    watercourses: {
      baseline: [],
      created: [
        linear({
          type: 'Ditches',
          lengthM: ditchM,
          waterEncroachment: 'No Encroachment',
          riparianEncroachment: 'No Encroachment/No Encroachment'
        })
      ],
      enhancements: []
    },
    trees: { baseline: [], created: [] },
    summary: { warnings: [], skipped: [] }
  })
  const generate = (format, lengths) => {
    parsed.workbook = site(lengths)
    return generateFromWorkbookBuffer({
      workbookBuffer: Buffer.alloc(0),
      workbookFilename: 'long-lines.xlsx',
      format,
      seed: 5
    })
  }
  const warnings = (result) =>
    result.messages.filter((m) => m.level === 'warn').map((m) => m.message)

  afterAll(() => {
    parsed.workbook = null
  })

  it('fails in the BNG Service format, naming each line, its length and the site area', () => {
    const result = generate('bng-service', { hedgeM: 23000, ditchM: 3000000 })
    expect(result.success).toBe(false)
    expect(result.buffer).toBeUndefined()
    expect(result.missing).toEqual([
      'Hedgerows Baseline HG001, 23 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km',
      'Hedgerows Post-Intervention HG001, drawn from a baseline line that could not be placed',
      'Watercourses Post-Intervention R001, 3,000 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km'
    ])
    expect(warnings(result)).toContain(
      "  3 of the workbook's rows could not be placed; no file is written"
    )
  })

  it('fails in the legacy format too, writing neither file', () => {
    const result = generate('legacy', { hedgeM: 23000, ditchM: 3000000 })
    expect(result.success).toBe(false)
    expect(result.baseline).toBeUndefined()
    expect(result.postIntervention).toBeUndefined()
    expect(result.missing).toEqual([
      'Hedgerows Baseline HG001, 23 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km',
      'Hedgerows Post-Intervention HG001, drawn from a baseline line that could not be placed',
      'Watercourses Post-Intervention R001, 3,000 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km'
    ])
  })

  it('fails for a watercourse alone', () => {
    const result = generate('bng-service', { hedgeM: 100, ditchM: 40000 })
    expect(result.success).toBe(false)
    expect(result.missing).toEqual([
      'Watercourses Post-Intervention R001, 40 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km'
    ])
  })

  // A row of no length never gets a line. The legacy files have always
  // written it with no feature, and still do; the BNG Service format refused
  // it before this check, and still does.
  it('writes the legacy pair for a hedgerow of no length, as before', () => {
    const legacy = generate('legacy', { hedgeM: 0, ditchM: 150 })
    expect(legacy.success).toBe(true)
    expect(legacy.baseline.buffer.length).toBeGreaterThan(0)
    expect(legacy.postIntervention.buffer.length).toBeGreaterThan(0)

    const service = generate('bng-service', { hedgeM: 0, ditchM: 150 })
    expect(service.success).toBe(false)
    expect(service.missing).toEqual([
      'Hedgerows Baseline HG001, with no length'
    ])
  })

  it('writes every line of a site whose lines fit, in either format', () => {
    const service = generate('bng-service', { hedgeM: 100, ditchM: 150 })
    expect(service.success).toBe(true)
    const out = path.join(dir, 'lines-fit.gpkg')
    writeFileSync(out, service.buffer)
    const db = new Database(out, { readonly: true })
    const count = (table) =>
      db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n
    expect(count('Hedgerows Baseline')).toBe(1)
    expect(count('Hedgerows Post-Intervention')).toBe(1)
    expect(count('Watercourses Post-Intervention')).toBe(1)
    db.close()

    const legacy = generate('legacy', { hedgeM: 100, ditchM: 150 })
    expect(legacy.success).toBe(true)
    expect(legacy.baseline.buffer.length).toBeGreaterThan(0)
    expect(legacy.postIntervention.buffer.length).toBeGreaterThan(0)
  })
})

// A hedgerow or watercourse whose retained and enhanced parts together are
// longer than it is: each part is drawn at the length its row
// gives, not cut to fit the baseline line, so the service can judge it. The
// enhanced part runs on past the end of its baseline line, still linked to it.
describe('generateFromWorkbookBuffer when a line is split into parts longer than it', () => {
  const LOW = 'Area/compensation not in local strategy/ no local strategy'
  const KM = 1000
  const TOLERANCE_M = 0.001
  const fate = ({ retainedM, enhancedM }) => ({
    lengthRetainedM: retainedM,
    lengthEnhancedM: enhancedM,
    lengthLostM: 0,
    lengthRetainedKm: retainedM / KM,
    lengthEnhancedKm: enhancedM / KM,
    lengthLostKm: 0
  })
  const baselineLine = (type, lengthM, parts, fields = {}) => ({
    ref: '1',
    type,
    lengthM,
    lengthKm: lengthM / KM,
    distinctiveness: 'Medium',
    condition: 'Poor',
    strategicSignificance: LOW,
    waterEncroachment: null,
    riparianEncroachment: null,
    advanceYears: 0,
    delayYears: 0,
    ...fate(parts),
    ...fields
  })
  const enhancement = (proposedType, fields = {}) => ({
    baselineRef: '1',
    proposedBroad: null,
    proposedType,
    proposedDistinctiveness: 'Medium',
    proposedCondition: 'Moderate',
    proposedStrategicSignificance: LOW,
    proposedWaterEncroachment: null,
    proposedRiparianEncroachment: null,
    advanceYears: 0,
    delayYears: 0,
    ...fields
  })
  const ENCROACHMENT = {
    waterEncroachment: 'No Encroachment',
    riparianEncroachment: 'No Encroachment/ No Encroachment'
  }
  const site = ({ hedge, ditch }) => ({
    siteInfo: { totalSiteAreaHa: null },
    version: '4.0',
    habitats: {
      baseline: [
        {
          ref: '1',
          broad: 'Grassland',
          type: 'Modified grassland',
          fullName: 'Grassland - Modified grassland',
          area: 1,
          distinctiveness: 'Low',
          condition: 'Poor',
          strategicSignificance: LOW,
          isIndividualTree: false,
          irreplaceable: false,
          areaRetained: 1,
          areaEnhanced: 0,
          areaLost: 0
        }
      ],
      created: [],
      enhancements: []
    },
    hedgerows: {
      baseline: [baselineLine('Native hedgerow', 1 * KM, hedge)],
      created: [],
      enhancements: [enhancement('Native hedgerow')]
    },
    watercourses: {
      baseline: [baselineLine('Ditches', 1 * KM, ditch, ENCROACHMENT)],
      created: [],
      enhancements: [
        enhancement('Ditches', {
          proposedWaterEncroachment: ENCROACHMENT.waterEncroachment,
          proposedRiparianEncroachment: ENCROACHMENT.riparianEncroachment
        })
      ]
    },
    trees: { baseline: [], created: [] },
    summary: { warnings: [], skipped: [] }
  })
  const generate = (parts, seed) => {
    parsed.workbook = site(parts)
    const result = generateFromWorkbookBuffer({
      workbookBuffer: Buffer.alloc(0),
      workbookFilename: 'parts-too-long.xlsx',
      format: 'bng-service',
      seed
    })
    expect(result.success, result.missing?.join('\n')).toBe(true)
    const out = path.join(dir, `parts-too-long-${seed}.gpkg`)
    writeFileSync(out, result.buffer)
    return out
  }
  // Each post-intervention line's retention and measured length, by ref.
  const postLengths = (db, table) =>
    Object.fromEntries(
      db
        .prepare(
          `SELECT "Habitat Ref" AS ref, "Retention Category" AS retention, "Length" AS length FROM "${table}"`
        )
        .all()
        .map(({ ref, retention, length }) => [ref, { retention, length }])
    )
  const expectLengths = (got, want) => {
    expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort())
    for (const [ref, { retention, length }] of Object.entries(want)) {
      expect(got[ref].retention, ref).toBe(retention)
      expect(Math.abs(got[ref].length - length), ref).toBeLessThan(TOLERANCE_M)
    }
  }

  afterAll(() => {
    parsed.workbook = null
  })

  it.each([1, 2, 3, 17, 42])(
    'draws each part at its own length, linked to its baseline, seed %i',
    (seed) => {
      const out = generate(
        {
          hedge: { retainedM: 600, enhancedM: 800 },
          ditch: { retainedM: 0, enhancedM: 1400 }
        },
        seed
      )
      expect(checkTemplateValues(out)).toEqual([])
      expect(checkLineage(out)).toEqual([])
      const db = new Database(out, { readonly: true })
      try {
        expectLengths(postLengths(db, 'Hedgerows Post-Intervention'), {
          HG001a: { retention: 'Retained', length: 600 },
          HG001b: { retention: 'Enhanced', length: 800 }
        })
        expectLengths(postLengths(db, 'Watercourses Post-Intervention'), {
          R001: { retention: 'Enhanced', length: 1400 }
        })
      } finally {
        db.close()
      }
    }
  )

  it('starts a part where its baseline line ends when the parts before it took all of it', () => {
    const out = generate(
      {
        hedge: { retainedM: 1000, enhancedM: 300 },
        ditch: { retainedM: 1000, enhancedM: 0 }
      },
      7
    )
    expect(checkLineage(out)).toEqual([])
    const db = new Database(out, { readonly: true })
    try {
      expectLengths(postLengths(db, 'Hedgerows Post-Intervention'), {
        HG001a: { retention: 'Retained', length: 1000 },
        HG001b: { retention: 'Enhanced', length: 300 }
      })
    } finally {
      db.close()
    }
  })

  it('still cuts parts that fit from the baseline line, end to end', () => {
    const out = generate(
      {
        hedge: { retainedM: 600, enhancedM: 400 },
        ditch: { retainedM: 250, enhancedM: 500 }
      },
      9
    )
    const db = new Database(out, { readonly: true })
    try {
      expectLengths(postLengths(db, 'Hedgerows Post-Intervention'), {
        HG001a: { retention: 'Retained', length: 600 },
        HG001b: { retention: 'Enhanced', length: 400 }
      })
      expectLengths(postLengths(db, 'Watercourses Post-Intervention'), {
        R001a: { retention: 'Retained', length: 250 },
        R001b: { retention: 'Enhanced', length: 500 }
      })
    } finally {
      db.close()
    }
  })
})
