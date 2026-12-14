/**
 * What a comparison report says, independent of how it is rendered: the
 * counts, the breakdowns and the formatted differences, shared by the
 * Markdown and HTML reports so the two can never disagree.
 */

import { CAUSES, CAUSES_BY_ID } from './causes.mjs'
import { ACCEPTED_INVALID_REASON, OUTCOME, TOLERANCE } from './compare.mjs'
import { CATEGORY, CATEGORY_ORDER, CATEGORY_TITLES, UNIT } from './figures.mjs'
import { SERVICE_GAPS } from './service-gaps.mjs'

const PERCENT = 100
const RELATIVE_SIGNIFICANT_FIGURES = 4

export const OUTCOME_TITLES = Object.freeze({
  [OUTCOME.matched]: 'Matched',
  [OUTCOME.discrepancies]: 'Discrepancies',
  [OUTCOME.rejected]: 'Rejected by the service',
  [OUTCOME.rejectedAsExpected]: 'Rejected (invalid data)',
  [OUTCOME.acceptedInvalid]: 'Accepted, though its data is invalid',
  [OUTCOME.workbookUnreadable]: 'Workbook unreadable',
  [OUTCOME.importFailed]: 'Import failed in the service'
})

const ACCEPTED_INVALID_TITLES = Object.freeze({
  [ACCEPTED_INVALID_REASON.savedIncomplete]:
    'Accepted, saved Incomplete (by design)',
  [ACCEPTED_INVALID_REASON.validationGap]: 'Accepted, validation not built yet'
})

/**
 * Why the service accepted a scenario built on invalid data, as the caller
 * gave it (ACCEPTED_INVALID_REASON), or null: when the scenario was not
 * accepted invalid, or no one has said why it was.
 *
 * @param {object} result a compareScenario result
 * @returns {string|null}
 */
export function acceptedInvalidReason(result) {
  if (result.outcome !== OUTCOME.acceptedInvalid) {
    return null
  }
  const kind = result.acceptedInvalidReason?.kind
  return Object.hasOwn(ACCEPTED_INVALID_TITLES, kind) ? kind : null
}

/**
 * Whether the reason a scenario was accepted invalid explains this difference:
 * every figure, when the service lacks the check; when it saves features
 * Incomplete by design, a feature the metric has no units for and the service
 * prices at zero, as it prices an Incomplete one. Never a Met / Not met
 * answer: a differing answer is always shown as one.
 *
 * @param {object} d a discrepancy
 * @param {object} result the compareScenario result it belongs to
 */
export function acceptanceExplains(d, result) {
  if (d.unit === UNIT.verdict) {
    return false
  }
  switch (acceptedInvalidReason(result)) {
    case ACCEPTED_INVALID_REASON.validationGap:
      return true
    case ACCEPTED_INVALID_REASON.savedIncomplete:
      return (
        d.category === CATEGORY.featureUnits &&
        d.expected === null &&
        d.actual === 0
      )
    default:
      return false
  }
}

/**
 * What explains a difference, in words: its known causes, or else the reason
 * the scenario was accepted invalid when that explains it. Empty when nothing
 * does. Every report names a difference's explanation from this, so they
 * agree on which differences are unexplained.
 *
 * @param {object} d a discrepancy
 * @param {object} result the compareScenario result it belongs to
 * @returns {string[]}
 */
export function explainedBy(d, result) {
  const causes = causeTitles(d.causes)
  if (causes.length > 0) {
    return causes
  }
  return acceptanceExplains(d, result) ? [outcomeTitle(result)] : []
}

/**
 * A scenario's outcome in words: OUTCOME_TITLES, except for a scenario
 * accepted invalid for a known reason, which says the reason.
 *
 * @param {object} result a compareScenario result
 */
export function outcomeTitle(result) {
  const reason = acceptedInvalidReason(result)
  return reason
    ? ACCEPTED_INVALID_TITLES[reason]
    : OUTCOME_TITLES[result.outcome]
}

export const EXACTNESS_NOTE = `Two figures match when they differ by less than ${TOLERANCE.relative} of the metric’s value, relatively (or ${TOLERANCE.absolute} where it is zero): just enough to clear the floating-point noise of the engine and the workbook adding up in a different order, so any real difference in how the service calculates shows, however small. Met / Not met answers must be equal. Difference is the service less the metric; Relative is that as a share of the metric’s value.`

/**
 * What each unit means. Every value in a report names one of these.
 */
