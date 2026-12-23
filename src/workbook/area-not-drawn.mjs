/**
 * Post-intervention area habitats a workbook site could not draw at their
 * size, named with why.
 *
 * A created habitat is drawn on the ground its metric loses. When the metric
 * creates more than it loses, there is not enough of that ground, and the
 * habitat used to be drawn smaller than its row without a word, the run still
 * reporting success. Left there, the file would hold the wrong area; the
 * BNG Service route fails instead, naming each such row, its area, the area
 * it could be given and the exact difference (BMD-1268 AC3), as a row that
 * gets no shape at all already fails. It allows no more than the 0.01 m²
 * the generator is held to, so a metric over by even a rounding is named:
 * the file could not hold the habitat at its metric area. The legacy route
 * is left as it was: it still draws green walls as parcels on lost ground
 * (BMD-1268 left it unchanged), so a check there would refuse every metric
 * that creates a wall.
 */

import { areaSquareMetres } from '../measure/index.mjs'

const SQ_M_PER_HA = 10000
// How far short of its row a parcel may be drawn: the area tolerance the
// generator is held to (BMD-1278 BR1). Parcels are drawn to within about a
// thousandth of a square metre, so any larger shortfall is the metric's, not
// the drawing's.
export const SHORTFALL_TOLERANCE_M2 = 0.01
const HA_DECIMALS = 6
const M2_DECIMALS = 2
// The Statutory Metric's own check passes a site whose created and lost area
// differ by up to this much (A-2, cell G2).
const METRIC_AREA_ALLOWANCE_HA = 0.01

const decimal = (value, maximumFractionDigits) =>
  value.toLocaleString('en-GB', { maximumFractionDigits })
const hectares = (m2) => `${decimal(m2 / SQ_M_PER_HA, HA_DECIMALS)} ha`
const squareMetres = (m2) => `${decimal(m2, M2_DECIMALS)} m²`

// A habitat cell is a bare ring or a polygon's rings (with holes).
const polygonOf = (cell) =>
  typeof cell[0][0] === 'number'
    ? { type: 'Polygon', coordinates: [cell] }
    : { type: 'Polygon', coordinates: cell }

/**
 * The created habitat as the user's metric records it: its type, its whole
 * area and its ref on the A-2 sheet, and the part of it this row holds when
 * the habitat was split across lost parcels. A post-intervention ref (H003a)
 * is the generator's, and a piece's area is in no cell of the workbook.
 */
function createdHabitat(row) {
  const source = row.created
  const type = row.proposed?.type ?? 'habitat'
  if (!source) {
    return `created as ${hectares(row.area * SQ_M_PER_HA)}`
  }
  const whole = `the ${type} created as ${hectares(source.area * SQ_M_PER_HA)} (A-2 Ref ${source.ref})`
  return row.area === source.area
    ? `${whole.replace(/^the /, '')},`
    : `a ${hectares(row.area * SQ_M_PER_HA)} piece of ${whole}, split across lost parcels,`
}

function whyShort(row, drawnM2) {
  const wantedM2 = row.area * SQ_M_PER_HA
  const shortM2 = wantedM2 - drawnM2
  const drawn = `but only ${hectares(drawnM2)} could be drawn, ${hectares(shortM2)} (${squareMetres(shortM2)}) short`
  if (row.retention !== 'Created') {
    return `${hectares(wantedM2)} in the metric, ${drawn}`
  }
  return (
    `${createdHabitat(row)} ${drawn}: the metric creates more area habitat ` +
    `than it loses, so reduce the created area by that much. The metric's ` +
    `own check allows up to ${METRIC_AREA_ALLOWANCE_HA} ha between them, so ` +
    `it may still say "Area Acceptable"`
  )
}

/**
 * The post-intervention area habitats that got no shape, or a shape smaller
 * than their row by more than 0.01 m², each named as
 * `<label> <ref>` or `<label> <ref>, <why>`. Rows with no area of their own,
 * as the blank parcels written for lost ground nothing is created on, are left
 * out.
 *
 * @param {object} options
 * @param {object[]} options.rows the post-intervention area habitat rows
 * @param {(Array|null)[]} options.cells each row's cell, null for none
 * @param {string} options.label the layer and stage, as `Area Habitats
 *   Post-Intervention`
 * @returns {string[]}
 */
export function areasNotDrawn({ rows, cells, label }) {
  const missing = []
  rows.forEach((row, i) => {
    const cell = cells[i]
    if (!cell) {
      missing.push(`${label} ${row.ref}`)
      return
    }
    if (!(row.area > 0)) {
      return
    }
    const drawnM2 = areaSquareMetres(polygonOf(cell))
    if (row.area * SQ_M_PER_HA - drawnM2 > SHORTFALL_TOLERANCE_M2) {
      missing.push(`${label} ${row.ref}, ${whyShort(row, drawnM2)}`)
    }
  })
  return missing
}
