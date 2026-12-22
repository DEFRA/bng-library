import { describe, expect, it } from 'vitest'

import { clearSeed, pointInRing, setSeed } from '../src/geometry.mjs'
import { lengthMetres } from '../src/measure/index.mjs'
import {
  formatLength,
  formatSiteArea,
  linesNotDrawn
} from '../src/workbook/linear-not-drawn.mjs'
import {
  generateBaselineHedgerowGeometry,
  maxLineLengthM,
  serpentineLinestring
} from '../src/workbook/workbook-layers-lines.mjs'
import { redLineRingFromArea } from '../src/workbook/workbook-layers-shared.mjs'

const LINE = [
  [0, 0],
  [1, 1]
]

describe('formatLength', () => {
  it('gives a length of a kilometre or more in km', () => {
    expect(formatLength(1000)).toBe('1 km')
    expect(formatLength(23000)).toBe('23 km')
    expect(formatLength(3012345.6)).toBe('3,012.346 km')
  })

  it('gives a shorter length in metres', () => {
    expect(formatLength(674.437)).toBe('674.4 m')
    expect(formatLength(5)).toBe('5 m')
  })
})

describe('formatSiteArea', () => {
  it('gives the area in hectares', () => {
    expect(formatSiteArea(10000)).toBe('1 ha')
    expect(formatSiteArea(2500)).toBe('0.25 ha')
    expect(formatSiteArea(508266)).toBe('50.8266 ha')
  })
})

describe('linesNotDrawn', () => {
  const rows = [
    { ref: 'HG001', baselineRef: '1', lengthM: 100 },
    { ref: 'HG002', baselineRef: '2', lengthM: 23000 },
    { ref: 'HG003', baselineRef: '3', lengthM: 0 }
  ]

  it('names nothing when every row has a line', () => {
    expect(
      linesNotDrawn({
        rows,
        coords: [LINE, LINE, LINE],
        label: 'Hedgerows Baseline',
        siteAreaM2: 10000
      })
    ).toEqual([])
  })

  it('names each row with no line, with its length and the site area', () => {
    expect(
      linesNotDrawn({
        rows,
        coords: [LINE, null, null],
        label: 'Hedgerows Baseline',
        siteAreaM2: 10000
      })
    ).toEqual([
      'Hedgerows Baseline HG002, 23 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km',
      'Hedgerows Baseline HG003, with no length'
    ])
  })

  it('says a post-intervention row had no baseline line to be drawn from', () => {
    expect(
      linesNotDrawn({
        rows: [
          { ref: 'R001', baselineRef: '1', retention: 'Retained', lengthM: 50 },
          {
            ref: 'R002',
            baselineRef: null,
            retention: 'Created',
            lengthM: 12000
          }
        ],
        coords: [null, null],
        label: 'Watercourses Post-Intervention',
        siteAreaM2: 10000,
        baselineCoordsByRef: new Map()
      })
    ).toEqual([
      'Watercourses Post-Intervention R001, drawn from a baseline line that could not be placed',
      'Watercourses Post-Intervention R002, 12 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km'
    ])
  })
})

describe('linesNotDrawn, when a row is not too long', () => {
  it('names a row that fits but got no line, giving no reason', () => {
    expect(
      linesNotDrawn({
        rows: [{ ref: 'HG001', baselineRef: '1', lengthM: 50 }],
        coords: [null],
        label: 'Hedgerows Baseline',
        siteAreaM2: 10000
      })
    ).toEqual(['Hedgerows Baseline HG001'])
  })

  it('says a kept row that names no baseline has nothing to be drawn from', () => {
    expect(
      linesNotDrawn({
        rows: [
          {
            ref: 'HG002',
            baselineRef: null,
            retention: 'Retained',
            lengthM: 50
          }
        ],
        coords: [null],
        label: 'Hedgerows Post-Intervention',
        siteAreaM2: 10000,
        baselineCoordsByRef: new Map()
      })
    ).toEqual([
      'Hedgerows Post-Intervention HG002, which names no baseline line to be drawn from'
    ])
  })

  it('calls a line exactly at the limit not too long', () => {
    expect(
      linesNotDrawn({
        rows: [{ ref: 'R001', baselineRef: '1', lengthM: 10000 }],
        coords: [null],
        label: 'Watercourses Baseline',
        siteAreaM2: 10000
      })
    ).toEqual(['Watercourses Baseline R001'])
  })

  it('leaves out rows with no length when asked', () => {
    expect(
      linesNotDrawn({
        rows: [
          { ref: 'HG001', baselineRef: '1', lengthM: 0 },
          { ref: 'HG002', baselineRef: '2', lengthM: 23000 }
        ],
        coords: [null, null],
        label: 'Hedgerows Baseline',
        siteAreaM2: 10000,
        includeLengthless: false
      })
    ).toEqual([
      'Hedgerows Baseline HG002, 23 km long, too long to fit inside the 1 ha site, which holds a line of at most 10 km'
    ])
  })
})

