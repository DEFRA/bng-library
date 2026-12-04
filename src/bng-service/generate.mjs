/**
 * Generate GeoPackages in the BNG Service template format.
 *
 * A synthetic site is drawn natively (`native/`): the same drawing step as
 * the legacy format, from the same seed, built straight into the two-stage
 * site model, so seeds, row overrides and flaws behave as they do for the
 * legacy format and no legacy file is written. The site is then given what
 * only the new template records and written as one file holding both
 * stages, with the template version record.
 *
 * The scenario catalogue draws its sites the same way, and the workbook
 * route draws the site a workbook describes as the legacy workbook route
 * would, then pairs its stages as the template's tools do.
 * `writeBngServiceFromLegacy` converts legacy files that already exist; no
 * generator uses it.
 */

import { clearFixedTimestamp, setFixedTimestamp } from '../gpkg-io/index.mjs'
import { color, header, info, warn } from '../log.mjs'
import {
  CREATED_TREE_INDEX,
  computeLayerCounts
} from '../synthetic/synthetic.mjs'
import {
  drawWorkbookSite,
  MODE_BASELINE,
  MODE_BOTH
} from '../orchestration.mjs'
import {
  addComments,
  addVerticalHabitats,
  addWorseHabitats,
  applyTemplateOverrides,
  clearIrreplaceable,
  WORSE,
  WORSE_KINDS,
  WORSE_KIND_LAYERS,
  ZERO_YEARS,
  defaultVerticalCount,
  resolveWorseCounts
} from './template-features.mjs'
import {
  applyChangeFlaws,
  applyDegradeFlaws,
  assertDegradeSubjectsDrawn,
  applyLineageFlaws,
  isBaselineOnlyFlaw,
  versionRecordsFor
} from './flaws.mjs'
import { siteFromLegacyFile, siteFromLegacyPair } from './from-legacy.mjs'
import { normaliseOverrides } from './native/overrides.mjs'
import { addNamedSiteChanges, addSiteChanges } from './site-changes.mjs'
import { drawSyntheticSite } from './native/synthetic-site.mjs'
import { siteFromWorkbookDraw } from './native/site-from-workbook.mjs'
import { moveVerticalHabitats } from './vertical-from-area.mjs'
import { createChooser } from './random.mjs'
import {
  CURRENT_TEMPLATE_VERSION,
  HABITAT_REF,
  LAYERS,
  STAGE_BASELINE,
  STAGE_POST_INTERVENTION,
  VALID_STAGES
} from './schema.mjs'
import { writeSite } from './site.mjs'
import { TIMING_COLUMNS } from './site-features.mjs'
import { checkTemplateValues } from './check-values.mjs'
import { YES } from './vocabulary.mjs'

const VERSION_PATTERN = /^\d+\.\d+$/
// Fixed metadata timestamp for seeded generation, as the legacy generator uses.
const DETERMINISTIC_TIMESTAMP = '2020-01-01T00:00:00.000Z'
// A default site's irreplaceable parcel: a woodland the template lets the
// surveyor mark irreplaceable (ancient woodland), of Medium distinctiveness
// so the service accepts it, and Retained, as an irreplaceable habitat is.
export const IRREPLACEABLE_WOODLAND =
  'Woodland and forest - Other woodland; broadleaved'
const MIN_PARCELS_FOR_IRREPLACEABLE = 3
const MIN_TREES_FOR_TEMPLATE_TREES = 3
// The layers a default site marks a feature irreplaceable on.
export const IRREPLACEABLE_LAYERS = Object.freeze(['habitats', 'trees'])

function assertIrreplaceableLayers(layers) {
  if (!Array.isArray(layers)) {
    throw new Error(
      `irreplaceableLayers takes an array of ${IRREPLACEABLE_LAYERS.join(', ')} (got: ${JSON.stringify(layers)})`
    )
  }
  const unknown = layers.filter((l) => !IRREPLACEABLE_LAYERS.includes(l))
  if (unknown.length > 0) {
    throw new Error(
      `irreplaceableLayers takes only ${IRREPLACEABLE_LAYERS.join(', ')} (got: ${unknown.join(', ')})`
    )
  }
}

