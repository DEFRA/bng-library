/**
 * Hedgerows and watercourses a workbook site could not draw, named with why.
 *
 * A line is laid inside the red line, which is sized to the site's area
 * habitats alone, and one longer than that area holds (`maxLineLengthM` in
 * `workbook-layers-lines.mjs`) gets no line. Left there, the row would be
 * missing from the file without a word; both formats fail instead, naming
 * each row, its length, the site's area and the most it holds (BMD-1281).
 */

import { maxLineLengthM } from './workbook-layers-lines.mjs'

const METRES_PER_KM = 1000
const SQ_M_PER_HA = 10000
const KM_DECIMALS = 3
const M_DECIMALS = 1
const HA_DECIMALS = 4

const decimal = (value, maximumFractionDigits) =>
  value.toLocaleString('en-GB', { maximumFractionDigits })

/** A length in metres as a reader would write it: `23 km`, `674.4 m`. */
export function formatLength(lengthM) {
  if (lengthM >= METRES_PER_KM) {
    return `${decimal(lengthM / METRES_PER_KM, KM_DECIMALS)} km`
  }
  return `${decimal(lengthM, M_DECIMALS)} m`
}

/** An area in square metres as hectares: `1 ha`, `0.25 ha`. */
export function formatSiteArea(areaM2) {
  return `${decimal(areaM2 / SQ_M_PER_HA, HA_DECIMALS)} ha`
}

/**
 * Why a hedgerow or watercourse row got no line. A post-intervention row
 * drawn from a baseline line that was never drawn has none to draw from;
 * any other row with length got none because it is longer than the site
 * holds.
 */
function whyNotDrawn(row, siteAreaM2, baselineCoordsByRef) {
  if (
    baselineCoordsByRef &&
    row.retention !== 'Created' &&
    row.baselineRef != null &&
    !baselineCoordsByRef.has(row.baselineRef)
  ) {
    return 'drawn from a baseline line that could not be placed'
  }
  if (!(row.lengthM > 0)) {
    return 'with no length'
  }
  return `${formatLength(row.lengthM)} long, too long to fit inside the ${formatSiteArea(siteAreaM2)} site, which holds a line of at most ${formatLength(maxLineLengthM(siteAreaM2))}`
}

/**
 * The rows of one linear layer and stage that got no line, each named as
 * `<label> <ref>, <why>`, as `Hedgerows Baseline HG001, 23 km long, too
 * long to fit inside the 1 ha site, which holds a line of at most 10 km`.
 *
 * @param {object} options
 * @param {object[]} options.rows the layer's rows at this stage
 * @param {(Array|null)[]} options.coords each row's line, null for none
 * @param {string} options.label the layer and stage, as `Hedgerows Baseline`
 * @param {number} options.siteAreaM2 the area the red line encloses, as
 *   `polygonArea` measures the ring the lines were drawn in
 * @param {Map<string, Array>} [options.baselineCoordsByRef] post-intervention
 *   only: the baseline lines drawn, by the workbook's baseline ref
 * @returns {string[]}
 */
export function linesNotDrawn({
  rows,
  coords,
  label,
  siteAreaM2,
  baselineCoordsByRef
}) {
  return rows
    .filter((_, i) => !coords[i])
    .map(
      (row) =>
        `${label} ${row.ref}, ${whyNotDrawn(row, siteAreaM2, baselineCoordsByRef)}`
    )
}
