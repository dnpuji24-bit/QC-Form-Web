import { useEffect } from 'react'
import { prefersReducedMotion, syncDocumentDeviceAttributes } from './uiViewport'
import { attachDesktopSpotlights, enhanceDesktopLiquidGlassSpotlights } from './uiEnhancersDesktop'
import { attachMobileEnhancers } from './uiEnhancersMobile'

function enhancePasswordInputs(){
  document.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input=>{
    if(input.dataset.visibilityReady==='1')return
    input.dataset.visibilityReady='1'
    const button=document.createElement('button')
    button.type='button';button.className='password-visibility-toggle';button.textContent='Lihat';button.setAttribute('aria-label','Tampilkan password')
    button.addEventListener('click',()=>{
      const showing=input.type==='text';input.type=showing?'password':'text';button.textContent=showing?'Lihat':'Sembunyikan';button.setAttribute('aria-label',showing?'Tampilkan password':'Sembunyikan password')
    })
    input.insertAdjacentElement('afterend',button)
    input.parentElement?.classList.add('password-label')
  })
}

const META=/^(Tanggal|Shift|Status Simpan|Status|Mandor|Asisten|Paddock|Activity|Type|Unit|No\. Unit|Record ID)$/i
const WORK=/^(Jam Mulai|Jam Selesai|Variety|Luas Aktual|Dropper|Nozzle|Droplet Size|Height|Row Spacing|Speed|Deskripsi|Working|Total HOLD|Working Efektif)$/i
const MATERIAL=/(Pesticide|Adjuvant|Dosis|Estimasi|Aktual)/i
const ENV=/(Water|Wind|Temperature|Humidity|Delta T|Weather)/i

type SprayPlacement={group:string;order:number;title?:string;hidden?:boolean;span?:boolean}
const SPRAY_REPORT_LAYOUT:Record<string,SprayPlacement>={
  'Tanggal':{group:'summary',order:0,hidden:true},
  'Paddock':{group:'summary',order:1},
  'Variety':{group:'summary',order:2},
  'Luas Aktual':{group:'summary',order:3,span:true},

  'Mandor':{group:'meta',order:10,title:'Identitas & Operasional'},
  'Asisten':{group:'meta',order:11,title:'Identitas & Operasional'},
  'Type':{group:'meta',order:12,title:'Identitas & Operasional'},
  'Activity':{group:'meta',order:13,title:'Identitas & Operasional'},
  'Unit':{group:'meta',order:14,title:'Identitas & Operasional'},
  'No. Unit':{group:'meta',order:15,title:'Identitas & Operasional'},

  'Jam Mulai':{group:'work',order:20,title:'Parameter Pekerjaan'},
  'Jam Selesai':{group:'work',order:21,title:'Parameter Pekerjaan'},
  'Dropper':{group:'work',order:22,title:'Parameter Pekerjaan'},
  'Nozzle':{group:'work',order:23,title:'Parameter Pekerjaan'},
  'Droplet Size':{group:'work',order:24,title:'Parameter Pekerjaan'},
  'Height':{group:'work',order:25,title:'Parameter Pekerjaan'},
  'Row Spacing':{group:'work',order:26,title:'Parameter Pekerjaan'},
  'Speed':{group:'work',order:27,title:'Parameter Pekerjaan'},
  'Working':{group:'work',order:28,title:'Parameter Pekerjaan'},
  'Total HOLD':{group:'work',order:29,title:'Parameter Pekerjaan'},
  'Working Efektif':{group:'work',order:30,title:'Parameter Pekerjaan',span:true},

  'Adjuvant':{group:'material',order:40,title:'Bahan Kimia & Penggunaan'},
  'Dosis Adjuvant':{group:'material',order:41,title:'Bahan Kimia & Penggunaan'},
  'Estimasi Adjuvant':{group:'material',order:42,title:'Bahan Kimia & Penggunaan'},
  'Aktual Adjuvant':{group:'material',order:43,title:'Bahan Kimia & Penggunaan'},
  'Pesticide 1':{group:'material',order:44,title:'Bahan Kimia & Penggunaan'},
  'Dosis Pesticide 1':{group:'material',order:45,title:'Bahan Kimia & Penggunaan'},
  'Estimasi Pesticide 1':{group:'material',order:46,title:'Bahan Kimia & Penggunaan'},
  'Aktual Pesticide 1':{group:'material',order:47,title:'Bahan Kimia & Penggunaan'},
  'Pesticide 2':{group:'material',order:48,title:'Bahan Kimia & Penggunaan'},
  'Dosis Pesticide 2':{group:'material',order:49,title:'Bahan Kimia & Penggunaan'},
  'Estimasi Pesticide 2':{group:'material',order:50,title:'Bahan Kimia & Penggunaan'},
  'Aktual Pesticide 2':{group:'material',order:51,title:'Bahan Kimia & Penggunaan'},
  'Pesticide 3':{group:'material',order:52,title:'Bahan Kimia & Penggunaan'},
  'Dosis Pesticide 3':{group:'material',order:53,title:'Bahan Kimia & Penggunaan'},
  'Estimasi Pesticide 3':{group:'material',order:54,title:'Bahan Kimia & Penggunaan'},
  'Aktual Pesticide 3':{group:'material',order:55,title:'Bahan Kimia & Penggunaan'},
  'Pesticide 4':{group:'material',order:56,title:'Bahan Kimia & Penggunaan'},
  'Dosis Pesticide 4':{group:'material',order:57,title:'Bahan Kimia & Penggunaan'},
  'Estimasi Pesticide 4':{group:'material',order:58,title:'Bahan Kimia & Penggunaan'},
  'Aktual Pesticide 4':{group:'material',order:59,title:'Bahan Kimia & Penggunaan'},

  'Water Rate':{group:'environment',order:60,title:'Kondisi Lapangan & Air'},
  'Actual Usage Air':{group:'environment',order:61,title:'Kondisi Lapangan & Air'},
  'Wind Speed':{group:'environment',order:62,title:'Kondisi Lapangan & Air'},
  'Water Quality':{group:'environment',order:63,title:'Kondisi Lapangan & Air'},
  'Humidity':{group:'environment',order:64,title:'Kondisi Lapangan & Air'},
  'Temperature':{group:'environment',order:65,title:'Kondisi Lapangan & Air'},
  'Weather':{group:'environment',order:66,title:'Kondisi Lapangan & Air'},
  'Delta T':{group:'environment',order:67,title:'Kondisi Lapangan & Air'},

  'Catatan':{group:'other',order:70,span:true},
  'Shift':{group:'extra',order:80,title:'Informasi Tambahan'},
  'Status Simpan':{group:'extra',order:81,title:'Informasi Tambahan'},
  'Record ID':{group:'extra',order:82,title:'Informasi Tambahan'},
  'Deskripsi':{group:'extra',order:83,title:'Informasi Tambahan'}
}

