import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  checkLineage,
  checkTemplateValues,
  generateBngServiceSynthetic,
  readVersionRecords
} from '../index.mjs'
import {
  inheritedFromParent,
  isInheritedColumn,
  withParentBaseline
} from '../src/bng-service/parent-baseline.mjs'
import {
  TEMPLATE_VERSIONS,
  templateSchema,
  TEMPLATE_ALLOWED_VALUES
} from '../src/bng-service/reference.mjs'
import { LAYERS } from '../src/bng-service/schema.mjs'

// Template version 1.1 (BMD-1255): the post-intervention tables hold no
// baseline values. Each post-intervention feature takes them from its parent,
// so the same site reads the same in either version.

const CENTRE = [530000, 180000]
const SEED = 3
const PARCELS = 20
// What a version 1.0 row holds where it has no baseline: a reader takes each
// as no value, as it takes a blank.
const PLACEHOLDERS = new Set([null, undefined, '', 'To be created', 'N/A'])
// A row with no parent is not irreplaceable: a reader takes a blank as No.
const NOT_IRREPLACEABLE = new Set([...PLACEHOLDERS, 'No'])
const noValue = (column) =>
  column === 'Irreplaceable Habitat' ? NOT_IRREPLACEABLE : PLACEHOLDERS

let dir
const files = {}

const columnsOf = (version, table) =>
  templateSchema(version)
    .tables.find((t) => t.name === table)
    .columns.map((c) => c.name)

function read(file, table) {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare(`SELECT * FROM "${table}" ORDER BY fid`).all()
  } finally {
    db.close()
  }
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bng-format-1-1-'))
  for (const version of TEMPLATE_VERSIONS) {
    files[version] = path.join(dir, `site-${version}.gpkg`)
    generateBngServiceSynthetic(
      files[version],
      CENTRE,
      { numParcels: PARCELS, seed: SEED },
      { templateVersion: version, verticalHabitats: true }
    )
  }
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the template versions the library holds', () => {
  it('holds 1.0 and 1.1, and writes 1.1 by default', () => {
    expect(TEMPLATE_VERSIONS).toEqual(['1.0', '1.1'])
  })

  it('refuses a version it does not hold, naming it', () => {
    expect(() => templateSchema('9.9')).toThrow(/"9.9"/)
  })

  it.each(Object.values(LAYERS))(
    '%s Post-Intervention: 1.1 is 1.0 without the baseline columns',
    (stem) => {
      const table = `${stem} Post-Intervention`
      const earlier = columnsOf('1.0', table)
      const removed = earlier.filter(isInheritedColumn)
      expect(removed.length).toBeGreaterThan(0)
      expect(columnsOf('1.1', table)).toEqual(
        earlier.filter((c) => !isInheritedColumn(c))
      )
      expect(columnsOf('1.1', table)).toEqual(
        expect.arrayContaining(['Parent Ref', 'parent_uuid', 'parent_geom'])
      )
    }
  )

  it.each(Object.values(LAYERS))('%s Baseline is the same in both', (stem) => {
    const table = `${stem} Baseline`
    expect(columnsOf('1.1', table)).toEqual(columnsOf('1.0', table))
  })

  it('removes Baseline Length and both baseline watercourse encroachments', () => {
    expect(columnsOf('1.1', 'Hedgerows Post-Intervention')).not.toContain(
      'Baseline Length'
    )
    expect(columnsOf('1.1', 'Watercourses Post-Intervention')).not.toEqual(
      expect.arrayContaining([
        'Baseline Length',
        'Baseline Encroachment into Watercourse',
        'Baseline Encroachment into riparian zone'
      ])
    )
  })
})

describe('the same site written in version 1.0 and 1.1', () => {
  it.each(TEMPLATE_VERSIONS)('version %s records its version', (version) => {
    const db = new Database(files[version], { readonly: true })
    try {
      expect(readVersionRecords(db)).toEqual([
        { format: 'bng-service', version }
      ])
    } finally {
      db.close()
    }
  })

  it.each(TEMPLATE_VERSIONS)(
    'version %s passes the value and lineage checks',
    (version) => {
      expect(checkTemplateValues(files[version])).toEqual([])
      expect(checkLineage(files[version])).toEqual([])
    }
  )

  it.each(Object.values(LAYERS))(
    '%s: the baseline rows are the same',
    (stem) => {
      const table = `${stem} Baseline`
      expect(read(files['1.1'], table)).toEqual(read(files['1.0'], table))
    }
  )

  it.each(Object.values(LAYERS))(
    '%s: each post-intervention row, its baseline taken from its parent, reads as in 1.0',
    (stem) => {
      const baseline = read(files['1.1'], `${stem} Baseline`)
      const earlier = read(files['1.0'], `${stem} Post-Intervention`)
      const filled = withParentBaseline(
        baseline,
        read(files['1.1'], `${stem} Post-Intervention`)
      )
      expect(filled).toHaveLength(earlier.length)
      filled.forEach((row, i) => {
        for (const [column, value] of Object.entries(earlier[i])) {
          if (!isInheritedColumn(column)) {
            expect(row[column], `${row['Habitat Ref']} ${column}`).toEqual(
              value
            )
          } else if (!noValue(column).has(value)) {
            expect(row[column], `${row['Habitat Ref']} ${column}`).toBe(value)
          } else {
            expect(
              noValue(column).has(row[column]),
              `${row['Habitat Ref']} ${column}`
            ).toBe(true)
          }
        }
      })
    }
  )
})

