/**
 * Metric workbook rows from a GeoPackage in the BNG Service template format,
 * which holds both stages, each kept feature naming its baseline parent.
 */
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const opened = vi.hoisted(() => ({ count: 0 }))
vi.mock('../src/gpkg-io/index.mjs', async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    openGeoPackageReadonly: (...args) => {
      opened.count += 1
      return original.openGeoPackageReadonly(...args)
    }
  }
})

import { generateSyntheticGpkg, setMode } from '../index.mjs'
import {
  workbookRowsFromBngService,
  workbookRowsFromGeoPackage
} from '../src/workbook-writer/index.mjs'
import { WORSE_HABITAT_COMMENT } from '../src/bng-service/template-features.mjs'
import Database from 'better-sqlite3'
import { templateRows } from './template-rows.mjs'

let dir
let file
beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-rows-'))
  file = path.join(dir, 'site.gpkg')
  const { buffer } = generateSyntheticGpkg({
    format: 'bng-service',
    numParcels: 30,
    seed: 4
  })
  writeFileSync(file, buffer)
})
afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

function rows(table, where = '1') {
  const db = new Database(file, { readonly: true })
  try {
    return templateRows(db, table, where)
  } finally {
    db.close()
  }
}

describe('workbook rows from a BNG Service file', () => {
  it('reads it whichever reader is called', () => {
    expect(workbookRowsFromGeoPackage(file)).toEqual(
      workbookRowsFromBngService(file)
    )
  })

  it('has a baseline row per baseline feature', () => {
    const { rows: sheets } = workbookRowsFromBngService(file)
    const areas =
      rows('Area Habitats Baseline').length +
      rows('Vertical Area Habitats Baseline').length +
      rows('Individual Trees Baseline').length
    expect(sheets.habitatBaseline).toHaveLength(areas)
    expect(sheets.hedgerowBaseline).toHaveLength(
      rows('Hedgerows Baseline').length
    )
  })

  it('writes strategic significance in the workbook’s words', () => {
    const { rows: sheets } = workbookRowsFromBngService(file)
    const words = new Set(
      sheets.habitatBaseline.map((r) => r.strategicSignificance)
    )
    expect(words).toEqual(
      new Set(['Area/compensation not in local strategy/ no local strategy'])
    )
  })

  it('places a hedge that gets worse in part: its Retained part kept, its worse part created', () => {
    const parts = rows(
      'Hedgerows Post-Intervention',
      `"Habitat Ref" LIKE '%b' AND Comment = '${WORSE_HABITAT_COMMENT}'`
    )
    expect(parts).toHaveLength(1)
    const [worse] = parts
    const parentRef = worse['Parent Ref']
    const { rows: sheets } = workbookRowsFromBngService(file)
    const baseline = sheets.hedgerowBaseline.find(
      (r) => r.reference === parentRef
    )
    const kept = rows(
      'Hedgerows Post-Intervention',
      `"Habitat Ref" = '${parentRef}a'`
    )[0]
    expect(baseline.retained).toBeCloseTo(kept.Length / 1000, 9)
    expect(baseline.retained).toBeLessThan(baseline.size)
    const creation = sheets.hedgerowCreation.find(
      (r) => r.reference === worse['Habitat Ref']
    )
    expect(creation.advanceYears).toBe('30+')
    expect(creation.size).toBeCloseTo(worse.Length / 1000, 9)
  })

  it('places a vertical area habitat by its typed area, in hectares', () => {
    const [vertical] = rows('Vertical Area Habitats Baseline')
    const { rows: sheets } = workbookRowsFromBngService(file)
    const row = sheets.habitatBaseline.find(
      (r) => r.reference === vertical['Habitat Ref']
    )
    expect(row.size).toBe(vertical.Area)
  })
})

/** A copy of the site with `sql` run on it, as a user's file could be. */
function edited(name, sql) {
  const copy = path.join(dir, `${name}.gpkg`)
  copyFileSync(file, copy)
  const db = new Database(copy)
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
  return copy
}

const HEDGES = 'Hedgerows Post-Intervention'
const WATERCOURSES = 'Watercourses Post-Intervention'

