/**
 * A batch of synthetic GeoPackages whose settings are each drawn at random,
 * for a tester who wants many varied files at once rather than the scenario
 * catalogue. Files are valid unless asked for otherwise: `flawedCount` of them,
 * chosen at random, each carry one flaw the service refuses. Each file's
 * settings and seed are returned in a manifest, so any one file can be made
 * again with generateSyntheticGpkg.
 */

import { defaultCentre, generateSyntheticGpkg, listFlaws } from './api.mjs'
import { error } from './log.mjs'
import { CATEGORY_CHANGE } from './bng-service/flaws.mjs'
import { createChooser } from './bng-service/random.mjs'
import { FORMAT_BNG_SERVICE, VALID_FORMATS } from './bng-service/schema.mjs'
import { WORSE_KINDS } from './bng-service/template-features.mjs'

/** The fewest and most files one batch may hold. */
export const MIN_RANDOM_BATCH_COUNT = 1
export const MAX_RANDOM_BATCH_COUNT = 200

/**
 * The ranges, inclusive, each file's settings are drawn from: wide enough
 * that files differ in size and content, small enough that a batch of the
 * most is generated in a few seconds.
 */
export const RANDOM_BATCH_PARCELS = Object.freeze({ min: 5, max: 150 })
export const RANDOM_BATCH_TREES = Object.freeze({ min: 0, max: 40 })
export const RANDOM_BATCH_WORSE_PER_KIND = Object.freeze({ min: 0, max: 3 })

// Exclusive upper bound of a file's seed: any non-negative 32-bit integer.
const SEED_LIMIT = 2 ** 31

// A flaw the service accepts says why in brackets in place of an error code.
const ACCEPTED_PREFIX = '('

// How many sets of settings a flawed file may draw before the batch gives up.
// A few flaws need something the settings may not draw, such as a canal to
// move outside the red line, or a tree whose count to set; each draw finds it
// far more often than not.
const MAX_FLAWED_DRAWS = 10

/**
 * The flaws a flawed file in a batch may carry, in a format: each one the
 * service refuses, so a flawed file is an invalid one. Left out are the flaws
 * the service accepts (it saves the file Incomplete, or not at all
 * differently), and those that need a baseline-stage file, as every file in a
 * batch holds both stages.
 *
 * @param {string} [format]  'bng-service' (the default) or 'legacy'
 * @returns {{ name: string, errorCode: string, category: string }[]}
 */
export function randomBatchFlaws(format = FORMAT_BNG_SERVICE) {
  return listFlaws({ format })
    .filter((f) => !f.baselineOnly && !f.errorCode.startsWith(ACCEPTED_PREFIX))
    .map(({ name, errorCode, category }) => ({ name, errorCode, category }))
}

function wholeNumberIn(next, { min, max }) {
  return min + Math.floor(next() * (max - min + 1))
}

// One file's settings. Its seed then drives every choice the generator makes
// inside the file: habitats, conditions, interventions and shapes. The file is
// kept valid: no flaws, and no irreplaceable habitat, which the service
// refuses.
function randomSettings(next, format, flaw) {
  const settings = {
    seed: Math.floor(next() * SEED_LIMIT),
    numParcels: wholeNumberIn(next, RANDOM_BATCH_PARCELS),
    numTrees: wholeNumberIn(next, RANDOM_BATCH_TREES),
    ...(flaw ? { flaws: [flaw.name] } : {})
  }
  if (format !== FORMAT_BNG_SERVICE) {
    return settings
  }
  // A site-change flaw breaks a change only the template's own features
  // draw, so its file has them.
  const templateFeatures = flaw?.category === CATEGORY_CHANGE || next() < 0.5
  // Habitats that get worse are drawn among the template's own features, so
  // only a file with them has any. A flawed file draws no counts of its own,
  // as the generator refuses counts alongside a geometric flaw; with any
  // other flaw and the template's features, it has the generator's default,
  // one of each kind.
  if (!templateFeatures || flaw) {
    return { ...settings, templateFeatures, irreplaceableLayers: [] }
  }
  return {
    ...settings,
    templateFeatures,
    irreplaceableLayers: [],
    worseHabitatCounts: Object.fromEntries(
      WORSE_KINDS.map((kind) => [
        kind,
        wholeNumberIn(next, RANDOM_BATCH_WORSE_PER_KIND)
      ])
    )
  }
}

