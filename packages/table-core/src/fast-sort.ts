/**
 * Opt-in core-level fast sorting sub-entry (`@tanstack/table-core/fast-sort`).
 *
 * Exposes `createFastSortedRowModel` as an on-demand subpath export (parallel
 * to `@tanstack/table-core/spreadsheet`) so tables that sort high-cardinality
 * ASCII string columns can opt into the 2-word prefix radix fast path without
 * adding any bytes to the root `@tanstack/table-core` bundle.
 *
 * Note: this is currently a core-only subpath export; apps using strict package
 * isolation should add `@tanstack/table-core` as a direct dependency when
 * importing `@tanstack/table-core/fast-sort`.
 */

export { createFastSortedRowModel } from './features/row-sorting/createFastSortedRowModel'
