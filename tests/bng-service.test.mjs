import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  BNG_SERVICE_FLAW_NAMES,
  CURRENT_TEMPLATE_VERSION,
  TEMPLATE_ALLOWED_VALUES,
  TEMPLATE_DROP_DOWNS,
  TEMPLATE_SCHEMA,
  TEMPLATE_SOURCE,
  captureMessages,
  checkLineage,
  checkTemplateValues,
  generateBngServiceFromWorkbook,
  generateBngServiceSynthetic,
  generatePermutations,
  generateSyntheticGpkg,
  listFlaws,
  readVersionRecords,
  resolveFlawSelection,
  setMode
} from '../index.mjs'
import { wkbToGeoJSON } from '../src/gpkg-io/index.mjs'
import { areaSquareMetres } from '../src/measure/index.mjs'
import { geometryWkt } from '../src/bng-service/site.mjs'
import {
  ANCIENT_WOODLAND_COMMENT,
  ENCROACHED_WATERCOURSE_COMMENT,
  VETERAN_TREE_COMMENT,
  WORSE_HABITAT_COMMENT,
  WORSE_WATERCOURSE_COMMENT,
  addVerticalHabitats,
  addWorseHabitats,
  drawnWatercourseBaseline
} from '../src/bng-service/template-features.mjs'
import { listIndex } from '../src/bng-service/reference.mjs'
import { createChooser, uuidV5 } from '../src/bng-service/random.mjs'

const CENTRE = [530000, 180000]
const SQ_M_PER_HECTARE = 10_000
const RECORD_URI = 'tag:defra.gov.uk,2026:bng-metric/gpkg-format'
const RECORD_1_0 = '{"format": "bng-service", "version": "1.0"}'
const HABITAT_TYPES = [
  'Area Habitats',
  'Vertical Area Habitats',
  'Hedgerows',
  'Watercourses',
  'Individual Trees'
]
const BASELINE = (type) => `${type} Baseline`
const PI = (type) => `${type} Post-Intervention`
const WORKBOOK_FIXTURE = new URL(
  './fixtures/workbook-hedgerow-created.json',
  import.meta.url
)

let dir
let counter = 0
const nextPath = (name = 'site') =>
  path.join(dir, `${name}-${(counter += 1)}.gpkg`)

beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-service-test-'))
})

afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

function synthetic(plan = {}, options = {}) {
  const out = nextPath()
  generateBngServiceSynthetic(
    out,
    CENTRE,
    { numParcels: 12, seed: 7, ...plan },
    options
  )
  return out
}

