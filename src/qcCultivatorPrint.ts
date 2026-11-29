
import type {CultivatorDraft, CultivatorPhoto, CultivatorRow} from './qcCultivator'
import {
  checkSymbols, CULTIVATOR_INTERVAL, CULTIVATOR_TITLE, cultivatorChecks, cultivatorFields,
  cultivatorFileName, cultivatorLabelValue, reportRows,
} from './qcCultivator'
import {openQcPrintDialog} from './qcNativeReportPrint'

const pxPerMm = 96 / 25.4
// Reserve a small margin for native print rounding on both A4 and Letter.
const printMaximumHeight = 251 * pxPerMm
type PrintForm = { panel: HTMLElement; pageNumber: HTMLElement; rows: HTMLTableSectionElement }
type PrintGallery = { section: HTMLElement; grid: HTMLElement; rows: number }

function createPrintForm(doc: Document, draft: CultivatorDraft): PrintForm {
  const panel = doc.createElement('article')
  panel.className = 'print-form'
  panel.innerHTML = '<h1 class="print-title"></h1><div class="print-page-details"><p class="print-page-number">Halaman 1 dari 1</p></div>' +
    '<div class="print-meta"></div>' +
    '<table class="print-table"><thead><tr><th rowspan="2">Jam<sup>*</sup><br>pemeriksaan</th>' +
    '<th rowspan="2">No. Unit</th><th colspan="3">Checklist (✓ / ×)</th></tr><tr></tr></thead><tbody></tbody></table>' +
    '<div class="print-notes"></div><p class="print-note"></p>' +
    '<table class="print-signatures"><thead><tr><th colspan="2">TTD dan Nama</th></tr></thead><tbody>' +
    '<tr class="sign-space"><td></td><td></td></tr><tr class="signature-names"><td></td><td></td></tr>' +
    '<tr><td>Mandor</td><td>Asisten</td></tr></tbody></table>'
  panel.querySelector('.print-title')!.textContent = CULTIVATOR_TITLE
  const meta = panel.querySelector('.print-meta')!
  for (const [key, label] of cultivatorFields) {
    const field = doc.createElement('div')
    const title = doc.createElement('strong')
    title.textContent = label
    const value = doc.createElement('span')
    value.textContent = cultivatorLabelValue(key, draft.meta[key])
    field.append(title, value)
    meta.append(field)
  }
  const id = doc.createElement('div')
  id.className = 'print-id'
  const idLabel = doc.createElement('strong')
  idLabel.textContent = 'ID input'
  const idValue = doc.createElement('span')
  idValue.textContent = draft.id
  id.append(idLabel, idValue)
  panel.querySelector('.print-page-details')!.prepend(id)
  for (const [, label] of cultivatorChecks) {
    const header = doc.createElement('th')
    header.textContent = label
    panel.querySelector('.print-table thead tr:last-child')!.append(header)
  }
  panel.querySelector('.print-notes')!.textContent = 'Catatan\n' + draft.meta.notes
  panel.querySelector('.print-note')!.textContent = '* ' + CULTIVATOR_INTERVAL
  const names = panel.querySelectorAll('.signature-names td')
  names[0].textContent = draft.meta.mandor
  names[1].textContent = draft.meta.asisten
  return {panel, pageNumber: panel.querySelector('.print-page-number')!, rows: panel.querySelector('.print-table tbody')!}
}

function appendPrintPhotos(doc: Document, form: PrintForm, attachments: CultivatorPhoto[]): PrintGallery {
  const section = doc.createElement('section')
  const title = doc.createElement('h2')
  title.className = 'print-photo-heading'
  title.textContent = 'Foto pemeriksaan'
  const grid = doc.createElement('div')
  grid.className = 'print-photo-grid'
  const count = attachments.length
  const columns = count <= 4 ? count : count <= 8 ? 4 : count <= 15 ? 5 : 6
  grid.style.setProperty('--photo-columns', String(columns))
  grid.classList.toggle('is-single', count === 1)
  attachments.forEach((photo, index) => {
    const figure = doc.createElement('figure')
    const image = doc.createElement('img')
    const caption = doc.createElement('figcaption')
    image.src = photo.data
    image.alt = 'Foto ' + (index + 1)
    caption.textContent = [image.alt, photo.name].filter(Boolean).join(' · ')
    figure.append(image, caption)
    grid.append(figure)
  })
  section.append(title, grid)
  form.panel.append(section)
  return {section, grid, rows: Math.ceil(count / columns)}
}

function addPrintRow(form: PrintForm, entry: CultivatorRow) {
  const line = form.rows.insertRow()
  for (const value of [entry.time, entry.unit.trim(), ...cultivatorChecks.map(([key]) => checkSymbols[entry[key]])]) {
    line.insertCell().textContent = value
  }
  return line
}

function printHeight(form: PrintForm) {
  return form.panel.getBoundingClientRect().height
}

function fillPrintRows(form: PrintForm, entries: CultivatorRow[], start: number, end: number) {
  form.rows.replaceChildren()
  let index = start
  for (; index < end; index++) {
    const line = addPrintRow(form, entries[index])
    if (printHeight(form) > printMaximumHeight) {
      line.remove()
      break
    }
  }
  return index
}

function fitLastPagePhotos(form: PrintForm, gallery: PrintGallery) {
  const overflow = printHeight(form) - printMaximumHeight
  if (overflow <= 0) return
  const height = Math.max(24, 44 - overflow / (pxPerMm * gallery.rows) - 0.5)
  gallery.grid.style.setProperty('--photo-height', height + 'mm')
  // Very large attachments may scale the photo area. The form text keeps its print size.
  let scale = 1
  for (let attempt = 0; attempt < 3; attempt++) {
    const extra = printHeight(form) - printMaximumHeight
    if (extra <= 0) return
    const current = gallery.section.getBoundingClientRect().height
    scale *= (current - extra - 2) / current
    if (scale <= 0) return
    gallery.section.style.zoom = String(scale)
    gallery.section.style.width = (100 / scale) + '%'
  }
}

