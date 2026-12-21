import { describe, expect, it } from 'vitest'
import { buildBaselineRows, buildPostInterventionRows } from '../index.mjs'

// In-memory workbook shape that mirrors what readMetricWorkbook() returns.
// Tests fill in only the layers they care about; the rest stay empty so the
// row builder never trips over an undefined `.baseline` / `.created` array.
function wb(parts = {}) {
  return {
    habitats: {
      baseline: [],
      created: [],
      enhancements: [],
      ...parts.habitats
    },
    hedgerows: {
      baseline: [],
      created: [],
      enhancements: [],
      ...parts.hedgerows
    },
    watercourses: {
      baseline: [],
      created: [],
      enhancements: [],
      ...parts.watercourses
    },
    trees: { baseline: [], created: [], ...parts.trees }
  }
}

// Minimal habitat baseline row. Defaults to fully-retained so callers only
// override the fate columns they're exercising.
function habBaseline(overrides = {}) {
  return {
    ref: 1,
    broad: 'Grassland',
    type: 'Modified grassland',
    distinctiveness: 'Low',
    condition: 'Moderate',
    strategicSignificance: 'Low',
    area: 1,
    areaRetained: 1,
    areaEnhanced: 0,
    areaLost: 0,
    ...overrides
  }
}

function habCreated(overrides = {}) {
  return {
    ref: 1,
    broad: 'Woodland and forest',
    type: 'Other woodland; broadleaved',
    distinctiveness: 'Medium',
    condition: 'Good',
    strategicSignificance: 'Low',
    area: 0.5,
    advanceYears: 0,
    delayYears: 0,
    ...overrides
  }
}

function hedgeBaseline(overrides = {}) {
  return {
    ref: 1,
    type: 'Native species-rich hedgerow',
    distinctiveness: 'High',
    condition: 'Moderate',
    strategicSignificance: 'Low',
    lengthM: 100,
    lengthRetainedM: 100,
    lengthEnhancedM: 0,
    lengthLostM: 0,
    ...overrides
  }
}

describe('buildPostInterventionRows — habitats', () => {
  it('fully-retained baseline yields a single unsuffixed row', () => {
    const { habitats } = buildPostInterventionRows(
      wb({ habitats: { baseline: [habBaseline()] } })
    )
    expect(habitats).toHaveLength(1)
    expect(habitats[0]).toMatchObject({
      ref: 'H001',
      retention: 'Retained',
      area: 1,
      baselineRef: '1'
    })
    expect(habitats[0].baseline).not.toBeNull()
    expect(habitats[0].proposed.broad).toBe('Grassland')
  })

  it('retained+enhanced split yields H001a (Retained) + H001b (Enhanced) pulling proposed from A-3', () => {
    const baseline = habBaseline({
      area: 1,
      areaRetained: 0.4,
      areaEnhanced: 0.6,
      areaLost: 0
    })
    const enhancement = {
      baselineRef: 1,
      proposedBroad: 'Woodland and forest',
      proposedType: 'Other woodland; broadleaved',
      proposedDistinctiveness: 'Medium',
      proposedCondition: 'Good',
      proposedStrategicSignificance: 'High',
      advanceYears: 2,
      delayYears: 1
    }
    const { habitats } = buildPostInterventionRows(
      wb({ habitats: { baseline: [baseline], enhancements: [enhancement] } })
    )
    expect(habitats.map((h) => [h.ref, h.retention, h.area])).toEqual([
      ['H001a', 'Retained', 0.4],
      ['H001b', 'Enhanced', 0.6]
    ])
    expect(habitats[1].proposed).toMatchObject({
      broad: 'Woodland and forest',
      type: 'Other woodland; broadleaved',
      condition: 'Good',
      advanceYears: 2,
      delayYears: 1
    })
  })

  it("fully-lost baseline with matching created yields one Created row that inlines the lost parcel's baseline shape", () => {
    const baseline = habBaseline({
      area: 1,
      areaRetained: 0,
      areaEnhanced: 0,
      areaLost: 1
    })
    const created = habCreated({ area: 0.9 })
    const { habitats } = buildPostInterventionRows(
      wb({ habitats: { baseline: [baseline], created: [created] } })
    )
    expect(habitats).toHaveLength(1)
    expect(habitats[0]).toMatchObject({
      ref: 'H001',
      retention: 'Created',
      baselineRef: '1',
      area: 0.9
    })
    // Baseline columns carry the lost parcel's attributes (Modified grassland)
    // — needed so the row is self-contained for downstream calculators that
    // don't join back to the baseline table.
    expect(habitats[0].baseline).toMatchObject({
      broad: 'Grassland',
      type: 'Modified grassland'
    })
    expect(habitats[0].proposed).toMatchObject({
      broad: 'Woodland and forest',
      type: 'Other woodland; broadleaved'
    })
  })

  it('unassigned created gets a fresh ref and a self-similar baseline shape', () => {
    // Three baselines, none with lost area, plus one created that has nowhere
    // to attach → fresh ref H004 (1-based, after the three baselines).
    const baselines = [1, 2, 3].map((ref) => habBaseline({ ref }))
    const created = habCreated({ ref: 99, area: 0.2 })
    const { habitats } = buildPostInterventionRows(
      wb({ habitats: { baseline: baselines, created: [created] } })
    )
    const createdRow = habitats.find((h) => h.baselineRef === null)
    expect(createdRow).toMatchObject({
      ref: 'H004',
      baselineRef: null,
      retention: 'Created',
      area: 0.2
    })
    // Self-similar baseline shape: copies the created's habitat data so the
    // row is self-contained for downstream calculators.
    expect(createdRow.baseline).toMatchObject({
      broad: 'Woodland and forest',
      type: 'Other woodland; broadleaved'
    })
  })

  it('emits no retained slice when areaRetained is 0 (suffix scheme only applies when >1 slice survives)', () => {
    const baseline = habBaseline({
      area: 1,
      areaRetained: 0,
      areaEnhanced: 1,
      areaLost: 0
    })
    const { habitats } = buildPostInterventionRows(
      wb({
        habitats: {
          baseline: [baseline],
          enhancements: [{ baselineRef: 1, proposedCondition: 'Good' }]
        }
      })
    )
    expect(habitats).toHaveLength(1)
    expect(habitats[0]).toMatchObject({ ref: 'H001', retention: 'Enhanced' })
  })
})