function withDb(file, fn) {
  const db = new Database(file, { readonly: true })
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

const rows = (file, table) =>
  withDb(file, (db) =>
    db.prepare(`SELECT * FROM "${table}" ORDER BY fid`).all()
  )

function userTables(db) {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'gpkg_%' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
    .map((r) => r.name)
}

const geometryOf = (row) => wkbToGeoJSON(row.geom)

describe('the copy of the BNG Service template', () => {
  it('describes the five habitat types at both stages and the red line', () => {
    const names = TEMPLATE_SCHEMA.tables.map((t) => t.name)
    expect(names).toHaveLength(11)
    expect(names).toContain('Red Line Boundary')
    for (const type of HABITAT_TYPES) {
      expect(names).toContain(BASELINE(type))
      expect(names).toContain(PI(type))
    }
  })

  it('records the template format and version it came from', () => {
    expect(TEMPLATE_SOURCE).toMatchObject({
      format: 'bng-service',
      version: CURRENT_TEMPLATE_VERSION,
      metadataUri: RECORD_URI
    })
    expect(TEMPLATE_SOURCE.commit).toMatch(/^[0-9a-f]{40}$/)
  })

  const templateCheckout = process.env.BNG_METRIC_TEMPLATE
  it.skipIf(!templateCheckout)(
    'matches the template GeoPackage in BNG_METRIC_TEMPLATE, column for column',
    () => {
      const gpkg = path.join(
        templateCheckout,
        'templates/bng-service/Layers/BNG Service Layers.gpkg'
      )
      withDb(gpkg, (db) => {
        for (const table of TEMPLATE_SCHEMA.tables) {
          const columns = db
            .prepare(`PRAGMA table_info("${table.name}")`)
            .all()
            .map((c) => [c.name, c.type])
          expect(columns).toEqual([
            ['fid', 'INTEGER'],
            [table.geometryColumn, table.geometryType],
            ...table.columns.map((c) => [c.name, c.type])
          ])
        }
      })
    }
  )
})

describe('the values each drop-down or filled-in column allows', () => {
  it('holds the BNG Service template words', () => {
    expect(TEMPLATE_ALLOWED_VALUES['Baseline Condition']).toContain(
      'Fairly Poor'
    )
    expect(TEMPLATE_ALLOWED_VALUES['Proposed Strategic Significance']).toEqual(
      expect.arrayContaining(['Low', 'High'])
    )
    expect(TEMPLATE_ALLOWED_VALUES['Retention Category']).toEqual([
      'Created',
      'Enhanced',
      'Retained'
    ])
  })

  // The template stopped offering "To be created" as a new hedgerow's or
  // watercourse's baseline type (bng-metric-template#20, BMD-1219): it
  // leaves the type blank. Nothing writes it into a BNG Service file, so it
  // is not allowed.
  it('does not allow "To be created" as a baseline hedge or river type', () => {
    for (const column of ['Baseline Hedge Type', 'Baseline River Type']) {
      expect(TEMPLATE_ALLOWED_VALUES[column]).not.toContain('To be created')
    }
  })

  // The service takes only the BNG Service template, so a word only the
  // Natural England template's lists offer is not one of the template's.
  it('holds none of the Natural England template words', () => {
    const numbered = Object.values(TEMPLATE_ALLOWED_VALUES)
      .flat()
      .filter((value) => /^\d+\.(?!\d)/.test(value))
    expect(numbered).toEqual([])
    expect(
      TEMPLATE_ALLOWED_VALUES['Proposed Strategic Significance']
    ).not.toContain('Formally identified in local strategy')
    expect(TEMPLATE_ALLOWED_VALUES).not.toHaveProperty('Location')
  })

  it('holds the vertical area habitats, whose IGGI type is the longest habitat type', () => {
    const iggi =
      'Artificial hard structures with integrated greening of grey infrastructure (IGGI)'
    const types = TEMPLATE_ALLOWED_VALUES['Baseline Habitat Type']
    expect(types).toContain(iggi)
    expect(Math.max(...types.map((type) => Array.from(type).length))).toBe(
      Array.from(iggi).length
    )
  })

  // The service checks a column only against the list it finds for it, so
  // a column dropped from the catalogue would let every value through
  // unseen. Every drop-down the specification declares, and every column
  // the template fills in itself, must have a list of its own.
  const dropDownColumns = [
    ...new Set(
      Object.values(TEMPLATE_DROP_DOWNS).flatMap((table) => Object.keys(table))
    )
  ]
  const filledInColumns = [
    'Baseline Distinctiveness',
    'Proposed Distinctiveness',
    'Baseline Strategic Significance'
  ]

  it('finds the template drop-downs', () => {
    expect(dropDownColumns.length).toBeGreaterThan(25)
  })

  it.each([...dropDownColumns, ...filledInColumns])(
    'has a list for %j',
    (column) => {
      expect(TEMPLATE_ALLOWED_VALUES[column]?.length ?? 0).toBeGreaterThan(0)
    }
  )

  it('holds the bands that the template fills in itself', () => {
    expect(TEMPLATE_ALLOWED_VALUES['Baseline Distinctiveness']).toEqual(
      expect.arrayContaining(['V.Low', 'Low', 'Medium', 'High', 'V.High'])
    )
  })
})

describe('AC1: a synthetic site in the new format', () => {
  let file
  beforeAll(() => {
    file = synthetic()
  })

  it('holds exactly the template tables, with their columns, types and geometry', () => {
    withDb(file, (db) => {
      const expected = TEMPLATE_SCHEMA.tables.map((t) => t.name).sort()
      expect(userTables(db)).toEqual(expected)
      const contents = db
        .prepare(
          "SELECT table_name FROM gpkg_contents WHERE data_type = 'features'"
        )
        .all()
        .map((r) => r.table_name)
        .sort()
      expect(contents).toEqual(expected)
      for (const table of TEMPLATE_SCHEMA.tables) {
        const columns = db
          .prepare(`PRAGMA table_info("${table.name}")`)
          .all()
          .map((c) => [c.name, c.type])
        expect(columns).toEqual([
          ['fid', 'INTEGER'],
          [table.geometryColumn, table.geometryType],
          ...table.columns.map((c) => [c.name, c.type])
        ])
        const geometry = db
          .prepare('SELECT * FROM gpkg_geometry_columns WHERE table_name = ?')
          .get(table.name)
        expect(geometry).toMatchObject({
          column_name: table.geometryColumn,
          geometry_type_name: table.geometryType,
          srs_id: 27700
        })
      }
    })
  })

  it('records the template version once, referenced to the whole GeoPackage', () => {
    withDb(file, (db) => {
      expect(
        db
          .prepare(
            'SELECT md_scope, md_standard_uri, mime_type, metadata FROM gpkg_metadata'
          )
          .all()
      ).toEqual([
        {
          md_scope: 'dataset',
          md_standard_uri: RECORD_URI,
          mime_type: 'application/json',
          metadata: RECORD_1_0
        }
      ])
      expect(
        db
          .prepare(
            'SELECT reference_scope, table_name, md_file_id FROM gpkg_metadata_reference'
          )
          .all()
      ).toEqual([
        { reference_scope: 'geopackage', table_name: null, md_file_id: 1 }
      ])
      const extensions = db
        .prepare(
          'SELECT table_name, extension_name FROM gpkg_extensions ORDER BY table_name'
        )
        .all()
      expect(extensions).toEqual([
        { table_name: 'gpkg_metadata', extension_name: 'gpkg_metadata' },
        {
          table_name: 'gpkg_metadata_reference',
          extension_name: 'gpkg_metadata'
        }
      ])
      expect(readVersionRecords(db)).toEqual([
        { format: 'bng-service', version: '1.0' }
      ])
    })
  })

  it('writes the version the option names', () => {
    const out = synthetic({}, { templateVersion: '1.3' })
    expect(withDb(out, readVersionRecords)).toEqual([
      { format: 'bng-service', version: '1.3' }
    ])
  })

  it('refuses a version that is not <major>.<minor>', () => {
    expect(() => synthetic({}, { templateVersion: 'latest' })).toThrow(
      /templateVersion/
    )
  })

  it('is byte-identical for the same seed, and differs for another', () => {
    const a = readFileSync(synthetic({ seed: 21 }))
    const b = readFileSync(synthetic({ seed: 21 }))
    const c = readFileSync(synthetic({ seed: 22 }))
    expect(a.equals(b)).toBe(true)
    expect(a.equals(c)).toBe(false)
  })

  it('holds a red line with the site-wide details', () => {
    const [redline] = rows(file, 'Red Line Boundary')
    expect(redline['Site Name']).toBeTruthy()
    expect(redline.Location).toMatch(/^Centred on easting \d+, northing \d+$/)
    expect(redline['Survey Date']).toBeTruthy()
  })
})

describe('AC2: a baseline-stage site', () => {
  it('holds every template table, the baseline populated and the post-intervention empty', () => {
    const out = synthetic({ seed: 3 }, { stage: 'baseline' })
    withDb(out, (db) => {
      expect(userTables(db)).toHaveLength(TEMPLATE_SCHEMA.tables.length)
    })
    for (const type of HABITAT_TYPES) {
      expect(rows(out, PI(type))).toEqual([])
    }
    for (const type of [
      'Area Habitats',
      'Hedgerows',
      'Individual Trees',
      'Vertical Area Habitats'
    ]) {
      expect(rows(out, BASELINE(type)).length).toBeGreaterThan(0)
    }
  })

  it('refuses an unknown stage', () => {
    expect(() => synthetic({}, { stage: 'proposed' })).toThrow(/stage/)
  })
})

describe('AC3: every value is one the template offers', () => {
  it.each([
    [1, 3],
    [2, 8],
    [3, 30],
    [4, 50],
    [5, 12]
  ])('seed %i, %i parcels', (seed, numParcels) => {
    expect(checkTemplateValues(synthetic({ seed, numParcels }))).toEqual([])
  })

  it('stores significance as Low or High, and labels with no list numbers', () => {
    const out = synthetic({ seed: 9, numParcels: 30 })
    for (const type of HABITAT_TYPES) {
      for (const row of rows(out, BASELINE(type))) {
        expect(row['Baseline Strategic Significance']).toBe('Low')
        expect(String(row['Baseline Condition'])).not.toMatch(/^\d+\.\s/)
      }
      for (const row of rows(out, PI(type))) {
        expect(['Low', 'High']).toContain(
          row['Proposed Strategic Significance']
        )
        expect(String(row['Proposed Condition'])).not.toMatch(/^\d+\.\s/)
      }
    }
  })

  describe('the check itself', () => {
    function edited(sql) {
      const out = synthetic({ seed: 5 })
      const db = new Database(out)
      db.exec(sql)
      db.close()
      return checkTemplateValues(out)
    }

    it('reports a list-numbered label', () => {
      const found = edited(
        `UPDATE "Area Habitats Baseline" SET "Baseline Condition" = '4. Fairly Poor' WHERE fid = 1`
      )
      expect(found).toContainEqual(
        expect.objectContaining({
          table: 'Area Habitats Baseline',
          field: 'Baseline Condition',
          examples: ['4. Fairly Poor']
        })
      )
    })

    it('reports the legacy significance wording', () => {
      const found = edited(
        `UPDATE "Area Habitats Post-Intervention" SET "Proposed Strategic Significance" = 'Location ecologically desirable but not in local strategy' WHERE fid = 1`
      )
      expect(found.map((f) => f.field)).toContain(
        'Proposed Strategic Significance'
      )
    })

    it('reports a vertical habitat on the Area Habitats layer', () => {
      const found = edited(
        `UPDATE "Area Habitats Baseline" SET "Baseline Broad Habitat Type" = 'Urban', "Baseline Habitat Type" = 'Facade-bound green wall' WHERE fid = 1`
      )
      expect(found.map((f) => f.field)).toContain('Baseline Habitat Type')
    })

    it('reports a filled-in column left blank', () => {
      const found = edited(
        `UPDATE "Hedgerows Baseline" SET "Baseline Distinctiveness" = NULL WHERE fid = 1`
      )
      expect(found.map((f) => f.field)).toContain('Baseline Distinctiveness')
    })
  })
})

describe('AC4: lineage and removal', () => {
  let out
  beforeAll(() => {
    out = synthetic({ numParcels: 30, seed: 13 }, { templateFeatures: false })
  })

  it('names each kept feature’s baseline parent by Parent Ref, parent_uuid and parent_geom', () => {
    for (const type of HABITAT_TYPES) {
      const parents = new Map(
        rows(out, BASELINE(type)).map((b) => [b.feature_uuid, b])
      )
      for (const row of rows(out, PI(type))) {
        if (
          row['Retention Category'] === 'Created' &&
          row.parent_uuid === null
        ) {
          continue
        }
        const parent = parents.get(row.parent_uuid)
        expect(parent, `${type} ${row['Habitat Ref']}`).toBeDefined()
        expect(row['Parent Ref']).toBe(parent['Habitat Ref'])
        expect(row.parent_geom).toBe(geometryWkt(geometryOf(parent)))
        expect(row['Baseline Condition']).toBe(parent['Baseline Condition'])
      }
    }
  })

  it('derives a seeded feature_uuid as a version 5 UUID, as Python does', () => {
    // python3 -c "import uuid; print(uuid.uuid5(uuid.NAMESPACE_URL, 'bng-site/1/area/AH-001'))"
    expect(uuidV5('bng-site/1/area/AH-001')).toBe(
      '3cd367b7-c2bf-5796-8ce0-b3cb4a564450'
    )
  })

  it('gives every baseline feature its own feature_uuid', () => {
    for (const type of HABITAT_TYPES) {
      const uuids = rows(out, BASELINE(type)).map((r) => r.feature_uuid)
      expect(new Set(uuids).size).toBe(uuids.length)
      for (const uuid of uuids) {
        expect(uuid).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
      }
    }
  })

  describe('with each layer’s first row Lost and its second Retained', () => {
    const pin = (...retentions) =>
      retentions.map((retention) => ({ retention }))
    let pinned
    beforeAll(() => {
      pinned = synthetic(
        {
          numParcels: 4,
          numTrees: 2,
          seed: 13,
          attributeOverrides: {
            habitats: pin('Lost', 'Retained'),
            hedgerows: pin('Lost', 'Retained'),
            rivers: pin('Lost', 'Retained'),
            trees: pin('Lost', 'Retained')
          }
        },
        { templateFeatures: false }
      )
    })

    const refs = (table) => rows(pinned, table).map((r) => r['Habitat Ref'])

    it.each([
      ['Hedgerows', 'HG001', 'HG002'],
      ['Watercourses', 'R001', 'R002'],
      ['Individual Trees', 'T001', 'T002']
    ])(
      'keeps a removed %s feature on the baseline table only',
      (type, lost, retained) => {
        expect(refs(BASELINE(type))).toEqual(
          expect.arrayContaining([lost, retained])
        )
        expect(refs(PI(type))).not.toContain(lost)
        expect(
          rows(pinned, PI(type)).find((r) => r['Habitat Ref'] === retained)
        ).toMatchObject({
          'Retention Category': 'Retained',
          'Parent Ref': retained
        })
      }
    )

    it('makes a Lost area habitat a creation in its own place, linked to it', () => {
      const [parent] = rows(pinned, BASELINE('Area Habitats'))
      expect(parent['Habitat Ref']).toBe('H001')
      const created = rows(pinned, PI('Area Habitats')).find(
        (r) => r['Habitat Ref'] === 'H001'
      )
      expect(created).toMatchObject({
        'Retention Category': 'Created',
        'Parent Ref': 'H001',
        parent_uuid: parent.feature_uuid
      })
    })
  })

  it('writes a created hedgerow, watercourse or tree with no parent and no baseline row', () => {
    const created = rows(out, PI('Individual Trees')).filter(
      (r) => r['Retention Category'] === 'Created'
    )
    expect(created.length).toBeGreaterThan(0)
    for (const row of created) {
      expect(row).toMatchObject({
        'Parent Ref': null,
        parent_uuid: null,
        parent_geom: null,
        Category: 'Newly Planted',
        'Baseline Strategic Significance': null,
        'Irreplaceable Habitat': 'No'
      })
    }
  })

  it('measures areas in hectares and lengths in metres, from the shape', () => {
    for (const row of rows(out, BASELINE('Area Habitats'))) {
      expect(row.Area).toBe(
        areaSquareMetres(geometryOf(row)) / SQ_M_PER_HECTARE
      )
      expect(row.Area).toBeLessThan(100)
    }
    const redlineHa = rows(out, BASELINE('Area Habitats')).reduce(
      (sum, r) => sum + r.Area,
      0
    )
    const piHa = rows(out, PI('Area Habitats')).reduce(
      (sum, r) => sum + r.Area,
      0
    )
    expect(piHa).toBeCloseTo(redlineHa, 9)
    const linked = rows(out, PI('Hedgerows')).filter(
      (r) => r.parent_uuid !== null
    )
    expect(linked.length).toBeGreaterThan(0)
    for (const row of linked) {
      expect(row.Length).toBeGreaterThan(1)
      expect(row['Baseline Length']).toBeGreaterThanOrEqual(row.Length - 1e-9)
    }
  })
})

describe('AC5: what only the new template records', () => {
  let out
  beforeAll(() => {
    out = synthetic({ seed: 4, numParcels: 30 })
  })

  it('includes vertical area habitats, as lines with a typed area', () => {
    const baseline = rows(out, BASELINE('Vertical Area Habitats'))
    expect(baseline.length).toBeGreaterThanOrEqual(2)
    const allowed = listIndex(
      'Vertical Area Habitats/Vertical Area Habitat Options- pre.csv',
      'ID',
      'UKHAB'
    )
    for (const row of baseline) {
      expect(geometryOf(row).type).toBe('LineString')
      expect(
        allowed
          .get(row['Baseline Broad Habitat Type'])
          .has(row['Baseline Habitat Type'])
      ).toBe(true)
      // Hectares: a face of at least 8 m by 2.5 m, in whole square metres.
      expect(row.Area).toBeGreaterThanOrEqual(0.002)
      expect(Number.isInteger(Math.round(row.Area * 1e8) / 1e4)).toBe(true)
    }
    const retention = rows(out, PI('Vertical Area Habitats')).map(
      (r) => r['Retention Category']
    )
    expect(retention).toEqual(expect.arrayContaining(['Retained', 'Enhanced']))
  })

  it('includes comments on both stages', () => {
    const commented = (table) =>
      rows(out, table).filter((r) => r.Comment).length
    expect(
      HABITAT_TYPES.reduce((n, t) => n + commented(BASELINE(t)), 0)
    ).toBeGreaterThan(0)
    expect(
      HABITAT_TYPES.reduce((n, t) => n + commented(PI(t)), 0)
    ).toBeGreaterThan(0)
  })

  it('includes an irreplaceable area habitat, kept', () => {
    const [parcel] = rows(out, BASELINE('Area Habitats')).filter(
      (r) => r['Irreplaceable Habitat'] === 'Yes'
    )
    expect(parcel).toBeDefined()
    const children = rows(out, PI('Area Habitats')).filter(
      (r) => r.parent_uuid === parcel.feature_uuid
    )
    expect(children.map((c) => c['Retention Category'])).toEqual(['Retained'])
    expect(children[0]['Irreplaceable Habitat']).toBe('Yes')
  })

  it('includes an irreplaceable tree, never Enhanced, and Enhanced trees that improve', () => {
    const baseline = rows(out, BASELINE('Individual Trees'))
    const pi = rows(out, PI('Individual Trees'))
    const veteran = baseline.filter((r) => r['Irreplaceable Habitat'] === 'Yes')
    expect(veteran.length).toBeGreaterThan(0)
    const enhanced = pi.filter((r) => r['Retention Category'] === 'Enhanced')
    expect(enhanced.length).toBeGreaterThan(0)
    const better = listIndex(
      'Individual trees/Individual tree Condition - options.csv',
      'ID',
      'New'
    )
    for (const tree of enhanced) {
      expect(tree['Irreplaceable Habitat']).toBe('No')
      expect(
        better
          .get(`${tree['Baseline Condition']}Enhanced`)
          .has(tree['Proposed Condition'])
      ).toBe(true)
      expect(tree['Proposed Tree Size']).toBe(tree['Baseline Tree Size'])
    }
    for (const tree of veteran) {
      const child = pi.find((r) => r.parent_uuid === tree.feature_uuid)
      expect(child?.['Retention Category']).not.toBe('Enhanced')
    }
  })

  it('leaves them out with templateFeatures: false', () => {
    const plain = synthetic(
      { seed: 4, numParcels: 30 },
      { templateFeatures: false }
    )
    expect(rows(plain, BASELINE('Vertical Area Habitats'))).toEqual([])
    expect(checkTemplateValues(plain)).toEqual([])
  })

  it('takes vertical habitats and template-only fields from row overrides', () => {
    const pinned = synthetic(
      {
        seed: 2,
        numParcels: 6,
        attributeOverrides: {
          habitats: [
            { comment: 'Pinned comment', postInterventionComment: 'PI note' }
          ],
          verticalHabitats: [
            {
              habitatFullName: 'Urban - Facade-bound green wall',
              retention: 'Enhanced',
              baselineCondition: 'Poor',
              proposedCondition: 'Good',
              area: 0.0125
            }
          ]
        }
      },
      { templateFeatures: false }
    )
    expect(rows(pinned, BASELINE('Area Habitats'))[0].Comment).toBe(
      'Pinned comment'
    )
    expect(rows(pinned, PI('Area Habitats'))[0].Comment).toBe('PI note')
    expect(rows(pinned, PI('Vertical Area Habitats'))).toEqual([
      expect.objectContaining({
        'Baseline Habitat Type': 'Facade-bound green wall',
        'Baseline Condition': 'Poor',
        'Retention Category': 'Enhanced',
        'Proposed Condition': 'Good',
        Area: 0.0125
      })
    ])
  })

  const SITE = { seed: 4, numParcels: 30 }
  const IRREPLACEABLE_TABLES = [
    BASELINE('Area Habitats'),
    PI('Area Habitats'),
    BASELINE('Individual Trees'),
    PI('Individual Trees')
  ]

  it.each([
    [[], []],
    [['habitats'], [BASELINE('Area Habitats'), PI('Area Habitats')]],
    [['trees'], [BASELINE('Individual Trees'), PI('Individual Trees')]]
  ])(
    'marks only the layers irreplaceableLayers names irreplaceable: %j',
    (layers, marked) => {
      const file = synthetic(SITE, { irreplaceableLayers: layers })
      for (const table of IRREPLACEABLE_TABLES) {
        const yes = rows(file, table).filter(
          (r) => r['Irreplaceable Habitat'] === 'Yes'
        )
        expect(yes.length > 0, table).toBe(marked.includes(table))
      }
      expect(checkTemplateValues(file)).toEqual([])
    }
  )

  it.each([1, 4])(
    'draws the same site with irreplaceableLayers: [], bar the irreplaceable answer and comment (seed %i)',
    (seed) => {
      const site = { ...SITE, seed }
      const plain = synthetic(site, { irreplaceableLayers: [] })
      const full = synthetic(site)
      const irreplaceableComments = new Set([
        ANCIENT_WOODLAND_COMMENT,
        VETERAN_TREE_COMMENT
      ])
      const strip = (file, table) =>
        rows(file, table).map(({ 'Irreplaceable Habitat': _, ...rest }) => ({
          ...rest,
          Comment: irreplaceableComments.has(rest.Comment) ? null : rest.Comment
        }))
      for (const table of [
        ...IRREPLACEABLE_TABLES,
        PI('Hedgerows'),
        PI('Watercourses')
      ]) {
        expect(strip(plain, table)).toEqual(strip(full, table))
      }
    }
  )

  it('refuses a layer irreplaceableLayers does not know', () => {
    expect(() =>
      synthetic(SITE, { irreplaceableLayers: ['hedgerows'] })
    ).toThrow(/irreplaceableLayers takes only habitats, trees/)
  })

  it('refuses irreplaceableLayers that is not an array, saying so', () => {
    expect(() => synthetic(SITE, { irreplaceableLayers: 'trees' })).toThrow(
      /irreplaceableLayers takes an array of habitats, trees \(got: "trees"\)/
    )
  })

  it('keeps a habitat the template always marks irreplaceable, and warns', () => {
    const { result: file, messages } = captureMessages(() =>
      synthetic(
        {
          ...SITE,
          attributeOverrides: {
            habitats: [{ habitatFullName: 'Wetland - Blanket bog' }]
          }
        },
        { irreplaceableLayers: [] }
      )
    )
    const kept = rows(file, BASELINE('Area Habitats')).filter(
      (r) => r['Irreplaceable Habitat'] === 'Yes'
    )
    expect(kept.map((r) => r['Baseline Habitat Type'])).toEqual(['Blanket bog'])
    expect(messages).toContainEqual({
      level: 'warn',
      message: expect.stringMatching(
        new RegExp(
          `${kept[0]['Habitat Ref']} \\(Blanket bog\\) stays irreplaceable`
        )
      )
    })
  })

  it('refuses an irreplaceable tree that is Enhanced', () => {
    expect(() =>
      synthetic({
        seed: 2,
        numParcels: 6,
        attributeOverrides: {
          trees: [{ retention: 'Enhanced', irreplaceable: 'Yes' }]
        }
      })
    ).toThrow(/irreplaceable tree cannot be Enhanced/)
  })
})

describe('AC5: habitats that get worse', () => {
  // The Metric User Guide, section 5: a habitat whose condition cannot be
  // kept is lost and created again, in the same type, in a lower condition,
  // 30 plus years in advance. Section 7: a watercourse whose encroachment
  // increases, with no other impact, 10 years or more in advance.
  const CONDITIONS = ['Good', 'Fairly Good', 'Moderate', 'Fairly Poor', 'Poor']
  const WATER = ['No Encroachment', 'Minor', 'Major']
  const RIPARIAN = JSON.parse(
    readFileSync(
      new URL(
        '../src/metric/reference/watercourse-riparian-encroachment-multiplier.json',
        import.meta.url
      )
    )
  )
  const riparianMultiplier = (label) =>
    RIPARIAN[
      Object.keys(RIPARIAN).find(
        (k) => k.replaceAll(/\s+/g, '') === label.replaceAll(/\s+/g, '')
      )
    ]
  const TYPE = {
    'Area Habitats': 'Habitat Type',
    'Vertical Area Habitats': 'Habitat Type',
    Hedgerows: 'Hedge Type',
    Watercourses: 'River Type'
  }

  let out
  beforeAll(() => {
    out = synthetic({ seed: 4, numParcels: 30 })
  })

  /** The row names its baseline parent by Parent Ref and a matching
   * parent_geom. */
  function expectLinked(type, row) {
    const parent = rows(out, BASELINE(type)).find(
      (b) => b.feature_uuid === row.parent_uuid
    )
    expect(parent, row['Habitat Ref']).toBeDefined()
    expect(row['Parent Ref']).toBe(parent['Habitat Ref'])
    expect(row.parent_geom).toBe(geometryWkt(geometryOf(parent)))
  }

  const worseRows = (file, type, comment) =>
    rows(file, PI(type)).filter((r) => r.Comment === comment)

  it('records an area, vertical area and hedgerow habitat that gets worse, in its own type, 30+ years in advance', () => {
    for (const type of [
      'Area Habitats',
      'Vertical Area Habitats',
      'Hedgerows'
    ]) {
      // A hedge that gets worse in part only has its own test, below.
      const worse = worseRows(out, type, WORSE_HABITAT_COMMENT).filter(
        (r) => r['Habitat Ref'] === r['Parent Ref']
      )
      expect(worse, type).toHaveLength(1)
      const [row] = worse
      const parent = rows(out, BASELINE(type)).find(
        (b) => b.feature_uuid === row.parent_uuid
      )
      expect(parent, type).toBeDefined()
      expect(row['Parent Ref']).toBe(parent['Habitat Ref'])
      expect(row.parent_geom).toBe(geometryWkt(geometryOf(parent)))
      expect(row['Retention Category']).toBe('Created')
      expect(row[`Proposed ${TYPE[type]}`]).toBe(
        parent[`Baseline ${TYPE[type]}`]
      )
      expect(row['Baseline Condition']).toBe(parent['Baseline Condition'])
      expect(CONDITIONS.indexOf(row['Proposed Condition'])).toBeGreaterThan(
        CONDITIONS.indexOf(row['Baseline Condition'])
      )
      expect(
        CONDITIONS.indexOf(row['Baseline Condition'])
      ).toBeGreaterThanOrEqual(0)
      expect(row['Habitat created in advance/years']).toBe('30+')
      expect(row['Delay in starting habitat creation/years']).toBeNull()
      expect(parent['Irreplaceable Habitat'] ?? 'No').not.toBe('Yes')
    }
  })

  it('records a watercourse whose encroachment gets worse, in its own type and condition, 10 years in advance', () => {
    const worse = worseRows(out, 'Watercourses', ENCROACHED_WATERCOURSE_COMMENT)
    expect(worse).toHaveLength(1)
    const [row] = worse
    expectLinked('Watercourses', row)
    expect(row['Retention Category']).toBe('Created')
    expect(row['Parent Ref']).not.toBeNull()
    expect(row['Proposed River Type']).toBe(row['Baseline River Type'])
    expect(row['Proposed River Type']).not.toBe('Culvert')
    expect(row['Proposed Condition']).toBe(row['Baseline Condition'])
    expect(
      WATER.indexOf(row['Proposed Encroachment into Watercourse'])
    ).toBeGreaterThan(
      WATER.indexOf(row['Baseline Encroachment into Watercourse'])
    )
    expect(
      riparianMultiplier(row['Proposed Encroachment into riparian zone'])
    ).toBeLessThan(
      riparianMultiplier(row['Baseline Encroachment into riparian zone'])
    )
    expect(row['Habitat created in advance/years']).toBe('10')
  })

  it('records a hedge that gets worse in part: split into a Retained part and a worse Created part, both linked to it', () => {
    const parts = rows(out, PI('Hedgerows')).filter((r) =>
      /[ab]$/.test(r['Habitat Ref'] ?? '')
    )
    const byParent = Object.groupBy(parts, (r) => r.parent_uuid)
    const pairs = Object.values(byParent).filter((p) => p.length === 2)
    expect(pairs).toHaveLength(1)
    const [pair] = pairs
    const kept = pair.find((r) => r['Retention Category'] === 'Retained')
    const worse = pair.find((r) => r['Retention Category'] === 'Created')
    const parent = rows(out, BASELINE('Hedgerows')).find(
      (b) => b.feature_uuid === kept.parent_uuid
    )
    expect(kept['Habitat Ref']).toBe(`${parent['Habitat Ref']}a`)
    expect(worse['Habitat Ref']).toBe(`${parent['Habitat Ref']}b`)
    for (const part of [kept, worse]) {
      expect(part['Parent Ref']).toBe(parent['Habitat Ref'])
      // The parent's whole shape, though each part covers only some of it.
      expect(part.parent_geom).toBe(geometryWkt(geometryOf(parent)))
      expect(part['Proposed Hedge Type']).toBe(parent['Baseline Hedge Type'])
    }
    expect(kept['Proposed Condition']).toBe(parent['Baseline Condition'])
    expect(CONDITIONS.indexOf(worse['Proposed Condition'])).toBeGreaterThan(
      CONDITIONS.indexOf(parent['Baseline Condition'])
    )
    expect(worse['Habitat created in advance/years']).toBe('30+')
    // The two parts make up the whole hedge.
    expect(kept.Length + worse.Length).toBeCloseTo(parent.Length, 6)
  })

  it('records a watercourse whose condition gets worse, in its own type and encroachment, with no years in advance', () => {
    const worse = worseRows(out, 'Watercourses', WORSE_WATERCOURSE_COMMENT)
    expect(worse).toHaveLength(1)
    const [row] = worse
    expectLinked('Watercourses', row)
    expect(row['Retention Category']).toBe('Created')
    expect(row['Parent Ref']).not.toBeNull()
    expect(row['Proposed River Type']).toBe(row['Baseline River Type'])
    expect(row['Proposed River Type']).not.toBe('Culvert')
    expect(CONDITIONS.indexOf(row['Proposed Condition'])).toBeGreaterThan(
      CONDITIONS.indexOf(row['Baseline Condition'])
    )
    expect(row['Proposed Encroachment into Watercourse']).toBe(
      row['Baseline Encroachment into Watercourse']
    )
    expect(row['Proposed Encroachment into riparian zone']).toBe(
      row['Baseline Encroachment into riparian zone']
    )
    expect(row['Habitat created in advance/years']).toBeNull()
  })

  it('gives each Created watercourse the Enhancement Type the template offers, N/A', () => {
    for (const comment of [
      ENCROACHED_WATERCOURSE_COMMENT,
      WORSE_WATERCOURSE_COMMENT
    ]) {
      const [row] = worseRows(out, 'Watercourses', comment)
      expect(row['Enhancement Type'], comment).toBe('N/A')
    }
  })

  it('leaves the layer an empty-layer flaw empties', () => {
    for (const [flaw, type] of [
      ['no-hedgerows', 'Hedgerows'],
      ['no-rivers', 'Watercourses']
    ]) {
      const file = nextPath(flaw)
      const { buffer } = generateSyntheticGpkg({
        format: 'bng-service',
        flaws: [flaw],
        numParcels: 30,
        seed: 4
      })
      writeFileSync(file, buffer)
      expect(rows(file, BASELINE(type)), flaw).toEqual([])
      expect(rows(file, PI(type)), flaw).toEqual([])
    }
  })

  it('writes only values the template offers, and keeps a Retained area parcel', () => {
    expect(checkTemplateValues(out)).toEqual([])
    expect(
      rows(out, PI('Area Habitats')).some(
        (r) => r['Retention Category'] === 'Retained'
      )
    ).toBe(true)
  })

  it('leaves the only Retained area parcel as it is', () => {
    const small = synthetic({ seed: 3, numParcels: 6 })
    const retained = rows(small, PI('Area Habitats')).filter(
      (r) => r['Retention Category'] === 'Retained'
    )
    expect(retained).toHaveLength(1)
    expect(worseRows(small, 'Area Habitats', WORSE_HABITAT_COMMENT)).toEqual([])
    expect(
      worseRows(small, 'Hedgerows', WORSE_HABITAT_COMMENT).length
    ).toBeGreaterThan(0)
  })

  it('leaves them out with templateFeatures: false', () => {
    const plain = synthetic(
      { seed: 4, numParcels: 30 },
      { templateFeatures: false }
    )
    for (const type of ['Area Habitats', 'Hedgerows', 'Watercourses']) {
      expect(
        rows(plain, PI(type)).filter((r) =>
          ['30+', '10'].includes(r['Habitat created in advance/years'])
        ),
        type
      ).toEqual([])
    }
  })

  it('gives the worse vertical habitat its own identity when a vertical habitat could not be placed', () => {
    const SIDE_M = 200
    const [x, y] = CENTRE
    const empty = () => ({ baseline: [], postIntervention: [] })
    const site = {
      redline: {
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [x, y],
              [x + SIDE_M, y],
              [x + SIDE_M, y + SIDE_M],
              [x, y + SIDE_M],
              [x, y]
            ]
          ]
        }
      },
      layers: {
        habitats: empty(),
        verticalHabitats: empty(),
        hedgerows: empty(),
        rivers: empty(),
        trees: empty()
      }
    }
    const chooser = createChooser(1)
    addVerticalHabitats(site, { count: 3 }, chooser)
    // Drop the middle row, as addVerticalHabitats does with one it cannot
    // place, so the row count falls below the highest index in use.
    const layer = site.layers.verticalHabitats
    const skipped = layer.baseline[1]
    layer.baseline = layer.baseline.filter((f) => f !== skipped)
    layer.postIntervention = layer.postIntervention.filter(
      (f) => f.parent !== skipped
    )

    addWorseHabitats(site, chooser)

    expect(layer.baseline).toHaveLength(3)
    const uuids = layer.baseline.map((f) => f.uuid)
    const refs = layer.baseline.map((f) => f.values['Habitat Ref'])
    expect(new Set(uuids).size, uuids.join()).toBe(uuids.length)
    expect(new Set(refs).size, refs.join()).toBe(refs.length)
  })
})

