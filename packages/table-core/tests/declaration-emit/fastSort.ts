import {
  createCoreRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  tableOptions,
} from '../../src'
import { createFastSortedRowModel } from '../../src/fast-sort'
import type { Table } from '../../src'

type Assert<T extends true> = T
type IsAny<T> = 0 extends 1 & T ? true : false

interface FastSortRow {
  id: number
  name: string
  score: number
}

export const fastSortFeatures = tableFeatures({
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createFastSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
  },
})

export const fastSortTableOptions = tableOptions({
  features: fastSortFeatures,
  data: [] as Array<FastSortRow>,
  columns: [
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'score', header: 'Score' },
  ],
})

type FastSortTable = Table<typeof fastSortFeatures, FastSortRow>

true satisfies Assert<
  IsAny<typeof fastSortFeatures> extends false ? true : false
>
true satisfies Assert<
  IsAny<typeof fastSortTableOptions> extends false ? true : false
>
true satisfies Assert<
  FastSortTable['getSortedRowModel'] extends () => {
    rows: Array<unknown>
  }
    ? true
    : false
>
