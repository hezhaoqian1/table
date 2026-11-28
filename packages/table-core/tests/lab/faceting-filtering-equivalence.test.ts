import { describe, expect, it } from 'vitest'
import {
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  constructTable,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  filterFn_arrHas,
  filterFn_arrIncludesSome,
  filterFn_equals,
  filterFn_equalsString,
  filterFn_equalsStringSensitive,
  filterFn_inNumberRange,
  filterFn_includesString,
  filterFn_includesStringSensitive,
  filterFns,
  globalFilteringFeature,
} from '../../src'
import { testFeatures } from '../fixtures/features'
import type {
  ColumnDef,
  FilterFn,
  Row,
  TableFeature,
  TableFeatures,
} from '../../src'

interface Employee {
  id: string
  name: string
  department: string
  region: string
  salary: number | string | null | undefined
  score: unknown
  tags: Array<unknown>
  rawTags: Array<string>
  active: boolean
}

interface TreeNode {
  id: string
  name: string
  department: string
  salary: number
  subRows?: Array<TreeNode>
}

const fullFacetFeatures = testFeatures({
  columnFacetingFeature,
  columnFilteringFeature,
  globalFilteringFeature,
  facetedMinMaxValues: createFacetedMinMaxValues(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  filteredRowModel: createFilteredRowModel(),
  filterFns,
})

function makeEmployeeData(): Array<Employee> {
  return [
    {
      id: 'e0',
      name: 'Alice Anderson',
      department: 'Engineering 1',
      region: 'NA',
      salary: 120000,
      score: 10,
      tags: ['ts', 'perf', Number.NaN],
      rawTags: ['x', 'y'],
      active: true,
    },
    {
      id: 'e1',
      name: 'Bob Brooks',
      department: 'Engineering 2',
      region: 'EU',
      salary: 95000,
      score: '25.5',
      tags: ['react'],
      rawTags: ['x'],
      active: false,
    },
    {
      id: 'e2',
      name: 'Carol Chen',
      department: 'Finance',
      region: 'NA',
      salary: null,
      score: null,
      tags: ['perf', 'sql'],
      rawTags: ['z'],
      active: true,
    },
    {
      id: 'e3',
      name: 'David Diaz',
      department: 'Sales 1',
      region: 'APAC',
      salary: 180000,
      score: '',
      tags: [],
      rawTags: ['y'],
      active: true,
    },
    {
      id: 'e4',
      name: 'Elena Evans',
      department: 'Research',
      region: 'EU',
      salary: Number.NaN,
      score: Symbol('ignored'),
      tags: ['ts', 'ml'],
      rawTags: ['x', 'y'],
      active: false,
    },
    {
      id: 'e5',
      name: 'Frank Foster',
      department: 'Engineering 1',
      region: 'LATAM',
      salary: undefined,
      score: Object.create(null),
      tags: [0, -0],
      rawTags: ['w'],
      active: true,
    },
    {
      id: 'e6',
      name: 'Grace García',
      department: 'Engineering 10',
      region: 'NA',
      salary: 150000,
      score: -5,
      tags: ['go', 'rust'],
      rawTags: ['z'],
      active: false,
    },
    {
      id: 'e7',
      name: 'Straße Übung',
      department: 'Operations',
      region: 'EU',
      salary: 75000,
      score: 10n,
      tags: ['ops'],
      rawTags: ['k'],
      active: true,
    },
  ]
}

const employeeColumns: Array<ColumnDef<typeof fullFacetFeatures, Employee, any>> =
  [
    {
      id: 'displayOnly',
      header: 'Actions',
    },
    {
      id: 'name',
      accessorKey: 'name',
      filterFn: 'includesString',
    },
    {
      id: 'department',
      accessorKey: 'department',
      filterFn: 'arrHas',
    },
    {
      id: 'region',
      accessorKey: 'region',
      filterFn: 'arrHas',
    },
    {
      id: 'salary',
      accessorKey: 'salary',
      filterFn: 'inNumberRange',
    },
    {
      id: 'score',
      accessorKey: 'score',
      enableGlobalFilter: false,
    },
    {
      id: 'wrappedSalary',
      accessorFn: (row) => (typeof row.salary === 'number' ? row.salary * 2 : row.salary),
      filterFn: 'inNumberRange',
    },
    {
      id: 'tags',
      accessorKey: 'tags',
      filterFn: 'arrIncludesSome',
      getUniqueValues: (row) => row.tags,
    },
    {
      id: 'rawTags',
      accessorKey: 'rawTags',
      // No getUniqueValues: each array itself must be counted as 1 unique value
    },
    {
      id: 'active',
      accessorKey: 'active',
      filterFn: 'equals',
    },
  ]

function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('PR-5 faceting self-filter stability and invalidation', () => {
  it('keeps faceted row model, unique values, and minMax referentially stable across own-filter edits and invalidates on other-filter or option edits', () => {
    const data = makeEmployeeData()
    const table = constructTable<typeof fullFacetFeatures, Employee>({
      features: fullFacetFeatures,
      data,
      columns: employeeColumns,
      getRowId: (row) => row.id,
      initialState: {
        columnFilters: [
          { id: 'region', value: ['NA', 'EU'] },
          { id: 'department', value: ['Finance'] },
        ],
      },
    })

    const deptCol = table.getColumn('department')!
    const salCol = table.getColumn('salary')!

    const deptModel1 = deptCol.getFacetedRowModel()
    const deptUnique1 = deptCol.getFacetedUniqueValues()
    const salModel1 = salCol.getFacetedRowModel()
    const salMinMax1 = salCol.getFacetedMinMaxValues()

    // Department excludes its own filter -> all NA & EU rows (e0, e1, e2, e4, e6, e7)
    expect(deptModel1.rows.map((r) => r.id)).toEqual([
      'e0',
      'e1',
      'e2',
      'e4',
      'e6',
      'e7',
    ])
    expect(deptUnique1).toEqual(
      new Map([
        ['Engineering 1', 1],
        ['Engineering 2', 1],
        ['Finance', 1],
        ['Research', 1],
        ['Engineering 10', 1],
        ['Operations', 1],
      ]),
    )
    // Salary is not filtered -> sees Finance & (NA|EU) = [e2] where salary is null -> Number(null) = 0
    expect(salModel1.rows.map((r) => r.id)).toEqual(['e2'])
    expect(salMinMax1).toEqual([0, 0])

    // 1. Edit department's own filter with a fresh equal array for region ['NA', 'EU']
    table.setColumnFilters([
      { id: 'region', value: ['NA', 'EU'] },
      { id: 'department', value: ['Engineering 1', 'Engineering 2'] },
    ])
    expect(deptCol.getFacetedRowModel() === deptModel1).toBe(true)
    expect(deptCol.getFacetedUniqueValues() === deptUnique1).toBe(true)

    // Meanwhile salary's facet MUST recompute because department (another column) changed!
    const salModel2 = salCol.getFacetedRowModel()
    const salMinMax2 = salCol.getFacetedMinMaxValues()
    expect(salModel2 !== salModel1).toBe(true)
    expect(salModel2.rows.map((r) => r.id)).toEqual(['e0', 'e1'])
    expect(salMinMax2).toEqual([95000, 120000])

    // 2. Remove department's own filter completely while keeping region ['NA', 'EU']
    table.setColumnFilters([{ id: 'region', value: ['NA', 'EU'] }])
    expect(deptCol.getFacetedRowModel() === deptModel1).toBe(true)
    expect(deptCol.getFacetedUniqueValues() === deptUnique1).toBe(true)

    // 3. Edit salary's own filter while salary was previously unfiltered
    const salModelBeforeOwn = salCol.getFacetedRowModel()
    const salMinMaxBeforeOwn = salCol.getFacetedMinMaxValues()
    expect(salModelBeforeOwn.rows.map((r) => r.id)).toEqual([
      'e0',
      'e1',
      'e2',
      'e4',
      'e6',
      'e7',
    ])
    table.setColumnFilters([
      { id: 'region', value: ['NA', 'EU'] },
      { id: 'salary', value: [100000, 160000] },
    ])
    // Salary facet MUST remain stable (still all NA & EU rows, not narrowed by salary)
    expect(salCol.getFacetedRowModel() === salModelBeforeOwn).toBe(true)
    expect(salCol.getFacetedMinMaxValues() === salMinMaxBeforeOwn).toBe(true)
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'e0',
      'e6',
    ])

    // 4. Edit globalFilter -> invalidates column facets, does NOT invalidate global facet
    const globalModel1 = table.getGlobalFacetedRowModel()
    const globalUnique1 = table.getGlobalFacetedUniqueValues()
    table.setGlobalFilter('Alice')
    expect(table.getGlobalFacetedRowModel() === globalModel1).toBe(true)
    expect(table.getGlobalFacetedUniqueValues() === globalUnique1).toBe(true)
    const deptAfterGlobal = deptCol.getFacetedRowModel()
    expect(deptAfterGlobal !== deptModel1).toBe(true)
    expect(deptAfterGlobal.rows.map((r) => r.id)).toEqual(['e0'])

    // Clear globalFilter back to ''
    table.setGlobalFilter('')

    // 5. Updating another column's array filter value (['NA'] -> ['NA', 'EU']) MUST invalidate
    table.setColumnFilters([
      { id: 'region', value: ['NA'] },
      { id: 'department', value: ['Engineering 1'] },
    ])
    const deptOther1 = deptCol.getFacetedRowModel()
    expect(deptOther1.rows.map((r) => r.id)).toEqual(['e0', 'e2', 'e6'])
    table.setColumnFilters([
      { id: 'region', value: ['NA', 'EU'] },
      { id: 'department', value: ['Engineering 1'] },
    ])
    const deptOther2 = deptCol.getFacetedRowModel()
    expect(deptOther2 !== deptOther1).toBe(true)
    expect(deptOther2.rows.map((r) => r.id)).toEqual([
      'e0',
      'e1',
      'e2',
      'e4',
      'e6',
      'e7',
    ])

    // 6. Changing columns option (swapping region filterFn) MUST invalidate department facet
    const swappedCols = employeeColumns.map((col) =>
      col.id === 'region'
        ? {
            ...col,
            filterFn: ((row: Row<typeof fullFacetFeatures, Employee>) =>
              row.original.region === 'LATAM') as FilterFn<
              typeof fullFacetFeatures,
              Employee
            >,
          }
        : col,
    )
    table.setOptions((prev) => ({ ...prev, columns: swappedCols }))
    const deptAfterCols = table.getColumn('department')!.getFacetedRowModel()
    expect(deptAfterCols.rows.map((r) => r.id)).toEqual(['e5'])
  })

  it('invalidates and returns preRowModel consistently when manualFiltering toggles true <-> false', () => {
    const data = makeEmployeeData()
    const table = constructTable<typeof fullFacetFeatures, Employee>({
      features: fullFacetFeatures,
      data,
      columns: employeeColumns,
      getRowId: (row) => row.id,
      manualFiltering: true,
      initialState: {
        columnFilters: [
          { id: 'region', value: ['NA'] },
          { id: 'department', value: ['Finance'] },
        ],
      },
    })

    const deptCol = table.getColumn('department')!
    const salCol = table.getColumn('salary')!

    // 1. manualFiltering: true -> both hasOwnFilter=true (dept) and hasOwnFilter=false (salary) see all 8 pre-filtered rows
    expect(deptCol.getFacetedRowModel().rows).toHaveLength(8)
    expect(salCol.getFacetedRowModel().rows).toHaveLength(8)

    // 2. Toggle manualFiltering: true -> false -> facets MUST invalidate and filter client-side
    table.setOptions((prev) => ({ ...prev, manualFiltering: false }))
    expect(deptCol.getFacetedRowModel().rows.map((r) => r.id)).toEqual([
      'e0',
      'e2',
      'e6',
    ])
    expect(salCol.getFacetedRowModel().rows.map((r) => r.id)).toEqual(['e2'])

    // 3. Toggle manualFiltering: false -> true -> BOTH hasOwnFilter=true and hasOwnFilter=false MUST return all 8 preRowModel rows (no stale row.columnFilters)
    table.setOptions((prev) => ({ ...prev, manualFiltering: true }))
    expect(deptCol.getFacetedRowModel().rows).toHaveLength(8)
    expect(salCol.getFacetedRowModel().rows).toHaveLength(8)
  })
})

