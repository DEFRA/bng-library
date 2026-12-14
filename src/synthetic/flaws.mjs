/**
 * Lists every --bad / --flaw fixture and turns a CLI selection into a plan
 * the generators can act on: a list of geometric flaws, a set of layers to
 * leave empty, and per-layer attribute overrides. The bad-fixture builder
 * reads the geometric list; the synthetic generator reads the other two.
 */

import { error, warn } from '../log.mjs'
import { bowtieRing, rectRing } from '../geometry.mjs'
import {
  ALL_HABITATS,
  AREA_MISMATCH_PARCEL_DXY,
  BAD_PARCEL_HALF,
  BAD_REDLINE_HALF,
  BOWTIE_PARCEL_DY,
  BOWTIE_PARCEL_HALF,
  HEDGEROW_INSIDE_OFFSET,
  HEDGEROW_OUTSIDE_OFFSET,
  IGGI_HALF,
  IGGI_OUTSIDE_OFFSET,
  OUTSIDE_PARCEL_DXY,
  OVERLAP_A_DX,
  OVERLAP_A_DY,
  OVERLAP_B_DX,
  OVERLAP_B_DY,
  PARCEL_TOO_SMALL_DX,
  PARCEL_TOO_SMALL_DY,
  PARCEL_TOO_SMALL_SIDE,
  SNOWDONIA_E,
  SNOWDONIA_N,
  TINY_GAP_DEPTH_M,
  TINY_GAP_WIDTH_M,
  TOO_LARGE_HALF,
  TREE_OUTSIDE_OFFSET,
  WATERCOURSE_INSIDE_OFFSET,
  WATERCOURSE_OUTSIDE_OFFSET
} from './synthetic-constants.mjs'

export const NO_SPECIFIC_ERROR = '(no specific backend error)'

/**
 * What the backend does with a Created or Enhanced habitat carrying both
 * advance and delay years, since it stopped refusing the file
 * (bng-metric-backend#498, BMD-1060 AC3 and BMD-1070): it clears both, as it
 * cannot tell which was meant, and saves the habitat Incomplete, with no
 * units, for the user to correct on screen.
 */
export const SAVED_INCOMPLETE_TIMING_CLEARED =
  '(accepted; saved Incomplete with both advance and delay cleared)'

// Categories drive dispatch in resolveFlawSelection. Each flaw belongs to
// exactly one. "geometric" is the default for flaws that mutate the bad-
// fixture state directly.
export const CATEGORY_GEOMETRIC = 'geometric'
export const CATEGORY_EMPTY = 'empty'
export const CATEGORY_ATTRIBUTE = 'attribute'

const CATEGORY_LABEL = {
  [CATEGORY_GEOMETRIC]: 'geometric',
  [CATEGORY_EMPTY]: 'empty-layer',
  [CATEGORY_ATTRIBUTE]: 'attribute-override'
}

function categoryOf(flaw) {
  return flaw.category ?? CATEGORY_GEOMETRIC
}

/** Square ring of half-size `half` centred at (cx, cy). */
export function badSquareRing(cx, cy, half = BAD_PARCEL_HALF) {
  return rectRing(cx - half, cy - half, cx + half, cy + half)
}

/**
 * Registry of named flaws. Each entry has:
 *   description  short human-readable label, used in the banner
 *   errorCode    backend error code this flaw triggers or, in parentheses,
 *                what the backend does where it accepts the file
 *   category     "geometric" (default) | "empty" | "attribute" — drives
 *                dispatch and selects which payload field is read
 *   standalone   true → cannot be combined with any other flaw
 *   apply(state) (geometric) mutates the bad-fixture state in place
 *   emptyLayer   (empty) key into EMPTYABLE_LAYERS; that layer is registered
 *                as an empty table instead of being populated
 *   attributeOverride
 *                (attribute) { layer, perRow } — generator pins the listed
 *                column values on the first perRow.length rows of `layer`
 */