describe('AC5: every hedgerow and watercourse drawn is in the service scope', () => {
  // The service refuses a High or V.High hedgerow or watercourse
  // (HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE), so a valid site draws none. The
  // bands are written out, not imported from IN_SCOPE_DISTINCTIVENESS_BANDS,
  // so this checks the drawn site against the service's rule rather than
  // against the set the generator draws from.
  const IN_SCOPE = new Set(['Medium', 'Low', 'V.Low'])
  const MANY = {
    hedge: 6,
    'partly-worse-hedge': 6,
    'encroached-watercourse': 6,
    'worse-watercourse': 6
  }
  const COLUMNS = ['Baseline Distinctiveness', 'Proposed Distinctiveness']

  function outOfScope(file) {
    return ['Hedgerows', 'Watercourses'].flatMap((type) =>
      [BASELINE(type), PI(type)].flatMap((table) =>
        rows(file, table).flatMap((row) =>
          COLUMNS.filter(
            (column) =>
              row[column] != null &&
              row[column] !== 'N/A' &&
              !IN_SCOPE.has(row[column])
          ).map((column) => `${table} ${row['Habitat Ref']} ${column}`)
        )
      )
    )
  }

  it.each(['Other rivers and streams', 'Priority habitat'])(
    'refuses to draw a %s watercourse for the purpose',
    (type) => {
      expect(() =>
        drawnWatercourseBaseline(null, null, 'test', {
          'Baseline River Type': type
        })
      ).toThrow(/must be in the service scope/)
    }
  )

  it.each([1, 3, 6, 7, 21])('seed %i, with many that get worse', (seed) => {
    const out = synthetic(
      { seed, numParcels: 15 },
      { worseHabitatCounts: MANY }
    )
    expect(rows(out, BASELINE('Watercourses')).length).toBeGreaterThan(0)
    expect(outOfScope(out)).toEqual([])
  })
})

