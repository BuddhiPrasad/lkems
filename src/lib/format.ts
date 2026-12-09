const dateFmt = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium' })
const dateTimeFmt = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short' })
const lkr = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', maximumFractionDigits: 2 })

export const fmtDate = (v?: string | null) => (v ? dateFmt.format(new Date(v)) : '—')
export const fmtDateTime = (v?: string | null) => (v ? dateTimeFmt.format(new Date(v)) : '—')
export const fmtLKR = (v?: number | null) => (v == null ? '—' : lkr.format(v))
export const fullName = (r: { first_name?: string | null; last_name?: string | null }) =>
  [r.first_name, r.last_name].filter(Boolean).join(' ') || '—'

/** Age in whole years on a given date (default today). */
export function ageOn(dob: string, on: Date = new Date()): number {
  const d = new Date(dob)
  let age = on.getFullYear() - d.getFullYear()
  const m = on.getMonth() - d.getMonth()
  if (m < 0 || (m === 0 && on.getDate() < d.getDate())) age--
  return age
}

/** datetime-local input <-> ISO string */
export const toLocalInput = (iso?: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null)
