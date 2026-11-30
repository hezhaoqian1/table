import { describe, expect, it } from 'vitest'
import {
  cloneState,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  constructFilterFn,
  constructTable,
  createCoreRowModel,
  createExpandedRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createGroupedRowModel,
  createPaginatedRowModel,
  filterFn_includesString,
  filterFn_includesStringSensitive,
  filterFns,
  globalFilteringFeature,
  rowExpandingFeature,
  rowPaginationFeature,
} from '../../src'
import { testFeatures } from '../fixtures/features'
import type {
  ColumnDef,
  ColumnFiltersState,
  FilterFn,
  Row,
  RowData,
  RowModel,
  Table,
  TableFeatures,
} from '../../src'

// ---------------------------------------------------------------------------
// Feature Bundle
// ---------------------------------------------------------------------------

interface SearchFilterMeta {
  matchedColumn: string
  matchIndex: number
}

const gfFeatures = testFeatures({
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  globalFilteringFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  filterFns,
  filterMeta: {} as SearchFilterMeta,
})

type GfFeatures = typeof gfFeatures

interface GfRow {
  id: string
  name: unknown
  department: unknown
  code: unknown
  leadingNulls: unknown
  allNull: unknown
  flag: boolean
  metaObj: { nested: string }
  subRows?: Array<GfRow>
}

// ---------------------------------------------------------------------------
// Independent Brute-Force Reference Global Filter Evaluator
// (Evaluates every globally-filterable column individually — zero shortcuts)
// ---------------------------------------------------------------------------

interface CallableGlobalFilterFn {
  (
    row: Row<GfFeatures, GfRow>,
    columnId: string,
    filterValue: unknown,
    addMeta?: (meta: SearchFilterMeta) => void,
  ): boolean
  resolveFilterValue?: (val: unknown) => unknown
}

function bruteForceGlobalMatchRow(
  row: Row<GfFeatures, GfRow>,
  globallyFilterableColIds: ReadonlyArray<string>,
  globalFilterFn: CallableGlobalFilterFn,
  globalFilterValue: unknown,
): { matched: boolean; meta: Record<string, SearchFilterMeta> } {
  const resolvedFilterValue = globalFilterFn.resolveFilterValue
    ? globalFilterFn.resolveFilterValue(globalFilterValue)
    : globalFilterValue
  const meta: Record<string, SearchFilterMeta> = {}

  for (const colId of globallyFilterableColIds) {
    const passed = globalFilterFn(
      row,
      colId,
      resolvedFilterValue,
      (itemMeta) => {
        meta[colId] = itemMeta
      },
    )
    if (passed) {
      return { matched: true, meta }
    }
  }

  return { matched: false, meta }
}

function assertMatchesOracleAndBruteForce(args: {
  stateful: Table<GfFeatures, GfRow>
  buildFreshOracle: () => Table<GfFeatures, GfRow>
  globalFilterFn: CallableGlobalFilterFn
  label: string
}) {
  const { stateful, buildFreshOracle, globalFilterFn, label } = args
  const oracle = buildFreshOracle()

  const sFiltered = stateful.getFilteredRowModel()
  const oFiltered = oracle.getFilteredRowModel()

  // 1. Exact filtered rows & flatRows parity with freshly constructed oracle
  expect(
    sFiltered.rows.map((r) => r.id),
    `${label}: filtered rows mismatch vs fresh oracle`,
  ).toEqual(oFiltered.rows.map((r) => r.id))
  expect(
    sFiltered.flatRows.map((r) => r.id),
    `${label}: filtered flatRows mismatch vs fresh oracle`,
  ).toEqual(oFiltered.flatRows.map((r) => r.id))

  // 2. Exact row.columnFilters.__global__ and row.columnFiltersMeta parity on pre-filtered flatRows
  const sPreFlat = stateful.getPreFilteredRowModel().flatRows
  const oPreFlat = oracle.getPreFilteredRowModel().flatRows
  expect(sPreFlat.length, `${label}: preFiltered length mismatch`).toBe(
    oPreFlat.length,
  )

  const gfValue = stateful.store.state.globalFilter
  const hasGlobalFilter =
    gfValue !== undefined && gfValue !== null && gfValue !== ''
  const colFilters = stateful.store.state.columnFilters
  const globallyFilterableIds = stateful
    .getAllLeafColumns()
    .filter((c) => c.getCanGlobalFilter())
    .map((c) => c.id)

  for (let i = 0; i < sPreFlat.length; i++) {
    const sRow = sPreFlat[i]!
    const oRow = oPreFlat[i]!
    expect(sRow.id).toBe(oRow.id)
    expect(
      sRow.columnFilters.__global__,
      `${label}: row ${sRow.id} columnFilters.__global__ mismatch vs oracle`,
    ).toBe(oRow.columnFilters.__global__)
    expect(
      { ...sRow.columnFiltersMeta },
      `${label}: row ${sRow.id} columnFiltersMeta mismatch vs oracle`,
    ).toEqual({ ...oRow.columnFiltersMeta })

    // 3. Independent brute-force check when global filter is active & no column filters mask it
    if (hasGlobalFilter && globallyFilterableIds.length > 0) {
      const expected = bruteForceGlobalMatchRow(
        oRow,
        globallyFilterableIds,
        globalFilterFn,
        gfValue,
      )
      expect(
        sRow.columnFilters.__global__,
        `${label}: row ${sRow.id} __global__ mismatch vs independent brute-force`,
      ).toBe(expected.matched)

      if (colFilters.length === 0) {
        expect(
          { ...sRow.columnFiltersMeta },
          `${label}: row ${sRow.id} meta mismatch vs independent brute-force`,
        ).toEqual(expected.meta)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Shared Dataset
// ---------------------------------------------------------------------------

function makeSampleRows(): Array<GfRow> {
  return [
    {
      id: 'r0',
      name: 'Alice Engineering',
      department: 'Engineering',
      code: 42,
      leadingNulls: null,
      allNull: null,
      flag: true,
      metaObj: { nested: 'eng-hidden-in-object' },
    },
    {
      id: 'r1',
      name: 'Bob Sales',
      department: 'Sales',
      code: 0,
      leadingNulls: undefined,
      allNull: null,
      flag: false,
      metaObj: { nested: 'sales-obj' },
    },
    {
      id: 'r2',
      name: 'Carol Ops',
      department: 'Operations',
      code: -0,
      leadingNulls: null,
      allNull: undefined,
      flag: true,
      metaObj: { nested: 'ops-obj' },
    },
    {
      id: 'r3',
      name: 'David Engineer',
      department: 'Research',
      code: NaN,
      leadingNulls: 'sparse-needle-eng',
      allNull: null,
      flag: false,
      metaObj: { nested: 'res-obj' },
    },
    {
      id: 'r4',
      name: 'Élodie Café',
      department: 'Finance',
      code: 1042,
      leadingNulls: 'another-value',
      allNull: null,
      flag: true,
      metaObj: { nested: 'fin-obj' },
    },
    {
      id: 'r5',
      name: null,
      department: undefined,
      code: null,
      leadingNulls: null,
      allNull: null,
      flag: false,
      metaObj: { nested: 'all-null-row' },
    },
  ]
}

// ---------------------------------------------------------------------------
// 1. Default getColumnCanGlobalFilter & Opt-In / Opt-Out / Custom Predicate
// ---------------------------------------------------------------------------

describe('PR-2 global filtering: default getColumnCanGlobalFilter & column eligibility', () => {
  it('auto-detects string/number columns (including leading-null sparse columns) and skips display, all-null, boolean, and object columns', () => {
    const data = makeSampleRows()
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'actions', header: 'Actions' }, // display column: no accessorFn
      { id: 'name', accessorKey: 'name' }, // string
      { id: 'department', accessorKey: 'department', enableGlobalFilter: false }, // explicit opt-out
      { id: 'code', accessorKey: 'code' }, // number
      { id: 'leadingNulls', accessorKey: 'leadingNulls' }, // null/undefined for rows 0..2, string on row 3
      { id: 'allNull', accessorKey: 'allNull' }, // null/undefined on every row
      { id: 'flag', accessorKey: 'flag' }, // boolean (excluded by default)
      { id: 'flagOptIn', accessorFn: (r) => r.flag, enableGlobalFilter: true }, // explicit opt-in
      { id: 'metaObj', accessorKey: 'metaObj' }, // object (excluded by default)
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    expect(table.getColumn('actions')!.getCanGlobalFilter()).toBe(false)
    expect(table.getColumn('name')!.getCanGlobalFilter()).toBe(true)
    expect(table.getColumn('department')!.getCanGlobalFilter()).toBe(false)
    expect(table.getColumn('code')!.getCanGlobalFilter()).toBe(true)
    expect(table.getColumn('leadingNulls')!.getCanGlobalFilter()).toBe(true)
    expect(table.getColumn('allNull')!.getCanGlobalFilter()).toBe(false)
    expect(table.getColumn('flag')!.getCanGlobalFilter()).toBe(false)
    expect(table.getColumn('flagOptIn')!.getCanGlobalFilter()).toBe(true)
    expect(table.getColumn('metaObj')!.getCanGlobalFilter()).toBe(false)

    // Verify search finds sparse-needle on row 3, ignores opted-out 'Operations' & object 'eng-hidden-in-object', and hits opted-in boolean 'true'
    table.setGlobalFilter('sparse-needle')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r3'])

    table.setGlobalFilter('operations')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([])

    table.setGlobalFilter('true')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r4',
    ])
  })

  it('honors custom getColumnCanGlobalFilter option', () => {
    const data = makeSampleRows()
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name' },
      { id: 'department', accessorKey: 'department' },
      { id: 'code', accessorKey: 'code' },
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      getColumnCanGlobalFilter: (col) => col.id === 'department',
    })

    expect(table.getColumn('name')!.getCanGlobalFilter()).toBe(false)
    expect(table.getColumn('department')!.getCanGlobalFilter()).toBe(true)
    expect(table.getColumn('code')!.getCanGlobalFilter()).toBe(false)

    // 'Alice' is only in `name`, so it should not match; 'Research' is in `department`, so it matches r3
    table.setGlobalFilter('alice')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([])

    table.setGlobalFilter('research')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r3'])
  })
})

// ---------------------------------------------------------------------------
// 2. Rapid Multi-Keystroke Sequences (Case-Insensitive & Case-Sensitive)
// ---------------------------------------------------------------------------

describe('PR-2 global filtering: rapid multi-keystroke sequences vs oracle & brute-force', () => {
  const keystrokeSequence: ReadonlyArray<string> = [
    'e',
    'en',
    'eng',
    'engi',
    'eng',
    'ENG',
    'xyz',
    '',
    '42',
    '0',
    'nan',
    'élodie',
    'café',
    'Élodie',
  ]

  it.each([
    {
      label: 'includesString (case-insensitive)',
      fnName: 'includesString' as const,
      fn: filterFn_includesString,
    },
    {
      label: 'includesStringSensitive (case-sensitive)',
      fnName: 'includesStringSensitive' as const,
      fn: filterFn_includesStringSensitive,
    },
  ])(
    'matches fresh oracle and independent brute-force across all keystrokes for $label',
    ({ label, fnName, fn }) => {
      const data = makeSampleRows()
      const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
        { id: 'actions', header: 'Actions' },
        { id: 'name', accessorKey: 'name' },
        { id: 'department', accessorKey: 'department' },
        { id: 'code', accessorKey: 'code' },
        { id: 'leadingNulls', accessorKey: 'leadingNulls' },
        { id: 'allNull', accessorKey: 'allNull' },
      ]

      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
      })

      for (const query of keystrokeSequence) {
        table.setGlobalFilter(query)
        assertMatchesOracleAndBruteForce({
          stateful: table,
          buildFreshOracle: () =>
            constructTable({
              features: gfFeatures,
              data,
              columns,
              getRowId: (r) => r.id,
              globalFilterFn: fnName,
              initialState: cloneState(table.store.state),
            }),
          globalFilterFn: fn,
          label: `${label} query=${JSON.stringify(query)}`,
        })
      }
    },
  )
})

// ---------------------------------------------------------------------------
// 3. Adversarial Edge Cases: Null Bytes ('\0'), Empty-String-Coercing Objects,
//    Spread Variants, Custom addMeta, Combined Column + Global + Faceting
// ---------------------------------------------------------------------------