describe('PR-5 getFacetedUniqueValues and getFacetedMinMaxValues edge cases', () => {
  it('handles display columns, custom getUniqueValues, raw arrays, wrapped accessors, custom prototype getValue, and exotic minMax coercions', () => {
    const data = makeEmployeeData()
    const table = constructTable<typeof fullFacetFeatures, Employee>({
      features: fullFacetFeatures,
      data,
      columns: employeeColumns,
      getRowId: (row) => row.id,
    })

    // Display column without accessor
    expect(table.getColumn('displayOnly')!.getFacetedUniqueValues()).toEqual(
      new Map(),
    )
    expect(
      table.getColumn('displayOnly')!.getFacetedMinMaxValues(),
    ).toBeUndefined()

    // Custom getUniqueValues (flattens tags)
    const tagCounts = table.getColumn('tags')!.getFacetedUniqueValues()
    expect(tagCounts.get('ts')).toBe(2)
    expect(tagCounts.get('perf')).toBe(2)
    expect(tagCounts.get(Number.NaN)).toBe(1)
    expect(tagCounts.get(0)).toBe(2) // 0 and -0 merge via SameValueZero

    // Array column without getUniqueValues keeps each array object as 1 entry
    const rawTagCounts = table.getColumn('rawTags')!.getFacetedUniqueValues()
    expect(rawTagCounts.size).toBe(data.length)
    expect(rawTagCounts.get(data[0]!.rawTags)).toBe(1)

    // Wrapped accessorFn column
    expect(table.getColumn('wrappedSalary')!.getFacetedMinMaxValues()).toEqual([
      0, 360000,
    ])

    // Exotic values in score: 10, '25.5', null (0), '' (0), Symbol (throws), Object.create(null) (throws), -5, 10n (10)
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toEqual([
      -5, 25.5,
    ])

    // Global faceting preserves exact Map insertion order (row-major across globally filterable columns)
    const globalUnique = table.getGlobalFacetedUniqueValues()
    expect(globalUnique.get('Alice Anderson')).toBe(1)
    expect(globalUnique.get('Engineering 1')).toBe(2)
    expect(table.getGlobalFacetedMinMaxValues()).toEqual([0, 360000])

    // Custom prototype getValue override MUST be honored by both uniqueValues and minMaxValues
    const overrideFeature: TableFeature = {
      assignRowPrototype: (prototype) => {
        const origGetValue = prototype.getValue as (colId: string) => unknown
        prototype.getValue = function (this: unknown, colId: string) {
          if (colId === 'salary') return 777
          return origGetValue.call(this, colId)
        }
      },
    }
    const baseOverrideFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      facetedMinMaxValues: createFacetedMinMaxValues(),
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      filteredRowModel: createFilteredRowModel(),
      filterFns,
    })
    const overrideFeatures = {
      ...baseOverrideFeatures,
      overrideFeature,
    } as typeof baseOverrideFeatures
    const overrideTable = constructTable<typeof overrideFeatures, Employee>({
      features: overrideFeatures,
      data: data.slice(0, 3),
      columns: [
        { id: 'salary', accessorKey: 'salary' },
        { id: 'displayOnly', header: 'Display' },
      ],
      getRowId: (row) => row.id,
    })
    expect(
      overrideTable.getColumn('salary')!.getFacetedUniqueValues(),
    ).toEqual(new Map([[777, 3]]))
    expect(
      overrideTable.getColumn('salary')!.getFacetedMinMaxValues(),
    ).toEqual([777, 777])
  })
})

