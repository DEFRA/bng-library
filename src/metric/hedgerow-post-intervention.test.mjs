import { describe, expect, it } from 'vitest'

import { BaselineLookupError } from './errors.mjs'
import {
  calculateCreatedHedgerowPostIntervention,
  calculateEnhancedHedgerowPostIntervention,
  calculateRetainedHedgerowPostIntervention
} from './hedgerow-post-intervention.mjs'

// Statutory multiplier constants — extracted to avoid magic number literals
const MULTIPLIER_30_YRS = 0.8368287006
const MULTIPLIER_10_YRS = 0.898632125
const MULTIPLIER_2_YRS = 0.931225
const DIFFICULTY_LOW = 1
const DISTINCTIVENESS_LOW = 'Low'
const DISTINCTIVENESS_MEDIUM = 'Medium'
const DISTINCTIVENESS_HIGH = 'High'
const DISTINCTIVENESS_SCORE_LOW = 2
const DISTINCTIVENESS_SCORE_MEDIUM = 4
const DISTINCTIVENESS_SCORE_HIGH = 6
const CONDITION_SCORE_MODERATE = 2
const CONDITION_SCORE_GOOD = 3
const STRATEGIC_SIGNIFICANCE = 1

describe('calculateRetainedHedgerowPostIntervention', () => {
  it('returns correct units for a Low distinctiveness hedgerow in Good condition', () => {
    const result = calculateRetainedHedgerowPostIntervention(
      0.5,
      'Native hedgerow',
      'Good'
    )
    expect(result.units).toBe(3)
    expect(result.distinctiveness).toBe(DISTINCTIVENESS_LOW)
    expect(result.distinctivenessScore).toBe(DISTINCTIVENESS_SCORE_LOW)
    expect(result.conditionScore).toBe(CONDITION_SCORE_GOOD)
    expect(result.strategicSignificanceScore).toBe(STRATEGIC_SIGNIFICANCE)
  })

  it('throws TypeError for zero length', () => {
    expect(() =>
      calculateRetainedHedgerowPostIntervention(0, 'Native hedgerow', 'Good')
    ).toThrow(TypeError)
  })

  it('throws BaselineLookupError for an unrecognised hedge type', () => {
    expect(() =>
      calculateRetainedHedgerowPostIntervention(
        1,
        'Not a valid hedge type',
        'Good'
      )
    ).toThrow(BaselineLookupError)
  })
})

describe('calculateCreatedHedgerowPostIntervention', () => {
  it('calculates units for Native hedgerow creation in Moderate condition', () => {
    const result = calculateCreatedHedgerowPostIntervention(
      1,
      'Native hedgerow',
      'Moderate',
      0,
      0
    )
    expect(result.units).toBeCloseTo(3.348)
    expect(result.distinctiveness).toBe(DISTINCTIVENESS_LOW)
    expect(result.distinctivenessScore).toBe(DISTINCTIVENESS_SCORE_LOW)
    expect(result.conditionScore).toBe(CONDITION_SCORE_MODERATE)
    expect(result.timeMultiplier).toBe(MULTIPLIER_30_YRS)
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    expect(result.standardTimeToTargetCondition).toBe('5')
    expect(result.difficulty).toBe('Low')
    expect(result.standardDifficulty).toBe('Low')
  })
})