function enhanceSprayReport(sheet:HTMLElement,cells:HTMLElement[],title:HTMLElement|null){
  const subtitle=title?.querySelector<HTMLElement>('p')
  if(subtitle){
    const dateOnly=(subtitle.textContent||'').split('•')[0].trim()
    if(dateOnly)subtitle.textContent=dateOnly
  }

  cells.forEach(cell=>{
    const label=cell.querySelector('span')?.textContent?.trim()||''
    const placement=SPRAY_REPORT_LAYOUT[label]||{group:'extra',order:90,title:'Informasi Tambahan'}
    cell.classList.remove('report-group-start')
    delete cell.dataset.groupTitle
    cell.dataset.reportGroup=placement.group
    cell.style.order=String(placement.order)
    cell.style.display=placement.hidden?'none':''
    cell.style.gridColumn=placement.span?'1 / -1':''
  })

  const visible=cells.filter(cell=>cell.style.display!=='none').sort((a,b)=>Number(a.style.order||0)-Number(b.style.order||0))
  const headed=new Set<string>()
  visible.forEach(cell=>{
    const label=cell.querySelector('span')?.textContent?.trim()||''
    const placement=SPRAY_REPORT_LAYOUT[label]||{group:'extra',order:90,title:'Informasi Tambahan'}
    if(placement.title&&!headed.has(placement.group)){
      headed.add(placement.group)
      cell.classList.add('report-group-start')
      cell.dataset.groupTitle=placement.title
    }
  })
}

function enhanceReport(){
  document.querySelectorAll<HTMLElement>('#record-report-sheet').forEach(sheet=>{
    // Penting: report enhancement harus idempotent. Tanpa guard ini, perubahan textContent
    // memicu MutationObserver berulang dan dapat membuat Chrome Page Unresponsive.
    if(sheet.dataset.reportEnhanced==='1')return
    sheet.dataset.reportEnhanced='1'
    const title=sheet.querySelector<HTMLElement>('.report-title')
    const badge=title?.querySelector<HTMLElement>(':scope > strong')?.textContent||''
    const isFert=/fert/i.test(badge)
    const small=title?.querySelector<HTMLElement>('small'),h2=title?.querySelector<HTMLElement>('h2')
    if(small&&small.textContent!=='Upkeep & Manuring')small.textContent='Upkeep & Manuring'
    const reportHeading=isFert?'Form QC Fertilizer':'Form QC Spray'
    if(h2&&h2.textContent!==reportHeading)h2.textContent=reportHeading
    const toolbar=sheet.closest('.report-dialog')?.querySelector<HTMLElement>('.report-toolbar > strong')
    const toolbarText=isFert?'Preview Form QC Fertilizer':'Preview Form QC Spray'
    if(toolbar&&toolbar.textContent!==toolbarText)toolbar.textContent=toolbarText
    const cells=Array.from(sheet.querySelectorAll<HTMLElement>('.report-grid > div'))

    if(!isFert){
      enhanceSprayReport(sheet,cells,title)
      return
    }

    const seen=new Set<string>()
    cells.forEach(cell=>{
      const label=cell.querySelector('span')?.textContent?.trim()||''
      let group='other',order=40,titleText='Informasi Tambahan'
      if(META.test(label)){group='meta';order=10;titleText='Identitas & Operasional'}
      else if(WORK.test(label)){group='work';order=20;titleText='Parameter Pekerjaan'}
      else if(MATERIAL.test(label)){group='material';order=30;titleText='Material & Dosis'}
      else if(ENV.test(label)){group='environment';order=35;titleText='Kondisi Lapangan & Air'}
      cell.dataset.reportGroup=group;cell.style.order=String(order)
      if(!seen.has(group)){seen.add(group);cell.classList.add('report-group-start');cell.dataset.groupTitle=titleText}
    })
  })
}


const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]
const WEEKDAYS_ID = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']

function toIsoDate(year: number, monthIndex: number, day: number) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function parseIsoDate(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!m) return null
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) }
}

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (setter) setter.call(input, value)
  else input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

let activeDateModalClose: (() => void) | null = null

