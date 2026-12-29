import {
  HEDGEROW_CONFIG,
  getLinearStandardDifficultyLabel,
  getLinearCreationDifficultyLabel,
  getLinearCreationDifficultyMultiplier,
  getLinearCreationTimeMultiplier,
  getLinearCreationTimeToTargetValue,
  getLinearEnhancementDifficultyLabel,
  getLinearEnhancementDifficultyMultiplier,
  getLinearEnhancementTimeMultiplier,
  getLinearEnhancementTimeToTargetValue
} from './linear-multipliers.mjs'

/** @param {string} hedgeType @param {string} condition @param {number} advanceYears @param {number} delayYears @returns {number} */
export function getHedgerowCreationTimeMultiplier(
  hedgeType,
  condition,
  advanceYears,
  delayYears
) {
  return getLinearCreationTimeMultiplier(
    HEDGEROW_CONFIG,
    hedgeType,
    condition,
    advanceYears,
    delayYears
  )
}

export function getHedgerowCreationTimeToTargetValue(
  hedgeType,
  condition,
  advanceYears,
  delayYears
) {
  return getLinearCreationTimeToTargetValue(
    HEDGEROW_CONFIG,
    hedgeType,
    condition,
    advanceYears,
    delayYears
  )
}

/** @param {string} hedgeType @param {string} condition @param {number} advanceYears @param {number} delayYears @returns {number} */
export function getHedgerowCreationDifficultyMultiplier(
  hedgeType,
  condition,
  advanceYears,
  delayYears
) {
  return getLinearCreationDifficultyMultiplier(
    HEDGEROW_CONFIG,
    hedgeType,
    condition,
    advanceYears,
    delayYears
  )
}

export function getHedgerowCreationDifficultyLabel(
  hedgeType,
  condition,
  advanceYears,
  delayYears
) {
  return getLinearCreationDifficultyLabel(
    HEDGEROW_CONFIG,
    hedgeType,
    condition,
    advanceYears,
    delayYears
  )
}

/** @param {string} hedgeType @param {string} startCondition @param {string} endCondition @param {number} advanceYears @param {number} delayYears @returns {number} */
export function getHedgerowEnhancementTimeMultiplier(
  hedgeType,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  return getLinearEnhancementTimeMultiplier(
    HEDGEROW_CONFIG,
    hedgeType,
    startCondition,
    endCondition,
    advanceYears,
    delayYears
  )
}

export function getHedgerowEnhancementTimeToTargetValue(
  hedgeType,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  return getLinearEnhancementTimeToTargetValue(
    HEDGEROW_CONFIG,
    hedgeType,
    startCondition,
    endCondition,
    advanceYears,
    delayYears
  )
}

/** @param {string} hedgeType @param {string} startCondition @param {string} endCondition @param {number} advanceYears @param {number} delayYears @returns {number} */
export function getHedgerowEnhancementDifficultyMultiplier(
  hedgeType,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  return getLinearEnhancementDifficultyMultiplier(
    HEDGEROW_CONFIG,
    hedgeType,
    startCondition,
    endCondition,
    advanceYears,
    delayYears
  )
}

export function getHedgerowEnhancementDifficultyLabel(
  hedgeType,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  return getLinearEnhancementDifficultyLabel(
    HEDGEROW_CONFIG,
    hedgeType,
    startCondition,
    endCondition,
    advanceYears,
    delayYears
  )
}

/** @param {string} hedgeType @param {string} creationOrEnhancement - "Creation" or "Enhancement" @returns {string} The standard difficulty band, before an advance lowers it */
export function getHedgerowStandardDifficultyLabel(
  hedgeType,
  creationOrEnhancement
) {
  return getLinearStandardDifficultyLabel(
    HEDGEROW_CONFIG,
    hedgeType,
    creationOrEnhancement
  )
}
