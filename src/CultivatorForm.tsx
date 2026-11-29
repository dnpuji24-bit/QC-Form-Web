import {useEffect, useRef, useState} from 'react'
import type {ChangeEvent} from 'react'
import type {User} from './types'
import {canEditAccess, canViewAccess} from './accessControl'
import {loadDraft, saveDraft} from './draftStore'
import {
  blankCultivatorRow, checkSymbols, CULTIVATOR_INTERVAL, CULTIVATOR_TITLE, cultivatorChecks,
  newCultivatorDraft, readCultivatorPhoto,
} from './qcCultivator'
import type {CultivatorDraft, CultivatorMeta, CultivatorPhoto, CultivatorRow} from './qcCultivator'
import './cultivator-form.css'

export default function CultivatorForm({user}: {user: User}) {
  const uid = user.firebaseUid || ''
  if (!uid || !canViewAccess(user, 'qc_cultivator')) return null
  return <CultivatorDraftForm key={uid} draftKey={'cultivator:' + uid} editable={canEditAccess(user, 'qc_cultivator')}/>
}

function CultivatorDraftForm({draftKey, editable}: {draftKey: string; editable: boolean}) {
  const [draft, setDraft] = useState<CultivatorDraft | null>(null)
  const [message, setMessage] = useState('')
  const [photoMessage, setPhotoMessage] = useState('')
  const [addingPhotos, setAddingPhotos] = useState(false)
  const [action, setAction] = useState<'save' | 'print' | 'excel'>()
  const photoInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    void loadDraft<CultivatorDraft>(draftKey).then(saved => {
      if (!active) return
      setDraft(saved ?? newCultivatorDraft())
      setMessage(saved ? 'Draft tersimpan dibuka kembali.' : '')
    })
    return () => { active = false }
  }, [draftKey])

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
    if (actionDisabled || next === 'save' && !editable) return
    setMessage('')
    setAction(next)
    try {
      if (next === 'save') {
        await saveDraft(draftKey, report)
        setMessage('Draft tersimpan di browser ini.')
      } else if (next === 'print') {
        const {printCultivator} = await import('./qcCultivatorPrint')
        await printCultivator(report)
      } else {
        const {exportCultivator} = await import('./qcCultivatorExcel')
        await exportCultivator(report)
        setMessage('File Excel selesai dibuat.')
      }
    } catch {
      setMessage(next === 'save' ? 'Draft gagal disimpan. Isian masih terbuka.'
        : next === 'print' ? 'Pratinjau cetak belum bisa disiapkan. Periksa foto dan coba lagi.'
        : 'File Excel gagal dibuat. Coba ulangi.')
    } finally {
      setAction(undefined)
    }
  }

  return <section className="cultivator-form" aria-labelledby="cultivator-title">
    <div className="cultivator-heading">
      <div><h2 id="cultivator-title">{CULTIVATOR_TITLE}</h2><p>ID input {report.id}</p></div>
      <div className="cultivator-actions">
        <button type="button" disabled={actionDisabled} onClick={() => void run('print')}>Cetak A4</button>
        <button type="button" disabled={actionDisabled} onClick={() => void run('excel')}>Ekspor Excel</button>
      </div>
    </div>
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
      <table className="cultivator-table" aria-label="Checklist kualitas Cultivator">
        <colgroup><col className="cultivator-time"/><col className="cultivator-unit"/><col span={3}/>{editable && <col className="cultivator-remove"/>}</colgroup>
        <thead>
          <tr><th rowSpan={2} scope="col">Jam pemeriksaan</th><th rowSpan={2} scope="col">No. Unit</th><th colSpan={3} scope="colgroup">Checklist kualitas</th>{editable && <th rowSpan={2} scope="col">Aksi</th>}</tr>
          <tr>{cultivatorChecks.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr>
        </thead>
        <tbody>
          {report.rows.map((row, index) => <tr key={row.key}>
            <td className="cultivator-entry" data-label="Jam pemeriksaan"><input type="time" aria-label={'Jam pemeriksaan ' + (index + 1)} value={row.time} onChange={e => changeRow(row.key, {time: e.target.value})}/></td>
            <td className="cultivator-entry" data-label="No. Unit"><input aria-label={'No. Unit ' + (index + 1)} value={row.unit} maxLength={16} autoCapitalize="characters" onChange={e => changeRow(row.key, {unit: e.target.value})}/></td>
            {cultivatorChecks.map(([key, label]) => <td key={key} data-label={label}>
              <div className="cultivator-choices" role="group" aria-label={label + ', pemeriksaan ' + (index + 1)}>
                {(['pass', 'fail'] as const).map(result => <button key={result} type="button" data-result={result}
                  aria-label={result === 'pass' ? 'Sesuai' : 'Tidak sesuai'} aria-pressed={row[key] === result}
                  onClick={() => changeRow(row.key, {[key]: row[key] === result ? '' : result})}>{checkSymbols[result]}</button>)}
              </div>
            </td>)}
            {editable && <td className="cultivator-remove-cell"><button type="button" aria-label={'Hapus pemeriksaan ' + (index + 1)} onClick={() => removeRow(row)}>Hapus</button></td>}
          </tr>)}
        </tbody>
      </table>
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
        <label>Nama Mandor<input value={report.meta.mandor} maxLength={55} onChange={e => changeMeta('mandor', e.target.value)}/></label>
        <label>Nama Asisten<input value={report.meta.asisten} maxLength={55} onChange={e => changeMeta('asisten', e.target.value)}/></label>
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
    <div className="cultivator-actions">
      {editable && <button className="cultivator-save" type="button" disabled={actionDisabled} onClick={() => void run('save')}>Simpan draft lokal</button>}
      {message && <p role="status">{message}</p>}
    </div>
  </section>
}
