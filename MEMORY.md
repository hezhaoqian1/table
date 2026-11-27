# Lab Memory & Persistent Agent Registry

- **Repository**: `https://github.com/TanStack/table` (`@tanstack/table-core` v9.3.1)
- **Workspace**: `D:\oss-labs\tanstack-table`
- **Active Branch**: `ai-lab/table-core-perf` (branched from `main` @ `6d48b56f`)
- **Session Start**: `2026-11-27 12:22 +08:00`

## Persistent Subagents (REUSE via `send_message`, NEVER destroy/recreate)

| Slot | Name | Role | `conversationId` | Ownership |
| --- | --- | --- | --- | --- |
| 1 | `table-core-agent` | Core Engine Engineer | `4024544e-656e-4f42-b80b-8195f8022596` | `packages/table-core/src/` only (no commits) |
| 2 | `table-bench-fuzz-agent` | Benchmark & Fuzzing Engineer | `08b4a4d5-73d0-4437-8fa0-1dd607b31256` | `packages/table-core/tests/lab/` & `benchmarks/lab/` only (no commits) |
| 3 | `reviewer-agent` | Read-Only Red-Team Reviewer | `df75e0c2-b838-46d5-a0f5-62e2f3f46529` | Read-only audit & line-by-line `git diff` review (`APPROVE` / `REQUEST_CHANGES`) |

## Daemon Heartbeat
- **Task ID**: `e26a9791-401f-4e78-bcd0-919634e2f637/task-3`
- **Schedule**: `*/5 * * * *` (`IsDaemon: true`)

## Windows Toolchain Notes
- Node: `v24.19.0`
- PowerShell blocks `pnpm.ps1`; global `pnpm.cmd` hits pnpm v12 self-exec shim bug on Windows.
- Working native `pnpm` executable (v12.6.0) — prepend its directory to `PATH` so `tsdown` and `publint --strict` (`pnpm pack`) also resolve cleanly:
  ```powershell
  $pnpmDir = 'D:\.pnpm-store\v11\links\@pnpm\exe.win32-x64\12.6.0\bc99b03d18afd872f7b487ee1d8a62d1ce0cb268dab51614e43f30aae446b37b\node_modules\@pnpm\exe.win32-x64'
  $env:PATH = "$pnpmDir;$env:PATH"
  $env:npm_config_manage_package_manager_versions='false'
  $env:pnpm_config_manage_package_manager_versions='false'
  pnpm --config.manage-package-manager-versions=false ...
  ```
- Direct package bin scripts in `packages/table-core` (`vitest`, `tsc`, `eslint`, `tsdown`, `publint`) and root (`size-limit`, `knip`, `sherif`) are used for verification.

## Hard Architectural Constraints (`packages/table-core`)
1. **Feature Isolation (`packages/table-core/eslint.config.js`)**: `import/no-restricted-paths` forbids direct cross-feature imports (except `.types.ts` and the explicit `featureDependencies` map). Cross-feature calls MUST route through `src/core/featureStubs.ts`.
2. **Bundle Size Budgets (`package.json` `size-limit`)**:
   - `@tanstack/table-core (everything)` <= `30 KB`
   - `constructTable (core features only)` <= `6 KB`
   - `filterFn_includesString` / `sortFn_text` / `aggregationFn_sum` <= `300 B` each
3. **100% Backward Compatibility & Framework Agnosticism**: Zero framework runtime imports, zero weakened tests, zero `any`/`@ts-ignore`/`eslint-disable` regressions.
4. **Commit Gate**: Full native tests + lab fuzz/edge tests + `test:types` (including `tsconfig.declaration-emit.json`) + `test:eslint` + `build` + `test:build` (`publint --strict`) + `size-limit` + `reviewer-agent` explicit `APPROVE`.
5. **Resource & Concurrency Cap (Mandatory Ops Policy)**:
   - Vitest ALWAYS uses `--maxWorkers=2` (max) or `--maxWorkers=1` (targeted).
   - Strict **single-heavy-task mutex**: only 1 heavy task (`vitest`, `tsc`, `eslint`, `build`, `size-limit`, or benchmark) runs at a time, serialized through the coordinator.
   - Zero watch modes, dev servers, or browsers; use `--scale=10k` for intermediate benchmark checks and reserve 100k for single serialized milestone runs.

## Commit Log & Current Round
- **Round**: Round 6 active — Real-browser 100k virtualized React 19 Playwright E2E (`main` vs `ai-lab` with 3-layer attribution) & `compareBasic` null-ordering parity fix approved & committing/pushing; immediately resuming PR-6 (100k 3-Level Grouping & Aggregation Round 2)
- **Commits landed**: 6 (PR-0 `4795bd74`, PR-1 `321a37e1`, PR-2 `13b454fe`, PR-4 `140e0a93`, plus `compareBasic` null-ordering fix & React 100k E2E harness committing & pushing to `github ai-lab/table-core-perf` now)
- **Push Policy**: Always run `git push github ai-lab/table-core-perf` immediately after EVERY commit. Never commit `dist*/` build artifacts.
- **Active Track**: PR-6 3-Level Grouping & Aggregation Round 2 (fix `leafRows` order + trim brotli `<= +450 B` + eliminate hot-loop `hasOwnProperty.call` + re-verify in real Chromium E2E!) → PR-3 Row/Column Pinning (flips all 10 remaining `it.fails`!) → PR-7 Selection → PR-8 Boundaries → PR-9 TS Generics
- **Last `HOURLY_BRIEF.md` update**: `2026-11-27 22:14 +08:00` (Same-machine `main` vs `ai-lab` 100k Chromium E2E + 3-layer attribution)
