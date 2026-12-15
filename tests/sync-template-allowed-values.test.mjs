/**
 * The sync script's reading of each column's allowed values from a QGIS
 * project and its CSV References (BMD-1175), on a small project in the BNG
 * Service template's shape written here; and the sync itself, which reads
 * that template alone, whatever else the checkout holds.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  readAllowedValues,
  syncTemplate
} from '../scripts/sync-bng-service-template.mjs'
import { createZip } from '../src/workbook-writer/xlsx-zip.mjs'

const NULL_SENTINEL = '{2839923C-8B7D-419E-B84B-CA2FE9B80EC7}'

const option = (name, value) =>
  `<Option type="QString" name="${name}" value="${value}"/>`

function valueMap(...values) {
  const entries = [option('&lt;NULL&gt;', NULL_SENTINEL)]
    .concat(values.map((value) => option(value, value)))
    .map((entry) => `<Option type="Map">${entry}</Option>`)
    .join('')
  return `<editWidget type="ValueMap"><config><Option type="Map"><Option type="List" name="map">${entries}</Option></Option></config></editWidget>`
}

function valueRelation({ layer, key }) {
  return `<editWidget type="ValueRelation"><config><Option type="Map">${option('Layer', layer)}${option('Key', key)}${option('Value', key)}${option('FilterExpression', '')}</Option></config></editWidget>`
}

const field = (name, widget) =>
  `<field name="${name}" configurationFlags="NoFlag">${widget}</field>`

function csvLayer(id, name, file) {
  const source = `file:///anywhere/CSV%20References/${encodeURI(file)}?type=csv&amp;detectTypes=yes`
  return `<maplayer type="vector"><id>${id}</id><datasource>${source}</datasource><layername>${name}</layername></maplayer>`
}

function gpkgLayer(id, table, fields) {
  return `<maplayer type="vector"><id>${id}</id><datasource>./Layers/Layers.gpkg|layername=${table}</datasource><layername>${table}</layername><fieldConfiguration>${fields.join('')}</fieldConfiguration></maplayer>`
}

/** A template folder: a .qgz holding `layers`, and its CSV References. */
function writeTemplate(dir, layers, csvs, projectName = 'Project.qgz') {
  const referenceDir = path.join(dir, 'CSV References')
  mkdirSync(referenceDir, { recursive: true })
  for (const [file, text] of Object.entries(csvs)) {
    mkdirSync(path.dirname(path.join(referenceDir, file)), { recursive: true })
    writeFileSync(path.join(referenceDir, file), text)
  }
  const qgs = `<?xml version="1.0" encoding="UTF-8"?><qgis><projectlayers>${layers.join('')}</projectlayers></qgis>`
  const projectFile = path.join(dir, projectName)
  writeFileSync(projectFile, createZip(new Map([['Project.qgs', qgs]])))
  return { projectFile, referenceDir }
}

let work

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), 'sync-allowed-values-'))
})

afterAll(() => {
  rmSync(work, { recursive: true, force: true })
})

const SERVICE_LAYERS = [
  csvLayer('broad_list', 'Broad list', 'Area habitats/Broad.csv'),
  csvLayer('significance_list', 'Significance', 'Significance.csv'),
  gpkgLayer('habitats_layer', 'Habitats', [
    field(
      'Baseline Broad Habitat Type',
      valueRelation({ layer: 'broad_list', key: 'Name' })
    ),
    field('Baseline Condition', valueMap('Good', 'Poor')),
    field(
      'Proposed Strategic Significance',
      valueRelation({ layer: 'significance_list', key: 'Value' })
    )
  ]),
  gpkgLayer('trees_layer', 'Trees', [
    // A second layer's list for the same column: its values join the
    // first layer's.
    field('Baseline Condition', valueMap('Good', 'Moderate')),
    // Reads another GeoPackage layer, not a reference list: no words.
    field(
      'Proposed Tree Type',
      valueRelation({ layer: 'habitats_layer', key: 'fid' })
    )
  ])
]

const SERVICE_CSVS = {
  // A distinctiveness column in a list not named for distinctiveness: not a
  // band the template fills in.
  'Area habitats/Broad.csv':
    'ID,Name,Distinctiveness\n1,Grassland,V.High\n2,Woodland,V.High\n3,,\n',
  'Significance.csv': 'Value\nLow\nHigh\n',
  'Distinctiveness/Habitat Distinctiveness.csv':
    'Habitat,Distinctiveness\nGrassland,Low\nWoodland,High\n',
  'Distinctiveness/Hedgerow Distinctiveness.csv':
    'Hedge,Distinctiveness Score\nNative hedgerow,V.Low\n'
}

