# bng-library

Shared library for the Biodiversity Net Gain (BNG) projects. Provides:

- **Synthetic GeoPackage generation** — emit valid (or deliberately flawed) test gpkgs for development and CI, in the [BNG Service template format](#bng-service-template-format) (the default) or the legacy Natural England layout.
- **Workbook-driven generation** — read a BNG metric workbook (`.xlsx`) and produce baseline + post-intervention gpkgs that match it.
- **Reading the BNG Service template** (`bng-library/bng-service`) — the template's GeoPackage specification, schema, table and column names, version record and file checks, for a consumer that reads uploads.
- **Generic GeoPackage I/O** (`bng-library/gpkg-io`) — schema-agnostic helpers for reading and writing gpkg files.
- **Feature size** (`bng-library/measure`) — the area and length a feature is priced on, the one definition both the service and the metric workbooks use.
- **Statutory metric engine** (`bng-library/metric`) — the BNG reference lookup tables and the unit calculations built on them.
- **Synthetic metric workbooks** (`bng-library/workbook-writer`) — write a scenario's GeoPackage into a copy of the Defra metric workbook, so the metric's own formulas give the expected results for QA.
- **Metric comparison** (`bng-library/metric-compare`) — compare the service's figures for a site with the metric's own, figure by figure, over a scenario corpus (committed in the harness).

## Install

```sh
npm install github:DEFRA/bng-library
```

To pin a specific version, append `#<tag>` once releases are tagged:

```sh
npm install github:DEFRA/bng-library#v0.1.0
```

### Peer dependencies

Consumers must install these themselves so the host controls the native binding's Node ABI version:

```sh
npm install better-sqlite3 xlsx
```

## Usage

### Synthetic gpkg (buffer-out)

```js
import { generateSyntheticGpkg } from 'bng-library'

const { buffer, filenameHint, messages } = generateSyntheticGpkg({
  numParcels: 5,
  centre: [530000, 180000]
})
```

Every random attribute is one the statutory metric accepts, read from its own
reference tables: conditions each habitat can have, creation only in
conditions it can be created in, enhancements that improve on the baseline,
and encroachment that never worsens. Invalid data comes only from the flaw
fixtures or from values a caller pins.

### Random batch (buffer-out)

```js
import { generateRandomBatch } from 'bng-library'

const { files, manifest } = generateRandomBatch({
  count: 50,
  flawedCount: 10,
  centre: [530000, 180000]
})
// files: [{ buffer, filenameHint: 'random-01.gpkg', messages }, …]
```

Generates `count` synthetic GeoPackages, from 1 to 200
(`MIN_RANDOM_BATCH_COUNT`, `MAX_RANDOM_BATCH_COUNT`), each with its own
settings drawn at random: 5 to 150 parcels (`RANDOM_BATCH_PARCELS`), 0 to 40
trees (`RANDOM_BATCH_TREES`), and a seed for the generator's choices of
habitats, conditions, interventions and shapes. In the BNG Service format a
file also has the template's own features or not, at random, and when it has
them, 0 to 3 habitats of each kind that gets worse
(`RANDOM_BATCH_WORSE_PER_KIND`). Every file is valid: no flaws, and no
irreplaceable habitat, which the service refuses.

`flawedCount` of the files, from 0 (the default) to `count`, chosen at random,
each carry one flaw instead, drawn from `randomBatchFlaws(format)`: the flaws the
service refuses, leaving out those it accepts and those that need a
baseline-only file. A flawed file's name ends with its flaw's
(`random-07-overlapping-parcels.gpkg`), and its manifest entry gives its
`flaws` and the `expectedError` the service refuses it with. A few flaws need
something only some sites have, such as a canal to move outside the red line,
so a flawed file draws its settings again, up to 10 times, until its flaw fits.
`flawChoices`, a list of flaw names from `randomBatchFlaws(format)`, limits the
flaws drawn to those, for a batch of only lineage flaws, say.

`format: 'legacy'` writes the Natural England template instead. An integer
`seed` makes the whole batch reproducible; without one, every batch differs.
`manifest` is `{ format, centre, seed?, flawChoices?, files: [{ file, ...settings, expectedError? }] }`, keeping `seed` and `flawChoices` as given, since a seed gives the same batch again only with the same `flawChoices`:
`generateSyntheticGpkg({ ...settings, centre, format })` gives any one file
again, to the byte. Each file carries the `messages` `generateSyntheticGpkg`
gave for it, as the other buffer-out functions do; a warning among them means a
file is not what the batch promises.

### Workbook-driven (buffer-in/out)

```js
import { generateFromWorkbookBuffer } from 'bng-library'
import { readFileSync } from 'node:fs'

const workbookBuffer = readFileSync('./metric.xlsx')
const { buffer, filenameHint, messages } = generateFromWorkbookBuffer({
  workbookBuffer
})
```

### BNG Service template format

Every generator writes the BNG Service QGIS template's format by default:
the file users upload to the service. For the legacy Natural England
layout, one file per stage, ask for it with `format: 'legacy'`:

```js
import { FORMAT_LEGACY, generateSyntheticGpkg } from 'bng-library'

const { buffer, filenameHint } = generateSyntheticGpkg({
  format: FORMAT_LEGACY,
  numParcels: 20,
  seed: 7
})
```

`generatePermutations` and `listFlaws` take the same `format`, with the same
default.

A BNG Service file is **one GeoPackage holding both stages**: a Baseline and
a Post-Intervention table for each of Area Habitats, Vertical Area Habitats,
Hedgerows, Watercourses and Individual Trees, and the Red Line Boundary. It
has exactly the template's tables and columns, and differs from the legacy
layout as the template does:

- One reference column, `Habitat Ref`. A post-intervention feature names its
  baseline parent by `Parent Ref` and by the hidden `parent_uuid` (the
  parent's `feature_uuid`) and `parent_geom` (the parent's shape as WKT, to
  the millimetre).
- A removed hedgerow, watercourse or tree is absent from the
  post-intervention table. An area habitat cannot be removed: the legacy
  "Lost" area row is a creation in the parcel's place, `Created` with the
  parcel as its parent. A created hedgerow, watercourse or tree has no parent.
- Areas are hectares and lengths metres, measured from the shape. A vertical
  area habitat's area is typed in, in hectares, as in the template: the
  surveyor's estimate of the face.
- Values carry no list numbers, strategic significance is `Low` or `High`
  (`Low` at baseline and on a `Retained` row), spatial risk is `N/A`, and
  distinctiveness and Irreplaceable Habitat are filled in as the template
  fills them.
- One `gpkg_metadata` row records the format and its version
  (`{"format": "bng-service", "version": "1.0"}`), as the template's
  MAINTAINERS.md describes. `templateVersion: '1.1'` writes another version.

A default synthetic site also holds what only the new template records:
vertical area habitats (walls drawn as a line along their base), comments on
both stages, an irreplaceable woodland parcel and veteran tree, and Enhanced
trees that move to a better condition and are never irreplaceable.

It also holds **changes that are neither kept nor worse**, as the
template's guide records them (`src/bng-service/site-changes.mjs`): a
watercourse re-meandered onto a longer route, its copied line moved so it
keeps its parent, `Enhanced` by Realignment; a watercourse that is only
shorter, its copied line shortened and kept `Retained`; and a Retained
parcel split into two parts that keep its Habitat Ref, as a split leaves
them until the refs are tidied, so Habitat Refs repeat.

On each layer, one `Created` row (an `Enhanced` one where the layer has no
`Created` row free) is **delayed by `30+` years**, the longest delay the
template's lists offer, with its advance blank, as the template greys it out
while the delay is above 0. The row is chosen, not drawn, so the rest of the
site is drawn as before. It is never a habitat that gets worse, nor a row
whose timing a row override pins (`advanceYears`, `delayYears` or
`incomplete`), whether the caller's or a flaw's such as
`advance-delay-both-set`.

It also holds **habitats that get worse**, recorded as the template's guide
asks: the copied row is kept, so it keeps its parent, and set to `Created` in
its own type.

- An area habitat, vertical area habitat and hedgerow each take a condition
  the Metric scores lower, with `30+` years created in advance (Metric User
  Guide, section 5, _Habitat retention_). The area habitat is the last
  Retained parcel, and only when another Retained parcel stays. The others
  are drawn for the purpose, so the site keeps every feature it had.
- A second hedgerow gets worse in part only. It is split into a Retained
  part (`HG006a`) and a worse `Created` part (`HG006b`), both linked to it.
- One watercourse keeps its condition, and its encroachment gets worse on
  both sides, `10` years in advance (section 7, _Watercourse creation_).
  Another keeps its encroachment, and its condition gets worse, with no
  years in advance. Neither is a culvert.

Every hedgerow and watercourse drawn for the purpose, including the
re-meandered and shorter watercourses, is of a type the service accepts,
Medium, Low or V.Low distinctiveness, so a valid site is not refused as out
of scope.

A layer that an empty-layer flaw, such as `no-hedgerows`, leaves empty stays
empty. `templateFeatures: false` leaves them all out.

**`irreplaceableLayers`** names the layers (`IRREPLACEABLE_LAYERS`:
`habitats`, `trees`) that keep the irreplaceable parcel or tree the template
features add; both by default. The service refuses a file with an
irreplaceable habitat (BMD-1176, and BMD-1172 for trees). On a layer not
named, the site is drawn as the default site is, then every feature is
marked `No` and the parcel or tree loses its irreplaceable comment, so the
file differs from the default site in those values alone. The exception is
a habitat the template always marks irreplaceable (Coastal sand dunes,
Limestone pavement, Blanket bog): it stays `Yes`, with a warning, as the
template offers nothing else. None is in the service's scope, so only a plan
that pins one can draw it, and the service refuses that file anyway.

There is one of each by default, but for `partly-worse-parcel`: an area
parcel split into a Retained part a and a worse Created part b, of which a
site draws none unless asked. Nor does it draw a `split-parcel` unless
asked: an area parcel split with no part getting worse, into a Retained
part a, a part b Enhanced to a better condition in its own type, and a part
c lost to development, mapped as the Developed land; sealed surface Created
in its place. It is not a habitat that gets worse, but `worseHabitatCounts`
(and a scenario's `worseHabitats`) counts it too, as nothing else takes a
count of a change, and its parts are kept from later draws as a habitat that
gets worse is. **`worseHabitatCounts`** asks for more or
fewer of a kind, by the names `WORSE_KINDS` lists (`parcel`, `vertical`,
`hedge`, `partly-worse-hedge`, `encroached-watercourse`,
`worse-watercourse`, `partly-worse-parcel`, `split-parcel`), 0 to
`MAX_WORSE_COUNT` each:
`{ hedge: 4, 'partly-worse-hedge': 3 }` draws a site that shows hedgerows
getting worse, and `{ 'partly-worse-parcel': 3 }` one that shows area
habitats only partly retained; `{ 'split-parcel': 2 }` shows parcels
retained, enhanced and lost in part. Each further feature is drawn as the first is, with its own
identity, and a default site keeps its bytes. Area parcels get worse only
while another Retained parcel stays, and a parcel is split only where its
habitat can be enhanced from its condition, so a site may give fewer than it asks
for. It is refused for a site that draws no habitats that get worse
(`templateFeatures: false` with no degrade flaw, or a geometric flaw).

`stage: 'baseline'` writes the **baseline-stage file**: the same tables, with
the Post-Intervention tables empty. It is the file an ecologist has before
mapping post-intervention habitats.

| Route              | In the BNG Service format                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synthetic (buffer) | `generateSyntheticGpkg({ … })` returns one `buffer`                                                                                                                             |
| Synthetic (path)   | `generateBngServiceSynthetic(outPath, centre, plan, { stage, templateVersion, templateFeatures, irreplaceableLayers, worseHabitatCounts })`, where `plan` is `generateOne`'s    |
| Workbook (buffer)  | `generateFromWorkbookBuffer({ … })` returns one `buffer`; `mode: 'baseline'` writes the baseline-stage file                                                                     |
| Workbook (path)    | `generateBngServiceFromWorkbook(outPath, workbook, sourceLabel, { stage, … })`                                                                                                  |
| Scenario catalogue | `generatePermutations()`: each scenario carries one `geoPackage: { path, buffer }`, and its workbook when asked for. The scenarios hold exactly what they pin: nothing is added |

**Every route draws natively.** No route writes a legacy file to convert.
The synthetic routes (including every flaw) draw a site with the same step
the legacy format uses (`src/synthetic/draw/`), from the same seed, and
built straight into the BNG Service site model by the template's rules
(`src/bng-service/site-features.mjs`). So seeds, row overrides and flaws
behave exactly as they do for the legacy format, and the same seed gives
the same file to the byte. The scenario catalogue is drawn the same way,
and each scenario's workbook is read from its BNG Service file, so it
describes the file a user would upload. The workbook routes draw the
geometry the legacy workbook route draws, from the same seed, and pair the
two stages as the template's own tools do: by reference first, then by
shape (`src/bng-service/pair.mjs`).

The library reads no legacy file: the service refuses them, and the
template's QGIS plugin converts one to the BNG Service template. The workbook
routes take a `seed` too (`generateFromWorkbookBuffer({ seed, … })`, in
either format); without one, tree positions, line shapes and feature
identities are drawn afresh on each run. The habitat draws are narrowed to
those the template's Area Habitats layers offer, and a green wall or other
vertical area habitat a synthetic site draws among its area habitats moves
to the vertical layers, with the ground under it mapped as Developed land;
sealed surface. A workbook's vertical area habitats take no ground, as the
Metric leaves them out of the site area: each is drawn on the vertical
layers as a line of its own, its kept parts on its line and a created one
with no parent. A created area habitat is drawn on the ground its metric
loses: on one lost parcel where one has room for it, and otherwise split
across several, one piece linked to each, as the template records a habitat
created over more than one lost parcel. Lost ground the metric creates
nothing on is written as a parcel with no habitat details (no broad
habitat, habitat type, condition, distinctiveness or strategic
significance), Created from the parcel it was lost from, so the
post-intervention parcels still fill the site: the service lists it as
incomplete, for the user to choose what it becomes, where it used to be
written as Developed land; sealed surface, which no user chose. A workbook row the file cannot hold
fails the run, naming it, rather than being left out of the file: a row on
any layer that no shape can be drawn for, such as a created habitat with no
lost ground left for it, or an enhancement that turns an area habitat into
a vertical one, or the reverse, as neither layer offers the other's
habitats. In the BNG Service format, so does a created habitat drawn
smaller than its row by more than 0.01 m², because the metric creates more
area habitat than it loses, giving the exact difference to take off. It
fails even where the metric's own check, which allows 0.01 ha between
created and lost area, says "Area Acceptable": the file could not hold the
habitat at its area. The legacy format, which still draws green walls on
lost ground, leaves it as it was. A hedgerow
or watercourse longer than the site holds fails the run in either format,
giving its length, the site's area and the most it holds, and no file is
written. The red line is sized to the area habitats alone, and holds a line
of at most 10 km a hectare. That rule takes no random draw, so a workbook
fits, or does not, on every run, and a line within it is always placed. A
row of no length gets no line: the legacy files write it with no feature,
as they always have, and the BNG Service format refuses it. A hedgerow or
watercourse's retained and enhanced parts are cut from its baseline line,
end to end, each at the length its row gives. Where they are longer
together than the baseline line, as a workbook made to test the service
can give, the part that runs past the line's end carries on beyond it, and
no part is cut to fit: whether they are too long is the service's to judge.

Row overrides take the legacy generator's fields (see `generateOne`) and
three more in this format: `irreplaceable` (`"Yes"` or `"No"`, on `habitats`
and `trees`), `comment` and `postInterventionComment`. `habitatRef` names an
area habitat's Habitat Ref (as `parcelRef` does), strategic significance is
`Low` or `High` (or the legacy wording), and an area habitat's `Lost` is a
creation in another broad type, written as Created. A tree's `count` is
refused, as the template has no Count column and the service reads each tree
point as one tree, so a scenario that gives a tree a count must list
`["legacy"]` only; an unknown field is refused rather than ignored, and `$comment` fields document a row. A `verticalHabitats` layer
takes rows of `habitatFullName`, `retention` (`Retained`, `Enhanced`,
`Created`, or `Lost`: absent post-intervention), `baselineCondition`,
`proposedCondition`, `proposedHabitatFullName`, `area` (hectares) and the two
comments.

**Flaws.** `listFlaws()` lists the flaws the format
takes: every legacy flaw remapped to its tables (the IGGI polygon becomes a
vertical area habitat) bar `tree-count-not-whole`, as the template has no
Count column, and its own:

| Flaw                                           | What it writes                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `lineage-parent-missing`                       | a Retained area habitat with no Parent Ref, parent_uuid or parent_geom                                                      |
| `lineage-parent-unknown`                       | a Retained area habitat whose parent is not in the baseline                                                                 |
| `lineage-parent-wrong`                         | a Retained area habitat naming another baseline parcel, which it lies outside                                               |
| `lineage-parent-geom-mismatch`                 | the right parent, with a parent_geom 5 m from the parent's shape                                                            |
| `lineage-parent-geom-missing`                  | the right parent, with no parent_geom, so its shape cannot be compared                                                      |
| `version-record-missing`                       | no template version record                                                                                                  |
| `version-record-duplicated`                    | two records                                                                                                                 |
| `version-unsupported`                          | one record naming the next major version, which the service does not support yet                                            |
| `degrade-habitat-ref-blank`                    | an area habitat that gets worse (on a small site, a linked one) with an empty Habitat Ref on its post-intervention row only |
| `degrade-watercourse-advance-not-encroachment` | a watercourse worse in condition only, 10 years in advance, which the Metric allows only for more encroachment              |
| `degrade-watercourse-encroachment-no-advance`  | a watercourse whose only change is more encroachment, with no years in advance                                              |
| `degrade-watercourse-retained-and-created`     | one baseline watercourse with a Retained part and a Created part                                                            |
| `remeandered-watercourse-outside`              | the default site's re-meandered watercourse, its bend moved 15 m outside the red line                                       |
| `canal-outside-at-limit`                       | a canal run on to end 10 m outside the red line, on the limit for a canal: accepted                                         |
| `canal-outside-over-limit`                     | a canal run on to end 10.1 m outside the red line: refused                                                                  |
| `ditch-outside-at-limit`                       | a baseline ditch run on to end 5 m outside the red line, on the limit for a ditch: accepted                                 |
| `ditch-outside-over-limit`                     | a baseline ditch run on to end 5.1 m outside the red line: refused, where a canal would not be                              |
| `culvert-outside`                              | a culvert run on to end 1 m outside the red line: refused, as a culvert has no allowance                                    |
| `ditch-wholly-outside-within-limit`            | a baseline ditch redrawn wholly outside the red line, along it and 2.5 m out: accepted                                      |
| `untyped-watercourse-outside-at-limit`         | a baseline watercourse with no River Type run on to end 10 m outside the red line: accepted, and saved Incomplete           |
| `untyped-watercourse-outside-over-limit`       | a baseline watercourse with no River Type run on to end 10.1 m outside the red line: refused                                |

At most one lineage flaw, one degrade flaw and one site-change flaw at a
time. The site-change flaw `remeandered-watercourse-outside` breaks the
re-meandered watercourse the default site draws, so it needs template
features; the service refuses it as any watercourse further outside the red
line than its type allows, `WATERCOURSES_OUTSIDE_REDLINE` (BMD-1212, BMD-1109).
The other site-change flaws each move one of that site's watercourses a set
distance outside the red line, measured square to its nearest edge, to sit on
or either side of what the service allows its type: 10 m for a canal, 5 m for
a ditch, none for a culvert (BMD-1109). They need template features and a
file holding both stages too, and the canal and the culvert are moved at both
stages. The two untyped flaws are the reverse: the service allows a
watercourse with no type the widest distance, 10 m, and each changes a
baseline watercourse alone. They must be written with `stage: 'baseline'`,
and are refused without it: a baseline with an untyped watercourse is
Incomplete, which the service accepts at a baseline upload and refuses once
a post-intervention file follows, so a file holding both stages would not
get the outcome the flaw records. `listFlaws` marks them `baselineOnly`. A degrade flaw adds
the habitats that get worse, if the site has none, and breaks one of them.
The service gives each degrade flaw the outcome its `errorCode` records:

- `degrade-watercourse-retained-and-created`: refused,
  `STAGED_WATERCOURSE_RETAINED_AND_CREATED`;
- `degrade-habitat-ref-blank`: refused, as any blank Habitat Ref is
  (`HABITAT_REF_MISSING`);
- `degrade-watercourse-advance-not-encroachment`: accepted, the watercourse
  saved Incomplete with its advance cleared;
- `degrade-watercourse-encroachment-no-advance`: accepted, the watercourse
  saved Incomplete for want of an advance.

There is no degrade flaw for a watercourse left out: a BNG Service draw
loses none but a canal or a ditch (`loseOnlyCanalsAndDitches`), and the
service refuses any other left out (`STAGED_NATURAL_WATERCOURSE_LOST`).
Natural rivers (Other rivers and streams, High; Priority habitat, V.High) are
out of the service's scope, so of the watercourses in scope the rule applies
to a culvert. Nor is there one for an irreplaceable tree that gets worse: the
service refuses any irreplaceable habitat, which `irreplaceableLayers`
covers, whether or not it gets worse.

**Checking a file.** `checkTemplateValues(path)` checks every value in a BNG
Service file against the template's own drop-downs, applying each list's
filter as QGIS does, and the rules for the columns the template fills in. It
returns `[]` when every value is one the template offers. It is a port of the
template repository's `scale-test-nsip/generator/dropdown_check.py`, and
every generated file is checked as it is written, with a warning for anything
the template would not offer.

**Checking lineage.** `checkLineage(path)` checks how each post-intervention
feature names its baseline parent, and reports each problem by the lineage
flaw that writes it: `lineage-parent-missing` (a Retained or Enhanced feature
names no parent), `lineage-parent-unknown` (its parent_uuid names no baseline
feature), `lineage-parent-wrong` (its Parent Ref is not the parent's, or a
point inside an area habitat falls outside the parent it names, or in one of
its holes), `lineage-parent-geom-missing` and `lineage-parent-geom-mismatch`
(parent_geom is not the parent's shape, to the millimetre). A Created feature
with no parent is new, and fine. Multi-part shapes, which a file edited
outside the template can hold, are read part by part, and a shape it cannot
read is reported as `unreadable-geometry` (`UNREADABLE_GEOMETRY`), not as a
mismatch: the one problem no lineage flaw writes, so it is not among
`listFlaws()`. Shapes are compared part by part and ring by ring, so the same
points grouped differently (a Polygon with a hole against two parts) do not
match. It returns
`[]` for every generated site, scenario and workbook site, and exactly the one
problem for a file made with a lineage flaw.

**The template's specification and lists** are copied into
`src/bng-service/template/` from a checkout of
[bng-metric-template](https://github.com/DEFRA/bng-metric-template), byte for
byte: its GeoPackage specification (`gpkg-spec.json`, exported as
`GPKG_SPEC`) and its CSV reference lists. The specification is the one
description of the template the library holds: `TEMPLATE_SCHEMA` (each
table's columns, fid and geometry aside), `TEMPLATE_DROP_DOWNS` and the
format and version in `TEMPLATE_SOURCE` are read from it.
`allowed-values.json` holds every value that each drop-down or filled-in
column offers in this template (`TEMPLATE_ALLOWED_VALUES`): the service
refuses an uploaded value that the column's lists do not offer.
`source.json` names the template commit. When the template changes, run
`npm run sync:template -- ../bng-metric-template` and review the diff. With
`BNG_METRIC_TEMPLATE` pointing at a checkout, the tests also compare the copy
with the template's own GeoPackage.

### Statutory metric

```js
import {
  calculateAreaHabitatBaseline,
  DISTINCTIVENESS_CATEGORIES
} from 'bng-library/metric'

// Habitat types are keyed as they appear in the published metric tool.
const { units } = calculateAreaHabitatBaseline(
  1.5,
  'Grassland - Modified grassland',
  'Poor'
)
```

The reference tables are the authority for habitat vocabulary — anything
deriving a habitat's distinctiveness or its valid condition options should read
them rather than keep its own list.

### Generic gpkg I/O

```js
import { openGeoPackageReadonly } from 'bng-library/gpkg-io'

const db = openGeoPackageReadonly('./some.gpkg')
```

### Synthetic metric workbooks

Derive the Defra metric workbook that describes a BNG Service template
GeoPackage, recalculate it headlessly, and read back the metric's own answers:

```js
import {
  recalculateWorkbooks,
  workbookFromGeoPackage
} from 'bng-library/workbook-writer'

const templateBuffer = readFileSync('./metric-v4.xlsx')
const { buffer, issues } = workbookFromGeoPackage({
  postInterventionPath: './site.gpkg',
  templateBuffer
})
writeFileSync('./out/site.xlsx', buffer)

const [results] = await recalculateWorkbooks(['./out/site.xlsx'], {
  workDir: './out/.recalc'
})
// results.headline.netUnitChange.area, results.trading, results.rowWarnings …
```

`postInterventionPath` is a BNG Service file, which holds both stages (a
legacy file is refused): each baseline feature is placed by the
post-intervention features that name it as their parent (retained, enhanced, created in its place, or
lost when none does), a hedge split into parts by each part, and strategic
significance is written in the workbook's own words.
`workbookRowsFromBngService` reads one directly.
A vertical area habitat's Area is read as hectares, as the template records
it. A file whose vertical Area was typed in square metres, under the
template's short-lived square-metres version (DEFRA/bng-metric-template#10,
never released), is not supported: divide its Area by 10,000 first, or it is
priced 10,000 times too large.

Only input cells are written, and the formulas are left as Defra wrote them,
so the results are the metric's, not ours. The exception is the metric's known
bugs, which the service corrects and so must the corpus, or every site they
touch would show a discrepancy that is not one. `METRIC_CORRECTIONS` lists
each: the cell, the formula Defra published and the one written in its place.
There is one so far. The area-habitat "Cumulative surplus of units"
(Trading Summary Area Habitats `K91`) nets the Medium deficit off the Medium
surplus before offering it to the Low band, so the metric can report a Low
breach the service does not. A template whose formula is not the one a
correction names is refused, not patched. Pass `corrections: []` to
`workbookFromGeoPackage` or `writeMetricWorkbook` for the metric exactly as
published. The workbook is edited in place inside its zip, which keeps
it at the template's ~3.2MB. Re-saving through a spreadsheet library would
take it to ~82MB. Every cached value is stripped, so a workbook that has not
been recalculated reads as empty, never as stale.

`issues` lists every input that the template's own drop-down lists do not
offer. The metric's lookups are wrapped in `IFERROR`, so such a row raises
nothing and generates no units. The lists are read from the template, never
from this library's reference data.

`lintWorkbook(buffer)` checks a workbook for the structural faults Excel
"repairs" on opening, which LibreOffice and the spreadsheet libraries read
straight past: a cached value that does not fit its cell's type, a stale
`calcChain.xml` entry, a broken shared formula, rows or cells out of order,
and missing parts or content types. It returns one `{ rule, part, ref,
message }` per fault, so a clean workbook gives `[]`. Excel does not publish
its repair rules, so this catches the faults a writer that edits worksheet XML
can introduce, not every file Excel might refuse.

No template to hand? `downloadPublishedTemplate()` fetches the calculation
tool Defra publishes on GOV.UK (`PUBLISHED_METRIC_TEMPLATE`: release 1.1.1,
checksum-pinned), the release the scenarios were validated against.

`saveRecalculatedWorkbooks(files, { workDir })` recalculates and saves each
workbook over itself with its values in, so `readMetricResults(buffer)` — or a
person opening it — can read the answers later without recalculating. The save
is normalised (LibreOffice's made-up identifiers renumbered, its dangling
relationships removed), so the same workbook saved twice gives the same bytes
and Excel has nothing to repair.

Recalculation needs LibreOffice (`soffice`, or `SOFFICE_PATH`). Excel
recalculates a generated workbook on open. `generatePermutations({
workbookTemplate })` adds each scenario's workbook to the permutations
output, in the BNG Service format only. The harness's `npm run generate:scenarios` builds the whole corpus.

The tests against the real template run when `METRIC_TEMPLATE` points at a
metric v4 workbook, which is not committed here; otherwise they are skipped.

### Metric comparison

`bng-library/metric-compare` checks the service against the Statutory
Biodiversity Metric (BMD-1036). The metric's answers come from a recalculated
workbook; the service's from its project response (`GET /projects/{id}`) for
the same GeoPackage pair. Each becomes a flat list of figures keyed the same
way, and the two lists are compared. Two numbers match when they differ by
less than `TOLERANCE.relative` (1e-12) of the metric's value, or by less than
`TOLERANCE.absolute` (1e-12) where that value is zero. That clears the
floating-point noise of the engine and the workbook adding up the same figures
in a different order (up to ~1e-13 relative on the corpus) and nothing more:
the comparison is there to catch the service calculating differently, so even
a difference too small to change a project's outcome — such as pricing a
size rounded to the whole square metre — is a discrepancy. A match that
is not exact is listed in the result's `withinTolerance`, with its difference.
Met / Not met answers must be equal:

| What                          | Figures                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Unit calculations per feature | each feature's baseline, retained, enhanced and created units, by reference                                        |
| Unit totals                   | baseline, post-intervention and net change, per module                                                             |
| Net gain                      | net change (%) and the 10% verdict, per module the site has                                                        |
| Trading rules figures         | each habitat's net change, the Medium broad habitat totals, surplus, deficit, Low net change and cumulative figure |
| Trading rules statuses        | Met / Not met per distinctiveness band                                                                             |

```js
import {
  compareScenario,
  figuresFromProject,
  figuresFromWorkbook,
  findScenarios,
  readWorkbookAnswers,
  renderComparisonHtml,
  renderComparisonReport,
  renderComparisonXlsx
} from 'bng-library/metric-compare'

// Each scenario: <name>-baseline.gpkg, <name>.gpkg (the BNG Service template
// file holding both stages) and <name>.xlsx, side by side
const { scenarios } = findScenarios(folder)
const answers = await readWorkbookAnswers(
  scenarios.map((s) => s.files.workbook)
)
const results = []
for (const [i, scenario] of scenarios.entries()) {
  const imported = await importIntoTheService(scenario.files)
  results.push(
    compareScenario({
      scenario,
      workbookError: answers[i].error,
      expected: answers[i].results && figuresFromWorkbook(answers[i].results),
      service: imported.accepted
        ? { accepted: true, figures: figuresFromProject(imported.project) }
        : imported
    })
  )
}
writeFileSync('report.html', renderComparisonHtml(results))
writeFileSync('report.xlsx', renderComparisonXlsx(results))
writeFileSync('report.md', renderComparisonReport(results))
```

Every discrepancy is reported with both values, the difference (service less
metric) and the difference relative to the metric's value. What the metric
computes and the service does not yet — hedgerow trading statuses, and the
Very High and High band trading rules — is listed in `SERVICE_GAPS` and reported as
_not implemented_ rather than as a failure; once the service produces such a
figure it is compared like any other. A per-feature difference that a known
cause accounts for exactly — the service pricing a different size from the
metric's (`size-differs`; it once rounded sizes to whole square metres or
metres first), or a strategic significance multiplier the service did not
apply (`strategic-significance`; it prices every baseline at Low, per the LNRS
guidance) — carries that cause, but still counts.

`renderComparisonHtml` gives a self-contained page (no external assets, so it
opens straight from a CI artifact):

- A pass or fail box, when the caller passes `verdict` (`passed`, `summary`,
  `reasons`). What fails a run is the caller's rule, so the report only shows
  it.
- Headline lines, including:
  - the Met / Not met answers that differ, and the values no known cause
    explains, each named and linked to its row;
  - how many figures were not compared because the service does not calculate
    them yet, by gap.
- One table with a row for every value that differs, across every scenario:
  the scenario, its status, the value, the metric's and the service's, the
  difference, and why. Scenarios come most serious first, and the most
  important differences first within each. A scenario with nothing to compare
  (refused, failed to import, or its workbook unreadable) has one row saying
  why.
- Under the table, what each cause in the Why column means, and how many
  scenarios match in every value compared.

Values are shown to four decimal places with their unit, and differences as
numbers in the same unit; one too small for twelve decimal places is shown in
scientific notation, so it never reads as zero.
`renderComparisonXlsx` gives a spreadsheet: a summary sheet, then one row per
scenario, per discrepancy and per figure not implemented, each with a frozen,
filterable header and real numbers to sort by. It is written with the
library's own zip writer, so it needs no spreadsheet dependency.
`renderComparisonReport` gives the same as Markdown; with `details: false` it
is a summary short enough for a CI job summary.

A scenario built on invalid data (its id starts `invalid-`) should be refused
by the service. If the service accepts it instead, the outcome is
`accepted-invalid` however its figures compare, so it is never reported as
matched.

The comparison can't know when the service means to accept such a scenario,
but the caller can. It says so by setting `acceptedInvalidReason: { kind,
explanation }` on the result, with `kind` one of `ACCEPTED_INVALID_REASON`:

| `kind`                                                                                       | The reports show                          |
| -------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `saved-incomplete`: the service accepts the data on purpose and saves the feature Incomplete | ✅ Accepted, saved Incomplete (by design) |
| `validation-gap`: the service should refuse the data but doesn't make the check yet          | ⚠️ Accepted, validation not built yet     |
| none                                                                                         | ❌ Accepted, though its data is invalid   |

The `explanation` is shown beside the scenario in every report.

`summariseComparison` counts these scenarios by reason. Its
`scenarios.acceptedInvalid` counts only the ones with no recognised reason,
which are the ones the service should have refused.
`scenarios.acceptedSavedIncomplete` and `scenarios.acceptedValidationGap`
count the others. To count every `accepted-invalid` outcome, add the three
together, or count the results whose `outcome` is
`OUTCOME.acceptedInvalid`.

For now a comparison reports; it does not judge. When some differences
should fail a build, `knownDiscrepanciesFrom(results)` records a run's
discrepancies and `findRegressions(results, known)` lists every way a later
run differs: a new or changed discrepancy, one that has gone, or a change of
outcome.

**Input.** A folder of BNG Service template scenarios, each three files side
by side: `<name>-baseline.gpkg`, the baseline-stage file; `<name>.gpkg`, which
holds both stages and is uploaded as the post-intervention half; and
`<name>.xlsx`, the metric workbook for the same site. A legacy scenario
(`<name>-post-intervention.gpkg`) is not compared: its workbook is listed as
unmatched.
`findScenarios(folder)` pairs them by name, so any folder named this way will
do, hand-built test spreadsheets included. `readWorkbookAnswers` reads each workbook's answers from the values it
was saved with (as Excel saves them, and as `generate:scenarios` saves them
after recalculating), with the library's own reader, so no spreadsheet
dependency is needed. A workbook saved with formulas only is recalculated with
LibreOffice first, when it is installed; otherwise it is reported as unreadable
and nothing is compared for it. A hand-built workbook compares feature by
feature only where its rows' references match the GeoPackages' feature
references; totals, net gain and trading are compared regardless.

This library ships no scenarios. The committed ones are in the harness, at
`example-files/service-template/permutations/`. The service side runs in the backend:
`npm run compare:metric` there imports every scenario through its upload
pipeline and writes the reports.

### Scenario catalogue

The test scenarios are configuration, kept in one file:
[`src/permutations/scenarios.json`](src/permutations/scenarios.json). Each
scenario becomes a baseline / post-intervention GeoPackage pair, and in the
harness a metric workbook too. To add, change or remove a scenario, edit that
file; no code changes are needed. `generatePermutations` and the harness's
`npm run generate:scenarios` build whatever it holds.

The file is checked when it is loaded, and every problem is reported at once.
A misspelt field, an override the generator does not recognise, or an
expectation it cannot check stops the load rather than being silently
ignored.

**Only a scenario whose id starts `invalid-` holds invalid data**, and its
files are named for it. It must declare the errors it expects
(`expectMetricWarnings` or `expectRejectedInputs`); no other scenario may.
Everything a scenario does not pin is drawn at random from what the metric
accepts (see `src/synthetic/valid-draws.mjs`), so every other scenario is
valid throughout. `checkScenarioExpectations` adds a _valid data_ check to
each of them: no metric error on any row, and no rejected input. A `$comment` is allowed on any scenario or override row, for notes
the file would otherwise lose.

The file holds `defaultSize`, the habitat parcel count for a scenario with no
`size`, and `scenarios`, a list of:

| Field                  | Required | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | yes      | Unique, kebab-case; names the output files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `purpose`              | yes      | Kebab-case testing theme; the output folder, and the `--only` filter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `title`, `description` | yes      | What the scenario demonstrates, shown in the harness's `index.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `subject`              | yes      | `{ layer, ref, note, stage? }`: the feature a tester should open, such as `H001`. `layer` is the legacy name (`Habitats`, `Hedgerows`, `Rivers`, `Urban Trees`), which a consumer maps to its own, or `Vertical Area Habitats` in a BNG Service only scenario, as that layer has no legacy name. `stage`, `baseline` or `post-intervention`, says which stage's row the subject is, where its ref is at both, as a tree that worsens keeps the ref of the tree it is: the expectations match only that stage's sheets, and the harness checks only that stage |
| `size`                 |          | Habitat parcel count; also scales the hedgerow, river and tree counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `treeCount`            |          | Individual tree count, in place of the one `size` derives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `formats`              |          | The output formats the scenario is generated in (`legacy`, `bng-service`); every format when absent. Only a scenario holding what a format cannot express lists them                                                                                                                                                                                                                                                                                                                                                                                          |
| `overrides`            |          | Features to pin, as `{ habitats, hedgerows, rivers, trees, verticalHabitats }` lists of rows. The first row pins the first feature, and so on; anything a row leaves out, and every feature past the list, is drawn at random                                                                                                                                                                                                                                                                                                                                 |
| `emptyLayers`          |          | Layers generated empty (`habitats`, `hedgerows`, `rivers`, `trees`), so random features cannot add warnings or trading breaches of their own                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `worseHabitats`        |          | BNG Service only. Habitats that get worse to draw, by kind (`WORSE_KINDS`: `parcel`, `partly-worse-parcel`, `split-parcel`, `vertical`, `hedge`, `partly-worse-hedge`, `encroached-watercourse`, `worse-watercourse`), as `{ "hedge": 1 }`; each is drawn as `--worse` draws it, linked to its baseline feature, and none of a kind not named                                                                                                                                                                                                                 |
| `siteChanges`          |          | BNG Service only. Watercourse changes to draw: `realigned-watercourse` (re-meandered, Enhanced by Realignment onto a longer route) and `shorter-watercourse` (Retained, its line shortened), each linked to its baseline watercourse                                                                                                                                                                                                                                                                                                                          |
| `expectGain`           |          | `met` or `unmet`: the area net gain against 10%, checked through the engine and, with workbooks, the metric                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `expectTrading`        |          | `{ area \| hedgerow \| watercourse: { band: "met" \| "breached" } }`, checked against the metric's trading summaries                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `expectUnitOrder`      |          | `{ stage, references }`: features whose units at one stage (`baseline`, `retained`, `created` or `enhanced`) must fall strictly in the order listed, checked against the metric's rows                                                                                                                                                                                                                                                                                                                                                                        |
| `expectUnitsEqual`     |          | `{ stage, references }`: features whose units at one stage must all be the same, checked against the metric's rows                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `expectUnitRatio`      |          | A list of `{ stage, reference, control, factor }`: a feature whose units at one stage must be exactly `factor` times its control's, checked against the metric's rows                                                                                                                                                                                                                                                                                                                                                                                         |
| `expectTimeToTarget`   |          | A list of `{ stage, references, years, multiplier }`: the final time to target condition (whole years from 0, or else `"30+"`) and its multiplier the metric must give each created or enhanced feature listed, checked against the metric's rows                                                                                                                                                                                                                                                                                                             |
| `expectMetricWarnings` |          | `invalid-` only. Text of warnings the metric must raise on the subject                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `expectRejectedInputs` |          | `invalid-` only. `sheetKey.field` inputs the workbook's drop-down lists must not offer                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

`siteChanges` also takes four changes drawn at set lengths, for comparing a
re-meandered watercourse with the Metric (BMD-1212), each from a 100 m
Moderate ditch: `remeandered-watercourse` (re-meandered whole onto 130 m,
Good, Enhanced by Realignment), `remeandered-watercourse-standard` (the same,
Standard Enhancement), `remeandered-watercourse-split` (its first 40 m
Retained, the other 60 m re-meandered onto 90 m) and
`shorter-enhanced-watercourse` (Enhanced onto an 80 m line). The workbook
writer records a watercourse partly Retained and partly Enhanced, or Enhanced
in several parts, as one baseline section per part, `<ref> (section n)`, as
the Metric asks; the comparison reads the sections back as their parent.

A scenario's `formats` is a rule for every consumer of the catalogue, not
just this library: whatever builds files from `PERMUTATION_SCENARIOS` itself
must leave out a scenario whose `formats` does not include the format it
writes, as `generatePermutations` does. `scenarioInFormat(scenario, format)`,
exported from the package, says whether it does.

Override rows take the fields of `generateOne`'s `attributeOverrides`:

| Layer       | Fields                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| all         | `retention`, `baselineCondition`, `proposedCondition`, `baselineStrategicSignificance`, `proposedStrategicSignificance`, `advanceYears`, `delayYears`, `incomplete` (true blanks the proposed-side condition, strategic significance and encroachment)                                                                                                                                      |
| `habitats`  | `habitatFullName`, `proposedHabitatFullName`, `parcelRef`                                                                                                                                                                                                                                                                                                                                   |
| `hedgerows` | `hedgeType`, `proposedHedgeType`, `lengthRange`, `sameLineAs`                                                                                                                                                                                                                                                                                                                               |
| `rivers`    | `riverType`, `proposedRiverType`, `baselineWaterEncroachment`, `proposedWaterEncroachment`, `baselineRiparianEncroachment`, `proposedRiparianEncroachment`, `lengthRange`, `sameLineAs`                                                                                                                                                                                                     |
| `trees`     | `treeSize`, `treeType`, `ruralOrUrban`, each pinning both sides of the tree (a created tree's baseline stays "N/A"); `proposedRuralOrUrban`, on an Enhanced tree only, the setting it is switched to (BMD-1243), `ruralOrUrban` unless pinned; `count`, the number of trees the point stands for (the legacy `Count` column; 1 unless pinned; legacy-only scenarios); `replants`; `worsens` |

`verticalHabitats` rows pin the BNG Service template's vertical area
habitats (green walls and intertidal hard structures), drawn as a line with
the face area typed in. They take `retention`, `baselineCondition`,
`proposedCondition`, `habitatFullName`, `proposedHabitatFullName` (for a
Created wall) and `area` (the typed face area, in hectares, as the metric
prices it), and no others: their strategic significance and
timing are drawn. The legacy template has no vertical layer, so a scenario
that pins one must list `"formats": ["bng-service"]`; the catalogue refuses
it otherwise.

Values are the GeoPackage template's own spellings, such as
`"Grassland - Other neutral grassland"` or `"Moderate"`. `lengthRange` is
`[min, max]` metres; the line is redrawn until it fits.
`sameLineAs` is the ref of an earlier feature in the same layer (`"HG001"`):
the row takes that feature's line, so the two are the same length. It is how
a scenario records a feature lost and recreated in place. A row with it cannot
also pin `lengthRange`.
`replants`, on a Created tree, names an earlier Lost tree by its row's
position (`"T001"` is the first trees row): the new tree stands on the felled
one's point, and in the BNG Service format
it is linked to it as its parent (Parent Ref, `parent_uuid` and
`parent_geom`), as a surveyor links a planting to the tree it replaces. It is
still a creation, its Baseline columns "N/A", and the felled tree is still
lost.
`worsens`, on a Created tree, names an earlier Lost tree that it is, by its
row's position: the tree recorded as lost and created again in a lower
condition (metric user guide, "Habitat retention"). It stands on that tree's
point and takes its Habitat Ref, as the template's copy button does, and its
size, type and setting; in the BNG Service format it is also Category
Existing, linked to it as its parent, with the copied row's Baseline columns.
Because it takes that ref, the ref its own position would give is in no file:
in `intervention-tree-condition-lowered`, `"T002"` names the second row, which
both files call T001. A row takes
`replants` or `worsens`, not both. The catalogue holds it to a degrade, as the
service does: a pinned `proposedCondition` lower than the tree's
`baselineCondition`, and `advanceYears` `"30+"`, unless it is put back after a
delay (`delayYears` above 0). An `invalid-` scenario may break them.

Things worth knowing when writing a scenario:

- **Strategic significance.** Follow Defra's LNRS guidance, as the service
  does: every baseline is Low
  (`"Area/compensation not in local strategy/ no local strategy"`), and a
  proposed feature is Low or High (`"Formally identified in local strategy"`),
  never Medium. The catalogue rejects any other value, and features drawn at
  random follow the same rule.
- **Distinctiveness.** Pin only Medium or lower habitats: the service rejects
  High and Very High at upload. The existing scenarios use
  `Grassland - Modified grassland` (Low) and
  `Grassland - Other neutral grassland` (Medium), which accept all five
  conditions, so any condition can be pinned.
- **Line lengths.** Random hedgerow and river lengths vary about 40-fold,
  enough to swamp a designed margin between a loss and its replacement. The
  trading-rule scenarios pin every linear feature to `[300, 400]`.
- **Isolation.** A scenario that tests one feature should list the other
  layers in `emptyLayers`, and pin every feature in its own layer, so nothing
  random can move its verdict. A small fixture still draws at least two
  hedgerows and two rivers, so pin at least that many.
- **Trading rules**, as the metric's trading summaries state them: area
  Medium needs the same broad habitat or higher distinctiveness, area Low the
  same distinctiveness or better; hedgerows the same distinctiveness or
  better; watercourse Medium the same habitat, watercourse Low better
  distinctiveness. Each is a test of units as well as habitat, and a deficit
  in a lower band may be met from a surplus in a higher one, never the other
  way round. A created habitat is discounted for the years it takes to reach
  condition, so one-for-one replacement usually falls short.
- **Not asserted:** a culvert replaced by another culvert. The watercourse
  Low rule reads "better distinctiveness habitat required", but the metric
  meets it whenever the new culvert brings enough units.

A few tests name scenarios by id (`invalid-area-condition-reduced`,
`trading-higher-deficit-not-covered-from-below` here; five more in the
harness), so renaming or removing one of those means updating the test.

## Entry points

| Specifier                     | Purpose                                             |
| ----------------------------- | --------------------------------------------------- |
| `bng-library`                 | Main API — synthesis, workbook reading, flaws, etc. |
| `bng-library/bng-service`     | Read a BNG Service template file (BMD-1082).        |
| `bng-library/gpkg-io`         | Schema-agnostic GeoPackage read/write helpers.      |
| `bng-library/measure`         | The area and length a feature is priced on.         |
| `bng-library/metric`          | Statutory reference tables and unit calculations.   |
| `bng-library/workbook-writer` | Synthetic metric workbooks for QA.                  |
| `bng-library/metric-compare`  | Compare the service with the metric (BMD-1036).     |

See `index.mjs` for the full list of named exports, and `src/metric/README.md`
for the metric engine.

`bng-library/metric` is pure calculation over bundled JSON tables — it needs
neither of the peer dependencies below, so a consumer that only wants the maths
can import it without installing `better-sqlite3` or `xlsx`.

`bng-library/bng-service` needs `better-sqlite3` but never `xlsx`, which the
root entry point loads for the workbook code. The service reads the template
through it for that reason, and a test walks its imports to keep it so.

## Development

```sh
npm install
npm test
```

This repo pins Node 24 via `.nvmrc` — run `nvm use` before installing so the `better-sqlite3` native binary is built against the right Node version.

### Metric comparison in CI

The _Metric comparison_ workflow (`.github/workflows/metric-comparison.yml`)
runs on each pull request and each merge group. It calls
bng-metric-harness's comparison with the commit to test, which checks out
bng-metric-backend, swaps its bng-library for this commit, and compares the
service's figures with the Statutory Biodiversity Metric's for every scenario
in the harness's corpus. So a change here that would regress the service is
caught before it merges, not when the backend next repins. Any difference
nothing known explains fails the check
`Compare the service with the metric / Compare the service with the metric (library candidate)`;
whether that gates the merge is set by the ruleset on `main`.

A pull request is compared against the backend branch of the same name if there
is one, otherwise the backend's `main`. A merge group is always compared against
the backend's `main`, which is what the change meets once it merges. So a change
that needs a paired backend branch passes in the merge queue only once that
branch is merged: merge the backend change first, pinned to the pull request's
head commit. Once the pull request merges, repin the backend to the merge commit
on `main`; until then it depends on a commit that's only on the pull request.
See the harness's
[docs/compare-metric.md](https://github.com/DEFRA/bng-metric-harness/blob/main/docs/compare-metric.md).
