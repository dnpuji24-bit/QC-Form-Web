import {useEffect, useRef, useState} from 'react'
import type {ChangeEvent} from 'react'
import {AutoComplete, Input} from 'antd'
import type {User} from './types'
import {canEditAccess, canViewAccess} from './accessControl'
import {clearDraft, loadDraft, saveDraft} from './draftStore'
import {loadOperationalResources, loadUnitNumbersForEquipment, mergeResourceNames} from './masterOperationalResources'
import {
  blankCultivatorRow, checkSymbols, CULTIVATOR_INTERVAL, CULTIVATOR_TITLE, cultivatorChecks,
  newCultivatorDraft, readCultivatorPhoto,
} from './qcCultivator'
import type {CultivatorDraft, CultivatorMeta, CultivatorPhoto, CultivatorRow} from './qcCultivator'
import {
  flushCultivatorOfflineQueue,
  loadCultivatorRecordsWithMeta,
  saveCultivatorToFirestore,
  softDeleteCultivatorRecord,
  unfinalizeCultivatorRecord,
  type CultivatorRecordDoc,
} from './cultivatorFirestore'
import {canModifyFinalRecord} from './finalRecordGovernance'
import OfflineFreshnessNotice from './components/OfflineFreshnessNotice'
import {SoftDeleteRestorePanel} from './components/SoftDeleteRestorePanel'
import type {OfflineFreshnessInfo} from './offlineCacheAndQueue.mjs'
import './cultivator-form.css'

export default function CultivatorForm({user}: {user: User}) {
  const uid = user.firebaseUid || ''
  if (!uid || !canViewAccess(user, 'qc_cultivator')) return null
  return <CultivatorDraftForm key={uid} user={user} draftKey={'cultivator:' + uid} editable={canEditAccess(user, 'qc_cultivator')}/>
}