export const UNITS_GUIDE = Object.freeze([
  [
    'habitat units',
    'Biodiversity units for area habitats, individual trees included, as the Statutory Biodiversity Metric calculates them: size in hectares × distinctiveness × condition × strategic significance, and for created or enhanced habitat × the time-to-target and difficulty multipliers. Not interchangeable with hedgerow or watercourse units.'
  ],
  [
    'hedgerow units',
    'Biodiversity units for hedgerows, calculated the same way from length in kilometres.'
  ],
  [
    'watercourse units',
    'Biodiversity units for watercourses, calculated the same way from length in kilometres, with the encroachment multipliers.'
  ],
  [
    '% of baseline units',
    'Net change as a percentage of the module’s baseline units: 12.5 means post-intervention units are 12.5% above baseline. The net gain target is 10%.'
  ],
  [
    'percentage points',
    'The difference between two percentages: 10.01% against 9.09% is +0.92 percentage points.'
  ],
  ['Met / Not met', 'A verdict, not an amount: it has no difference.'],
  [
    'ha / km',
    'Hectares for an area habitat’s or tree’s size; kilometres for a hedgerow’s or watercourse’s length.'
  ]
])

/**
 * What each column of a discrepancy table means, and what it is measured in.
 */
export const COLUMN_GUIDE = Object.freeze([
  [
    'Scenario',
    'The corpus scenario: one baseline and post-intervention GeoPackage pair, and the metric workbook describing the same site.',
    '—'
  ],
  [
    'What',
    'What was compared: unit calculations per feature, unit totals, net gain, trading rules figures, or trading rules statuses.',
    '—'
  ],
  [
    'Module',
    'area (area habitats and individual trees), hedgerow, or watercourse.',
    '—'
  ],
  [
    'Figure',
    'The value compared: for a feature, its reference and stage (baseline, retained, enhanced or created).',
    '—'
  ],
  [
    'Metric',
    'The value the Statutory Biodiversity Metric workbook calculates: the expected value.',
    'The Unit column'
  ],
  [
    'Service',
    'The value the BNG service calculates for the same GeoPackage pair.',
    'The Unit column'
  ],
  [
    'Unit',
    'What the Metric and Service values are measured in (see Units).',
    '—'
  ],
  [
    'Difference',
    'Service value minus metric value. Positive: the service is higher.',
    'The Difference unit column: the value’s unit, or percentage points for a net change %'
  ],
  [
    'Relative',
    'The difference as a percentage of the metric value: −9.09 means the service is 9.09% lower. Blank where the metric value is 0 or not a number.',
    '% of the metric value'
  ],
  [
    'Metric size / Service size',
    'For a feature, the size each side priced its units on. A difference here is size rounding.',
    'Size unit: ha or km'
  ],
  [
    'Strategic significance ×',
    'For a feature, the strategic significance multiplier the metric applied (1, 1.1 or 1.15). The service applies 1 to baseline and retained features, and to created and enhanced features their Proposed Strategic Significance: 1 (Low) or 1.15 (High). It does not support Medium (1.1): it nulls that, or any other value, and prices the feature at zero.',
    'A multiplier, no unit'
  ],
  [
    'Kind',
    'different: both sides have a value and they differ. missing-from-service / missing-from-workbook: only one side has the figure.',
    '—'
  ],
  [
    'Explained by',
    'A known cause that accounts for a feature’s difference exactly. The difference still counts.',
    '—'
  ],
  [
    'Unexplained',
    'Yes where no known cause accounts for the difference: the ones to look at first.',
    '—'
  ]
])

export const CAUSES_NOTE =
  'A feature’s units are its size times its multipliers, so where the service’s units are exactly the metric’s rescaled to the service’s size, or with a multiplier the service does not apply divided out, the cause is known. Totals, net gain and trading figures are sums of the feature units, so they inherit these differences.'

/** A size with its unit, e.g. "14.4529 ha", or "—". */
export function withUnit(value, unit) {
  return typeof value === 'number' ? `${value} ${unit}` : '—'
}

/** A difference with its sign, e.g. "+0.5". */
export function signed(value) {
  if (typeof value !== 'number') {
    return '—'
  }
  return value > 0 ? `+${value}` : String(value)
}

/** A relative difference as a percentage, e.g. "-5%". */
export function relative(value) {
  if (typeof value !== 'number') {
    return '—'
  }
  const percent = Number(
    (value * PERCENT).toPrecision(RELATIVE_SIGNIFICANT_FIGURES)
  )
  return `${percent > 0 ? '+' : ''}${percent}%`
}