describe('PR-5 multi-column compiled built-in filter equivalence', () => {
  it('matches brute-force oracle across all 8 built-in filter kinds, high-cardinality >256 strings, custom addMeta filters, and mutated resolvers', () => {
    // 320 rows to exceed the 256-entry lowerCache saturation cap
    const bigData: Array<Employee> = []
    const base = makeEmployeeData()
    for (let i = 0; i < 320; i++) {
      const src = base[i % base.length]!
      bigData.push({
        ...src,
        id: `r-${i}`,
        name: `${src.name} #${i}`,
        salary: i % 17 === 0 ? null : i % 29 === 0 ? Number.NaN : 40000 + i * 500,
        tags: i % 5 === 0 ? ['a', 'b', 'c', Number.NaN] : i % 3 === 0 ? ['d'] : ['x', 'y'],
      })
    }

    const customMetaFilter: FilterFn<typeof fullFacetFeatures, Employee> = (
      row,
      columnId,
      filterValue,
      addMeta,
    ) => {
      const v = String(row.getValue(columnId))
      const pass = v.endsWith(String(filterValue))
      addMeta?.({ suffixMatched: pass })
      return pass
    }

    const cols: Array<ColumnDef<typeof fullFacetFeatures, Employee, any>> = [
      { id: 'name', accessorKey: 'name', filterFn: 'includesString' },
      {
        id: 'nameSens',
        accessorKey: 'name',
        filterFn: 'includesStringSensitive',
      },
      { id: 'department', accessorKey: 'department', filterFn: 'arrHas' },
      { id: 'deptEq', accessorKey: 'department', filterFn: 'equalsString' },
      {
        id: 'deptEqSens',
        accessorKey: 'department',
        filterFn: 'equalsStringSensitive',
      },
      { id: 'salary', accessorKey: 'salary', filterFn: 'inNumberRange' },
      { id: 'active', accessorKey: 'active', filterFn: 'equals' },
      { id: 'tags', accessorKey: 'tags', filterFn: 'arrIncludesSome' },
      { id: 'customId', accessorKey: 'id', filterFn: customMetaFilter },
    ]

    const scenarios: Array<Array<{ id: string; value: unknown }>> = [
      [
        { id: 'name', value: 'straße' },
        { id: 'salary', value: [50000, 160000] },
        {
          id: 'department',
          value: [
            'Engineering 1',
            'Engineering 2',
            'Operations',
            'Research',
            Number.NaN,
          ],
        },
      ],
      [
        { id: 'nameSens', value: 'Alice' },
        { id: 'department', value: ['Engineering 1', 'Finance'] }, // <4 linear arrHas
        { id: 'active', value: true },
      ],
      [
        { id: 'deptEq', value: 'engineering 1' },
        { id: 'deptEqSens', value: 'Engineering 1' },
        { id: 'tags', value: ['b', 'z1', 'z2', 'z3', Number.NaN] }, // >=4 Set arrIncludesSome with NaN
      ],
      [
        { id: 'tags', value: ['d', 'y'] }, // <4 linear arrIncludesSome
        { id: 'customId', value: '0' },
      ],
      [
        // arrHas with NaN in filterValue MUST NOT match NaN cell values (`===` semantics)
        { id: 'salary', value: [Number.NaN, 100000] },
      ],
    ]

    for (const filters of scenarios) {
      const table = constructTable<typeof fullFacetFeatures, Employee>({
        features: fullFacetFeatures,
        data: bigData,
        columns: cols,
        getRowId: (row) => row.id,
        initialState: { columnFilters: filters },
      })

      const filtered = table.getFilteredRowModel()
      // Lazy flatRows & rowsById descriptors on flat filtered model
      if (filtered.rows.length < bigData.length) {
        expect(
          typeof Object.getOwnPropertyDescriptor(filtered, 'flatRows')?.get,
        ).toBe('function')
        expect(
          typeof Object.getOwnPropertyDescriptor(filtered, 'rowsById')?.get,
        ).toBe('function')
      }

      // Independent reference evaluation using raw filterFns directly
      const coreRows = table.getCoreRowModel().rows
      const expectedIds: Array<string> = []
      for (const row of coreRows) {
        let ok = true
        for (const f of filters) {
          const col = table.getColumn(f.id)!
          const fn = col.getFilterFn()!
          const rv = fn.resolveFilterValue?.(f.value) ?? f.value
          if (!fn(row, f.id, rv)) {
            ok = false
            break
          }
        }
        if (ok) expectedIds.push(row.id)
      }

      expect(filtered.rows.map((r) => r.id)).toEqual(expectedIds)
      expect(filtered.flatRows.map((r) => r.id)).toEqual(expectedIds)
      expect(Object.keys(filtered.rowsById)).toEqual(expectedIds)

      if (filters.some((f) => f.id === 'customId')) {
        expect(coreRows[0]!.columnFiltersMeta.customId).toEqual({
          suffixMatched: true,
        })
        expect(coreRows[1]!.columnFiltersMeta.customId).toEqual({
          suffixMatched: false,
        })
      }
    }

    // arrHas with NaN must NOT match NaN even with >=4 items (Set path)
    const nanTable = constructTable<
      typeof fullFacetFeatures,
      { id: string; v: unknown }
    >({
      features: fullFacetFeatures,
      data: [
        { id: 'nan', v: Number.NaN },
        { id: 'one', v: 1 },
        { id: 'neg0', v: -0 },
      ],
      columns: [{ id: 'v', accessorKey: 'v', filterFn: 'arrHas' }],
      getRowId: (r) => r.id,
      initialState: {
        columnFilters: [{ id: 'v', value: [Number.NaN, 0, 2, 3, 4] }],
      },
    })
    expect(nanTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'neg0',
    ])

    // Post-creation mutation of filterFn_includesString.resolveDataValue must bypass fast path
    const origResolveData = filterFn_includesString.resolveDataValue
    try {
      filterFn_includesString.resolveDataValue = () => 'forced-match'
      const mutTable = constructTable<typeof fullFacetFeatures, Employee>({
        features: fullFacetFeatures,
        data: base.slice(0, 2),
        columns: [
          {
            id: 'name',
            accessorKey: 'name',
            filterFn: filterFn_includesString,
          },
        ],
        getRowId: (r) => r.id,
        initialState: {
          columnFilters: [{ id: 'name', value: 'forced' }],
        },
      })
      expect(mutTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
        'e0',
        'e1',
      ])
    } finally {
      filterFn_includesString.resolveDataValue = origResolveData
    }

    // Reference direct built-ins to keep imports verified
    expect(typeof filterFn_includesStringSensitive).toBe('function')
    expect(typeof filterFn_inNumberRange).toBe('function')
    expect(typeof filterFn_arrHas).toBe('function')
    expect(typeof filterFn_equals).toBe('function')
    expect(typeof filterFn_equalsString).toBe('function')
    expect(typeof filterFn_equalsStringSensitive).toBe('function')
    expect(typeof filterFn_arrIncludesSome).toBe('function')
  })
})

