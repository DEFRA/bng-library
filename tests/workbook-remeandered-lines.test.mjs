import { describe, expect, it } from 'vitest'
import { linestringLength } from '../src/geometry.mjs'
import { derivePostInterventionLinearCoords } from '../src/workbook/workbook-layers-lines.mjs'

// A 400 m square red line, and a straight 100 m baseline watercourse in it.
const RING = [
  [0, 0],
  [400, 0],
  [400, 400],
  [0, 400],
  [0, 0]
]
const BASELINE = [
  [100, 200],
  [200, 200]
]

const draw = (lengthM) => {
  const warnings = []
  const [coords] = derivePostInterventionLinearCoords(
    RING,
    new Map([['4', BASELINE]]),
    [
      {
        ref: 'R004',
        baselineRef: '4',
        retention: 'Enhanced',
        lengthM,
        remeandered: true
      }
    ],
    warnings
  )
  return { coords, warnings }
}

describe('a re-meandered watercourse drawn from its baseline line', () => {
  it('runs on past the line to its enhanced length, from the line itself', () => {
    const { coords, warnings } = draw(130)
    expect(coords.slice(0, 2)).toEqual(BASELINE)
    expect(Math.abs(linestringLength(coords) - 130)).toBeLessThanOrEqual(0.5)
    expect(warnings).toEqual([])
  })

  it('takes the line as it is, with no warning, when it overruns it by half a metre or less', () => {
    const { coords, warnings } = draw(100.4)
    expect(coords).toEqual(BASELINE)
    expect(warnings).toEqual([])
  })
})