function openLiquidPaperCalendar(input: HTMLInputElement) {
  if (activeDateModalClose) activeDateModalClose()

  const now = new Date()
  const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate())
  const parsed = parseIsoDate(input.value)
  let viewYear = parsed ? parsed.year : now.getFullYear()
  let viewMonth = parsed ? parsed.month : now.getMonth()
  const selectedIso = parsed ? input.value : ''

  const backdrop = document.createElement('div')
  backdrop.className = 'qc-date-backdrop'
  backdrop.setAttribute('role', 'dialog')
  backdrop.setAttribute('aria-modal', 'true')
  backdrop.setAttribute('aria-label', 'Pilih tanggal')

  const card = document.createElement('div')
  card.className = 'qc-paper-calendar'
  backdrop.appendChild(card)

  const close = () => {
    document.removeEventListener('keydown', onKeyDown)
    backdrop.remove()
    if (activeDateModalClose === close) activeDateModalClose = null
  }
  activeDateModalClose = close

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
  }
  document.addEventListener('keydown', onKeyDown)
  backdrop.addEventListener('click', e => {
    if (e.target === backdrop) close()
  })

  const render = (flipDir?: 'next' | 'prev') => {
    card.innerHTML = ''
    const top = document.createElement('div')
    top.className = 'qc-paper-top'

    const rings = document.createElement('div')
    rings.className = 'qc-paper-rings'
    rings.setAttribute('aria-hidden', 'true')
    for (let i = 0; i < 6; i++) rings.appendChild(document.createElement('span'))
    top.appendChild(rings)

    const header = document.createElement('div')
    header.className = 'qc-paper-header'

    const label = document.createElement('div')
    label.className = 'qc-paper-month-label'
    const small = document.createElement('small')
    small.textContent = String(viewYear)
    const strong = document.createElement('strong')
    strong.textContent = MONTH_NAMES_ID[viewMonth]
    label.append(small, strong)

    const nav = document.createElement('div')
    nav.className = 'qc-paper-nav'
    const prevBtn = document.createElement('button')
    prevBtn.type = 'button'
    prevBtn.textContent = '‹'
    prevBtn.setAttribute('aria-label', 'Bulan sebelumnya')
    prevBtn.addEventListener('click', () => {
      viewMonth -= 1
      if (viewMonth < 0) { viewMonth = 11; viewYear -= 1 }
      render('prev')
    })

    const nextBtn = document.createElement('button')
    nextBtn.type = 'button'
    nextBtn.textContent = '›'
    nextBtn.setAttribute('aria-label', 'Bulan berikutnya')
    nextBtn.addEventListener('click', () => {
      viewMonth += 1
      if (viewMonth > 11) { viewMonth = 0; viewYear += 1 }
      render('next')
    })

    nav.append(prevBtn, nextBtn)
    header.append(label, nav)
    top.appendChild(header)
    card.appendChild(top)

    const sheet = document.createElement('div')
    sheet.className = 'qc-paper-sheet' + (flipDir === 'next' ? ' is-flip-next' : flipDir === 'prev' ? ' is-flip-prev' : '')

    const weekdays = document.createElement('div')
    weekdays.className = 'qc-paper-weekdays'
    WEEKDAYS_ID.forEach(w => {
      const span = document.createElement('span')
      span.textContent = w
      weekdays.appendChild(span)
    })
    sheet.appendChild(weekdays)

    const daysGrid = document.createElement('div')
    daysGrid.className = 'qc-paper-days'

    const firstDay = new Date(viewYear, viewMonth, 1)
    const startOffset = (firstDay.getDay() + 6) % 7
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate()

    for (let i = startOffset - 1; i >= 0; i--) {
      const d = prevMonthDays - i
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'qc-paper-day is-outside'
      btn.textContent = String(d)
      btn.disabled = true
      daysGrid.appendChild(btn)
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = toIsoDate(viewYear, viewMonth, d)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'qc-paper-day'
      if (iso === todayIso) btn.classList.add('is-today')
      if (iso === selectedIso) btn.classList.add('is-selected')
      btn.textContent = String(d)
      btn.addEventListener('click', () => {
        setNativeInputValue(input, iso)
        close()
      })
      daysGrid.appendChild(btn)
    }

    const totalCells = startOffset + daysInMonth
    const trailing = (7 - (totalCells % 7)) % 7
    for (let d = 1; d <= trailing; d++) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'qc-paper-day is-outside'
      btn.textContent = String(d)
      btn.disabled = true
      daysGrid.appendChild(btn)
    }

    sheet.appendChild(daysGrid)

    const footer = document.createElement('div')
    footer.className = 'qc-paper-footer'
    const todayBtn = document.createElement('button')
    todayBtn.type = 'button'
    todayBtn.textContent = 'Hari Ini'
    todayBtn.addEventListener('click', () => {
      setNativeInputValue(input, todayIso)
      close()
    })
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.textContent = 'Tutup'
    closeBtn.addEventListener('click', close)

    footer.append(todayBtn, closeBtn)
    sheet.appendChild(footer)
    card.appendChild(sheet)
  }

  render()
  document.body.appendChild(backdrop)
}

function enhanceDateInputs() {
  document.querySelectorAll<HTMLInputElement>('input[type="date"]').forEach(input=>{
    if(input.dataset.liquidDateReady==='1')return
    input.dataset.liquidDateReady='1'
    input.classList.add('qc-liquid-date-input')
    input.addEventListener('mousedown', e=>{
      if(input.disabled||input.readOnly)return
      e.preventDefault()
      openLiquidPaperCalendar(input)
    })
    input.addEventListener('click', e=>{
      if(input.disabled||input.readOnly)return
      e.preventDefault()
      openLiquidPaperCalendar(input)
    })
    input.addEventListener('keydown', e=>{
      if((e.key==='Enter'||e.key===' ')&&!input.disabled&&!input.readOnly){
        e.preventDefault()
        openLiquidPaperCalendar(input)
      }
    })
  })
}


function buildUnitBackPanel(card: HTMLElement, onReturn: () => void) {
  const existing = card.querySelector<HTMLElement>('.qc-unit-back-panel')
  if (existing) existing.remove()

  const panel = document.createElement('div')
  panel.className = 'qc-unit-back-panel'

  const grid = document.createElement('div')
  grid.className = 'qc-unit-back-grid'

  const summaryItems = Array.from(card.querySelectorAll<HTMLElement>('.unit-summary > span'))
  summaryItems.forEach(item => {
    const tile = document.createElement('div')
    tile.className = 'qc-unit-back-tile'
    const label = item.childNodes[0]?.textContent?.trim() || 'Ringkasan'
    const val = item.querySelector('strong')?.textContent?.trim() || '-'
    const labelEl = document.createElement('span')
    labelEl.textContent = label
    const valEl = document.createElement('strong')
    valEl.textContent = val
    tile.append(labelEl, valEl)
    grid.appendChild(tile)
  })

  if (!summaryItems.length) {
    const title = card.querySelector('.unit-card-head h3')?.textContent?.trim() || 'Unit'
    const sub = card.querySelector('.unit-card-head p')?.textContent?.trim() || '-'
    const tile = document.createElement('div')
    tile.className = 'qc-unit-back-tile'
    const titleLabel = document.createElement('span')
    titleLabel.textContent = 'Status Unit'
    const titleVal = document.createElement('strong')
    titleVal.textContent = title
    tile.append(titleLabel, titleVal)
    grid.appendChild(tile)
    const tile2 = document.createElement('div')
    tile2.className = 'qc-unit-back-tile'
    const infoLabel = document.createElement('span')
    infoLabel.textContent = 'Info'
    const infoVal = document.createElement('strong')
    infoVal.style.fontSize = '15px'
    infoVal.textContent = sub
    tile2.append(infoLabel, infoVal)
    grid.appendChild(tile2)
  }

  const actions = document.createElement('div')
  actions.className = 'qc-unit-back-actions'
  const note = document.createElement('span')
  note.className = 'muted'
  note.textContent = 'Sisi belakang kartu menampilkan ringkasan cepat unit sebelum disimpan.'
  const backBtn = document.createElement('button')
  backBtn.type = 'button'
  backBtn.className = 'qc-unit-flip-btn'
  backBtn.textContent = '↻ Kembali ke Form Input'
  backBtn.addEventListener('click', onReturn)
  actions.append(note, backBtn)

  panel.append(grid, actions)
  card.appendChild(panel)
}