function assertOptions({ stage, templateVersion }) {
  if (!VALID_STAGES.has(stage)) {
    throw new Error(
      `stage must be one of: ${[...VALID_STAGES].join(', ')} (got: ${stage})`
    )
  }
  if (!VERSION_PATTERN.test(templateVersion)) {
    throw new Error(
      `templateVersion must be "<major>.<minor>", such as "1.0" (got: ${templateVersion})`
    )
  }
}

function withSeededClock(seeded, fn) {
  if (seeded) {
    setFixedTimestamp(DETERMINISTIC_TIMESTAMP)
  }
  try {
    return fn()
  } finally {
    if (seeded) {
      clearFixedTimestamp()
    }
  }
}

function reportSite(site, outPath, stage) {
  info('  features (baseline / post-intervention):')
  for (const [key, layer] of Object.entries(site.layers)) {
    const post = stage === STAGE_BASELINE ? 0 : layer.postIntervention.length
    info(`    ${LAYERS[key]}: ${layer.baseline.length} / ${post}`)
  }
  // Every value should be one the template offers. A flaw that writes a
  // value it does not is reported here too, which says the flaw took.
  for (const { table, field, count, examples } of checkTemplateValues(
    outPath
  )) {
    warn(
      `  ${table} / ${field}: ${count} value(s) the template does not offer, e.g. ${examples.map((e) => JSON.stringify(e)).join(', ')}`
    )
  }
  info(color('green', `✔ Done. ${outPath}`))
}

/**
 * Give a site what only the new template records, apply the format's own
 * flaws, and write it as one BNG Service template file. Options as for
 * `writeBngServiceFromLegacy`, all resolved.
 */
function finishSite(site, outPath, chooser, options) {
  const {
    stage,
    templateVersion,
    overrides,
    comments = false,
    verticalHabitats,
    worseHabitats = false,
    worseHabitatCounts = {},
    siteChanges = false,
    scenarioChanges = null,
    emptyLayers = new Set(),
    lineageFlaws = [],
    degradeFlaws = [],
    versionFlaws = [],
    changeFlaws = [],
    replaceableLayers = []
  } = options
  applyTemplateOverrides(site, overrides)
  if (verticalHabitats) {
    addVerticalHabitats(site, verticalHabitats, chooser)
  }
  if (worseHabitats) {
    addWorseHabitats(site, chooser, emptyLayers, worseHabitatCounts)
  }
  if (siteChanges) {
    addSiteChanges(site, chooser, emptyLayers, overrides)
  }
  if (scenarioChanges) {
    addScenarioChanges(site, chooser, emptyLayers, scenarioChanges)
  }
  applyChangeFlaws(site, changeFlaws)
  applyDegradeFlaws(site, degradeFlaws)
  if (comments) {
    addComments(site, chooser)
  }
  warnIrreplaceableKept(clearIrreplaceable(site, replaceableLayers))
  applyLineageFlaws(site, lineageFlaws)
  withSeededClock(chooser.seeded, () =>
    writeSite(outPath, site, {
      stage,
      versionRecords: versionRecordsFor(versionFlaws, templateVersion)
    })
  )
}

/**
 * Add only the habitats that get worse and the watercourse changes a
 * scenario names, as template features would draw them: none of a kind it
 * does not name.
 *
 * A scenario holds complete data, so a watercourse whose condition gets
 * worse, whose years in advance and of delay the template leaves blank for
 * the surveyor to choose, is given 0 for each, as a surveyor records it.
 * The service saves a blank timing Incomplete, where the Metric reads it
 * as 0.
 *
 * @param {{ worseHabitats?: Record<string, number>, siteChanges?: string[] }} changes
 */
function addScenarioChanges(site, chooser, emptyLayers, changes) {
  const { worseHabitats = {}, siteChanges = [] } = changes
  const counts = Object.fromEntries(
    WORSE_KINDS.map((kind) => [kind, worseHabitats[kind] ?? 0])
  )
  for (const kind of Object.keys(worseHabitats)) {
    if (emptyLayers.has(WORSE_KIND_LAYERS[kind])) {
      throw new Error(
        `worseHabitats ${kind} is drawn on ${WORSE_KIND_LAYERS[kind]}, which the site leaves empty`
      )
    }
  }
  addWorseHabitats(site, chooser, emptyLayers, counts)
  assertWorseDrawn(site, worseHabitats)
  const timing = TIMING_COLUMNS.rivers ?? TIMING_COLUMNS.default
  for (const feature of site.layers.rivers.postIntervention) {
    if (feature.worse === WORSE.worseWatercourse) {
      for (const column of timing) {
        feature.values[column] ??= ZERO_YEARS
      }
    }
  }
  addNamedSiteChanges(site, chooser, siteChanges, emptyLayers)
}