describe('PR-2 global filtering: adversarial edge cases & combined faceting', () => {
  it('handles null-byte (\\0) values and cross-column boundary queries without false positives', () => {
    const data: Array<GfRow> = [
      {
        id: 'boundary-ab',
        name: 'a',
        department: 'b',
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'literal-nullbyte',
        name: 'a\0b',
        department: 'clean',
        code: 2,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'has-nullbyte-in-dept',
        name: 'hello',
        department: 'x\0y',
        code: 3,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
    ]

    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      { id: 'code', accessorKey: 'code', enableGlobalFilter: true },
    ]

    for (const fnName of ['includesString', 'includesStringSensitive'] as const) {
      const fn =
        fnName === 'includesString'
          ? filterFn_includesString
          : filterFn_includesStringSensitive

      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
      })

      // Searching '\0' MUST match ONLY rows whose own cells literally contain '\0'
      table.setGlobalFilter('\0')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'literal-nullbyte',
        'has-nullbyte-in-dept',
      ])
      assertMatchesOracleAndBruteForce({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data,
            columns,
            getRowId: (r) => r.id,
            globalFilterFn: fnName,
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: fn,
        label: `nullbyte(${fnName}) query="\\0"`,
      })

      // Searching 'a\0b' MUST NOT match 'boundary-ab' (name='a', department='b') across column boundary
      table.setGlobalFilter('a\0b')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'literal-nullbyte',
      ])
      assertMatchesOracleAndBruteForce({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data,
            columns,
            getRowId: (r) => r.id,
            globalFilterFn: fnName,
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: fn,
        label: `nullbyte(${fnName}) query="a\\0b"`,
      })
    }
  })

  it('handles empty-string-coercing filter object { toString: () => "" } accurately on all-null vs non-null rows', () => {
    const data = makeSampleRows() // r5 has name=null, department=undefined, code=null, leadingNulls=null
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      { id: 'code', accessorKey: 'code', enableGlobalFilter: true },
    ]

    const emptyCoercingQuery = { toString: () => '' }

    for (const fnName of ['includesString', 'includesStringSensitive'] as const) {
      const fn =
        fnName === 'includesString'
          ? filterFn_includesString
          : filterFn_includesStringSensitive

      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
        initialState: { globalFilter: emptyCoercingQuery },
      })

      // r0..r4 have at least one non-nullish value -> ''.includes('') is true;
      // r5 has ALL nullish values -> resolveDataValue returns undefined -> must NOT match!
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'r0',
        'r1',
        'r2',
        'r3',
        'r4',
      ])

      assertMatchesOracleAndBruteForce({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data,
            columns,
            getRowId: (r) => r.id,
            globalFilterFn: fnName,
            initialState: { globalFilter: emptyCoercingQuery },
          }),
        globalFilterFn: fn,
        label: `emptyCoercing(${fnName})`,
      })
    }
  })

  it('honors constructFilterFn spread variants with custom resolveDataValue (diacritics stripping)', () => {
    const normalizeDiacritics = (value: unknown): string =>
      String(value ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')

    const stripDataDiacritics = (value: unknown): string | undefined =>
      value == null ? undefined : normalizeDiacritics(value)

    const includesIgnoreDiacritics = constructFilterFn({
      ...filterFn_includesString,
      resolveFilterValue: normalizeDiacritics,
      resolveDataValue: stripDataDiacritics,
    })

    const data = makeSampleRows()
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: includesIgnoreDiacritics,
    })

    // 'cafe' matches 'Élodie Café' ONLY if custom resolveDataValue is invoked
    table.setGlobalFilter('cafe')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r4'])

    table.setGlobalFilter('elodie')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r4'])

    assertMatchesOracleAndBruteForce({
      stateful: table,
      buildFreshOracle: () =>
        constructTable({
          features: gfFeatures,
          data,
          columns,
          getRowId: (r) => r.id,
          globalFilterFn: includesIgnoreDiacritics,
          initialState: cloneState(table.store.state),
        }),
      globalFilterFn: includesIgnoreDiacritics,
      label: 'diacritics-spread-variant',
    })
  })

  it('preserves addMeta metadata for custom globalFilterFn across keystroke updates', () => {
    const customMetaGlobalFn: FilterFn<GfFeatures, GfRow> = (
      row,
      columnId,
      filterValue,
      addMeta,
    ) => {
      const raw = row.getValue(columnId)
      if (raw == null) return false
      const text = String(raw).toLowerCase()
      const needle = String(filterValue).toLowerCase()
      const idx = text.indexOf(needle)
      if (idx !== -1) {
        addMeta?.({ matchedColumn: columnId, matchIndex: idx })
        return true
      }
      return false
    }

    const data = makeSampleRows()
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      { id: 'code', accessorKey: 'code', enableGlobalFilter: true },
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: customMetaGlobalFn,
    })

    for (const q of ['eng', 'sales', '42', 'research']) {
      table.setGlobalFilter(q)
      assertMatchesOracleAndBruteForce({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data,
            columns,
            getRowId: (r) => r.id,
            globalFilterFn: customMetaGlobalFn,
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: customMetaGlobalFn,
        label: `custom-addMeta query=${q}`,
      })
    }

    // Explicitly verify r3 matched on 'department' at index 0 for 'research'
    const r3 = table.getCoreRowModel().rowsById['r3']!
    expect(r3.columnFiltersMeta.department).toEqual({
      matchedColumn: 'department',
      matchIndex: 0,
    })
  })

  it('keeps row.columnFilters and getFacetedRowModel accurate when columnFilters and globalFilter are combined', () => {
    const data = makeSampleRows()
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      {
        id: 'name',
        accessorKey: 'name',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'department',
        accessorKey: 'department',
        filterFn: 'arrHas',
        enableGlobalFilter: true,
      },
      {
        id: 'code',
        accessorKey: 'code',
        filterFn: 'inNumberRange',
        enableGlobalFilter: true,
      },
    ]

    const initialFilters: ColumnFiltersState = [
      { id: 'department', value: ['Engineering', 'Research'] },
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      initialState: {
        columnFilters: initialFilters,
        globalFilter: 'eng',
      },
    })

    const oracle = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      initialState: cloneState(table.store.state),
    })

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(
      oracle.getFilteredRowModel().rows.map((r) => r.id),
    )

    // Department facet excludes department's own filter, MUST still apply __global__ ('eng')
    expect(
      table.getColumn('department')!.getFacetedRowModel().rows.map((r) => r.id),
    ).toEqual(
      oracle.getColumn('department')!.getFacetedRowModel().rows.map((r) => r.id),
    )

    // Global facet excludes __global__, MUST still apply department column filter
    expect(
      table.getGlobalFacetedRowModel().rows.map((r) => r.id),
    ).toEqual(oracle.getGlobalFacetedRowModel().rows.map((r) => r.id))

    // Tighten global filter sequentially and re-check facets
    table.setGlobalFilter('alice')
    const oracle2 = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      initialState: cloneState(table.store.state),
    })

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r0'])
    expect(
      table.getColumn('department')!.getFacetedRowModel().rows.map((r) => r.id),
    ).toEqual(
      oracle2.getColumn('department')!.getFacetedRowModel().rows.map((r) => r.id),
    )
    expect(
      Array.from(table.getColumn('department')!.getFacetedUniqueValues().entries()),
    ).toEqual(
      Array.from(oracle2.getColumn('department')!.getFacetedUniqueValues().entries()),
    )
  })
})

// ---------------------------------------------------------------------------
// 4. Cache Invalidation & Irregular subRows Trees
// ---------------------------------------------------------------------------

describe('PR-2 global filtering: cache invalidation & subRows trees', () => {
  it('invalidates global filter index/cache on data swap, columns mutation, defaultColumn update, and groupedColumnMode remove', () => {
    const data1 = makeSampleRows()
    const cols1: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorFn: (r) => r.name, enableGlobalFilter: true },
      {
        id: 'department',
        accessorFn: (r) => r.department,
        enableGlobalFilter: true,
      },
      { id: 'derived', header: 'Derived', enableGlobalFilter: true },
    ]

    const table = constructTable({
      features: gfFeatures,
      data: data1,
      columns: cols1,
      getRowId: (r) => r.id,
      groupedColumnMode: 'remove',
      globalFilterFn: 'includesString',
      defaultColumn: {
        accessorFn: (row) => `d1:${String(row.code)}`,
      },
      initialState: {
        globalFilter: 'eng',
      },
    })

    // Initial search warms cache
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r3',
    ])

    // 1. Update defaultColumn while keeping data & columns references identical
    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: {
        accessorFn: (row) => (row.id === 'r2' ? 'eng-from-default' : 'nope'),
      },
    }))
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r3',
    ])

    // 2. Mutate columns accessorFn (rename department values)
    const cols2: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorFn: (r) => r.name, enableGlobalFilter: true },
      {
        id: 'department',
        accessorFn: (row) => (row.id === 'r1' ? 'Engineering-New' : 'Other'),
        enableGlobalFilter: true,
      },
    ]
    table.setOptions((prev) => ({ ...prev, columns: cols2 }))
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r1',
      'r3',
    ])

    // 3. Grouping under groupedColumnMode: 'remove' removes 'department', dropping r1
    table.setGrouping(['department'])
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r3',
    ])

    // 4. Swap data completely
    table.setGrouping([])
    const data2: Array<GfRow> = [
      {
        id: 'new-1',
        name: 'Zara',
        department: 'Legal',
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'new-2',
        name: 'Engine Room',
        department: 'Infra',
        code: 2,
        leadingNulls: null,
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
      },
    ]
    table.setOptions((prev) => ({ ...prev, data: data2 }))
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['new-2'])
  })

  it('matches oracle on irregular subRows trees under both filterFromLeafRows: false and true across keystrokes', () => {
    const treeData: Array<GfRow> = [
      {
        id: 'p-miss',
        name: 'Parent Ops',
        department: 'Operations',
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
        subRows: [
          {
            id: 'c-hit-eng',
            name: 'Child Engineering',
            department: 'Engineering',
            code: 42,
            leadingNulls: null,
            allNull: null,
            flag: true,
            metaObj: { nested: '' },
            subRows: [
              {
                id: 'gc-hit-deep',
                name: 'Grandchild DeepMatch',
                department: 'Research',
                code: 99,
                leadingNulls: null,
                allNull: null,
                flag: false,
                metaObj: { nested: '' },
              },
            ],
          },
          {
            id: 'c-miss',
            name: 'Child Finance',
            department: 'Finance',
            code: 2,
            leadingNulls: null,
            allNull: null,
            flag: false,
            metaObj: { nested: '' },
          },
        ],
      },
      {
        id: 'p-hit-eng',
        name: 'Parent Engineering',
        department: 'Engineering',
        code: 10,
        leadingNulls: null,
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
        subRows: [
          {
            id: 'c2-miss',
            name: 'Child Sales',
            department: 'Sales',
            code: 20,
            leadingNulls: null,
            allNull: null,
            flag: false,
            metaObj: { nested: '' },
          },
        ],
      },
    ]

    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      { id: 'code', accessorKey: 'code', enableGlobalFilter: true },
    ]

    for (const filterFromLeafRows of [false, true]) {
      const table = constructTable({
        features: gfFeatures,
        data: treeData,
        columns,
        getRowId: (r) => r.id,
        getSubRows: (r) => r.subRows,
        filterFromLeafRows,
        globalFilterFn: 'includesString',
      })

      for (const query of ['e', 'en', 'eng', 'deepmatch', '99', '']) {
        table.setGlobalFilter(query)
        assertMatchesOracleAndBruteForce({
          stateful: table,
          buildFreshOracle: () =>
            constructTable({
              features: gfFeatures,
              data: treeData,
              columns,
              getRowId: (r) => r.id,
              getSubRows: (r) => r.subRows,
              filterFromLeafRows,
              globalFilterFn: 'includesString',
              initialState: cloneState(table.store.state),
            }),
          globalFilterFn: filterFn_includesString,
          label: `tree(fromLeafs=${filterFromLeafRows}) query=${JSON.stringify(query)}`,
        })
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 5. PR-2 Red-Team Regression Tests (Exception Recovery, Tree Snapshot Meta
//    Isolation, Progressive Short-Circuit, Symbol Safety, Accessor Call-Once)
// ---------------------------------------------------------------------------

describe('PR-2 red-team regression tests', () => {
  it('Fix #1: recovers cleanly after a custom filterFn throws mid-pass without leaving stale row.columnFilters keys', () => {
    const data = makeSampleRows().slice(0, 3)

    const throwingNameFilter: FilterFn<GfFeatures, GfRow> = (row) => {
      if (row.id === 'r1') {
        throw new Error('boom-on-r1')
      }
      // Returns false on r0 BEFORE r1 throws
      return false
    }

    // Case 1a: removing the throwing column while its filter entry remains in columnFilters
    const tableA = constructTable({
      features: gfFeatures,
      data,
      columns: [
        { id: 'name', accessorKey: 'name', filterFn: throwingNameFilter },
        { id: 'department', accessorKey: 'department', filterFn: 'includesString' },
      ],
      getRowId: (r) => r.id,
      initialState: {
        columnFilters: [
          { id: 'name', value: 'trigger' },
          { id: 'department', value: 'Engineering' },
        ],
      },
    })

    expect(() => tableA.getFilteredRowModel()).toThrow('boom-on-r1')

    // Drop the throwing column while keeping the stale filter id in columnFilters
    tableA.setOptions((prev) => ({
      ...prev,
      columns: [
        { id: 'department', accessorKey: 'department', filterFn: 'includesString' },
      ],
    }))

    const recoveredA = tableA.getFilteredRowModel()
    expect(recoveredA.rows.map((r) => r.id)).toEqual(['r0'])
    const r0A = tableA.getCoreRowModel().rowsById['r0']!
    expect('name' in r0A.columnFilters).toBe(false)

    // Case 1b: switching to a different column filter after throwing
    const tableB = constructTable({
      features: gfFeatures,
      data,
      columns: [
        { id: 'name', accessorKey: 'name', filterFn: throwingNameFilter },
        { id: 'department', accessorKey: 'department', filterFn: 'includesString' },
      ],
      getRowId: (r) => r.id,
      initialState: {
        columnFilters: [{ id: 'name', value: 'trigger' }],
      },
    })

    expect(() => tableB.getFilteredRowModel()).toThrow('boom-on-r1')

    tableB.setColumnFilters([{ id: 'department', value: 'Engineering' }])
    const recoveredB = tableB.getFilteredRowModel()
    expect(recoveredB.rows.map((r) => r.id)).toEqual(['r0'])
    const r0B = tableB.getCoreRowModel().rowsById['r0']!
    expect('name' in r0B.columnFilters).toBe(false)
  })

  it('Fix #2: keeps prior tree filtered snapshot columnFiltersMeta isolated from later addMeta runs', () => {
    const treeData: Array<GfRow> = [
      {
        id: 'p1',
        name: 'Parent Alpha',
        department: 'Engineering',
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
        subRows: [
          {
            id: 'c1',
            name: 'Child Beta',
            department: 'Engineering',
            code: 2,
            leadingNulls: null,
            allNull: null,
            flag: false,
            metaObj: { nested: '' },
          },
        ],
      },
    ]

    const table = constructTable({
      features: gfFeatures,
      data: treeData,
      columns: [
        { id: 'name', accessorKey: 'name', filterFn: 'includesString' },
      ],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      filterFromLeafRows: false,
      initialState: {
        columnFilters: [{ id: 'name', value: 'parent' }],
      },
    })

    // Run #1: built-in filter without addMeta — capture snapshot reference
    const prevFiltered = table.getFilteredRowModel()
    expect(prevFiltered.rows.map((r) => r.id)).toEqual(['p1'])
    const prevMeta = prevFiltered.rows[0]!.columnFiltersMeta
    expect({ ...prevMeta }).toEqual({})

    // Run #2: switch to custom filterFn that records metadata via addMeta
    const metaFilterFn: FilterFn<GfFeatures, GfRow> = (
      row,
      columnId,
      filterValue,
      addMeta,
    ) => {
      const text = String(row.getValue(columnId) ?? '').toLowerCase()
      const idx = text.indexOf(String(filterValue).toLowerCase())
      if (idx !== -1) {
        addMeta?.({ matchedColumn: columnId, matchIndex: idx })
        return true
      }
      return false
    }

    table.setOptions((prev) => ({
      ...prev,
      columns: [{ id: 'name', accessorKey: 'name', filterFn: metaFilterFn }],
    }))
    table.setColumnFilters([{ id: 'name', value: 'alpha' }])

    const nextFiltered = table.getFilteredRowModel()
    expect(nextFiltered.rows.map((r) => r.id)).toEqual(['p1'])
    expect(nextFiltered.rows[0]!.columnFiltersMeta.name).toEqual({
      matchedColumn: 'name',
      matchIndex: 7,
    })

    // Prior snapshot's columnFiltersMeta MUST NOT have been mutated in-place
    expect({ ...prevMeta }).toEqual({})
  })

  it('Fix #3a: short-circuits across columns before hitting a null-prototype throwing value, matching oracle on both hit and miss', () => {
    const nullProtoVal: unknown = Object.create(null)
    const data: Array<GfRow> = [
      {
        id: 'r0',
        name: 'Alice',
        department: nullProtoVal,
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
    ]

    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
    ]

    for (const [fnName, hitQuery] of [
      ['includesString', 'alice'],
      ['includesStringSensitive', 'Alice'],
    ] as const) {
      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
      })

      // Col 0 ('Alice') matches -> short-circuits before Col 1 (Object.create(null)) is stringified
      table.setGlobalFilter(hitQuery)
      expect(() => table.getFilteredRowModel()).not.toThrow()
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r0'])

      // Col 0 misses -> falls through to Col 1 (Object.create(null)) -> throws TypeError matching oracle
      table.setGlobalFilter('nomatch')
      expect(() => table.getFilteredRowModel()).toThrow(TypeError)

      const oracle = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
        initialState: { globalFilter: 'nomatch' },
      })
      expect(() => oracle.getFilteredRowModel()).toThrow(TypeError)
    }
  })

  it('Fix #3b: handles Symbol cell values safely via String(val) under both includesString and includesStringSensitive', () => {
    const data: Array<GfRow> = [
      {
        id: 'sym-row',
        name: Symbol('sym-tag'),
        department: 'Engineering',
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'other-row',
        name: 'Plain User',
        department: 'Sales',
        code: 2,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
    ]

    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
    ]

    for (const fnName of ['includesString', 'includesStringSensitive'] as const) {
      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
        initialState: { globalFilter: 'sym-tag' },
      })

      expect(() => table.getFilteredRowModel()).not.toThrow()
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'sym-row',
      ])
    }
  })

  it('Fix #3c: preserves _valuesCache call-once contract for columnDef.accessorFn across sequential global filter keystrokes', () => {
    const data = makeSampleRows()
    const nameCalls = new Map<string, number>()
    const deptCalls = new Map<string, number>()

    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      {
        id: 'name',
        accessorFn: (row) => {
          nameCalls.set(row.id, (nameCalls.get(row.id) ?? 0) + 1)
          return row.name
        },
        enableGlobalFilter: true,
      },
      {
        id: 'department',
        accessorFn: (row) => {
          deptCalls.set(row.id, (deptCalls.get(row.id) ?? 0) + 1)
          return row.department
        },
        enableGlobalFilter: true,
      },
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    for (const query of ['e', 'en', 'eng', 'engi', 'zzzz']) {
      table.setGlobalFilter(query)
      table.getFilteredRowModel()
    }

    // After 'zzzz' (misses every column on every row), every row's accessorFn
    // must have been invoked exactly ONCE across all 5 keystrokes.
    for (const row of data) {
      expect(nameCalls.get(row.id)).toBe(1)
      expect(deptCalls.get(row.id)).toBe(1)
    }
  })
})

