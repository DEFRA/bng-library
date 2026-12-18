/**
 * Draw a synthetic site's individual trees: points inside the red line, each
 * with its size, setting, type, retention, conditions and years.
 */

import { pick, pickInteriorPoint } from '../../geometry.mjs'
import { RETENTION_CREATED, RETENTION_LOST } from '../../retention.mjs'
import {
  BASELINE_STRATEGIC_SIGNIFICANCE,
  LOCATIONS,
  PROPOSED_STRATEGIC_SIGNIFICANCE,
  SPATIAL_RISK_HABITAT,
  TREE_TYPES
} from '../synthetic-constants.mjs'
import { AREA } from '../valid-draws.mjs'
import {
  drawConditions,
  overrideOr,
  RETENTION_ENHANCED,
  resolveAdvanceDelay,
  resolveProposed,
  syntheticRef
} from './rules.mjs'

const MAX_TREE_ADVANCE_YEARS = 3
const MAX_TREE_DELAY_YEARS = 2
const TREE_COUNT_DEFAULT = 1

export const TREE_SIZES = ['Small', 'Medium', 'Large', 'Very large']
// The two individual-tree habitat types: each tree is Urban or Rural. The
// legacy writer spells them as the template's list does ("Urban tree").
const TREE_RURAL_URBAN = ['Urban', 'Rural']

// An individual tree's retention values that carry a real baseline, so the
// seeded non-created trees draw from these only.
const TREE_RETENTION_WITH_BASELINE = ['Retained', 'Enhanced', 'Lost']

// One tree is deterministically seeded Created, so any fixture large enough to
// reach it exercises the newly planted branch without relying on the
// retention draw — the individual-tree mirror of the seeded Created river. It
// sits just past the size-band seeds (indices 0..TREE_SIZES.length-1), which
// keep a real baseline so every size band is still covered.
export const CREATED_TREE_INDEX = TREE_SIZES.length

function pickTreeRetention(index) {
  if (index === CREATED_TREE_INDEX) {
    return RETENTION_CREATED
  }
  return pick(TREE_RETENTION_WITH_BASELINE)
}

/**
 * One tree's values. Each draw is made in the same order whatever the
 * override, so a pinned value never changes what the rest of the site draws.
 */
function drawTree(point, i, override) {
  // Deterministically seed one tree of each size band before falling back to
  // random sizes, so a fixture covers all bands as long as it has at least
  // TREE_SIZES.length trees.
  const drawnSize = i < TREE_SIZES.length ? TREE_SIZES[i] : pick(TREE_SIZES)
  const size = overrideOr(override, 'treeSize', drawnSize)
  // Alternate urban/rural so both habitat types appear once there are at
  // least two trees.
  const ruralOrUrban = overrideOr(
    override,
    'ruralOrUrban',
    TREE_RURAL_URBAN[i % TREE_RURAL_URBAN.length]
  )
  const type = overrideOr(override, 'treeType', pick(TREE_TYPES))
  const retention = override?.retention ?? pickTreeRetention(i)
  // An Enhanced tree may be switched to the other setting (BMD-1243); every
  // other tree keeps its own, whatever it is pinned. It takes no draw, and
  // urban and rural trees share their conditions, so the conditions are drawn
  // in the baseline setting whatever it is: pinning it changes nothing else
  // the site draws.
  const proposedRuralOrUrban =
    retention === RETENTION_ENHANCED
      ? overrideOr(override, 'proposedRuralOrUrban', ruralOrUrban)
      : ruralOrUrban
  const treeHabitat = `Individual trees - ${ruralOrUrban} tree`
  const conditions = drawConditions(
    AREA,
    treeHabitat,
    treeHabitat,
    retention,
    override
  )
  // Only a newly planted (Created) tree carries creation-in-advance / delay
  // years, and at most one of the pair.
  const [advanceYears, delayYears] = resolveAdvanceDelay(
    override,
    retention,
    MAX_TREE_ADVANCE_YEARS,
    MAX_TREE_DELAY_YEARS
  )
  const proposedSize = retention === 'Lost' ? pick(TREE_SIZES) : size
  const drawnSignificance = pick(PROPOSED_STRATEGIC_SIGNIFICANCE)
  const proposedType = retention === 'Lost' ? pick(TREE_TYPES) : type
  const location = pick(LOCATIONS)
  const spatialRisk = pick(SPATIAL_RISK_HABITAT)
  return {
    point,
    ref: syntheticRef('T', i),
    size,
    ruralOrUrban,
    proposedRuralOrUrban,
    type,
    retention,
    baselineCondition: overrideOr(
      override,
      'baselineCondition',
      conditions.baseline
    ),
    baselineSignificance: overrideOr(
      override,
      'baselineStrategicSignificance',
      BASELINE_STRATEGIC_SIGNIFICANCE
    ),
    proposedSize,
    proposedCondition: resolveProposed(
      override,
      'proposedCondition',
      conditions.proposed
    ),
    proposedSignificance: resolveProposed(
      override,
      'proposedStrategicSignificance',
      drawnSignificance
    ),
    proposedType,
    location,
    advanceYears,
    delayYears,
    spatialRisk,
    count: overrideOr(override, 'count', TREE_COUNT_DEFAULT)
  }
}