// Why a site may draw fewer of a kind than it asks for: an area parcel is
// taken from the Retained parcels there are, and a line needs room in the
// red line.
const SHORTFALL_REASON_LINE = 'no room in the red line'
const SHORTFALL_REASONS = {
  [WORSE.parcel]:
    'too few Retained parcels that can get worse, while another stays whole',
  [WORSE.partlyWorseParcel]:
    'too few Retained parcels that can get worse and be cut in two, while another stays whole',
  [WORSE.splitParcel]:
    'too few Retained parcels that can be enhanced from their condition and cut in three, while another stays whole'
}

/**
 * Refuse a site that drew fewer habitats that get worse of a kind than it
 * asked for: `addWorseHabitats` draws fewer where a site has too few
 * Retained parcels, or a red line no room for a line, and says nothing.
 * A part-worse feature is counted by its worse part, a split parcel by its
 * lost part.
 */
function assertWorseDrawn(site, asked) {
  for (const [kind, count] of Object.entries(asked)) {
    const drawn = site.layers[WORSE_KIND_LAYERS[kind]].postIntervention.filter(
      (f) => f.worse === kind
    ).length
    if (drawn < count) {
      throw new Error(
        `worseHabitats ${kind}: asked for ${count}, the site drew ${drawn} (${SHORTFALL_REASONS[kind] ?? SHORTFALL_REASON_LINE})`
      )
    }
  }
}

/**
 * Say which features `clearIrreplaceable` had to leave irreplaceable, as the
 * service refuses the file for them (BMD-1176) though the caller asked for
 * none on their layer.
 */
function warnIrreplaceableKept(features) {
  for (const feature of features) {
    warn(
      `  ${feature.values[HABITAT_REF]} (${feature.values['Baseline Habitat Type']}) stays irreplaceable: the template allows only Yes for it, so the service will refuse the file`
    )
  }
}

/**
 * Write a site already built as a BNG Service file at another stage, with
 * the template version record: the baseline-stage file of a site whose full
 * file was written first.
 *
 * @param {string} outPath
 * @param {object} site  as `generateBngServiceSynthetic` returns it
 * @param {object} options
 * @param {string} options.stage
 * @param {boolean} [options.seeded]  fix the metadata timestamps
 * @param {string} [options.templateVersion]
 */
export function writeBngServiceSite(outPath, site, options) {
  const {
    stage,
    seeded = false,
    templateVersion = CURRENT_TEMPLATE_VERSION
  } = options
  assertOptions({ stage, templateVersion })
  withSeededClock(seeded, () =>
    writeSite(outPath, site, {
      stage,
      versionRecords: versionRecordsFor([], templateVersion)
    })
  )
}

/**
 * Write a site read from legacy output as one BNG Service template file.
 *
 * @param {{ legacyPath: string } | { baselinePath: string, postInterventionPath: string }} input
 * @param {string} outPath
 * @param {object} [options]
 * @param {number} [options.seed]  reproducible choices and timestamps
 * @param {string} [options.stage]  'baseline' leaves the post-intervention
 *   tables empty; 'post-intervention' (the default) writes both stages
 * @param {string} [options.templateVersion]  the version the record names;
 *   the current template version by default
 * @param {object} [options.overrides]  the generator's row overrides, checked
 *   as every route checks them (see `native/overrides.mjs`). The file's own
 *   values stand: only the template-only fields (`irreplaceable`, `comment`,
 *   `postInterventionComment`) are applied, so a key that shapes a drawn
 *   site, such as `habitatRef`, has nothing to act on
 * @param {boolean} [options.comments]  add surveyor comments
 * @param {{ count: number, rows?: object[] }} [options.verticalHabitats]
 * @param {boolean} [options.worseHabitats]  record habitats that get worse
 *   (see `addWorseHabitats`)
 * @param {Set<string>} [options.emptyLayers]  layers an empty-layer flaw
 *   leaves with no rows, which gain no habitat that gets worse
 * @param {string[]} [options.lineageFlaws]
 * @param {string[]} [options.degradeFlaws]  each breaks one habitat that
 *   gets worse, so the site needs `worseHabitats`
 * @param {string[]} [options.versionFlaws]
 * @returns {object} the site written
 */
