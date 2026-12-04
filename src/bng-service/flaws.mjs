/**
 * The flaws only a BNG Service template file can carry: in the lineage that
 * links a post-intervention feature to its baseline parent, and in the
 * record of the template version. Each is applied to an otherwise valid
 * file, so it trips one check and nothing else.
 *
 * The legacy flaws (see ../synthetic/flaws.mjs) apply to the new format as
 * well, remapped to its tables, bar `tree-count-not-whole`: the template has
 * no Count column, so the flaw cannot be expressed.
 *
 * Each flaw's `errorCode` is the code the backend refuses its file with
 * (bng-metric-backend#541 for the lineage and degrade flaws, #693 for
 * `lineage-parent-wrong`, refused once the area habitat lies outside the
 * parent it names), or, in parentheses, what the service does where it
 * accepts the file: the two degrade-watercourse flaws, saved Incomplete
 * (bng-metric-backend#542).
 *
 * The degrade flaws break one rule of a habitat that gets worse (see
 * addWorseHabitats in template-features.mjs), as the Metric User Guide records
 * it: section 5 for an area habitat or hedgerow (Created in its own type, in a
 * lower condition, 30 plus years in advance), section 7 for a watercourse.
 * Asking for one adds the habitats that get worse, if the site has none.
 *
 * The site-change flaws break one of the changes the default site draws
 * (see site-changes.mjs): `remeandered-watercourse-outside` moves the bend of
 * its re-meandered watercourse 15 m outside the red line (BMD-1212), which
 * the service refuses as it refuses any watercourse further outside it than
 * its type allows (BMD-1109).
 *
 * The rest of them move one of the default site's watercourses outside the
 * red line by a distance set against that rule (see outside-redline.mjs): a
 * canal and a ditch on their limit, 10 m and 5 m, which the service accepts,
 * and just over it, which it refuses; a culvert, which has no allowance; a
 * ditch wholly outside the red line and within its limit, accepted; and a
 * watercourse with no type, on and just over the 10 m the service allows it.
 * The untyped ones change a baseline watercourse alone, and are written to a
 * baseline-stage file only (`baselineOnly`): a baseline with an untyped
 * watercourse is Incomplete, which the service accepts on its own and
 * refuses once a post-intervention file follows. Written with both stages,
 * the at-limit file would be refused though its flaw says accepted.
 */

import { error } from '../log.mjs'
import { lengthMetres } from '../measure/index.mjs'
import { geometryWkt } from './site.mjs'
import {
  CURRENT_TEMPLATE_VERSION,
  HABITAT_REF,
  versionRecordText
} from './schema.mjs'
import {
  ADVANCE,
  WORSE,
  retainedPart,
  splitLine
} from './template-features.mjs'
import { distinctiveness, NOT_APPLICABLE } from './vocabulary.mjs'
import { CHANGE } from './site-changes.mjs'
import {
  extendOutside,
  extendUntypedOutside,
  moveWhollyOutside,
  pointOutside
} from './outside-redline.mjs'

export const CATEGORY_LINEAGE = 'lineage'
export const CATEGORY_VERSION = 'version'
export const CATEGORY_DEGRADE = 'degrade'
export const CATEGORY_CHANGE = 'site-change'

const CATEGORY_LABELS = {
  [CATEGORY_LINEAGE]: 'lineage',
  [CATEGORY_VERSION]: 'template-version',
  [CATEGORY_DEGRADE]: 'degraded-habitat',
  [CATEGORY_CHANGE]: 'site-change'
}

const SAVED_INCOMPLETE_ADVANCE_CLEARED =
  '(accepted; saved Incomplete with the advance cleared)'
const SAVED_INCOMPLETE_NO_ADVANCE =
  '(accepted; saved Incomplete for want of an advance)'
