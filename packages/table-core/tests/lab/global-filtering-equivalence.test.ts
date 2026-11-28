import { describe, expect, it } from 'vitest'
import {
  cloneState,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  constructFilterFn,
  constructTable,
  createCoreRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createGroupedRowModel,
  filterFn_includesString,
  filterFn_includesStringSensitive,
  filterFns,
  globalFilteringFeature,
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
