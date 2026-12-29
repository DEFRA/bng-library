import { BaselineLookupError } from './errors.mjs'
import {
  validateHabitat,
  validateCondition,
  validateAdvanceAndDelayYears,
  validateHabitatChange,
  MAX_YEARS_PLUS
} from './validate.mjs'
import {
  CONDITION_SCORES,
  DIFFICULTY_MULTIPLIER,
  DISTINCTIVENESS_CATEGORIES,
  DISTINCTIVENESS_SCORES,
  HABITAT_DIFFICULTY,
  POOR_THRESHOLD_EXEMPT_HABITATS,
  TIME_TO_TARGET_CREATION,
  TIME_TO_TARGET_ENHANCEMENT,
  TIME_TO_TARGET_MULTIPLIER
} from './reference-constants.mjs'
import {
  normaliseReferenceYears,
  referenceToTimeToTargetBucketKey
} from './linear-time-target-utils.mjs'

const NOT_POSSIBLE = 'Not Possible'
export const CREATION = 'Creation'
export const ENHANCEMENT = 'Enhancement'
const POOR = 'Poor'
const ZERO_ADVANCE_YEARS = 0

/**
 * Resolve the statutory distinctiveness band label (e.g. "Low", "V.Low") and its
 * numeric score for a habitat type key used in reference tables.
 *
 * @param {string} habitat - The habitat name (e.g., "Grassland - Bracken")
 * @returns {{ distinctiveness: string, distinctivenessScore: number }}
 */
export function resolveDistinctiveness(habitat) {
  validateHabitat(habitat)

  const distinctiveness = DISTINCTIVENESS_CATEGORIES[habitat]
  if (!distinctiveness) {
    throw new Error(`Distinctiveness level not found for habitat: ${habitat}`)
  }

  const distinctivenessData = DISTINCTIVENESS_SCORES[distinctiveness]

  if (!distinctivenessData || typeof distinctivenessData.Score !== 'number') {
    throw new Error(`Distinctiveness data not found for habitat: ${habitat}`)
  }

  return {
    distinctiveness,
    distinctivenessScore: distinctivenessData.Score
  }
}

/**
 * Get the condition multiplier for a given habitat and condition
 * @param {string} habitat - The habitat name (e.g., "Grassland - Modified grassland")
 * @param {string} condition - The condition name (e.g., "Moderate")
 * @returns {number} The condition multiplier, or 0 if habitat/condition not found or "Not Possible"
 */
function getConditionMultiplier(habitat, condition) {
  validateHabitat(habitat)
  validateCondition(habitat, condition)

  const conditionScoreRow = CONDITION_SCORES[habitat][condition]

  // Throw an error if the value is "Not Possible" or not a number
  if (conditionScoreRow === NOT_POSSIBLE) {
    throw new BaselineLookupError(
      `Condition '${condition}' is not a valid condition for habitat: ${habitat}`
    )
  }

  // Return the numeric condition score value
  if (typeof conditionScoreRow === 'number') {
    return conditionScoreRow
  }
  throw new TypeError(
    `Condition score is not a number for habitat: ${habitat}, condition: ${condition}`
  )
}

function lookupCreationTimeToTarget(habitat, endCondition) {
  const timeToTargetValue = TIME_TO_TARGET_CREATION[habitat]?.[endCondition]

  if (timeToTargetValue === undefined || timeToTargetValue === null) {
    throw new Error(
      `Time to target not found for habitat: ${habitat}, endCondition: ${endCondition}`
    )
  }
  if (timeToTargetValue === NOT_POSSIBLE) {
    throw new Error(
      `Time to target '${NOT_POSSIBLE}' for habitat: ${habitat}, endCondition: ${endCondition}`
    )
  }
  return timeToTargetValue
}

function lookupEnhancementTimeToTarget(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition
) {
  const timeToTargetValue =
    TIME_TO_TARGET_ENHANCEMENT[habitat]?.[startCondition]?.[endCondition]

  if (timeToTargetValue === undefined || timeToTargetValue === null) {
    throw new Error(
      `Time to target not found for habitat: ${habitat}, creationOrEnhancement: ${creationOrEnhancement}, startCondition: ${startCondition}, endCondition: ${endCondition}`
    )
  }
  if (timeToTargetValue === NOT_POSSIBLE) {
    throw new Error(
      `Time to target '${NOT_POSSIBLE}' for habitat: ${habitat}, creationOrEnhancement: ${creationOrEnhancement}, startCondition: ${startCondition}, endCondition: ${endCondition}`
    )
  }
  return timeToTargetValue
}