const WATERCOURSE_ADVANCE = '10'
const UNKNOWN_REF = 'NOT-IN-BASELINE'
const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000'
// The mismatched parent shape is the parent moved this far east: well over
// the millimetre the service compares to, and clearly not a rounding slip.
const SHIFT_M = 5
// How far a re-meandered channel's bend is moved outside the red line. The
// service lets a watercourse lie outside it by a distance set by its type, 10 m
// for a canal at the most and 5 m for a ditch (BMD-1109); this is beyond both.
const OUTSIDE_REDLINE_M = 15
// How far outside the red line the service lets each type of watercourse lie
// (BMD-1109). A culvert has no allowance.
const CANAL_LIMIT_M = 10
const DITCH_LIMIT_M = 5
// A watercourse with no type is allowed the most any type is.
const UNTYPED_LIMIT_M = 10
// A file "on" a limit ends within a micrometre of it (outside-redline.mjs).
// The service accepts it: it grows the red line by the distance and a
// millimetre more, so that a point drawn on the distance passes whichever side
// floating point puts it (bng-metric-backend, WATERCOURSE_TOLERANCE_ALLOWANCE_M).
// How far over its limit a watercourse the service should refuse is put: a
// ditch 5.1 m outside is refused where a canal there would be accepted.
const OVER_LIMIT_M = 0.1
// How far outside the red line the culvert is run: within what a ditch or a
// canal is allowed, and refused all the same.
const CULVERT_OUTSIDE_M = 1
// A ditch drawn wholly outside the red line lies halfway to its limit.
const WHOLLY_OUTSIDE_M = DITCH_LIMIT_M / 2
const CANALS = 'Canals'
const DITCHES = 'Ditches'
const CULVERT = 'Culvert'
const OUTSIDE_REDLINE = 'WATERCOURSES_OUTSIDE_REDLINE'
const acceptedWithin = (type, limit) =>
  `(accepted; a ${type} may lie up to ${limit} m outside the red line)`

/** The legacy flaws the template cannot carry. */
export const LEGACY_ONLY_FLAWS = new Set(['tree-count-not-whole'])

/**
 * The legacy flaws the template carries on another layer, so the backend
 * refuses them with another code: the template draws an IGGI on the Vertical
 * Area Habitats layers, as a line along its base (site-features.mjs).
 * VERTICAL_HABITATS_OUTSIDE_REDLINE comes with the backend's reading of
 * vertical area habitats (bng-metric-backend#578).
 */
export const REMAPPED_LEGACY_FLAWS = Object.freeze({
  'iggi-outside': Object.freeze({
    description:
      'an IGGI, a vertical area habitat, is placed outside the redline',
    errorCode: 'VERTICAL_HABITATS_OUTSIDE_REDLINE'
  })
})

const continuing = (feature) =>
  feature.parent &&
  ['Retained', 'Enhanced'].includes(feature.values['Retention Category'])

/** The first continuing area habitat: the feature a lineage flaw breaks. */
function lineageSubject(site) {
  const feature = site.layers.habitats.postIntervention.find(continuing)
  if (!feature) {
    throw new Error(
      'a lineage flaw needs a Retained or Enhanced area habitat; this site has none'
    )
  }
  return feature
}

/**
 * The habitat that gets worse that the degrade flaw `flaw` breaks: the first
 * of the kind its `worse` names, on that layer.
 */
function worseSubject(site, flaw) {
  const { layerKey, kind } = BNG_SERVICE_FLAWS[flaw].worse
  const feature = site.layers[layerKey].postIntervention.find(
    (f) => f.worse === kind
  )
  if (!feature) {
    throw new Error(
      `${flaw} needs a ${kind.replaceAll('-', ' ')} that gets worse; this site has none: the layer is empty, or no line fits inside the red line`
    )
  }
  return feature
}

/**
 * The post-intervention area habitat degrade-habitat-ref-blank empties the
 * ref of: the one that gets worse, or, on a site too small to draw one, the
 * last linked to its parent, clear of the first continuing one the lineage
 * flaws take.
 */
function blankRefSubject(site) {
  const rows = site.layers.habitats.postIntervention
  const worse = rows.find((f) => f.worse === WORSE.parcel)
  if (worse) {
    return worse
  }
  const first = rows.find(continuing)
  const linked = rows.filter((f) => f.parent && f !== first)
  if (linked.length === 0) {
    throw new Error(
      'degrade-habitat-ref-blank needs a post-intervention area habitat linked to its parent, besides the one the lineage flaws take; this site has none'
    )
  }
  return linked.at(-1)
}

/**
 * Split a Created watercourse's row in two: a Retained first part, in its
 * baseline values, and the Created rest. Both keep the parent.
 */