describe('withParentBaseline', () => {
  const parent = {
    fid: 1,
    'Habitat Ref': 'R1',
    'Baseline River Type': 'Ditches',
    'Baseline Condition': 'Moderate',
    Length: 42.5,
    Comment: 'baseline comment',
    feature_uuid: 'u-1'
  }

  it('fills the baseline values a row lacks from the parent it names', () => {
    const [row] = withParentBaseline(
      [parent],
      [{ 'Habitat Ref': 'R1', parent_uuid: 'u-1', Comment: 'mine' }]
    )
    expect(row).toEqual({
      'Habitat Ref': 'R1',
      parent_uuid: 'u-1',
      Comment: 'mine',
      'Baseline River Type': 'Ditches',
      'Baseline Condition': 'Moderate',
      'Baseline Length': 42.5
    })
  })

  it('keeps a value the row holds, as a version 1.0 row does', () => {
    const [row] = withParentBaseline(
      [parent],
      [{ parent_uuid: 'u-1', 'Baseline Condition': null }]
    )
    expect(row['Baseline Condition']).toBeNull()
    expect(row['Baseline River Type']).toBe('Ditches')
  })

  it.each([
    ['names no parent', { parent_uuid: null }],
    ['names a parent that is not there', { parent_uuid: 'u-2' }],
    [
      'is a Newly Planted tree',
      { parent_uuid: 'u-1', Category: 'Newly Planted' }
    ]
  ])('fills nothing in for a row that %s', (_, row) => {
    expect(withParentBaseline([parent], [row])).toEqual([row])
  })

  it('takes only the Baseline columns, Irreplaceable Habitat and the length', () => {
    expect(
      inheritedFromParent({ ...parent, 'Irreplaceable Habitat': 'No' })
    ).toEqual({
      'Baseline River Type': 'Ditches',
      'Baseline Condition': 'Moderate',
      'Irreplaceable Habitat': 'No',
      'Baseline Length': 42.5
    })
  })
})

describe('the values a column may hold, in either version', () => {
  it('keeps a value only a version 1.0 file holds, such as a new hedge typed "To be created"', () => {
    expect(TEMPLATE_ALLOWED_VALUES['Baseline Hedge Type']).toContain(
      'To be created'
    )
    expect(TEMPLATE_ALLOWED_VALUES['Baseline River Type']).toContain(
      'To be created'
    )
  })
})

describe('the value check of a version 1.1 row whose parent cannot be found', () => {
  const AREA_POST = 'Area Habitats Post-Intervention'

  /** A copy of the 1.1 site, its first row of `retention` unlinked. */
  function unlinked(retention, name) {
    const file = path.join(dir, name)
    copyFileSync(files['1.1'], file)
    const db = new Database(file)
    try {
      const { fid } = db
        .prepare(
          `SELECT fid FROM "${AREA_POST}" WHERE "Retention Category" = ? ORDER BY fid LIMIT 1`
        )
        .get(retention)
      db.prepare(
        `UPDATE "${AREA_POST}" SET parent_uuid = NULL WHERE fid = ?`
      ).run(fid)
    } finally {
      db.close()
    }
    return file
  }

  it('leaves a Retained row to the lineage check, which reports it', () => {
    const file = unlinked('Retained', 'retained-unlinked.gpkg')
    expect(checkTemplateValues(file)).toEqual([])
    expect(checkLineage(file)).not.toEqual([])
  })

  it('still checks a Created row, as a habitat created where there was none', () => {
    const file = unlinked('Created', 'created-unlinked.gpkg')
    const db = new Database(file)
    try {
      db.prepare(
        `UPDATE "${AREA_POST}" SET "Proposed Broad Habitat Type" = 'Not a broad habitat' WHERE parent_uuid IS NULL AND "Retention Category" = 'Created'`
      ).run()
    } finally {
      db.close()
    }
    expect(checkTemplateValues(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: AREA_POST,
          field: 'Proposed Broad Habitat Type'
        })
      ])
    )
  })
})