describe('PR-5 tree filtering (fromLeafRows & fromRoot) lazy descriptors, immutability, and oracle parity', () => {
  function generateTree(seed: number): Array<TreeNode> {
    const rng = createRng(seed)
    const depts = ['Eng 1', 'Eng 2', 'Sales', 'Finance', 'Ops']
    let nextId = 0

    const build = (depth: number): TreeNode => {
      const id = `n-${nextId++}`
      const node: TreeNode = {
        id,
        name: `Node ${id}`,
        department: depts[Math.floor(rng() * depts.length)]!,
        salary: 40000 + Math.floor(rng() * 180000),
      }
      if (depth < 3) {
        const count = rng() < 0.25 ? 0 : 1 + Math.floor(rng() * 3)
        if (count > 0) {
          node.subRows = Array.from({ length: count }, () => build(depth + 1))
        }
      }
      return node
    }

    return Array.from({ length: 12 }, () => build(0))
  }

  function refFilterTree(
    nodes: ReadonlyArray<TreeNode>,
    pred: (node: TreeNode) => boolean,
    fromLeaf: boolean,
    maxDepth: number,
    depth = 0,
  ): Array<TreeNode> {
    const out: Array<TreeNode> = []
    for (const node of nodes) {
      if (fromLeaf) {
        if (node.subRows?.length && depth < maxDepth) {
          const sub = refFilterTree(
            node.subRows,
            pred,
            fromLeaf,
            maxDepth,
            depth + 1,
          )
          if (sub.length || pred(node)) {
            out.push({ ...node, subRows: sub })
          }
        } else if (pred(node)) {
          out.push(node)
        }
      } else if (pred(node)) {
        if (node.subRows?.length && depth < maxDepth) {
          out.push({
            ...node,
            subRows: refFilterTree(
              node.subRows,
              pred,
              fromLeaf,
              maxDepth,
              depth + 1,
            ),
          })
        } else {
          out.push(node)
        }
      }
    }
    return out
  }

  function flattenIds(nodes: ReadonlyArray<TreeNode>): Array<string> {
    const out: Array<string> = []
    const walk = (list: ReadonlyArray<TreeNode>) => {
      for (const n of list) {
        out.push(n.id)
        if (n.subRows?.length) walk(n.subRows)
      }
    }
    walk(nodes)
    return out
  }

  function snapshotRowSubRowIds<TFeatures extends TableFeatures>(
    rows: ReadonlyArray<Row<TFeatures, TreeNode>>,
  ): Map<string, Array<string>> {
    const map = new Map<string, Array<string>>()
    const walk = (list: ReadonlyArray<Row<TFeatures, TreeNode>>) => {
      for (const r of list) {
        map.set(
          r.id,
          r.subRows.map((c) => c.id),
        )
        walk(r.subRows)
      }
    }
    walk(rows)
    return map
  }

  it('matches oracle across filterFromLeafRows x maxLeafRowFilterDepth matrix with lazy flatRows/rowsById and zero core mutation', () => {
    const treeData = generateTree(42)
    const customInitFeature: TableFeature = {
      initRowInstanceData: (row) => {
        ;(row as unknown as { _customTag?: string })._customTag = 'ok'
      },
    }
    const baseTreeFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      columnGroupingFeature,
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedRowModel: createFacetedRowModel(),
      filteredRowModel: createFilteredRowModel(),
      filterFns,
    })
    const treeFeatures = {
      ...baseTreeFeatures,
      customInitFeature,
    } as typeof baseTreeFeatures

    const treeCols: Array<ColumnDef<typeof treeFeatures, TreeNode, any>> = [
      { id: 'name', accessorKey: 'name', filterFn: 'includesString' },
      { id: 'department', accessorKey: 'department', filterFn: 'arrHas' },
      { id: 'salary', accessorKey: 'salary', filterFn: 'inNumberRange' },
    ]

    const allowedDepts = ['Eng 1', 'Eng 2', 'Sales', 'Ops']
    const pred = (n: TreeNode) =>
      n.salary >= 80000 && n.salary <= 170000 && allowedDepts.includes(n.department)

    for (const filterFromLeafRows of [false, true]) {
      for (const maxLeafRowFilterDepth of [0, 1, 2, 100]) {
        const table = constructTable<typeof treeFeatures, TreeNode>({
          features: treeFeatures,
          data: treeData,
          columns: treeCols,
          getRowId: (row) => row.id,
          getSubRows: (row) => row.subRows,
          filterFromLeafRows,
          maxLeafRowFilterDepth,
          initialState: {
            columnFilters: [
              { id: 'salary', value: [80000, 170000] },
              { id: 'department', value: allowedDepts },
            ],
          },
        })

        const coreSnapshot = snapshotRowSubRowIds(table.getCoreRowModel().rows)
        const filtered = table.getFilteredRowModel()

        // Both flatRows and rowsById start lazy on tree filters
        expect(
          typeof Object.getOwnPropertyDescriptor(filtered, 'flatRows')?.get,
        ).toBe('function')
        expect(
          typeof Object.getOwnPropertyDescriptor(filtered, 'rowsById')?.get,
        ).toBe('function')

        const expectedTree = refFilterTree(
          treeData,
          pred,
          filterFromLeafRows,
          maxLeafRowFilterDepth,
        )
        const expectedFlatIds = flattenIds(expectedTree)

        expect(filtered.rows.map((r) => r.id)).toEqual(
          expectedTree.map((n) => n.id),
        )
        expect(filtered.flatRows.map((r) => r.id)).toEqual(expectedFlatIds)
        expect(Object.keys(filtered.rowsById)).toEqual(expectedFlatIds)
        expect(Object.getPrototypeOf(filtered.rowsById)).toBeNull()

        // Extra initRowInstanceData feature must run on cloned parents too
        for (const r of filtered.flatRows) {
          expect(filtered.rowsById[r.id] === r).toBe(true)
          expect((r as unknown as { _customTag?: string })._customTag).toBe(
            'ok',
          )
        }

        // Core tree subRows must remain 100% unmutated
        expect(snapshotRowSubRowIds(table.getCoreRowModel().rows)).toEqual(
          coreSnapshot,
        )

        // Faceted unique values on department (excluding department filter, keeping salary filter)
        const salPred = (n: TreeNode) => n.salary >= 80000 && n.salary <= 170000
        const expectedFacetFlat = flattenIds(
          refFilterTree(
            treeData,
            salPred,
            filterFromLeafRows,
            maxLeafRowFilterDepth,
          ),
        )
        const deptFacetModel = table.getColumn('department')!.getFacetedRowModel()
        expect(deptFacetModel.flatRows.map((r) => r.id)).toEqual(
          expectedFacetFlat,
        )
      }
    }
  })
})