function CultivatorDraftForm({user, draftKey, editable}: {user: User; draftKey: string; editable: boolean}) {
  const [draft, setDraft] = useState<CultivatorDraft | null>(null)
  const [editingServerDoc, setEditingServerDoc] = useState<CultivatorRecordDoc | null>(null)
  const [serverRecords, setServerRecords] = useState<CultivatorRecordDoc[]>([])
  const [freshness, setFreshness] = useState<OfflineFreshnessInfo | null>(null)
  const [pendingQueueCount, setPendingQueueCount] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [message, setMessage] = useState('')
  const [photoMessage, setPhotoMessage] = useState('')
  const [addingPhotos, setAddingPhotos] = useState(false)
  const [action, setAction] = useState<'save' | 'server_draft' | 'finalize' | 'print' | 'excel'>()
  const photoInput = useRef<HTMLInputElement>(null)
  const [names, setNames] = useState({mandor: searchOptions([]), asisten: searchOptions([])})
  const [unitOptions, setUnitOptions] = useState<SearchOption[]>([])
  const [unitMasterMessage, setUnitMasterMessage] = useState('')
  const [masterUnavailable, setMasterUnavailable] = useState(false)

  async function refreshServerRecords() {
    const res = await loadCultivatorRecordsWithMeta(user.firebaseUid || '')
    setServerRecords(res.items)
    setFreshness(res.freshness)
    setPendingQueueCount(res.pendingCount)
  }

  async function syncOfflineQueue() {
    if (syncing || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    setSyncing(true)
    try {
      const res = await flushCultivatorOfflineQueue(user)
      if (res.sent > 0) setMessage(`${res.sent} rekaman QC Cultivator dari antrean offline berhasil dikirim.`)
      await refreshServerRecords()
    } finally {
      setSyncing(false)
    }
  }

  useEffect(() => {
    let active = true
    void loadDraft<CultivatorDraft>(draftKey).then(saved => {
      if (!active) return
      setDraft(saved ?? newCultivatorDraft())
      setMessage(saved ? 'Draft tersimpan dibuka kembali.' : '')
    })
    void loadCultivatorRecordsWithMeta(user.firebaseUid || '').then(res => {
      if (!active) return
      setServerRecords(res.items)
      setFreshness(res.freshness)
      setPendingQueueCount(res.pendingCount)
    })
    const onOnline = () => { void syncOfflineQueue() }
    window.addEventListener('online', onOnline)
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void flushCultivatorOfflineQueue(user).then(res => { if (res.sent > 0 && active) void refreshServerRecords() })
    }
    return () => { active = false; window.removeEventListener('online', onOnline) }
  }, [draftKey])

  useEffect(() => {
    if (!editable) return
    let active = true
    void Promise.allSettled([loadOperationalResources('foreman'), loadOperationalResources('assistant')]).then(([foremen, assistants]) => {
      if (!active) return
      setNames({
        mandor: foremen.status === 'fulfilled' ? searchOptions(mergeResourceNames(foremen.value)) : [],
        asisten: assistants.status === 'fulfilled' ? searchOptions(mergeResourceNames(assistants.value)) : [],
      })
      setMasterUnavailable(foremen.status === 'rejected' || assistants.status === 'rejected')
    })
    return () => { active = false }
  }, [editable])

  useEffect(() => {
    if (!editable) return
    let active = true
    void loadUnitNumbersForEquipment('Final Cultivasi').then(codes => {
      if (!active) return
      setUnitOptions(searchOptions(codes))
      setUnitMasterMessage(codes.length ? '' : 'Belum ada unit aktif berjenis Final Cultivasi. Nomor unit bisa diketik.')
    }).catch(() => {
      if (active) setUnitMasterMessage('Daftar unit Final Cultivasi belum bisa dimuat. Nomor unit masih bisa diketik.')
    })
    return () => { active = false }
  }, [editable])

  if (!draft) return <p role="status">Memuat draft Cultivator…</p>
  const report = draft
  const editingDisabled = !editable || action === 'save'
  const actionDisabled = addingPhotos || Boolean(action)

  function changeMeta(key: keyof CultivatorMeta, value: string) {
    setDraft(current => current && {...current, meta: {...current.meta, [key]: value}})
    setMessage('')
  }

  function changeRow(key: string, values: Partial<Omit<CultivatorRow, 'key'>>) {
    setDraft(current => current && {...current, rows: current.rows.map(row => row.key === key ? {...row, ...values} : row)})
    setMessage('')
  }

  function duplicateRow(row: CultivatorRow) {
    const nextRow = {...blankCultivatorRow(), unit: row.unit}
    setDraft(current => {
      if (!current) return current
      const index = current.rows.findIndex(item => item.key === row.key)
      if (index < 0) return current
      return {...current, rows: [...current.rows.slice(0, index + 1), nextRow, ...current.rows.slice(index + 1)]}
    })
    setMessage('')
  }

  function removeRow(row: CultivatorRow) {
    if ((row.time || row.unit || cultivatorChecks.some(([key]) => row[key])) &&
        !window.confirm('Hapus pemeriksaan ini dari draft?')) return
    setDraft(current => {
      if (!current) return current
      const rows = current.rows.filter(item => item.key !== row.key)
      return {...current, rows: rows.length ? rows : [blankCultivatorRow()]}
    })
    setMessage('')
  }

  async function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    if (!files.length || !editable || addingPhotos) return
    setAddingPhotos(true)
    setPhotoMessage('Membuka foto…')
    const photos: CultivatorPhoto[] = []
    for (const file of files) {
      try { photos.push(await readCultivatorPhoto(file)) } catch { /* Keep the photos that could be decoded. */ }
    }
    if (photos.length) {
      setDraft(current => current && {...current, photos: [...current.photos, ...photos]})
      setMessage('')
    }
    const failed = files.length - photos.length
    setPhotoMessage(failed ? failed + ' file tidak bisa dibuka. Coba format JPG atau PNG.' : '')
    setAddingPhotos(false)
  }

  async function run(next: NonNullable<typeof action>) {
    if (actionDisabled || ((next === 'save' || next === 'server_draft' || next === 'finalize') && !editable)) return
    setMessage('')
    setAction(next)
    try {
      if (next === 'save') {
        await saveDraft(draftKey, report)
        setMessage('Draft tersimpan di browser ini.')
      } else if (next === 'server_draft' || next === 'finalize') {
        let editReason = ''
        if (editingServerDoc && editingServerDoc.saveType === 'uploaded') {
          if (!canModifyFinalRecord(user)) {
            setMessage('Rekaman final terkunci bagi pembuatnya. Diperlukan izin Ubah Rekaman Final.')
            return
          }
          const input = window.prompt('Alasan perubahan rekaman final QC Cultivator (wajib):', '')
          if (!input || input.trim().length < 3) {
            setMessage('Alasan perubahan minimal 3 karakter wajib diisi.')
            return
          }
          editReason = input.trim()
        }
        const mode = next === 'finalize' ? 'uploaded' : 'draft'
        await saveCultivatorToFirestore(user, report, mode, editReason, editingServerDoc)
        if (mode === 'uploaded') {
          await clearDraft(draftKey).catch(() => {})
          setDraft(newCultivatorDraft())
          setEditingServerDoc(null)
          setMessage('QC Cultivator berhasil difinalisasi ke server Firestore dan terkunci bagi pembuatnya.')
        } else {
          setMessage('Draft QC Cultivator tersimpan ke server Firestore.')
        }
        await refreshServerRecords()
      } else if (next === 'print') {
        const {printCultivator} = await import('./qcCultivatorPrint')
        await printCultivator(report)
      } else {
        const {exportCultivator} = await import('./qcCultivatorExcel')
        await exportCultivator(report)
        setMessage('File Excel selesai dibuat.')
      }
    } catch (cause) {
      setMessage(cause instanceof Error && cause.message
        ? cause.message
        : next === 'save' ? 'Draft gagal disimpan. Isian masih terbuka.'
        : next === 'print' ? 'Pratinjau cetak belum bisa disiapkan. Periksa foto dan coba lagi.'
        : 'Aksi belum berhasil. Coba ulangi.')
    } finally {
      setAction(undefined)
    }
  }

  return <section className="cultivator-form" aria-labelledby="cultivator-title">
    <div className="cultivator-heading">
      <div className="qc-entry-heading-main">
        <div className="qc-entry-eyebrow-row">
          <span className="qc-entry-eyebrow">Form QC · Cultivator</span>
          <span className={`qc-entry-mode-badge${editingServerDoc?.saveType === 'uploaded' ? ' is-final' : editingServerDoc ? ' is-edit' : ''}`}>
            {editingServerDoc ? (editingServerDoc.saveType === 'uploaded' ? 'Mengedit Final' : 'Mengedit Draft') : 'Sesi Baru · Draft Lokal'}
          </span>
        </div>
        <h2 id="cultivator-title">{CULTIVATOR_TITLE}</h2>
        <p>ID input {report.id}{editingServerDoc ? ` · Mengedit (${editingServerDoc.saveType === 'uploaded' ? 'FINAL' : 'DRAFT'})` : ''}</p>
      </div>
      <div className="cultivator-actions">
        <button type="button" disabled={actionDisabled} onClick={() => void run('print')}>Cetak A4</button>
        <button type="button" disabled={actionDisabled} onClick={() => void run('excel')}>Ekspor Excel</button>
      </div>
    </div>
    <OfflineFreshnessNotice info={freshness} pendingCount={pendingQueueCount} onSync={() => void syncOfflineQueue()} syncing={syncing}/>
    {!editable && <p role="status">Akses lihat. Isian draft hanya bisa dibaca.</p>}
    <fieldset className="cultivator-panel" disabled={editingDisabled}>
      <legend>Identitas pemeriksaan</legend>
      <div className="cultivator-identity">
        <label>No. BKM<input value={report.meta.bkm} maxLength={32} onChange={e => changeMeta('bkm', e.target.value)}/></label>
        <label>Tanggal<input type="date" value={report.meta.date} onChange={e => changeMeta('date', e.target.value)}/></label>
        <label><span id="cultivator-shift-label">Shift</span><select aria-labelledby="cultivator-shift-label" value={report.meta.shift} onChange={e => changeMeta('shift', e.target.value)}>
          <option value="">Pilih shift</option><option value="1">1</option><option value="2">2</option>
        </select></label>
        <label>Paddock<input value={report.meta.paddock} maxLength={36} autoCapitalize="characters" onChange={e => changeMeta('paddock', e.target.value)}/></label>
      </div>
    </fieldset>
    <fieldset className="cultivator-panel" disabled={editingDisabled}>
      <legend>Pemeriksaan per jam</legend>
      <p className="cultivator-hint">{CULTIVATOR_INTERVAL}</p>
      {editable && unitMasterMessage && <p className="cultivator-hint" role="status">{unitMasterMessage}</p>}
      <div className="cultivator-checklist" data-editable={editable}>
        <div className="cultivator-check-header" aria-hidden="true">
          <span>Jam pemeriksaan</span><span>No. Unit</span>
          {cultivatorChecks.map(([key, label]) => <span key={key}>{label}</span>)}
          {editable && <span>Aksi</span>}
        </div>
        {report.rows.map((row, index) => <div className="cultivator-check-row" key={row.key} role="group" aria-label={'Pemeriksaan ' + (index + 1)}>
          <h3>Pemeriksaan {index + 1}</h3>
          <label className="cultivator-entry"><span>Jam pemeriksaan</span><input type="time" aria-label={'Jam pemeriksaan ' + (index + 1)} value={row.time} onChange={e => changeRow(row.key, {time: e.target.value})}/></label>
          <CultivatorSearchField id={'cultivator-unit-' + row.key} heading="No. Unit" ariaLabel={'No. Unit ' + (index + 1)}
            options={unitOptions} value={row.unit} disabled={editingDisabled} unit
            onChange={value => changeRow(row.key, {unit: value})}/>
          {cultivatorChecks.map(([key, label]) => <div className="cultivator-criterion" key={key}>
            <span>{label}</span>
            <div className="cultivator-choices" role="group" aria-label={label + ', pemeriksaan ' + (index + 1)}>
              {(['pass', 'fail'] as const).map(result => <button key={result} type="button" data-result={result}
                aria-label={result === 'pass' ? 'Sesuai' : 'Tidak sesuai'} aria-pressed={row[key] === result}
                onClick={() => changeRow(row.key, {[key]: row[key] === result ? '' : result})}>{checkSymbols[result]}</button>)}
            </div>
          </div>)}
          {editable && <div className="cultivator-row-actions">
            <button type="button" aria-label={'Duplikat pemeriksaan ' + (index + 1)} disabled={!row.unit.trim()}
              onClick={() => duplicateRow(row)}>Duplikat</button>
            <button type="button" aria-label={'Hapus pemeriksaan ' + (index + 1)} onClick={() => removeRow(row)}>Hapus</button>
          </div>}
        </div>)}
      </div>
      <div className="cultivator-check-footer">
        {editable && <button type="button" onClick={() => {
          const row = blankCultivatorRow()
          setDraft(current => current && {...current, rows: [...current.rows, row]})
          setMessage('')
        }}>+ Tambah pemeriksaan</button>}
        <p className="cultivator-hint">✓ Sesuai · × Tidak sesuai · Tanpa pilihan berarti belum dinilai</p>
      </div>
    </fieldset>
    <fieldset className="cultivator-panel" disabled={editingDisabled}>
      <legend>Catatan dan nama petugas</legend>
      <div className="cultivator-details">
        <label className="cultivator-notes">Catatan<textarea rows={3} maxLength={400} value={report.meta.notes} onChange={e => changeMeta('notes', e.target.value)}/></label>
        <CultivatorSearchField id="cultivator-mandor" heading="Nama Mandor" options={names.mandor} value={report.meta.mandor}
          disabled={editingDisabled} onChange={value => changeMeta('mandor', value)}/>
        <CultivatorSearchField id="cultivator-asisten" heading="Nama Asisten" options={names.asisten} value={report.meta.asisten}
          disabled={editingDisabled} onChange={value => changeMeta('asisten', value)}/>
        {editable && masterUnavailable && <p className="cultivator-notes cultivator-hint" role="status">Sebagian daftar master belum bisa dimuat. Nama masih bisa diketik.</p>}
      </div>
    </fieldset>
    <fieldset className="cultivator-panel" disabled={editingDisabled}>
      <legend>Foto pemeriksaan</legend>
      <div className="cultivator-actions">
        {editable && <>
          <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={e => void addPhotos(e)}/>
          <button type="button" disabled={addingPhotos} onClick={() => photoInput.current?.click()}>Tambah foto</button>
        </>}
        <span className="cultivator-hint" aria-live="polite">{report.photos.length} foto terlampir</span>
      </div>
      {editable && <p className="cultivator-hint">Pilih beberapa foto sekaligus atau tambahkan lagi setelahnya.</p>}
      {photoMessage && <p role="status">{photoMessage}</p>}
      {report.photos.length > 0 && <div className="cultivator-photos">
        {report.photos.map((photo, index) => <figure key={photo.key}>
          <img src={photo.data} alt={'Foto pemeriksaan ' + (index + 1)}/>
          <figcaption><span>{photo.name}</span>{editable && <button type="button" aria-label={'Hapus foto ' + (index + 1)}
            onClick={() => {
              setDraft(current => current && {...current, photos: current.photos.filter(item => item.key !== photo.key)})
              setMessage('')
            }}>Hapus</button>}</figcaption>
        </figure>)}
      </div>}
    </fieldset>
    <div className="cultivator-actions" style={{flexWrap:'wrap',gap:8}}>
      {editable && <button className="cultivator-save" type="button" disabled={actionDisabled} onClick={() => void run('save')}>Simpan draft lokal</button>}
      {editable && <button type="button" disabled={actionDisabled} onClick={() => void run('server_draft')}>Simpan draft server</button>}
      {editable && <button className="primary" type="button" disabled={actionDisabled} onClick={() => void run('finalize')}>Finalisasi ke Server</button>}
      {editingServerDoc && <button type="button" disabled={actionDisabled} onClick={() => { setEditingServerDoc(null); setDraft(newCultivatorDraft()) }}>Buat Form Baru</button>}
      {message && <p role="status">{message}</p>}
    </div>
    <div className="panel" style={{marginTop:16}}>
      <div className="section-head">
        <div><h3>Rekaman QC Cultivator Tersimpan ({serverRecords.length})</h3><p className="muted">Rekaman final terkunci bagi pembuatnya; hanya Owner atau peran berizin Ubah Rekaman Final yang dapat menyunting atau membatalkan finalisasi.</p></div>
        <button type="button" onClick={() => void refreshServerRecords()}>↻ Refresh</button>
      </div>
      {!serverRecords.length ? <p className="muted">Belum ada rekaman QC Cultivator di server Firestore.</p> :
        <div className="table-wrap"><table><thead><tr><th>Tanggal</th><th>Paddock</th><th>Unit</th><th>Pemeriksaan</th><th>Pelaku</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
          {serverRecords.map(rec => {
            const isFinal = rec.saveType === 'uploaded'
            const canEditThis = editable && (!isFinal || canModifyFinalRecord(user))
            return <tr key={rec.id}>
              <td>{rec.date || '—'}</td>
              <td><strong>{rec.paddock || '—'}</strong></td>
              <td>{rec.noUnit || '—'}</td>
              <td>{rec.rowsCount} titik</td>
              <td>{rec.inputtedBy || '—'}</td>
              <td><span className={'status-pill ' + (isFinal ? 'success' : 'warning')}>{isFinal ? 'Final (Terkunci)' : 'Draft'}</span></td>
              <td><div className="row-actions" style={{display:'flex',flexWrap:'wrap',gap:6}}>
                {canEditThis && <button type="button" onClick={() => { setEditingServerDoc(rec); setDraft(rec.draftSnapshot); setMessage('Rekaman dimuat ke form.') }}>{isFinal ? 'Ubah Final' : 'Sunting'}</button>}
                {isFinal && canModifyFinalRecord(user) && <button type="button" onClick={async () => {
                  const reason = window.prompt('Alasan membatalkan finalisasi (kembali ke draft):', '')
                  if (!reason || reason.trim().length < 3) return
                  try { await unfinalizeCultivatorRecord(user, rec, reason); setMessage('Rekaman dikembalikan ke draft.'); await refreshServerRecords() }
                  catch (e) { setMessage(e instanceof Error ? e.message : 'Gagal membatalkan finalisasi.') }
                }}>Batal Final</button>}
                {canEditThis && <button type="button" onClick={async () => {
                  const reason = window.prompt('Alasan hapus (soft delete, dapat dipulihkan):', '')
                  if (!reason || reason.trim().length < 3) return
                  try { await softDeleteCultivatorRecord(user, rec, reason); setMessage('Rekaman ditandai terhapus (soft delete).'); await refreshServerRecords() }
                  catch (e) { setMessage(e instanceof Error ? e.message : 'Gagal menghapus.') }
                }}>Hapus</button>}
              </div></td>
            </tr>
          })}
        </tbody></table></div>}
    </div>
    <SoftDeleteRestorePanel
      user={user}
      table="record_cultivator"
      tableLabel="QC Cultivator"
      onRestored={() => void refreshServerRecords()}
    />
  </section>
}

