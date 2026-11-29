import { describe, expect, it } from 'vitest'
import {
  constructTable,
  createColumnHelper,
  rowSelectionFeature,
  tableFeatures,
} from '../../src'
import { getCellSpanIndex } from '../../src/core/featureStubs'
import {
  cellSelectionFeature,
  cellSpanningFeature,
} from '../../src/spreadsheet'
import { testFeatures } from '../fixtures/features'
import type { DeepKeys, DeepValue, Table, Table_Internal } from '../../src'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false
type Expect<T extends true> = T

interface ComplexRow {
  id: string
  createdAt: Date
  pattern: RegExp
  tagsMap: Map<string, number>
  readonlyTagsMap: ReadonlyMap<string, number>
  flags: Set<string>
  readonlyFlags: ReadonlySet<string>
  weakMap: WeakMap<object, string>
  weakSet: WeakSet<object>
  pending: Promise<string>
  buffer: ArrayBuffer
  bytes: Uint8Array
  view: DataView
  format: (value: number) => string
  address: {
    city: string
    zip?: number
  }
  optionalProfile?: {
    nickname: string
    website?: string
  }
  items: Array<{ sku: string }>
}

describe('PR-9 type-safety regressions', () => {
  it('excludes built-in JS objects and functions from DeepKeys recursion while keeping leaf and nested keys', () => {
    type ExpectedKeys =
      | 'id'
      | 'createdAt'
      | 'pattern'
      | 'tagsMap'
      | 'readonlyTagsMap'
      | 'flags'
      | 'readonlyFlags'
      | 'weakMap'
      | 'weakSet'
      | 'pending'
      | 'buffer'
      | 'bytes'
      | 'view'
      | 'format'
      | 'address'
      | 'address.city'
      | 'address.zip'
      | 'optionalProfile'
      | 'optionalProfile.nickname'
      | 'optionalProfile.website'
      | 'items'
      | 'items.sku'

    true satisfies Expect<Equal<DeepKeys<ComplexRow>, ExpectedKeys>>

    // Built-in method/property paths must NOT appear in DeepKeys
    true satisfies Expect<
      Extract<
        DeepKeys<ComplexRow>,
        | 'createdAt.getTime'
        | 'pattern.exec'
        | 'tagsMap.get'
        | 'readonlyTagsMap.has'
        | 'flags.add'
        | 'readonlyFlags.values'
        | 'weakMap.set'
        | 'weakSet.delete'
        | 'pending.then'
        | 'buffer.byteLength'
        | 'bytes.subarray'
        | 'view.getInt32'
        | 'format.apply'
      > extends never
        ? true
        : false
    >

    // Plain rows matching Error's structural shape ({ name, message }) must NOT collapse
    true satisfies Expect<
      Equal<
        DeepKeys<{ id: string; name: string; message: string }>,
        'id' | 'name' | 'message'
      >
    >

    // Record<string, any> must NOT collapse to never via structural match with ArrayBufferView
    true satisfies Expect<Equal<DeepKeys<Record<string, any>>, string>>
    true satisfies Expect<
      Equal<
        DeepKeys<{ id: string; extra: Record<string, any> }>,
        'id' | 'extra' | `extra.${string}`
      >
    >

    // Union, array-of-builtin, and tuple-with-builtin distribution
    true satisfies Expect<Equal<DeepKeys<Date | null | undefined>, never>>
    true satisfies Expect<Equal<DeepKeys<{ a: string } | RegExp>, 'a'>>
    true satisfies Expect<Equal<DeepKeys<Array<Date>>, never>>
    true satisfies Expect<
      Equal<
        DeepKeys<[Date, { code: number }, (x: number) => void]>,
        0 | 1 | 2 | '1.code'
      >
    >

    // Tuple and unknown/any/primitive edge cases remain intact
    true satisfies Expect<
      Equal<DeepKeys<[string, { code: number }]>, 0 | 1 | '1.code'>
    >
    true satisfies Expect<Equal<DeepKeys<unknown>, string>>
    true satisfies Expect<Equal<DeepKeys<string | number | null>, never>>

    // DeepValue preserves exact built-in and nested value types
    true satisfies Expect<Equal<DeepValue<ComplexRow, 'createdAt'>, Date>>
    true satisfies Expect<
      Equal<DeepValue<ComplexRow, 'tagsMap'>, Map<string, number>>
    >
    true satisfies Expect<Equal<DeepValue<ComplexRow, 'bytes'>, Uint8Array>>
    true satisfies Expect<
      Equal<DeepValue<ComplexRow, 'format'>, (value: number) => string>
    >
    true satisfies Expect<Equal<DeepValue<ComplexRow, 'address.city'>, string>>
    true satisfies Expect<
      Equal<DeepValue<ComplexRow, 'optionalProfile.nickname'>, string | undefined>
    >

    expect(true).toBe(true)
  })

  it('infers exact values in createColumnHelper.accessor and rejects built-in prototype paths', () => {
    const features = tableFeatures({ rowSelectionFeature })
    const helper = createColumnHelper<typeof features, ComplexRow>()

    const validCols = [
      helper.accessor('createdAt', {
        cell: (info) => {
          const date: Date = info.getValue()
          return date.toISOString()
        },
      }),
      helper.accessor('tagsMap', {
        cell: (info) => {
          const map: Map<string, number> = info.getValue()
          return map.size
        },
      }),
      helper.accessor('address.city', {
        cell: (info) => {
          const city: string = info.getValue()
          return city
        },
      }),
      helper.accessor('optionalProfile.nickname', {
        cell: (info) => {
          const nick: string | undefined = info.getValue()
          return nick ?? ''
        },
      }),
    ]

    const rejectedCols = [
      // @ts-expect-error - RegExp methods are excluded from DeepKeys
      helper.accessor('pattern.exec', {}),
      // @ts-expect-error - Map methods are excluded from DeepKeys
      helper.accessor('tagsMap.get', {}),
      // @ts-expect-error - Function prototype methods are excluded from DeepKeys
      helper.accessor('format.apply', {}),
      // @ts-expect-error - TypedArray properties are excluded from DeepKeys
      helper.accessor('bytes.byteLength', {}),
      // @ts-expect-error - Promise methods are excluded from DeepKeys
      helper.accessor('pending.then', {}),
    ]

    expect(validCols).toHaveLength(4)
    expect(rejectedCols).toHaveLength(5)
  })

  it('keeps internal selection slots off core Table while typing them on feature tables and Table_Internal', () => {
    const selFeatures = tableFeatures({
      rowSelectionFeature,
      cellSelectionFeature,
      cellSpanningFeature,
    })

    type CorePublicTable = Table<Record<never, never>, ComplexRow>
    type FeaturePublicTable = Table<typeof selFeatures, ComplexRow>
    type InternalTable = Table_Internal<typeof selFeatures, ComplexRow>

    // Core public Table (without selection features) must NOT expose internal selection slots
    true satisfies Expect<
      '_lastSelectedRowId' extends keyof CorePublicTable ? false : true
    >
    true satisfies Expect<
      '_isSelectingCells' extends keyof CorePublicTable ? false : true
    >
    // Feature public Table exposes feature-owned @internal slots, and Table_Internal types them optionally
    true satisfies Expect<
      Equal<FeaturePublicTable['_lastSelectedRowId'], string | null>
    >
    true satisfies Expect<Equal<FeaturePublicTable['_isSelectingCells'], boolean>>
    true satisfies Expect<
      Equal<InternalTable['_lastSelectedRowId'], string | null | undefined>
    >
    true satisfies Expect<
      Equal<InternalTable['_isSelectingCells'], boolean | undefined>
    >

    expect(true).toBe(true)
  })

  it('resolves getCellSpanIndex feature stub cleanly with and without cellSpanningFeature', () => {
    interface SimpleRow {
      id: string
      group: string
    }

    const rows: Array<SimpleRow> = [
      { id: 'a', group: 'G1' },
      { id: 'b', group: 'G1' },
    ]

    const withoutSpan = testFeatures({ cellSelectionFeature })
    const tableWithoutSpan = constructTable({
      features: withoutSpan,
      data: rows,
      columns: [{ id: 'group', accessorKey: 'group' }],
      getRowId: (r) => r.id,
    })

    expect(
      getCellSpanIndex(
        tableWithoutSpan as unknown as Table_Internal<
          typeof withoutSpan,
          SimpleRow
        >,
      ),
    ).toBeUndefined()
    expect(tableWithoutSpan.getCellSelectionMergeBounds()).toEqual([])

    const withSpan = testFeatures({
      cellSelectionFeature,
      cellSpanningFeature,
    })
    const tableWithSpan = constructTable({
      features: withSpan,
      data: rows,
      columns: [{ id: 'group', accessorKey: 'group', spanRows: true }],
      getRowId: (r) => r.id,
    })

    const index = getCellSpanIndex(
      tableWithSpan as unknown as Table_Internal<typeof withSpan, SimpleRow>,
    )
    expect(index).toBe(tableWithSpan.getCellSpanIndex())
    expect(tableWithSpan.getCellSelectionMergeBounds()).toEqual([
      { minRowIndex: 0, maxRowIndex: 1, minColumnIndex: 0, maxColumnIndex: 0 },
    ])
  })
})
