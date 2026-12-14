import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CATEGORY_ATTRIBUTE,
  FLAWS,
  FlawSelectionError,
  generateSyntheticGpkg,
  resolveFlawSelection
} from '../index.mjs'
import { polygonArea } from '../src/geometry.mjs'
import {
  NO_SPECIFIC_ERROR,
  SAVED_INCOMPLETE_TIMING_CLEARED
} from '../src/synthetic/flaws.mjs'
import {
  BAD_REDLINE_HALF,
  TINY_GAP_DEPTH_M,
  TINY_GAP_WIDTH_M
} from '../src/synthetic/synthetic-constants.mjs'

describe('resolveFlawSelection — happy paths', () => {
  it('returns empty buckets when nothing is requested', () => {
    const sel = resolveFlawSelection({ bad: false, flaws: [] })
    expect(sel.geometricFlawNames).toEqual([])
    expect(sel.emptyFlawNames).toEqual([])
    expect(sel.attributeFlawNames).toEqual([])
    expect(sel.emptyLayers.size).toBe(0)
    expect(sel.attributeOverrides).toEqual({})
  })

  it('routes a geometric flaw to the geometric bucket only', () => {
    const sel = resolveFlawSelection({ bad: false, flaws: ['bowtie-parcel'] })
    expect(sel.geometricFlawNames).toEqual(['bowtie-parcel'])
    expect(sel.emptyFlawNames).toEqual([])
    expect(sel.attributeFlawNames).toEqual([])
  })

  it('routes an empty-layer flaw and resolves the target layer key', () => {
    const sel = resolveFlawSelection({ bad: false, flaws: ['no-habitats'] })
    expect(sel.emptyFlawNames).toEqual(['no-habitats'])
    expect([...sel.emptyLayers]).toEqual(['habitats'])
    expect(sel.geometricFlawNames).toEqual([])
    expect(sel.attributeFlawNames).toEqual([])
  })

  it('routes an attribute-override flaw and builds a per-layer override map', () => {
    const sel = resolveFlawSelection({
      bad: false,
      flaws: ['distinctiveness-out-of-scope']
    })
    expect(sel.attributeFlawNames).toEqual(['distinctiveness-out-of-scope'])
    expect(Object.keys(sel.attributeOverrides)).toEqual(['habitats'])
    expect(sel.attributeOverrides.habitats).toHaveLength(2)
    // Override row data carries retention explicitly — generator just applies
    // fields, no hidden "force Retained" rule.
    expect(sel.attributeOverrides.habitats[0]).toMatchObject({
      habitatFullName: expect.any(String),
      retention: 'Retained'
    })
  })

  it('routes the duplicate-habitat-ref flaw and pins the same ref on two rows', () => {
    const sel = resolveFlawSelection({
      bad: false,
      flaws: ['duplicate-habitat-ref']
    })
    expect(sel.attributeFlawNames).toEqual(['duplicate-habitat-ref'])
    expect(Object.keys(sel.attributeOverrides)).toEqual(['habitats'])
    expect(sel.attributeOverrides.habitats).toHaveLength(2)
    const refs = sel.attributeOverrides.habitats.map((r) => r.parcelRef)
    expect(refs[0]).toBeTruthy()
    expect(refs[0]).toBe(refs[1])
  })

  it('marks the duplicate-habitat-ref flaw as accepted, since habitats may share a ref (BMD-1058)', () => {
    expect(FLAWS['duplicate-habitat-ref'].errorCode).toBe(NO_SPECIFIC_ERROR)
  })

  it.each([
    ['missing-habitat-ref', 'HABITAT_REF_MISSING', '   '],
    [
      'habitat-ref-invalid-characters',
      'HABITAT_REF_INVALID_CHARACTERS',
      'H\uFFFD01'
    ]
  ])(
    'routes the %s flaw to %s by pinning the Parcel Ref on one row',
    (name, errorCode, parcelRef) => {
      const sel = resolveFlawSelection({ bad: false, flaws: [name] })
      expect(sel.attributeFlawNames).toEqual([name])
      expect(sel.attributeOverrides.habitats).toEqual([{ parcelRef }])
      expect(FLAWS[name].errorCode).toBe(errorCode)
    }
  )

  it('routes the advance-delay-both-set flaw and pins both years on a created row', () => {
    const sel = resolveFlawSelection({
      bad: false,
      flaws: ['advance-delay-both-set']
    })
    expect(sel.attributeFlawNames).toEqual(['advance-delay-both-set'])
    expect(FLAWS['advance-delay-both-set'].errorCode).toBe(
      SAVED_INCOMPLETE_TIMING_CLEARED
    )
    expect(Object.keys(sel.attributeOverrides)).toEqual(['habitats'])
    expect(sel.attributeOverrides.habitats).toHaveLength(1)
    const row = sel.attributeOverrides.habitats[0]
    expect(row.retention).toBe('Created')
    expect(Number(row.advanceYears)).toBeGreaterThan(0)
    expect(Number(row.delayYears)).toBeGreaterThan(0)
  })

  it('routes the tree-count-not-whole flaw and pins a fractional count on a tree', () => {
    const sel = resolveFlawSelection({
      bad: false,
      flaws: ['tree-count-not-whole']
    })
    expect(sel.attributeFlawNames).toEqual(['tree-count-not-whole'])
    expect(Object.keys(sel.attributeOverrides)).toEqual(['trees'])
    expect(sel.attributeOverrides.trees).toHaveLength(1)
    const { count } = sel.attributeOverrides.trees[0]
    expect(Number.isFinite(count)).toBe(true)
    expect(Number.isInteger(count)).toBe(false)
  })

  it('allows attribute + empty flaws when they target different layers', () => {
    const sel = resolveFlawSelection({
      bad: false,
      flaws: ['distinctiveness-out-of-scope', 'no-hedgerows']
    })
    expect(sel.attributeFlawNames).toEqual(['distinctiveness-out-of-scope'])
    expect(sel.emptyFlawNames).toEqual(['no-hedgerows'])
    expect(Object.keys(sel.attributeOverrides)).toEqual(['habitats'])
    expect([...sel.emptyLayers]).toEqual(['hedgerows'])
  })

  it('expands --bad into the geometric default set', () => {
    const sel = resolveFlawSelection({ bad: true, flaws: [] })
    expect(sel.geometricFlawNames.length).toBeGreaterThan(0)
    expect(sel.emptyFlawNames).toEqual([])
    expect(sel.attributeFlawNames).toEqual([])
    // parcel-too-small composes with the other parcel flaws, so --bad includes it
    expect(sel.geometricFlawNames).toContain('parcel-too-small')
    // Standalone flaws are excluded
    expect(sel.geometricFlawNames).not.toContain('redline-not-in-england')
    expect(sel.geometricFlawNames).not.toContain('tiny-gap')
    // Non-geometric flaws are excluded
    expect(sel.geometricFlawNames).not.toContain('no-habitats')
    expect(sel.geometricFlawNames).not.toContain('distinctiveness-out-of-scope')
  })
})

