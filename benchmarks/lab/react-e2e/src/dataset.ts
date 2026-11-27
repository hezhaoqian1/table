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