// ---------------------------------------------------------------------------
// 6. Incremental Prefix/Substring Narrowing & Invalidation Fallback
// ---------------------------------------------------------------------------

describe('incremental prefix/substring narrowing & invalidation fallback', () => {
  function assertNarrowingFullParity(args: {
    stateful: Table<GfFeatures, GfRow>
    buildFreshOracle: () => Table<GfFeatures, GfRow>
    globalFilterFn: CallableGlobalFilterFn
    label: string
  }) {
    const { stateful, buildFreshOracle, globalFilterFn, label } = args
    assertMatchesOracleAndBruteForce({
      stateful,
      buildFreshOracle,
      globalFilterFn,
      label,
    })

    const oracle = buildFreshOracle()
    const sFiltered = stateful.getFilteredRowModel()
    const oFiltered = oracle.getFilteredRowModel()

    // rowsById keys & strict identity consistency
    expect(
      Object.keys(sFiltered.rowsById).sort(),
      `${label}: filtered rowsById keys mismatch`,
    ).toEqual(Object.keys(oFiltered.rowsById).sort())
    for (const row of sFiltered.flatRows) {
      expect(
        sFiltered.rowsById[row.id],
        `${label}: rowsById[${row.id}] ref mismatch`,
      ).toBe(row)
    }

    // Facets parity (global faceted row model & department unique values)
    expect(
      stateful.getGlobalFacetedRowModel().rows.map((r) => r.id),
      `${label}: getGlobalFacetedRowModel mismatch`,
    ).toEqual(oracle.getGlobalFacetedRowModel().rows.map((r) => r.id))

    const sDeptCol = stateful.getColumn('department')
    const oDeptCol = oracle.getColumn('department')
    if (sDeptCol && oDeptCol) {
      const sEntries = Array.from(sDeptCol.getFacetedUniqueValues().entries()).sort(
        (a, b) => String(a[0]).localeCompare(String(b[0])),
      )
      const oEntries = Array.from(oDeptCol.getFacetedUniqueValues().entries()).sort(
        (a, b) => String(a[0]).localeCompare(String(b[0])),
      )
      expect(
        sEntries,
        `${label}: department.getFacetedUniqueValues mismatch`,
      ).toEqual(oEntries)
    }
  }

  function makeNarrowingDataset(): Array<GfRow> {
    return [
      {
        id: 'n0',
        name: 'Alice Engineering',
        department: 'Engineering 1',
        code: 101,
        leadingNulls: null,
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
      },
      {
        id: 'n1',
        name: 'Bob Engineer',
        department: 'Engineered Systems',
        code: 202,
        leadingNulls: 'engXne-hit',
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'n2',
        name: 'Carol Ringmaster',
        department: 'Operations',
        code: 303,
        leadingNulls: 'catering-ering',
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
      },
      {
        id: 'n3',
        name: 'David Steering',
        department: 'Peer-eering-Lab',
        code: 404,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'n4',
        name: 'Elena Senior',
        department: 'Finance',
        code: 505,
        leadingNulls: 'english-team',
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
      },
      {
        id: 'n5',
        name: 'Frank',
        department: 'Sales',
        code: 606,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'n6',
        name: 'grace engineering',
        department: 'research',
        code: 707,
        leadingNulls: 'pioneering-work',
        allNull: null,
        flag: true,
        metaObj: { nested: '' },
      },
    ]
  }

  it('maintains exact oracle, brute-force, rowsById, and facet parity across 10-char typing, backspace, mid-edit, and prepend narrowing', () => {
    const data = makeNarrowingDataset()
    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      { id: 'code', accessorKey: 'code', enableGlobalFilter: true },
      {
        id: 'leadingNulls',
        accessorKey: 'leadingNulls',
        enableGlobalFilter: true,
      },
    ]

    const term = 'engineerin' // 10 chars
    const typingSteps: Array<string> = []
    // 10-char forward typing: 'e' .. 'engineerin'
    for (let len = 1; len <= term.length; len++) {
      typingSteps.push(term.slice(0, len))
    }
    // Backspace: 'engineeri' .. 'e'
    for (let len = term.length - 1; len >= 1; len--) {
      typingSteps.push(term.slice(0, len))
    }
    // Mid-string edit + return
    typingSteps.push('engine', 'engXne', 'eng', 'engine')
    // Prepend (suffix -> longer substring) narrowing
    typingSteps.push('ring', 'ering', 'eering', 'neering', 'ineering', '')

    for (const [fnName, fn] of [
      ['includesString', filterFn_includesString],
      ['includesStringSensitive', filterFn_includesStringSensitive],
    ] as const) {
      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
      })

      for (let i = 0; i < typingSteps.length; i++) {
        const query = typingSteps[i]!
        table.setGlobalFilter(query)
        assertNarrowingFullParity({
          stateful: table,
          buildFreshOracle: () =>
            constructTable({
              features: gfFeatures,
              data,
              columns,
              getRowId: (r) => r.id,
              globalFilterFn: fnName,
              initialState: cloneState(table.store.state),
            }),
          globalFilterFn: fn,
          label: `narrowing(${fnName}) step=${i} query=${JSON.stringify(query)}`,
        })
      }
    }
  })

  it('falls back to full scan when narrowing query coincides with data, columns, defaultColumn, grouping/remove, globalFilterFn, enableGlobalFilter, getColumnCanGlobalFilter, columnFilters, or prior throw', () => {
    const baseData = makeNarrowingDataset()
    const baseCols: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorFn: (r) => r.name, enableGlobalFilter: true },
      {
        id: 'department',
        accessorFn: (r) => r.department,
        enableGlobalFilter: true,
      },
      { id: 'derived', header: 'Derived', enableGlobalFilter: true },
    ]

    // 1. data swap coinciding with narrowing ('eng' -> 'engin')
    {
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: baseCols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        initialState: { globalFilter: 'eng' },
      })
      table.getFilteredRowModel()

      const swappedData: Array<GfRow> = [
        ...baseData,
        {
          id: 'n-added',
          name: 'Zoe Engineering',
          department: 'Platform',
          code: 999,
          leadingNulls: null,
          allNull: null,
          flag: true,
          metaObj: { nested: '' },
        },
      ]
      table.setOptions((prev) => ({ ...prev, data: swappedData }))
      table.setGlobalFilter('engin')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain(
        'n-added',
      )
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data: swappedData,
            columns: baseCols,
            getRowId: (r) => r.id,
            globalFilterFn: 'includesString',
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: filterFn_includesString,
        label: 'fallback:data-swap',
      })
    }

    // 2. columns accessorFn change coinciding with narrowing ('eng' -> 'engin')
    {
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: baseCols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        initialState: { globalFilter: 'eng' },
      })
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).not.toContain(
        'n5',
      )

      const updatedCols: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
        {
          id: 'name',
          accessorFn: (r) => (r.id === 'n5' ? 'Frank Engineering' : r.name),
          enableGlobalFilter: true,
        },
        {
          id: 'department',
          accessorFn: (r) => r.department,
          enableGlobalFilter: true,
        },
      ]
      table.setOptions((prev) => ({ ...prev, columns: updatedCols }))
      table.setGlobalFilter('engin')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain('n5')
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data: baseData,
            columns: updatedCols,
            getRowId: (r) => r.id,
            globalFilterFn: 'includesString',
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: filterFn_includesString,
        label: 'fallback:columns-change',
      })
    }

    // 3. defaultColumn update coinciding with narrowing ('eng' -> 'engin') while data & columns refs stay identical
    {
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: baseCols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        defaultColumn: { accessorFn: () => 'none' },
        initialState: { globalFilter: 'eng' },
      })
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).not.toContain(
        'n5',
      )

      table.setOptions((prev) => ({
        ...prev,
        defaultColumn: {
          accessorFn: (r) => (r.id === 'n5' ? 'engine-default' : 'none'),
        },
      }))
      table.setGlobalFilter('engin')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain('n5')
    }

    // 4. groupedColumnMode: 'remove' + grouping change coinciding with narrowing ('e' -> 'en')
    {
      const data: Array<GfRow> = [
        {
          id: 'only-dept',
          name: 'Bob',
          department: 'Engineering',
          code: 1,
          leadingNulls: null,
          allNull: null,
          flag: false,
          metaObj: { nested: '' },
        },
        {
          id: 'in-name',
          name: 'Elena',
          department: 'Sales',
          code: 2,
          leadingNulls: null,
          allNull: null,
          flag: false,
          metaObj: { nested: '' },
        },
      ]
      const cols: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
        { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
        { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      ]
      const table = constructTable({
        features: gfFeatures,
        data,
        columns: cols,
        getRowId: (r) => r.id,
        groupedColumnMode: 'remove',
        globalFilterFn: 'includesString',
        initialState: { grouping: ['department'], globalFilter: 'e' },
      })
      // 'department' removed by grouping -> only 'in-name' matches 'e'
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'in-name',
      ])

      // Ungroup restores 'department' while narrowing 'e' -> 'en': 'only-dept' MUST now match!
      table.setGrouping([])
      table.setGlobalFilter('en')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'only-dept',
        'in-name',
      ])
    }

    // 5. globalFilterFn switch (includesStringSensitive -> includesString) coinciding with narrowing ('Eng' -> 'Engi')
    {
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: baseCols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesStringSensitive',
        initialState: { globalFilter: 'Eng' },
      })
      // n6 has lowercase 'grace engineering', so sensitive 'Eng' excludes n6
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).not.toContain(
        'n6',
      )

      // Switch to case-insensitive AND narrow 'Eng' -> 'Engi': n6 MUST now match!
      table.setOptions((prev) => ({
        ...prev,
        globalFilterFn: 'includesString',
      }))
      table.setGlobalFilter('Engi')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain('n6')
    }

    // 6. enableGlobalFilter toggle coinciding with narrowing ('e' -> 'en')
    {
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: baseCols,
        getRowId: (r) => r.id,
        enableGlobalFilter: false,
        globalFilterFn: 'includesString',
        initialState: { globalFilter: 'e' },
      })
      // Global filter disabled -> all rows pass
      expect(table.getFilteredRowModel().rows.length).toBe(baseData.length)

      table.setOptions((prev) => ({ ...prev, enableGlobalFilter: true }))
      table.setGlobalFilter('en')
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data: baseData,
            columns: baseCols,
            getRowId: (r) => r.id,
            enableGlobalFilter: true,
            globalFilterFn: 'includesString',
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: filterFn_includesString,
        label: 'fallback:enableGlobalFilter-toggle',
      })
    }

    // 7. getColumnCanGlobalFilter change coinciding with narrowing ('eng' -> 'engi')
    {
      const data: Array<GfRow> = [
        {
          id: 'dept-only-eng',
          name: 'Bob',
          department: 'Engineering',
          code: 1,
          leadingNulls: null,
          allNull: null,
          flag: false,
          metaObj: { nested: '' },
        },
        {
          id: 'name-eng',
          name: 'Alice Engineering',
          department: 'Sales',
          code: 2,
          leadingNulls: null,
          allNull: null,
          flag: false,
          metaObj: { nested: '' },
        },
      ]
      const cols: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
        { id: 'name', accessorKey: 'name' },
        { id: 'department', accessorKey: 'department' },
      ]
      const table = constructTable({
        features: gfFeatures,
        data,
        columns: cols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        getColumnCanGlobalFilter: (col) => col.id === 'name',
        initialState: { globalFilter: 'eng' },
      })
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'name-eng',
      ])

      // Widen eligible columns while narrowing query 'eng' -> 'engi'
      table.setOptions((prev) => ({
        ...prev,
        getColumnCanGlobalFilter: () => true,
      }))
      table.setGlobalFilter('engi')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'dept-only-eng',
        'name-eng',
      ])
    }

    // 8. Adding and removing columnFilters coinciding with narrowing ('e' -> 'en' -> 'eng' -> 'engi')
    {
      const cols: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
        {
          id: 'name',
          accessorKey: 'name',
          filterFn: 'includesString',
          enableGlobalFilter: true,
        },
        {
          id: 'department',
          accessorKey: 'department',
          filterFn: 'includesString',
          enableGlobalFilter: true,
        },
      ]
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: cols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        initialState: { globalFilter: 'e' },
      })
      table.getFilteredRowModel()

      // Add column filter + narrow 'e' -> 'en'
      table.setColumnFilters([{ id: 'department', value: 'engineering' }])
      table.setGlobalFilter('en')
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data: baseData,
            columns: cols,
            getRowId: (r) => r.id,
            globalFilterFn: 'includesString',
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: filterFn_includesString,
        label: 'fallback:add-colFilter+narrow',
      })

      // Remove column filter + narrow 'en' -> 'eng' (rows previously excluded by dept filter MUST reappear!)
      table.setColumnFilters([])
      table.setGlobalFilter('eng')
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data: baseData,
            columns: cols,
            getRowId: (r) => r.id,
            globalFilterFn: 'includesString',
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: filterFn_includesString,
        label: 'fallback:remove-colFilter+narrow',
      })
    }

    // 9. Recovery after a throwing custom filter coinciding with narrowing
    {
      let shouldThrow = true
      const flakyColFilter: FilterFn<GfFeatures, GfRow> = (row) => {
        if (shouldThrow && row.id === 'n2') {
          throw new Error('flaky-boom')
        }
        return true
      }
      const cols: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
        {
          id: 'name',
          accessorKey: 'name',
          filterFn: flakyColFilter,
          enableGlobalFilter: true,
        },
        { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
      ]
      const table = constructTable({
        features: gfFeatures,
        data: baseData,
        columns: cols,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        initialState: {
          columnFilters: [{ id: 'name', value: 'x' }],
          globalFilter: 'e',
        },
      })

      expect(() => table.getFilteredRowModel()).toThrow('flaky-boom')

      shouldThrow = false
      table.setGlobalFilter('eng')
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data: baseData,
            columns: cols,
            getRowId: (r) => r.id,
            globalFilterFn: 'includesString',
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: filterFn_includesString,
        label: 'fallback:post-throw-narrow',
      })
    }
  })

  it('respects null-byte (\\0) boundary fallback during incremental narrowing ("a" -> "a\\0b")', () => {
    const data: Array<GfRow> = [
      {
        id: 'boundary',
        name: 'a',
        department: 'b',
        code: 1,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'literal',
        name: 'a\0b',
        department: 'clean',
        code: 2,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
      {
        id: 'other-a',
        name: 'alpha',
        department: 'beta',
        code: 3,
        leadingNulls: null,
        allNull: null,
        flag: false,
        metaObj: { nested: '' },
      },
    ]

    const columns: Array<ColumnDef<GfFeatures, GfRow, unknown>> = [
      { id: 'name', accessorKey: 'name', enableGlobalFilter: true },
      { id: 'department', accessorKey: 'department', enableGlobalFilter: true },
    ]

    for (const [fnName, fn] of [
      ['includesString', filterFn_includesString],
      ['includesStringSensitive', filterFn_includesStringSensitive],
    ] as const) {
      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
      })

      // Step 1: 'a' matches all 3 rows
      table.setGlobalFilter('a')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'boundary',
        'literal',
        'other-a',
      ])

      // Step 2: narrow 'a' -> 'a\0b' (superstring of 'a'!) MUST match ONLY 'literal', NEVER 'boundary'
      table.setGlobalFilter('a\0b')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'literal',
      ])
      assertNarrowingFullParity({
        stateful: table,
        buildFreshOracle: () =>
          constructTable({
            features: gfFeatures,
            data,
            columns,
            getRowId: (r) => r.id,
            globalFilterFn: fnName,
            initialState: cloneState(table.store.state),
          }),
        globalFilterFn: fn,
        label: `nullbyte-narrow(${fnName}) "a" -> "a\\0b"`,
      })

      // Step 3: narrow 'a\0' -> 'a\0b', then backspace back to 'a'
      table.setGlobalFilter('a\0')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'literal',
      ])
      table.setGlobalFilter('a\0b')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'literal',
      ])
      table.setGlobalFilter('a')
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'boundary',
        'literal',
        'other-a',
      ])
    }
  })
})