describe('the edge cases a user’s file can hold', () => {
  it('opens the file once, whichever reader is called', () => {
    opened.count = 0
    workbookRowsFromGeoPackage(file)
    expect(opened.count).toBe(1)
  })

  it('places a hedge by its remaining length when part of it is removed', () => {
    const [worse] = rows(
      HEDGES,
      `"Habitat Ref" LIKE '%b' AND Comment = '${WORSE_HABITAT_COMMENT}'`
    )
    const parentRef = worse['Parent Ref']
    const kept = rows(HEDGES, `"Habitat Ref" = '${parentRef}a'`)[0]
    const shorter = edited(
      'shorter-hedge',
      `DELETE FROM "${HEDGES}" WHERE "Habitat Ref" = '${worse['Habitat Ref']}'`
    )
    const { rows: sheets } = workbookRowsFromBngService(shorter)
    const baseline = sheets.hedgerowBaseline.find(
      (r) => r.reference === parentRef
    )
    expect(baseline.retained).toBeCloseTo(kept.Length / 1000, 9)
    expect(baseline.retained).toBeLessThan(baseline.size)
  })

  it('reads a numbered retention, and notes one it does not recognise', () => {
    const [enhanced] = rows(HEDGES, `"Retention Category" = 'Enhanced'`)
    const [worse] = rows(
      HEDGES,
      `"Retention Category" = 'Created' AND parent_uuid IS NOT NULL AND "Habitat Ref" NOT LIKE '%b'`
    )
    const changed = edited(
      'retention-values',
      `UPDATE "${HEDGES}" SET "Retention Category" = '2. Enhanced'
         WHERE "Habitat Ref" = '${enhanced['Habitat Ref']}';
       UPDATE "${HEDGES}" SET "Retention Category" = 'Kept'
         WHERE "Habitat Ref" = '${worse['Habitat Ref']}';`
    )
    const { rows: sheets, notes } = workbookRowsFromBngService(changed)
    const row = (ref) =>
      sheets.hedgerowBaseline.find((r) => r.reference === ref)
    expect(row(enhanced['Parent Ref']).enhanced).toBeCloseTo(
      row(enhanced['Parent Ref']).size,
      9
    )
    expect(row(worse['Parent Ref']).retained).toBeUndefined()
    expect(
      sheets.hedgerowCreation.filter(
        (r) => r.reference === worse['Habitat Ref']
      )
    ).toEqual([])
    expect(notes).toEqual([
      expect.stringMatching(
        new RegExp(
          `${worse['Habitat Ref']}: unrecognised retention category "Kept"`
        )
      )
    ])
  })

  it('counts a watercourse Enhanced whole as drawn, whatever its Enhancement Type', () => {
    const [realigned] = rows(
      WATERCOURSES,
      `"Enhancement Type" = 'Enhanced by Realignment'`
    )
    expect(realigned.Length).toBeGreaterThan(realigned['Baseline Length'])
    const standard = edited(
      'standard-enhancement',
      `UPDATE "${WATERCOURSES}" SET "Enhancement Type" = 'Standard Enhancement'
         WHERE "Habitat Ref" = '${realigned['Habitat Ref']}'`
    )
    for (const source of [file, standard]) {
      const { rows: sheets } = workbookRowsFromBngService(source)
      const baseline = sheets.watercourseBaseline.find(
        (r) => r.reference === realigned['Parent Ref']
      )
      expect(baseline.size).toBeCloseTo(realigned['Baseline Length'] / 1000, 9)
      expect(baseline.enhanced).toBeCloseTo(realigned.Length / 1000, 9)
    }
  })

  it('counts the rest of a shorter Enhanced watercourse as lost', () => {
    const [realigned] = rows(
      WATERCOURSES,
      `"Enhancement Type" = 'Enhanced by Realignment'`
    )
    const [short] = rows(
      WATERCOURSES,
      `Length < ${realigned['Baseline Length']} AND Length > 0`
    )
    const shorter = edited(
      'shorter-watercourse',
      `UPDATE "${WATERCOURSES}" SET geom =
         (SELECT geom FROM "${WATERCOURSES}" WHERE "Habitat Ref" = '${short['Habitat Ref']}')
         WHERE "Habitat Ref" = '${realigned['Habitat Ref']}'`
    )
    const { rows: sheets } = workbookRowsFromBngService(shorter)
    const baseline = sheets.watercourseBaseline.find(
      (r) => r.reference === realigned['Parent Ref']
    )
    expect(baseline.enhanced).toBeCloseTo(short.Length / 1000, 9)
    expect(baseline.enhanced).toBeLessThan(baseline.size)
  })

  it('counts the rest of a shorter Retained watercourse as lost', () => {
    // Baseline Length is the parent's, not a column of the row (BMD-1255).
    const [short] = rows(
      WATERCOURSES,
      `"Retention Category" = 'Retained'`
    ).filter((r) => r.Length < r['Baseline Length'])
    const { rows: sheets } = workbookRowsFromBngService(file)
    const baseline = sheets.watercourseBaseline.find(
      (r) => r.reference === short['Parent Ref']
    )
    expect(baseline.size).toBeCloseTo(short['Baseline Length'] / 1000, 9)
    expect(baseline.retained).toBeCloseTo(short.Length / 1000, 9)
  })

  it('retains a watercourse drawn with no line by its baseline length, and notes it', () => {
    // Baseline Length is the parent's, not a column of the row (BMD-1255).
    const [short] = rows(
      WATERCOURSES,
      `"Retention Category" = 'Retained'`
    ).filter((r) => r.Length < r['Baseline Length'])
    const unmapped = edited(
      'no-retained-watercourse-line',
      `UPDATE "${WATERCOURSES}" SET geom = NULL
         WHERE "Habitat Ref" = '${short['Habitat Ref']}'`
    )
    const { rows: sheets, notes } = workbookRowsFromBngService(unmapped)
    const baseline = sheets.watercourseBaseline.find(
      (r) => r.reference === short['Parent Ref']
    )
    expect(baseline.retained).toBeCloseTo(baseline.size, 9)
    expect(notes).toEqual([
      expect.stringMatching(
        new RegExp(
          `${short['Habitat Ref']}: Retained watercourse with no length drawn`
        )
      )
    ])
  })

  it('enhances a watercourse drawn with no line by its baseline length, and notes it', () => {
    const [realigned] = rows(
      WATERCOURSES,
      `"Enhancement Type" = 'Enhanced by Realignment'`
    )
    const unmapped = edited(
      'no-watercourse-line',
      `UPDATE "${WATERCOURSES}" SET geom = NULL
         WHERE "Habitat Ref" = '${realigned['Habitat Ref']}'`
    )
    const { rows: sheets, notes } = workbookRowsFromBngService(unmapped)
    const baseline = sheets.watercourseBaseline.find(
      (r) => r.reference === realigned['Parent Ref']
    )
    expect(baseline.enhanced).toBeCloseTo(baseline.size, 9)
    expect(
      sheets.watercourseBaseline.filter((r) => r.enhanced > 0)
    ).toHaveLength(sheets.watercourseEnhancement.length)
    const enhancement = sheets.watercourseEnhancement.find(
      (r) => r.reference === realigned['Habitat Ref']
    )
    expect(enhancement.size).toBeCloseTo(baseline.size, 9)
    expect(notes).toEqual([
      expect.stringMatching(
        new RegExp(
          `${realigned['Habitat Ref']}: Enhanced watercourse with no length drawn`
        )
      )
    ])
  })

  it('reads a hedge enhanced in two stretches as one enhancement, sizes summed', () => {
    const [kept] = rows(HEDGES, `"Habitat Ref" LIKE '%a'`)
    const parentRef = kept['Parent Ref']
    const [worse] = rows(HEDGES, `"Habitat Ref" = '${parentRef}b'`)
    const twice = (name, condition) =>
      edited(
        name,
        `UPDATE "${HEDGES}" SET "Retention Category" = 'Enhanced',
           "Proposed Condition" = '${condition}', "Habitat created in advance/years" = '0'
           WHERE "Parent Ref" = '${parentRef}'`
      )
    const same = workbookRowsFromBngService(twice('enhanced-twice', 'Good'))
    const baseline = same.rows.hedgerowBaseline.find(
      (r) => r.reference === parentRef
    )
    const [enhancement] = same.rows.hedgerowEnhancement.filter((r) =>
      r.reference.startsWith(parentRef)
    )
    expect(same.notes).toEqual([])
    expect(baseline.enhanced).toBeCloseTo(
      (kept.Length + worse.Length) / 1000,
      9
    )
    expect(enhancement.size).toBeCloseTo(baseline.enhanced, 12)
    expect(enhancement.condition).toBe('Good')

    const different = edited(
      'enhanced-differently',
      `UPDATE "${HEDGES}" SET "Retention Category" = 'Enhanced',
         "Proposed Condition" = 'Good', "Habitat created in advance/years" = '0'
         WHERE "Parent Ref" = '${parentRef}';
       UPDATE "${HEDGES}" SET "Proposed Condition" = 'Moderate'
         WHERE "Habitat Ref" = '${parentRef}b'`
    )
    const { rows: sheets, notes } = workbookRowsFromBngService(different)
    expect(
      sheets.hedgerowEnhancement.filter((r) =>
        r.reference.startsWith(parentRef)
      )
    ).toHaveLength(1)
    expect(notes).toEqual([
      `Hedgerows Post-Intervention ${parentRef}a, ${parentRef}b: Enhanced parts of one baseline feature with different proposed values; read as one enhancement with ${parentRef}a's`
    ])
  })

  it('places a Created feature whose parent is missing as a creation, with a note', () => {
    const [worse] = rows(
      HEDGES,
      `"Retention Category" = 'Created' AND parent_uuid IS NOT NULL AND "Habitat Ref" NOT LIKE '%b'`
    )
    const orphaned = edited(
      'orphan-created',
      `UPDATE "${HEDGES}" SET parent_uuid = 'no-such-feature'
         WHERE "Habitat Ref" = '${worse['Habitat Ref']}'`
    )
    const { rows: sheets, notes } = workbookRowsFromBngService(orphaned)
    expect(
      sheets.hedgerowCreation.filter(
        (r) => r.reference === worse['Habitat Ref']
      )
    ).toHaveLength(1)
    expect(notes).toEqual([
      expect.stringMatching(/names no baseline feature; placed as a creation/)
    ])
  })

  it('notes a kept feature that names no parent, as lineage-parent-missing writes it, and counts its parent lost', () => {
    const flawed = path.join(dir, 'parent-missing.gpkg')
    writeFileSync(
      flawed,
      generateSyntheticGpkg({
        format: 'bng-service',
        numParcels: 8,
        seed: 3,
        flaws: ['lineage-parent-missing']
      }).buffer
    )
    const db = new Database(flawed, { readonly: true })
    const [unlinked] = db
      .prepare(
        `SELECT "Habitat Ref" AS ref FROM "Area Habitats Post-Intervention"
          WHERE parent_uuid IS NULL AND "Retention Category" = 'Retained'`
      )
      .all()
    db.close()
    const { rows: sheets, notes } = workbookRowsFromBngService(flawed)
    expect(notes).toEqual([
      `Area Habitats Post-Intervention ${unlinked.ref}: no parent named; Retained row left out`
    ])
    expect(
      sheets.habitatCreation.filter((r) => r.reference === unlinked.ref)
    ).toEqual([])
    const parent = sheets.habitatBaseline.find(
      (r) => r.reference === unlinked.ref
    )
    expect(parent.retained).toBeUndefined()
  })

  it('notes a kept feature whose parent is unknown, as lineage-parent-unknown writes it', () => {
    const flawed = path.join(dir, 'parent-unknown.gpkg')
    writeFileSync(
      flawed,
      generateSyntheticGpkg({
        format: 'bng-service',
        numParcels: 8,
        seed: 3,
        flaws: ['lineage-parent-unknown']
      }).buffer
    )
    const { notes } = workbookRowsFromBngService(flawed)
    expect(notes).toEqual([
      expect.stringMatching(
        /Area Habitats Post-Intervention .*: its parent_uuid names no baseline feature; Retained row left out/
      )
    ])
  })
})
