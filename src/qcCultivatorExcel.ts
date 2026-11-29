
import ExcelJS from 'exceljs'
import {checkSymbols, CULTIVATOR_INTERVAL, CULTIVATOR_TITLE, cultivatorChecks, cultivatorFields, cultivatorFileName, reportRows} from './qcCultivator'
import type {CultivatorDraft} from './qcCultivator'

const navy = 'FF102C49'
const edge: Partial<ExcelJS.Border> = {style: 'thin', color: {argb: 'FFBDCDDA'}}
const grid: Partial<ExcelJS.Borders> = {top: edge, right: edge, bottom: edge, left: edge}
const shade = (argb: string): ExcelJS.Fill => ({type: 'pattern', pattern: 'solid', fgColor: {argb}})
const center: Partial<ExcelJS.Alignment> = {horizontal: 'center', vertical: 'middle', wrapText: true}

function header(cell: ExcelJS.Cell) {
  cell.font = {bold: true, color: {argb: 'FFFFFFFF'}}
  cell.fill = shade(navy)
  cell.alignment = center
  cell.border = grid
}

function excelTime(value: string) {
  if (!value) return null
  const [hours, minutes] = value.split(':').map(Number)
  return (hours * 60 + minutes) / 1440
}

export function buildCultivatorWorkbook(draft: CultivatorDraft) {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('QC Cultivator', {
    views: [{showGridLines: false}],
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      horizontalCentered: true,
      margins: {left: 0.47, right: 0.47, top: 0.47, bottom: 0.47, header: 0.2, footer: 0.2},
    },
  })
  sheet.columns = [20, 23, 23, 24, 28].map(width => ({width}))

  function merge(address: string, value: ExcelJS.CellValue, title = false) {
    sheet.mergeCells(address)
    const cell = sheet.getCell(address.split(':')[0])
    cell.value = value
    cell.border = grid
    cell.alignment = {...center, horizontal: 'left'}
    if (title) header(cell)
    return cell
  }

  merge('A1:E1', CULTIVATOR_TITLE.toUpperCase(), true)
  sheet.getRow(1).height = 28
  const idLabel = sheet.getCell('A2')
  idLabel.value = 'ID input'
  idLabel.font = {bold: true}
  idLabel.border = grid
  merge('B2:E2', draft.id)
  cultivatorFields.forEach(([key, label], index) => {
    const line = index + 3
    const title = sheet.getCell(line, 1)
    title.value = label
    title.font = {bold: true}
    title.border = grid
    const value = draft.meta[key]
    const cell = merge('B' + line + ':E' + line, key === 'date' && value ? new Date(value + 'T00:00:00Z') : value)
    if (key === 'date') cell.numFmt = 'dd/mm/yyyy'
    sheet.getRow(line).height = 19
  })
  merge('A8:A9', 'Jam pemeriksaan', true)
  merge('B8:B9', 'No. Unit', true)
  merge('C8:E8', 'Checklist (✓ / ×)', true)
  sheet.getRow(9).height = 23
  cultivatorChecks.forEach(([, label], index) => {
    const cell = sheet.getCell(9, index + 3)
    cell.value = label
    header(cell)
  })

  let line = 10
  for (const entry of reportRows(draft)) {
    const row = sheet.getRow(line++)
    row.values = [excelTime(entry.time), entry.unit.trim(), ...cultivatorChecks.map(([key]) => checkSymbols[entry[key]])]
    row.height = 19
    row.getCell(1).numFmt = 'hh:mm'
    row.getCell(2).numFmt = '@'
    for (let column = 1; column <= 5; column++) {
      const cell = row.getCell(column)
      cell.border = grid
      cell.alignment = center
      if (column >= 3 && cell.value === checkSymbols.pass) cell.fill = shade('FFE1F3E9')
      if (column >= 3 && cell.value === checkSymbols.fail) cell.fill = shade('FFFCE8EA')
    }
  }

  line++
  merge('A' + line + ':E' + line, 'Catatan', true)
  line++
  const noteRows = Math.max(2, draft.meta.notes.split('\n').reduce((sum, text) => sum + Math.max(1, Math.ceil(text.length / 100)), 0))
  merge('A' + line + ':E' + (line + noteRows - 1), draft.meta.notes)
  for (let index = 0; index < noteRows; index++) sheet.getRow(line + index).height = 17
  line += noteRows
  merge('A' + line + ':E' + line, '* ' + CULTIVATOR_INTERVAL).font = {italic: true}
  line += 2
  merge('A' + line + ':E' + line, 'TTD dan Nama', true)
  line++
  for (const [left, right, name, label] of [['A', 'B', draft.meta.mandor, 'Mandor'], ['C', 'E', draft.meta.asisten, 'Asisten']]) {
    merge(left + line + ':' + right + line, '')
    merge(left + (line + 1) + ':' + right + (line + 1), name).alignment = center
    merge(left + (line + 2) + ':' + right + (line + 2), label).alignment = center
  }
  sheet.getRow(line).height = 36
  line += 4

  if (draft.photos.length) {
    merge('A' + line + ':E' + line, 'Foto pemeriksaan', true)
    line++
    for (let index = 0; index < draft.photos.length; index += 2) {
      sheet.getRow(line).height = 128
      sheet.getRow(line + 1).height = 32
      draft.photos.slice(index, index + 2).forEach((photo, offset) => {
        const [left, right] = offset ? ['C', 'E'] : ['A', 'B']
        merge(left + line + ':' + right + line, '')
        merge(left + (line + 1) + ':' + right + (line + 1), ['Foto ' + (index + offset + 1), photo.name].filter(Boolean).join(' · ')).alignment = center
        const scale = Math.min(260 / photo.width, 158 / photo.height)
        const id = book.addImage({base64: photo.data, extension: 'jpeg'})
        sheet.addImage(id, {
          tl: {col: offset * 2 + 0.05, row: line - 1 + 0.025},
          ext: {width: Math.round(photo.width * scale), height: Math.round(photo.height * scale)},
          editAs: 'oneCell',
        })
      })
      line += 2
    }
  }
  return book
}

export async function exportCultivator(draft: CultivatorDraft) {
  const bytes = await buildCultivatorWorkbook(draft).xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([bytes], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
  const link = document.createElement('a')
  link.href = url
  link.download = cultivatorFileName(draft) + '.xlsx'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