describe('tiny-gap flaw', () => {
  it('routes to the geometric bucket', () => {
    const sel = resolveFlawSelection({ bad: false, flaws: ['tiny-gap'] })
    expect(sel.geometricFlawNames).toEqual(['tiny-gap'])
    expect(sel.emptyFlawNames).toEqual([])
    expect(sel.attributeFlawNames).toEqual([])
  })

  it('replaces any seeded parcels and tiles the redline bar a sub-tolerance gap', () => {
    const seededParcel = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0]
    ]
    const state = { cx: 530000, cy: 180000, parcels: [seededParcel] }
    FLAWS['tiny-gap'].apply(state)
    expect(state.parcels).not.toContain(seededParcel)
    expect(state.parcels).toHaveLength(2)

    const redlineArea = (2 * BAD_REDLINE_HALF) ** 2
    const covered = state.parcels.reduce(
      (sum, ring) => sum + Math.abs(polygonArea(ring)),
      0
    )
    const gap = redlineArea - covered
    expect(gap).toBeCloseTo(TINY_GAP_WIDTH_M * TINY_GAP_DEPTH_M, 3)
    // Under the backend's 0.5 m² area-sum tolerance, so the file is accepted.
    expect(gap).toBeGreaterThan(0)
    expect(gap).toBeLessThan(0.5)
  })
})