function splitWatercourse(site, feature) {
  const base = feature.parent.values
  const type = base['Baseline River Type']
  const ref = feature.values[HABITAT_REF]
  const [kept, rest] = splitLine(feature.geometry, 1 / 2)
  const retained = retainedPart(feature.parent, kept, `${ref}a`, {
    'Proposed River Type': type,
    'Proposed Distinctiveness': distinctiveness('rivers', type, true),
    'Proposed Condition': base['Baseline Condition'],
    'Proposed Encroachment into Watercourse':
      base['Baseline Encroachment into Watercourse'],
    'Proposed Encroachment into riparian zone':
      base['Baseline Encroachment into riparian zone'],
    'Enhancement Type': NOT_APPLICABLE
  })
  feature.geometry = rest
  feature.values[HABITAT_REF] = `${ref}b`
  feature.values.Length = lengthMetres(rest)
  const rows = site.layers.rivers.postIntervention
  rows.splice(rows.indexOf(feature), 0, retained)
}

function shifted(geometry) {
  const move = ([x, y]) => [x + SHIFT_M, y]
  if (geometry.type === 'Polygon') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((r) => r.map(move))
    }
  }
  if (geometry.type === 'LineString') {
    return { ...geometry, coordinates: geometry.coordinates.map(move) }
  }
  return { ...geometry, coordinates: move(geometry.coordinates) }
}

function nextMajorVersion(version) {
  return `${Number.parseInt(version, 10) + 1}.0`
}

/**
 * Registry of the BNG Service template flaws, in the shape of the legacy
 * FLAWS registry: `description`, `errorCode`, `category`, and either
 * `applyToSite(site)` (lineage) or `versionRecords(version)` (version).
 */