function serviceTemplate(dir = path.join(work, 'service')) {
  return writeTemplate(dir, SERVICE_LAYERS, SERVICE_CSVS)
}

const BANDS = ['High', 'Low', 'V.Low']

const SERVICE_ALLOWED = {
  'Baseline Broad Habitat Type': ['Grassland', 'Woodland'],
  'Baseline Condition': ['Good', 'Moderate', 'Poor'],
  'Baseline Distinctiveness': BANDS,
  'Baseline Strategic Significance': ['High', 'Low'],
  'Proposed Distinctiveness': BANDS,
  'Proposed Strategic Significance': ['High', 'Low']
}

/**
 * A bng-metric-template checkout holding the BNG Service template, the
 * library's own copy of its specification and, with `withLegacy`, a Natural
 * England project whose lists offer words the BNG Service template's do not.
 */
function checkout(name, { withLegacy }) {
  const root = path.join(work, name)
  // The sync reads the project by its real name.
  writeTemplate(
    path.join(root, 'templates', 'bng-service'),
    SERVICE_LAYERS,
    SERVICE_CSVS,
    'BNG Service Habitat Mapping.qgz'
  )
  mkdirSync(path.join(root, 'spec'), { recursive: true })
  cpSync(SPEC, path.join(root, 'spec', 'gpkg-spec.json'))
  if (withLegacy) {
    writeTemplate(
      path.join(root, 'templates', 'legacy-ne'),
      [
        gpkgLayer('legacy_habitats', 'Habitats', [
          field('Baseline Condition', valueMap('4. Fairly Poor', 'Good')),
          field('Retention Category', valueMap('4. Lost', 'Lost')),
          field('Location', valueMap('On site', 'Off site'))
        ])
      ],
      {},
      'Net Gain Habitat Mapping.qgz'
    )
  }
  return root
}

const SPEC = path.resolve(
  import.meta.dirname,
  '..',
  'src',
  'bng-service',
  'template',
  'gpkg-spec.json'
)

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

describe('readAllowedValues', () => {
  it('reads every column’s values from a project and its lists', () => {
    const allowed = readAllowedValues([serviceTemplate()])
    expect(allowed).toStrictEqual(SERVICE_ALLOWED)
    expect(Object.keys(allowed)).toEqual(
      Object.keys(allowed).toSorted((a, b) => a.localeCompare(b))
    )
  })

  // A layer whose link is stale, while another layer still lists the
  // column: skipping it would keep only part of the column's list.
  it('stops at a drop-down that names a layer the project does not hold', () => {
    const stale = writeTemplate(
      path.join(work, 'stale'),
      [
        ...SERVICE_LAYERS,
        gpkgLayer('hedges_layer', 'Hedgerows', [
          field(
            'Baseline Broad Habitat Type',
            valueRelation({ layer: 'broad_list_gone', key: 'Name' })
          )
        ])
      ],
      SERVICE_CSVS
    )

    expect(() => readAllowedValues([stale])).toThrow(
      'drop-down names a layer the project does not hold: broad_list_gone'
    )
  })
})

describe('syncTemplate', () => {
  it.each([
    ['with no Natural England project', false],
    ['beside a Natural England project, which it ignores', true]
  ])(
    'writes the BNG Service template’s words alone, %s',
    (name, withLegacy) => {
      const root = checkout(`checkout-${withLegacy}`, { withLegacy })
      const out = path.join(work, `out-${withLegacy}`)

      const synced = syncTemplate(root, out)

      expect(readJson(path.join(out, 'allowed-values.json'))).toStrictEqual(
        SERVICE_ALLOWED
      )
      expect(readJson(path.join(out, 'gpkg-spec.json'))).toStrictEqual(
        readJson(SPEC)
      )
      expect(synced.tables).toBe(readJson(SPEC).tables.length)
    }
  )

  it('refuses a checkout with no BNG Service template, leaving the copy as it was', () => {
    const root = path.join(work, 'empty-checkout')
    mkdirSync(root, { recursive: true })
    // A copy already there, as the library's own is: a sync that cleared
    // the folder before its checks would delete it.
    const out = path.join(work, 'out-empty')
    mkdirSync(out, { recursive: true })
    const kept = path.join(out, 'allowed-values.json')
    writeFileSync(kept, '{"kept":true}\n')

    expect(() => syncTemplate(root, out)).toThrow(/no BNG Service template/)
    expect(readJson(kept)).toStrictEqual({ kept: true })
  })
})
