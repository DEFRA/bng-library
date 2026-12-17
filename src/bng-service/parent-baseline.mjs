/**
 * A post-intervention feature's baseline values, taken from its parent.
 *
 * Up to template version 1.0 each post-intervention row carried a locked copy
 * of its baseline parent's values: the Baseline columns, Irreplaceable
 * Habitat, and the parent's Length as Baseline Length. From version 1.1 the
 * row holds only post-intervention values, and names its parent by
 * parent_uuid (BMD-1255). A reader that needs the baseline side of a row
 * fills it in from the parent here, so a version 1.1 row reads as the same
 * site's version 1.0 row does.
 *
 * A column the row already holds is never replaced: a version 1.0 row keeps
 * its own copy, whatever it says. A row with no parent, or whose parent_uuid
 * names no baseline feature, gains nothing. Nor does a Newly Planted tree: it
 * is a new tree, even planted in a felled one's place, and the template's
 * baseline tree lists offer a Newly Planted tree only N/A, whatever its
 * parent was. The template fills nothing else in for a row with no
 * baseline: a reader takes a blank as "no baseline habitat", as it takes
 * the "To be created" and "N/A" a version 1.0 row holds.
 */

import { FEATURE_UUID, PARENT_UUID } from './schema.mjs'

const BASELINE_PREFIX = 'Baseline '
const IRREPLACEABLE = 'Irreplaceable Habitat'
const LENGTH = 'Length'
const BASELINE_LENGTH = 'Baseline Length'
const CATEGORY = 'Category'
const NEWLY_PLANTED = 'Newly Planted'

/** True for a row that takes no baseline values from its parent. */
const inheritsNothing = (row) => row[CATEGORY] === NEWLY_PLANTED

/** True for a column a post-intervention row inherits from its parent. */
export const isInheritedColumn = (column) =>
  column.startsWith(BASELINE_PREFIX) || column === IRREPLACEABLE

/**
 * The values a post-intervention row inherits from its baseline parent row,
 * by column, as a version 1.0 row holds them.
 *
 * @param {Record<string, unknown>} parent  a baseline row
 * @returns {Record<string, unknown>}
 */
export function inheritedFromParent(parent) {
  const values = Object.fromEntries(
    Object.entries(parent).filter(([column]) => isInheritedColumn(column))
  )
  if (parent[LENGTH] !== undefined) {
    values[BASELINE_LENGTH] = parent[LENGTH]
  }
  return values
}

/**
 * The post-intervention rows, each with the inherited columns it lacks
 * filled in from its parent: the baseline row whose feature_uuid its
 * parent_uuid names. Rows are copied, not changed.
 *
 * @template {Record<string, unknown>} Row
 * @param {Record<string, unknown>[]} baselineRows  the baseline table's rows
 * @param {Row[]} postRows  the post-intervention table's rows
 * @returns {Row[]}
 */
export function withParentBaseline(baselineRows, postRows) {
  const parents = new Map(
    baselineRows
      .filter((row) => row[FEATURE_UUID] != null)
      .map((row) => [row[FEATURE_UUID], row])
  )
  return postRows.map((row) => {
    const parent =
      row[PARENT_UUID] == null || inheritsNothing(row)
        ? null
        : parents.get(row[PARENT_UUID])
    if (!parent) {
      return { ...row }
    }
    const missing = Object.entries(inheritedFromParent(parent)).filter(
      ([column]) => !(column in row)
    )
    return { ...Object.fromEntries(missing), ...row }
  })
}
