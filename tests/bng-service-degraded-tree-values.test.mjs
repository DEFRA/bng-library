import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

import { checkTemplateValues } from '../src/bng-service/check-values.mjs'
import { isInheritedColumn } from '../src/bng-service/parent-baseline.mjs'
import { templateSchema } from '../src/bng-service/reference.mjs'
import {
  versionRecordText,
  writeVersionRecords
} from '../src/bng-service/schema.mjs'

// The template lets an existing tree whose condition gets worse be Created:
// the same tree, kept Existing and linked to its parent, in its own size
// class, type and setting and any condition (bng-metric-template, BMD-1184).
// The value checks read the template's lists, so they offer it too.

const TABLE = 'Individual Trees Post-Intervention'
const PARENT_TABLE = 'Individual Trees Baseline'
const PARENT_UUID = 'b0b2c6b4-0000-4000-8000-000000000001'

/** A degraded Medium Rural native tree, Good at baseline and Poor after. */
const DEGRADED = {
  'Habitat Ref': 'T001',
  'Parent Ref': 'T001',
  'Baseline Tree Size': 'Medium',
  'Baseline Tree Type': 'Native',
  'Baseline Rural or Urban Tree': 'Rural tree',
  'Baseline Condition': 'Good',
  'Baseline Strategic Significance': 'Low',
  'Irreplaceable Habitat': 'No',
  'Retention Category': 'Created',
  Category: 'Existing',
  'Proposed Tree Size': 'Medium',
  'Proposed Tree Type': 'Native',
  'Proposed Rural or Urban Tree': 'Rural tree',
  'Proposed Condition': 'Poor',
  'Proposed Strategic Significance': 'Low',
  // The template greys out the delay while years in advance are above 0.
  'Habitat Created/Enhanced in advance/years': '30+',
  'Spatial risk category': 'N/A'
}

let db

afterEach(() => db?.close())

function insert(table, values, version) {
  const { columns } = templateSchema(version).tables.find(
    (t) => t.name === table
  )
  db.exec(
    `CREATE TABLE "${table}" (fid INTEGER PRIMARY KEY, ${columns.map((c) => `"${c.name}" ${c.type}`)})`
  )
  const held = new Set(columns.map((c) => c.name))
  const names = Object.keys(values).filter((name) => held.has(name))
  db.prepare(
    `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`
  ).run(...names.map((name) => values[name]))
}

/**
 * An in-memory file of the given template version holding the tree and its
 * baseline parent. From version 1.1 the tree's baseline values are its
 * parent's only (BMD-1255).
 */
function withRow(row, version = '1.1') {
  db = new Database(':memory:')
  const parent = Object.fromEntries(
    Object.entries(row).filter(([column]) => isInheritedColumn(column))
  )
  insert(
    PARENT_TABLE,
    { 'Habitat Ref': 'T001', ...parent, feature_uuid: PARENT_UUID },
    version
  )
  insert(TABLE, { ...row, parent_uuid: PARENT_UUID }, version)
  writeVersionRecords(db, [versionRecordText(version)])
  return db
}

const fieldsRefused = (row, version) =>
  checkTemplateValues(withRow(row, version)).map(({ field }) => field)

describe('the value checks on a tree whose condition gets worse', () => {
  it.each(['1.0', '1.1'])(
    'accept an Existing tree Created in its own size class, type and setting (version %s)',
    (version) => {
      expect(checkTemplateValues(withRow(DEGRADED, version))).toEqual([])
    }
  )

  it.each(['Good', 'Fairly Good', 'Moderate', 'Fairly Poor', 'Poor'])(
    'accept it in %s condition',
    (condition) => {
      expect(
        fieldsRefused({ ...DEGRADED, 'Proposed Condition': condition })
      ).not.toContain('Proposed Condition')
    }
  )

  it.each([
    ['Proposed Tree Size', 'Large'],
    ['Proposed Tree Type', 'Non-native'],
    ['Proposed Rural or Urban Tree', 'Urban tree']
  ])('refuse a %s other than its own (%s)', (field, value) => {
    expect(fieldsRefused({ ...DEGRADED, [field]: value })).toContain(field)
    expect(fieldsRefused({ ...DEGRADED, [field]: value }, '1.0')).toContain(
      field
    )
  })
})