describe('AC6: flaws in the new format', () => {
  const bngFlaws = listFlaws({ format: 'bng-service' })

  it('lists the lineage and version flaws, and not the one the template cannot carry', () => {
    const names = bngFlaws.map((f) => f.name)
    expect(names).toEqual(expect.arrayContaining(BNG_SERVICE_FLAW_NAMES))
    expect(names).not.toContain('tree-count-not-whole')
    expect(names).toContain('parcel-too-small')
  })

  it('names the code an IGGI outside the redline is refused with, as a vertical area habitat', () => {
    const iggi = bngFlaws.find((f) => f.name === 'iggi-outside')
    expect(iggi.errorCode).toBe('VERTICAL_HABITATS_OUTSIDE_REDLINE')
    expect(
      listFlaws({ format: 'legacy' }).find((f) => f.name === 'iggi-outside')
        .errorCode
    ).toBe('GPKG_UNEXPECTED_FEATURE_LAYER')
  })

  // A flaw that can only be written to a baseline-stage file is drawn there.
  it.each(bngFlaws.map((f) => [f.name, f.baselineOnly]))(
    '%s gives one new-format buffer',
    (name, baselineOnly) => {
      const { buffer, filenameHint } = generateSyntheticGpkg({
        format: 'bng-service',
        flaws: [name],
        numParcels: 6,
        seed: 3,
        ...(baselineOnly ? { stage: 'baseline' } : {})
      })
      const out = nextPath(name)
      writeFileSync(out, buffer)
      withDb(out, (db) => {
        expect(userTables(db)).toContain('Area Habitats Baseline')
        expect(userTables(db)).not.toContain('Habitats')
      })
      expect(filenameHint).toMatch(
        new RegExp(`^bng-service-test-data.*${name}`)
      )
    }
  )

  it('refuses a flaw the template cannot carry', () => {
    expect(() =>
      generateSyntheticGpkg({
        format: 'bng-service',
        flaws: ['tree-count-not-whole']
      })
    ).toThrow(/no Count column/)
  })

  function flawed(name) {
    const out = nextPath(name)
    const selection = resolveFlawSelection({
      bad: false,
      flaws: [],
      numParcels: 6
    })
    generateBngServiceSynthetic(out, CENTRE, {
      numParcels: 6,
      seed: 3,
      ...selection,
      lineageFlawNames: name.startsWith('lineage') ? [name] : [],
      degradeFlawNames: name.startsWith('degrade') ? [name] : [],
      versionFlawNames: name.startsWith('version') ? [name] : []
    })
    return out
  }

  const watercourseWith = (out, comment) =>
    rows(out, PI('Watercourses')).find((r) => r.Comment === comment)

  it('degrade-habitat-ref-blank: an area habitat that gets worse, its ref empty on its post-intervention row only', () => {
    // A site large enough to draw an area habitat that gets worse.
    const out = synthetic({
      seed: 1,
      numParcels: 50,
      degradeFlawNames: ['degrade-habitat-ref-blank']
    })
    const blank = rows(out, PI('Area Habitats')).filter(
      (r) => (r['Habitat Ref'] ?? '').trim() === ''
    )
    expect(blank).toHaveLength(1)
    const [row] = blank
    expect(row['Habitat Ref']).toBe('')
    expect(row.Comment).toBe(WORSE_HABITAT_COMMENT)
    expect(row['Retention Category']).toBe('Created')
    const parent = rows(out, BASELINE('Area Habitats')).find(
      (r) => r.feature_uuid === row.parent_uuid
    )
    expect(parent['Habitat Ref']).toBe(row['Parent Ref'])
    for (const r of rows(out, BASELINE('Area Habitats'))) {
      expect(r['Habitat Ref'].trim()).not.toBe('')
    }
  })

  it('degrade-habitat-ref-blank: on a site too small for one that gets worse, empties a linked area habitat', () => {
    const out = flawed('degrade-habitat-ref-blank')
    const blank = rows(out, PI('Area Habitats')).filter(
      (r) => (r['Habitat Ref'] ?? '').trim() === ''
    )
    expect(blank).toHaveLength(1)
    expect(blank[0].parent_uuid).toBeTruthy()
  })

  it('degrade-watercourse-advance-not-encroachment: a watercourse worse in condition only, 10 years in advance', () => {
    const row = watercourseWith(
      flawed('degrade-watercourse-advance-not-encroachment'),
      WORSE_WATERCOURSE_COMMENT
    )
    expect(row['Habitat created in advance/years']).toBe('10')
    expect(row['Proposed Encroachment into Watercourse']).toBe(
      row['Baseline Encroachment into Watercourse']
    )
    expect(row['Proposed Encroachment into riparian zone']).toBe(
      row['Baseline Encroachment into riparian zone']
    )
    expect(row['Proposed Condition']).not.toBe(row['Baseline Condition'])
  })

  it('degrade-watercourse-encroachment-no-advance: a watercourse with only more encroachment, and no years in advance', () => {
    const row = watercourseWith(
      flawed('degrade-watercourse-encroachment-no-advance'),
      ENCROACHED_WATERCOURSE_COMMENT
    )
    expect(row['Habitat created in advance/years']).toBeNull()
    expect(row['Proposed Condition']).toBe(row['Baseline Condition'])
    expect(row['Proposed Encroachment into Watercourse']).not.toBe(
      row['Baseline Encroachment into Watercourse']
    )
  })

  it('degrade-watercourse-retained-and-created: one baseline watercourse with a Retained and a Created part', () => {
    const out = flawed('degrade-watercourse-retained-and-created')
    const created = watercourseWith(out, ENCROACHED_WATERCOURSE_COMMENT)
    const parts = rows(out, PI('Watercourses')).filter(
      (r) => r.parent_uuid === created.parent_uuid
    )
    expect(parts.map((r) => r['Retention Category']).sort()).toEqual([
      'Created',
      'Retained'
    ])
    const kept = parts.find((r) => r['Retention Category'] === 'Retained')
    const parent = rows(out, BASELINE('Watercourses')).find(
      (b) => b.feature_uuid === created.parent_uuid
    )
    expect(kept['Habitat Ref']).toBe(`${parent['Habitat Ref']}a`)
    expect(created['Habitat Ref']).toBe(`${parent['Habitat Ref']}b`)
    for (const part of parts) {
      expect(part['Parent Ref']).toBe(parent['Habitat Ref'])
      expect(part.parent_geom).toBe(geometryWkt(geometryOf(parent)))
    }
    expect(kept['Proposed Encroachment into Watercourse']).toBe(
      parent['Baseline Encroachment into Watercourse']
    )
    expect(kept.Length + created.Length).toBeCloseTo(parent.Length, 6)
    expect(checkTemplateValues(out)).toEqual([])
  })

  it('adds the habitats that get worse for a degrade flaw, even with templateFeatures: false', () => {
    const out = nextPath('degrade-plain')
    generateBngServiceSynthetic(
      out,
      CENTRE,
      {
        numParcels: 6,
        seed: 3,
        ...resolveFlawSelection({ bad: false, flaws: [], numParcels: 6 }),
        degradeFlawNames: ['degrade-watercourse-encroachment-no-advance']
      },
      { templateFeatures: false }
    )
    expect(
      watercourseWith(out, ENCROACHED_WATERCOURSE_COMMENT)[
        'Habitat created in advance/years'
      ]
    ).toBeNull()
  })

  it('refuses two degrade flaws, and one whose layer is empty', () => {
    expect(() =>
      generateSyntheticGpkg({
        format: 'bng-service',
        flaws: [
          'degrade-watercourse-advance-not-encroachment',
          'degrade-watercourse-encroachment-no-advance'
        ]
      })
    ).toThrow(/Only one degraded-habitat flaw/)
    expect(() =>
      generateSyntheticGpkg({
        format: 'bng-service',
        flaws: ['no-rivers', 'degrade-watercourse-encroachment-no-advance']
      })
    ).toThrow(/needs a .* that gets worse/)
  })

  const firstContinuing = (out) =>
    rows(out, PI('Area Habitats')).find((r) =>
      ['Retained', 'Enhanced'].includes(r['Retention Category'])
    )

  it('lineage-parent-missing: no Parent Ref, parent_uuid or parent_geom', () => {
    expect(firstContinuing(flawed('lineage-parent-missing'))).toMatchObject({
      'Parent Ref': null,
      parent_uuid: null,
      parent_geom: null
    })
  })

  it('lineage-parent-unknown: a parent the baseline does not hold', () => {
    const out = flawed('lineage-parent-unknown')
    const row = firstContinuing(out)
    const baseline = rows(out, BASELINE('Area Habitats'))
    expect(baseline.map((b) => b.feature_uuid)).not.toContain(row.parent_uuid)
    expect(baseline.map((b) => b['Habitat Ref'])).not.toContain(
      row['Parent Ref']
    )
  })

  it('lineage-parent-wrong: another real parcel, which the feature lies outside', () => {
    const out = flawed('lineage-parent-wrong')
    const row = firstContinuing(out)
    const named = rows(out, BASELINE('Area Habitats')).find(
      (b) => b.feature_uuid === row.parent_uuid
    )
    expect(named).toBeDefined()
    expect(row['Parent Ref']).toBe(named['Habitat Ref'])
    expect(geometryWkt(geometryOf(named))).not.toBe(
      geometryWkt(geometryOf(row))
    )
  })

  it('lineage-parent-geom-mismatch: the right parent, with a shape that does not match it', () => {
    const out = flawed('lineage-parent-geom-mismatch')
    const row = firstContinuing(out)
    const parent = rows(out, BASELINE('Area Habitats')).find(
      (b) => b.feature_uuid === row.parent_uuid
    )
    expect(row['Parent Ref']).toBe(parent['Habitat Ref'])
    expect(row.parent_geom).not.toBe(geometryWkt(geometryOf(parent)))
  })

  it('lineage-parent-geom-missing: the right parent, with no parent_geom', () => {
    const out = flawed('lineage-parent-geom-missing')
    const row = firstContinuing(out)
    const parent = rows(out, BASELINE('Area Habitats')).find(
      (b) => b.feature_uuid === row.parent_uuid
    )
    expect(row['Parent Ref']).toBe(parent['Habitat Ref'])
    expect(row.parent_geom).toBeNull()
  })

  // The codes bng-metric-backend refuses each lineage flaw's file with
  // (service-template/lineage/parent-links.js), so the flaws cannot drift
  // from the backend unseen.
  const LINEAGE_CODES = {
    'lineage-parent-missing': 'STAGED_PARENT_LINK_MISSING',
    'lineage-parent-unknown': 'STAGED_UNKNOWN_PARENT_REF',
    'lineage-parent-wrong': 'STAGED_OUTSIDE_PARENT',
    'lineage-parent-geom-mismatch': 'STAGED_BASELINE_DRIFTED',
    'lineage-parent-geom-missing': 'STAGED_BASELINE_DRIFTED'
  }

  it('gives every lineage flaw the code the backend refuses its file with', () => {
    const lineage = bngFlaws.filter((f) => f.category === 'lineage')
    expect(
      Object.fromEntries(lineage.map((f) => [f.name, f.errorCode]))
    ).toEqual(LINEAGE_CODES)
  })

  it.each([
    ['version-record-missing', [], 'TEMPLATE_VERSION_MISSING'],
    [
      'version-record-duplicated',
      [
        { format: 'bng-service', version: '1.0' },
        { format: 'bng-service', version: '1.0' }
      ],
      'TEMPLATE_VERSION_DUPLICATED'
    ],
    [
      'version-unsupported',
      [{ format: 'bng-service', version: '2.0' }],
      'TEMPLATE_VERSION_UNSUPPORTED'
    ]
  ])('%s, refused by the service with its code', (name, records, code) => {
    expect(withDb(flawed(name), readVersionRecords)).toEqual(records)
    expect(bngFlaws.find((f) => f.name === name).errorCode).toBe(code)
  })

  it('maps the legacy IGGI polygon to a vertical area habitat outside the red line', () => {
    const { buffer } = generateSyntheticGpkg({
      format: 'bng-service',
      flaws: ['iggi-outside'],
      seed: 1
    })
    const out = nextPath('iggi')
    writeFileSync(out, buffer)
    const [iggi] = rows(out, BASELINE('Vertical Area Habitats'))
    expect(iggi['Baseline Habitat Type']).toMatch(/IGGI/)
    const line = geometryOf(iggi)
    expect(line.type).toBe('LineString')
    // The line is the polygon's ring, and its Area the polygon's area in
    // hectares, as an area habitat's is.
    const polygon = {
      type: 'Polygon',
      coordinates: [[...line.coordinates, line.coordinates[0]]]
    }
    expect(iggi.Area).toBeCloseTo(
      areaSquareMetres(polygon) / SQ_M_PER_HECTARE,
      10
    )
  })
})

