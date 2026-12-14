/**
 * How many times a batch file draws its settings before the batch gives up:
 * a flawed file up to ten times, keeping its flaw, an unflawed one once. The
 * generator is mocked so a test can make any draw fail.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest'

import { generateRandomBatch, setMode } from '../index.mjs'
import { generateSyntheticGpkg } from '../src/api.mjs'

vi.mock('../src/api.mjs', async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    generateSyntheticGpkg: vi.fn(original.generateSyntheticGpkg)
  }
})

// The bound the README and generateRandomBatch's JSDoc give.
const MAX_FLAWED_DRAWS = 10
const FLAWED = { count: 1, flawedCount: 1, format: 'legacy', seed: 7 }
const UNFLAWED = { count: 1, format: 'legacy', seed: 7 }
// A seed whose first draw for tree-count-not-whole has no trees.
const TREE_COUNT_REDRAW_SEED = 71

// Every call throws, each with its own message, so a test can tell which
// draw's error the batch raised.
function failEveryDraw() {
  let draws = 0
  generateSyntheticGpkg.mockImplementation(() => {
    draws += 1
    throw new Error(`draw ${draws} failed`)
  })
}

beforeAll(() => setMode('silent'))
afterAll(() => setMode('cli'))

describe('generateRandomBatch draws', () => {
  let original
  beforeAll(async () => {
    original = (await vi.importActual('../src/api.mjs')).generateSyntheticGpkg
  })
  beforeEach(() => {
    generateSyntheticGpkg.mockReset()
    generateSyntheticGpkg.mockImplementation(original)
  })

  it('gives up on a flawed file after ten draws, raising the last draw’s error', () => {
    failEveryDraw()

    expect(() => generateRandomBatch(FLAWED)).toThrow(
      `draw ${MAX_FLAWED_DRAWS} failed`
    )
    expect(generateSyntheticGpkg).toHaveBeenCalledTimes(MAX_FLAWED_DRAWS)
  })

  it('keeps a flawed file’s flaw on every draw, with new settings each time', () => {
    failEveryDraw()

    expect(() => generateRandomBatch(FLAWED)).toThrow()
    const calls = generateSyntheticGpkg.mock.calls.map(([options]) => options)
    expect(new Set(calls.map((o) => o.flaws[0])).size).toBe(1)
    expect(new Set(calls.map((o) => o.seed)).size).toBe(MAX_FLAWED_DRAWS)
  })

  it('gives up on an unflawed file after one draw, raising its error', () => {
    failEveryDraw()

    expect(() => generateRandomBatch(UNFLAWED)).toThrow('draw 1 failed')
    expect(generateSyntheticGpkg).toHaveBeenCalledTimes(1)
  })

  it('records the settings of the draw that succeeded', () => {
    const failing = 2
    let draws = 0
    generateSyntheticGpkg.mockImplementation((options) => {
      draws += 1
      if (draws <= failing) {
        throw new Error(`draw ${draws} failed`)
      }
      return original(options)
    })

    const { manifest } = generateRandomBatch(FLAWED)

    expect(generateSyntheticGpkg).toHaveBeenCalledTimes(failing + 1)
    const succeeded = generateSyntheticGpkg.mock.calls[failing][0]
    expect(manifest.files[0].seed).toBe(succeeded.seed)
    expect(manifest.files[0].flaws).toEqual(succeeded.flaws)
  })

  // The generator itself refuses a tree-count flaw with no trees; the file
  // draws again, and the manifest records the draw with trees.
  it('draws again when a tree-count flaw first draws no trees', () => {
    const { manifest } = generateRandomBatch({
      count: 1,
      flawedCount: 1,
      flawChoices: ['tree-count-not-whole'],
      format: 'legacy',
      seed: TREE_COUNT_REDRAW_SEED
    })
    const drawn = generateSyntheticGpkg.mock.calls.map(([o]) => o.numTrees)

    expect(drawn).toHaveLength(2)
    expect(drawn[0]).toBe(0)
    expect(drawn[1]).toBeGreaterThan(0)
    expect(manifest.files[0].numTrees).toBe(drawn[1])
  })
})
