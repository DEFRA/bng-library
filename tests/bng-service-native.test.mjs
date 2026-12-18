/**
 * A BNG Service site is drawn natively: no route through the legacy
 * generator, the bad-fixture writer or the workbook writers is taken, so no
 * legacy file is written. Each is mocked to throw if called, and so is the
 * legacy layout's file opener.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  checkLineage,
  checkTemplateValues,
  generateBngServiceFromWorkbook,
  generateBaselineFile,
  generateBngServiceSynthetic,
  generateOne,
  generatePermutations,
  generateSyntheticGpkg,
  listFlaws,
  setMode
} from '../index.mjs'
import { normaliseOverrides } from '../src/bng-service/native/overrides.mjs'

const { legacyCalled } = vi.hoisted(() => ({
  legacyCalled: (name) => () => {
    throw new Error(
      `${name} was called: the native route must not write legacy`
    )
  }
}))

vi.mock('../src/synthetic/synthetic.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  generateOne: vi.fn(legacyCalled('generateOne'))
}))
vi.mock('../src/synthetic/synthetic-bad.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  generateOneBad: vi.fn(legacyCalled('generateOneBad'))
}))
vi.mock('../src/orchestration.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  generateFromWorkbook: vi.fn(legacyCalled('generateFromWorkbook'))
}))
// Every legacy writer opens its file here, the workbook route's own
// writers inside orchestration.mjs included; the BNG Service writer opens
// its file through gpkg-io, so this catches any legacy file being written.
vi.mock('../src/bng-schema.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  openGeoPackage: vi.fn(legacyCalled('openGeoPackage'))
}))

const CENTRE = [530000, 180000]
const FLAW_PARCELS = 8

let dir
beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-native-'))
})
afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

function written(name, buffer) {
  const file = path.join(dir, name)
  writeFileSync(file, buffer)
  return file
}

function count(file, table) {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n
  } finally {
    db.close()
  }
}

describe('a BNG Service site is drawn natively', () => {
  it('would fail if the legacy generator were called', () => {
    expect(() =>
      generateOne(path.join(dir, 'legacy.gpkg'), CENTRE, { numParcels: 3 })
    ).toThrow(/must not write legacy/)
  })

  it('would fail if a legacy file were written, by any writer', () => {
    expect(() =>
      generateBaselineFile(
        path.join(dir, 'legacy-baseline.gpkg'),
        null,
        { habitats: [], hedgerows: [], rivers: [], trees: [] },
        { totalAreaM2: 10_000 },
        CENTRE
      )
    ).toThrow(/openGeoPackage was called/)
  })

  it('writes a default site, every value one the template offers', () => {
    const { buffer } = generateSyntheticGpkg({
      format: 'bng-service',
      numParcels: 20,
      seed: 7
    })
    const file = written('default.gpkg', buffer)
    expect(checkTemplateValues(file)).toEqual([])
    expect(count(file, 'Area Habitats Baseline')).toBe(20)
    expect(count(file, 'Hedgerows Post-Intervention')).toBeGreaterThan(0)
  })

  it('writes the baseline-stage file', () => {
    const { buffer } = generateSyntheticGpkg({
      format: 'bng-service',
      stage: 'baseline',
      numParcels: 10,
      seed: 7
    })
    const file = written('baseline.gpkg', buffer)
    expect(count(file, 'Area Habitats Baseline')).toBe(10)
    expect(count(file, 'Area Habitats Post-Intervention')).toBe(0)
  })

  // A flaw that can only be written to a baseline-stage file is drawn there.
  it.each(
    listFlaws({ format: 'bng-service' }).map((f) => [f.name, f.baselineOnly])
  )('writes the %s flaw', (name, baselineOnly) => {
    const { buffer } = generateSyntheticGpkg({
      format: 'bng-service',
      flaws: [name],
      numParcels: FLAW_PARCELS,
      seed: 3,
      ...(baselineOnly ? { stage: 'baseline' } : {})
    })
    expect(buffer.length).toBeGreaterThan(0)
  })

  it('writes through the path API too', () => {
    const file = path.join(dir, 'path.gpkg')
    generateBngServiceSynthetic(file, CENTRE, { numParcels: 6, seed: 1 })
    expect(count(file, 'Area Habitats Baseline')).toBe(6)
  })
})

describe('the scenario catalogue is drawn natively', () => {
  it('writes every scenario, one file holding both stages', () => {
    const { scenarios } = generatePermutations({
      format: 'bng-service',
      seed: 1
    })
    expect(scenarios.length).toBeGreaterThan(0)
    const file = written('scenario.gpkg', scenarios[0].geoPackage.buffer)
    expect(count(file, 'Area Habitats Post-Intervention')).toBeGreaterThan(0)
  })

  it('writes the baseline-stage file of a scenario', () => {
    const { scenarios } = generatePermutations({
      format: 'bng-service',
      stage: 'baseline',
      only: 'net-gain',
      seed: 1
    })
    const file = written(
      'scenario-baseline.gpkg',
      scenarios[0].geoPackage.buffer
    )
    expect(count(file, 'Area Habitats Baseline')).toBeGreaterThan(0)
    expect(count(file, 'Area Habitats Post-Intervention')).toBe(0)
  })
})

describe('a workbook site is drawn natively', () => {
  const workbooks = JSON.parse(
    readFileSync(
      new URL('./fixtures/scenario-workbooks.json', import.meta.url),
      'utf8'
    )
  )

  it.each(Object.keys(workbooks))('writes the site %s describes', (id) => {
    const file = path.join(dir, `wb-${id.replaceAll('/', '-')}.gpkg`)
    const result = generateBngServiceFromWorkbook(
      file,
      workbooks[id],
      `${id}.xlsx`,
      { centre: CENTRE, seed: 2 }
    )
    expect(result.success).toBe(true)
    expect(count(file, 'Area Habitats Baseline')).toBeGreaterThan(0)
  })

  it('writes the baseline-stage file', () => {
    const file = path.join(dir, 'wb-baseline.gpkg')
    generateBngServiceFromWorkbook(
      file,
      workbooks['intervention/area-created'],
      'area-created.xlsx',
      { centre: CENTRE, seed: 2, stage: 'baseline' }
    )
    expect(count(file, 'Area Habitats Baseline')).toBeGreaterThan(0)
    expect(count(file, 'Area Habitats Post-Intervention')).toBe(0)
  })
})

describe('the row overrides a native site takes', () => {
  it('reads habitatRef as the Habitat Ref', () => {
    const file = path.join(dir, 'ref.gpkg')
    generateBngServiceSynthetic(
      file,
      CENTRE,
      {
        numParcels: 4,
        seed: 1,
        attributeOverrides: { habitats: [{ habitatRef: 'MY-REF' }] }
      },
      { templateFeatures: false }
    )
    const db = new Database(file, { readonly: true })
    const ref = db
      .prepare('SELECT "Habitat Ref" AS ref FROM "Area Habitats Baseline"')
      .get().ref
    db.close()
    expect(ref).toBe('MY-REF')
  })

  it('accepts Low or High significance, and documenting $comment keys', () => {
    expect(
      normaliseOverrides({
        habitats: [
          { proposedStrategicSignificance: 'High', $comment: 'a note' }
        ]
      })
    ).toEqual({
      habitats: [{ proposedStrategicSignificance: 'High', $comment: 'a note' }]
    })
  })

  it.each([
    [{ habitats: [{ parcleRef: 'x' }] }, /unknown override "parcleRef"/],
    [{ ponds: [{}] }, /unknown override layer "ponds"/],
    [
      { habitats: [{ habitatRef: 'A', parcelRef: 'B' }] },
      /habitatRef "A" and parcelRef "B" differ/
    ]
  ])('refuses %j', (overrides, message) => {
    expect(() => normaliseOverrides(overrides)).toThrow(message)
  })

  it.each([3, 1])(
    'refuses a tree count (%s): the format has no Count, each point is one tree',
    (count) => {
      expect(() => normaliseOverrides({ trees: [{ count }] })).toThrow(
        /trees row 0: a tree's count cannot be written in the BNG Service format/
      )
    }
  )

  it.each(['Urban', 'Rural'])(
    'accepts a proposed setting of %s on a tree pinned Enhanced',
    (proposedRuralOrUrban) => {
      const trees = [{ retention: 'Enhanced', proposedRuralOrUrban }]
      expect(normaliseOverrides({ trees })).toEqual({ trees })
    }
  )

  it.each(['Retained', 'Created', 'Lost', undefined])(
    'refuses a proposed setting on a tree pinned %s, whose draw would drop it',
    (retention) => {
      expect(() =>
        normaliseOverrides({
          trees: [{ retention, proposedRuralOrUrban: 'Rural' }]
        })
      ).toThrow(
        /trees row 0: only a tree pinned Enhanced may switch between Urban and Rural/
      )
    }
  )

  it.each(['Rural tree', '', null])(
    'refuses a proposed setting of %j, which is not Urban or Rural',
    (proposedRuralOrUrban) => {
      expect(() =>
        normaliseOverrides({
          trees: [{ retention: 'Enhanced', proposedRuralOrUrban }]
        })
      ).toThrow(
        /trees row 0: proposedRuralOrUrban .* is not "Urban" or "Rural"/
      )
    }
  )
})

describe("a tree planted in a felled one's place", () => {
  const TREES = [
    { retention: 'Lost' },
    { retention: 'Created', replants: 'T001' },
    { retention: 'Created' }
  ]

  function trees(overrides, name) {
    const file = path.join(dir, name)
    generateBngServiceSynthetic(
      file,
      CENTRE,
      {
        numParcels: 1,
        numTrees: TREES.length,
        seed: 3,
        attributeOverrides: { trees: overrides }
      },
      { templateFeatures: false }
    )
    const db = new Database(file, { readonly: true })
    try {
      const read = (stage) =>
        db
          .prepare(
            `SELECT * FROM "Individual Trees ${stage}" ORDER BY "Habitat Ref"`
          )
          .all()
      return {
        file,
        baseline: read('Baseline'),
        post: read('Post-Intervention')
      }
    } finally {
      db.close()
    }
  }

  it('stands on its point, linked to it, and is still a newly planted creation', () => {
    const { file, baseline, post } = trees(TREES, 'replanted.gpkg')
    const [felled] = baseline
    expect(felled['Habitat Ref']).toBe('T001')
    const planted = post.find((row) => row['Habitat Ref'] === 'T002')
    expect(planted).toMatchObject({
      'Parent Ref': 'T001',
      parent_uuid: felled.feature_uuid,
      'Retention Category': 'Created',
      Category: 'Newly Planted',
      'Baseline Tree Size': 'N/A',
      'Baseline Condition': 'N/A'
    })
    expect(planted.geom.equals(felled.geom)).toBe(true)
    expect(
      post.find((row) => row['Habitat Ref'] === 'T003')['Parent Ref']
    ).toBeNull()
    expect(checkLineage(file)).toEqual([])
    expect(checkTemplateValues(file)).toEqual([])
  })

  it.each([
    [
      'a tree that is not Created',
      [{ retention: 'Lost' }, { retention: 'Retained', replants: 'T001' }],
      /trees row 1: replants "T001": only a Created tree/
    ],
    [
      'a tree that is not Lost',
      [{ retention: 'Retained' }, { retention: 'Created', replants: 'T001' }],
      /trees row 1: replants "T001": must name an earlier tree that is Lost/
    ],
    [
      'the tree itself or a later one',
      [{ retention: 'Lost' }, { retention: 'Created', replants: 'T002' }],
      /trees row 1: replants "T002": must name an earlier tree that is Lost/
    ],
    [
      'a ref of another layer',
      [{ retention: 'Lost' }, { retention: 'Created', replants: 'HG001' }],
      /trees row 1: replants "HG001": must name an earlier tree that is Lost/
    ]
  ])(
    'refuses a direct caller that replants %s, as the catalogue does',
    (_, overrides, message) => {
      expect(() => trees(overrides, 'refused.gpkg')).toThrow(message)
    }
  )

  it('leaves the rest of the site drawn as without the pin', () => {
    const plain = trees(
      TREES.map(({ replants, ...row }) => row),
      'plain.gpkg'
    )
    const pinned = trees(TREES, 'pinned.gpkg')
    const point = (rows, ref) =>
      rows.find((row) => row['Habitat Ref'] === ref).geom
    expect(point(pinned.post, 'T003').equals(point(plain.post, 'T003'))).toBe(
      true
    )
    expect(point(pinned.post, 'T002').equals(point(plain.post, 'T002'))).toBe(
      false
    )
  })
})

describe('an Enhanced tree switched to the other setting (BMD-1243)', () => {
  const TREE = {
    retention: 'Enhanced',
    treeSize: 'Small',
    treeType: 'Native',
    ruralOrUrban: 'Urban',
    baselineCondition: 'Poor',
    proposedCondition: 'Moderate'
  }

  function generated(name, trees) {
    const file = path.join(dir, `${name}.gpkg`)
    generateBngServiceSynthetic(
      file,
      CENTRE,
      {
        numParcels: 1,
        numTrees: trees.length,
        seed: 3,
        attributeOverrides: { trees }
      },
      { templateFeatures: false }
    )
    const db = new Database(file, { readonly: true })
    try {
      return {
        baseline: db.prepare('SELECT * FROM "Individual Trees Baseline"').all(),
        post: db
          .prepare('SELECT * FROM "Individual Trees Post-Intervention"')
          .all()
      }
    } finally {
      db.close()
    }
  }

  it('is written in its baseline setting at baseline and the one it is switched to after, the rest of the site as drawn without it', () => {
    const switched = generated('switched', [
      { ...TREE, proposedRuralOrUrban: 'Rural' },
      { retention: 'Retained' }
    ])
    const plain = generated('unswitched', [TREE, { retention: 'Retained' }])

    expect(switched.baseline[0]['Baseline Rural or Urban Tree']).toBe(
      'Urban tree'
    )
    expect(switched.post[0]).toMatchObject({
      'Retention Category': 'Enhanced',
      'Proposed Rural or Urban Tree': 'Rural tree',
      'Proposed Tree Size': 'Small',
      'Proposed Condition': 'Moderate'
    })
    const withoutSetting = ({ geom, ...row }) => {
      delete row['Proposed Rural or Urban Tree']
      return { ...row, geom: Buffer.from(geom).toString('hex') }
    }
    expect(switched.baseline).toEqual(plain.baseline)
    expect(switched.post.map(withoutSetting)).toEqual(
      plain.post.map(withoutSetting)
    )
    expect(plain.post[0]['Proposed Rural or Urban Tree']).toBe('Urban tree')
  })

  it('goes back to its baseline setting when, with no better condition, it is written as Retained', () => {
    const notBetter = generated('switched-not-better', [
      { ...TREE, proposedCondition: 'Poor', proposedRuralOrUrban: 'Rural' },
      { retention: 'Retained' }
    ])

    expect(notBetter.post[0]).toMatchObject({
      'Retention Category': 'Retained',
      'Proposed Condition': 'Poor',
      'Proposed Rural or Urban Tree': 'Urban tree'
    })
  })
})

describe('a tree recorded as lost and created again in a lower condition', () => {
  const TREE = { treeSize: 'Medium', treeType: 'Native', ruralOrUrban: 'Rural' }
  const TREES = [
    { retention: 'Lost', ...TREE, baselineCondition: 'Moderate' },
    {
      retention: 'Created',
      worsens: 'T001',
      ...TREE,
      proposedCondition: 'Poor',
      advanceYears: '30+',
      delayYears: '0'
    }
  ]

  it('stands on its point, linked to it, Category Existing, with its Habitat Ref and Baseline columns', () => {
    const file = path.join(dir, 'worsened.gpkg')
    generateBngServiceSynthetic(
      file,
      CENTRE,
      {
        numParcels: 1,
        numTrees: TREES.length,
        seed: 3,
        attributeOverrides: { trees: TREES }
      },
      { templateFeatures: false }
    )
    const db = new Database(file, { readonly: true })
    let lost
    let created
    try {
      lost = db.prepare('SELECT * FROM "Individual Trees Baseline"').get()
      created = db
        .prepare(
          `SELECT * FROM "Individual Trees Post-Intervention" WHERE "Habitat Ref" = 'T001'`
        )
        .get()
    } finally {
      db.close()
    }
    expect(created).toMatchObject({
      'Habitat Ref': 'T001',
      'Parent Ref': 'T001',
      parent_uuid: lost.feature_uuid,
      'Retention Category': 'Created',
      Category: 'Existing',
      'Baseline Tree Size': 'Medium',
      'Baseline Rural or Urban Tree': 'Rural tree',
      'Baseline Condition': 'Moderate',
      'Proposed Condition': 'Poor',
      'Habitat Created/Enhanced in advance/years': '30+'
    })
    for (const column of Object.keys(lost).filter((c) =>
      c.startsWith('Baseline ')
    )) {
      expect(created[column], column).toBe(lost[column])
    }
    expect(created.geom.equals(lost.geom)).toBe(true)
    expect(checkLineage(file)).toEqual([])
    expect(checkTemplateValues(file)).toEqual([])
  })

  // drawTree gives each tree its own size and setting by index, so an
  // unpinned row would otherwise be another size and setting from the tree it
  // is, which the service would not read as that tree.
  it('takes the size, type and setting of the tree it is when the row pins none', () => {
    const file = path.join(dir, 'worsened-unpinned.gpkg')
    generateBngServiceSynthetic(
      file,
      CENTRE,
      {
        numParcels: 1,
        numTrees: 2,
        seed: 3,
        attributeOverrides: {
          trees: [
            { retention: 'Lost' },
            {
              retention: 'Created',
              worsens: 'T001',
              proposedCondition: 'Poor',
              advanceYears: '30+',
              delayYears: '0'
            }
          ]
        }
      },
      { templateFeatures: false }
    )
    const db = new Database(file, { readonly: true })
    let lost
    let created
    try {
      lost = db.prepare('SELECT * FROM "Individual Trees Baseline"').get()
      created = db
        .prepare(
          `SELECT * FROM "Individual Trees Post-Intervention" WHERE "Habitat Ref" = 'T001'`
        )
        .get()
    } finally {
      db.close()
    }
    expect(created['Proposed Tree Size']).toBe(lost['Baseline Tree Size'])
    expect(created['Proposed Tree Type']).toBe(lost['Baseline Tree Type'])
    expect(created['Proposed Rural or Urban Tree']).toBe(
      lost['Baseline Rural or Urban Tree']
    )
  })
})
