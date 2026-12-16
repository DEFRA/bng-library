/**
 * Turn a GeoPackage into metric workbook rows.
 *
 * This is the inverse of the workbook-driven generator in src/workbook/: one
 * scenario produces the GeoPackage, and this derives the matching workbook
 * from it, so the two can never drift. Only the BNG Service template format
 * is read (`bng-service-rows.mjs`): the service takes no other, so a workbook
 * describing a legacy file would describe nothing a user can upload.
 *
 * Values are passed through as the GeoPackage holds them, bar the few known
 * spelling differences in WORKBOOK_SPELLINGS. Whether the workbook accepts
 * them is `checkVocabulary`'s job, not this module's — converting them any
 * more loosely would hide exactly the mismatches worth finding.
 */

import { openGeoPackageReadonly } from '../gpkg-io/index.mjs'
import {
  BNG_SERVICE_MARKER,
  isBngServiceGeoPackage,
  workbookRowsFromBngServiceDb
} from './bng-service-rows.mjs'

export { WORKBOOK_SPELLINGS } from './workbook-values.mjs'

/**
 * Read a GeoPackage in the BNG Service template format, which holds both
 * stages, into rows for each input sheet.
 *
 * @param {string} path
 * @returns {{ rows: Record<string, object[]>, notes: string[] }} rows keyed
 *   as METRIC_SHEETS is, each row keyed by that sheet's column names
 * @throws {Error} for a file not in the BNG Service template format
 */
export function workbookRowsFromGeoPackage(path) {
  const db = openGeoPackageReadonly(path)
  try {
    if (!isBngServiceGeoPackage(db)) {
      throw new Error(
        `${path} is not in the BNG Service template format (it has no "${BNG_SERVICE_MARKER}" table): a metric workbook is derived only from a BNG Service template file`
      )
    }
    return workbookRowsFromBngServiceDb(db)
  } finally {
    db.close()
  }
}