// One file, with settings drawn at random. A flawed file whose flaw finds
// nothing to change on the site drawn draws again, keeping its flaw.
function generateFile(next, { format, flaw, centre }) {
  const draws = flaw ? MAX_FLAWED_DRAWS : 1
  let lastError
  for (let draw = 0; draw < draws; draw += 1) {
    const settings = randomSettings(next, format, flaw)
    try {
      const { buffer, messages } = generateSyntheticGpkg({
        ...settings,
        centre,
        format
      })
      return { settings, buffer, messages }
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

// Which files, numbered from 1, carry a flaw: `flawedCount` of the `count`,
// chosen at random by a partial shuffle.
function chooseFlawedFiles(next, count, flawedCount) {
  const numbers = Array.from({ length: count }, (_, i) => i + 1)
  for (let i = 0; i < flawedCount; i += 1) {
    const j = i + Math.floor(next() * (count - i))
    ;[numbers[i], numbers[j]] = [numbers[j], numbers[i]]
  }
  return new Set(numbers.slice(0, flawedCount))
}

// The flaws a batch draws from: every one randomBatchFlaws gives for the
// format, or the ones `flawChoices` names, each of which must be among them.
function flawsToDraw(format, flawChoices) {
  const drawable = randomBatchFlaws(format)
  if (flawChoices === undefined) {
    return drawable
  }
  if (!Array.isArray(flawChoices) || flawChoices.length === 0) {
    error('flawChoices must name at least one flaw')
  }
  const unknown = flawChoices.filter(
    (name) => !drawable.some((f) => f.name === name)
  )
  if (unknown.length > 0) {
    error(
      `flawChoices can name only flaws a batch may draw in the ${format} format (randomBatchFlaws). Not one: ${unknown.join(', ')}`
    )
  }
  return drawable.filter((f) => flawChoices.includes(f.name))
}

function assertBatchOptions({ count, flawedCount, format, seed }) {
  if (
    !Number.isInteger(count) ||
    count < MIN_RANDOM_BATCH_COUNT ||
    count > MAX_RANDOM_BATCH_COUNT
  ) {
    error(
      `count must be a whole number from ${MIN_RANDOM_BATCH_COUNT} to ${MAX_RANDOM_BATCH_COUNT} (got: ${count})`
    )
  }
  if (
    !Number.isInteger(flawedCount) ||
    flawedCount < 0 ||
    flawedCount > count
  ) {
    error(
      `flawedCount must be a whole number from 0 to count, ${count} (got: ${flawedCount})`
    )
  }
  if (!VALID_FORMATS.has(format)) {
    error(
      `format must be one of: ${[...VALID_FORMATS].join(', ')} (got: ${format})`
    )
  }
  if (seed !== undefined && !Number.isInteger(seed)) {
    error(`seed must be an integer (got: ${seed})`)
  }
}

/**
 * Generate `count` synthetic GeoPackages, each with its own random settings.
 *
 * @param {object} options
 * @param {number} options.count  how many files, from MIN_RANDOM_BATCH_COUNT
 *   to MAX_RANDOM_BATCH_COUNT
 * @param {number} [options.flawedCount]  how many of them carry a flaw, from
 *   0 (the default) to `count`: each a random one of randomBatchFlaws(format),
 *   in files chosen at random
 * @param {string[]} [options.flawChoices]  the flaws a flawed file may carry,
 *   by name, in place of all of randomBatchFlaws(format); each must be one of
 *   them
 * @param {string} [options.format]  'bng-service' (the default) or 'legacy'
 * @param {[number, number]} [options.centre]  the red line's centre, in BNG,
 *   for every file (default Maidenhead)
 * @param {number} [options.seed]  an integer makes the whole batch
 *   reproducible, settings and files; without one every batch differs
 * @returns {{ files: { buffer: Buffer, filenameHint: string, messages: object[] }[], manifest: object }}
 *   `files` are named random-1.gpkg onwards, numbered to the width of
 *   `count`, a flawed file's name ending with its flaw's. Each carries the
 *   messages generateSyntheticGpkg gave for it: a warning there is a file
 *   that is not what the batch promises. `manifest` is `{ format, centre,
 *   seed?, flawChoices?, files: [{ file, ...settings, expectedError? }] }`:
 *   `seed` and `flawChoices` as given, which together give the same batch
 *   again, and each file's
 *   settings, a flawed file's with its `flaws` and the error code the
 *   service refuses it with. The settings give the same file again from
 *   generateSyntheticGpkg({ ...settings, centre, format })
 */
export function generateRandomBatch({
  count,
  flawedCount = 0,
  flawChoices,
  format = FORMAT_BNG_SERVICE,
  centre,
  seed
} = {}) {
  assertBatchOptions({ count, flawedCount, format, seed })
  const resolvedCentre = defaultCentre(centre)
  const chooser = createChooser(seed)
  const flawed = chooseFlawedFiles(chooser.next, count, flawedCount)
  const flaws = flawsToDraw(format, flawChoices)
  const width = String(count).length
  const files = []
  const entries = []
  for (let i = 1; i <= count; i += 1) {
    const flaw = flawed.has(i) ? chooser.pick(flaws) : undefined
    const { settings, buffer, messages } = generateFile(chooser.next, {
      format,
      flaw,
      centre: resolvedCentre
    })
    const number = String(i).padStart(width, '0')
    const filenameHint = flaw
      ? `random-${number}-${flaw.name}.gpkg`
      : `random-${number}.gpkg`
    files.push({ buffer, filenameHint, messages })
    entries.push({
      file: filenameHint,
      ...settings,
      ...(flaw ? { expectedError: flaw.errorCode } : {})
    })
  }
  const manifest = {
    format,
    centre: resolvedCentre,
    ...(seed === undefined ? {} : { seed }),
    // The seed gives the same batch again only with the same flaws to draw.
    ...(flawChoices === undefined ? {} : { flawChoices }),
    files: entries
  }
  return { files, manifest }
}
