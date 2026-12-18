/**
 * The scenario of Enhanced trees switched between Urban tree and Rural tree
 * (BMD-1243) holds what it pins: the harness compares it with the metric, so
 * a change to the tree draw or the BNG Service writer that put a switched
 * tree back in its baseline setting fails here rather than only moving a
 * hash. Drawn as the catalogue draws it, from the same plan and seed.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { generateBngServiceSynthetic, setMode } from '../index.mjs'
import { SCENARIOS } from '../src/permutations/catalogue.mjs'
import { scenarioPlan } from '../src/permutations/generate.mjs'
import { derivePermutationSeed } from '../src/permutations/seed.mjs'
import { workbookRowsFromGeoPackage } from '../src/workbook-writer/index.mjs'

const ID = 'trees-enhanced-switched-setting'
const CENTRE = [530000, 180000]
const SEED = 1

let dir
let file
beforeAll(() => {
  setMode('silent')
  dir = mkdtempSync(path.join(tmpdir(), 'bng-switched-trees-'))
  file = path.join(dir, `${ID}.gpkg`)
  const scenario = SCENARIOS.find((s) => s.id === ID)
  generateBngServiceSynthetic(
    file,
    CENTRE,
    { ...scenarioPlan(scenario), seed: derivePermutationSeed(SEED, ID) },
    { templateFeatures: false }
  )
})
afterAll(() => {
  setMode('cli')
  rmSync(dir, { recursive: true, force: true })
})

function rows(table) {
  const db = new Database(file, { readonly: true })
  try {
    return db.prepare(`SELECT * FROM "${table}" ORDER BY "Habitat Ref"`).all()
  } finally {
    db.close()
  }
}

describe(`${ID} as drawn`, () => {
  it('keeps each baseline tree in its own setting', () => {
    expect(
      rows('Individual Trees Baseline').map((row) => [
        row['Habitat Ref'],
        row['Baseline Tree Size'],
        row['Baseline Rural or Urban Tree']
      ])
    ).toEqual([
      ['T001', 'Small', 'Urban tree'],
      ['T002', 'Medium', 'Rural tree']
    ])
  })

  it('enhances each tree in the other setting, at its baseline size, linked to its baseline tree', () => {
    expect(
      rows('Individual Trees Post-Intervention').map((row) => [
        row['Habitat Ref'],
        row['Parent Ref'],
        row['Retention Category'],
        row['Baseline Rural or Urban Tree'],
        row['Proposed Rural or Urban Tree'],
        row['Baseline Tree Size'],
        row['Proposed Tree Size']
      ])
    ).toEqual([
      [
        'T001',
        'T001',
        'Enhanced',
        'Urban tree',
        'Rural tree',
        'Small',
        'Small'
      ],
      [
        'T002',
        'T002',
        'Enhanced',
        'Rural tree',
        'Urban tree',
        'Medium',
        'Medium'
      ]
    ])
  })

  it('gives the metric workbook each tree in its baseline setting, enhanced in the other', () => {
    const { habitatBaseline, habitatEnhancement } =
      workbookRowsFromGeoPackage(file).rows
    const settings = (sheet) =>
      sheet
        .filter((row) => row.broadHabitat === 'Individual trees')
        .map((row) => [row.reference, row.habitatType, row.size])
    expect(settings(habitatBaseline)).toEqual([
      ['T001', 'Urban tree', 0.0041],
      ['T002', 'Rural tree', 0.0163]
    ])
    expect(settings(habitatEnhancement)).toEqual([
      ['T001', 'Rural tree', 0.0041],
      ['T002', 'Urban tree', 0.0163]
    ])
  })
})
