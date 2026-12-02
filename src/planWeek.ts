export function monthDays(monthKey:string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) return []
  const [year, month] = monthKey.split('-').map(Number)
  const last = new Date(year, month, 0).getDate()
  return Array.from({length:last}, (_, index) => monthKey+'-'+String(index+1).padStart(2,'0'))
}

export function weekFromDate(date:string) {
  const day = Number(date.slice(-2))
  if (day <= 7) return 'W1'
  if (day <= 15) return 'W2'
  if (day <= 22) return 'W3'
  return 'W4'
}