function setCardFlipped(card: HTMLElement, flipped: boolean) {
  const children = Array.from(card.children) as HTMLElement[]
  const toggleBtn = card.querySelector<HTMLButtonElement>('.qc-unit-flip-btn')
  if (flipped) {
    children.forEach(el => {
      if (!el.classList.contains('unit-card-head') && !el.classList.contains('qc-unit-back-panel')) {
        el.dataset.prevDisplay = el.style.display
        el.style.display = 'none'
      }
    })
    buildUnitBackPanel(card, () => setCardFlipped(card, false))
    card.classList.remove('is-flipping-front')
    card.classList.add('is-flipped')
    if (toggleBtn) toggleBtn.textContent = '↻ Kembali ke Form'
  } else {
    card.querySelectorAll('.qc-unit-back-panel').forEach(el => el.remove())
    children.forEach(el => {
      if (el.dataset.prevDisplay !== undefined) {
        el.style.display = el.dataset.prevDisplay
        delete el.dataset.prevDisplay
      }
    })
    card.classList.remove('is-flipped')
    card.classList.add('is-flipping-front')
    if (toggleBtn) toggleBtn.textContent = '↻ Ringkasan Kartu'
  }
}

function enhanceUnitCards() {
  document.querySelectorAll<HTMLElement>('.unit-tab-rail .unit-tab:not(.add-tab)').forEach(tab => {
    if (tab.dataset.unitTabEnhanced === '1') return
    tab.dataset.unitTabEnhanced = '1'
    tab.addEventListener('click', () => {
      requestAnimationFrame(() => {
        const scope = tab.closest('.qc-form-shell') || document
        const card = scope.querySelector<HTMLElement>('.unit-card.active-unit-card')
        if (!card) return
        if (card.classList.contains('is-flipped')) setCardFlipped(card, false)
        card.classList.remove('qc-unit-switching')
        if (!prefersReducedMotion()) {
          requestAnimationFrame(() => {
            if (card.isConnected) card.classList.add('qc-unit-switching')
          })
        }
      })
    })
  })

  document.querySelectorAll<HTMLElement>('.unit-card.active-unit-card').forEach(card => {
    card.parentElement?.classList.add('qc-unit-flip-scene')
    const headActions = card.querySelector<HTMLElement>('.unit-card-head .row-actions')
    if (!headActions || headActions.querySelector('.qc-unit-flip-btn')) return
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'qc-unit-flip-btn'
    btn.textContent = '↻ Ringkasan Kartu'
    btn.addEventListener('click', () => {
      setCardFlipped(card, !card.classList.contains('is-flipped'))
    })
    headActions.prepend(btn)
  })
}


function setFillingRowFlipped(row: HTMLElement, flipped: boolean) {
  const children = Array.from(row.children) as HTMLElement[]
  const toggleBtn = row.querySelector<HTMLButtonElement>('.qc-filling-flip-btn')
  if (flipped) {
    const labels = Array.from(row.querySelectorAll<HTMLLabelElement>(':scope > label'))
    const getVal = (idx: number) => {
      const inp = labels[idx]?.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')
      return inp?.value?.trim() || '-'
    }
    const hose = getVal(1)
    const pupuk = getVal(2)
    const kg = getVal(3)
    const ha = getVal(4)
    const actual = getVal(5)

    children.forEach(el => {
      if (el.tagName !== 'STRONG' && !el.classList.contains('qc-filling-flip-btn') && !el.classList.contains('qc-filling-back-summary')) {
        el.dataset.prevDisplay = el.style.display
        el.style.display = 'none'
      }
    })
    row.querySelectorAll('.qc-filling-back-summary').forEach(el => el.remove())
    const summary = document.createElement('div')
    summary.className = 'qc-filling-back-summary'
    const pupukEl = document.createElement('strong')
    pupukEl.textContent = pupuk
    summary.appendChild(pupukEl)
    const metricEntries: Array<[string, string]> = [
      ['Jumlah: ', `${kg} Kg`],
      ['Hasil: ', `${ha} Ha`],
      ['Dosis Aktual: ', actual],
      ['Hose: ', hose],
    ]
    metricEntries.forEach(([prefix, val]) => {
      const span = document.createElement('span')
      span.append(document.createTextNode(prefix))
      const strong = document.createElement('strong')
      strong.textContent = val
      span.appendChild(strong)
      summary.appendChild(span)
    })
    if (toggleBtn) row.insertBefore(summary, toggleBtn)
    else row.appendChild(summary)

    row.classList.remove('is-flipping-front')
    row.classList.add('is-flipped')
    if (toggleBtn) toggleBtn.textContent = '↻ Edit'
  } else {
    row.querySelectorAll('.qc-filling-back-summary').forEach(el => el.remove())
    children.forEach(el => {
      if (el.dataset.prevDisplay !== undefined) {
        el.style.display = el.dataset.prevDisplay
        delete el.dataset.prevDisplay
      }
    })
    row.classList.remove('is-flipped')
    row.classList.add('is-flipping-front')
    if (toggleBtn) toggleBtn.textContent = '↻ Ringkas'
  }
}

function enhanceFertilizerFillings() {
  document.querySelectorAll<HTMLElement>('.fertilizer-filling-row').forEach(row => {
    if (row.dataset.fillingFlipReady === '1') return
    row.dataset.fillingFlipReady = '1'
    row.classList.add('qc-filling-enter')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'qc-filling-flip-btn'
    btn.textContent = '↻ Ringkas'
    btn.addEventListener('click', () => {
      setFillingRowFlipped(row, !row.classList.contains('is-flipped'))
    })
    row.appendChild(btn)
  })
}


const WHEEL_MONTHS = [
  'Januari','Februari','Maret','April','Mei','Juni',
  'Juli','Agustus','September','Oktober','November','Desember',
]

function setNativeValue(el: HTMLInputElement | HTMLSelectElement, val: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, val)
  else el.value = val
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