export const BNG_SERVICE_FLAWS = {
  'lineage-parent-missing': {
    description:
      'a Retained area habitat carries no Parent Ref, parent_uuid or parent_geom, so it names no baseline habitat it continues',
    errorCode: 'STAGED_PARENT_LINK_MISSING',
    category: CATEGORY_LINEAGE,
    applyToSite(site) {
      lineageSubject(site).lineage = { ref: null, uuid: null, geom: null }
    }
  },
  'lineage-parent-unknown': {
    description:
      'a Retained area habitat names a parent, by Parent Ref and parent_uuid, that is not in the baseline',
    errorCode: 'STAGED_UNKNOWN_PARENT_REF',
    category: CATEGORY_LINEAGE,
    applyToSite(site) {
      const feature = lineageSubject(site)
      feature.lineage = {
        ref: UNKNOWN_REF,
        uuid: UNKNOWN_UUID,
        geom: geometryWkt(feature.parent.geometry)
      }
    }
  },
  'lineage-parent-wrong': {
    description:
      'a Retained area habitat names another baseline parcel as its parent, so it lies outside the parent it names',
    errorCode: 'STAGED_OUTSIDE_PARENT',
    category: CATEGORY_LINEAGE,
    applyToSite(site) {
      const feature = lineageSubject(site)
      const other = site.layers.habitats.baseline.find(
        (b) => b !== feature.parent
      )
      if (!other) {
        throw new Error(
          'lineage-parent-wrong needs at least two baseline parcels'
        )
      }
      feature.lineage = {
        ref: other.values[HABITAT_REF],
        uuid: other.uuid,
        geom: geometryWkt(other.geometry)
      }
    }
  },
  'lineage-parent-geom-mismatch': {
    description: `a Retained area habitat's parent_geom is its parent's shape moved ${SHIFT_M} m, as if the baseline changed after the copy`,
    errorCode: 'STAGED_BASELINE_DRIFTED',
    category: CATEGORY_LINEAGE,
    applyToSite(site) {
      const feature = lineageSubject(site)
      feature.lineage = {
        ref: feature.parent.values[HABITAT_REF],
        uuid: feature.parent.uuid,
        geom: geometryWkt(shifted(feature.parent.geometry))
      }
    }
  },
  'lineage-parent-geom-missing': {
    description:
      "a Retained area habitat names its parent by Parent Ref and parent_uuid, but has no parent_geom, so the parent's shape cannot be compared",
    errorCode: 'STAGED_BASELINE_DRIFTED',
    category: CATEGORY_LINEAGE,
    applyToSite(site) {
      const feature = lineageSubject(site)
      feature.lineage = {
        ref: feature.parent.values[HABITAT_REF],
        uuid: feature.parent.uuid,
        geom: null
      }
    }
  },
  'degrade-habitat-ref-blank': {
    description:
      'an area habitat that gets worse has an empty Habitat Ref on its post-intervention row only; its baseline row keeps its ref, so only a check of the post-intervention tables finds it',
    errorCode: 'HABITAT_REF_MISSING',
    category: CATEGORY_DEGRADE,
    worse: { layerKey: 'habitats', kind: WORSE.parcel },
    applyToSite(site) {
      // Empty rather than spaces, which missing-habitat-ref writes on both
      // stages: between them the two cover a blank and an empty ref.
      blankRefSubject(site).values[HABITAT_REF] = ''
    }
  },
  'degrade-watercourse-advance-not-encroachment': {
    description:
      'a watercourse whose condition gets worse, with no change of encroachment, is created 10 years in advance, which the Metric allows only where encroachment increases with no other impact',
    errorCode: SAVED_INCOMPLETE_ADVANCE_CLEARED,
    category: CATEGORY_DEGRADE,
    worse: { layerKey: 'rivers', kind: WORSE.worseWatercourse },
    applyToSite(site) {
      const feature = worseSubject(
        site,
        'degrade-watercourse-advance-not-encroachment'
      )
      feature.values[ADVANCE] = WATERCOURSE_ADVANCE
    }
  },
  'degrade-watercourse-encroachment-no-advance': {
    description:
      'a watercourse whose only change is more encroachment has no years created in advance, though the Metric allows 10 or more for it',
    errorCode: SAVED_INCOMPLETE_NO_ADVANCE,
    category: CATEGORY_DEGRADE,
    worse: { layerKey: 'rivers', kind: WORSE.encroachedWatercourse },
    applyToSite(site) {
      const feature = worseSubject(
        site,
        'degrade-watercourse-encroachment-no-advance'
      )
      feature.values[ADVANCE] = null
    }
  },
  'degrade-watercourse-retained-and-created': {
    description:
      'a baseline watercourse has both a Retained and a Created post-intervention part. The template records part of a stretch changing by splitting it at the baseline survey, as the service cannot measure part of a watercourse',
    errorCode: 'STAGED_WATERCOURSE_RETAINED_AND_CREATED',
    category: CATEGORY_DEGRADE,
    worse: { layerKey: 'rivers', kind: WORSE.encroachedWatercourse },
    applyToSite(site) {
      splitWatercourse(
        site,
        worseSubject(site, 'degrade-watercourse-retained-and-created')
      )
    }
  },
  'remeandered-watercourse-outside': {
    description: `the re-meandered watercourse's new route goes ${OUTSIDE_REDLINE_M} m outside the red line: its bend is moved out across the boundary, while its baseline line stays inside`,
    errorCode: OUTSIDE_REDLINE,
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      remeanderOutside(site)
    }
  },
  'canal-outside-at-limit': {
    description: `a canal runs on across the red line to end ${CANAL_LIMIT_M} m outside it, on the limit for a canal, at both stages`,
    errorCode: acceptedWithin('canal', CANAL_LIMIT_M),
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      extendOutside(site, 'canal-outside-at-limit', CANALS, CANAL_LIMIT_M)
    }
  },
  'canal-outside-over-limit': {
    description: `a canal runs on across the red line to end ${CANAL_LIMIT_M + OVER_LIMIT_M} m outside it, ${OVER_LIMIT_M} m over the limit for a canal, at both stages`,
    errorCode: OUTSIDE_REDLINE,
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      extendOutside(
        site,
        'canal-outside-over-limit',
        CANALS,
        CANAL_LIMIT_M + OVER_LIMIT_M
      )
    }
  },
  'ditch-outside-at-limit': {
    description: `a baseline ditch runs on across the red line to end ${DITCH_LIMIT_M} m outside it, on the limit for a ditch`,
    errorCode: acceptedWithin('ditch', DITCH_LIMIT_M),
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      extendOutside(site, 'ditch-outside-at-limit', DITCHES, DITCH_LIMIT_M)
    }
  },
  'ditch-outside-over-limit': {
    description: `a baseline ditch runs on across the red line to end ${DITCH_LIMIT_M + OVER_LIMIT_M} m outside it, ${OVER_LIMIT_M} m over the limit for a ditch, where a canal would be within its own`,
    errorCode: OUTSIDE_REDLINE,
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      extendOutside(
        site,
        'ditch-outside-over-limit',
        DITCHES,
        DITCH_LIMIT_M + OVER_LIMIT_M
      )
    }
  },
  'culvert-outside': {
    description: `a culvert runs on across the red line to end ${CULVERT_OUTSIDE_M} m outside it, at both stages: a culvert has no allowance, though a ditch or a canal would be within its own`,
    errorCode: OUTSIDE_REDLINE,
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      extendOutside(site, 'culvert-outside', CULVERT, CULVERT_OUTSIDE_M)
    }
  },
  'ditch-wholly-outside-within-limit': {
    description: `a ditch lies wholly outside the red line, along it and ${WHOLLY_OUTSIDE_M} m out, within the limit for a ditch`,
    errorCode: acceptedWithin('ditch', DITCH_LIMIT_M),
    category: CATEGORY_CHANGE,
    applyToSite(site) {
      moveWhollyOutside(
        site,
        'ditch-wholly-outside-within-limit',
        DITCHES,
        WHOLLY_OUTSIDE_M
      )
    }
  },
  'untyped-watercourse-outside-at-limit': {
    description: `a baseline watercourse with no River Type runs on across the red line to end ${UNTYPED_LIMIT_M} m outside it, on the limit for a watercourse with no type`,
    errorCode: `(accepted; saved Incomplete for want of a type, which may lie up to ${UNTYPED_LIMIT_M} m outside the red line)`,
    category: CATEGORY_CHANGE,
    baselineOnly: true,
    applyToSite(site) {
      extendUntypedOutside(
        site,
        'untyped-watercourse-outside-at-limit',
        UNTYPED_LIMIT_M
      )
    }
  },
  'untyped-watercourse-outside-over-limit': {
    description: `a baseline watercourse with no River Type runs on across the red line to end ${UNTYPED_LIMIT_M + OVER_LIMIT_M} m outside it, ${OVER_LIMIT_M} m over the limit for a watercourse with no type`,
    errorCode: OUTSIDE_REDLINE,
    category: CATEGORY_CHANGE,
    baselineOnly: true,
    applyToSite(site) {
      extendUntypedOutside(
        site,
        'untyped-watercourse-outside-over-limit',
        UNTYPED_LIMIT_M + OVER_LIMIT_M
      )
    }
  },
  'version-record-missing': {
    description: 'the GeoPackage has no template version record',
    errorCode: 'TEMPLATE_VERSION_MISSING',
    category: CATEGORY_VERSION,
    versionRecords: () => []
  },
  'version-record-duplicated': {
    description: 'the GeoPackage has two template version records',
    errorCode: 'TEMPLATE_VERSION_DUPLICATED',
    category: CATEGORY_VERSION,
    versionRecords: (version) => [
      versionRecordText(version),
      versionRecordText(version)
    ]
  },
  'version-unsupported': {
    description: `the template version record names a version the service does not support (the next major version after ${CURRENT_TEMPLATE_VERSION})`,
    errorCode: 'TEMPLATE_VERSION_UNSUPPORTED',
    category: CATEGORY_VERSION,
    versionRecords: (version) => [versionRecordText(nextMajorVersion(version))]
  }
}