export const FLAWS = {
  'self-intersecting-redline': {
    description: 'redline drawn as a bowtie (self-intersecting)',
    errorCode: 'REDLINE_INVALID_GEOMETRY',
    phase: 'redline',
    apply(s) {
      s.redline = bowtieRing(s.cx, s.cy, BAD_REDLINE_HALF)
    }
  },
  'bowtie-parcel': {
    description: 'one habitat parcel drawn as a bowtie',
    errorCode: 'AREA_PARCELS_INVALID_GEOMETRY',
    apply(s) {
      s.parcels.push(
        bowtieRing(s.cx, s.cy + BOWTIE_PARCEL_DY, BOWTIE_PARCEL_HALF)
      )
    }
  },
  'overlapping-parcels': {
    description: 'two habitat parcels overlap each other',
    errorCode: 'PARCEL_OVERLAPS',
    apply(s) {
      s.parcels.push(
        badSquareRing(s.cx + OVERLAP_A_DX, s.cy + OVERLAP_A_DY),
        badSquareRing(s.cx + OVERLAP_B_DX, s.cy + OVERLAP_B_DY)
      )
    }
  },
  'parcel-outside-redline': {
    description: 'a habitat parcel placed entirely outside the redline',
    errorCode: 'AREA_PARCELS_OUTSIDE_REDLINE',
    apply(s) {
      s.parcels.push(
        badSquareRing(s.cx + OUTSIDE_PARCEL_DXY, s.cy + OUTSIDE_PARCEL_DXY)
      )
    }
  },
  'parcel-too-small': {
    description: 'a habitat parcel under the 1 m² minimum area',
    errorCode: 'AREA_PARCELS_TOO_SMALL',
    apply(s) {
      const x = s.cx + PARCEL_TOO_SMALL_DX
      const y = s.cy + PARCEL_TOO_SMALL_DY
      s.parcels.push(
        rectRing(x, y, x + PARCEL_TOO_SMALL_SIDE, y + PARCEL_TOO_SMALL_SIDE)
      )
    }
  },
  'hedgerow-outside': {
    description: 'a hedgerow runs from inside to outside the redline',
    errorCode: 'HEDGEROWS_OUTSIDE_REDLINE',
    apply(s) {
      s.hedgerows.push([
        [s.cx - HEDGEROW_INSIDE_OFFSET, s.cy + HEDGEROW_INSIDE_OFFSET],
        [s.cx + HEDGEROW_OUTSIDE_OFFSET, s.cy + HEDGEROW_OUTSIDE_OFFSET]
      ])
    }
  },
  'watercourse-outside': {
    description: 'a watercourse runs from inside to outside the redline',
    errorCode: 'WATERCOURSES_OUTSIDE_REDLINE',
    apply(s) {
      s.rivers.push([
        [s.cx + WATERCOURSE_INSIDE_OFFSET, s.cy - WATERCOURSE_INSIDE_OFFSET],
        [s.cx + WATERCOURSE_OUTSIDE_OFFSET, s.cy - WATERCOURSE_OUTSIDE_OFFSET]
      ])
    }
  },
  'tree-outside': {
    description: 'a tree is placed outside the redline',
    errorCode: 'TREES_OUTSIDE_REDLINE',
    apply(s) {
      s.trees.push([s.cx + TREE_OUTSIDE_OFFSET, s.cy + TREE_OUTSIDE_OFFSET])
    }
  },
  'iggi-outside': {
    description: 'an IGGI polygon is placed outside the redline',
    // The service refuses the file for its iggis layer, which the legacy
    // template does not list, before it looks at where the IGGI lies.
    errorCode: 'GPKG_UNEXPECTED_FEATURE_LAYER',
    apply(s) {
      s.iggis.push(
        badSquareRing(
          s.cx - IGGI_OUTSIDE_OFFSET,
          s.cy - IGGI_OUTSIDE_OFFSET,
          IGGI_HALF
        )
      )
    }
  },
  'area-sum-mismatch': {
    description: 'habitat parcels do not tile the redline',
    errorCode: 'AREA_SUM_MISMATCH',
    apply(s) {
      s.parcels.push(
        badSquareRing(
          s.cx + AREA_MISMATCH_PARCEL_DXY,
          s.cy + AREA_MISMATCH_PARCEL_DXY
        )
      )
    }
  },
  'tiny-gap': {
    description:
      'parcels tile the redline except a sub-tolerance gap — file is accepted',
    errorCode: NO_SPECIFIC_ERROR,
    standalone: true,
    apply(s) {
      // The tiling must be exact, so replace the seeded parcel wholesale.
      // Safe because this flaw is standalone: no other flaw's parcels can
      // be in the array.
      s.parcels.length = 0
      const x0 = s.cx - BAD_REDLINE_HALF
      const y0 = s.cy - BAD_REDLINE_HALF
      const x2 = s.cx + BAD_REDLINE_HALF
      const y2 = s.cy + BAD_REDLINE_HALF
      // Left half of the redline square, covered exactly.
      s.parcels.push(rectRing(x0, y0, s.cx, y2))
      // Right half, minus a TINY_GAP_WIDTH_M × TINY_GAP_DEPTH_M notch at its
      // top-left corner. The uncovered rectangle sits inside the redline,
      // flush against the left parcel's shared edge — the classic unsnapped
      // digitising sliver, but too small for the area-sum check to flag.
      s.parcels.push([
        [s.cx, y0],
        [x2, y0],
        [x2, y2],
        [s.cx + TINY_GAP_WIDTH_M, y2],
        [s.cx + TINY_GAP_WIDTH_M, y2 - TINY_GAP_DEPTH_M],
        [s.cx, y2 - TINY_GAP_DEPTH_M],
        [s.cx, y0]
      ])
    }
  },
  'redline-not-in-england': {
    description: 'redline placed outside England (Snowdonia, Wales)',
    errorCode: 'REDLINE_OUTSIDE_ENGLAND',
    standalone: true,
    phase: 'redline',
    apply(s) {
      s.cx = SNOWDONIA_E
      s.cy = SNOWDONIA_N
      s.centre = [s.cx, s.cy]
      s.redline = badSquareRing(s.cx, s.cy, BAD_REDLINE_HALF)
    }
  },
  'redline-too-large': {
    description: 'redline area exceeds the 100 sq km limit',
    errorCode: 'REDLINE_AREA_TOO_LARGE',
    standalone: true,
    phase: 'redline',
    apply(s) {
      s.redline = badSquareRing(s.cx, s.cy, TOO_LARGE_HALF)
    }
  },
  'no-habitats': {
    description: 'Habitats layer present with zero rows',
    errorCode: 'NO_HABITAT_AREAS',
    category: CATEGORY_EMPTY,
    emptyLayer: 'habitats'
  },
  'distinctiveness-out-of-scope': {
    description:
      'habitat types whose reference-data distinctiveness is rejected by the BNG Beta service',
    errorCode: 'HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE',
    category: CATEGORY_ATTRIBUTE,
    // Backend looks up distinctiveness from the habitat type, not from the
    // Baseline Distinctiveness column — so pinning the habitat name is what
    // triggers the validator. Forcing retention to "Retained" makes the
    // proposed habitat mirror the baseline, which keeps the row consistent.
    // Any fields not set here are randomised by the generator as normal.
    attributeOverride: {
      layer: 'habitats',
      perRow: [
        {
          habitatFullName: 'Grassland - Lowland meadows',
          retention: 'Retained'
        }, // V.High
        {
          habitatFullName: 'Grassland - Traditional orchards',
          retention: 'Retained'
        } // High
      ]
    }
  },
  'duplicate-habitat-ref': {
    description:
      'two habitat parcels share the same Parcel Ref — file is accepted',
    // The backend rejected a shared Parcel Ref with DUPLICATE_HABITAT_REF
    // until BMD-1058, which allows habitats to share one. Kept, like
    // tiny-gap, to show a file the service accepts: pin both rows to the
    // same Parcel Ref, and randomise geometry and every other column.
    errorCode: NO_SPECIFIC_ERROR,
    category: CATEGORY_ATTRIBUTE,
    attributeOverride: {
      layer: 'habitats',
      perRow: [{ parcelRef: 'DUP-1' }, { parcelRef: 'DUP-1' }]
    }
  },
  'missing-habitat-ref': {
    description: 'a habitat parcel whose Parcel Ref is only spaces',
    errorCode: 'HABITAT_REF_MISSING',
    category: CATEGORY_ATTRIBUTE,
    // Spaces rather than NULL: the generator writes a NULL override as a
    // generated ref, and spaces are the harder case, blank only once the
    // backend trims them.
    attributeOverride: {
      layer: 'habitats',
      perRow: [{ parcelRef: '   ' }]
    }
  },
  'habitat-ref-invalid-characters': {
    description:
      'a habitat parcel whose Parcel Ref holds the character a decoder puts in place of invalid UTF-8',
    errorCode: 'HABITAT_REF_INVALID_CHARACTERS',
    category: CATEGORY_ATTRIBUTE,
    // SQLite stores what it is given as text, so the generator cannot write
    // the invalid bytes themselves. The backend sees invalid UTF-8 as
    // U+FFFD once decoded, and rejects that character wherever it came from,
    // so writing it triggers the same rule.
    attributeOverride: {
      layer: 'habitats',
      perRow: [{ parcelRef: 'H\uFFFD01' }]
    }
  },
  'advance-delay-both-set': {
    description:
      'a created habitat carries both advance and delayed creation years',
    errorCode: SAVED_INCOMPLETE_TIMING_CLEARED,
    category: CATEGORY_ATTRIBUTE,
    // The statutory metric does not allow the pair: staggered creation is
    // modelled as two rows, never one row carrying both. Retention is pinned
    // to Created because advance/delay only apply to created habitats; the
    // years are pinned non-zero so the backend clears both.
    attributeOverride: {
      layer: 'habitats',
      perRow: [{ retention: 'Created', advanceYears: '2', delayYears: '3' }]
    }
  },
  'tree-count-not-whole': {
    description:
      'an individual tree point whose "Count" is not a whole number of trees',
    errorCode: 'TREE_COUNT_NOT_WHOLE',
    category: CATEGORY_ATTRIBUTE,
    // The NE template declares "Count" MEDIUMINT, but SQLite's affinity keeps
    // a 2.5 as a REAL, so a hand-edited file can carry a fractional count.
    // The backend refuses it rather than guess between two and three trees.
    // Every other column is randomised as normal; only the count fires the
    // validator.
    attributeOverride: {
      layer: 'trees',
      perRow: [{ count: 2.5 }]
    }
  },
  'no-hedgerows': {
    description: 'Hedgerows layer present with zero rows',
    errorCode: NO_SPECIFIC_ERROR,
    category: CATEGORY_EMPTY,
    emptyLayer: 'hedgerows'
  },
  'no-rivers': {
    description: 'Rivers layer present with zero rows',
    errorCode: NO_SPECIFIC_ERROR,
    category: CATEGORY_EMPTY,
    emptyLayer: 'rivers'
  },
  'no-trees': {
    description: 'Urban Trees layer present with zero rows',
    errorCode: NO_SPECIFIC_ERROR,
    category: CATEGORY_EMPTY,
    emptyLayer: 'trees'
  }
}

