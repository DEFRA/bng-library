/**
 * The flaws that move one of the default site's watercourses outside the red
 * line by a set distance (BMD-1109): the service lets a canal lie up to 10 m
 * outside it, a ditch 5 m and a culvert not at all, so each file sits on a
 * limit, just over it, or wholly outside and within it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  BNG_SERVICE_FLAWS,
  CATEGORY_CHANGE,
  STAGE_BASELINE,
  generateSyntheticGpkg,
  listFlaws,
  setMode
} from '../index.mjs'
import { pointInRing } from '../src/geometry.mjs'
import { wkbToGeoJSON } from '../src/gpkg-io/index.mjs'
import { lengthMetres } from '../src/measure/index.mjs'
import {
  extendOutside,
  extendUntypedOutside,
  moveWhollyOutside,
  nearestOnRing
} from '../src/bng-service/outside-redline.mjs'

const SEED = 1
const BASELINE = 'Watercourses Baseline'
const POST_INTERVENTION = 'Watercourses Post-Intervention'
const OUTSIDE_REDLINE = 'WATERCOURSES_OUTSIDE_REDLINE'
const DISTANCE_DIGITS = 6
const WHOLLY_OUTSIDE_LENGTH_M = 20

// Each flaw, the watercourse of the default site it moves, how far outside
// the red line it puts it, the stages that hold that watercourse, and what
// the service does with the file.
const EXTENDED = [
  {
    flaw: 'canal-outside-at-limit',
    ref: 'R006',
    type: 'Canals',
    metres: 10,
    stages: [BASELINE, POST_INTERVENTION],
    accepted: true
  },
  {
    flaw: 'canal-outside-over-limit',
    ref: 'R006',
    type: 'Canals',
    metres: 10.1,
    stages: [BASELINE, POST_INTERVENTION],
    accepted: false
  },
  {
    flaw: 'ditch-outside-at-limit',
    ref: 'R002',
    type: 'Ditches',
    metres: 5,
    stages: [BASELINE],
    accepted: true
  },
  {
    flaw: 'ditch-outside-over-limit',
    ref: 'R002',
    type: 'Ditches',
    metres: 5.1,
    stages: [BASELINE],
    accepted: false
  },
  {
    flaw: 'culvert-outside',
    ref: 'R001',
    type: 'Culvert',
    metres: 1,
    stages: [BASELINE, POST_INTERVENTION],
    accepted: false
  }
]
const WHOLLY_OUTSIDE = {
  flaw: 'ditch-wholly-outside-within-limit',
  ref: 'R002',
  metres: 2.5
}
const UNTYPED_FLAWS = [
  'untyped-watercourse-outside-at-limit',
  'untyped-watercourse-outside-over-limit'
]
const ALL_FLAWS = [...EXTENDED.map((c) => c.flaw), WHOLLY_OUTSIDE.flaw]

let dir
const files = {}

function generate(flaws) {
  const { buffer } = generateSyntheticGpkg({
    format: 'bng-service',
    flaws,
    seed: SEED
  })
  return buffer
}

beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-outside-redline-'))
  for (const flaw of [...ALL_FLAWS, 'default']) {
    files[flaw] = path.join(dir, `${flaw}.gpkg`)
    writeFileSync(files[flaw], generate(flaw === 'default' ? [] : [flaw]))
  }
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

function query(file, read) {
  const db = new Database(file, { readonly: true })
  try {
    return read(db)
  } finally {
    db.close()
  }
}

function redline(file) {
  const geometry = query(file, (db) =>
    wkbToGeoJSON(db.prepare('SELECT geom FROM "Red Line Boundary"').get().geom)
  )
  return geometry.type === 'MultiPolygon'
    ? geometry.coordinates[0][0]
    : geometry.coordinates[0]
}

/** A table's watercourses by Habitat Ref, each with its line's points. */
function watercourses(file, table) {
  const rows = query(file, (db) => db.prepare(`SELECT * FROM "${table}"`).all())
  return new Map(
    rows.map((row) => [
      row['Habitat Ref'],
      { ...row, points: wkbToGeoJSON(row.geom).coordinates }
    ])
  )
}

const outsidePoints = (points, ring) =>
  points.filter((point) => !pointInRing(point, ring))