function fillLastForm(form: PrintForm, entries: CultivatorRow[], start: number, gallery: PrintGallery | null, preferredHeight: number) {
  if (gallery) gallery.grid.style.setProperty('--photo-height', preferredHeight + 'mm')
  if (fillPrintRows(form, entries, start, entries.length) === entries.length) return true
  const minimumHeight = 30
  if (!gallery || preferredHeight <= minimumHeight) return false
  gallery.grid.style.setProperty('--photo-height', minimumHeight + 'mm')
  if (fillPrintRows(form, entries, start, entries.length) < entries.length) return false
  const spare = (printMaximumHeight - printHeight(form)) / (pxPerMm * gallery.rows)
  gallery.grid.style.setProperty('--photo-height', Math.min(preferredHeight, minimumHeight + Math.max(0, spare - 0.5)) + 'mm')
  return true
}

export function renderCultivatorPrint(doc: Document, draft: CultivatorDraft) {
  const entries = reportRows(draft)
  const lastPage = createPrintForm(doc, draft)
  doc.body.append(lastPage.panel)
  addPrintRow(lastPage, entries[entries.length - 1])
  const wrapNotes = printHeight(lastPage) > printMaximumHeight - 30 * pxPerMm
  lastPage.panel.classList.toggle('wrap-notes', wrapNotes)
  const gallery = draft.photos.length ? appendPrintPhotos(doc, lastPage, draft.photos) : null
  if (gallery) fitLastPagePhotos(lastPage, gallery)
  const preferredHeight = gallery ? parseFloat(gallery.grid.style.getPropertyValue('--photo-height')) || 44 : 0
  const pages: PrintForm[] = []
  let next = 0
  while (!fillLastForm(lastPage, entries, next, gallery, preferredHeight)) {
    const page = createPrintForm(doc, draft)
    page.panel.classList.toggle('wrap-notes', wrapNotes)
    doc.body.insertBefore(page.panel, lastPage.panel)
    // Preserve checklist context with the photos on the final sheet.
    const lastPossible = entries.length - 1
    let end = fillPrintRows(page, entries, next, lastPossible)
    if (gallery && pages.length && end === lastPossible) {
      end = fillPrintRows(page, entries, next, entries.length - Math.max(1, lastPage.rows.rows.length))
    }
    if (end === next) throw Error('Baris laporan tidak muat pada halaman cetak.')
    pages.push(page)
    next = end
  }
  pages.push(lastPage)
  pages.forEach((page, index) => {
    page.pageNumber.textContent = 'Halaman ' + (index + 1) + ' dari ' + pages.length
  })
}

export function printCultivator(draft: CultivatorDraft) {
  return openQcPrintDialog(cultivatorFileName(draft), CULTIVATOR_PRINT_CSS, doc => renderCultivatorPrint(doc, draft))
}

const CULTIVATOR_PRINT_CSS = `

@page{size:A4 portrait;margin:12mm}
:root{color-scheme:light}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:white;color:black}
.print-form{display:flow-root;width:185mm;margin-inline:auto;font:10pt/1.25 Arial,sans-serif}
.print-title{text-align:center;margin:0 0 1.5mm;font-size:13pt;text-transform:uppercase}
.print-page-details{display:flex;justify-content:space-between;align-items:baseline;gap:3mm;margin:0 0 1.5mm;font-size:8.5pt}
.print-page-number{margin:0;white-space:nowrap}
.print-id{overflow-wrap:anywhere}.print-id strong{margin-right:1.5mm}
.print-form.wrap-notes .print-notes{white-space:normal}
.print-meta,.print-table,.print-notes,.print-signatures{border:1pt solid #000;width:100%;margin-bottom:2mm}
.print-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.print-meta div{display:grid;grid-template-columns:19mm 1fr;min-height:6mm;padding:1mm 1.5mm;overflow-wrap:anywhere}
.print-meta div:nth-child(even){border-left:.55pt solid #000}
.print-meta div:nth-child(n+3){border-top:.55pt solid #000}
.print-table,.print-signatures{border-collapse:collapse;table-layout:fixed}
.print-table thead{display:table-header-group}
.print-table th,.print-table td,.print-signatures th,.print-signatures td{border:.55pt solid #000;padding:1mm;text-align:center}
.print-table tbody td{height:6mm;padding:.6mm 1mm;overflow-wrap:anywhere}
.print-notes{min-height:15mm;padding:1.5mm;white-space:pre-wrap;overflow-wrap:anywhere}
.print-note{margin:0 0 3mm;font-size:8.5pt;font-style:italic}
.print-signatures .sign-space td{height:14mm}
.print-signatures .signature-names td{height:5.6mm;overflow-wrap:anywhere}
.print-photo-heading{font-size:10pt;margin:3mm 0 1mm}
.print-photo-grid{display:grid;grid-template-columns:repeat(var(--photo-columns,2),minmax(0,1fr));gap:2mm 3mm}
.print-photo-grid.is-single{max-width:98mm;margin-inline:auto}
.print-photo-grid figure{min-width:0;margin:0;padding:1mm;border:.55pt solid #000;break-inside:avoid}
.print-photo-grid img{display:block;width:100%;height:var(--photo-height,44mm);object-fit:contain}
.print-photo-grid figcaption{font-size:8pt;text-align:center;overflow-wrap:anywhere}
@media print{.print-form{break-inside:avoid}.print-form+.print-form{break-before:page}}
`
