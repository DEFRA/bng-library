/**
 * Check every value in a BNG Service template GeoPackage against the
 * template's own drop-downs, as the template applies them.
 *
 * A value written straight into a GeoPackage never passes through a
 * drop-down, so nothing stops it being one the list would not have offered.
 * This applies each drop-down's filter to each row exactly as QGIS would and
 * reports every value the list would not offer. A blank passes a drop-down:
 * it is a missing value, which the service reports as such.
 *
 * The columns the template fills in itself (distinctiveness, strategic
 * significance, spatial risk, Irreplaceable Habitat) are checked against
 * their lists and rules directly, and a blank there is wrong wherever the
 * template would have filled a value in.
 *
 * A port of the template repository's
 * `scale-test-nsip/generator/dropdown_check.py`, reading the copy of the
 * template's drop-downs and lists in `template/`.
 *
 * Each file is checked against the drop-downs of the template version it
 * records (the current one when it records none the library holds). From
 * version 1.1 a post-intervention row has no baseline columns
 * (BMD-1255): its drop-downs still depend on the baseline values, which the
 * row takes from its parent, so the check reads them there. A baseline value
 * is checked on the baseline row only.
 */

import Database from 'better-sqlite3'
import { blankToNull, parseFilter } from './filter.mjs'
import { isInheritedColumn, withParentBaseline } from './parent-baseline.mjs'
import {
  TEMPLATE_VERSIONS,
  listIndex,
  referenceList,
  templateDropDownsOf,
  templateSchema
} from './reference.mjs'
import {
  BASELINE,
  CURRENT_TEMPLATE_VERSION,
  POST_INTERVENTION,
  readVersionRecords
} from './schema.mjs'

const EXAMPLES_PER_FIELD = 3
const LOW = 'Low'
const HIGH = 'High'
const NOT_APPLICABLE = 'N/A'
const RETAINED = 'Retained'
const CREATED = 'Created'
const RETENTION = 'Retention Category'
const FEATURE_UUID = 'feature_uuid'
const PARENT_UUID = 'parent_uuid'
// Marks a post-intervention row whose baseline values its parent should give
// but cannot: see tableRows.
const PARENT_NOT_FOUND = Symbol('parent not found')
const NO_HABITAT_TYPES = new Set(['To be created', NOT_APPLICABLE])
const BLANK = new Set([null])
const ANYTHING = { has: () => true }

const RULE_FIELDS = new Set([
  'Baseline Distinctiveness',
  'Proposed Distinctiveness',
  'Baseline Strategic Significance',
  'Proposed Strategic Significance',
  'Spatial risk category',
  'Irreplaceable Habitat'
])

const AREA_DISTINCTIVENESS = [
  [
    'Habitats/Habitat Distinctiveness- pre.csv',
    'Habitat',
    'Baseline Distinctivness'
  ],
  [
    'Habitats/Habitat Distinctiveness- post.csv',
    'Habitat',
    'Proposed Distinctivness'
  ]
]
// Layer → [type column stem, [baseline, proposed] distinctiveness lists].
const KINDS = {
  'Area Habitats': ['Habitat Type', AREA_DISTINCTIVENESS],
  'Vertical Area Habitats': [
    'Habitat Type',
    [
      [
        'Vertical Area Habitats/Vertical Area Habitat Distinctiveness- pre.csv',
        'Habitat',
        'Baseline Distinctivness'
      ],
      [
        'Vertical Area Habitats/Vertical Area Habitat Distinctiveness- post.csv',
        'Habitat',
        'Proposed Distinctivness'
      ]
    ]
  ],
  Hedgerows: [
    'Hedge Type',
    [
      [
        'Hedgerows/Hedgerow Distinctiveness- pre.csv',
        'Value',
        'Distinctiveness'
      ],
      [
        'Hedgerows/Hedgerow Distinctiveness - post.csv',
        'Value',
        'Distinctiveness'
      ]
    ]
  ],
  Watercourses: [
    'River Type',
    [
      [
        'Watercourses/Watercourse Distinctiveness- pre.csv',
        'Value',
        'Distinctiveness'
      ],
      [
        'Watercourses/Watercourse Distinctiveness- post.csv',
        'Value',
        'Distinctiveness'
      ]
    ]
  ],
  'Individual Trees': ['Tree Type', null]
}
const IRREPLACEABLE_LIST = [
  'Habitats/Habitat Irreplaceable.csv',
  'UKHAB',
  'Irreplaceable'
]
const STAGES = [
  ['Baseline', false],
  ['Post-Intervention', true]
]
// Years created in advance and years of delay: both above 0 is not allowed.
const TIMING = {
  'Individual Trees': [
    'Habitat Created/Enhanced in advance/years',
    'Delay in starting habitat creation/enhancement in years'
  ]
}
const DEFAULT_TIMING = [
  'Habitat created in advance/years',
  'Delay in starting habitat creation/years'
]

