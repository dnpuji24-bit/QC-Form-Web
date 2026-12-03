export const CULTIVATOR_TITLE = 'Pemeriksaan Kualitas Final Cultivator'
export const CULTIVATOR_INTERVAL = 'Mandor melakukan pemeriksaan setiap 1 jam.'
export const cultivatorChecks = [
  ['abLine', 'Sesuai AB Line'],
  ['guludan', 'Guludan Tertutup'],
  ['jalur', 'Jalur Air / Jalur Roda'],
] as const
export type CultivatorCheck = typeof cultivatorChecks[number][0]
export type CheckResult = '' | 'pass' | 'fail'
export const checkSymbols: Record<CheckResult, string> = { '': '', pass: '✓', fail: '×' }
export const cultivatorFields = [
  ['bkm', 'No. BKM'], ['date', 'Tanggal'], ['shift', 'Shift'], ['paddock', 'Paddock'],
] as const
export type CultivatorMeta = Record<typeof cultivatorFields[number][0] | 'notes' | 'mandor' | 'asisten', string>
export type CultivatorRow = { key: string; time: string; unit: string } & Record<CultivatorCheck, CheckResult>
export type CultivatorPhoto = { key: string; name: string; data: string; width: number; height: number }
export type CultivatorDraft = { id: string; meta: CultivatorMeta; rows: CultivatorRow[]; photos: CultivatorPhoto[] }

export function blankCultivatorRow(): CultivatorRow {
  return { key: crypto.randomUUID(), time: '', unit: '', abLine: '', guludan: '', jalur: '' }
}

export function newCultivatorDraft(): CultivatorDraft {
  return {
    id: 'QC-CULT-' + crypto.randomUUID(),
    meta: { bkm: '', date: '', shift: '', paddock: '', notes: '', mandor: '', asisten: '' },
    rows: [blankCultivatorRow()],
    photos: [],
  }
}

export function reportRows(draft: CultivatorDraft) {
  const rows = draft.rows.filter(row =>
    row.time || row.unit.trim() || cultivatorChecks.some(([key]) => row[key]))
  return rows.length ? rows : [blankCultivatorRow()]
}

export function cultivatorLabelValue(key: typeof cultivatorFields[number][0], value: string) {
  return key === 'date' && value ? value.split('-').reverse().join('/') : value
}

export function cultivatorFileName(draft: CultivatorDraft) {
  const reference = (draft.meta.bkm || draft.meta.paddock).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  return ['QC-Cultivator', reference, draft.meta.date].filter(Boolean).join('-')
}

export async function readCultivatorPhoto(file: File): Promise<CultivatorPhoto> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw Error('Foto tidak bisa disiapkan.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return {
      key: crypto.randomUUID(), name: file.name, data: canvas.toDataURL('image/jpeg', 0.85),
      width: canvas.width, height: canvas.height,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}