type SearchOption = {value: string; label: string}

function searchOptions(values: string[]): SearchOption[] {
  return values.map(value => ({value, label: value}))
}

function CultivatorSearchField({id, heading, ariaLabel = heading, options, value, disabled, unit = false, onChange}: {
  id: string; heading: string; ariaLabel?: string; options: SearchOption[]; value: string;
  disabled: boolean; unit?: boolean; onChange: (value: string) => void;
}) {
  return <div className={unit ? 'cultivator-search cultivator-entry' : 'cultivator-search'}>
    <label htmlFor={id}>{heading}</label>
    <AutoComplete
      id={id}
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      allowClear
      virtual={false}
      options={options}
      showSearch={{filterOption: (input, option) => {
        const candidate = option?.value.toLocaleLowerCase('id') ?? ''
        const query = input.trim().toLocaleLowerCase('id')
        if (unit) return candidate.replace(/[^\p{L}\p{N}]/gu, '').includes(query.replace(/[^\p{L}\p{N}]/gu, ''))
        return query.split(/\s+/).every(term => candidate.includes(term))
      }}}
      onChange={onChange}
      classNames={{popup: {root: 'cultivator-search-popup'}}}
    >
      <Input maxLength={unit ? 16 : 55} autoComplete="off" autoCapitalize={unit ? 'characters' : undefined}
        placeholder={unit ? 'Cari unit' : 'Cari ' + heading.toLocaleLowerCase('id')}/>
    </AutoComplete>
  </div>
}