/** Lookup for layers that can be emitted with zero rows via an `emptyLayer`
 *  flaw. Each maps to the (gpkg_contents) table name and geometry type that
 *  the generator must register so the layer still exists in the file. */
export const EMPTYABLE_LAYERS = {
  habitats: { table: 'Habitats', geom: 'POLYGON' },
  hedgerows: { table: 'Hedgerows', geom: 'LINESTRING' },
  rivers: { table: 'Rivers', geom: 'LINESTRING' },
  trees: { table: 'Urban Trees', geom: 'POINT' }
}

export const ALL_FLAW_NAMES = Object.keys(FLAWS)

/** Flaws that `--bad` expands to: every geometric, non-standalone flaw. */
export const BAD_DEFAULT_FLAWS = ALL_FLAW_NAMES.filter((n) => {
  const f = FLAWS[n]
  if (categoryOf(f) !== CATEGORY_GEOMETRIC) {
    return false
  }
  return !f.standalone
})

// Category pairs that cannot coexist in a single selection. Attribute and
// empty are not listed here because they only conflict when they target the
// same layer — that case is handled separately by
// assertAttributeLayerNotEmptied.
const EXCLUSIVE_PAIRS = [
  [CATEGORY_EMPTY, CATEGORY_GEOMETRIC],
  [CATEGORY_ATTRIBUTE, CATEGORY_GEOMETRIC]
]