function lookupReferenceTimeToTarget(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition
) {
  return creationOrEnhancement === CREATION
    ? lookupCreationTimeToTarget(habitat, endCondition)
    : lookupEnhancementTimeToTarget(
        habitat,
        creationOrEnhancement,
        startCondition,
        endCondition
      )
}

/**
 * True when the advance covers a standard (unadjusted) time-to-target. The
 * metric holds "30+" as text, which Excel ranks above every number, so no
 * advance ever covers it (metric tab A-2, column R).
 *
 * @param {number} validatedAdvanceYears
 * @param {number | string} referenceValue - Reference years or "30+"
 * @returns {boolean}
 */
function advanceCoversReference(validatedAdvanceYears, referenceValue) {
  if (referenceValue === MAX_YEARS_PLUS) {
    return false
  }
  return validatedAdvanceYears >= normaliseReferenceYears(referenceValue)
}

/**
 * Get the time to target value for a given habitat and creation/enhancement type
 * @param {string} habitat - The habitat name (e.g., "Grassland - Modified grassland")
 * @param {string} creationOrEnhancement - Either "Creation" or "Enhancement" (CREATION or ENHANCEMENT)
 * @param {string} [startCondition] - The starting condition (optional, only needed for Enhancement)
 * @param {string} endCondition - The target condition (required for both Creation and Enhancement)
 * @param {number} advanceYears - The number of years to advance the project
 * @param {number} delayYears - The number of years to delay the project
 * @returns {string} Time-to-target bucket key (e.g. "5", ">30")
 * @throws {Error} If time to target not found for habitat/type
 */
function getTimeToTargetValue(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  validateHabitat(habitat)
  validateHabitatChange(creationOrEnhancement)
  validateCondition(habitat, endCondition)
  const { validatedAdvanceYears, validatedDelayYears } =
    validateAdvanceAndDelayYears(advanceYears, delayYears)

  const referenceValue = lookupReferenceTimeToTarget(
    habitat,
    creationOrEnhancement,
    startCondition,
    endCondition
  )
  return referenceToTimeToTargetBucketKey(
    referenceValue,
    validatedAdvanceYears,
    validatedDelayYears
  )
}

/**
 * Get the time multiplier for a given habitat and creation/enhancement type
 * @param {string} habitat - The habitat name (e.g., "Grassland - Modified grassland")
 * @param {string} creationOrEnhancement - Either "Creation" or "Enhancement" (CREATION or ENHANCEMENT)
 * @param {string} [startCondition] - The starting condition (optional, only needed for Enhancement)
 * @param {string} endCondition - The target condition (required for both Creation and Enhancement)
 * @param {number} advanceYears - The number of years to advance the project
 * @param {number} delayYears - The number of years to delay the project
 * @returns {number} The time multiplier, or 0 if habitat/type not found
 */
function getTimeMultiplier(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  validateHabitat(habitat)
  validateHabitatChange(creationOrEnhancement)
  validateCondition(habitat, endCondition)
  const { validatedAdvanceYears, validatedDelayYears } =
    validateAdvanceAndDelayYears(advanceYears, delayYears)
  validateEnhancementStartCondition(
    habitat,
    creationOrEnhancement,
    startCondition
  )

  const timeToTargetKey = getTimeToTargetValue(
    habitat,
    creationOrEnhancement,
    startCondition,
    endCondition,
    validatedAdvanceYears,
    validatedDelayYears
  )

  const timeMultiplier = TIME_TO_TARGET_MULTIPLIER[timeToTargetKey]

  if (timeMultiplier === undefined || timeMultiplier === null) {
    throw new Error(
      `Time multiplier not found for habitat: ${habitat}, creationOrEnhancement: ${creationOrEnhancement}, startCondition: ${startCondition}, endCondition: ${endCondition}`
    )
  } else if (timeMultiplier === NOT_POSSIBLE) {
    throw new Error(`Time multiplier for habitat '${habitat}' is not possible`)
  } else {
    return timeMultiplier
  }
}