export function writeBngServiceFromLegacy(input, outPath, options = {}) {
  const {
    seed,
    stage = STAGE_POST_INTERVENTION,
    templateVersion = CURRENT_TEMPLATE_VERSION,
    overrides,
    comments = false,
    verticalHabitats,
    worseHabitats = false,
    emptyLayers = new Set(),
    lineageFlaws = [],
    degradeFlaws = [],
    versionFlaws = []
  } = options
  assertOptions({ stage, templateVersion })
  // Checked as every route checks them, so a mistyped key is refused here
  // too, though only the template-only fields act on a file read in.
  const checkedOverrides = overrides && normaliseOverrides(overrides)
  const chooser = createChooser(seed)
  const readOptions = {
    uuidFor: (layerKey, index) => chooser.uuid(`${layerKey}/${index}`),
    choose: chooser.next
  }
  const site = input.legacyPath
    ? siteFromLegacyFile(input.legacyPath, readOptions)
    : siteFromLegacyPair(
        input.baselinePath,
        input.postInterventionPath,
        readOptions
      )
  finishSite(site, outPath, chooser, {
    stage,
    templateVersion,
    overrides: checkedOverrides,
    comments,
    verticalHabitats,
    worseHabitats,
    emptyLayers,
    lineageFlaws,
    degradeFlaws,
    versionFlaws
  })
  return site
}

// ------------------------------------------------------------- synthetic

function unpinned(rows, index) {
  return rows?.[index] === undefined
}

/**
 * Row overrides that make a default site show what only the new template
 * records: an irreplaceable woodland parcel, a veteran (irreplaceable) tree
 * and an Enhanced tree. Each goes on a row nothing else pins, at the end of
 * its layer, clear of the flaw overrides that pin the first rows and of the
 * tree the legacy generator always plants. `irreplaceableLayers` marks
 * them No once the site is drawn (see `clearIrreplaceable`).
 */
function templateFeatureOverrides(counts, attributeOverrides) {
  const overrides = { ...attributeOverrides }
  const habitats = [...(attributeOverrides.habitats ?? [])]
  const lastParcel = counts.numHabitats - 1
  if (
    counts.numHabitats >= MIN_PARCELS_FOR_IRREPLACEABLE &&
    unpinned(habitats, lastParcel)
  ) {
    habitats[lastParcel] = {
      habitatFullName: IRREPLACEABLE_WOODLAND,
      retention: 'Retained',
      irreplaceable: YES
    }
    overrides.habitats = habitats
  }
  const trees = [...(attributeOverrides.trees ?? [])]
  const free = []
  for (let i = counts.numTrees - 1; i >= 0 && free.length < 2; i -= 1) {
    if (i !== CREATED_TREE_INDEX && unpinned(trees, i)) {
      free.push(i)
    }
  }
  if (counts.numTrees >= MIN_TREES_FOR_TEMPLATE_TREES && free.length === 2) {
    trees[free[0]] = { retention: 'Retained', irreplaceable: YES }
    trees[free[1]] = { retention: 'Enhanced' }
    overrides.trees = trees
  }
  return overrides
}

function logSyntheticBanner(outPath, centre, plan, stage, templateVersion) {
  header('Generating BNG Service template GeoPackage', 'cyan')
  info(
    `  ${plan.numParcels} habitat parcels; stage: ${stage}; template version ${templateVersion}`
  )
  if (plan.geometricFlawNames?.length) {
    info(`  geometric flaws: ${plan.geometricFlawNames.join(', ')}`)
  }
  for (const name of [
    ...(plan.lineageFlawNames ?? []),
    ...(plan.degradeFlawNames ?? []),
    ...(plan.changeFlawNames ?? []),
    ...(plan.versionFlawNames ?? [])
  ]) {
    info(`  flaw: ${name}`)
  }
  info(`  centre: ${centre[0]},${centre[1]} (BNG)`)
  info(`  → ${outPath}`)
}

/**
 * A change flaw breaks a change the default site draws (the re-meandered
 * watercourse, for one), on its post-intervention layer. So it needs that
 * site, with template features and no geometric flaw, a watercourse layer
 * to draw the change on, and a file with a post-intervention stage. A flaw
 * marked `baselineOnly` is the reverse: it changes a baseline watercourse
 * alone, and the outcome it records holds only for a baseline upload, so it
 * needs a baseline-stage file. Checked
 * before anything is drawn, so a caller is told at once, rather than after
 * the site is drawn, or handed a baseline file whose name promises a flaw it
 * does not hold.
 */
