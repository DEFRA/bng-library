import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SHEETS } from '../src/workbook/metric-workbook-helpers.mjs'
import { readZip, writeZip } from '../src/workbook-writer/xlsx-zip.mjs'
import {
  readMetricWorkbook,
  readMetricWorkbookFromBuffer,
  trimToUsedRange
} from '../src/workbook/metric-workbook.mjs'

const require = createRequire(import.meta.url)
const XLSX = require('xlsx')

// The range Excel saves for B-1 in the Statutory Metric 1.1.1: 366 rows, out
// to column XEZ (16,380 columns).
const EXCEL_HEDGE_RANGE = 'B1:XEZ366'

const SIGNIFICANCE =
  'Area/compensation not in local strategy/ no local strategy'

// B-1 is the third sheet the test workbook appends.
const HEDGE_SHEET_PART = 'xl/worksheets/sheet3.xml'

// A sheet of the metric that no reader uses.
const UNUSED_SHEET = 'Headline Results'

// A metric workbook with one lost habitat and one hedgerow, and a sheet no
// reader uses. B-1 starts at column B, as it does in the metric. With hedgeRange, B-1 declares that
// range, as a workbook Excel saved does. The range is written into the saved
// sheet's XML: SheetJS would walk every cell of it to write the file.
function metricWorkbookBuffer({ hedgeRange } = {}) {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ['Ref', 'Broad Habitat', 'Habitat Type', 'Area (hectares)'],
      [],
      ['1', 'Urban', 'Artificial unvegetated, unsealed surface', 1]
    ]),
    SHEETS.habitatsBaseline
  )
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([['Ref', 'Broad Habitat', 'Area (hectares)']]),
    SHEETS.habitatsCreation
  )
  const hedges = XLSX.utils.aoa_to_sheet(
    [
      [
        'Ref',
        'Habitat type',
        'Length (km)',
        'Distinctiveness',
        'Condition',
        'Strategic significance'
      ],
      [],
      ['1', 'Native hedgerow', 0.1, 'Low', 'Moderate', SIGNIFICANCE]
    ],
    { origin: 'B1' }
  )
  XLSX.utils.book_append_sheet(workbook, hedges, SHEETS.hedgesBaseline)
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([['Total net unit change']]),
    UNUSED_SHEET
  )
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
  if (!hedgeRange) {
    return buffer
  }
  const zip = readZip(buffer)
  const xml = zip.read(HEDGE_SHEET_PART).toString('utf8')
  const widened = xml.replace(
    /<dimension ref="[^"]*"\/>/,
    `<dimension ref="${hedgeRange}"/>`
  )
  return writeZip(zip, new Map([[HEDGE_SHEET_PART, widened]]))
}

describe('trimToUsedRange', () => {
  it('ends the range at the last row and column that hold a cell', () => {
    const ws = XLSX.utils.aoa_to_sheet(
      [
        ['a', null, 'b'],
        [null, 'c']
      ],
      {
        origin: 'B2'
      }
    )
    ws['!ref'] = 'B2:XEZ366'

    trimToUsedRange(ws)

    expect(ws['!ref']).toBe('B2:D3')
  })

  it('keeps the start, so row and column positions do not move', () => {
    const ws = XLSX.utils.aoa_to_sheet([[null, null, 'x']], { origin: 'C3' })
    ws['!ref'] = 'A1:XFD1048576'

    trimToUsedRange(ws)

    expect(ws['!ref']).toBe('A1:E3')
  })

  it('never makes a range larger', () => {
    const ws = XLSX.utils.aoa_to_sheet([['a', 'b', 'c']])
    ws['!ref'] = 'A1:B1'

    trimToUsedRange(ws)

    expect(ws['!ref']).toBe('A1:B1')
  })

  it('shrinks a sheet with no cells to its start cell', () => {
    const empty = { '!ref': 'B1:XEZ366' }

    trimToUsedRange(empty)

    expect(empty['!ref']).toBe('B1')
  })

  it('leaves a sheet with no range alone', () => {
    const noRange = {}
    trimToUsedRange(noRange)
    expect(noRange).toEqual({})

    expect(() => trimToUsedRange(undefined)).not.toThrow()
  })
})

const tempDir = mkdtempSync(path.join(tmpdir(), 'metric-workbook-ranges-'))

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

// Both public readers, each with the SheetJS function it parses the workbook
// with.
const READERS = [
  {
    name: 'readMetricWorkbookFromBuffer',
    parse: 'read',
    read: (buffer) => readMetricWorkbookFromBuffer(buffer)
  },
  {
    name: 'readMetricWorkbook',
    parse: 'readFile',
    read: (buffer) => {
      const file = path.join(tempDir, 'metric.xlsx')
      writeFileSync(file, buffer)
      return readMetricWorkbook(file)
    }
  }
]

it('saves the wide range and the unused sheet in the test workbook', () => {
  const workbook = XLSX.read(
    metricWorkbookBuffer({ hedgeRange: EXCEL_HEDGE_RANGE }),
    { type: 'buffer' }
  )

  expect(workbook.Sheets[SHEETS.hedgesBaseline]['!ref']).toBe(EXCEL_HEDGE_RANGE)
  expect(workbook.Sheets[UNUSED_SHEET]).toBeDefined()
})

describe.each(READERS)(
  '$name — a workbook saved by Excel',
  ({ parse, read }) => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('reads the same rows as from a sheet whose range fits its data', () => {
      const wide = read(metricWorkbookBuffer({ hedgeRange: EXCEL_HEDGE_RANGE }))
      const fitted = read(metricWorkbookBuffer())

      expect(wide).toEqual(fitted)
      expect(wide.hedgerows.baseline).toHaveLength(1)
      expect(wide.hedgerows.baseline[0]).toMatchObject({
        ref: '1',
        type: 'Native hedgerow',
        lengthKm: 0.1
      })
    })

    it('trims the range before it reads the rows', () => {
      // The range each sheet has when its rows are read. Recorded at the call,
      // because the sheet object can change afterwards.
      const rangesRead = []
      const sheetToJson = XLSX.utils.sheet_to_json
      vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation((ws, opts) => {
        rangesRead.push(ws['!ref'])
        return sheetToJson(ws, opts)
      })

      read(metricWorkbookBuffer({ hedgeRange: EXCEL_HEDGE_RANGE }))

      expect(rangesRead).toContain('B1:G3')
      expect(rangesRead).not.toContain(EXCEL_HEDGE_RANGE)
    })

    it('parses only the sheets the readers use', () => {
      const parsed = []
      const parseWorkbook = XLSX[parse]
      vi.spyOn(XLSX, parse).mockImplementation((...args) => {
        const workbook = parseWorkbook(...args)
        parsed.push(workbook)
        return workbook
      })

      read(metricWorkbookBuffer())

      expect(parsed).toHaveLength(1)
      const [workbook] = parsed
      expect(workbook.SheetNames).toContain(UNUSED_SHEET)
      expect(workbook.Sheets[UNUSED_SHEET]).toBeUndefined()
      expect(Object.values(SHEETS)).toEqual(
        expect.arrayContaining(Object.keys(workbook.Sheets))
      )
    })
  }
)