function collectRequestedFlaws(bad, flaws) {
  const requested = new Set(bad ? BAD_DEFAULT_FLAWS : [])
  for (const name of flaws) {
    if (!FLAWS[name]) {
      error(`Unknown flaw: ${name}. Valid: ${ALL_FLAW_NAMES.join(', ')}`)
    }
    requested.add(name)
  }
  return [...requested]
}

function partitionByCategory(names) {
  const buckets = {
    [CATEGORY_GEOMETRIC]: [],
    [CATEGORY_EMPTY]: [],
    [CATEGORY_ATTRIBUTE]: []
  }
  for (const name of names) {
    buckets[categoryOf(FLAWS[name])].push(name)
  }
  return buckets
}

function assertCategoryConflicts(buckets, bad) {
  for (const [a, b] of EXCLUSIVE_PAIRS) {
    if (!buckets[a].length || !buckets[b].length) {
      continue
    }
    const nonGeometric = a === CATEGORY_GEOMETRIC ? b : a
    if (bad && (a === CATEGORY_GEOMETRIC || b === CATEGORY_GEOMETRIC)) {
      error(
        `--bad cannot be combined with ${CATEGORY_LABEL[nonGeometric]} flaws.`
      )
    } else {
      error(
        `${CATEGORY_LABEL[a]} flaws (${buckets[a].join(', ')}) cannot be combined ` +
          `with ${CATEGORY_LABEL[b]} flaws (${buckets[b].join(', ')}).`
      )
    }
  }
}