/**
 * @param {string} habitat
 * @param {string} creationOrEnhancement
 * @param {string | undefined} startCondition
 */
function validateEnhancementStartCondition(
  habitat,
  creationOrEnhancement,
  startCondition
) {
  if (
    creationOrEnhancement === ENHANCEMENT &&
    (!startCondition || typeof startCondition !== 'string')
  ) {
    throw new Error(
      `Start condition not specified for enhancement of habitat: ${habitat}`
    )
  }
}

/**
 * Difficulty band for the habitat. Low only when the advance covers the
 * unadjusted standard time-to-target (never a "30+" one). Advance and delay
 * change the temporal multiplier, not this choice.
 *
 * @param {string} habitat
 * @param {string} creationOrEnhancement
 * @param {string | undefined} startCondition
 * @param {string} endCondition
 * @param {number} validatedAdvanceYears
 * @returns {string}
 */
function resolveDifficultyDesc(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition,
  validatedAdvanceYears
) {
  const standardValue = lookupReferenceTimeToTarget(
    habitat,
    creationOrEnhancement,
    startCondition,
    endCondition
  )
  if (advanceCoversReference(validatedAdvanceYears, standardValue)) {
    return 'Low'
  }
  const difficultyChangeType = resolveDifficultyChangeType(
    habitat,
    creationOrEnhancement,
    startCondition,
    validatedAdvanceYears
  )
  return lookupHabitatDifficultyLabel(habitat, difficultyChangeType)
}

/**
 * Difficulty band label from habitat-area-difficulty.json.
 *
 * @param {string} habitat
 * @param {string} creationOrEnhancement
 * @returns {string}
 */
function lookupHabitatDifficultyLabel(habitat, creationOrEnhancement) {
  const difficultyRow = HABITAT_DIFFICULTY[habitat]
  if (difficultyRow && typeof difficultyRow === 'object') {
    const difficultyDesc = difficultyRow[creationOrEnhancement]
    if (difficultyDesc) {
      return difficultyDesc
    }
    throw new Error(
      `Difficulty not found for habitat: ${habitat}, creationOrEnhancement: ${creationOrEnhancement}`
    )
  }
  throw new Error(`No difficulty reference data for habitat: ${habitat}`)
}

/**
 * Statutory tool: Creation projects with enough advance time to reach Poor but not
 * the full target use Enhancement difficulty bands for lookup, except for the
 * habitats listed in reference/habitat-area-poor-threshold-exempt.json.
 *
 * @param {string} habitat
 * @param {string} creationOrEnhancement
 * @param {string} [startCondition]
 * @param {number} validatedAdvanceYears
 * @returns {CREATION | ENHANCEMENT}
 */
function resolveDifficultyChangeType(
  habitat,
  creationOrEnhancement,
  startCondition,
  validatedAdvanceYears
) {
  if (creationOrEnhancement === ENHANCEMENT) {
    return ENHANCEMENT
  }

  // With no advance the habitat cannot yet have reached Poor condition, so the
  // enhancement-band reclassification can never apply. Return before the Poor
  // probe below, which for some habitats records Poor as Not Possible and would
  // otherwise throw computing a value that cannot change the outcome.
  if (validatedAdvanceYears <= ZERO_ADVANCE_YEARS) {
    return CREATION
  }

  // Some habitats have no statutory route to Poor (its creation time-to-target is
  // Not Possible). Such a habitat cannot have reached Poor, so it stays in the
  // Creation band rather than throwing on the probe.
  if (creationPoorTargetIsUnreachable(habitat)) {
    return CREATION
  }

  if (POOR_THRESHOLD_EXEMPT_HABITATS.includes(habitat)) {
    return CREATION
  }

  const poorTargetValue = lookupReferenceTimeToTarget(
    habitat,
    CREATION,
    startCondition,
    POOR
  )

  return advanceCoversReference(validatedAdvanceYears, poorTargetValue)
    ? ENHANCEMENT
    : CREATION
}