describe('AC6: scenarios and workbooks in the new format', () => {
  it('gives each scenario one new-format buffer, valid unless the scenario is invalid-', () => {
    const { scenarios, manifest } = generatePermutations({
      seed: 5,
      only: 'intervention',
      format: 'bng-service'
    })
    expect(scenarios.length).toBeGreaterThan(0)
    for (const scenario of scenarios) {
      expect(scenario.baseline).toBeUndefined()
      expect(scenario.postIntervention).toBeUndefined()
      expect(scenario.geoPackage.path).toBe(`intervention/${scenario.id}.gpkg`)
      const out = nextPath(scenario.id)
      writeFileSync(out, scenario.geoPackage.buffer)
      expect(withDb(out, readVersionRecords)).toHaveLength(1)
      expect(checkTemplateValues(out)).toEqual([])
    }
    expect(manifest.scenarios[0].files).toEqual({
      geoPackage: `intervention/${scenarios[0].id}.gpkg`
    })
  })

  it('lists a scenario’s one file in the manifest-only preview', () => {
    const { manifest } = generatePermutations({
      manifestOnly: true,
      format: 'bng-service'
    })
    for (const entry of manifest.scenarios) {
      expect(Object.keys(entry.files)).toEqual(['geoPackage'])
    }
  })

  it('reproduces a scenario’s file from the same seed', () => {
    const a = generatePermutations({
      seed: 8,
      only: 'conditions',
      format: 'bng-service'
    })
    const b = generatePermutations({
      seed: 8,
      only: 'conditions',
      format: 'bng-service'
    })
    expect(
      a.scenarios[0].geoPackage.buffer.equals(b.scenarios[0].geoPackage.buffer)
    ).toBe(true)
  })

  describe('from a metric workbook', () => {
    const workbook = () => JSON.parse(readFileSync(WORKBOOK_FIXTURE, 'utf8'))

    it('writes one file, every value one the template offers', () => {
      const out = nextPath('workbook')
      const result = generateBngServiceFromWorkbook(
        out,
        workbook(),
        'hedgerow-created.xlsx',
        {
          centre: CENTRE
        }
      )
      expect(result.success).toBe(true)
      expect(checkTemplateValues(out)).toEqual([])
      expect(withDb(out, readVersionRecords)).toHaveLength(1)
      expect(
        rows(out, PI('Hedgerows')).some(
          (r) => r['Retention Category'] === 'Created'
        )
      ).toBe(true)
    })

    // The fixture's A-1 lists a Ground based green wall (ref 1, enhanced)
    // and a Facade-bound one (ref 3, lost); its A-2 creates a new Ground
    // based green wall (ref 2). The Metric leaves walls out of the site area.
    it('draws the green walls on the vertical layers only, taking no ground', () => {
      const out = nextPath('workbook')
      generateBngServiceFromWorkbook(out, workbook(), 'hedgerow-created.xlsx', {
        centre: CENTRE
      })
      const walls = rows(out, BASELINE('Vertical Area Habitats'))
      expect(
        walls.map((w) => [w['Habitat Ref'], w['Baseline Habitat Type'], w.Area])
      ).toEqual([
        ['V001', 'Ground based green wall', 10.8638494780527],
        ['V003', 'Facade-bound green wall', 9.21049088759447]
      ])
      const groundTypes = [
        ...rows(out, BASELINE('Area Habitats')),
        ...rows(out, PI('Area Habitats'))
      ].flatMap((a) => [a['Baseline Habitat Type'], a['Proposed Habitat Type']])
      expect(groundTypes).not.toContain('Ground based green wall')
      expect(groundTypes).not.toContain('Facade-bound green wall')
      expect(groundTypes).not.toContain('Developed land; sealed surface')
    })

    it('keeps the enhanced wall on its line, leaves the lost one out, and adds the created one with no parent', () => {
      const out = nextPath('workbook')
      generateBngServiceFromWorkbook(out, workbook(), 'hedgerow-created.xlsx', {
        centre: CENTRE
      })
      const [enhancedParent] = rows(out, BASELINE('Vertical Area Habitats'))
      const posts = rows(out, PI('Vertical Area Habitats'))
      expect(
        posts.map((p) => [
          p['Habitat Ref'],
          p['Retention Category'],
          p['Proposed Habitat Type'],
          p['Proposed Condition'],
          p.Area,
          p.parent_uuid
        ])
      ).toEqual([
        [
          'V001',
          'Enhanced',
          'Ground based green wall',
          'Fairly Poor',
          10.8638494780527,
          enhancedParent.feature_uuid
        ],
        [
          'V002',
          'Created',
          'Ground based green wall',
          'Moderate',
          9.21049088759447,
          null
        ]
      ])
      expect(checkLineage(out)).toEqual([])
      expect(checkTemplateValues(out)).toEqual([])
    })

    it('writes the baseline-stage file', () => {
      const out = nextPath('workbook')
      generateBngServiceFromWorkbook(out, workbook(), 'hedgerow-created.xlsx', {
        centre: CENTRE,
        stage: 'baseline'
      })
      expect(rows(out, BASELINE('Area Habitats')).length).toBeGreaterThan(0)
      for (const type of HABITAT_TYPES) {
        expect(rows(out, PI(type))).toEqual([])
      }
    })
  })
})