// ---------------------------------------------------------------------------
// 7. PR-2 Red-Team Audit #2: Pre-Populated _valuesCache (_valuesCacheVersion === undefined)
// ---------------------------------------------------------------------------

describe('PR-2 Red-Team Audit #2: pre-populated row._valuesCache with undefined _valuesCacheVersion', () => {
  it('reads pre-populated row._valuesCache instead of stale row.original[plainKey] for both default auto and explicit getColumnCanGlobalFilter', () => {
    interface PrePopRow {
      id: string
      name: string
      tag: string | null
    }

    const data: Array<PrePopRow> = [
      { id: 'g0', name: 'raw-alpha', tag: null },
      { id: 'g1', name: 'raw-needle', tag: null },
      { id: 'g2', name: 'raw-gamma', tag: null },
    ]

    const cacheOverrides: Record<string, { name: string; tag: string | null }> =
      {
        g0: { name: 'cached-zebra', tag: 'secret-needle' },
        g1: { name: 'cached-omega', tag: 'cached-other' },
        g2: { name: 'cached-needle', tag: null },
      }

    const createPrePopulatedCoreRowModel = <
      TFeatures extends TableFeatures,
      TData extends RowData,
    >() => {
      const baseFactory = createCoreRowModel<TFeatures, TData>()
      return (table: Table<TFeatures, TData>) => {
        const getBase = baseFactory(table)
        const patched = new WeakSet<object>()
        return (): RowModel<TFeatures, TData> => {
          const model = getBase()
          if (!patched.has(model)) {
            patched.add(model)
            for (const row of model.flatRows) {
              const override = cacheOverrides[row.id]
              if (override) {
                row._valuesCacheVersion = undefined
                row._valuesCache['name'] = override.name
                row._valuesCache['tag'] = override.tag
              }
            }
          }
          return model
        }
      }
    }

    const prePopFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      coreRowModel: createPrePopulatedCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      filterFns,
    })

    const columns: Array<ColumnDef<typeof prePopFeatures, PrePopRow, unknown>> =
      [
        { id: 'name', accessorKey: 'name' },
        { id: 'tag', accessorKey: 'tag' },
      ]

    // Case A: Default auto getColumnCanGlobalFilter (do NOT call row.getValue() beforehand!)
    const autoTable = constructTable({
      features: prePopFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    autoTable.setGlobalFilter('needle')
    expect(autoTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'g0',
      'g2',
    ])

    autoTable.setGlobalFilter('raw-needle')
    expect(autoTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([])

    autoTable.setGlobalFilter('cached-')
    expect(autoTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'g0',
      'g1',
      'g2',
    ])
    // Incremental narrowing must also match pre-populated _valuesCache
    autoTable.setGlobalFilter('cached-needle')
    expect(autoTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'g2',
    ])

    autoTable.setGlobalFilter('secret-needle')
    expect(autoTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'g0',
    ])

    for (const row of autoTable.getCoreRowModel().flatRows) {
      const override = cacheOverrides[row.id]!
      expect(row.getValue('name')).toBe(override.name)
      expect(row.getValue('tag')).toBe(override.tag)
    }

    // Case B: Explicit getColumnCanGlobalFilter: () => true (fresh table instances so _valuesCacheVersion starts undefined)
    for (const fnName of [
      'includesString',
      'includesStringSensitive',
    ] as const) {
      const explicitTable = constructTable({
        features: prePopFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
        getColumnCanGlobalFilter: () => true,
      })

      explicitTable.setGlobalFilter('needle')
      expect(
        explicitTable.getFilteredRowModel().rows.map((r) => r.id),
        `explicit(${fnName}) needle`,
      ).toEqual(['g0', 'g2'])

      explicitTable.setGlobalFilter('raw-needle')
      expect(
        explicitTable.getFilteredRowModel().rows.map((r) => r.id),
        `explicit(${fnName}) raw-needle`,
      ).toEqual([])

      explicitTable.setGlobalFilter('cached-')
      expect(
        explicitTable.getFilteredRowModel().rows.map((r) => r.id),
        `explicit(${fnName}) cached-`,
      ).toEqual(['g0', 'g1', 'g2'])

      explicitTable.setGlobalFilter('cached-omega')
      expect(
        explicitTable.getFilteredRowModel().rows.map((r) => r.id),
        `explicit(${fnName}) narrow cached-omega`,
      ).toEqual(['g1'])

      explicitTable.setGlobalFilter('NEEDLE')
      expect(
        explicitTable.getFilteredRowModel().rows.map((r) => r.id),
        `explicit(${fnName}) NEEDLE`,
      ).toEqual(fnName === 'includesString' ? ['g0', 'g2'] : [])

      for (const row of explicitTable.getCoreRowModel().flatRows) {
        const override = cacheOverrides[row.id]!
        expect(row.getValue('name')).toBe(override.name)
        expect(row.getValue('tag')).toBe(override.tag)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 8. Surprise Audit #3 Reproducer: Prototype-Inherited row.getValue Override
// ---------------------------------------------------------------------------

describe('PR-2 Surprise Audit #3: prototype-inherited row.getValue override in matchRowGlobalFast', () => {
  it('invokes prototype-inherited row.getValue override (hasOwn === false) on plain accessorKey columns', () => {
    interface SubProtoRow {
      id: string
      name: string
    }

    const data: Array<SubProtoRow> = [
      { id: 'sp0', name: 'raw-zero' },
      { id: 'sp1', name: 'raw-one' },
      { id: 'sp2', name: 'raw-two' },
      { id: 'sp3', name: 'raw-three' },
    ]

    const createSubProtoCoreRowModel = <
      TFeatures extends TableFeatures,
      TData extends RowData,
    >() => {
      const baseFactory = createCoreRowModel<TFeatures, TData>()
      return (table: Table<TFeatures, TData>) => {
        const getBase = baseFactory(table)
        const patched = new WeakSet<object>()
        return (): RowModel<TFeatures, TData> => {
          const model = getBase()
          if (!patched.has(model)) {
            patched.add(model)
            for (const row of model.flatRows) {
              if (row.id === 'sp0' || row.id === 'sp2') {
                const subProto = Object.create(
                  Object.getPrototypeOf(row) as object,
                ) as {
                  getValue: (colId: string) => unknown
                }
                subProto.getValue = (colId: string) =>
                  colId === 'name'
                    ? 'Injected'
                    : (row.original as unknown as Record<string, unknown>)[
                        colId
                      ]
                Object.setPrototypeOf(row, subProto)
              }
            }
          }
          return model
        }
      }
    }

    const subProtoFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      coreRowModel: createSubProtoCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      filterFns,
    })

    const columns: Array<
      ColumnDef<typeof subProtoFeatures, SubProtoRow, unknown>
    > = [{ id: 'name', accessorKey: 'name' }]

    // Verify BOTH default auto getColumnCanGlobalFilter AND explicit () => true
    for (const explicit of [false, true] as const) {
      const table = constructTable({
        features: subProtoFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        ...(explicit ? { getColumnCanGlobalFilter: () => true } : {}),
      })

      // Confirm sp0 & sp2 have NO own 'getValue' property (inherited via custom subProto!)
      const coreRows = table.getCoreRowModel().flatRows
      expect(
        Object.prototype.hasOwnProperty.call(coreRows[0], 'getValue'),
      ).toBe(false)
      expect(
        Object.prototype.hasOwnProperty.call(coreRows[2], 'getValue'),
      ).toBe(false)

      // Progressive search 'inj' -> 'injected' MUST match sp0 & sp2 (2 rows, NOT 0!)
      table.setGlobalFilter('inj')
      expect(
        table.getFilteredRowModel().rows.map((r) => r.id),
        `explicit=${explicit} 'inj'`,
      ).toEqual(['sp0', 'sp2'])

      table.setGlobalFilter('injected')
      expect(
        table.getFilteredRowModel().rows.map((r) => r.id),
        `explicit=${explicit} 'injected'`,
      ).toEqual(['sp0', 'sp2'])

      // Brute-force oracle parity against row.getValue('name')
      const oracleIds = coreRows
        .filter((r) => String(r.getValue('name')).toLowerCase().includes('injected'))
        .map((r) => r.id)
      expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(
        oracleIds,
      )

      // Raw original values on sp0/sp2 must NOT match since getValue returns 'Injected'
      table.setGlobalFilter('raw-zero')
      expect(
        table.getFilteredRowModel().rows.map((r) => r.id),
        `explicit=${explicit} 'raw-zero'`,
      ).toEqual([])
    }
  })
})

// ---------------------------------------------------------------------------
// 9. PR-2b: bounded lowerCache, lazy rowsById & Unicode parity
// ---------------------------------------------------------------------------

describe('PR-2b: bounded lowerCache, lazy rowsById & Unicode parity', () => {
  function computeBruteForceGlobalIds<TData extends RowData & { id: string }>(
    rows: ReadonlyArray<TData>,
    accessors: ReadonlyArray<(row: TData) => unknown>,
    query: string,
    caseSensitive: boolean,
  ): Array<string> {
    if (query === '') {
      return rows.map((r) => r.id)
    }
    const needle = caseSensitive ? query : query.toLowerCase()
    const matchedIds: Array<string> = []
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!
      for (let c = 0; c < accessors.length; c++) {
        const raw = accessors[c]!(row)
        if (raw == null) continue
        const text = caseSensitive ? String(raw) : String(raw).toLowerCase()
        if (text.includes(needle)) {
          matchedIds.push(row.id)
          break
        }
      }
    }
    return matchedIds
  }

  function assertFilteredRowModelMatchesIds<
    TData extends RowData & { id: string },
  >(
    table: Table<GfFeatures, TData>,
    expectedIds: ReadonlyArray<string>,
    label: string,
  ): void {
    const filtered = table.getFilteredRowModel()
    expect(filtered.rows.map((r) => r.id), `${label}: rows`).toEqual(
      expectedIds,
    )
    expect(filtered.flatRows.map((r) => r.id), `${label}: flatRows`).toEqual(
      expectedIds,
    )
    expect(
      Object.keys(filtered.rowsById).sort(),
      `${label}: rowsById keys`,
    ).toEqual([...expectedIds].sort())
    for (const row of filtered.flatRows) {
      expect(
        Object.prototype.hasOwnProperty.call(filtered.rowsById, row.id),
        `${label}: rowsById hasOwn(${row.id})`,
      ).toBe(true)
      expect(filtered.rowsById[row.id], `${label}: rowsById[${row.id}]`).toBe(
        row,
      )
    }
  }

  function captureLowerCacheMaps<TResult>(run: () => TResult): {
    result: TResult
    maps: Array<Map<string, boolean>>
    setCalls: number
  } {
    const origCreate = Object.create
    const tracked = new Map<object, Map<string, boolean>>()
    let setCalls = 0
    Object.create = function (
      proto: object | null,
      propertiesObject?: PropertyDescriptorMap & ThisType<unknown>,
    ): unknown {
      const obj = (
        arguments.length >= 2
          ? origCreate(proto, propertiesObject!)
          : origCreate(proto)
      ) as Record<PropertyKey, unknown>
      if (proto !== null) return obj
      let mirror: Map<string, boolean> | undefined
      return new Proxy(obj, {
        set(target, prop, value, receiver) {
          if (
            typeof prop === 'string' &&
            prop !== '__global__' &&
            typeof value === 'boolean'
          ) {
            if (!mirror) {
              mirror = new Map<string, boolean>()
              tracked.set(target, mirror)
            }
            mirror.set(prop, value)
            setCalls++
          }
          return Reflect.set(target, prop, value, receiver)
        },
      })
    } as typeof Object.create
    try {
      const result = run()
      return { result, maps: Array.from(tracked.values()), setCalls }
    } finally {
      Object.create = origCreate
    }
  }

  it('enforces bounded per-column match cache hard cap + saturation and invalidates cleanly on data, columns, and defaultColumn mutations', () => {
    interface CacheRow {
      id: string
      dept: string
      note: string
      altDept: string
      altNote: string
      extraA: string
      extraB: string
    }

    const nonADepts = ['OpsCore', 'DevSec', 'CloudNet'] as const
    const nonAAltDepts = ['CoreOps', 'SecOps', 'NetOps'] as const

    const buildRows = (version: 1 | 2): Array<CacheRow> => {
      const rows: Array<CacheRow> = []
      for (let i = 0; i < 2700; i++) {
        let dept: string
        let note: string
        if (version === 1) {
          if (i % 10 === 0) {
            dept = 'AlphaOps'
          } else if (i % 10 === 1) {
            dept = 'AlloyHub'
          } else {
            dept = nonADepts[i % 3]!
          }

          if (i % 8 === 0) {
            note = `Note-AlPhA-${i}`
          } else if (i % 8 === 1) {
            note = `Note-AlTeR-${i}`
          } else if (i % 8 === 2) {
            note = `Note-ApEx-${i}`
          } else {
            note = `Note-Item-${i}`
          }
        } else {
          // Version 2 flips low-cardinality dept & high-cardinality note values
          // both below and above the 256 lowerCache saturation cap.
          if (i % 10 === 2) {
            dept = 'AlPhA-V2'
          } else if (i % 10 === 3) {
            dept = 'AlloyV2'
          } else {
            dept = nonADepts[(i + 1) % 3]!
          }

          if (i % 8 === 3) {
            note = `NoteV2-AlPhA-${i}`
          } else if (i % 8 === 4) {
            note = `NoteV2-AlTeR-${i}`
          } else if (i % 8 === 5) {
            note = `NoteV2-ApEx-${i}`
          } else {
            note = `NoteV2-Item-${i}`
          }
        }

        const altDept =
          i % 10 === 4
            ? 'AlphaAlt'
            : i % 10 === 5
              ? 'AlloyAlt'
              : nonAAltDepts[i % 3]!

        const altNote =
          i % 9 === 0
            ? `Sub-AlPhA-${i}`
            : i % 9 === 1
              ? `Sub-AlLoY-${i}`
              : i % 9 === 2
                ? `Sub-OmEgA-${i}`
                : `Sub-Entry-${i}`

        const extraA = i % 50 === 7 ? 'DefOne-AlphaTag' : 'DefOne-Idle'
        const extraB =
          i % 50 === 19 ? `DefTwo-AlPhA-Row-${i}` : 'DefTwo-Idle'

        rows.push({
          id: `r${i}`,
          dept,
          note,
          altDept,
          altNote,
          extraA,
          extraB,
        })
      }
      return rows
    }

    const assertMatchesFreshOracle = (
      stateful: Table<GfFeatures, CacheRow>,
      label: string,
    ): void => {
      const oracle = constructTable({
        features: gfFeatures,
        data: stateful.options.data,
        columns: stateful.options.columns,
        defaultColumn: stateful.options.defaultColumn,
        getRowId: (r) => r.id,
        globalFilterFn: 'includesString',
        initialState: cloneState(stateful.store.state),
      })
      const sFiltered = stateful.getFilteredRowModel()
      const oFiltered = oracle.getFilteredRowModel()
      expect(
        sFiltered.rows.map((r) => r.id),
        `${label}: fresh oracle rows`,
      ).toEqual(oFiltered.rows.map((r) => r.id))
      expect(
        Object.keys(sFiltered.rowsById).sort(),
        `${label}: fresh oracle rowsById keys`,
      ).toEqual(Object.keys(oFiltered.rowsById).sort())
    }

    const data1 = buildRows(1)
    // Guarantee cardinality profile: 5 distinct dept values (hits matchCache),
    // 2700 unique mixed-case note strings (> 2048 cap), and 2160 rows missing 'a'
    // in dept so note's matchCache is forced to saturate beyond 2048 entries.
    expect(new Set(data1.map((r) => r.dept)).size).toBe(5)
    expect(new Set(data1.map((r) => r.note)).size).toBe(2700)
    expect(
      data1.filter((r) => !r.dept.toLowerCase().includes('a')).length,
    ).toBe(2160)

    const cols1: Array<ColumnDef<GfFeatures, CacheRow, unknown>> = [
      { id: 'dept', accessorKey: 'dept', enableGlobalFilter: true },
      { id: 'note', accessorKey: 'note', enableGlobalFilter: true },
      { id: 'derived', header: 'Derived', enableGlobalFilter: true },
    ]

    const table = constructTable({
      features: gfFeatures,
      data: data1,
      columns: cols1,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      defaultColumn: { accessorKey: 'extraA' },
    })

    // Warm core model & leaf columns before observing matchCache Maps
    table.getCoreRowModel()
    table.getAllLeafColumns()

    const accessors1: ReadonlyArray<(row: CacheRow) => unknown> = [
      (r) => r.dept,
      (r) => r.note,
      (r) => r.extraA,
    ]

    // 1. Monotonic typing ('a' -> 'al' -> 'alpha'): verify early 64-entry saturation on 0-hit high-card column
    table.setGlobalFilter('a')
    const v1StepA = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(v1StepA.maps.length).toBe(3)
    expect(v1StepA.maps.every((m) => m.size <= 2048)).toBe(true)
    expect(v1StepA.maps.map((m) => m.size).sort((a, b) => a - b)).toEqual([
      2, 5, 64,
    ])
    expect(v1StepA.setCalls).toBe(71)
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data1, accessors1, 'a', false),
      'v1 query=a',
    )

    // Narrowing 'a' -> 'al' -> 'alpha' scans only narrowed candidates with fresh bounded ephemeral caches
    table.setGlobalFilter('al')
    const v1StepAl = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(v1StepAl.maps.every((m) => m.size <= 2048)).toBe(true)
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data1, accessors1, 'al', false),
      'v1 query=al',
    )

    table.setGlobalFilter('alpha')
    const v1StepAlpha = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(v1StepAlpha.maps.every((m) => m.size <= 2048)).toBe(true)
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data1, accessors1, 'alpha', false),
      'v1 query=alpha',
    )
    assertMatchesFreshOracle(table, 'v1 query=alpha')

    // Backspace & re-narrow parity across saturated cache
    for (const query of ['al', 'a', 'alpha']) {
      table.setGlobalFilter(query)
      assertFilteredRowModelMatchesIds(
        table,
        computeBruteForceGlobalIds(data1, accessors1, query, false),
        `v1 replay query=${query}`,
      )
    }
    // Rows well past the 2048 matchCache cap whose ONLY match is mixed-case `note` MUST match
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain('r2600')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain('r2688')

    const v1MapSet = new Set(v1StepA.maps)

    // 2. Replace `data` with modified low- and high-cardinality values -> immediate exact results & fresh bounded caches
    const data2 = buildRows(2)
    expect(new Set(data2.map((r) => r.dept)).size).toBe(5)
    expect(new Set(data2.map((r) => r.note)).size).toBe(2700)

    table.setOptions((prev) => ({ ...prev, data: data2 }))
    const v2Swap = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(v2Swap.maps.length).toBe(3)
    expect(v2Swap.maps.every((m) => !v1MapSet.has(m))).toBe(true)
    expect(v2Swap.maps.every((m) => m.size <= 2048)).toBe(true)
    expect(v2Swap.maps.map((m) => m.size).sort((a, b) => a - b)).toEqual([
      2, 5, 64,
    ])
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data2, accessors1, 'alpha', false),
      'v2 immediate active alpha',
    )
    assertMatchesFreshOracle(table, 'v2 immediate active alpha')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).not.toContain(
      'r2600',
    )
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toContain('r2603')

    for (const query of ['a', 'al', 'alpha']) {
      table.setGlobalFilter(query)
      assertFilteredRowModelMatchesIds(
        table,
        computeBruteForceGlobalIds(data2, accessors1, query, false),
        `v2 query=${query}`,
      )
    }

    const v2MapSet = new Set(v2Swap.maps)

    // 3. Replace ONLY `columns` (keep exact same `data` ref, swap accessorKey & accessorFn)
    const cols2: Array<ColumnDef<GfFeatures, CacheRow, unknown>> = [
      { id: 'dept', accessorKey: 'altDept', enableGlobalFilter: true },
      { id: 'note', accessorFn: (r) => r.altNote, enableGlobalFilter: true },
      { id: 'derived', header: 'Derived', enableGlobalFilter: true },
    ]
    const accessors2: ReadonlyArray<(row: CacheRow) => unknown> = [
      (r) => r.altDept,
      (r) => r.altNote,
      (r) => r.extraA,
    ]

    table.setOptions((prev) => ({ ...prev, columns: cols2 }))
    expect(table.options.data).toBe(data2)
    const colsSwap = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(colsSwap.maps.length).toBe(3)
    expect(colsSwap.maps.every((m) => !v2MapSet.has(m))).toBe(true)
    expect(colsSwap.maps.every((m) => m.size <= 2048)).toBe(true)
    expect(colsSwap.maps.map((m) => m.size).sort((a, b) => a - b)).toEqual([
      2, 5, 64,
    ])
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data2, accessors2, 'alpha', false),
      'cols-swap immediate active alpha',
    )
    assertMatchesFreshOracle(table, 'cols-swap immediate active alpha')
    for (const query of ['a', 'al', 'alpha', 'omega']) {
      table.setGlobalFilter(query)
      assertFilteredRowModelMatchesIds(
        table,
        computeBruteForceGlobalIds(data2, accessors2, query, false),
        `cols-swap query=${query}`,
      )
    }

    const colsSwapMapSet = new Set(colsSwap.maps)

    // 4. Replace ONLY `defaultColumn` (keep exact same `data` & `columns` refs)
    table.setGlobalFilter('alpha')
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data2, accessors2, 'alpha', false),
      'pre-defaultColumn alpha',
    )

    // 4a. Swap defaultColumn accessorKey: extraA -> extraB (immediate active query)
    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { accessorKey: 'extraB' },
    }))
    expect(table.options.data).toBe(data2)
    expect(table.options.columns).toBe(cols2)

    const defKeySwap = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(defKeySwap.maps.length).toBe(3)
    expect(defKeySwap.maps.every((m) => !colsSwapMapSet.has(m))).toBe(true)
    expect(defKeySwap.maps.every((m) => m.size <= 2048)).toBe(true)
    expect(Math.max(...defKeySwap.maps.map((m) => m.size))).toBe(64)

    const accessors3: ReadonlyArray<(row: CacheRow) => unknown> = [
      (r) => r.altDept,
      (r) => r.altNote,
      (r) => r.extraB,
    ]
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data2, accessors3, 'alpha', false),
      'defaultColumn-key immediate active alpha',
    )
    assertMatchesFreshOracle(table, 'defaultColumn-key immediate active alpha')
    for (const query of ['alphatag', 'alpha-row', 'al']) {
      table.setGlobalFilter(query)
      assertFilteredRowModelMatchesIds(
        table,
        computeBruteForceGlobalIds(data2, accessors3, query, false),
        `defaultColumn-key query=${query}`,
      )
    }

    const defKeySwapMapSet = new Set(defKeySwap.maps)

    // 4b. Swap defaultColumn to accessorFn coinciding with narrowing ('al' -> 'alpha')
    // while keeping exact same `data` & `columns` refs. Note: constructColumn resolves
    // defaultColumn.accessorFn ahead of columnDef.accessorKey, so col 0 ('dept') &
    // col 2 ('derived') both evaluate defaultAccessorFn while col 1 keeps its own accessorFn.
    const defaultAccessorFn = (row: CacheRow): string =>
      row.id === 'r371' ? 'DefaultFn-AlPhAZ' : 'DefaultFn-None'
    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { accessorFn: defaultAccessorFn },
    }))
    table.setGlobalFilter('alpha')
    expect(table.options.data).toBe(data2)
    expect(table.options.columns).toBe(cols2)

    const defFnSwap = captureLowerCacheMaps(() => table.getFilteredRowModel())
    expect(defFnSwap.maps.length).toBe(3)
    expect(defFnSwap.maps.every((m) => !defKeySwapMapSet.has(m))).toBe(true)
    expect(defFnSwap.maps.every((m) => m.size <= 2048)).toBe(true)
    expect(Math.max(...defFnSwap.maps.map((m) => m.size))).toBe(64)

    const accessors4: ReadonlyArray<(row: CacheRow) => unknown> = [
      defaultAccessorFn,
      (r) => r.altNote,
      defaultAccessorFn,
    ]
    assertFilteredRowModelMatchesIds(
      table,
      computeBruteForceGlobalIds(data2, accessors4, 'alpha', false),
      'defaultColumn-fn narrowing alpha',
    )
    assertMatchesFreshOracle(table, 'defaultColumn-fn narrowing alpha')
    table.setGlobalFilter('alphaz')
    assertFilteredRowModelMatchesIds(
      table,
      ['r371'],
      'defaultColumn-fn query=alphaz',
    )
    assertMatchesFreshOracle(table, 'defaultColumn-fn query=alphaz')
  })

  it('enforces lazy rowsById contract and prototype-key safety across allMatched -> narrowed -> empty -> backspace -> clear', () => {
    interface LazyRowsRow {
      id: string
      label: string
    }

    const data: Array<LazyRowsRow> = [
      { id: '__proto__', label: 'Alpha Proto [A1]' },
      { id: 'toString', label: 'Apex ToString [A1]' },
      { id: 'constructor', label: 'Alloy Constructor [A1]' },
      { id: 'valueOf', label: 'Amber Item [A1]' },
      { id: 'row-1', label: 'Alpine One [A1]' },
      { id: 'row-2', label: 'Acorn Two [A1]' },
      { id: 'row-3', label: 'Atlas Three [A1]' },
      { id: 'row-4', label: 'Alchemy Four [A1]' },
    ]
    const allIds = data.map((r) => r.id)
    const partialIds = ['__proto__', 'constructor', 'row-1', 'row-4']
    const narrowedFurtherIds = ['__proto__', 'row-1']

    const columns: Array<ColumnDef<GfFeatures, LazyRowsRow, unknown>> = [
      { id: 'label', accessorKey: 'label', enableGlobalFilter: true },
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    const core = table.getCoreRowModel()

    // Step 1: globalFilter = 'a' matches 100% of rows (allMatched)
    table.setGlobalFilter('a')
    const filteredAll = table.getFilteredRowModel()
    expect(filteredAll.rows.map((r) => r.id)).toEqual(allIds)
    expect(filteredAll.flatRows.map((r) => r.id)).toEqual(allIds)
    expect(filteredAll.rows).not.toBe(core.rows)
    expect(filteredAll.flatRows).not.toBe(core.flatRows)
    expect(
      typeof Object.getOwnPropertyDescriptor(filteredAll, 'rowsById')?.get,
    ).toBe('function')
    expect(filteredAll.rowsById).toBe(core.rowsById)
    expect(
      Object.prototype.hasOwnProperty.call(filteredAll.rowsById, '__proto__'),
    ).toBe(true)
    for (const row of core.flatRows) {
      expect(
        Object.prototype.hasOwnProperty.call(filteredAll.rowsById, row.id),
      ).toBe(true)
      expect(filteredAll.rowsById[row.id]).toBe(row)
    }

    // Step 2: globalFilter = 'al' partial match narrowed from allMatched (row 0 passes, row 1 fails)
    table.setGlobalFilter('al')
    const filteredPartial = table.getFilteredRowModel()
    expect(filteredPartial.rows.map((r) => r.id)).toEqual(partialIds)
    expect(filteredPartial.flatRows.map((r) => r.id)).toEqual(partialIds)
    expect(filteredPartial.rows).not.toBe(filteredPartial.flatRows)

    // Object.keys on rowModel itself MUST include 'rowsById' WITHOUT triggering the lazy getter
    expect(Object.keys(filteredPartial)).toContain('rowsById')

    // Assert rowsById is a lazy getter BEFORE reading filteredPartial.rowsById
    const descBefore = Object.getOwnPropertyDescriptor(
      filteredPartial,
      'rowsById',
    )
    expect(typeof descBefore?.get).toBe('function')
    expect(descBefore?.enumerable).toBe(true)
    expect(descBefore?.configurable).toBe(true)

    // Materialize rowsById and verify memoized own-property replacement & full contract
    const partialRowsById = filteredPartial.rowsById
    expect(filteredPartial.rowsById).toBe(partialRowsById)
    const descAfter = Object.getOwnPropertyDescriptor(
      filteredPartial,
      'rowsById',
    )
    expect(descAfter?.get).toBeUndefined()
    expect(descAfter?.value).toBe(partialRowsById)
    expect(Object.getPrototypeOf(partialRowsById)).toBeNull()

    // Object.keys parity
    expect(Object.keys(partialRowsById).sort()).toEqual([...partialIds].sort())

    // Spread `{ ...filtered.rowsById }` parity including prototype-named own keys
    const spreadPartial = { ...partialRowsById }
    expect(Object.keys(spreadPartial).sort()).toEqual([...partialIds].sort())
    for (const id of partialIds) {
      const expectedRow = core.rowsById[id]
      expect(expectedRow).toBeDefined()
      expect(Object.prototype.hasOwnProperty.call(spreadPartial, id)).toBe(true)
      expect(spreadPartial[id]).toBe(expectedRow)
    }
    for (const missedId of ['toString', 'valueOf', 'row-2', 'row-3']) {
      expect(
        Object.prototype.hasOwnProperty.call(spreadPartial, missedId),
      ).toBe(false)
    }

    // Hit lookups & strict row identity
    for (const row of filteredPartial.flatRows) {
      expect(
        Object.prototype.hasOwnProperty.call(partialRowsById, row.id),
      ).toBe(true)
      expect(partialRowsById[row.id]).toBe(row)
    }
    expect(core.rowsById['__proto__']).toBeDefined()
    expect(partialRowsById['__proto__']).toBe(core.rowsById['__proto__'])
    expect(core.rowsById['constructor']).toBeDefined()
    expect(partialRowsById['constructor']).toBe(core.rowsById['constructor'])

    // Miss lookups (including prototype property names) MUST return undefined
    expect(partialRowsById['toString']).toBeUndefined()
    expect(partialRowsById['valueOf']).toBeUndefined()
    expect(partialRowsById['hasOwnProperty']).toBeUndefined()
    expect(partialRowsById['row-2']).toBeUndefined()
    expect(partialRowsById['row-3']).toBeUndefined()
    expect(partialRowsById['nonexistent']).toBeUndefined()

    // Narrow further ('al' -> 'alp') to verify partial -> narrower partial lazy transition
    table.setGlobalFilter('alp')
    const filteredNarrower = table.getFilteredRowModel()
    expect(
      typeof Object.getOwnPropertyDescriptor(filteredNarrower, 'rowsById')?.get,
    ).toBe('function')
    assertFilteredRowModelMatchesIds(
      table,
      narrowedFurtherIds,
      'narrowed alp',
    )
    expect(filteredNarrower.rowsById['constructor']).toBeUndefined()

    // Step 3a: 'zzz' empty match (full-scan empty)
    table.setGlobalFilter('zzz')
    const filteredEmpty = table.getFilteredRowModel()
    expect(filteredEmpty.rows).toEqual([])
    expect(filteredEmpty.flatRows).toEqual([])
    expect(Object.keys(filteredEmpty.rowsById)).toEqual([])
    expect(Object.getPrototypeOf(filteredEmpty.rowsById)).toBeNull()
    expect(filteredEmpty.rowsById['__proto__']).toBeUndefined()
    expect(filteredEmpty.rowsById['toString']).toBeUndefined()
    expect(filteredEmpty.rowsById['constructor']).toBeUndefined()
    expect(filteredEmpty.rowsById['valueOf']).toBeUndefined()
    expect(filteredEmpty.rowsById['row-1']).toBeUndefined()

    // Step 3b: 'al' backspace (full-scan partial match -> lazy rowsById)
    table.setGlobalFilter('al')
    const filteredBackspaced = table.getFilteredRowModel()
    expect(
      typeof Object.getOwnPropertyDescriptor(filteredBackspaced, 'rowsById')
        ?.get,
    ).toBe('function')
    assertFilteredRowModelMatchesIds(table, partialIds, 'backspace al')
    expect(filteredBackspaced.rowsById['toString']).toBeUndefined()
    expect(filteredBackspaced.rowsById['valueOf']).toBeUndefined()

    // Step 3c: '' clear -> exact parity with core row model
    table.setGlobalFilter('')
    const filteredCleared = table.getFilteredRowModel()
    expect(filteredCleared.rows.map((r) => r.id)).toEqual(allIds)
    expect(filteredCleared.flatRows.map((r) => r.id)).toEqual(allIds)
    expect(filteredCleared.rowsById).toBe(core.rowsById)
    for (const row of core.flatRows) {
      expect(
        Object.prototype.hasOwnProperty.call(filteredCleared.rowsById, row.id),
      ).toBe(true)
      expect(filteredCleared.rowsById[row.id]).toBe(row)
    }

    // Step 4: Remaining allMatched narrowing branches:
    // 4a. allMatched ('a') -> allMatched ('a1') -> empty via narrowing ('a1z')
    table.setGlobalFilter('a')
    expect(table.getFilteredRowModel().rowsById).toBe(core.rowsById)

    table.setGlobalFilter('a1')
    const filteredStillAll = table.getFilteredRowModel()
    expect(filteredStillAll.rows.map((r) => r.id)).toEqual(allIds)
    expect(filteredStillAll.rowsById).toBe(core.rowsById)

    table.setGlobalFilter('a1z')
    const filteredNarrowEmpty = table.getFilteredRowModel()
    expect(filteredNarrowEmpty.rows).toEqual([])
    expect(filteredNarrowEmpty.flatRows).toEqual([])
    expect(Object.keys(filteredNarrowEmpty.rowsById)).toEqual([])
    expect(filteredNarrowEmpty.rowsById['__proto__']).toBeUndefined()

    // 4b. allMatched ('a') -> partial where row 0 ('__proto__') FAILS ('ap' -> ['toString'])
    // plus verifying `{ ...rowModel }` materializes lazy rowsById cleanly
    table.setGlobalFilter('a')
    expect(table.getFilteredRowModel().rowsById).toBe(core.rowsById)

    table.setGlobalFilter('ap')
    const filteredRow0Miss = table.getFilteredRowModel()
    expect(filteredRow0Miss.rows.map((r) => r.id)).toEqual(['toString'])
    expect(
      typeof Object.getOwnPropertyDescriptor(filteredRow0Miss, 'rowsById')?.get,
    ).toBe('function')
    const spreadRowModel = { ...filteredRow0Miss }
    expect(Object.keys(spreadRowModel.rowsById)).toEqual(['toString'])
    expect(spreadRowModel.rowsById['toString']).toBe(core.rowsById['toString'])
    expect(spreadRowModel.rowsById['__proto__']).toBeUndefined()

    // 4c. Narrowing from an unmaterialized lazy partial match ('a' -> 'al' [unread] -> 'alp')
    // must keep prior snapshot's lazy rowsById isolated to its own rows.
    table.setGlobalFilter('a')
    expect(table.getFilteredRowModel().rows.length).toBe(data.length)
    table.setGlobalFilter('al')
    const unreadPartial = table.getFilteredRowModel()
    expect(
      typeof Object.getOwnPropertyDescriptor(unreadPartial, 'rowsById')?.get,
    ).toBe('function')
    expect(unreadPartial.rows.map((r) => r.id)).toEqual(partialIds)
    table.setGlobalFilter('alp')
    assertFilteredRowModelMatchesIds(
      table,
      narrowedFurtherIds,
      'unmaterialized narrow alp',
    )
    expect(Object.keys(unreadPartial.rowsById).sort()).toEqual(
      [...partialIds].sort(),
    )
    expect(unreadPartial.rowsById['constructor']).toBe(
      core.rowsById['constructor'],
    )
  })

  it('maintains bit-for-bit Unicode parity across Chinese, accented Latin, Turkish dotted/dotless I, and emoji surrogates for includesString and includesStringSensitive', () => {
    interface UnicodeRow {
      id: string
      title: string
      region: string
    }

    // Includes repeated `region` values ('北京工程', 'Straße 42', '🚀Space', 'İstanbul')
    // so both lowerCache misses and lowerCache hits are exercised on Unicode strings,
    // plus uppercase-only 'Ñ' (u6) and uppercase 'ẞ' (u15) to verify data-side case folding.
    const data: Array<UnicodeRow> = [
      { id: 'u0', title: '中文测试 Alpha', region: '北京工程' },
      { id: 'u1', title: '北京工程 Team', region: '上海研发' },
      { id: 'u2', title: 'Éric Dupont', region: '北京工程' },
      { id: 'u3', title: 'élan vital', region: 'Montréal' },
      { id: 'u4', title: 'ÜBER Systems', region: 'München' },
      { id: 'u5', title: 'über alles', region: 'Straße 42' },
      { id: 'u6', title: 'ESPAÑA Norte', region: 'Málaga' },
      { id: 'u7', title: 'Español ñandú', region: 'ESPAÑA' },
      { id: 'u8', title: 'İstanbul Hub', region: 'Türkiye' },
      { id: 'u9', title: 'istanbul west', region: 'Anatolia' },
      { id: 'u10', title: 'IĞDIR Station', region: 'East' },
      { id: 'u11', title: 'ığdır valley', region: 'South' },
      { id: 'u12', title: '🚀Rocket Launch', region: '🚀Space' },
      { id: 'u13', title: '🚀rocket booster', region: '🚀Space' },
      { id: 'u14', title: 'Große Straße', region: 'Straße 42' },
      { id: 'u15', title: 'GROẞE WELT', region: 'İstanbul' },
      { id: 'u16', title: 'Bosporus Ops', region: 'İstanbul' },
    ]

    const columns: Array<ColumnDef<GfFeatures, UnicodeRow, unknown>> = [
      { id: 'title', accessorKey: 'title', enableGlobalFilter: true },
      { id: 'region', accessorKey: 'region', enableGlobalFilter: true },
    ]

    const accessors: ReadonlyArray<(row: UnicodeRow) => unknown> = [
      (r) => r.title,
      (r) => r.region,
    ]

    const queries: ReadonlyArray<string> = [
      // Chinese monotonic typing + backspace
      '中',
      '中文',
      '中文测',
      '中文测试',
      '中文',
      '北',
      '北京',
      '北京工',
      '北京工程',
      // Accented Latin (É/é, Ü/ü, ß/ẞ, ñ/Ñ) monotonic + bidirectional case flips
      'é',
      'ér',
      'éri',
      'éric',
      'É',
      'Ér',
      'Éric',
      'ÉLAN',
      'é',
      'él',
      'élan',
      'ü',
      'üb',
      'übe',
      'über',
      'Ü',
      'ÜB',
      'ÜBER',
      'ß',
      'straß',
      'straße',
      'Straße',
      'ẞ',
      'ñ',
      'Ñ',
      'españ',
      'españa',
      // Turkish dotted/dotless I (İ -> 'i\u0307', ı stays 'ı', I -> 'i')
      'i',
      'is',
      'ist',
      'ista',
      'istanbul',
      'İ',
      'İs',
      'İst',
      'İstan',
      'İstanbul',
      'i\u0307stanbul',
      'I',
      'IĞ',
      'IĞD',
      'IĞDIR',
      'iğ',
      'iğdir',
      'ı',
      'ığ',
      'ığd',
      'ığdır',
      // Emoji / UTF-16 surrogate pairs monotonic + case flips
      '🚀',
      '🚀r',
      '🚀ro',
      '🚀rock',
      '🚀rocket',
      '🚀',
      '🚀R',
      '🚀Rock',
      '🚀Rocket',
      '🚀s',
      '🚀space',
      '🚀Space',
      // No-match & clear
      '不存在',
      '',
    ]

    for (const [fnName, caseSensitive] of [
      ['includesString', false],
      ['includesStringSensitive', true],
    ] as const) {
      const table = constructTable({
        features: gfFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        globalFilterFn: fnName,
      })

      for (let i = 0; i < queries.length; i++) {
        const query = queries[i]!
        table.setGlobalFilter(query)

        const expectedIds = computeBruteForceGlobalIds(
          data,
          accessors,
          query,
          caseSensitive,
        )
        assertFilteredRowModelMatchesIds(
          table,
          expectedIds,
          `unicode(${fnName}) step=${i} query=${JSON.stringify(query)}`,
        )

        const oracle = constructTable({
          features: gfFeatures,
          data,
          columns,
          getRowId: (r) => r.id,
          globalFilterFn: fnName,
          initialState: cloneState(table.store.state),
        })
        expect(
          table.getFilteredRowModel().rows.map((r) => r.id),
          `unicode(${fnName}) fresh-oracle step=${i} query=${JSON.stringify(query)}`,
        ).toEqual(oracle.getFilteredRowModel().rows.map((r) => r.id))
      }

      // Explicit non-tautological assertions for key Unicode case-folding rules
      const runQueryIds = (q: string): Array<string> => {
        table.setGlobalFilter(q)
        return table.getFilteredRowModel().rows.map((r) => r.id)
      }

      expect(runQueryIds('中文测试')).toEqual(['u0'])
      expect(runQueryIds('北京工程')).toEqual(['u0', 'u1', 'u2'])
      expect(runQueryIds('Éric')).toEqual(['u2'])
      expect(runQueryIds('éric')).toEqual(caseSensitive ? [] : ['u2'])
      expect(runQueryIds('ÉLAN')).toEqual(caseSensitive ? [] : ['u3'])
      expect(runQueryIds('ÜBER')).toEqual(caseSensitive ? ['u4'] : ['u4', 'u5'])
      expect(runQueryIds('über')).toEqual(caseSensitive ? ['u5'] : ['u4', 'u5'])
      expect(runQueryIds('Straße')).toEqual(['u5', 'u14'])
      expect(runQueryIds('ß')).toEqual(
        caseSensitive ? ['u5', 'u14'] : ['u5', 'u14', 'u15'],
      )
      expect(runQueryIds('ẞ')).toEqual(
        caseSensitive ? ['u15'] : ['u5', 'u14', 'u15'],
      )
      expect(runQueryIds('ñ')).toEqual(caseSensitive ? ['u7'] : ['u6', 'u7'])
      expect(runQueryIds('españa')).toEqual(caseSensitive ? [] : ['u6', 'u7'])
      expect(runQueryIds('İstanbul')).toEqual(['u8', 'u15', 'u16'])
      expect(runQueryIds('istanbul')).toEqual(['u9'])
      expect(runQueryIds('i\u0307stanbul')).toEqual(
        caseSensitive ? [] : ['u8', 'u15', 'u16'],
      )
      expect(runQueryIds('IĞDIR')).toEqual(['u10'])
      expect(runQueryIds('iğdir')).toEqual(caseSensitive ? [] : ['u10'])
      expect(runQueryIds('ığdır')).toEqual(['u11'])
      expect(runQueryIds('ı')).toEqual(['u11'])
      expect(runQueryIds('🚀Rocket')).toEqual(
        caseSensitive ? ['u12'] : ['u12', 'u13'],
      )
      expect(runQueryIds('🚀rocket')).toEqual(
        caseSensitive ? ['u13'] : ['u12', 'u13'],
      )
      expect(runQueryIds('🚀space')).toEqual(
        caseSensitive ? [] : ['u12', 'u13'],
      )

      // Monotonic Turkish 'i' -> 'is' narrowing: 'İstanbul' matches 'i' under
      // includesString ('i\u0307stanbul') and must drop cleanly on 'is', while
      // dotless 'ığdır' (u11) must stay excluded from both 'i' and 'I'.
      if (!caseSensitive) {
        const iMatches = runQueryIds('i')
        expect(iMatches).toContain('u8')
        expect(iMatches).toContain('u9')
        expect(iMatches).toContain('u15')
        expect(iMatches).toContain('u16')
        expect(iMatches).not.toContain('u11')
        expect(runQueryIds('is')).toEqual(['u9'])
        expect(runQueryIds('I')).not.toContain('u11')
      }
    }
  })

  it('handles prototype-named strings and mixed non-string values cleanly alongside combined columnFilters + allMatched globalFilter', () => {
    interface ProtoCellRow {
      id: string
      group: string
      token: string
      misc: unknown
    }

    const data: Array<ProtoCellRow> = [
      { id: 'p0', group: 'KeepA', token: '__proto__', misc: 42 },
      { id: 'p1', group: 'KeepA', token: 'ToString', misc: NaN },
      { id: 'p2', group: 'KeepA', token: 'Constructor', misc: Infinity },
      { id: 'p3', group: 'DropA', token: 'ValueOf', misc: Symbol('SymCase') },
      { id: 'p4', group: 'DropA', token: 'HasOwnProperty', misc: 1e21 },
      { id: 'p5', group: 'DropA', token: 'ToString', misc: -0 },
    ]

    const columns: Array<ColumnDef<GfFeatures, ProtoCellRow, unknown>> = [
      {
        id: 'group',
        accessorKey: 'group',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'token',
        accessorKey: 'token',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'misc',
        accessorKey: 'misc',
        enableGlobalFilter: true,
      },
    ]

    const accessors: ReadonlyArray<(row: ProtoCellRow) => unknown> = [
      (r) => r.group,
      (r) => r.token,
      (r) => r.misc,
    ]

    const table = constructTable({
      features: gfFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    // 1. Prototype-named strings in lowerCache + non-string values (finite numbers, NaN, Infinity, Symbol)
    for (const query of [
      '__proto__',
      'tostring',
      'constructor',
      'valueof',
      'hasownproperty',
      'proto',
      'str',
      'nan',
      'infinity',
      'symcase',
      '1e+21',
      '42',
    ]) {
      table.setGlobalFilter(query)
      assertFilteredRowModelMatchesIds(
        table,
        computeBruteForceGlobalIds(data, accessors, query, false),
        `proto-cell query=${query}`,
      )
    }

    // 2. Global filter 'a' matches 100% of rows (every group has 'A'), while
    //    columnFilter restricts to 'KeepA' -> MUST NOT falsely reuse allMatched rowsById
    table.setColumnFilters([{ id: 'group', value: 'KeepA' }])
    table.setGlobalFilter('a')

    const core = table.getCoreRowModel()
    const combined = table.getFilteredRowModel()
    expect(combined.rows.map((r) => r.id)).toEqual(['p0', 'p1', 'p2'])
    expect(
      typeof Object.getOwnPropertyDescriptor(combined, 'rowsById')?.get,
    ).toBe('function')
    expect(combined.rowsById).not.toBe(core.rowsById)
    expect(Object.keys(combined.rowsById).sort()).toEqual(['p0', 'p1', 'p2'])
    expect(combined.rowsById['p3']).toBeUndefined()
    expect(combined.rowsById['p4']).toBeUndefined()
    expect(combined.rowsById['p5']).toBeUndefined()

    // 3. Clearing columnFilters while keeping all-matching globalFilter 'a' restores allMatched
    table.setColumnFilters([])
    const allAfterClear = table.getFilteredRowModel()
    expect(allAfterClear.rows.map((r) => r.id)).toEqual([
      'p0',
      'p1',
      'p2',
      'p3',
      'p4',
      'p5',
    ])
    expect(allAfterClear.rowsById).toBe(core.rowsById)
  })
})

// ---------------------------------------------------------------------------
// Audit P1 Commit B2 (P1-1.2): Non-Causal Filtered Output Change Detection
// with React Inline-Arrow Stability & Lazy rowsById Preservation
// ---------------------------------------------------------------------------

describe('Audit P1-1.2: createFilteredRowModel non-causal autoReset & React inline-arrow stability', () => {
  const autoResetFeatures = testFeatures({
    columnFilteringFeature,
    columnGroupingFeature,
    globalFilteringFeature,
    rowExpandingFeature,
    rowPaginationFeature,
    coreRowModel: createCoreRowModel(),
    filteredRowModel: createFilteredRowModel(),
    groupedRowModel: createGroupedRowModel(),
    expandedRowModel: createExpandedRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
    filterFns,
  })

  type AutoResetFeatures = typeof autoResetFeatures

  interface AutoResetRow {
    id: string
    name: string
    dept: string
    tag: string
    subRows?: Array<AutoResetRow>
  }

  const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0))

  const flushAutoResets = async (table: { getRowModel: () => unknown }) => {
    table.getRowModel()
    await flushMicrotasks()
    await flushMicrotasks()
  }

  it('resets pageIndex and expanded when globalFilterFn switches includesString -> equalsString', async () => {
    const data: Array<AutoResetRow> = [
      { id: 'r0', name: 'alpha', dept: 'd0', tag: 't0' },
      { id: 'r1', name: 'alpha-1', dept: 'd1', tag: 't1' },
      { id: 'r2', name: 'alpha-2', dept: 'd2', tag: 't2' },
      { id: 'r3', name: 'alpha-3', dept: 'd3', tag: 't3' },
      { id: 'r4', name: 'alpha-4', dept: 'd4', tag: 't4' },
      { id: 'r5', name: 'alpha-5', dept: 'd5', tag: 't5' },
    ]

    const table = constructTable({
      features: autoResetFeatures,
      data,
      columns: [
        { id: 'name', accessorKey: 'name' },
        { id: 'dept', accessorKey: 'dept' },
      ],
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      initialState: {
        globalFilter: 'alpha',
        pagination: { pageIndex: 0, pageSize: 2 },
      },
    })

    await flushAutoResets(table)
    table.setPageIndex(2)
    table.setExpanded({ r0: true })
    expect(table.atoms.pagination.get().pageIndex).toBe(2)
    expect(table.getRowModel().rows.map((r) => r.id)).toEqual(['r4', 'r5'])

    table.setOptions((old) => ({ ...old, globalFilterFn: 'equalsString' }))
    await flushAutoResets(table)

    expect(table.atoms.pagination.get().pageIndex).toBe(0)
    expect(table.atoms.expanded.get()).toEqual({})
    expect(table.getRowModel().rows.map((r) => r.id)).toEqual(['r0'])
  })

  it('resets pageIndex and expanded when getColumnCanGlobalFilter restricts searchable columns', async () => {
    const data: Array<AutoResetRow> = [
      { id: 'r0', name: 'match-0', dept: 'd0', tag: 'match-only' },
      { id: 'r1', name: 'match-1', dept: 'd1', tag: 'other' },
      { id: 'r2', name: 'match-2', dept: 'd2', tag: 'other' },
      { id: 'r3', name: 'match-3', dept: 'd3', tag: 'other' },
      { id: 'r4', name: 'match-4', dept: 'd4', tag: 'other' },
      { id: 'r5', name: 'match-5', dept: 'd5', tag: 'other' },
    ]

    const table = constructTable({
      features: autoResetFeatures,
      data,
      columns: [
        { id: 'name', accessorKey: 'name' },
        { id: 'tag', accessorKey: 'tag' },
      ],
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      initialState: {
        globalFilter: 'match',
        pagination: { pageIndex: 0, pageSize: 2 },
      },
    })

    await flushAutoResets(table)
    table.setPageIndex(2)
    table.setExpanded({ r0: true })
    expect(table.atoms.pagination.get().pageIndex).toBe(2)

    table.setOptions((old) => ({
      ...old,
      getColumnCanGlobalFilter: (col) => col.id === 'tag',
    }))
    await flushAutoResets(table)

    expect(table.atoms.pagination.get().pageIndex).toBe(0)
    expect(table.atoms.expanded.get()).toEqual({})
    expect(table.getRowModel().rows.map((r) => r.id)).toEqual(['r0'])
  })

  it('resets pageIndex and expanded when groupedColumnMode switches reorder -> remove under active grouping + globalFilter', async () => {
    const data: Array<AutoResetRow> = [
      { id: 'r0', name: 'eng-special', dept: 'eng-0', tag: 't0' },
      { id: 'r1', name: 'user-1', dept: 'eng-1', tag: 't1' },
      { id: 'r2', name: 'user-2', dept: 'eng-2', tag: 't2' },
      { id: 'r3', name: 'user-3', dept: 'eng-3', tag: 't3' },
      { id: 'r4', name: 'user-4', dept: 'eng-4', tag: 't4' },
      { id: 'r5', name: 'user-5', dept: 'eng-5', tag: 't5' },
    ]

    const table = constructTable({
      features: autoResetFeatures,
      data,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        { id: 'name', accessorKey: 'name' },
      ],
      getRowId: (r) => r.id,
      groupedColumnMode: 'reorder',
      globalFilterFn: 'includesString',
      initialState: {
        grouping: ['dept'],
        globalFilter: 'eng',
        pagination: { pageIndex: 0, pageSize: 2 },
      },
    })

    await flushAutoResets(table)
    table.setPageIndex(2)
    table.setExpanded({ 'dept:eng-0': true })
    expect(table.atoms.pagination.get().pageIndex).toBe(2)
    expect(table.getFilteredRowModel().rows).toHaveLength(6)

    table.setOptions((old) => ({ ...old, groupedColumnMode: 'remove' }))
    await flushAutoResets(table)

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r0'])
    expect(table.atoms.pagination.get().pageIndex).toBe(0)
    expect(table.atoms.expanded.get()).toEqual({})
  })

  it('resets pageIndex and expanded when custom globalFilterFn switches to different row membership with identical row count', async () => {
    const data: Array<AutoResetRow> = [
      { id: 'r0', name: 'n0', dept: 'd', tag: 'A' },
      { id: 'r1', name: 'n1', dept: 'd', tag: 'A' },
      { id: 'r2', name: 'n2', dept: 'd', tag: 'A' },
      { id: 'r3', name: 'n3', dept: 'd', tag: 'B' },
      { id: 'r4', name: 'n4', dept: 'd', tag: 'B' },
      { id: 'r5', name: 'n5', dept: 'd', tag: 'B' },
    ]

    const matchGroupA: FilterFn<AutoResetFeatures, AutoResetRow> = (row) =>
      row.original.tag === 'A'
    const matchGroupB: FilterFn<AutoResetFeatures, AutoResetRow> = (row) =>
      row.original.tag === 'B'

    const table = constructTable({
      features: autoResetFeatures,
      data,
      columns: [{ id: 'tag', accessorKey: 'tag' }],
      getRowId: (r) => r.id,
      globalFilterFn: matchGroupA,
      initialState: {
        globalFilter: 'active',
        pagination: { pageIndex: 0, pageSize: 1 },
      },
    })

    await flushAutoResets(table)
    table.setPageIndex(2)
    table.setExpanded({ r0: true })
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r1',
      'r2',
    ])

    // Same filtered length (3 === 3), completely different row membership (r3..r5)
    table.setOptions((old) => ({ ...old, globalFilterFn: matchGroupB }))
    await flushAutoResets(table)

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r3',
      'r4',
      'r5',
    ])
    expect(table.atoms.pagination.get().pageIndex).toBe(0)
    expect(table.atoms.expanded.get()).toEqual({})
  })

  it('resets pageIndex and expanded on tree subRows when globalFilterFn changes matched descendants under identical top-level parent IDs', async () => {
    const data: Array<AutoResetRow> = [
      {
        id: 'p0',
        name: 'root',
        dept: 'd',
        tag: 'root',
        subRows: [
          { id: 'c0-exact', name: 'root', dept: 'd', tag: 'a' },
          { id: 'c0-extra', name: 'root-extra', dept: 'd', tag: 'b' },
        ],
      },
      {
        id: 'p1',
        name: 'root',
        dept: 'd',
        tag: 'root',
        subRows: [
          { id: 'c1-exact', name: 'root', dept: 'd', tag: 'a' },
          { id: 'c1-extra', name: 'root-extra', dept: 'd', tag: 'b' },
        ],
      },
      {
        id: 'p2',
        name: 'root',
        dept: 'd',
        tag: 'root',
        subRows: [
          { id: 'c2-exact', name: 'root', dept: 'd', tag: 'a' },
          { id: 'c2-extra', name: 'root-extra', dept: 'd', tag: 'b' },
        ],
      },
    ]

    const table = constructTable({
      features: autoResetFeatures,
      data,
      columns: [{ id: 'name', accessorKey: 'name' }],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      globalFilterFn: 'includesString',
      initialState: {
        globalFilter: 'root',
        pagination: { pageIndex: 0, pageSize: 2 },
      },
    })

    await flushAutoResets(table)
    table.setPageIndex(1)
    table.setExpanded({ p0: true })
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'p0',
      'p1',
      'p2',
    ])
    expect(
      table.getFilteredRowModel().rows[0]!.subRows.map((r) => r.id),
    ).toEqual(['c0-exact', 'c0-extra'])

    // Top-level parent IDs remain ['p0', 'p1', 'p2'], but subRows shrink to ['c*-exact']
    table.setOptions((old) => ({ ...old, globalFilterFn: 'equalsString' }))
    await flushAutoResets(table)

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'p0',
      'p1',
      'p2',
    ])
    expect(
      table.getFilteredRowModel().rows[0]!.subRows.map((r) => r.id),
    ).toEqual(['c0-exact'])
    expect(table.atoms.pagination.get().pageIndex).toBe(0)
    expect(table.atoms.expanded.get()).toEqual({})

    // Same subRows length (1 === 1) but different child ID under identical top-level parent IDs
    table.setPageIndex(1)
    table.setExpanded({ p0: true })
    table.setOptions((old) => ({
      ...old,
      globalFilterFn: (row) =>
        row.depth === 0 || row.original.tag === 'b',
    }))
    await flushAutoResets(table)

    expect(
      table.getFilteredRowModel().rows[0]!.subRows.map((r) => r.id),
    ).toEqual(['c0-extra'])
    expect(table.atoms.pagination.get().pageIndex).toBe(0)
    expect(table.atoms.expanded.get()).toEqual({})
  })

  it('does NOT reset pageIndex or expanded on React-style fresh inline arrow globalFilterFn / getColumnCanGlobalFilter producing identical filtered rows (flat & tree) and keeps filteredRowModel.rowsById lazy', async () => {
    // 1. Flat table: fresh inline arrows producing identical filtered subset + lazy rowsById check
    const flatData: Array<AutoResetRow> = [
      { id: 'f0', name: 'keep-0', dept: 'd', tag: 'x' },
      { id: 'f1', name: 'drop-1', dept: 'd', tag: 'x' },
      { id: 'f2', name: 'keep-2', dept: 'd', tag: 'x' },
      { id: 'f3', name: 'keep-3', dept: 'd', tag: 'x' },
      { id: 'f4', name: 'keep-4', dept: 'd', tag: 'x' },
      { id: 'f5', name: 'keep-5', dept: 'd', tag: 'x' },
    ]

    const flatTable = constructTable({
      features: autoResetFeatures,
      data: flatData,
      columns: [
        { id: 'name', accessorKey: 'name' },
        { id: 'tag', accessorKey: 'tag' },
      ],
      getRowId: (r) => r.id,
      globalFilterFn: (row, colId, val) =>
        String(row.getValue(colId)).includes(String(val)),
      getColumnCanGlobalFilter: (col) => col.id === 'name',
      initialState: {
        globalFilter: 'keep',
        pagination: { pageIndex: 0, pageSize: 2 },
      },
    })

    await flushAutoResets(flatTable)
    flatTable.setPageIndex(2)
    flatTable.setExpanded({ f0: true })

    const prevFlatFiltered = flatTable.getFilteredRowModel()
    expect(
      typeof Object.getOwnPropertyDescriptor(prevFlatFiltered, 'rowsById')?.get,
      'prevFlatFiltered.rowsById starts lazy',
    ).toBe('function')

    // Re-render with brand-new inline arrow references producing identical filtered rows
    flatTable.setOptions((old) => ({
      ...old,
      columns: [...old.columns],
      globalFilterFn: (row, colId, val) =>
        String(row.getValue(colId)).includes(String(val)),
      getColumnCanGlobalFilter: (col) => col.id === 'name',
    }))
    await flushAutoResets(flatTable)

    const nextFlatFiltered = flatTable.getFilteredRowModel()
    expect(
      typeof Object.getOwnPropertyDescriptor(prevFlatFiltered, 'rowsById')?.get,
      'prevFlatFiltered.rowsById stays lazy after non-causal comparison',
    ).toBe('function')
    expect(
      typeof Object.getOwnPropertyDescriptor(nextFlatFiltered, 'rowsById')?.get,
      'nextFlatFiltered.rowsById stays lazy after non-causal comparison',
    ).toBe('function')
    expect(prevFlatFiltered !== nextFlatFiltered).toBe(true)
    expect(flatTable.atoms.pagination.get().pageIndex).toBe(2)
    expect(flatTable.atoms.expanded.get()).toEqual({ f0: true })

    // Also verify lazy rowsById stays intact when non-causal change DOES alter filtered rows
    flatTable.setOptions((old) => ({
      ...old,
      globalFilterFn: (row, colId) =>
        String(row.getValue(colId)) === 'keep-0',
    }))
    await flushAutoResets(flatTable)
    const narrowedFlatFiltered = flatTable.getFilteredRowModel()
    expect(
      typeof Object.getOwnPropertyDescriptor(narrowedFlatFiltered, 'rowsById')
        ?.get,
      'narrowedFlatFiltered.rowsById stays lazy after detected change',
    ).toBe('function')
    expect(flatTable.atoms.pagination.get().pageIndex).toBe(0)
    expect(flatTable.atoms.expanded.get()).toEqual({})

    // 2. Tree table: fresh inline arrow globalFilterFn producing identical tree does NOT reset
    const treeData: Array<AutoResetRow> = [
      {
        id: 't0',
        name: 'keep',
        dept: 'd',
        tag: 'a',
        subRows: [
          { id: 't0-c0', name: 'keep-child', dept: 'd', tag: 'a' },
          { id: 't0-c1', name: 'drop-child', dept: 'd', tag: 'b' },
        ],
      },
      {
        id: 't1',
        name: 'keep',
        dept: 'd',
        tag: 'a',
        subRows: [{ id: 't1-c0', name: 'keep-child', dept: 'd', tag: 'a' }],
      },
      {
        id: 't2',
        name: 'keep',
        dept: 'd',
        tag: 'a',
      },
    ]

    const treeTable = constructTable({
      features: autoResetFeatures,
      data: treeData,
      columns: [{ id: 'name', accessorKey: 'name' }],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      globalFilterFn: (row, colId, val) =>
        String(row.getValue(colId)).includes(String(val)),
      initialState: {
        globalFilter: 'keep',
        pagination: { pageIndex: 0, pageSize: 2 },
      },
    })

    await flushAutoResets(treeTable)
    treeTable.setPageIndex(1)
    treeTable.setExpanded({ t0: true })

    treeTable.setOptions((old) => ({
      ...old,
      globalFilterFn: (row, colId, val) =>
        String(row.getValue(colId)).includes(String(val)),
    }))
    await flushAutoResets(treeTable)

    expect(treeTable.atoms.pagination.get().pageIndex).toBe(1)
    expect(treeTable.atoms.expanded.get()).toEqual({ t0: true })
  })

  it('unrolled 16-slot global matcher + tail loop (>16 plain columns), prototype-key dict values, and column-order short-circuit match brute force', () => {
    type WideRow = Record<string, unknown> & { id: string }
    const colNames = Array.from({ length: 20 }, (_, i) => `c${i}`)
    const data: Array<WideRow> = [
      // Matches on slot 0, slot 15 (last unrolled), slot 16 (first tail), slot 19 (last tail)
      Object.assign(
        { id: 'r-slot0' },
        Object.fromEntries(colNames.map((c, i) => [c, i === 0 ? 'NeedleZero' : 'miss'])),
      ),
      Object.assign(
        { id: 'r-slot15' },
        Object.fromEntries(colNames.map((c, i) => [c, i === 15 ? 'NeedleFifteen' : 'miss'])),
      ),
      Object.assign(
        { id: 'r-slot16' },
        Object.fromEntries(colNames.map((c, i) => [c, i === 16 ? 'NeedleSixteen' : 'miss'])),
      ),
      Object.assign(
        { id: 'r-slot19' },
        Object.fromEntries(colNames.map((c, i) => [c, i === 19 ? 'NeedleNineteen' : 'miss'])),
      ),
      // Prototype-key string values exercised by null-proto match dicts (global + column filter)
      Object.assign(
        { id: 'r-proto' },
        Object.fromEntries(
          colNames.map((c, i) => [
            c,
            i === 0
              ? '__proto__'
              : i === 1
                ? 'constructor'
                : i === 2
                  ? 'toString'
                  : i === 17
                    ? 'valueOf'
                    : 'miss',
          ]),
        ),
      ),
      // Short-circuit: slot 0 matches BEFORE slot 17's null-prototype object could throw in String()
      Object.assign(
        { id: 'r-shortcircuit' },
        Object.fromEntries(
          colNames.map((c, i) => [
            c,
            i === 0 ? 'NeedleSafe' : i === 17 ? Object.create(null) : 'miss',
          ]),
        ),
      ),
    ]

    const wideFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      filterFns,
    })

    const table = constructTable({
      features: wideFeatures,
      data,
      columns: colNames.map((c) => ({
        id: c,
        accessorKey: c,
        enableGlobalFilter: true,
      })),
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    table.setGlobalFilter('needle')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r-slot0',
      'r-slot15',
      'r-slot16',
      'r-slot19',
      'r-shortcircuit',
    ])

    // Narrowing misses slot 0 on r-shortcircuit -> must traverse tail slot 17 and throw on Object.create(null)
    table.setGlobalFilter('needlesixteen')
    expect(() => table.getFilteredRowModel()).toThrow(TypeError)

    // Verify tail-only match works cleanly when no throwing row is present
    const safeTable = constructTable({
      features: wideFeatures,
      data: data.filter((r) => r.id !== 'r-shortcircuit'),
      columns: colNames.map((c) => ({
        id: c,
        accessorKey: c,
        enableGlobalFilter: true,
      })),
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })

    for (const [q, expected] of [
      ['needle', ['r-slot0', 'r-slot15', 'r-slot16', 'r-slot19']],
      ['needlesixteen', ['r-slot16']],
      ['needlenineteen', ['r-slot19']],
      ['__proto__', ['r-proto']],
      ['constructor', ['r-proto']],
      ['tostring', ['r-proto']],
      ['valueof', ['r-proto']],
    ] as const) {
      safeTable.setGlobalFilter(q)
      expect(
        safeTable.getFilteredRowModel().rows.map((r) => r.id),
        `query=${q}`,
      ).toEqual(expected)
    }

    // Column filter null-proto dict safety on prototype keys
    safeTable.setGlobalFilter('')
    safeTable.setColumnFilters([{ id: 'c0', value: '__proto__' }])
    expect(safeTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r-proto',
    ])
    safeTable.setColumnFilters([{ id: 'c0', value: 'toString' }])
    expect(safeTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([])
  })
})