export const BNG_SERVICE_FLAW_NAMES = Object.keys(BNG_SERVICE_FLAWS)

/** The listFlaws() entries of the BNG Service template flaws. */
export function listBngServiceFlaws() {
  return BNG_SERVICE_FLAW_NAMES.map((name) => {
    const flaw = BNG_SERVICE_FLAWS[name]
    return {
      name,
      description: flaw.description,
      errorCode: flaw.errorCode,
      category: flaw.category,
      categoryLabel: CATEGORY_LABELS[flaw.category],
      standalone: false,
      // The one stage the flaw can be written at, where it has one, so a
      // caller that draws every flaw can ask for it.
      baselineOnly: flaw.baselineOnly === true
    }
  })
}

/**
 * Split a flaw selection into the legacy flaws, for the legacy generator to
 * draw, and the BNG Service template flaws, applied to the converted site.
 * At most one version flaw: each says what the whole record is. At most one
 * lineage flaw, one degrade flaw and one site-change flaw: two of any would
 * break the same row.
 */
export function partitionFlaws(names = []) {
  const legacy = []
  const lineage = []
  const version = []
  const degrade = []
  const change = []
  for (const name of names) {
    if (LEGACY_ONLY_FLAWS.has(name)) {
      error(
        `Flaw "${name}" cannot be written in the BNG Service template: it has no Count column, each tree point is one tree`
      )
    }
    const flaw = BNG_SERVICE_FLAWS[name]
    if (!flaw) {
      legacy.push(name)
    } else if (flaw.category === CATEGORY_LINEAGE) {
      lineage.push(name)
    } else if (flaw.category === CATEGORY_DEGRADE) {
      degrade.push(name)
    } else if (flaw.category === CATEGORY_CHANGE) {
      change.push(name)
    } else {
      version.push(name)
    }
  }
  if (version.length > 1) {
    error(`Only one template-version flaw at a time; got ${version.join(', ')}`)
  }
  if (lineage.length > 1) {
    error(
      `Only one lineage flaw at a time, as each restamps the same feature; got ${lineage.join(', ')}`
    )
  }
  if (degrade.length > 1) {
    error(
      `Only one degraded-habitat flaw at a time, as some break the same row; got ${degrade.join(', ')}`
    )
  }
  if (change.length > 1) {
    error(`Only one site-change flaw at a time; got ${change.join(', ')}`)
  }
  return { legacy, lineage, version, degrade, change }
}

