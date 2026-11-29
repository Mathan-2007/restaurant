export const reportRanges = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['week', 'This week'],
  ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month'],
  ['3m', 'Last 3 months'], ['6m', 'Last 6 months'], ['year', 'This year'], ['lastyear', 'Last year'],
  ['all', 'All time'], ['custom', 'Custom dates'],
] as const

const dayMs = 86_400_000

function calendarDay(value: Date, format: Intl.DateTimeFormat) {
  const parts = Object.fromEntries(format.formatToParts(value).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(parts.year, parts.month - 1, parts.day)
}

function startOfDay(day: number, format: Intl.DateTimeFormat) {
  let before = day - dayMs * 2
  let after = day + dayMs * 2
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2)
    if (calendarDay(new Date(middle), format) < day) before = middle
    else after = middle
  }
  return new Date(after)
}

export function reportDates(
  range: string, from: string, to: string, now = new Date(),
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: timezone, calendar: 'gregory', year: 'numeric', month: 'numeric', day: 'numeric' })
  const today = calendarDay(now, format)
  const civil = new Date(today)
  const week = today - (civil.getUTCDay() + 6) % 7 * dayMs
  const month = (offset: number) => Date.UTC(civil.getUTCFullYear(), civil.getUTCMonth() + offset, 1)
  const year = (offset: number) => Date.UTC(civil.getUTCFullYear() + offset, 0, 1)
  const dates = (start: number, until?: number) => ({
    start: startOfDay(start, format),
    end: until === undefined ? now : new Date(startOfDay(until, format).getTime() - 1),
  })
  switch (range) {
    case 'today': return dates(today)
    case 'yesterday': return dates(today - dayMs, today)
    case '7d': return dates(today - 6 * dayMs)
    case 'week': return dates(week)
    case 'lastweek': return dates(week - 7 * dayMs, week)
    case 'month': return dates(month(0))
    case 'lastmonth': return dates(month(-1), month(0))
    case '3m': return dates(month(-2))
    case '6m': return dates(month(-5))
    case 'year': return dates(year(0))
    case 'lastyear': return dates(year(-1), year(0))
    case 'all': return { start: new Date(0), end: now }
    case 'custom': return dates(Date.parse(`${from}T00:00:00Z`), Date.parse(`${to}T00:00:00Z`) + dayMs)
    default: return dates(month(0))
  }
}