describe('buildPostInterventionRows — hedgerows', () => {
  it('lengthRetained + lengthEnhanced split with B-3 enhancement yields HG001a/HG001b', () => {
    const baseline = hedgeBaseline({
      lengthM: 100,
      lengthRetainedM: 30,
      lengthEnhancedM: 70
    })
    const enhancement = {
      baselineRef: 1,
      proposedType: 'Hedgerow with trees',
      proposedCondition: 'Good'
    }
    const { hedgerows } = buildPostInterventionRows(
      wb({ hedgerows: { baseline: [baseline], enhancements: [enhancement] } })
    )
    expect(hedgerows.map((r) => [r.ref, r.retention, r.lengthM])).toEqual([
      ['HG001a', 'Retained', 30],
      ['HG001b', 'Enhanced', 70]
    ])
    expect(hedgerows[1].proposed).toMatchObject({
      type: 'Hedgerow with trees',
      condition: 'Good'
    })
  })

  it('no fate columns populated falls through to a single full-length Retained row', () => {
    const baseline = hedgeBaseline({
      lengthM: 50,
      lengthRetainedM: 0,
      lengthEnhancedM: 0,
      lengthLostM: 0
    })
    const { hedgerows } = buildPostInterventionRows(
      wb({ hedgerows: { baseline: [baseline] } })
    )
    expect(hedgerows).toHaveLength(1)
    expect(hedgerows[0]).toMatchObject({
      ref: 'HG001',
      retention: 'Retained',
      lengthM: 50
    })
  })
})

