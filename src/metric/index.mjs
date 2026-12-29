export {
  CONDITION_SCORES,
  DIFFICULTY_MULTIPLIER,
  DISTINCTIVENESS_CATEGORIES,
  DISTINCTIVENESS_SCORES,
  HABITAT_DIFFICULTY,
  HEDGEROW_CONDITION_SCORES,
  HEDGEROW_DISTINCTIVENESS_CATEGORIES,
  HEDGEROW_DISTINCTIVENESS_SCORES,
  INDIVIDUAL_TREE_AREA_HECTARES,
  STRATEGIC_SIGNIFICANCE_MULTIPLIER,
  TIME_TO_TARGET_CREATION,
  TIME_TO_TARGET_ENHANCEMENT,
  TIME_TO_TARGET_MULTIPLIER,
  WATERCOURSE_CONDITION_SCORES,
  WATERCOURSE_DISTINCTIVENESS_CATEGORIES,
  WATERCOURSE_DISTINCTIVENESS_SCORES,
  WATERCOURSE_ENCROACHMENT_MULTIPLIER,
  WATERCOURSE_RIPARIAN_ENCROACHMENT_MULTIPLIER
} from './reference-constants.mjs'

export { BaselineLookupError } from './errors.mjs'
export { roundToSigFigs, MAX_SIG_FIGS } from './utils.mjs'
export { calculateAreaHabitatBaseline } from './baseline.mjs'
export { calculatePostInterventionNetUnitChanges } from './net-unit-change.mjs'
export { getIndividualTreeAreaHectares } from './tree.mjs'
export {
  calculateHedgerowBaseline,
  calculateWatercourseBaseline
} from './linear-baseline.mjs'
export {
  calculateRetainedAreaHabitatPostIntervention,
  calculateCreatedAreaHabitatPostIntervention,
  calculateEnhancedAreaHabitatPostIntervention
} from './post-intervention.mjs'
export {
  calculateRetainedHedgerowPostIntervention,
  calculateCreatedHedgerowPostIntervention,
  calculateEnhancedHedgerowPostIntervention
} from './hedgerow-post-intervention.mjs'
export {
  calculateRetainedWatercoursePostIntervention,
  calculateCreatedWatercoursePostIntervention,
  calculateEnhancedWatercoursePostIntervention
} from './watercourse-post-intervention.mjs'
export {
  isRecognisedEncroachmentValue,
  normaliseEncroachmentLabel
} from './linear-resolvers.mjs'
export {
  getStandardDifficultyLabel,
  resolveDistinctiveness
} from './multipliers.mjs'
export { getHedgerowStandardDifficultyLabel } from './linear-hedgerow-multipliers.mjs'
export { getWatercourseStandardDifficultyLabel } from './linear-watercourse-multipliers.mjs'
export {
  isRecognisedStrategicSignificance,
  isValidProposedStrategicSignificance,
  resolveStrategicSignificance
} from './strategic-significance.mjs'
export {
  calculateHabitatNetUnitChanges,
  calculateBandTradingFigures,
  calculateCumulativeAvailability,
  combineTradingRuleStatuses,
  sumDeficit,
  sumNetChange,
  sumSurplus,
  TRADING_RULE_MET,
  TRADING_RULE_NOT_MET,
  tradingRuleStatus,
  resolveWatercourseDistinctiveness,
  calculateWatercourseTradingRules
} from './trading-rules.mjs'
export {
  broadHabitatOf,
  calculateAreaHabitatTradingRules,
  MERGED_INTERTIDAL_BROAD_HABITAT
} from './area-trading-rules.mjs'
export { deriveAreaHabitatTradingRuleStatuses } from './area-trading-rules-statuses.mjs'
export {
  checkEnhancement,
  enhancementRulesFor,
  ENHANCEMENT_KIND,
  ENHANCEMENT_NOT_CHECKED_REASON,
  ENHANCEMENT_RULE
} from './enhancement-rules.mjs'
export {
  MVS_ONLY_UNENHANCEABLE_BASELINES,
  UNENHANCEABLE_BASELINE,
  unenhanceableBaseline
} from './unenhanceable-baselines.mjs'
export { calculateHedgerowTradingRules } from './hedgerow-trading-rules.mjs'
export {
  MAX_YEARS,
  MAX_YEARS_PLUS,
  MIN_YEARS,
  OVER_MAX_YEARS
} from './validate.mjs'
