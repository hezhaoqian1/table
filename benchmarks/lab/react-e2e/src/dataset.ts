/**
 * Deterministic employee dataset generator matching `benchmarks/lab/run-bench.mjs`
 * byte-for-byte (Mulberry32 PRNG, default seed = 20260401, count = 100_000).
 */

export interface EmployeeRow {
  id: string
  name: string
  department: string
  region: string
  role: string
  salary: number | null
  bonus: number
  age: number
  score: number
  rating: number
  tenure: number
  city: string
  status: string
  email: string
  notes: string
  sparseNotes: null
  createdAt: Date
}

function createRng(seed: number): () => number {
  let state = seed >>> 0
  return function next(): number {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(rng: () => number, arr: ReadonlyArray<T>): T {
  return arr[Math.floor(rng() * arr.length)]!
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

const FIRST_NAMES = [
  'Alice',
  'Bob',
  'Carol',
  'David',
  'Elena',
  'Frank',
  'Grace',
  'Henry',
  'Iris',
  'Jack',
  'Kira',
  'Liam',
  'Maya',
  'Noah',
  'Olivia',
  'Priya',
  'Quinn',
  'Rafael',
  'Sofia',
  'Tariq',
] as const

const LAST_NAMES = [
  'Anderson',
  'Brooks',
  'Chen',
  'Diaz',
  'Evans',
  'Foster',
  'Garcia',
  'Huang',
  'Ibrahim',
  'Jensen',
  'Kim',
  'Lopez',
  'Miller',
  'Nakamura',
  'Okafor',
  'Patel',
  'Rivera',
  'Singh',
  'Taylor',
  'Weber',
] as const

const DEPARTMENTS = [
  'Engineering 1',
  'Engineering 2',
  'Engineering 10',
  'Sales 1',
  'Sales 2',
  'Finance',
  'Operations',
  'Research',
] as const

const REGIONS = ['NA', 'EU', 'APAC', 'LATAM', 'MEA'] as const

const ROLES = [
  'Staff',
  'Senior',
  'Principal',
  'Lead',
  'Manager',
  'Director',
  'Analyst',
  'Associate',
  'Specialist',
  'Architect',
] as const

const CITIES = [
  'Austin',
  'Berlin',
  'Chicago',
  'Dublin',
  'Edinburgh',
  'Frankfurt',
  'Geneva',
  'Helsinki',
  'Istanbul',
  'Jakarta',
  'Kyoto',
  'London',
  'Madrid',
  'Nairobi',
  'Oslo',
  'Paris',
  'Quebec',
  'Rome',
  'Seattle',
  'Tokyo',
  'Utrecht',
  'Vienna',
  'Warsaw',
  'Zurich',
] as const

const STATUSES = ['active', 'remote', 'leave', 'contract'] as const

const NOTES_TEMPLATES = [
  'Q4 platform migration lead for core pipeline',
  'Handles enterprise customer onboarding and SLA',
  'Focus on latency reduction and memory profiling',
  'Coordinates regional compliance and audit metrics',
  'Maintains search indexing and analytics dashboards',
  'Owns billing reconciliation and revenue forecasts',
] as const

export function generateEmployeeDataset(
  count = 100_000,
  seed = 20260401,
): Array<EmployeeRow> {
  const rng = createRng(seed)
  const rows = new Array<EmployeeRow>(count)
  const baseTs = Date.UTC(2018, 0, 1)
  const spanMs = 8 * 365 * 24 * 60 * 60 * 1000

  for (let i = 0; i < count; i++) {
    const first = pick(rng, FIRST_NAMES)
    const last = pick(rng, LAST_NAMES)
    const badge = randInt(rng, 1, 2500)
    const department = pick(rng, DEPARTMENTS)
    const region = pick(rng, REGIONS)
    const role = pick(rng, ROLES)
    const city = pick(rng, CITIES)
    const status = pick(rng, STATUSES)
    const isNullSalary = rng() < 0.02
    const salary = isNullSalary ? null : randInt(rng, 45000, 260000)
    const bonus = randInt(rng, 0, 40000)
    const age = randInt(rng, 21, 68)
    const score = Math.round(rng() * 10000) / 100
    const rating = Math.round((1 + rng() * 4) * 10) / 10
    const tenure = randInt(rng, 0, 25)
    const createdAt = new Date(baseTs + Math.floor(rng() * spanMs))
    const name = `${first} ${last} ${badge}`
    const email = `${first.toLowerCase()}.${last.toLowerCase()}${badge}@example.com`
    const notes = `${pick(rng, NOTES_TEMPLATES)} #${badge % 97}`

    rows[i] = {
      id: `EMP-${i}`,
      name,
      department,
      region,
      role,
      salary,
      bonus,
      age,
      score,
      rating,
      tenure,
      city,
      status,
      email,
      notes,
      sparseNotes: null,
      createdAt,
    }
  }

  return rows
}

/**
 * Lightweight 15-column row shape for the 1,000,000-row virtualized scroll benchmark.
 * Reuses pooled strings and Smi integers so raw dataset generation takes < 300ms and
 * keeps baseline heap lean (~100-150 MB), isolating TanStack Table mount + scroll overhead.
 */
export interface Scroll1mRow {
  id: number
  name: string
  dept: string
  region: string
  role: string
  city: string
  status: string
  salary: number
  bonus: number
  age: number
  score: number
  rating: number
  tenure: number
  team: string
  notes: string
}

const FULL_NAMES_POOL: ReadonlyArray<string> = (() => {
  const pool: Array<string> = []
  for (let i = 0; i < FIRST_NAMES.length; i++) {
    for (let j = 0; j < LAST_NAMES.length; j++) {
      pool.push(`${FIRST_NAMES[i]} ${LAST_NAMES[j]}`)
    }
  }
  return pool
})()

const TEAMS_POOL: ReadonlyArray<string> = Array.from(
  { length: 32 },
  (_, i) => `Team-${String(i + 1).padStart(2, '0')}`,
)

const SCROLL_NOTES_POOL: ReadonlyArray<string> = (() => {
  const pool: Array<string> = []
  for (let i = 0; i < NOTES_TEMPLATES.length; i++) {
    for (let q = 1; q <= 4; q++) {
      pool.push(`${NOTES_TEMPLATES[i]} [Q${q}]`)
    }
  }
  return pool
})()

export function generateScroll1mDataset(
  count = 1_000_000,
  seed = 20260401,
): Array<Scroll1mRow> {
  let state = (seed >>> 0) || 1
  const rows = new Array<Scroll1mRow>(count)
  const nameLen = FULL_NAMES_POOL.length
  const deptLen = DEPARTMENTS.length
  const regionLen = REGIONS.length
  const roleLen = ROLES.length
  const cityLen = CITIES.length
  const statusLen = STATUSES.length
  const teamLen = TEAMS_POOL.length
  const notesLen = SCROLL_NOTES_POOL.length

  for (let i = 0; i < count; i++) {
    // Fast inline xorshift32 (2 draws per row -> 64 bits of deterministic entropy)
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    const r1 = state >>> 0

    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    const r2 = state >>> 0

    rows[i] = {
      id: i,
      name: FULL_NAMES_POOL[r1 % nameLen]!,
      dept: DEPARTMENTS[(r1 >>> 9) % deptLen]!,
      region: REGIONS[(r1 >>> 12) % regionLen]!,
      role: ROLES[(r1 >>> 15) % roleLen]!,
      city: CITIES[(r1 >>> 19) % cityLen]!,
      status: STATUSES[(r1 >>> 24) % statusLen]!,
      salary: 45000 + (r2 % 215001),
      bonus: (r2 >>> 8) % 40001,
      age: 21 + ((r1 >>> 26) % 48),
      score: (r2 >>> 14) % 10001,
      rating: 10 + ((r2 >>> 20) % 41),
      tenure: (r2 >>> 26) % 26,
      team: TEAMS_POOL[(r1 >>> 4) % teamLen]!,
      notes: SCROLL_NOTES_POOL[(r2 >>> 3) % notesLen]!,
    }
  }

  return rows
}