describe('buildPostInterventionRows — trees', () => {
  it('a fully-lost tree is omitted post-intervention', () => {
    const lostTree = {
      ref: 1,
      type: 'Mature tree',
      distinctiveness: 'Medium',
      condition: 'Good',
      strategicSignificance: 'Low',
      areaRetained: 0,
      areaEnhanced: 0,
      areaLost: 1
    }
    const { trees } = buildPostInterventionRows(
      wb({ trees: { baseline: [lostTree] } })
    )
    expect(trees).toEqual([])
  })

  it('created trees get fresh sequential refs after baseline.length', () => {
    const baseline = {
      ref: 1,
      type: 'Mature tree',
      distinctiveness: 'Medium',
      condition: 'Good',
      strategicSignificance: 'Low',
      areaRetained: 1,
      areaEnhanced: 0,
      areaLost: 0
    }
    const created = {
      ref: 99,
      type: 'Young tree',
      distinctiveness: 'Low',
      condition: 'Good',
      strategicSignificance: 'Low',
      advanceYears: 0,
      delayYears: 0
    }
    const { trees } = buildPostInterventionRows(
      wb({ trees: { baseline: [baseline], created: [created] } })
    )
    expect(trees.map((t) => [t.ref, t.retention, t.baselineRef])).toEqual([
      ['T001', 'Retained', '1'],
      ['T002', 'Created', null]
    ])
  })
})

describe('buildBaselineRows', () => {
  it('formats numeric refs with zero-padded three-digit suffix per layer', () => {
    const { habitats, hedgerows, rivers, trees } = buildBaselineRows(
      wb({
        habitats: { baseline: [habBaseline({ ref: 12 })] },
        hedgerows: { baseline: [hedgeBaseline({ ref: 3 })] },
        watercourses: { baseline: [hedgeBaseline({ ref: 4 })] },
        trees: {
          baseline: [
            {
              ref: 7,
              type: 'Mature tree',
              distinctiveness: 'Medium',
              condition: 'Good',
              strategicSignificance: 'Low'
            }
          ]
        }
      })
    )
    expect(habitats[0]).toMatchObject({ ref: 'H012', baselineRef: '12' })
    expect(hedgerows[0]).toMatchObject({ ref: 'HG003', baselineRef: '3' })
    expect(rivers[0]).toMatchObject({ ref: 'R004', baselineRef: '4' })
    expect(trees[0]).toMatchObject({ ref: 'T007', baselineRef: '7' })
  })

  it('emits no retention or proposed columns — baseline rows must be free of post-intervention data', () => {
    const { habitats, hedgerows } = buildBaselineRows(
      wb({
        habitats: { baseline: [habBaseline()] },
        hedgerows: { baseline: [hedgeBaseline()] }
      })
    )
    expect(habitats[0]).not.toHaveProperty('retention')
    expect(habitats[0]).not.toHaveProperty('proposed')
    expect(hedgerows[0]).not.toHaveProperty('retention')
    expect(hedgerows[0]).not.toHaveProperty('proposed')
  })

  it('under --strict-habitats drops habitats with invalid (broad, type, condition) and records a skip reason', () => {
    const valid = habBaseline({
      ref: 1,
      broad: 'Grassland',
      type: 'Modified grassland',
      condition: 'Moderate'
    })
    const invalid = habBaseline({
      ref: 2,
      broad: 'Bogus broad',
      type: 'Nonexistent type',
      condition: 'Moderate'
    })
    const { habitats, skipReasons } = buildBaselineRows(
      wb({ habitats: { baseline: [valid, invalid] } }),
      { strict: true }
    )
    expect(habitats).toHaveLength(1)
    expect(habitats[0].ref).toBe('H001')
    expect(skipReasons).toHaveLength(1)
    expect(skipReasons[0]).toContain('ref 2')
  })

  it('non-strict keeps invalid habitats and records no skip reasons', () => {
    const invalid = habBaseline({
      ref: 1,
      broad: 'Bogus broad',
      type: 'Nonexistent type'
    })
    const { habitats, skipReasons } = buildBaselineRows(
      wb({ habitats: { baseline: [invalid] } })
    )
    expect(habitats).toHaveLength(1)
    expect(skipReasons).toEqual([])
  })

  it('strict mode does not filter linear or tree layers — only habitats', () => {
    // Hedgerows, rivers, and trees have no metric-table validator, so they
    // pass through regardless of --strict-habitats.
    const hedge = hedgeBaseline({ ref: 1, type: 'Anything goes' })
    const { hedgerows, rivers, trees } = buildBaselineRows(
      wb({
        hedgerows: { baseline: [hedge] },
        watercourses: { baseline: [hedge] },
        trees: {
          baseline: [
            {
              ref: 1,
              type: 'Anything',
              distinctiveness: 'Low',
              condition: 'Good',
              strategicSignificance: 'Low'
            }
          ]
        }
      }),
      { strict: true }
    )
    expect(hedgerows).toHaveLength(1)
    expect(rivers).toHaveLength(1)
    expect(trees).toHaveLength(1)
  })
})