function buildWheelColumn(
  items: { value: string; label: string }[],
  initialValue: string,
  onChange: (value: string) => void
) {
  const col = document.createElement('div')
  col.className = 'qc-wheel-col'
  const ITEM_H = 40
  let currentVal = initialValue

  const nodes = items.map((item, idx) => {
    const div = document.createElement('div')
    div.className = 'qc-wheel-item'
    div.textContent = item.label
    div.dataset.val = item.value
    div.addEventListener('click', () => {
      col.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' })
    })
    col.appendChild(div)
    return div
  })

  const syncSelection = () => {
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(col.scrollTop / ITEM_H)))
    nodes.forEach((n, i) => n.classList.toggle('is-selected', i === idx))
    const next = items[idx]?.value
    if (next !== undefined && next !== currentVal) {
      currentVal = next
      onChange(next)
    }
  }

  let scrollTimer = 0
  col.addEventListener('scroll', () => {
    syncSelection()
    window.clearTimeout(scrollTimer)
    scrollTimer = window.setTimeout(() => {
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(col.scrollTop / ITEM_H)))
      col.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' })
    }, 90)
  }, { passive: true })

  col.addEventListener('wheel', (e) => {
    e.preventDefault()
    const dir = e.deltaY > 0 ? 1 : -1
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(col.scrollTop / ITEM_H) + dir))
    col.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' })
  }, { passive: false })

  const initIdx = Math.max(0, items.findIndex(x => x.value === initialValue))
  requestAnimationFrame(() => {
    col.scrollTop = initIdx * ITEM_H
    syncSelection()
  })

  return { col, scrollToValue: (v: string) => {
    const idx = Math.max(0, items.findIndex(x => x.value === v))
    col.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' })
  }}
}

function buildWheelHeader(titleText: string, subtitleText: string, onClose: () => void) {
  const head = document.createElement('div')
  head.className = 'qc-wheel-head'
  const textWrap = document.createElement('div')
  const titleEl = document.createElement('div')
  titleEl.className = 'qc-wheel-title'
  titleEl.textContent = titleText
  const subEl = document.createElement('div')
  subEl.className = 'qc-wheel-sub'
  subEl.textContent = subtitleText
  textWrap.append(titleEl, subEl)
  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'qc-wheel-close'
  closeBtn.setAttribute('aria-label', 'Tutup')
  closeBtn.textContent = '×'
  closeBtn.addEventListener('click', onClose)
  head.append(textWrap, closeBtn)
  return head
}