function warnIfAllLayersEmpty(emptyNames) {
  if (emptyNames.length === Object.keys(EMPTYABLE_LAYERS).length) {
    warn(
      'every feature layer is being emptied; the output will contain only the Red Line Boundary'
    )
  }
}

// Attribute-override flaws need their target layer to actually contain rows;
// otherwise the override has nothing to attach to.
function assertAttributeLayerNotEmptied(attributeNames, emptyNames) {
  for (const name of attributeNames) {
    const targetLayer = FLAWS[name].attributeOverride.layer
    const conflictingEmpty = emptyNames.find(
      (n) => FLAWS[n].emptyLayer === targetLayer
    )
    if (conflictingEmpty) {
      error(
        `Flaw "${name}" overrides rows in the "${targetLayer}" layer ` +
          `but "${conflictingEmpty}" empties that layer.`
      )
    }
  }
}

// Catch typos in attributeOverride.perRow at CLI-validation time, before any
// gpkg file is opened. Without this the generator would still throw later,
// but only after the output file and schema had been created.
function assertAttributeOverridesValid(attributeNames) {
  const knownFullNames = new Set(ALL_HABITATS.map((h) => h.fullName))
  for (const name of attributeNames) {
    const { perRow } = FLAWS[name].attributeOverride
    perRow.forEach((row, idx) => {
      if (
        row.habitatFullName !== undefined &&
        !knownFullNames.has(row.habitatFullName)
      ) {
        error(
          `Flaw "${name}" override row ${idx} references unknown ` +
            `habitatFullName "${row.habitatFullName}". ` +
            `Must match a fullName in ALL_HABITATS reference data.`
        )
      }
    })
  }
}

function assertAttributeTargetsUnique(attributeNames) {
  const seen = new Map()
  for (const name of attributeNames) {
    const { layer } = FLAWS[name].attributeOverride
    if (seen.has(layer)) {
      error(
        `Multiple attribute-override flaws target the "${layer}" layer; ` +
          `define a single combined flaw entry instead.`
      )
    }
    seen.set(layer, name)
  }
}