const hasType = (value) =>
  blankToNull(value) !== null && !NO_HABITAT_TYPES.has(value)

const aboveZero = (value) => ![null, '0'].includes(blankToNull(value))

function fromType(values, typeColumn) {
  return (row) => {
    const habitat = blankToNull(row[typeColumn])
    return habitat === null ? BLANK : (values.get(habitat) ?? new Set())
  }
}

function irreplaceableRule(values, typeColumn) {
  return (row) => {
    const habitat = blankToNull(row[typeColumn])
    if (habitat === null) {
      return BLANK
    }
    const allowed = values.get(habitat) ?? new Set()
    return allowed.size === 1 ? allowed : new Set([...allowed, null])
  }
}

function baselineSignificance(typeColumn, post) {
  if (!post) {
    return () => new Set([LOW])
  }
  return (row) => (hasType(row[typeColumn]) ? new Set([LOW]) : BLANK)
}

const proposedSignificance = (row) =>
  blankToNull(row['Retention Category']) === RETAINED
    ? new Set([LOW])
    : new Set([LOW, HIGH])

const blankWhileOtherSet = (other) => (row) =>
  aboveZero(row[other]) ? BLANK : ANYTHING

function stageRuleChecks(stem, typeStem, lists, post, irreplaceable) {
  const baselineType = `Baseline ${typeStem}`
  const fields = [
    [
      'Baseline Strategic Significance',
      baselineSignificance(baselineType, post)
    ]
  ]
  if (lists) {
    fields.push([
      'Baseline Distinctiveness',
      fromType(listIndex(...lists[0]), baselineType)
    ])
  }
  if (post) {
    const [advance, delay] = TIMING[stem] ?? DEFAULT_TIMING
    fields.push(
      ['Proposed Strategic Significance', proposedSignificance],
      [advance, blankWhileOtherSet(delay)],
      [delay, blankWhileOtherSet(advance)],
      ['Spatial risk category', () => new Set([NOT_APPLICABLE])]
    )
    if (lists) {
      fields.push([
        'Proposed Distinctiveness',
        fromType(listIndex(...lists[1]), `Proposed ${typeStem}`)
      ])
    }
  }
  if (stem === 'Area Habitats' || stem === 'Vertical Area Habitats') {
    fields.push([
      'Irreplaceable Habitat',
      irreplaceableRule(irreplaceable, baselineType)
    ])
  }
  return fields
}

/** table → [[field, allowed(row)]] for the columns the template fills in. */
function ruleChecks() {
  const irreplaceable = listIndex(...IRREPLACEABLE_LIST)
  const checks = {}
  for (const [stem, [typeStem, lists]] of Object.entries(KINDS)) {
    for (const [stage, post] of STAGES) {
      checks[`${stem} ${stage}`] = stageRuleChecks(
        stem,
        typeStem,
        lists,
        post,
        irreplaceable
      )
    }
  }
  return checks
}

function allowedBy(rows, key, filter) {
  if (!filter) {
    const every = new Set(rows.map((r) => r[key]))
    return () => every
  }
  const fields = [...filter.fields].sort((a, b) => a.localeCompare(b))
  const cache = new Map()
  return (row) => {
    const cacheKey = JSON.stringify(fields.map((f) => blankToNull(row[f])))
    if (!cache.has(cacheKey)) {
      cache.set(
        cacheKey,
        new Set(rows.filter((r) => filter.matches(r, row)).map((r) => r[key]))
      )
    }
    return cache.get(cacheKey)
  }
}

/**
 * The check of one drop-down: [allowed(row), whether its filter reads a
 * baseline value a post-intervention row takes from its parent].
 */
function dropDownCheck(dropDown, columnNames, heldNames) {
  if (dropDown.kind === 'list') {
    const allowed = new Set(dropDown.values)
    return [() => allowed, false]
  }
  let filter = dropDown.filter ? parseFilter(dropDown.filter) : null
  // QGIS ignores a filter that reads a column the layer lacks, and offers
  // the whole list, so the check does the same.
  if (filter && ![...filter.fields].every((f) => columnNames.has(f))) {
    filter = null
  }
  const readsParent = Boolean(
    filter && [...filter.fields].some((f) => !heldNames.has(f))
  )
  return [
    allowedBy(referenceList(dropDown.list), dropDown.key, filter),
    readsParent
  ]
}

const cachedChecks = new Map()

/**
 * The columns a filter can read on a row of the table: its own, and on a
 * post-intervention table the baseline values it takes from its parent.
 */
function readableColumns(table) {
  const names = new Set(table.columns.map((c) => c.name))
  if (table.name.endsWith(POST_INTERVENTION)) {
    const stem = table.name.slice(0, -POST_INTERVENTION.length)
    const baseline = templateSchema(CURRENT_TEMPLATE_VERSION).tables.find(
      (t) => t.name === `${stem}${BASELINE}`
    )
    for (const { name } of baseline?.columns ?? []) {
      if (isInheritedColumn(name)) {
        names.add(name)
      }
    }
  }
  return names
}