/**
 * Refuse counts that draw none of the habitat that gets worse a degrade flaw
 * breaks, so the flaw is not left to fail later for a reason it cannot name.
 *
 * Throws FlawSelectionError for a name that is not a degrade flaw.
 *
 * @param {string[]} names  the degrade flaws asked for
 * @param {Record<string, number>} counts  by kind, as resolveWorseCounts gives
 */
export function assertDegradeSubjectsDrawn(names, counts) {
  for (const name of names) {
    const flaw = BNG_SERVICE_FLAWS[name]
    if (flaw?.category !== CATEGORY_DEGRADE) {
      error(
        `"${name}" is not a degraded-habitat flaw; assertDegradeSubjectsDrawn takes only those`
      )
    }
    const { kind } = flaw.worse
    if (counts[kind] === 0) {
      throw new Error(
        `${name} breaks a habitat that gets worse of kind ${kind}, so worseHabitatCounts cannot set ${kind} to 0`
      )
    }
  }
}

/** Apply degrade flaws to the site, after its habitats that get worse. */
export function applyDegradeFlaws(site, names) {
  for (const name of names) {
    BNG_SERVICE_FLAWS[name].applyToSite(site)
  }
}

/**
 * Whether a flaw is written to a baseline-stage file only: it changes a
 * baseline watercourse alone, and the outcome it records holds only for a
 * baseline upload.
 */
export function isBaselineOnlyFlaw(name) {
  return BNG_SERVICE_FLAWS[name]?.baselineOnly === true
}

/** Apply site-change flaws to the site, after its site changes. */
export function applyChangeFlaws(site, names) {
  for (const name of names) {
    BNG_SERVICE_FLAWS[name].applyToSite(site)
  }
}

/**
 * Move the bend of the default site's re-meandered watercourse out across
 * the red line: to `OUTSIDE_REDLINE_M` beyond the edge nearest it, square
 * to that edge. Its ends, and its baseline line, stay inside.
 */
function remeanderOutside(site) {
  const feature = site.layers.rivers.postIntervention.find(
    (f) => f.change === CHANGE.realignedWatercourse
  )
  if (!feature) {
    throw new Error(
      'remeandered-watercourse-outside found no re-meandered watercourse to move: the red line had no room for one on this site (try another seed)'
    )
  }
  const ring = site.redline.geometry.coordinates[0]
  const [start, bend, end] = feature.geometry.coordinates
  const outside = pointOutside(bend, ring, OUTSIDE_REDLINE_M)
  feature.geometry = { type: 'LineString', coordinates: [start, outside, end] }
  feature.values.Length = lengthMetres(feature.geometry)
}

/** Apply lineage flaws to the site. */
export function applyLineageFlaws(site, names) {
  for (const name of names) {
    BNG_SERVICE_FLAWS[name].applyToSite(site)
  }
}

/** The version records to write: the template's one, or a version flaw's. */
export function versionRecordsFor(
  versionFlaws,
  version = CURRENT_TEMPLATE_VERSION
) {
  const [flaw] = versionFlaws
  return flaw
    ? BNG_SERVICE_FLAWS[flaw].versionRecords(version)
    : [versionRecordText(version)]
}