function openMonthWheelPicker(input: HTMLInputElement) {
  document.querySelector('.qc-wheel-backdrop')?.remove()
  const now = new Date()
  const [yStr, mStr] = (input.value || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`).split('-')
  let selYear = yStr || String(now.getFullYear())
  let selMonth = mStr || String(now.getMonth() + 1).padStart(2, '0')

  const backdrop = document.createElement('div')
  backdrop.className = 'qc-wheel-backdrop'
  const sheet = document.createElement('div')
  sheet.className = 'qc-wheel-sheet'

  const labelText = input.closest('label')?.querySelector('span')?.textContent?.trim() || 'Periode Bulan'
  sheet.appendChild(buildWheelHeader(labelText, 'Gulir untuk memilih bulan & tahun', () => backdrop.remove()))

  const stage = document.createElement('div')
  stage.className = 'qc-wheel-stage'
  const lens = document.createElement('div')
  lens.className = 'qc-wheel-lens'
  stage.appendChild(lens)

  const monthItems = WHEEL_MONTHS.map((label, i) => ({ value: String(i + 1).padStart(2, '0'), label }))
  const baseYear = now.getFullYear()
  const yearItems = Array.from({ length: 9 }, (_, i) => {
    const y = String(baseYear - 3 + i)
    return { value: y, label: y }
  })

  const mWheel = buildWheelColumn(monthItems, selMonth, v => { selMonth = v })
  const yWheel = buildWheelColumn(yearItems, selYear, v => { selYear = v })
  stage.appendChild(mWheel.col)
  stage.appendChild(yWheel.col)
  sheet.appendChild(stage)

  const actions = document.createElement('div')
  actions.className = 'qc-wheel-actions'
  const btnNow = document.createElement('button')
  btnNow.type = 'button'
  btnNow.className = 'qc-wheel-btn'
  btnNow.textContent = 'Bulan Ini'
  btnNow.addEventListener('click', () => {
    const cm = String(now.getMonth() + 1).padStart(2, '0')
    const cy = String(now.getFullYear())
    mWheel.scrollToValue(cm)
    yWheel.scrollToValue(cy)
  })
  const btnApply = document.createElement('button')
  btnApply.type = 'button'
  btnApply.className = 'qc-wheel-btn primary'
  btnApply.textContent = 'Terapkan'
  btnApply.addEventListener('click', () => {
    setNativeValue(input, `${selYear}-${selMonth}`)
    backdrop.remove()
  })
  actions.appendChild(btnNow)
  actions.appendChild(btnApply)
  sheet.appendChild(actions)

  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove() })
  backdrop.appendChild(sheet)
  document.body.appendChild(backdrop)
}

function openSelectWheelPicker(select: HTMLSelectElement) {
  document.querySelector('.qc-wheel-backdrop')?.remove()
  const options = Array.from(select.options).filter(o => !o.disabled).map(o => ({ value: o.value, label: o.textContent?.trim() || o.value }))
  if (!options.length) return
  let selVal = select.value

  const backdrop = document.createElement('div')
  backdrop.className = 'qc-wheel-backdrop'
  const sheet = document.createElement('div')
  sheet.className = 'qc-wheel-sheet'

  const labelText = select.closest('label')?.querySelector('span')?.textContent?.trim() || 'Pilih Opsi'
  sheet.appendChild(buildWheelHeader(labelText, 'Gulir ke atas atau bawah untuk memilih', () => backdrop.remove()))

  const stage = document.createElement('div')
  stage.className = 'qc-wheel-stage'
  const lens = document.createElement('div')
  lens.className = 'qc-wheel-lens'
  stage.appendChild(lens)

  const wheel = buildWheelColumn(options, selVal, v => { selVal = v })
  stage.appendChild(wheel.col)
  sheet.appendChild(stage)

  const actions = document.createElement('div')
  actions.className = 'qc-wheel-actions'
  const btnCancel = document.createElement('button')
  btnCancel.type = 'button'
  btnCancel.className = 'qc-wheel-btn'
  btnCancel.textContent = 'Batal'
  btnCancel.addEventListener('click', () => backdrop.remove())
  const btnApply = document.createElement('button')
  btnApply.type = 'button'
  btnApply.className = 'qc-wheel-btn primary'
  btnApply.textContent = 'Terapkan'
  btnApply.addEventListener('click', () => {
    setNativeValue(select, selVal)
    backdrop.remove()
  })
  actions.appendChild(btnCancel)
  actions.appendChild(btnApply)
  sheet.appendChild(actions)

  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove() })
  backdrop.appendChild(sheet)
  document.body.appendChild(backdrop)
}

function enhanceGlossyWheelPickers() {
  document.querySelectorAll<HTMLInputElement>('input[type="month"]').forEach(input => {
    if (input.dataset.glossyWheel === '1' || input.disabled) return
    input.dataset.glossyWheel = '1'
    input.classList.add('qc-wheel-trigger')
    input.addEventListener('click', (e) => {
      e.preventDefault()
      openMonthWheelPicker(input)
    })
  })
  const selQuery = '.plan-grid select, .premium-record-filters select, .premium-inline-filters select, .monthly-period-bar select'
  document.querySelectorAll<HTMLSelectElement>(selQuery).forEach(select => {
    if (select.closest('.monthly-plan-workspace, .daily-plan-workspace, .actual-plan-workspace')) return
    if (select.dataset.glossyWheel === '1' || select.disabled || select.multiple) return
    select.dataset.glossyWheel = '1'
    select.classList.add('qc-wheel-trigger')
    select.addEventListener('mousedown', (e) => {
      e.preventDefault()
      openSelectWheelPicker(select)
    })
    select.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openSelectWheelPicker(select)
      }
    })
  })
}

let activeBounceMenu: HTMLDivElement | null = null
let activeBounceTrigger: HTMLElement | null = null
const glassSelectTriggers = new Map<HTMLSelectElement, HTMLButtonElement>()
const glassDatalistInputs = new Map<HTMLInputElement, string>()

function closeActiveBounceMenu() {
  if (activeBounceMenu) {
    activeBounceMenu.remove()
    activeBounceMenu = null
  }
  if (activeBounceTrigger) {
    activeBounceTrigger.classList.remove('is-open')
    activeBounceTrigger.setAttribute('aria-expanded', 'false')
    activeBounceTrigger = null
  }
}

function positionGlassMenu(menu: HTMLDivElement, anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect()
  const menuW = Math.max(r.width, 180)
  menu.style.width = `${menuW}px`
  const left = Math.min(r.left, window.innerWidth - menuW - 12)
  const spaceBelow = window.innerHeight - r.bottom - 12
  const menuH = Math.min(menu.scrollHeight || 220, 260)
  const top = spaceBelow < menuH && r.top > menuH ? r.top - menuH - 6 : r.bottom + 6
  menu.style.left = `${Math.max(10, left)}px`
  menu.style.top = `${Math.max(10, top)}px`
}

function cleanupDetachedGlassDropdowns() {
  for (const [sel, trigger] of glassSelectTriggers.entries()) {
    if (!sel.isConnected) {
      if (activeBounceTrigger === trigger) closeActiveBounceMenu()
      trigger.remove()
      glassSelectTriggers.delete(sel)
    }
  }
  for (const [inp] of glassDatalistInputs.entries()) {
    if (!inp.isConnected) {
      if (activeBounceTrigger === inp) closeActiveBounceMenu()
      glassDatalistInputs.delete(inp)
    }
  }
}

function teardownAllGlassDropdowns() {
  closeActiveBounceMenu()
  for (const [sel, trigger] of glassSelectTriggers.entries()) {
    trigger.remove()
    sel.classList.remove('ux-native-select-hidden')
    delete sel.dataset.glassDropdown
  }
  glassSelectTriggers.clear()
  for (const [inp, listId] of glassDatalistInputs.entries()) {
    inp.setAttribute('list', listId)
    inp.classList.remove('ux-glass-input')
    delete inp.dataset.glassDatalist
    delete inp.dataset.glassDatalistId
  }
  glassDatalistInputs.clear()
}

function syncBounceDropdownLabel(sel: HTMLSelectElement) {
  const trigger = glassSelectTriggers.get(sel)
  if (!trigger) return
  trigger.disabled = sel.disabled
  trigger.classList.toggle('is-placeholder', sel.value === '')
  const labelEl = trigger.querySelector<HTMLElement>('.ux-glass-trigger-label')
  const opt = sel.options[sel.selectedIndex]
  const nextText = opt ? (opt.textContent || '').trim() : ''
  if (labelEl && labelEl.textContent !== nextText) {
    labelEl.textContent = nextText
  }
}

function enhanceBounceGlassDropdowns() {
  cleanupDetachedGlassDropdowns()
  const selector = [
    '.plan-summary-dashboard select',
    '.prd-reports-workspace select',
    '.ua-workspace select',
    '.bbm-workspace select',
    '.qc-form-shell select',
    '.cultivator-form select',
    '.qc-records-page select',
    '.qc-settings-page select',
    '.monthly-plan-workspace select',
    '.daily-plan-workspace select',
    '.actual-plan-workspace select',
    '.material-withdrawal-workspace select',
    '.bkm-workspace select',
  ].join(', ')

  document.querySelectorAll<HTMLSelectElement>(selector).forEach(sel => {
    if (sel.multiple) return
    if (sel.dataset.glassDropdown === '1' && glassSelectTriggers.has(sel)) {
      syncBounceDropdownLabel(sel)
      return
    }
    if (!sel.parentNode) return
    sel.dataset.glassDropdown = '1'
    // Keep React's <select> in its original parent to prevent NotFoundError on unmount.
    sel.classList.add('ux-native-select-hidden')

    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.className = 'ux-glass-trigger ux-bounce-glass' + (sel.value === '' ? ' is-placeholder' : '')
    trigger.disabled = sel.disabled
    trigger.setAttribute('aria-haspopup', 'listbox')
    trigger.setAttribute('aria-expanded', 'false')
    const ariaLabel = sel.getAttribute('aria-label')
    if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel)
    const curOpt = sel.options[sel.selectedIndex]
    const labelSpan = document.createElement('span')
    labelSpan.className = 'ux-glass-trigger-label'
    labelSpan.textContent = curOpt ? (curOpt.textContent || '').trim() : ''
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    chevron.setAttribute('class', 'ux-glass-chevron')
    chevron.setAttribute('viewBox', '0 0 20 20')
    chevron.setAttribute('fill', 'none')
    chevron.setAttribute('aria-hidden', 'true')
    const chevronPath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    chevronPath.setAttribute('d', 'M5.5 7.75L10 12.25L14.5 7.75')
    chevronPath.setAttribute('stroke', 'currentColor')
    chevronPath.setAttribute('stroke-width', '2')
    chevronPath.setAttribute('stroke-linecap', 'round')
    chevronPath.setAttribute('stroke-linejoin', 'round')
    chevron.appendChild(chevronPath)
    trigger.appendChild(labelSpan)
    trigger.appendChild(chevron)
    sel.insertAdjacentElement('afterend', trigger)
    glassSelectTriggers.set(sel, trigger)

    trigger.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (sel.disabled) return
      if (activeBounceTrigger === trigger) {
        closeActiveBounceMenu()
        return
      }
      closeActiveBounceMenu()
      const menu = document.createElement('div')
      const inDarkScene = Boolean(trigger.closest('[data-plan-scene="2"]'))
      menu.className = 'ux-glass-menu open' + (inDarkScene ? ' is-dark-scene' : '')
      menu.setAttribute('role', 'listbox')
      Array.from(sel.options).forEach((o, idx) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.disabled = o.disabled
        const isSel = idx === sel.selectedIndex
        btn.className = 'ux-glass-option ux-bounce-glass' + (isSel ? ' is-selected' : '')
        const txt = document.createElement('span')
        txt.textContent = (o.textContent || '').trim()
        btn.appendChild(txt)
        if (isSel) {
          const chk = document.createElement('span')
          chk.className = 'ux-glass-check'
          chk.textContent = '✓'
          btn.appendChild(chk)
        }
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation()
          setNativeValue(sel, o.value)
          syncBounceDropdownLabel(sel)
          closeActiveBounceMenu()
        })
        menu.appendChild(btn)
      })
      document.body.appendChild(menu)
      positionGlassMenu(menu, trigger)
      trigger.classList.add('is-open')
      trigger.setAttribute('aria-expanded', 'true')
      activeBounceMenu = menu
      activeBounceTrigger = trigger
    })

    sel.addEventListener('change', () => syncBounceDropdownLabel(sel))
  })
}

function enhanceGlassDatalistInputs() {
  const selector = [
    '.qc-form-shell input[list]',
    '.qc-antd-dashboard input[list]',
    '.monthly-plan-workspace input[list]',
    '.daily-plan-workspace input[list]',
    '.actual-plan-workspace input[list]',
    '.bkm-workspace input[list]',
  ].join(', ')

  document.querySelectorAll<HTMLInputElement>(selector).forEach(input => {
    if (input.dataset.glassDatalist === '1') return
    const listId = input.getAttribute('list')
    if (!listId) return
    input.dataset.glassDatalist = '1'
    input.dataset.glassDatalistId = listId
    // Detach native OS datalist popup so our Liquid Glass menu renders cleanly without overlap.
    input.removeAttribute('list')
    input.setAttribute('autocomplete', 'off')
    input.classList.add('ux-glass-input')
    glassDatalistInputs.set(input, listId)

    const renderOptionsMenu = () => {
      if (input.disabled || input.readOnly) return
      const dl = document.getElementById(listId)
      const allItems = dl
        ? Array.from(dl.querySelectorAll('option')).map(o => {
            const val = (o.value || o.textContent || '').trim()
            const rawMeta = (o.textContent || '').trim()
            const meta = rawMeta && rawMeta !== val ? rawMeta : ''
            return { val, meta }
          }).filter(item => Boolean(item.val))
        : []
      const needle = input.value.trim().toLowerCase()
      const matched = allItems.filter(item =>
        !needle || item.val.toLowerCase().includes(needle) || item.meta.toLowerCase().includes(needle)
      ).slice(0, 30)

      if (!matched.length && !allItems.length) {
        if (activeBounceTrigger === input) closeActiveBounceMenu()
        return
      }

      closeActiveBounceMenu()
      const menu = document.createElement('div')
      const inDarkScene = Boolean(input.closest('[data-plan-scene="2"]'))
      menu.className = 'ux-glass-menu open' + (inDarkScene ? ' is-dark-scene' : '')
      menu.setAttribute('role', 'listbox')

      if (matched.length) {
        matched.forEach(item => {
          const btn = document.createElement('button')
          btn.type = 'button'
          const isSel = item.val.toLowerCase() === needle
          btn.className = 'ux-glass-option ux-bounce-glass' + (isSel ? ' is-selected' : '')
          const wrap = document.createElement('span')
          wrap.className = 'ux-glass-option-text'
          const primary = document.createElement('strong')
          primary.textContent = item.val
          wrap.appendChild(primary)
          if (item.meta) {
            const sub = document.createElement('small')
            sub.className = 'ux-glass-option-meta'
            sub.textContent = item.meta
            wrap.appendChild(sub)
          }
          btn.appendChild(wrap)
          if (isSel) {
            const chk = document.createElement('span')
            chk.className = 'ux-glass-check'
            chk.textContent = '✓'
            btn.appendChild(chk)
          }
          btn.addEventListener('mousedown', (ev) => ev.preventDefault())
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation()
            setNativeValue(input, item.val)
            closeActiveBounceMenu()
          })
          menu.appendChild(btn)
        })
      } else {
        const empty = document.createElement('div')
        empty.className = 'ux-glass-empty'
        empty.textContent = `Tidak ada saran untuk "${input.value.trim()}" — tetap bisa diketik manual.`
        menu.appendChild(empty)
      }

      document.body.appendChild(menu)
      positionGlassMenu(menu, input)
      input.classList.add('is-open')
      input.setAttribute('aria-expanded', 'true')
      activeBounceMenu = menu
      activeBounceTrigger = input
    }

    input.addEventListener('focus', renderOptionsMenu)
    input.addEventListener('click', (ev) => {
      ev.stopPropagation()
      renderOptionsMenu()
    })
    input.addEventListener('input', renderOptionsMenu)
    input.addEventListener('blur', () => {
      window.setTimeout(() => {
        if (activeBounceTrigger === input && !activeBounceMenu?.contains(document.activeElement)) {
          closeActiveBounceMenu()
        }
      }, 120)
    })
  })
}

const CLICK_BOUNCE_SELECTOR = [
  '.ux-bounce-glass',
  '.ud-kpi-card',
  '.page-tabs button',
  '[role="tab"]',
  '.qc-side-item',
  '.qc-side-group-title',
  '.sidebar-nav button',
  '.app-sidebar button',
  '.nav-rail button',
  '.ant-menu-item',
  '.ant-menu-submenu-title',
  '.plan-primary-nav button',
  '.plan-secondary-nav button',
  '.unit-tab',
  '.choice-group button',
  '.prd-qc-action-btn',
  '.calendar-view-switch button',
  '.calendar-today-btn',
  '.excel-export-menu button',
  '.nozzle-pressure-head button',
  '.ud-status-pills button',
  '.unit-dispatch-workspace button',
  '.nozzle-workspace button',
  '.plan-summary-dashboard button',
  '.ua-workspace button',
  '.ua-page-tabs button',
  '.ua-tabs button',
  '.bbm-workspace button',
  '.material-withdrawal-workspace button',
  '.bkm-workspace .prd-page-tab',
  '.bkm-workspace .bkm-kpi-card',
  '.bkm-workspace .bkm-primary-cta',
  '.bkm-workspace .bkm-secondary-cta',
  '.bkm-workspace .bkm-sync-actual-btn',
  '.bkm-workspace .bkm-icon-button',
  '.qc-records-page .qc-refresh-button',
  '.qc-records-kpi-card',
  '.qc-section-jump-pill',
  '.qc-form-shell .ant-btn',
  '.cultivator-choices button',
  '.cultivator-actions button',
  '.form-actions button.primary',
  '.monthly-plan-workspace .prd-page-tab',
  '.monthly-activity-summary-card',
  '.monthly-icon-action',
  '.monthly-daily-link-button',
  '.monthly-variety-chip',
  '.monthly-add-work-button',
  '.monthly-excel-trigger',
  '.monthly-pdf-trigger',
  '.monthly-primary-cta',
  '.monthly-secondary-cta',
  '.monthly-actual-source-chip',
  '.daily-plan-workspace .prd-page-tab',
  '.actual-plan-workspace .prd-page-tab',
  '.daily-icon-action',
  '.daily-draft-pill-btn',
  '.daily-quick-actual-btn',
  '.daily-pid-add-bottom',
  '.plan-primary-cta',
  '.plan-secondary-cta',
  '.plan-danger-cta',
  '.plan-period-export-trigger',
  '.ux-glass-trigger',
  '.ux-glass-option',
  '.ua-stat-card',
  '.ua-info-btn',
].join(', ')

const SCAN_DEBOUNCE_MS = 50
const bounceTimers = new WeakMap<HTMLElement, number>()

export default function UiEnhancers(){
  useEffect(()=>{
    let frame=0
    let debounceTimer=0
    const observerConfig:MutationObserverInit={childList:true,subtree:true}

    const scan=()=>{
      frame=0
      if(document.visibilityState==='hidden')return
      // Pause observer while applying DOM enhancements so self-mutations never re-trigger scans.
      observer.disconnect()
      try{
        enhancePasswordInputs()
        enhanceDateInputs()
        enhanceUnitCards()
        enhanceFertilizerFillings()
        enhanceGlossyWheelPickers()
        enhanceBounceGlassDropdowns()
        enhanceGlassDatalistInputs()
        enhanceDesktopLiquidGlassSpotlights()
        enhanceReport()
      }finally{
        observer.observe(document.body,observerConfig)
      }
    }

    const scheduleScan=()=>{
      if(document.visibilityState==='hidden')return
      if(debounceTimer)window.clearTimeout(debounceTimer)
      debounceTimer=window.setTimeout(()=>{
        debounceTimer=0
        if(!frame)frame=requestAnimationFrame(scan)
      },SCAN_DEBOUNCE_MS)
    }

    const observer=new MutationObserver(scheduleScan)
    scan()

    const stopDeviceSync=syncDocumentDeviceAttributes(()=>{
      closeActiveBounceMenu()
      scheduleScan()
    })
    const stopDesktop=attachDesktopSpotlights()
    const stopMobile=attachMobileEnhancers({
      closeOpenPopovers:closeActiveBounceMenu,
    })

    const onClickBounce=(ev:MouseEvent)=>{
      if(prefersReducedMotion())return
      const clickable=(ev.target as HTMLElement|null)?.closest?.(CLICK_BOUNCE_SELECTOR) as HTMLElement|null
      if(!clickable || (clickable as HTMLButtonElement).disabled)return
      const prevTimer=bounceTimers.get(clickable)
      if(prevTimer)window.clearTimeout(prevTimer)
      const startBounce=()=>{
        if(!clickable.isConnected)return
        clickable.classList.add('ux-bouncing')
        const tid=window.setTimeout(()=>{
          clickable.classList.remove('ux-bouncing')
          bounceTimers.delete(clickable)
        },420)
        bounceTimers.set(clickable,tid)
      }
      if(clickable.classList.contains('ux-bouncing')){
        clickable.classList.remove('ux-bouncing')
        requestAnimationFrame(startBounce)
      }else{
        startBounce()
      }
    }

    const onDocCloseBounce=(ev:MouseEvent)=>{if(activeBounceMenu&&!activeBounceMenu.contains(ev.target as Node)&&!(activeBounceTrigger&&activeBounceTrigger.contains(ev.target as Node)))closeActiveBounceMenu()}
    const onKeyCloseBounce=(ev:KeyboardEvent)=>{if(ev.key==='Escape')closeActiveBounceMenu()}
    const onVisibilityChange=()=>{if(document.visibilityState==='visible')scheduleScan()}

    document.addEventListener('click',onClickBounce,true)
    document.addEventListener('click',onDocCloseBounce)
    document.addEventListener('keydown',onKeyCloseBounce)
    document.addEventListener('visibilitychange',onVisibilityChange)
    window.addEventListener('resize',closeActiveBounceMenu,{passive:true})

    return()=>{
      observer.disconnect()
      if(debounceTimer)window.clearTimeout(debounceTimer)
      if(frame)cancelAnimationFrame(frame)
      stopDesktop()
      stopMobile()
      stopDeviceSync()
      document.removeEventListener('click',onClickBounce,true)
      document.removeEventListener('click',onDocCloseBounce)
      document.removeEventListener('keydown',onKeyCloseBounce)
      document.removeEventListener('visibilitychange',onVisibilityChange)
      window.removeEventListener('resize',closeActiveBounceMenu)
      teardownAllGlassDropdowns()
    }
  },[])
  return null
}