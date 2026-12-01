import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { collection } from 'firebase/firestore'
import { firestoreDb } from './firebase'
import type { SupportUnitRequirement } from './dailyUnitSupport'
import type { OperationalResource } from './masterOperationalResources'
import { getPlanDocsWithCache } from './planOfflineReads'
import { conditionAt, key, normalizeAssignment, normalizeEvent, normalizeUnitNumber, overlaps, shiftWindow, unitMatchesType, type UnitAssignment, type UnitEvent, type UnitNumber } from './unitDispatchModel'

type Picker = 'primary' | 'support'
type Props = {
  unitTypes: OperationalResource[]
  unitName: string
  date: string
  shift: string
  canViewDispatch: boolean
  required: number
  preferred: string[]
  support: SupportUnitRequirement[]
  onEquipment: (name: string) => void
  onPreferred: (codes: string[]) => void
  onSupport: (code: string, name: string, selected: boolean) => void
  onSupportNotes: (id: string, notes: string) => void
  onRemoveSupport: (id: string) => void
}
type DispatchSnapshot = {events: UnitEvent[]; assignments: UnitAssignment[]}
type UnitOption = Pick<UnitNumber, 'id' | 'code' | 'kind' | 'active' | 'implement'>
const conditionLabel = {
  READY: 'Ready', BREAKDOWN: 'Breakdown', MAINTENANCE: 'Maintenance',
  OUT_OF_SERVICE: 'Out of Service', PENDING_INSPECTION: 'Pemeriksaan',
}