function buildAttributeOverrides(attributeNames) {
  const overrides = {}
  for (const name of attributeNames) {
    const { layer, perRow } = FLAWS[name].attributeOverride
    overrides[layer] = perRow
  }
  return overrides
}

// Per-row attribute overrides are applied in order to the first perRow.length
// rows of the target layer. When --size is smaller than that, the tail of
// perRow has no row to attach to — warn so the user knows the requested fixture
// won't carry every pinned attribute.
function warnIfInsufficientParcels(attributeNames, numParcels) {
  for (const name of attributeNames) {
    const { layer, perRow } = FLAWS[name].attributeOverride
    if (layer !== 'habitats') {
      continue
    }
    if (perRow.length > numParcels) {
      warn(
        `Flaw "${name}" pins ${perRow.length} rows but only ${numParcels} parcels requested; ` +
          `${perRow.length - numParcels} override(s) will be silently skipped.`
      )
    }
  }
}

// A flaw that sets a value on a tree row needs a tree to set it on: with no
// trees, the file would be written without the flaw, so it is refused.
function assertTreesForTreeOverrides(attributeNames, numTrees) {
  for (const name of attributeNames) {
    if (FLAWS[name].attributeOverride.layer === 'trees' && numTrees < 1) {
      error(
        `Flaw "${name}" sets a value on a tree, but no trees were requested, so the file would be written without it. Ask for at least one tree.`
      )
    }
  }
}

function assertNoStandaloneCombination(geometricNames) {
  const standalone = geometricNames.filter((n) => FLAWS[n].standalone)
  if (standalone.length && geometricNames.length > 1) {
    error(
      `Flaw "${standalone[0]}" is standalone and cannot be combined with other flaws. Got: ${geometricNames.join(', ')}`
    )
  }
}

function assertNoPairwiseConflicts(geometricNames) {
  for (const name of geometricNames) {
    const conflicts = FLAWS[name].conflictsWith ?? []
    const clash = conflicts.find((other) => geometricNames.includes(other))
    if (clash) {
      error(`Flaws "${name}" and "${clash}" conflict and cannot be combined.`)
    }
  }
}

/**
 * Validates a flaw selection and returns a plan for the generators.
 * Throws FlawSelectionError if the selection is invalid (unknown name,
 * conflicting categories, etc).
 *
 * Returns one list per category plus `emptyLayers` (Set of layer keys to
 * leave empty) and `attributeOverrides` (per-layer row data to pin).
 *
 * `numParcels` is used only to warn when an attribute-override flaw pins
 * more rows than the requested fixture will contain.
 */
export function resolveFlawSelection({ bad, flaws, numParcels, numTrees }) {
  const names = collectRequestedFlaws(bad, flaws)
  const buckets = partitionByCategory(names)
  const geometricFlawNames = buckets[CATEGORY_GEOMETRIC]
  const emptyFlawNames = buckets[CATEGORY_EMPTY]
  const attributeFlawNames = buckets[CATEGORY_ATTRIBUTE]

  assertCategoryConflicts(buckets, bad)
  assertAttributeLayerNotEmptied(attributeFlawNames, emptyFlawNames)
  assertAttributeTargetsUnique(attributeFlawNames)
  assertAttributeOverridesValid(attributeFlawNames)
  assertNoStandaloneCombination(geometricFlawNames)
  assertNoPairwiseConflicts(geometricFlawNames)
  warnIfAllLayersEmpty(emptyFlawNames)
  if (typeof numParcels === 'number') {
    warnIfInsufficientParcels(attributeFlawNames, numParcels)
  }
  // Omitted, the tree count is drawn from the parcel count, never below one.
  if (typeof numTrees === 'number') {
    assertTreesForTreeOverrides(attributeFlawNames, numTrees)
  }

  return {
    geometricFlawNames,
    emptyFlawNames,
    attributeFlawNames,
    emptyLayers: new Set(emptyFlawNames.map((n) => FLAWS[n].emptyLayer)),
    attributeOverrides: buildAttributeOverrides(attributeFlawNames)
  }
}