/**
 * The row index a `replants` or `worsens` value names ("T001" is the first
 * trees row), or null when it is not of that form. The catalogue reads them
 * with it too. It names a row by its position, as the generator numbers the
 * rows, not a drawn Habitat Ref: a tree that worsens takes the ref of the
 * tree it is, so the ref its own position would give is in no file.
 */
export function replantedTreeIndex(ref) {
  const match = /^T(\d+)$/.exec(ref ?? '')
  return match ? Number(match[1]) - 1 : null
}

/**
 * The two ways a Created tree takes an earlier, Lost tree's point: planted in
 * its place (`replants`), or the same tree recorded as lost and created again
 * in a lower condition (`worsens`, guide, "Habitat retention").
 */
export const TREE_LINKS = Object.freeze(['replants', 'worsens'])

/**
 * The earlier, Lost tree a row's `replants` or `worsens` names by its
 * position (replantedTreeIndex), and which of
 * the two it is, or null when the row has neither. Throws where the pin
 * cannot mean either. A tree that worsens takes the Lost tree's size, type
 * and setting (`linkedTree`); its condition and timing are the caller's, which
 * the catalogue holds to a degrade's (checkWorsenedTrees).
 */
function replacedTree(trees, tree, override) {
  const links = TREE_LINKS.filter((link) => override?.[link] !== undefined)
  if (links.length === 0) {
    return null
  }
  const where = `trees row ${trees.length}`
  if (links.length > 1) {
    throw new Error(`${where}: takes replants or worsens, not both`)
  }
  const [link] = links
  const pin = `${where}: ${link} ${JSON.stringify(override[link])}`
  if (tree.retention !== RETENTION_CREATED) {
    throw new Error(`${pin}: only a Created tree takes another's place`)
  }
  const replaced = trees[replantedTreeIndex(override[link])]
  if (replaced?.retention !== RETENTION_LOST) {
    throw new Error(`${pin}: must name an earlier tree that is Lost`)
  }
  return { link, replaced }
}

/**
 * A Created tree that takes a Lost one's point. One that `worsens` is that
 * tree, so it also takes its Habitat Ref, as the template's copy button
 * writes it, and its size, type and setting, whatever the row drew: taken
 * after the draw, so the rest of the site draws as it would without the pin.
 */
function linkedTree(tree, { link, replaced }) {
  const placed = { ...tree, point: replaced.point, [link]: replaced.ref }
  if (link !== 'worsens') {
    return placed
  }
  return {
    ...placed,
    ref: replaced.ref,
    size: replaced.size,
    proposedSize: replaced.size,
    type: replaced.type,
    proposedType: replaced.type,
    ruralOrUrban: replaced.ruralOrUrban,
    proposedRuralOrUrban: replaced.ruralOrUrban
  }
}

/**
 * `count` trees inside `boundaryRing`, fewer if no interior point can be
 * found. `perRowOverrides[i]`, if provided, pins values on tree i. A tree
 * pinned with `replants` or `worsens` stands on the point of the earlier tree
 * it names, and records which it is and which tree it names. Its own point is
 * still drawn, so the rest of the site draws as it would without the pin.
 */
export function drawTrees(boundaryRing, count, perRowOverrides) {
  const trees = []
  while (trees.length < count) {
    const point = pickInteriorPoint(boundaryRing)
    if (!point) {
      break
    }
    const override = perRowOverrides?.[trees.length]
    const tree = drawTree(point, trees.length, override)
    const linked = replacedTree(trees, tree, override)
    trees.push(linked ? linkedTree(tree, linked) : tree)
  }
  return trees
}