/**
 * table → [[field, allowed(row)]], for every column the check reads in one
 * template version.
 */
function buildChecks(version) {
  if (cachedChecks.has(version)) {
    return cachedChecks.get(version)
  }
  const dropDowns = templateDropDownsOf(version)
  const checks = {}
  for (const table of templateSchema(version).tables) {
    const names = readableColumns(table)
    const held = new Set(table.columns.map((c) => c.name))
    checks[table.name] = Object.entries(dropDowns[table.name] ?? {})
      .filter(([field]) => !RULE_FIELDS.has(field))
      .map(([field, dropDown]) => [
        field,
        ...dropDownCheck(dropDown, names, held)
      ])
  }
  for (const [table, fields] of Object.entries(ruleChecks())) {
    checks[table] = [...(checks[table] ?? []), ...fields]
  }
  cachedChecks.set(version, checks)
  return checks
}

/** The template version a file records, or the current one. */
function versionOf(db) {
  const records = readVersionRecords(db)
  const version = records.length === 1 ? records[0].version : null
  return TEMPLATE_VERSIONS.includes(version)
    ? version
    : CURRENT_TEMPLATE_VERSION
}

function columnsOf(db, table) {
  return new Set(
    db
      .prepare(`SELECT name FROM pragma_table_info(?)`)
      .all(table)
      .map(({ name }) => name)
  )
}

/**
 * Each table's rows as the check reads them: a post-intervention row with
 * the baseline values its table lacks taken from its parent.
 *
 * A row that is not Created, in a table that holds no baseline values, and
 * whose parent_uuid is blank or names no baseline feature, has no baseline
 * values to read: the lineage check refuses it. It is marked, and the
 * drop-downs that read its parent's values are not checked on it, as there
 * is nothing to check them against. A Created row with no parent is
 * checked, as a habitat created where there was none.
 */
function tableRows(db, table, columns) {
  const rows = db.prepare(`SELECT * FROM "${table}"`).all()
  if (!table.endsWith(POST_INTERVENTION)) {
    return rows
  }
  const baseline = `${table.slice(0, -POST_INTERVENTION.length)}${BASELINE}`
  if (!tableExists(db, baseline)) {
    return rows
  }
  const parents = db.prepare(`SELECT * FROM "${baseline}"`).all()
  const known = new Set(parents.map((row) => row[FEATURE_UUID]))
  const holdsBaseline = [...columns].some(isInheritedColumn)
  return withParentBaseline(parents, rows).map((row) => {
    const orphan =
      !holdsBaseline &&
      row[RETENTION] !== CREATED &&
      (row[PARENT_UUID] == null || !known.has(row[PARENT_UUID]))
    return orphan ? { ...row, [PARENT_NOT_FOUND]: true } : row
  })
}

/**
 * The fields to check in a table: a value the table does not hold is the
 * parent's, and is checked on the baseline row.
 */
function fieldsHeld(fields, table, columns) {
  if (!table.endsWith(POST_INTERVENTION)) {
    return fields
  }
  return fields.filter(
    ([field]) => columns.has(field) || !isInheritedColumn(field)
  )
}

function tableExists(db, table) {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table)
  )
}

/**
 * Every value in the file that the template's drop-downs would not offer.
 *
 * @param {string | import('better-sqlite3').Database} source  a GeoPackage
 *   path, or an open handle (left open)
 * @returns {{ table: string, field: string, count: number, examples: unknown[] }[]}
 *   empty when every value is one the template offers
 */
export function checkTemplateValues(source) {
  const db =
    typeof source === 'string'
      ? new Database(source, { readonly: true })
      : source
  try {
    const invalid = new Map()
    for (const [table, allFields] of Object.entries(
      buildChecks(versionOf(db))
    )) {
      if (!tableExists(db, table)) {
        continue
      }
      const columns = columnsOf(db, table)
      const fields = fieldsHeld(allFields, table, columns)
      for (const row of tableRows(db, table, columns)) {
        for (const [field, allowed, readsParent] of fields) {
          if (readsParent && row[PARENT_NOT_FOUND]) {
            continue
          }
          const value = blankToNull(row[field])
          if (value === null && !RULE_FIELDS.has(field)) {
            continue
          }
          if (allowed(row).has(value)) {
            continue
          }
          const key = `${table}\u0000${field}`
          const found = invalid.get(key) ?? {
            table,
            field,
            count: 0,
            examples: []
          }
          found.count += 1
          if (found.examples.length < EXAMPLES_PER_FIELD) {
            found.examples.push(value)
          }
          invalid.set(key, found)
        }
      }
    }
    return [...invalid.values()].sort(
      (a, b) => a.table.localeCompare(b.table) || a.field.localeCompare(b.field)
    )
  } finally {
    if (typeof source === 'string') {
      db.close()
    }
  }
}