/**
 * True when the habitat's statutory creation time-to-target for Poor condition is
 * recorded as Not Possible — i.e. the habitat has no route to Poor condition.
 *
 * @param {string} habitat
 * @returns {boolean}
 */
function creationPoorTargetIsUnreachable(habitat) {
  return TIME_TO_TARGET_CREATION[habitat]?.[POOR] === NOT_POSSIBLE
}

/**
 * Resolve the difficulty band label used for unit calculation (including the
 * advance-meets-time-to-target override to "Low", and Creation→Enhancement
 * reclassification when advance clears the Poor target).
 *
 * @param {string} habitat - The habitat name (e.g., "Grassland - Modified grassland")
 * @param {string} creationOrEnhancement - Either "Creation" or "Enhancement" (CREATION or ENHANCEMENT)
 * @param {string} [startCondition] - The starting condition (optional, only needed for Enhancement)
 * @param {string} endCondition - The target condition (required for both Creation and Enhancement)
 * @param {number} advanceYears - The number of years to advance the project
 * @param {number} delayYears - The number of years to delay the project
 * @returns {string} Difficulty band label (e.g. "Low", "Medium", "High")
 */
function getDifficultyLabel(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  validateHabitat(habitat)
  validateHabitatChange(creationOrEnhancement)
  validateCondition(habitat, endCondition)
  const { validatedAdvanceYears } = validateAdvanceAndDelayYears(
    advanceYears,
    delayYears
  )
  validateEnhancementStartCondition(
    habitat,
    creationOrEnhancement,
    startCondition
  )

  return resolveDifficultyDesc(
    habitat,
    creationOrEnhancement,
    startCondition,
    endCondition,
    validatedAdvanceYears
  )
}

/**
 * Get the difficulty multiplier for a given habitat and creation/enhancement type
 * @param {string} habitat - The habitat name (e.g., "Grassland - Modified grassland")
 * @param {string} creationOrEnhancement - Either "Creation" or "Enhancement" (CREATION or ENHANCEMENT)
 * @param {string} [startCondition] - The starting condition (optional, only needed for Enhancement)
 * @param {string} endCondition - The target condition (required for both Creation and Enhancement)
 * @param {number} advanceYears - The number of years to advance the project
 * @param {number} delayYears - The number of years to delay the project
 * @returns {number} The difficulty multiplier, or 0 if habitat/type not found
 */
function getDifficultyMultiplier(
  habitat,
  creationOrEnhancement,
  startCondition,
  endCondition,
  advanceYears,
  delayYears
) {
  const difficultyDesc = getDifficultyLabel(
    habitat,
    creationOrEnhancement,
    startCondition,
    endCondition,
    advanceYears,
    delayYears
  )

  const difficultyMultiplier = DIFFICULTY_MULTIPLIER[difficultyDesc]

  if (difficultyMultiplier == null || difficultyMultiplier === NOT_POSSIBLE) {
    throw new Error(
      `Difficulty multiplier not found for habitat: ${habitat}, creationOrEnhancement: ${creationOrEnhancement}`
    )
  }

  return difficultyMultiplier
}

/**
 * The habitat's standard difficulty band for its intervention, straight from
 * the difficulty reference data. Unlike {@link getDifficultyLabel}, it takes no
 * advance or delay: it is the band before an advance lowers it, which is what
 * a page labelled "Standard difficulty" shows.
 *
 * @param {string} habitat - The habitat name (e.g., "Heathland and shrub - Hazel scrub")
 * @param {string} creationOrEnhancement - Either "Creation" or "Enhancement" (CREATION or ENHANCEMENT)
 * @returns {string} Difficulty band label (e.g. "Low", "Medium", "High")
 */
function getStandardDifficultyLabel(habitat, creationOrEnhancement) {
  validateHabitat(habitat)
  validateHabitatChange(creationOrEnhancement)
  return lookupHabitatDifficultyLabel(habitat, creationOrEnhancement)
}

export {
  getConditionMultiplier,
  getTimeToTargetValue,
  getTimeMultiplier,
  getDifficultyLabel,
  getDifficultyMultiplier,
  getStandardDifficultyLabel,
  lookupHabitatDifficultyLabel
}
