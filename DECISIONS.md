# Architectural Decisions & Human Directives Log

This file records every human review/steering decision and every major coordinator architectural decision.

## 2026-11-27 — Round 0 Bootstrap Directives
- **Branch policy**: All lab work stays strictly on `ai-lab/table-core-perf` (branched from `main` @ `6d48b56f`). `main` is never modified.
- **Scope**: Focus on `@tanstack/table-core` (`packages/table-core`, v9.3.1), preserving 100% framework-agnosticism, full adapter compatibility, strict `eslint` feature isolation (`featureStubs.ts`), and `size-limit` budgets.
- **Quality gate**: Every commit requires (1) 100% green native + lab tests, typecheck (`tsc` + declaration-emit), eslint, build, `publint --strict`, `size-limit`, and (2) read-only `reviewer-agent` explicit `APPROVE`.
- **Untouched baseline first**: No edits to `packages/table-core/src/` until native baseline tests + 10k/100k microbenchmarks are measured and recorded in `BASELINE.md`.

## 2026-11-27 13:06 +08:00 — [RESOURCE CONSTRAINT · MANDATORY OPS DIRECTIVE]
Host machine is running 10 concurrent projects (~93% commit memory, 100% CPU). All agents MUST obey these hard limits for the entire session (without changing quality or evolution goals):
1. **Concurrency caps**:
   - **Vitest**: ALWAYS pass `--maxWorkers=2` (or `--maxWorkers=1` for targeted single-file tests). Never run unbounded workers.
   - **`tsc` / `eslint` / `tsdown` / `size-limit` / `publint`**: At most **1 instance** running at any time.
2. **Global single-heavy-task mutex**:
   - Only **1 heavy task** (full Vitest suite, benchmark run, build, typecheck, or lint) may execute at a time across the entire project.
   - Subagents MUST NOT launch full test suites, builds, or 100k benchmarks concurrently; they must queue with the coordinator (main thread) before running any heavy command, and let the coordinator execute serialized full verification gates.
3. **Zero lingering processes & lightweight iteration**:
   - Never run watch mode, dev servers, or browser instances.
   - Use small-scale benchmark parameters (`--scale=10k`, reduced iterations) for fast checks; run 100k measurements only as a single serialized, coordinator-scheduled step.
4. **Synced to all 3 persistent subagents** (`table-core-agent`, `table-bench-fuzz-agent`, `reviewer-agent`).

## 2026-11-27 13:40 +08:00 — [HOUR-2 STEERING DIRECTIVE]
1. **Non-negotiable invariants**: Keep `@tanstack/table-core` 100% framework-agnostic (zero React/Vue/Solid/etc. runtime coupling) and 100% backward-compatible across all public Feature APIs and TypeScript generics (`tsc` + `tsconfig.declaration-emit.json` + `size-limit` + `eslint` feature isolation).
2. **Hour-2 Priority Focus**:
   - **Primary (Track A)**: **100k-row multi-column sorting + multi-level grouping/aggregation hot-path allocation reduction & speedup** (immediately after PR-0 baseline lock & PR-1 cache-consistency foundation: prioritize PR-4 Schwartzian sorting + single-pass `compareAlphanumeric`, PR-2 2M-cell global-filter storm elimination, PR-5 filter/facet GC reduction, PR-6 grouping/aggregation hot-path speedup).
   - **Secondary (Track B)**: **Irregular deep tree `subRows` + cross-page multi-selection + filter/faceting consistency boundary hardening** (PR-7 `selectRowsRecursively` / `cellSelection` Page 2+ / `getIsAllRowsSelected`, PR-8 `subRows`/pagination/faceting/NaN/Symbol boundaries).
3. **Ops compliance maintained**: Strictly serialized single heavy task (`--maxWorkers=2` max, `--maxWorkers=1` targeted) under host memory/CPU cap.
4. **Synced to all 3 persistent subagents** via `send_message`.

*(Subsequent hourly human decisions will be appended here with timestamp and synced immediately to all 3 persistent subagents.)*