describe('created linear post-intervention years', () => {
  it('carries C-2 advance and delay years onto proposed created watercourses', () => {
    const created = {
      ref: 1,
      type: 'Ditches',
      distinctiveness: 'Medium',
      condition: 'Poor',
      strategicSignificance: 'Low',
      lengthM: 100,
      advanceYears: 1,
      delayYears: 2
    }
    const { rivers } = buildPostInterventionRows(
      wb({ watercourses: { created: [created] } })
    )
    expect(rivers).toHaveLength(1)
    expect(rivers[0]).toMatchObject({
      retention: 'Created',
      baselineRef: null
    })
    expect(rivers[0].proposed).toMatchObject({
      type: 'Ditches',
      advanceYears: 1,
      delayYears: 2
    })
  })

  it('carries B-2 advance and delay years onto proposed created hedgerows', () => {
    const created = {
      ref: 1,
      type: 'Native hedgerow',
      distinctiveness: 'Low',
      condition: 'Poor',
      strategicSignificance: 'Low',
      lengthM: 50,
      advanceYears: 4,
      delayYears: 1
    }
    const { hedgerows } = buildPostInterventionRows(
      wb({ hedgerows: { created: [created] } })
    )
    expect(hedgerows[0].proposed).toMatchObject({
      type: 'Native hedgerow',
      advanceYears: 4,
      delayYears: 1
    })
  })
})

