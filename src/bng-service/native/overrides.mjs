/**
 * The row overrides a native BNG Service site takes: the legacy generator's
 * keys (see `generateOne`), plus the template-only fields, checked so a
 * mistyped or meaningless key fails loudly instead of being ignored.
 *
 * - `habitatRef` names an area habitat's Habitat Ref (`parcelRef` too).
 * - Strategic significance is `Low` or `High`, or the legacy wording.
 * - An area habitat's `Lost` is a creation in a new broad type, written as
 *   Created; a hedgerow, watercourse or tree that is `Lost` is removed.
 * - A Created tree that `replants` an earlier, felled one stands on its point
 *   and is linked to it as its parent.
 * - A Created tree that `worsens` an earlier Lost one is that tree recorded
 *   as lost and created again in a lower condition: it stands on its point,
 *   is linked to it as its parent, and is Category Existing.
 * - A tree's `count` is refused: the template has no Count column, and the
 *   service reads each tree point as one tree, so a count cannot be written.
 * - A tree's `proposedRuralOrUrban`, `Urban` or `Rural`, is its own setting
 *   where it switches from its baseline one, which only an Enhanced tree may
 *   do, so it is refused on any tree not pinned Enhanced.
 * - `$comment` keys document a row and are ignored.
 */

const COMMON = [
  'retention',
  'baselineCondition',
  'proposedCondition',
  'baselineStrategicSignificance',
  'proposedStrategicSignificance',
  'advanceYears',
  'delayYears',
  'incomplete',
  'irreplaceable',
  'comment',
  'postInterventionComment'
]
const LINES = ['lengthRange', 'sameLineAs']
const KEYS = {
  habitats: new Set([
    ...COMMON,
    'habitatFullName',
    'proposedHabitatFullName',
    'parcelRef',
    'habitatRef'
  ]),
  hedgerows: new Set([...COMMON, ...LINES, 'hedgeType', 'proposedHedgeType']),
  rivers: new Set([
    ...COMMON,
    ...LINES,
    'riverType',
    'proposedRiverType',
    'baselineWaterEncroachment',
    'baselineRiparianEncroachment',
    'proposedWaterEncroachment',
    'proposedRiparianEncroachment'
  ]),
  trees: new Set([
    ...COMMON,
    'treeSize',
    'treeType',
    'ruralOrUrban',
    'proposedRuralOrUrban',
    'replants',
    'worsens'
  ]),
  verticalHabitats: new Set([
    'habitatFullName',
    'retention',
    'baselineCondition',
    'proposedCondition',
    'proposedHabitatFullName',
    'area',
    'comment',
    'postInterventionComment'
  ])
}
const DOC_KEY = '$comment'
const TREE_COUNT = 'count'

const PROPOSED_TREE_SETTING = 'proposedRuralOrUrban'
const TREE_SETTINGS = new Set(['Urban', 'Rural'])

/**
 * A pinned proposed setting must be Urban or Rural, on a tree pinned
 * Enhanced: the tree draw writes any other tree in its baseline setting, so
 * the pin would otherwise be dropped unseen.
 */
function checkProposedTreeSetting(row, index) {
  if (!(PROPOSED_TREE_SETTING in row)) {
    return
  }
  const value = row[PROPOSED_TREE_SETTING]
  if (!TREE_SETTINGS.has(value)) {
    throw new Error(
      `trees row ${index}: ${PROPOSED_TREE_SETTING} ${JSON.stringify(value)} is not "Urban" or "Rural"`
    )
  }
  if (row.retention !== 'Enhanced') {
    throw new Error(
      `trees row ${index}: only a tree pinned Enhanced may switch between Urban and Rural, so ${PROPOSED_TREE_SETTING} needs retention "Enhanced"`
    )
  }
}

function checkRow(layer, row, index) {
  if (layer === 'trees' && TREE_COUNT in row) {
    throw new Error(
      `trees row ${index}: a tree's count cannot be written in the BNG Service format: it has no Count column, so each tree point is one tree`
    )
  }
  if (layer === 'trees') {
    checkProposedTreeSetting(row, index)
  }
  for (const key of Object.keys(row)) {
    if (key !== DOC_KEY && !KEYS[layer].has(key)) {
      throw new Error(
        `${layer} row ${index}: unknown override "${key}" for the BNG Service format`
      )
    }
  }
}

function normaliseRow(layer, row, index) {
  if (!row) {
    return row
  }
  checkRow(layer, row, index)
  if (layer === 'habitats' && row.habitatRef !== undefined) {
    if (row.parcelRef !== undefined && row.parcelRef !== row.habitatRef) {
      throw new Error(
        `habitats row ${index}: habitatRef "${row.habitatRef}" and parcelRef "${row.parcelRef}" differ`
      )
    }
    const { habitatRef, ...rest } = row
    return { ...rest, parcelRef: habitatRef }
  }
  return row
}

/**
 * The overrides with each row checked and `habitatRef` read as `parcelRef`.
 *
 * @param {Record<string, object[]>} overrides  per-layer rows
 * @returns {Record<string, object[]>}
 */
export function normaliseOverrides(overrides = {}) {
  const normalised = {}
  for (const [layer, rows] of Object.entries(overrides)) {
    if (!KEYS[layer]) {
      throw new Error(
        `unknown override layer "${layer}" for the BNG Service format`
      )
    }
    normalised[layer] = (rows ?? []).map((row, index) =>
      normaliseRow(layer, row, index)
    )
  }
  return normalised
}