function assertChangeFlawsDrawn(
  changeFlawNames,
  { enrich, stage, emptyLayers }
) {
  if (changeFlawNames.length === 0) {
    return
  }
  const names = changeFlawNames.join(', ')
  if (!enrich) {
    throw new Error(
      `${names} breaks a change the default site draws, so it needs template features on and no geometric flaw`
    )
  }
  if (emptyLayers.has('rivers')) {
    throw new Error(
      `${names} breaks a watercourse change, so it cannot be drawn with the rivers layer empty`
    )
  }
  const baselineOnly = changeFlawNames.every(isBaselineOnlyFlaw)
  if (stage === STAGE_BASELINE && !baselineOnly) {
    throw new Error(
      `${names} breaks a post-intervention change, so it cannot be written to a baseline-only file`
    )
  }
  if (stage !== STAGE_BASELINE && baselineOnly) {
    throw new Error(
      `${names} leaves a baseline watercourse with no type, which the service accepts at a baseline upload and refuses once a post-intervention file follows, so it must be written with stage: '${STAGE_BASELINE}'`
    )
  }
}

/**
 * Generate one synthetic site in the BNG Service template format, drawn
 * natively: the same plan `generateOne` takes, plus the new format's flaws
 * and options. No legacy file is written.
 *
 * @param {string} outPath
 * @param {[number, number]} centre
 * @param {object} plan  as for `generateOne`, plus `lineageFlawNames`,
 *   `degradeFlawNames`, `changeFlawNames` (each breaks a change the default
 *   site draws, or moves one of its watercourses, so it needs template
 *   features) and `versionFlawNames`;
 *   `attributeOverrides` may also hold a
 *   `verticalHabitats` layer and the template-only row fields; and
 *   `scenarioChanges`, `{ worseHabitats, siteChanges }`, the habitats that
 *   get worse (counts by kind, as WORSE_KINDS names them) and the watercourse
 *   changes (NAMED_SITE_CHANGES) a scenario holds, drawn only without
 *   template features, which draw their own
 * @param {object} [options]
 * @param {string} [options.stage]
 * @param {string} [options.templateVersion]
 * @param {boolean} [options.templateFeatures]  true (the default) adds what
 *   only the new template records: vertical area habitats, comments, an
 *   irreplaceable parcel and tree, an Enhanced tree, and a habitat that gets
 *   worse on each layer that can. The scenario
 *   catalogue turns it off, so each scenario holds exactly what it pins.
 * @param {string[]} [options.irreplaceableLayers]  the layers, of
 *   IRREPLACEABLE_LAYERS, that keep the irreplaceable parcel or tree the
 *   template features add: both by default. On a layer not named, no
 *   feature is marked irreplaceable, bar a habitat the template always
 *   marks so, which stays Yes with a warning (see `clearIrreplaceable`).
 *   The service refuses an irreplaceable habitat (BMD-1176, BMD-1172).
 *   Taken only with template features
 * @param {Record<string, number>} [options.worseHabitatCounts]  how many of
 *   each kind of habitat that gets worse to draw, by kind (WORSE_KINDS), in
 *   place of one each (none of `partly-worse-parcel` or `split-parcel`):
 *   `{ hedge: 4, 'partly-worse-hedge': 3 }` shows more hedgerows that get
 *   worse. Taken only where the site draws habitats that
 *   get worse: with template features, or a degrade flaw. A change flaw
 *   needs template features, no geometric flaw and a post-intervention
 *   stage; one marked `baselineOnly`, which changes a baseline watercourse
 *   alone, needs `stage: 'baseline'` instead (see `assertChangeFlawsDrawn`)
 */