describe('watercourse encroachment read-through', () => {
  const culvert = hedgeBaseline({
    ref: 1,
    type: 'Culvert',
    waterEncroachment: 'N/A - Culvert',
    riparianEncroachment: 'N/A - Culvert'
  })
  const ditch = hedgeBaseline({
    ref: 2,
    type: 'Ditches',
    waterEncroachment: 'No Encroachment',
    riparianEncroachment: 'Major/Major'
  })

  it('carries the workbook encroachment onto baseline river rows', () => {
    const { rivers } = buildBaselineRows(
      wb({ watercourses: { baseline: [culvert, ditch] } })
    )
    expect(rivers[0]).toMatchObject({
      type: 'Culvert',
      waterEncroachment: 'N/A - Culvert',
      riparianEncroachment: 'N/A - Culvert'
    })
    expect(rivers[1]).toMatchObject({
      type: 'Ditches',
      waterEncroachment: 'No Encroachment',
      riparianEncroachment: 'Major/Major'
    })
  })

  it('carries the workbook encroachment onto the post-intervention baseline side', () => {
    const { rivers } = buildPostInterventionRows(
      wb({ watercourses: { baseline: [culvert, ditch] } })
    )
    expect(rivers[0].baseline).toMatchObject({
      waterEncroachment: 'N/A - Culvert',
      riparianEncroachment: 'N/A - Culvert'
    })
    expect(rivers[1].baseline).toMatchObject({
      waterEncroachment: 'No Encroachment',
      riparianEncroachment: 'Major/Major'
    })
  })

  it('carries C-2 encroachment onto proposed created watercourses', () => {
    const created = {
      ref: 1,
      type: 'Ditches',
      distinctiveness: 'Medium',
      condition: 'Poor',
      strategicSignificance: 'Low',
      lengthM: 100,
      waterEncroachment: 'Minor',
      riparianEncroachment: 'Major/Moderate'
    }
    const { rivers } = buildPostInterventionRows(
      wb({ watercourses: { created: [created] } })
    )
    expect(rivers[0]).toMatchObject({ retention: 'Created' })
    expect(rivers[0].proposed).toMatchObject({
      type: 'Ditches',
      waterEncroachment: 'Minor',
      riparianEncroachment: 'Major/Moderate'
    })
  })

  it('carries C-3 encroachment onto proposed enhanced watercourses', () => {
    const baseline = hedgeBaseline({
      ref: 9,
      type: 'Canals',
      distinctiveness: 'Medium',
      condition: 'Poor',
      lengthM: 3000,
      lengthRetainedM: 0,
      lengthEnhancedM: 500,
      lengthLostM: 2500,
      waterEncroachment: 'Minor',
      riparianEncroachment: 'Minor/ Minor'
    })
    const enhancement = {
      baselineRef: 9,
      proposedType: 'Canals',
      proposedCondition: 'Fairly Poor',
      proposedWaterEncroachment: 'Minor',
      proposedRiparianEncroachment: 'Major/Major'
    }
    const { rivers } = buildPostInterventionRows(
      wb({
        watercourses: { baseline: [baseline], enhancements: [enhancement] }
      })
    )
    const enhanced = rivers.find((r) => r.retention === 'Enhanced')
    expect(enhanced.proposed).toMatchObject({
      type: 'Canals',
      condition: 'Fairly Poor',
      waterEncroachment: 'Minor',
      riparianEncroachment: 'Major/Major'
    })
    expect(enhanced.baseline).toMatchObject({
      waterEncroachment: 'Minor',
      riparianEncroachment: 'Minor/ Minor'
    })
  })

  it('warns when a proposed encroachment value is unrecognised by the engine', () => {
    const created = {
      ref: 1,
      type: 'Ditches',
      distinctiveness: 'Medium',
      condition: 'Poor',
      strategicSignificance: 'Low',
      lengthM: 100,
      // A spreadsheet typo the engine's exact-key tables can't match.
      waterEncroachment: 'Minr',
      riparianEncroachment: 'Major/Moderate'
    }
    const { rivers, warnings } = buildPostInterventionRows(
      wb({ watercourses: { created: [created] } })
    )
    // The value is still carried through — the warning is advisory, not a drop.
    expect(rivers[0].proposed.waterEncroachment).toBe('Minr')
    expect(warnings).toContainEqual(
      expect.stringContaining(
        'unrecognised proposed watercourse encroachment "Minr"'
      )
    )
    // The recognised riparian value must not warn.
    expect(warnings.some((w) => w.includes('riparian encroachment'))).toBe(
      false
    )
  })

  it('accepts encroachment values that only match after normalisation', () => {
    const created = {
      ref: 1,
      type: 'Ditches',
      distinctiveness: 'Medium',
      condition: 'Poor',
      strategicSignificance: 'Low',
      lengthM: 100,
      // Leading numeric prefix + slash spacing, as seen in GeoPackage exports.
      waterEncroachment: '2. Minor',
      riparianEncroachment: 'Minor/ Minor'
    }
    const { warnings } = buildPostInterventionRows(
      wb({ watercourses: { created: [created] } })
    )
    expect(warnings).toHaveLength(0)
  })

  it('never warns for hedgerows, whose encroachment is always null', () => {
    const { warnings } = buildPostInterventionRows(
      wb({
        hedgerows: {
          baseline: [hedgeBaseline({ ref: 1, type: 'Native hedgerow' })]
        }
      })
    )
    expect(warnings.some((w) => w.includes('encroachment'))).toBe(false)
  })

  it('warns on a C-1 typo for a fully-lost parcel that emits no post-intervention row', () => {
    const lost = hedgeBaseline({
      ref: 4,
      type: 'Ditches',
      lengthM: 100,
      lengthRetainedM: 0,
      lengthEnhancedM: 0,
      lengthLostM: 100,
      waterEncroachment: 'Minr',
      riparianEncroachment: 'Minor/ Minor'
    })
    const { rivers, warnings } = buildPostInterventionRows(
      wb({ watercourses: { baseline: [lost] } })
    )
    expect(rivers).toHaveLength(0)
    expect(warnings).toContainEqual(
      expect.stringContaining(
        'unrecognised baseline watercourse encroachment "Minr"'
      )
    )
  })
})

