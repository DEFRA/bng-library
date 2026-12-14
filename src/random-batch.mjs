/**
 * A batch of synthetic GeoPackages whose settings are each drawn at random,
 * for a tester who wants many varied, valid files at once rather than the
 * scenario catalogue. Each file's settings and seed are returned in a
 * manifest, so any one file can be made again with generateSyntheticGpkg.
 */

import { defaultCentre, generateSyntheticGpkg } from './api.mjs'
import { error } from './log.mjs'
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

function wholeNumberIn(next, { min, max }) {
  return min + Math.floor(next() * (max - min + 1))
}

// One file's settings. Its seed then drives every choice the generator makes
// inside the file: habitats, conditions, interventions and shapes. The file is
// kept valid: no flaws, and no irreplaceable habitat, which the service
// refuses.
function randomSettings(next, format) {
  const settings = {
    seed: Math.floor(next() * SEED_LIMIT),
    numParcels: wholeNumberIn(next, RANDOM_BATCH_PARCELS),
    numTrees: wholeNumberIn(next, RANDOM_BATCH_TREES)
  }
  if (format !== FORMAT_BNG_SERVICE) {
    return settings
  }
  // Habitats that get worse are drawn among the template's own features, so
  // only a file with them has any.
  const templateFeatures = next() < 0.5
  if (!templateFeatures) {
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

function assertBatchOptions({ count, format, seed }) {
  if (
    !Number.isInteger(count) ||
    count < MIN_RANDOM_BATCH_COUNT ||
    count > MAX_RANDOM_BATCH_COUNT
  ) {
    error(
      `count must be a whole number from ${MIN_RANDOM_BATCH_COUNT} to ${MAX_RANDOM_BATCH_COUNT} (got: ${count})`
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
 * @param {string} [options.format]  'bng-service' (the default) or 'legacy'
 * @param {[number, number]} [options.centre]  the red line's centre, in BNG,
 *   for every file (default Maidenhead)
 * @param {number} [options.seed]  an integer makes the whole batch
 *   reproducible, settings and files; without one every batch differs
 * @returns {{ files: { buffer: Buffer, filenameHint: string, messages: object[] }[], manifest: object }}
 *   `files` are named random-1.gpkg onwards, numbered to the width of
 *   `count`, each with the messages generateSyntheticGpkg gave for it: a
 *   warning there is a file that is not what the batch promises. `manifest` is `{ format, centre, seed?, files: [{ file,
 *   ...settings }] }`: each file's settings, which give the same file again
 *   from generateSyntheticGpkg({ ...settings, centre, format })
 */
export function generateRandomBatch({
  count,
  format = FORMAT_BNG_SERVICE,
  centre,
  seed
} = {}) {
  assertBatchOptions({ count, format, seed })
  const resolvedCentre = defaultCentre(centre)
  const { next } = createChooser(seed)
  const width = String(count).length
  const files = []
  const entries = []
  for (let i = 1; i <= count; i += 1) {
    const settings = randomSettings(next, format)
    const { buffer, messages } = generateSyntheticGpkg({
      ...settings,
      centre: resolvedCentre,
      format
    })
    const filenameHint = `random-${String(i).padStart(width, '0')}.gpkg`
    files.push({ buffer, filenameHint, messages })
    entries.push({ file: filenameHint, ...settings })
  }
  const manifest = {
    format,
    centre: resolvedCentre,
    ...(seed === undefined ? {} : { seed }),
    files: entries
  }
  return { files, manifest }
}