export function generateBngServiceSynthetic(
  outPath,
  centre,
  plan,
  options = {}
) {
  const {
    stage = STAGE_POST_INTERVENTION,
    templateVersion = CURRENT_TEMPLATE_VERSION,
    templateFeatures = true,
    irreplaceableLayers = IRREPLACEABLE_LAYERS,
    worseHabitatCounts
  } = options
  assertOptions({ stage, templateVersion })
  assertIrreplaceableLayers(irreplaceableLayers)
  const {
    attributeOverrides = {},
    emptyLayers = new Set(),
    geometricFlawNames = [],
    lineageFlawNames = [],
    degradeFlawNames = [],
    versionFlawNames = [],
    changeFlawNames = [],
    scenarioChanges = null
  } = plan
  // A geometric flaw draws the minimal bad fixture, which holds nothing else.
  const enrich = templateFeatures && geometricFlawNames.length === 0
  if (scenarioChanges && (templateFeatures || geometricFlawNames.length > 0)) {
    throw new Error(
      'scenarioChanges are drawn only without template features, which draw their own, and on a site with no geometric flaw'
    )
  }
  assertChangeFlawsDrawn(changeFlawNames, { enrich, stage, emptyLayers })
  const worseHabitats = enrich || degradeFlawNames.length > 0
  if (worseHabitatCounts !== undefined) {
    if (!worseHabitats) {
      throw new Error(
        'worseHabitatCounts needs a site that draws habitats that get worse: one with template features and no geometric flaw, or a degrade flaw'
      )
    }
    assertDegradeSubjectsDrawn(
      degradeFlawNames,
      resolveWorseCounts(worseHabitatCounts)
    )
  }
  const counts = computeLayerCounts(plan.numParcels, emptyLayers, plan.numTrees)
  const overrides = normaliseOverrides(
    enrich
      ? templateFeatureOverrides(counts, attributeOverrides)
      : attributeOverrides
  )
  logSyntheticBanner(outPath, centre, plan, stage, templateVersion)
  const chooser = createChooser(plan.seed)
  const site = drawSyntheticSite(
    centre,
    { ...plan, attributeOverrides: overrides },
    chooser
  )
  const verticalRows = overrides.verticalHabitats ?? []
  finishSite(site, outPath, chooser, {
    stage,
    templateVersion,
    overrides,
    comments: enrich,
    // A degrade flaw breaks a habitat that gets worse, so it adds them.
    worseHabitats,
    worseHabitatCounts,
    siteChanges: enrich,
    scenarioChanges,
    emptyLayers,
    verticalHabitats:
      enrich && !emptyLayers.has('verticalHabitats')
        ? { count: defaultVerticalCount(plan.numParcels), rows: verticalRows }
        : { count: 0, rows: verticalRows },
    lineageFlaws: lineageFlawNames,
    degradeFlaws: degradeFlawNames,
    versionFlaws: versionFlawNames,
    changeFlaws: changeFlawNames,
    // Drawn irreplaceable as the default site draws them, so the rest of the
    // site is the same, then marked No on the layers not named.
    replaceableLayers: enrich
      ? IRREPLACEABLE_LAYERS.filter((l) => !irreplaceableLayers.includes(l))
      : []
  })
  reportSite(site, outPath, stage)
  return site
}

// --------------------------------------------------------------- workbook

/**
 * Generate the site a metric workbook describes, in the BNG Service template
 * format, drawn natively: the geometry the legacy workbook route draws, from
 * the same seed, with its two stages paired into one file and no legacy file
 * written. `stage: 'baseline'` writes the baseline-stage file.
 * `seed` makes it reproducible: the same workbook and seed give the same file
 * to the byte.
 *
 * @returns {{ success: boolean, plan: object }}
 */
export function generateBngServiceFromWorkbook(
  outPath,
  workbook,
  sourceLabel,
  {
    strict = false,
    centre,
    seed,
    stage = STAGE_POST_INTERVENTION,
    templateVersion = CURRENT_TEMPLATE_VERSION
  } = {}
) {
  assertOptions({ stage, templateVersion })
  const drawn = drawWorkbookSite(workbook, sourceLabel, {
    strict,
    centre,
    mode: stage === STAGE_BASELINE ? MODE_BASELINE : MODE_BOTH,
    seed,
    outPath
  })
  if (!drawn.success) {
    return { success: false, plan: drawn.plan }
  }
  const chooser = createChooser(seed)
  const site = siteFromWorkbookDraw(drawn, {
    uuidFor: (layerKey, index) => chooser.uuid(`${layerKey}/${index}`),
    choose: chooser.next
  })
  moveVerticalHabitats(site, (i) => chooser.uuid(`verticalHabitats/moved/${i}`))
  finishSite(site, outPath, chooser, { stage, templateVersion })
  reportSite(site, outPath, stage)
  return { success: true, plan: drawn.plan }
}
