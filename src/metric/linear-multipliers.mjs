// Facade re-exporting the Creation/Enhancement linear multiplier helpers
// (split across linear-multiplier-shared.js, linear-creation-multipliers.js
// and linear-enhancement-multipliers.js to stay under the file-size limit)
// under their original names, so hedgerow/watercourse wrapper modules keep
// importing from a single place.
export {
  HEDGEROW_CONFIG,
  WATERCOURSE_CONFIG,
  getLinearStandardDifficultyLabel
} from './linear-multiplier-shared.mjs'
export {
  getLinearCreationDifficultyLabel,
  getLinearCreationDifficultyMultiplier,
  getLinearCreationTimeMultiplier,
  getLinearCreationTimeToTargetValue
} from './linear-creation-multipliers.mjs'
export {
  getLinearEnhancementDifficultyLabel,
  getLinearEnhancementDifficultyMultiplier,
  getLinearEnhancementTimeMultiplier,
  getLinearEnhancementTimeToTargetValue
} from './linear-enhancement-multipliers.mjs'