describe('resolveFlawSelection — conflicts', () => {
  function expectConflict(input, messageFragment) {
    expect(() => resolveFlawSelection(input)).toThrow(FlawSelectionError)
    try {
      resolveFlawSelection(input)
    } catch (err) {
      expect(err.message).toContain(messageFragment)
    }
  }

  it('rejects empty-layer + geometric flaws', () => {
    expectConflict(
      { bad: false, flaws: ['no-habitats', 'bowtie-parcel'] },
      'empty-layer flaws'
    )
  })

  it('rejects attribute-override + geometric flaws', () => {
    expectConflict(
      { bad: false, flaws: ['distinctiveness-out-of-scope', 'bowtie-parcel'] },
      'attribute-override flaws'
    )
  })

  it('rejects --bad combined with an empty-layer flaw', () => {
    expectConflict(
      { bad: true, flaws: ['no-habitats'] },
      '--bad cannot be combined with empty-layer'
    )
  })

  it('rejects --bad combined with an attribute-override flaw', () => {
    expectConflict(
      { bad: true, flaws: ['distinctiveness-out-of-scope'] },
      '--bad cannot be combined with attribute-override'
    )
  })

  it('rejects an attribute override on a layer that an empty-layer flaw clears', () => {
    expectConflict(
      { bad: false, flaws: ['distinctiveness-out-of-scope', 'no-habitats'] },
      'overrides rows in the "habitats" layer'
    )
  })

  it('rejects a standalone flaw combined with others', () => {
    expectConflict(
      { bad: false, flaws: ['redline-not-in-england', 'bowtie-parcel'] },
      'is standalone'
    )
  })

  // No shipped flaw declares conflictsWith any more, so the pair is registered
  // here to keep the mechanism itself covered.
  it('rejects pairwise-conflicting geometric flaws', () => {
    const TEST_FLAW = '__test_conflicts_with_bowtie'
    FLAWS[TEST_FLAW] = {
      description: 'test-only flaw that conflicts with bowtie-parcel',
      errorCode: 'TEST',
      conflictsWith: ['bowtie-parcel'],
      apply() {}
    }
    try {
      expectConflict(
        { bad: false, flaws: [TEST_FLAW, 'bowtie-parcel'] },
        'conflict and cannot be combined'
      )
    } finally {
      delete FLAWS[TEST_FLAW]
    }
  })

  it('rejects unknown flaw names', () => {
    expectConflict({ bad: false, flaws: ['nope'] }, 'Unknown flaw: nope')
  })

  it('rejects an attribute-override flaw whose habitatFullName is not in HABITATS', () => {
    const TEST_FLAW = '__test_bad_full_name'
    FLAWS[TEST_FLAW] = {
      description: 'test-only flaw with an unknown habitatFullName',
      errorCode: 'TEST',
      category: CATEGORY_ATTRIBUTE,
      attributeOverride: {
        layer: 'habitats',
        perRow: [
          { habitatFullName: 'Nonsense - Not real', retention: 'Retained' }
        ]
      }
    }
    try {
      expectConflict(
        { bad: false, flaws: [TEST_FLAW] },
        'unknown habitatFullName "Nonsense - Not real"'
      )
    } finally {
      delete FLAWS[TEST_FLAW]
    }
  })
})

describe('resolveFlawSelection — parcel sufficiency', () => {
  let logSpy

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
  })

  function loggedText() {
    return logSpy.mock.calls.flat().join(' ')
  }

  it('warns when numParcels is smaller than the override row count', () => {
    resolveFlawSelection({
      bad: false,
      flaws: ['distinctiveness-out-of-scope'],
      numParcels: 1
    })
    const out = loggedText()
    expect(out).toContain('"distinctiveness-out-of-scope"')
    expect(out).toContain('pins 2 rows')
    expect(out).toContain('only 1 parcels requested')
  })

  it('does not warn when numParcels is at least the override row count', () => {
    resolveFlawSelection({
      bad: false,
      flaws: ['distinctiveness-out-of-scope'],
      numParcels: 5
    })
    expect(loggedText()).not.toContain('silently skipped')
  })

  it('refuses a tree-count flaw with no trees, as it would be written without it', () => {
    expect(() =>
      resolveFlawSelection({
        bad: false,
        flaws: ['tree-count-not-whole'],
        numParcels: 5,
        numTrees: 0
      })
    ).toThrow(/sets a value on a tree, but no trees were requested/)
  })

  it('refuses a single legacy file with a tree-count flaw and no trees', () => {
    expect(() =>
      generateSyntheticGpkg({
        format: 'legacy',
        numParcels: 5,
        numTrees: 0,
        flaws: ['tree-count-not-whole']
      })
    ).toThrow(FlawSelectionError)
  })

  it('takes a tree-count flaw with a tree, or with the tree count left to the parcels', () => {
    for (const numTrees of [1, undefined]) {
      expect(() =>
        resolveFlawSelection({
          bad: false,
          flaws: ['tree-count-not-whole'],
          numParcels: 5,
          numTrees
        })
      ).not.toThrow()
    }
  })

  it('does not warn when numParcels is omitted (back-compat for tests/scripts)', () => {
    resolveFlawSelection({
      bad: false,
      flaws: ['distinctiveness-out-of-scope']
    })
    expect(loggedText()).not.toContain('silently skipped')
  })
})