export default function DailyUnitAvailability({
  unitTypes, unitName, date, shift, canViewDispatch, required, preferred, support,
  onEquipment, onPreferred, onSupport, onSupportNotes, onRemoveSupport,
}: Props) {
  const id = useId()
  const triggers = useRef<Partial<Record<Picker, HTMLButtonElement | null>>>({})
  const [picker, setPicker] = useState<Picker | null>(null)
  const [query, setQuery] = useState('')
  const [units, setUnits] = useState<UnitNumber[] | null>(null)
  const [catalogError, setCatalogError] = useState(false)
  const [dispatch, setDispatch] = useState<DispatchSnapshot | null>(null)
  const [dispatchChecked, setDispatchChecked] = useState(false)
  const pickerOpen = picker !== null

  useEffect(() => {
    const db = firestoreDb
    if (!db) { setCatalogError(true); return }
    let current = true
    void getPlanDocsWithCache(collection(db, 'master_unit_numbers')).then(snapshot => {
      if (current) setUnits(snapshot.docs.map(doc => normalizeUnitNumber(doc.id, doc.data())).filter(unit => unit.active && unit.code))
    }).catch(() => { if (current) setCatalogError(true) })
    return () => { current = false }
  }, [])

  useEffect(() => {
    const db = firestoreDb
    setDispatch(null)
    setDispatchChecked(false)
    if (!db || !canViewDispatch || !pickerOpen || !date) return
    let current = true
    void Promise.all([
      getPlanDocsWithCache(collection(db, 'unit_events')),
      getPlanDocsWithCache(collection(db, 'unit_assignments')),
    ]).then(([events, assignments]) => {
      if (current) setDispatch({
        events: events.docs.map(doc => normalizeEvent(doc.id, doc.data())),
        assignments: assignments.docs.map(doc => normalizeAssignment(doc.id, doc.data())),
      })
    }).catch(() => {}).finally(() => { if (current) setDispatchChecked(true) })
    return () => { current = false }
  }, [canViewDispatch, pickerOpen, date, shift])

  const catalog = useMemo(() => {
    const typesById = new Map(unitTypes.map(type => [type.id, type.name]))
    return (units || []).map(unit => ({ ...unit, kind: typesById.get(unit.parentUnitId) || unit.kind || unit.implement }))
      .sort((a, b) => a.code.localeCompare(b.code, 'id', {numeric:true}))
  }, [unitTypes, units])
  const typeNames = Array.from(new Set([
    ...unitTypes.map(type => type.name), ...catalog.map(unit => unit.kind), unitName,
  ].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'id'))
  const supportCodes = support.flatMap(row => row.unitPreferredCodes)
  const activePicker = !unitName && !preferred.length && picker === 'primary' ? null : picker
  const isPrimary = activePicker === 'primary'
  const selectedCodes = isPrimary ? preferred : supportCodes
  const selected = new Set(selectedCodes.map(code => code.toUpperCase()))
  const used = new Set((isPrimary ? supportCodes : preferred).map(code => code.toUpperCase()))
  const options = new Map<string, UnitOption>()
  for (const unit of catalog) {
    if ((!isPrimary && unit.kind) || (isPrimary && unitMatchesType(unit, unitName))) {
      const code = unit.code.toUpperCase()
      if (!options.has(code)) options.set(code, unit)
    }
  }
  // Existing drafts can contain units that were renamed, deactivated, or removed.
  // Keep them removable even while the catalog is unavailable.
  for (const code of selectedCodes) {
    const codeKey = code.toUpperCase()
    if (!options.has(codeKey)) options.set(codeKey, {
      id:'', code, kind:isPrimary ? unitName : support.find(row => row.unitPreferredCodes.includes(code))?.unitName || '',
      active:false, implement:'',
    })
  }
  const search = key(query)
  const visible = [...options.entries()].filter(([, unit]) => key([unit.code, unit.kind, unit.implement].join(' ')).includes(search))
  const range = date ? shiftWindow(date, shift) : null
  const checking = canViewDispatch && !!date && !dispatchChecked

  function open(next: Picker | null) {
    setPicker(next)
    setQuery('')
  }
  function toggleUnit(unit: UnitOption, checked: boolean) {
    if (isPrimary) onPreferred(checked ? [...preferred, unit.code] : preferred.filter(code => key(code) !== key(unit.code)))
    else onSupport(unit.code, unit.kind, checked)
  }
  function disclosure(group: Picker, label: string, count: number, planned = count) {
    const expanded = activePicker === group
    return <button type="button" ref={el => { triggers.current[group] = el }} className="daily-unit-trigger"
      aria-expanded={expanded} aria-controls={id+'-'+group} disabled={group==='primary'&&!unitName&&!preferred.length}
      onClick={() => open(expanded ? null : group)}>
      <span>{label}</span>
      <output>{planned === count ? count+' unit' : count+' dipilih / '+planned+' dibutuhkan'}</output>
      <span className="daily-unit-chevron" aria-hidden="true" />
    </button>
  }

  return <>
    <label className="daily-unit-field"><span>Jenis Unit / Equipment</span>
      <select value={unitName} onChange={event => {
        const name = event.currentTarget.value
        onEquipment(name)
        open(name ? 'primary' : null)
      }}>
        <option value="">Pilih equipment</option>
        {typeNames.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>
    <div className="daily-units">
      <div className="daily-unit-triggers">
        {disclosure('primary', 'Unit utama', preferred.length, required)}
        {disclosure('support', 'Unit support tambahan', supportCodes.length, support.reduce((total, row) => total + row.unitRequired, 0))}
      </div>
      {(['primary','support'] as const).map(group => <section key={group} id={id+'-'+group} hidden={activePicker!==group}
        aria-label={group==='primary'?'Pilihan unit utama':'Pilihan unit support'} className="daily-unit-panel"
        onKeyDown={event => {
          if(event.key==='Enter' && event.target instanceof HTMLInputElement && event.target.type==='search')event.preventDefault()
          if(event.key==='Escape'){event.preventDefault();open(null);triggers.current[group]?.focus()}
        }}>
        {activePicker===group&&<>
          <input type="search" aria-label={isPrimary?'Cari nomor unit utama':'Cari nomor atau jenis unit support'}
            placeholder={isPrimary?'Cari nomor unit':'Cari nomor atau jenis unit'} autoComplete="off" value={query} onChange={event=>setQuery(event.currentTarget.value)} />
          {catalogError ? <small role="status">Daftar Unit Management belum dapat dimuat.</small>
            : !units ? <small role="status">Memuat Unit Management…</small>
              : checking ? <small role="status">Memeriksa ketersediaan dari Unit Dispatch…</small>
                : !dispatch ? <small role="status">Ketersediaan Dispatch belum terverifikasi.</small> : null}
          {visible.length>0&&<div className="daily-unit-options">
            {visible.map(([code, unit]) => {
              const checked = selected.has(code)
              const alreadyUsed = used.has(code)
              const condition = dispatch && range ? conditionAt(dispatch.events, unit.id, range.startMinute) : null
              const assigned = dispatch && range && dispatch.assignments.some(assignment =>
                assignment.unitId === unit.id && !['CANCELLED','REPLACED'].includes(assignment.status) && overlaps(assignment, range))
              const unavailable = condition && condition !== 'READY'
              const status = alreadyUsed ? (isPrimary ? 'Dipilih sebagai support' : 'Dipilih sebagai unit utama')
                : !unit.active ? 'Di luar daftar aktif'
                  : unavailable ? conditionLabel[condition] : assigned ? 'Sudah terjadwal' : condition ? conditionLabel[condition] : ''
              return <label className="daily-unit-option" key={code}>
                <input type="checkbox" checked={checked} disabled={!checked && (alreadyUsed || checking || !!unavailable || !!assigned)}
                  onChange={event=>toggleUnit(unit,event.currentTarget.checked)} />
                <span><strong>{unit.code}</strong><small>{[unit.kind, status].filter(Boolean).join(' · ')}</small></span>
              </label>
            })}
          </div>}
          {!visible.length && units && <small role="status">{search?'Unit tidak ditemukan.':'Belum ada unit aktif untuk pilihan ini.'}</small>}
          {dispatch&&<small className="muted">Unit Ready tersedia untuk Shift 1 maupun 2 jika belum terjadwal.</small>}
          {group==='support'&&support.map(row=><div key={row.id} className="daily-unit-note">
            <label><span>Keterangan {row.unitName}</span>
              <input value={row.notes} onChange={event=>onSupportNotes(row.id,event.currentTarget.value)} placeholder="Opsional" />
            </label>
            <button type="button" onClick={()=>onRemoveSupport(row.id)}>Hapus {row.unitName}</button>
          </div>)}
        </>}
      </section>)}
    </div>
  </>
}