describe('re-meandered watercourses', () => {
  // A re-meandered channel's enhanced length is longer than the section it
  // enhances, and the Metric records no loss (user guide, Watercourse
  // enhancement).
  const ditch = (overrides) =>
    hedgeBaseline({
      ref: 4,
      type: 'Ditches',
      distinctiveness: 'Medium',
      condition: 'Poor',
      lengthM: 390,
      lengthRetainedM: 0,
      lengthEnhancedM: 500,
      lengthLostM: 0,
      waterEncroachment: 'Major',
      riparianEncroachment: 'Moderate/ Moderate',
      ...overrides
    })
  const enhancement = {
    baselineRef: 4,
    proposedType: 'Ditches',
    proposedCondition: 'Moderate'
  }
  const accountingWarnings = (warnings) =>
    warnings.filter((w) => w.includes('length accounting off'))

  it('marks an Enhanced watercourse longer than its baseline re-meandered, at its enhanced length, and does not warn', () => {
    const { rivers, warnings } = buildPostInterventionRows(
      wb({ watercourses: { baseline: [ditch()], enhancements: [enhancement] } })
    )
    expect(rivers).toHaveLength(1)
    expect(rivers[0]).toMatchObject({
      ref: 'R004',
      baselineRef: '4',
      retention: 'Enhanced',
      lengthM: 500,
      remeandered: true
    })
    expect(accountingWarnings(warnings)).toEqual([])
  })

  it('marks only the Enhanced part of a watercourse partly retained and re-meandered', () => {
    const { rivers, warnings } = buildPostInterventionRows(
      wb({
        watercourses: {
          baseline: [ditch({ lengthRetainedM: 100, lengthEnhancedM: 400 })],
          enhancements: [enhancement]
        }
      })
    )
    expect(rivers.map((r) => [r.ref, r.retention, r.remeandered])).toEqual([
      ['R004a', 'Retained', undefined],
      ['R004b', 'Enhanced', true]
    ])
    expect(accountingWarnings(warnings)).toEqual([])
  })

  it('does not mark a watercourse whose lengths add up', () => {
    const { rivers } = buildPostInterventionRows(
      wb({
        watercourses: {
          baseline: [ditch({ lengthEnhancedM: 390 })],
          enhancements: [enhancement]
        }
      })
    )
    expect(rivers[0].remeandered).toBeUndefined()
  })

  it('still warns when its retained and lost lengths alone exceed its length', () => {
    const { rivers, warnings } = buildPostInterventionRows(
      wb({
        watercourses: {
          baseline: [
            ditch({
              lengthRetainedM: 300,
              lengthEnhancedM: 50,
              lengthLostM: 200
            })
          ],
          enhancements: [enhancement]
        }
      })
    )
    expect(rivers.some((r) => r.remeandered)).toBe(false)
    expect(accountingWarnings(warnings)).toEqual([
      'R ref 4: length accounting off (total=390m retained=300 enhanced=50 lost=200)'
    ])
  })

  it('does not mark a watercourse that also loses length, and warns when its lengths do not add up', () => {
    const { rivers, warnings } = buildPostInterventionRows(
      wb({
        watercourses: {
          baseline: [
            ditch({
              lengthRetainedM: 300,
              lengthEnhancedM: 50,
              lengthLostM: 80
            })
          ],
          enhancements: [enhancement]
        }
      })
    )
    expect(rivers.some((r) => r.remeandered)).toBe(false)
    expect(accountingWarnings(warnings)).toEqual([
      'R ref 4: length accounting off (total=390m retained=300 enhanced=50 lost=80)'
    ])
  })

  it('does not mark a watercourse enhanced past its length that also loses some, as re-meandering records no loss', () => {
    const { rivers, warnings } = buildPostInterventionRows(
      wb({
        watercourses: {
          baseline: [ditch({ lengthEnhancedM: 500, lengthLostM: 10 })],
          enhancements: [enhancement]
        }
      })
    )
    expect(rivers.some((r) => r.remeandered)).toBe(false)
    expect(accountingWarnings(warnings)).toEqual([
      'R ref 4: length accounting off (total=390m retained=0 enhanced=500 lost=10)'
    ])
  })

  it('still warns for a hedgerow enhanced past its length: only a watercourse is re-meandered', () => {
    const { hedgerows, warnings } = buildPostInterventionRows(
      wb({
        hedgerows: {
          baseline: [
            hedgeBaseline({
              lengthM: 100,
              lengthRetainedM: 0,
              lengthEnhancedM: 150
            })
          ]
        }
      })
    )
    expect(hedgerows[0].remeandered).toBeUndefined()
    expect(accountingWarnings(warnings)).toEqual([
      'HG ref 1: length accounting off (total=100m retained=0 enhanced=150 lost=0)'
    ])
  })
})