describe('the BNG Service format is the default, and legacy is asked for', () => {
  it('writes the BNG Service tables with no format option', () => {
    const { buffer, filenameHint } = generateSyntheticGpkg({
      numParcels: 4,
      seed: 2
    })
    const out = nextPath('default')
    writeFileSync(out, buffer)
    withDb(out, (db) => {
      expect(userTables(db)).toContain('Area Habitats Baseline')
      expect(userTables(db)).not.toContain('Habitats')
      expect(readVersionRecords(db)).toEqual([
        { format: 'bng-service', version: CURRENT_TEMPLATE_VERSION }
      ])
    })
    expect(filenameHint).toMatch(/^bng-service-test-data/)
  })

  it("writes the legacy tables for format 'legacy'", () => {
    const { buffer, filenameHint } = generateSyntheticGpkg({
      format: 'legacy',
      numParcels: 4,
      seed: 2
    })
    const out = nextPath('legacy')
    writeFileSync(out, buffer)
    withDb(out, (db) => {
      expect(userTables(db)).toEqual(
        expect.arrayContaining([
          'Habitats',
          'Hedgerows',
          'Rivers',
          'Urban Trees',
          'Red Line Boundary'
        ])
      )
      expect(userTables(db)).not.toContain('Area Habitats Baseline')
      expect(readVersionRecords(db)).toEqual([])
    })
    expect(filenameHint).toMatch(/^bng-test-data-/)
  })

  it('gives the same legacy file with a seed, whatever the BNG Service code does', () => {
    const legacy = { numParcels: 6, seed: 4, format: 'legacy' }
    const a = generateSyntheticGpkg(legacy).buffer
    generateSyntheticGpkg({ numParcels: 6, seed: 4 })
    const b = generateSyntheticGpkg(legacy).buffer
    expect(a.equals(b)).toBe(true)
  })

  it('lists the BNG Service flaws by default', () => {
    expect(listFlaws()).toEqual(listFlaws({ format: 'bng-service' }))
  })

  it("lists the legacy flaws for format 'legacy'", () => {
    const names = listFlaws({ format: 'legacy' }).map((f) => f.name)
    expect(names).toContain('tree-count-not-whole')
    for (const name of BNG_SERVICE_FLAW_NAMES) {
      expect(names).not.toContain(name)
    }
  })

  it('returns one GeoPackage per scenario by default', () => {
    const { scenarios } = generatePermutations({ seed: 5, only: 'conditions' })
    expect(scenarios[0].geoPackage.buffer.length).toBeGreaterThan(0)
    expect(scenarios[0].baseline).toBeUndefined()
  })

  it("returns scenario pairs for format 'legacy'", () => {
    const { scenarios } = generatePermutations({
      seed: 5,
      only: 'conditions',
      format: 'legacy'
    })
    expect(scenarios[0].baseline.buffer.length).toBeGreaterThan(0)
    expect(scenarios[0].postIntervention.buffer.length).toBeGreaterThan(0)
    expect(scenarios[0].geoPackage).toBeUndefined()
  })

  it('refuses an unknown format', () => {
    expect(() => generateSyntheticGpkg({ format: 'qgis' })).toThrow(
      /format must be one of/
    )
  })
})
