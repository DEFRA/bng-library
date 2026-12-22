/**
 * A metric workbook's vertical area habitats (green walls and intertidal
 * hard structures) reach the BNG Service file as lines on the Vertical Area
 * Habitats layers, taking no ground: the Metric leaves them out of the site
 * area. A created wall used to be cut from the lost ground like any created
 * habitat, so on a site whose created ground used all of it, as a correct
 * metric's does, the wall was left out of the file with only a warning.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  checkLineage,
  checkTemplateValues,
  generateBngServiceFromWorkbook,
  setMode
} from '../index.mjs'
import { wkbToGeoJSON } from '../src/gpkg-io/index.mjs'
import { pointInRing } from '../src/geometry.mjs'
import {
  buildVerticalRows,
  separateVerticalHabitats,
  wallLineInRing
} from '../src/bng-service/native/vertical-from-workbook.mjs'
import { rowsNotPlaced } from '../src/bng-service/native/site-from-workbook.mjs'

const CENTRE = [530000, 180000]
const LOW_SIGNIFICANCE =
  'Area/compensation not in local strategy/ no local strategy'
const FACADE = 'Facade-bound green wall'
const GROUND_BASED = 'Ground based green wall'

function baselineRow(ref, type, area, fate = {}, broad = 'Urban') {
  return {
    ref: String(ref),
    broad,
    type,
    fullName: `${broad} - ${type}`,
    area,
    distinctiveness: 'Low',
    condition: 'Poor',
    strategicSignificance: LOW_SIGNIFICANCE,
    irreplaceable: false,
    isIndividualTree: false,
    areaRetained: fate.retained ?? 0,
    areaEnhanced: fate.enhanced ?? 0,
    areaLost: fate.lost ?? area
  }
}

function createdRow(ref, type, area, broad = 'Urban') {
  return {
    ref: String(ref),
    broad,
    type,
    fullName: `${broad} - ${type}`,
    area,
    distinctiveness: 'Low',
    condition: 'Moderate',
    strategicSignificance: LOW_SIGNIFICANCE,
    advanceYears: 0,
    delayYears: 0,
    isIndividualTree: false
  }
}

function workbookOf({ baseline, created = [], enhancements = [] }) {
  return {
    siteInfo: { totalSiteAreaHa: null },
    version: '4.0',
    habitats: { baseline, created, enhancements },
    hedgerows: { baseline: [], created: [], enhancements: [] },
    watercourses: { baseline: [], created: [], enhancements: [] },
    trees: { baseline: [], created: [] },
    summary: { warnings: [], skipped: [] }
  }
}

// The bug report: the whole site is cleared and recreated as grassland, and
// two new green walls go up. Created ground equals lost ground, as the
// Metric asks; the walls are on top.
const BUG_REPORT = workbookOf({
  baseline: [baselineRow(1, 'Modified grassland', 2, {}, 'Grassland')],
  created: [
    createdRow(1, 'Other neutral grassland', 2, 'Grassland'),
    createdRow(2, FACADE, 0.25),
    createdRow(3, GROUND_BASED, 0.25)
  ]
})

let dir
beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-wb-vertical-'))
})
afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

let fileCount = 0
const nextPath = () => path.join(dir, `site-${(fileCount += 1)}.gpkg`)

function rows(file, table) {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare(`SELECT * FROM "${table}" ORDER BY fid`).all()
  } finally {
    db.close()
  }
}

const shape = (blob) => wkbToGeoJSON(blob)

describe('created green walls on a site whose created ground uses all the lost ground', () => {
  let file
  beforeAll(() => {
    file = nextPath()
    const result = generateBngServiceFromWorkbook(
      file,
      BUG_REPORT,
      'bug-report.xlsx',
      { centre: CENTRE, seed: 5 }
    )
    expect(result.success).toBe(true)
  })

  it('writes both walls, Created, with no parent and their typed Area', () => {
    expect(
      rows(file, 'Vertical Area Habitats Post-Intervention').map((r) => [
        r['Retention Category'],
        r['Proposed Habitat Type'],
        r.Area,
        r.parent_uuid
      ])
    ).toEqual([
      ['Created', FACADE, 0.25, null],
      ['Created', GROUND_BASED, 0.25, null]
    ])
    expect(rows(file, 'Vertical Area Habitats Baseline')).toEqual([])
  })

  it('draws each wall as a line inside the red line', () => {
    const [redline] = rows(file, 'Red Line Boundary')
    const ring = shape(redline.geom).coordinates[0]
    for (const wall of rows(file, 'Vertical Area Habitats Post-Intervention')) {
      const line = shape(wall.geom)
      expect(line.type).toBe('LineString')
      for (const point of line.coordinates) {
        expect(pointInRing(point, ring)).toBe(true)
      }
    }
  })

  it('takes no ground for them: the ground is the grassland the metric creates, and nothing else', () => {
    expect(
      rows(file, 'Area Habitats Post-Intervention').map((r) => [
        r['Proposed Habitat Type'],
        Number(r.Area.toFixed(6))
      ])
    ).toEqual([['Other neutral grassland', 2]])
  })

  it('is a file the template and its lineage check accept', () => {
    expect(checkLineage(file)).toEqual([])
    expect(checkTemplateValues(file)).toEqual([])
  })
})

describe('the baseline-stage file', () => {
  it('holds the baseline walls only', () => {
    const file = nextPath()
    generateBngServiceFromWorkbook(
      file,
      workbookOf({
        baseline: [
          baselineRow(1, 'Modified grassland', 1, {}, 'Grassland'),
          baselineRow(2, FACADE, 0.1, { retained: 0.1, lost: 0 })
        ],
        created: [createdRow(1, GROUND_BASED, 0.2)]
      }),
      'baseline-stage.xlsx',
      { centre: CENTRE, seed: 5, stage: 'baseline' }
    )
    expect(
      rows(file, 'Vertical Area Habitats Baseline').map((r) => [
        r['Habitat Ref'],
        r['Baseline Habitat Type'],
        r.Area
      ])
    ).toEqual([['V002', FACADE, 0.1]])
    expect(rows(file, 'Vertical Area Habitats Post-Intervention')).toEqual([])
    expect(
      rows(file, 'Area Habitats Baseline').map(
        (r) => r['Baseline Habitat Type']
      )
    ).toEqual(['Modified grassland'])
  })
})

describe('a row no shape can be drawn for', () => {
  it('fails the run, naming it, and writes no file', () => {
    const file = nextPath()
    // Nothing is lost, so the created grassland has no ground to stand on.
    const result = generateBngServiceFromWorkbook(
      file,
      workbookOf({
        baseline: [
          baselineRow(
            1,
            'Modified grassland',
            1,
            { retained: 1, lost: 0 },
            'Grassland'
          )
        ],
        created: [createdRow(1, 'Other neutral grassland', 0.5, 'Grassland')]
      }),
      'over-created.xlsx',
      { centre: CENTRE, seed: 5 }
    )
    expect(result.success).toBe(false)
    expect(result.missing).toEqual(['Area Habitats Post-Intervention H002'])
    expect(existsSync(file)).toBe(false)
  })
})

describe('an enhancement into a habitat its layer cannot hold', () => {
  const fails = (workbook, expected) => {
    const file = nextPath()
    const result = generateBngServiceFromWorkbook(
      file,
      workbook,
      'across-layers.xlsx',
      { centre: CENTRE, seed: 5 }
    )
    expect(result.success).toBe(false)
    expect(result.missing).toEqual(expected)
    expect(existsSync(file)).toBe(false)
  }

  it('fails the run on an area habitat enhanced into a green wall, naming it', () => {
    fails(
      workbookOf({
        baseline: [
          baselineRow(1, 'Developed land; sealed surface', 1, {
            enhanced: 1,
            lost: 0
          })
        ],
        enhancements: [
          {
            baselineRef: '1',
            proposedBroad: 'Urban',
            proposedType: FACADE,
            proposedCondition: 'Moderate'
          }
        ]
      }),
      [
        `Area Habitats Post-Intervention H001, enhanced into ${FACADE}, a vertical area habitat`
      ]
    )
  })

  it('fails the run on a green wall enhanced into an area habitat, naming it', () => {
    fails(
      workbookOf({
        baseline: [
          baselineRow(
            1,
            'Modified grassland',
            1,
            { retained: 1, lost: 0 },
            'Grassland'
          ),
          baselineRow(2, FACADE, 0.1, { enhanced: 0.1, lost: 0 })
        ],
        enhancements: [
          {
            baselineRef: '2',
            proposedBroad: 'Urban',
            proposedType: 'Vegetated garden',
            proposedCondition: 'Moderate'
          }
        ]
      }),
      [
        'Vertical Area Habitats Post-Intervention V002, enhanced into Vegetated garden, which is not a vertical area habitat'
      ]
    )
  })
})

describe('rowsNotPlaced', () => {
  // A drawn site with one row on each layer, every one with a shape.
  const LINE = [
    [0, 0],
    [1, 1]
  ]
  const drawn = (changes = {}) => ({
    baselineRows: {
      habitats: [{ ref: 'H001' }],
      hedgerows: [{ ref: 'HG001', baselineRef: '1', lengthM: 23000 }],
      rivers: [{ ref: 'R001', baselineRef: '1', lengthM: 120 }],
      trees: [{ ref: 'T001' }]
    },
    postRows: {
      hedgerows: [
        {
          ref: 'HG001',
          baselineRef: '1',
          retention: 'Retained',
          lengthM: 23000
        }
      ],
      rivers: [
        {
          ref: 'R002',
          baselineRef: null,
          retention: 'Created',
          lengthM: 3000500
        }
      ]
    },
    baseline: {
      // 1 ha
      ring: [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
        [0, 0]
      ],
      habitatCells: [[]],
      hedgeCoords: [LINE],
      hedgeCoordsByRef: new Map([['1', LINE]]),
      riverCoords: [LINE],
      riverCoordsByRef: new Map([['1', LINE]]),
      treeInstances: [{ subRef: 'T001', point: [0, 0] }],
      ...changes.baseline
    },
    post: {
      habitatRows: [
        {
          ref: 'H001',
          retention: 'Retained',
          proposed: { broad: 'Grassland', type: 'Modified grassland' }
        }
      ],
      habitatCells: [[]],
      hedgeCoords: [LINE],
      riverCoords: [LINE],
      treeInstances: [{ subRef: 'T001', point: [0, 0] }],
      ...changes.post
    },
    vertical: {
      rows: { baseline: [], post: [], notVerticalParts: [] },
      lines: { baseline: [], post: [] }
    }
  })

  it('names nothing when every row has a shape', () => {
    expect(rowsNotPlaced(drawn())).toEqual([])
  })

  it('names a hedgerow, watercourse or tree with no shape, in either stage', () => {
    expect(
      rowsNotPlaced(
        drawn({
          baseline: {
            hedgeCoords: [null],
            treeInstances: [{ subRef: 'T001-2', point: null }]
          },
          post: { riverCoords: [null] }
        })
      )
    ).toEqual([
      'Hedgerows Baseline HG001, 23 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km',
      'Individual Trees Baseline T001-2',
      'Watercourses Post-Intervention R002, 3,000.5 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km'
    ])
  })

  it('names a post-intervention line whose baseline line could not be placed', () => {
    expect(
      rowsNotPlaced(
        drawn({
          baseline: { hedgeCoords: [null], hedgeCoordsByRef: new Map() },
          post: { hedgeCoords: [null] }
        })
      )
    ).toEqual([
      'Hedgerows Baseline HG001, 23 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km',
      'Hedgerows Post-Intervention HG001, drawn from a baseline line that could not be placed'
    ])
  })
})

describe('separateVerticalHabitats', () => {
  it('takes the vertical area habitats and their enhancements out of the ground', () => {
    const workbook = workbookOf({
      baseline: [
        baselineRow(1, 'Modified grassland', 1, {}, 'Grassland'),
        baselineRow(2, FACADE, 0.1, { enhanced: 0.1, lost: 0 })
      ],
      created: [
        createdRow(1, 'Other neutral grassland', 1, 'Grassland'),
        createdRow(2, GROUND_BASED, 0.2)
      ],
      enhancements: [{ baselineRef: '2', proposedType: FACADE }]
    })
    const { workbook: ground, vertical } = separateVerticalHabitats(workbook)
    expect(ground.habitats.baseline.map((r) => r.ref)).toEqual(['1'])
    expect(ground.habitats.created.map((r) => r.ref)).toEqual(['1'])
    expect(ground.habitats.enhancements).toEqual([])
    expect(vertical.baseline.map((r) => r.ref)).toEqual(['2'])
    expect(vertical.created.map((r) => r.ref)).toEqual(['2'])
    expect(vertical.enhancements).toHaveLength(1)
    // The workbook it was given is left as it was.
    expect(workbook.habitats.baseline).toHaveLength(2)
  })

  it('knows all five habitats the Metric counts by vertical area', () => {
    const { vertical } = separateVerticalHabitats(
      workbookOf({
        baseline: [
          baselineRow(1, FACADE, 0.1),
          baselineRow(2, GROUND_BASED, 0.1),
          baselineRow(
            3,
            'Artificial hard structures',
            0.1,
            {},
            'Intertidal hard structures'
          ),
          baselineRow(
            4,
            'Artificial features of hard structures',
            0.1,
            {},
            'Intertidal hard structures'
          ),
          baselineRow(
            5,
            'Artificial hard structures with integrated greening of grey infrastructure (IGGI)',
            0.1,
            {},
            'Intertidal hard structures'
          ),
          baselineRow(6, 'Developed land; sealed surface', 0.1)
        ]
      })
    )
    expect(vertical.baseline.map((r) => r.ref)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5'
    ])
  })
})

describe('buildVerticalRows', () => {
  it('splits a structure into its retained and enhanced parts, on its own ref', () => {
    const { baseline, post } = buildVerticalRows({
      baseline: [
        baselineRow(4, FACADE, 0.3, {
          retained: 0.1,
          enhanced: 0.15,
          lost: 0.05
        })
      ],
      created: [],
      enhancements: [
        {
          baselineRef: '4',
          proposedBroad: 'Urban',
          proposedType: FACADE,
          proposedCondition: 'Moderate'
        }
      ]
    })
    expect(baseline.map((b) => [b.ref, b.area])).toEqual([['V004', 0.3]])
    expect(
      post.map((p) => [
        p.ref,
        p.retention,
        p.area,
        p.proposed.condition,
        p.parentIndex
      ])
    ).toEqual([
      ['V004a', 'Retained', 0.1, 'Poor', 0],
      ['V004b', 'Enhanced', 0.15, 'Moderate', 0]
    ])
  })

  it('gives a created structure a ref no baseline structure has, and no parent', () => {
    const { post } = buildVerticalRows({
      baseline: [baselineRow(1, FACADE, 0.1, { retained: 0.1, lost: 0 })],
      created: [createdRow(1, GROUND_BASED, 0.2), createdRow(2, FACADE, 0.1)],
      enhancements: []
    })
    expect(post.map((p) => [p.ref, p.retention, p.parentIndex])).toEqual([
      ['V001', 'Retained', 0],
      ['V002', 'Created', null],
      ['V003', 'Created', null]
    ])
  })

  it('sets apart a structure enhanced into a habitat that is not vertical, keeping its ref', () => {
    const { post, notVerticalParts, warnings } = buildVerticalRows({
      baseline: [
        baselineRow(1, FACADE, 0.2, { retained: 0.1, enhanced: 0.1, lost: 0 })
      ],
      created: [],
      enhancements: [
        {
          baselineRef: '1',
          proposedBroad: 'Urban',
          proposedType: 'Vegetated garden'
        }
      ]
    })
    expect(post.map((p) => [p.ref, p.retention])).toEqual([
      ['V001a', 'Retained']
    ])
    expect(notVerticalParts.map((p) => [p.ref, p.proposed.type])).toEqual([
      ['V001b', 'Vegetated garden']
    ])
    expect(warnings).toEqual([])
  })

  it('builds no post-intervention rows for the baseline stage', () => {
    const { baseline, post } = buildVerticalRows(
      {
        baseline: [baselineRow(1, FACADE, 0.1, { retained: 0.1, lost: 0 })],
        created: [createdRow(1, GROUND_BASED, 0.2)],
        enhancements: []
      },
      { postIntervention: false }
    )
    expect(baseline).toHaveLength(1)
    expect(post).toEqual([])
  })
})

describe('wallLineInRing', () => {
  const SQUARE = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
    [0, 0]
  ]

  it('shortens a line until it fits inside the ring', () => {
    // A 1 ha wall would be 60 m long; the ring is 20 m across.
    const line = wallLineInRing(SQUARE, 1)
    expect(line).not.toBeNull()
    for (const point of line) {
      expect(pointInRing(point, SQUARE)).toBe(true)
    }
  })
})