export function causeTitles(causes = []) {
  return causes.map((id) => CAUSES_BY_ID[id]?.title ?? id)
}

export function isRejected(result) {
  return (
    result.outcome === OUTCOME.rejected ||
    result.outcome === OUTCOME.rejectedAsExpected
  )
}

export function isUnreadable(result) {
  return result.outcome === OUTCOME.workbookUnreadable
}

export function isImportFailure(result) {
  return result.outcome === OUTCOME.importFailed
}

function count(results, outcome) {
  return results.filter((r) => r.outcome === outcome).length
}

/** Scenarios accepted invalid for this reason; null counts those with none. */
function countAcceptedInvalid(results, reason) {
  return results.filter(
    (r) =>
      r.outcome === OUTCOME.acceptedInvalid &&
      acceptedInvalidReason(r) === reason
  ).length
}

function total(results, field) {
  return results.reduce(
    (sum, r) => sum + (r[field]?.length ?? r[field] ?? 0),
    0
  )
}

function featureDiscrepancies(results) {
  return results.flatMap((r) =>
    (r.discrepancies ?? [])
      .filter((d) => d.category === CATEGORY.featureUnits)
      .map((d) => ({ ...d, id: r.id, explainedBy: explainedBy(d, r) }))
  )
}

function byCategory(results) {
  const counts = new Map(CATEGORY_ORDER.map((c) => [c, 0]))
  for (const r of results) {
    for (const d of r.discrepancies ?? []) {
      counts.set(d.category, (counts.get(d.category) ?? 0) + 1)
    }
  }
  return [...counts].map(([category, n]) => ({
    category,
    title: CATEGORY_TITLES[category],
    discrepancies: n
  }))
}

function causeCombinations(features) {
  const combinations = new Map()
  for (const d of features) {
    const key = d.explainedBy.join('; ')
    combinations.set(key, (combinations.get(key) ?? 0) + 1)
  }
  return [...combinations]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([causes, n]) => ({ causes: causes || null, discrepancies: n }))
}

function notImplemented(results, features) {
  const gaps = SERVICE_GAPS.map((gap) => {
    const hits = results.flatMap((r) =>
      (r.notImplemented ?? []).filter((n) => n.gap === gap.id).map(() => r.id)
    )
    return {
      id: gap.id,
      description: gap.description,
      figures: hits.length,
      scenarios: new Set(hits).size
    }
  })
  const causes = Object.values(CAUSES)
    .filter((c) => c.notImplemented)
    .map((cause) => {
      const explained = features.filter((d) => d.causes?.includes(cause.id))
      return {
        id: cause.id,
        description: `${cause.description} Reported as discrepancies, since the service does produce the figure.`,
        figures: explained.length,
        scenarios: new Set(explained.map((d) => d.id)).size
      }
    })
  return [...gaps, ...causes]
}

/**
 * `scenarios.acceptedInvalid` counts only the scenarios accepted invalid with
 * no reason given, which the service should have refused; those accepted for
 * a known reason are `acceptedSavedIncomplete` and `acceptedValidationGap`.
 *
 * @param {object[]} results compareScenario results
 */
export function summariseComparison(results) {
  const features = featureDiscrepancies(results)
  return {
    scenarios: {
      total: results.length,
      matched: count(results, OUTCOME.matched),
      discrepancies: count(results, OUTCOME.discrepancies),
      rejected: count(results, OUTCOME.rejected),
      rejectedAsExpected: count(results, OUTCOME.rejectedAsExpected),
      acceptedInvalid: countAcceptedInvalid(results, null),
      acceptedSavedIncomplete: countAcceptedInvalid(
        results,
        ACCEPTED_INVALID_REASON.savedIncomplete
      ),
      acceptedValidationGap: countAcceptedInvalid(
        results,
        ACCEPTED_INVALID_REASON.validationGap
      ),
      workbookUnreadable: count(results, OUTCOME.workbookUnreadable),
      importFailed: count(results, OUTCOME.importFailed)
    },
    figures: {
      compared: total(results, 'compared'),
      matched: total(results, 'matched'),
      withinTolerance: total(results, 'withinTolerance'),
      discrepancies: total(results, 'discrepancies'),
      notImplemented: total(results, 'notImplemented'),
      unexplainedFeatures: features.filter((d) => d.explainedBy.length === 0)
        .length
    },
    byCategory: byCategory(results),
    featureDiscrepancies: features.length,
    causeCombinations: causeCombinations(features),
    notImplemented: notImplemented(results, features)
  }
}