describe('calculateEnhancedHedgerowPostIntervention', () => {
  it('calculates units for Poor to Moderate enhancement', () => {
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Native hedgerow',
      'Poor',
      'Moderate',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.units).toBeCloseTo(3.798)
    expect(result.postInterventionDistinctiveness).toBe(DISTINCTIVENESS_LOW)
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_LOW
    )
    expect(result.postInterventionConditionScore).toBe(CONDITION_SCORE_MODERATE)
    expect(result.timeMultiplier).toBe(MULTIPLIER_10_YRS)
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    expect(result.standardTimeToTargetCondition).toBe('3')
    expect(result.standardDifficulty).toBe('Low')
  })

  it('uses the G-6 matrix when enhancing to higher distinctiveness from Poor', () => {
    // Native hedgerow → Species-rich native hedgerow is 5 on G-6.
    // The creation table for that proposed type in Moderate is also 5.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Species-rich native hedgerow',
      'Poor',
      'Moderate',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.units).toBeCloseTo(7.02)
    expect(result.postInterventionDistinctiveness).toBe(DISTINCTIVENESS_MEDIUM)
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_MEDIUM
    )
    expect(result.postInterventionConditionScore).toBe(CONDITION_SCORE_MODERATE)
    expect(result.timeMultiplier).toBe(MULTIPLIER_30_YRS)
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    expect(result.standardTimeToTargetCondition).toBe('5')
    expect(result.difficulty).toBe('Low')
    expect(result.standardDifficulty).toBe('Low')
  })

  it('uses the G-6 matrix for a distinctiveness uplift above Poor', () => {
    // Native hedgerow Moderate → Species-rich native hedgerow with trees
    // Moderate. G-6 is 10 for this pair. The old rule, the enhancement table
    // for the proposed type starting at Poor, is 6 for Moderate. Creation
    // time-to-target for this proposed type in Moderate is also 10, so this
    // case separates the above-Poor path from that enhancement table.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Species-rich native hedgerow with trees',
      'Moderate',
      'Moderate',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.postInterventionDistinctiveness).toBe(DISTINCTIVENESS_HIGH)
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_HIGH
    )
    expect(result.postInterventionConditionScore).toBe(CONDITION_SCORE_MODERATE)
    expect(result.standardTimeToTargetCondition).toBe('10')
    expect(result.timeMultiplier).toBe(0.7002822742)
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    expect(result.difficulty).toBe('Low')
    // ((1*6*2 - 1*2*2) * 0.7002822742 + 1*2*2) * 1
    expect(result.units).toBeCloseTo(9.6022581936)
  })

  it('uses 10 years for Native hedgerow to Species-rich native hedgerow with trees', () => {
    // G-6 is 10 for this pair. Creation time-to-target for the proposed
    // type is 20 in Good and 1 in Poor.
    const good = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Species-rich native hedgerow with trees',
      'Poor',
      'Good',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(good.standardTimeToTargetCondition).toBe('10')
    expect(good.timeMultiplier).toBe(0.7002822742)
    expect(good.difficulty).toBe('Low')
    expect(good.units).toBeCloseTo(13.2045163872)

    const poor = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Species-rich native hedgerow with trees',
      'Poor',
      'Poor',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(poor.standardTimeToTargetCondition).toBe('10')
    expect(poor.timeMultiplier).toBe(0.7002822742)
    expect(poor.units).toBeCloseTo(4.8011290968)
  })

  it('reads the 12-year distinctiveness-uplift cell', () => {
    // Ecologically valuable line of trees → Species-rich native hedgerow with
    // trees is 12, the largest and most common value in the uplift table.
    // Guards against a shifted row or swapped column in the reference data.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Ecologically valuable line of trees',
      'Species-rich native hedgerow with trees',
      'Moderate',
      'Moderate',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.postInterventionDistinctiveness).toBe(DISTINCTIVENESS_HIGH)
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_HIGH
    )
    expect(result.standardTimeToTargetCondition).toBe('12')
    expect(result.timeMultiplier).toBe(0.6521203607)
    expect(result.difficulty).toBe('Low')
    // ((1*6*2 - 1*4*2) * 0.6521203607 + 1*4*2) * 1
    expect(result.units).toBeCloseTo(10.6084814428)
  })

  it('reads the 6-year distinctiveness-uplift cell', () => {
    // Native hedgerow → Native hedgerow - associated with bank or ditch is the
    // only 6 in the uplift table.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Native hedgerow - associated with bank or ditch',
      'Moderate',
      'Moderate',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.postInterventionDistinctiveness).toBe(DISTINCTIVENESS_MEDIUM)
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_MEDIUM
    )
    expect(result.standardTimeToTargetCondition).toBe('6')
    expect(result.timeMultiplier).toBe(0.8075396961)
    expect(result.difficulty).toBe('Low')
    // ((1*4*2 - 1*2*2) * 0.8075396961 + 1*2*2) * 1
    expect(result.units).toBeCloseTo(7.2301587844)
  })

  it('fails a G-6 Error distinctiveness pair instead of using creation time-to-target', () => {
    // Line of trees → Species-rich native hedgerow is Error on G-6.
    // Creation time-to-target for that proposed type in Moderate is 5.
    expect(() =>
      calculateEnhancedHedgerowPostIntervention(
        1,
        1,
        'Line of trees',
        'Species-rich native hedgerow',
        'Poor',
        'Moderate',
        { advanceYears: 0, delayYears: 0 }
      )
    ).toThrow(BaselineLookupError)
  })

  it('keeps the condition table when the type changes but distinctiveness does not', () => {
    // Line of trees → Line of trees - associated with bank or ditch are both
    // Low distinctiveness, and G-6's allowed-moves table allows the move
    // (Low - Low), so this is a type change without a distinctiveness uplift.
    // It must stay on the enhancement-through-condition table (Moderate→Good
    // = 10), not the flat/G-6 uplift path. The proposed condition still drives
    // the year, unlike a distinctiveness uplift.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Line of trees',
      'Line of trees - associated with bank or ditch',
      'Moderate',
      'Good',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.postInterventionDistinctiveness).toBe(DISTINCTIVENESS_LOW)
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_LOW
    )
    expect(result.standardTimeToTargetCondition).toBe('10')
    expect(result.timeMultiplier).toBe(0.7002822742)
    expect(result.difficulty).toBe('Low')
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    // ((1*2*3 - 1*2*2) * 0.7002822742 + 1*2*2) * 1
    expect(result.units).toBeCloseTo(5.4005645484)
  })

  // The metric's hedgerow enhancement sheet (B-3, column N) checks G-6's
  // allowed-moves table before it calculates anything, so a move it calls
  // Error has no figures, even where a time-to-target table has years for it.
  it.each([
    [
      'a move with years in the distinctiveness table (G-6 Y14 against AT14)',
      'Line of trees - associated with bank or ditch',
      'Native hedgerow with trees',
      'Good',
      'Good'
    ],
    [
      'a change to another type of the same distinctiveness',
      'Native hedgerow with trees',
      'Species-rich native hedgerow',
      'Moderate',
      'Good'
    ],
    [
      'a change to another Low type',
      'Native hedgerow',
      'Line of trees',
      'Moderate',
      'Good'
    ]
  ])(
    'throws BaselineLookupError for %s, which the metric does not allow',
    (_, baselineType, postType, baselineCondition, postCondition) => {
      expect(() =>
        calculateEnhancedHedgerowPostIntervention(
          1,
          1,
          baselineType,
          postType,
          baselineCondition,
          postCondition,
          { advanceYears: 0, delayYears: 0 }
        )
      ).toThrow(BaselineLookupError)
    }
  )

  it('applies advance years to reduce time-to-target', () => {
    // Native hedgerow Moderate→Good has a reference time-to-target of 2 years.
    // Advancing by 2 years meets the target, giving timeMultiplier of 1 and
    // difficultyMultiplier of Low (1). Units = ((2*3 - 2*2) * 1 + 2*2) * 1 = 6.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Native hedgerow',
      'Moderate',
      'Good',
      { advanceYears: 2, delayYears: 0 }
    )
    expect(result.units).toBe(6)
    expect(result.timeMultiplier).toBe(1)
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    expect(result.standardTimeToTargetCondition).toBe('2')
    expect(result.difficulty).toBe('Low')
  })

  it('applies advance years on the distinctiveness-uplift path', () => {
    // Native hedgerow → Species-rich native hedgerow with trees is 10 on the
    // uplift table. Advancing 15 years meets the target, so the multiplier is
    // 1, but standardTimeToTargetCondition stays on the unadjusted 10.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Species-rich native hedgerow with trees',
      'Poor',
      'Good',
      { advanceYears: 15, delayYears: 0 }
    )
    expect(result.standardTimeToTargetCondition).toBe('10')
    expect(result.timeMultiplier).toBe(1)
    expect(result.difficulty).toBe('Low')
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    // ((1*6*3 - 1*2*1) * 1 + 1*2*1) * 1
    expect(result.units).toBe(18)
  })

  it('applies delay years on the distinctiveness-uplift path', () => {
    // Same uplift pair (10 years). A 5-year delay lengthens the effective time
    // to 15, moving the multiplier, while standardTimeToTargetCondition stays
    // on the unadjusted 10. Advance and delay are tested separately because
    // validate.mjs rejects both on the same feature.
    const result = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Species-rich native hedgerow with trees',
      'Poor',
      'Good',
      { advanceYears: 0, delayYears: 5 }
    )
    expect(result.standardTimeToTargetCondition).toBe('10')
    expect(result.timeMultiplier).toBe(0.5860163055)
    expect(result.difficulty).toBe('Low')
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    // ((1*6*3 - 1*2*1) * 0.5860163055 + 1*2*1) * 1
    expect(result.units).toBeCloseTo(11.376260888)
  })

  it('uses baseline length for baseline value when post-intervention length is greater', () => {
    const sameLength = calculateEnhancedHedgerowPostIntervention(
      1,
      1,
      'Native hedgerow',
      'Native hedgerow',
      'Moderate',
      'Good',
      { advanceYears: 0, delayYears: 0 }
    )
    const extended = calculateEnhancedHedgerowPostIntervention(
      1,
      2,
      'Native hedgerow',
      'Native hedgerow',
      'Moderate',
      'Good',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(extended.units).toBeGreaterThan(sameLength.units)
  })

  it('throws TypeError for zero baseline length', () => {
    expect(() =>
      calculateEnhancedHedgerowPostIntervention(
        0,
        1,
        'Native hedgerow',
        'Native hedgerow',
        'Poor',
        'Moderate',
        { advanceYears: 0, delayYears: 0 }
      )
    ).toThrow(TypeError)
  })

  it('throws BaselineLookupError for an unrecognised hedge type', () => {
    expect(() =>
      calculateEnhancedHedgerowPostIntervention(
        1,
        1,
        'Not a valid hedge type',
        'Native hedgerow',
        'Poor',
        'Moderate',
        { advanceYears: 0, delayYears: 0 }
      )
    ).toThrow(BaselineLookupError)
  })

  it('pins statutory unit calculation for Species-rich native hedgerow Moderate → Good', () => {
    // Verified against BNG metric statutory tool (hedgerow worksheet):
    //   Enhancement time-to-target (Moderate → Good) = 2 years
    //   TIME_TO_TARGET_MULTIPLIER["2"]               = 0.931225
    //   Difficulty                                   = Low (1.0)
    //   Distinctiveness score (Medium)               = 4
    //   Condition scores: Moderate = 2, Good = 3
    //   Strategic significance                       = 1
    //
    //   postValue     = 1.0 × 4 × 3 = 12
    //   baselineValue = 1.0 × 4 × 2 = 8
    //   units = ((12 - 8) × 0.931225 × 1.0 + 8) × 1 = 11.7249
    const result = calculateEnhancedHedgerowPostIntervention(
      1.0,
      1.0,
      'Species-rich native hedgerow',
      'Species-rich native hedgerow',
      'Moderate',
      'Good',
      { advanceYears: 0, delayYears: 0 }
    )
    expect(result.units).toBe(11.7249)
    expect(result.timeMultiplier).toBe(MULTIPLIER_2_YRS)
    expect(result.difficultyMultiplier).toBe(DIFFICULTY_LOW)
    expect(result.standardTimeToTargetCondition).toBe('2')
    expect(result.difficulty).toBe('Low')
    expect(result.postInterventionDistinctivenessScore).toBe(
      DISTINCTIVENESS_SCORE_MEDIUM
    )
    expect(result.postInterventionConditionScore).toBe(CONDITION_SCORE_GOOD)
    expect(result.strategicSignificanceScore).toBe(STRATEGIC_SIGNIFICANCE)
  })
})

describe('advance and delay on the same hedgerow', () => {
  it('rejects the pair when creating', () => {
    expect(() =>
      calculateCreatedHedgerowPostIntervention(
        1,
        'Native hedgerow',
        'Good',
        5,
        5
      )
    ).toThrow(/cannot both be used on the same habitat/)
  })
})
