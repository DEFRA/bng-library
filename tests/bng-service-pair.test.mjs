/**
 * How `pairedLayer` links a post-intervention feature to its baseline parent:
 * by ref and shape, then by shape, and for a hedgerow or watercourse that
 * lies on no baseline line, by ref alone. An area habitat outside every
 * parent, or a line whose ref names none, is still refused.
 */
import { describe, expect, it } from 'vitest'

import { pairedLayer } from '../src/bng-service/pair.mjs'
import { createChooser } from '../src/bng-service/random.mjs'

const options = {
  uuidFor: (layerKey, index) => `${layerKey}-${index}`,
  choose: createChooser(1)
}

const line = (coordinates) => ({ type: 'LineString', coordinates })
const square = (x, y, size) => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y]
    ]
  ]
})

const hedgerow = (ref, geometry, fields = {}) => ({
  ref,
  geometry,
  retention: null,
  baseline: { type: 'Native hedgerow', condition: 'Poor' },
  proposed: {
    type: 'Native hedgerow',
    condition: 'Good',
    significance: null
  },
  ...fields
})

const habitat = (ref, geometry, fields = {}) => ({
  ref,
  geometry,
  retention: null,
  baseline: {
    broad: 'Grassland',
    type: 'Modified grassland',
    condition: 'Poor'
  },
  proposed: {
    broad: 'Grassland',
    type: 'Modified grassland',
    condition: 'Moderate',
    significance: null
  },
  ...fields
})

const BASELINE_LINES = [
  hedgerow(
    'HG001',
    line([
      [0, 0],
      [100, 0]
    ])
  ),
  hedgerow(
    'HG002',
    line([
      [0, 50],
      [100, 50]
    ])
  )
]
// A line that lies on neither baseline line.
const OFF_EVERY_LINE = line([
  [100, 0],
  [100, 30],
  [60, 30]
])

const pairLines = (post) =>
  pairedLayer('hedgerows', BASELINE_LINES, post, options, 'Hedgerows')

describe('pairedLayer', () => {
  it('links a line off its baseline line to the parent its ref names', () => {
    const layer = pairLines([
      hedgerow('HG002b', OFF_EVERY_LINE, { retention: 'Enhanced' })
    ])
    expect(layer.postIntervention[0].parent.values['Habitat Ref']).toBe('HG002')
  })

  it('still links a line on a baseline line to that line over its ref', () => {
    const layer = pairLines([
      hedgerow(
        'HG002a',
        line([
          [10, 0],
          [40, 0]
        ]),
        { retention: 'Retained' }
      )
    ])
    expect(layer.postIntervention[0].parent.values['Habitat Ref']).toBe('HG001')
  })

  it('refuses a line off every baseline line whose ref names none', () => {
    expect(() =>
      pairLines([hedgerow('HG009', OFF_EVERY_LINE, { retention: 'Enhanced' })])
    ).toThrow(
      'Hedgerows HG009: no baseline feature holds this post-intervention feature'
    )
  })

  it('refuses an area habitat outside the parent its ref names', () => {
    expect(() =>
      pairedLayer(
        'habitats',
        [habitat('H001', square(0, 0, 10))],
        [habitat('H001a', square(50, 50, 5), { retention: 'Retained' })],
        options,
        'Area Habitats'
      )
    ).toThrow(
      'Area Habitats H001a: no baseline feature holds this post-intervention feature'
    )
  })
})