describe('maxLineLengthM', () => {
  it('allows 10 km of line a hectare', () => {
    expect(maxLineLengthM(10000)).toBe(10000)
    expect(maxLineLengthM(2500)).toBe(2500)
  })
})

// Whether a line fits is a rule of the red line's area, so it is the same on
// every run, and a line within it is always placed, at its exact length,
// inside the red line, however the random red line and draws fall
// (BMD-1281).
describe('drawing a line in a 1 ha site, on every seed', () => {
  const SEEDS = Array.from({ length: 25 }, (_, i) => i + 1)
  const draw = (seed, lengthM) => {
    setSeed(seed)
    try {
      const ring = redLineRingFromArea(450000, 200000, 10000)
      const { coordsList } = generateBaselineHedgerowGeometry(ring, [
        { baselineRef: '1', lengthM }
      ])
      return { ring, line: coordsList[0] }
    } finally {
      clearSeed()
    }
  }

  it.each([100, 5000, 9000, 9999, 10000])(
    'places a %d m line, inside the red line, at its length',
    (lengthM) => {
      for (const seed of SEEDS) {
        const { ring, line } = draw(seed, lengthM)
        expect(line, `seed ${seed}`).not.toBeNull()
        expect(
          lengthMetres({ type: 'LineString', coordinates: line })
        ).toBeCloseTo(lengthM, 6)
        for (const point of line) {
          expect(pointInRing(point, ring), `seed ${seed}`).toBe(true)
        }
      }
    }
  )

  it.each([10011, 23000, 3000000])('never places a %d m line', (lengthM) => {
    for (const seed of SEEDS) {
      expect(draw(seed, lengthM).line, `seed ${seed}`).toBeNull()
    }
  })
})

// The last resort when the random walk and fold both fail: it must place any
// line within the limit, whatever the red line's shape.
describe('serpentineLinestring', () => {
  const square = [
    [450000, 200000],
    [450100, 200000],
    [450100, 200100],
    [450000, 200100],
    [450000, 200000]
  ]
  // 1 ha, 1 km long and 10 m wide.
  const sliver = [
    [450000, 200000],
    [451000, 200000],
    [451000, 200010],
    [450000, 200010]
  ]
  const tilted = [
    [450000, 200000],
    [450080, 200030],
    [450120, 200110],
    [450020, 200090]
  ]

  it.each([
    ['a square', square, [10, 500, 9000, 10000]],
    ['a sliver', sliver, [10, 1500, 10000]],
    ['a tilted quadrilateral', tilted, [10, 2000, 5800]]
  ])('lays a line inside %s at its exact length', (_, ring, lengths) => {
    for (const lengthM of lengths) {
      const line = serpentineLinestring(ring, lengthM)
      expect(line, `${lengthM} m`).not.toBeNull()
      expect(
        lengthMetres({ type: 'LineString', coordinates: line })
      ).toBeCloseTo(lengthM, 6)
      for (const point of line) {
        expect(pointInRing(point, ring), `${lengthM} m`).toBe(true)
      }
    }
  })

  it('takes no random draw: the same line every time', () => {
    expect(serpentineLinestring(square, 9000)).toEqual(
      serpentineLinestring(square, 9000)
    )
  })
})
