/**
 * A template table's rows as a reader sees them: from template version 1.1
 * (BMD-1255) a post-intervention row holds no baseline values, so it takes
 * them from its parent, as a version 1.0 row held them. A baseline table's
 * rows, or a version 1.0 file's, are read as they are.
 */

import { withParentBaseline } from '../src/bng-service/parent-baseline.mjs'

const POST_INTERVENTION = ' Post-Intervention'

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} table
 * @param {string} [where]  an SQL condition on the table's own columns
 */
export function templateRows(db, table, where = '1') {
  const rows = db
    .prepare(`SELECT * FROM "${table}" WHERE ${where} ORDER BY fid`)
    .all()
  if (!table.endsWith(POST_INTERVENTION)) {
    return rows
  }
  const baseline = `${table.slice(0, -POST_INTERVENTION.length)} Baseline`
  return withParentBaseline(
    db.prepare(`SELECT * FROM "${baseline}"`).all(),
    rows
  )
}