describe.each(EXTENDED)(
  'the $flaw flaw',
  ({ flaw, ref, type, metres, stages, accepted }) => {
    it(`runs ${ref} on from its end to ${metres} m outside the red line`, () => {
      const ring = redline(files[flaw])
      for (const table of stages) {
        const row = watercourses(files[flaw], table).get(ref)
        const before = watercourses(files.default, table).get(ref)
        const typeColumn =
          table === BASELINE ? 'Baseline River Type' : 'Proposed River Type'

        expect(row[typeColumn]).toBe(type)
        expect(row.points.slice(0, -1)).toEqual(before.points)
        expect(outsidePoints(row.points, ring)).toEqual([row.points.at(-1)])
        expect(nearestOnRing(row.points.at(-1), ring).distance).toBeCloseTo(
          metres,
          DISTANCE_DIGITS
        )
        expect(row.Length).toBeCloseTo(
          lengthMetres({ type: 'LineString', coordinates: row.points }),
          DISTANCE_DIGITS
        )
      }
    })

    it('leaves every other watercourse where the default site draws it', () => {
      for (const table of [BASELINE, POST_INTERVENTION]) {
        const moved = watercourses(files[flaw], table)
        for (const [other, before] of watercourses(files.default, table)) {
          if (other !== ref) {
            expect(moved.get(other).points).toEqual(before.points)
          }
        }
      }
    })

    it(`records that the service ${accepted ? 'accepts' : 'refuses'} the file`, () => {
      const { errorCode, category } = BNG_SERVICE_FLAWS[flaw]

      expect(category).toBe(CATEGORY_CHANGE)
      if (accepted) {
        expect(errorCode).toMatch(/^\(accepted; a (canal|ditch) may lie up to/)
      } else {
        expect(errorCode).toBe(OUTSIDE_REDLINE)
      }
    })
  }
)

describe('the ditch-wholly-outside-within-limit flaw', () => {
  const { flaw, ref, metres } = WHOLLY_OUTSIDE

  it('redraws a ditch wholly outside the red line, 2.5 m out along it', () => {
    const ring = redline(files[flaw])
    const row = watercourses(files[flaw], BASELINE).get(ref)

    expect(row['Baseline River Type']).toBe('Ditches')
    expect(outsidePoints(row.points, ring)).toEqual(row.points)
    for (const point of row.points) {
      expect(nearestOnRing(point, ring).distance).toBeCloseTo(
        metres,
        DISTANCE_DIGITS
      )
    }
    expect(row.Length).toBeCloseTo(WHOLLY_OUTSIDE_LENGTH_M, DISTANCE_DIGITS)
  })

  it('moves a ditch with no post-intervention part, so no lineage is broken', () => {
    expect(watercourses(files[flaw], POST_INTERVENTION).has(ref)).toBe(false)
    expect(watercourses(files[flaw], POST_INTERVENTION)).toEqual(
      watercourses(files.default, POST_INTERVENTION)
    )
  })

  it('records that the service accepts the file', () => {
    expect(BNG_SERVICE_FLAWS[flaw].errorCode).toMatch(
      /^\(accepted; a ditch may lie up to 5 m outside the red line\)$/
    )
  })
})

// The service does not require a watercourse's type on upload: one without
// it is saved Incomplete, and allowed the most any type is, 10 m.
describe.each([
  ['untyped-watercourse-outside-at-limit', 10, true],
  ['untyped-watercourse-outside-over-limit', 10.1, false]
])('the %s flaw', (flaw, metres, accepted) => {
  const REF = 'R002'
  let file
  beforeAll(() => {
    file = path.join(dir, `${flaw}-baseline.gpkg`)
    const { buffer } = generateSyntheticGpkg({
      format: 'bng-service',
      flaws: [flaw],
      seed: SEED,
      stage: STAGE_BASELINE
    })
    writeFileSync(file, buffer)
  })

  it(`leaves ${REF} with no River Type and runs it on to ${metres} m outside the red line`, () => {
    const ring = redline(file)
    const row = watercourses(file, BASELINE).get(REF)
    const before = watercourses(files.default, BASELINE).get(REF)

    expect(row['Baseline River Type']).toBeNull()
    // As the template leaves a row whose River Type is emptied: the values
    // that depend on the type are blanked with it.
    expect(row['Baseline Distinctiveness']).toBeNull()
    expect(row['Baseline Condition']).toBeNull()
    expect(row['Baseline Encroachment into Watercourse']).toBeNull()
    expect(row['Baseline Encroachment into riparian zone']).toBeNull()
    expect(row['Baseline Strategic Significance']).toBe('Low')
    expect(before['Baseline Condition']).not.toBeNull()
    expect(row.points.slice(0, -1)).toEqual(before.points)
    expect(outsidePoints(row.points, ring)).toEqual([row.points.at(-1)])
    expect(nearestOnRing(row.points.at(-1), ring).distance).toBeCloseTo(
      metres,
      DISTANCE_DIGITS
    )
  })

  it('changes no other watercourse, and is written to a baseline-stage file', () => {
    const moved = watercourses(file, BASELINE)
    for (const [other, before] of watercourses(files.default, BASELINE)) {
      if (other !== REF) {
        expect(moved.get(other).points).toEqual(before.points)
        expect(moved.get(other)['Baseline River Type']).toBe(
          before['Baseline River Type']
        )
      }
    }
    expect(watercourses(file, POST_INTERVENTION).size).toBe(0)
  })

  it(`records that the service ${accepted ? 'accepts the file, Incomplete' : 'refuses the file'}`, () => {
    const { errorCode, category, baselineOnly } = BNG_SERVICE_FLAWS[flaw]

    expect(category).toBe(CATEGORY_CHANGE)
    expect(baselineOnly).toBe(true)
    expect(
      listFlaws({ format: 'bng-service' }).find((f) => f.name === flaw)
        .baselineOnly
    ).toBe(true)
    if (accepted) {
      expect(errorCode).toMatch(
        /^\(accepted; saved Incomplete for want of a type/
      )
    } else {
      expect(errorCode).toBe(OUTSIDE_REDLINE)
    }
  })
})

// The outcome an untyped flaw records holds only for a baseline upload: the
// service refuses a baseline with an Incomplete watercourse once a
// post-intervention file follows. So neither can be written with both stages,
// which is the default.
describe.each(UNTYPED_FLAWS)(
  'the %s flaw and a file holding both stages',
  (flaw) => {
    it('is refused when no stage is asked for', () => {
      expect(() =>
        generateSyntheticGpkg({
          format: 'bng-service',
          flaws: [flaw],
          seed: SEED
        })
      ).toThrow(/must be written with stage: 'baseline'/)
    })

    it('is refused when the post-intervention stage is asked for', () => {
      expect(() =>
        generateSyntheticGpkg({
          format: 'bng-service',
          flaws: [flaw],
          seed: SEED,
          stage: 'post-intervention'
        })
      ).toThrow(/must be written with stage: 'baseline'/)
    })
  }
)

describe('the flaws that are not baseline-only', () => {
  it('say so in the flaw list', () => {
    const listed = listFlaws({ format: 'bng-service' })
    const baselineOnly = listed.filter((f) => f.baselineOnly).map((f) => f.name)

    expect(baselineOnly.sort()).toEqual([...UNTYPED_FLAWS].sort())
  })

  it('give every entry of the flaw list a baselineOnly of true or false, in either format', () => {
    for (const format of ['bng-service', 'legacy']) {
      for (const flaw of listFlaws({ format })) {
        expect(typeof flaw.baselineOnly, `${format}: ${flaw.name}`).toBe(
          'boolean'
        )
      }
    }
  })
})

describe('a typed watercourse flaw and a baseline-stage file', () => {
  it('is refused, as the canal and the culvert are moved at both stages', () => {
    expect(() =>
      generateSyntheticGpkg({
        format: 'bng-service',
        flaws: ['canal-outside-at-limit'],
        seed: SEED,
        stage: STAGE_BASELINE
      })
    ).toThrow(/cannot be written to a baseline-only file/)
  })
})

describe('the flaws that move a watercourse outside the red line', () => {
  it('are listed for the BNG Service format', () => {
    const listed = listFlaws({ format: 'bng-service' }).map((f) => f.name)

    expect(listed).toEqual(
      expect.arrayContaining([...ALL_FLAWS, ...UNTYPED_FLAWS])
    )
  })

  it('cannot be combined, as each is a site-change flaw', () => {
    expect(() =>
      generate(['canal-outside-at-limit', 'ditch-outside-at-limit'])
    ).toThrow(/Only one site-change flaw at a time/)
  })
})

describe('a site that cannot hold the move', () => {
  const square = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
    [0, 0]
  ]
  const line = (coordinates) => ({ type: 'LineString', coordinates })
  const river = (type, coordinates) => ({
    geometry: line(coordinates),
    values: { 'Habitat Ref': 'R001', 'Baseline River Type': type }
  })
  const siteOf = (ring, baseline, postIntervention = []) => ({
    redline: { geometry: { type: 'Polygon', coordinates: [ring] } },
    layers: { rivers: { baseline, postIntervention } }
  })

  it('says so when the site has no watercourse of the type', () => {
    const site = siteOf(square, [
      river('Ditches', [
        [10, 50],
        [40, 50]
      ])
    ])

    expect(() => extendOutside(site, 'a-flaw', 'Canals', 10)).toThrow(
      /a-flaw found no baseline watercourse of type Canals to move on this site/
    )
  })

  it('says so when every ditch has a post-intervention part on another line', () => {
    const ditch = river('Ditches', [
      [10, 50],
      [40, 50]
    ])
    const part = {
      ...river('Ditches', [
        [10, 50],
        [25, 50]
      ]),
      parent: ditch
    }
    const site = siteOf(square, [ditch], [part])

    expect(() => moveWhollyOutside(site, 'a-flaw', 'Ditches', 2.5)).toThrow(
      /a-flaw found no baseline watercourse of type Ditches to move/
    )
  })

  it('redraws a post-intervention part that follows the whole ditch with it', () => {
    const ditch = river('Ditches', [
      [10, 50],
      [10, 90]
    ])
    const kept = {
      ...river('Ditches', [
        [10, 50],
        [10, 90]
      ]),
      parent: ditch
    }
    const site = siteOf(square, [ditch], [kept])

    moveWhollyOutside(site, 'a-flaw', 'Ditches', 2.5)

    // Along the top edge, which the red line draws from east to west.
    expect(ditch.geometry.coordinates).toEqual([
      [20, 102.5],
      [0, 102.5]
    ])
    expect(kept.geometry.coordinates).toEqual(ditch.geometry.coordinates)
    expect(kept.values.Length).toBeCloseTo(20, 6)
  })

  it('says so when the site has no watercourse to leave untyped', () => {
    expect(() =>
      extendUntypedOutside(siteOf(square, []), 'a-flaw', 10)
    ).toThrow(
      /a-flaw found no baseline watercourse to leave untyped on this site/
    )
  })

  it('leaves untyped the first watercourse with no post-intervention part', () => {
    const kept = river('Ditches', [
      [10, 50],
      [40, 50]
    ])
    const lost = river('Canals', [
      [50, 50],
      [90, 50]
    ])
    const site = siteOf(square, [kept, lost], [{ ...kept, parent: kept }])

    extendUntypedOutside(site, 'a-flaw', 10)

    expect(kept.values['Baseline River Type']).toBe('Ditches')
    expect(lost.values['Baseline River Type']).toBeNull()
    expect(lost.values['Baseline Distinctiveness']).toBeNull()
    expect(lost.values['Baseline Condition']).toBeNull()
    expect(lost.geometry.coordinates.at(-1)).toEqual([110, 50])
  })

  it('refuses a red line that turns back towards the point it moves', () => {
    // A notch 4 m wide: 10 m out from one side of it is back inside the site.
    const notched = [
      [0, 0],
      [48, 0],
      [48, 60],
      [52, 60],
      [52, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 0]
    ]
    const site = siteOf(notched, [
      river('Canals', [
        [20, 50],
        [47, 50]
      ])
    ])

    expect(() => extendOutside(site, 'a-flaw', 'Canals', 10)).toThrow(
      /a-flaw could not put a watercourse 10 m outside the red line/
    )
  })

  it('runs on a post-intervention part that ends where its parent does, and no other', () => {
    const parent = river('Canals', [
      [50, 50],
      [90, 50]
    ])
    const whole = {
      ...river('Canals', [
        [50, 50],
        [70, 60],
        [90, 50]
      ]),
      parent
    }
    const part = {
      ...river('Canals', [
        [50, 50],
        [70, 50]
      ]),
      parent
    }
    const site = siteOf(square, [parent], [whole, part])

    extendOutside(site, 'a-flaw', 'Canals', 10)

    expect(parent.geometry.coordinates.at(-1)).toEqual([110, 50])
    expect(whole.geometry.coordinates.at(-1)).toEqual([110, 50])
    expect(whole.values.Length).toBeCloseTo(lengthMetres(whole.geometry), 6)
    expect(part.geometry.coordinates).toEqual([
      [50, 50],
      [70, 50]
    ])
  })
})
