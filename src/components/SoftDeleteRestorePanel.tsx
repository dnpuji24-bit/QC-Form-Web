import { useContext, useEffect, useState } from 'react'
import YinYangRefreshButton from '../YinYangRefreshButton'
import { TableSkeletonRows } from './TableSkeletonRows'
import { NativeOfflineContext } from '../nativeOfflineRuntime'
import {
  canOwnerRestoreSoftDelete,
  validateRestoreReason,
  type PendingSoftDeleteItem,
  type RestorableSoftDeleteTable,
} from '../softDeleteRestoreCore.mjs'
import {
  loadPendingSoftDeletedRecords,
  restoreSoftDeletedRecord,
} from '../softDeleteRestore'
import type { User } from '../types'
import './soft-delete-restore.css'

export function SoftDeleteRestorePanel({
  user,
  table,
  tableLabel,
  onRestored,
}: {
  user?: User
  table: RestorableSoftDeleteTable
  tableLabel: string
  onRestored?: () => void | Promise<void>
}) {
  const retainedOffline = useContext(NativeOfflineContext)
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [restoringId, setRestoringId] = useState('')
  const [rows, setRows] = useState<PendingSoftDeleteItem[]>([])
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [selected, setSelected] = useState<PendingSoftDeleteItem | null>(null)
  const [reason, setReason] = useState('')
  const [statusTone, setStatusTone] = useState<'info' | 'warning' | 'error' | 'success'>('info')
  const [statusMessage, setStatusMessage] = useState('')

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onOnline = () => setBrowserOnline(true)
    const onOffline = () => setBrowserOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  if (!canOwnerRestoreSoftDelete(user)) return null

  const isOffline = !browserOnline || retainedOffline

  async function refresh() {
    if (isOffline) {
      setStatusTone('warning')
      setStatusMessage('Pemulihan rekaman terhapus hanya tersedia saat perangkat online.')
      return
    }
    setBusy(true)
    setStatusMessage('')
    try {
      const list = await loadPendingSoftDeletedRecords(user, table)
      setRows(list)
      setLoadedOnce(true)
      if (!list.length) {
        setStatusTone('info')
        setStatusMessage(`Tidak ada rekaman ${tableLabel} terhapus yang menunggu pemulihan.`)
      }
    } catch (error) {
      setStatusTone('error')
      setStatusMessage(error instanceof Error ? error.message : 'Gagal memuat daftar rekaman terhapus.')
    } finally {
      setBusy(false)
    }
  }

  function handleToggle() {
    const nextOpen = !open
    setOpen(nextOpen)
    setSelected(null)
    setReason('')
    if (nextOpen && !loadedOnce && !isOffline) {
      void refresh()
    }
  }

  async function confirmRestore() {
    if (!selected) return
    if (isOffline) {
      setStatusTone('warning')
      setStatusMessage('Sambungkan internet terlebih dahulu untuk memulihkan rekaman.')
      return
    }
    const checked = validateRestoreReason(reason)
    if (!checked.ok) {
      setStatusTone('error')
      setStatusMessage(checked.error)
      return
    }
    setRestoringId(selected.id)
    setStatusMessage('')
    try {
      await restoreSoftDeletedRecord(user, selected, checked.reason)
      const restoredId = selected.idRekaman
      setRows(current => current.filter(item => item.id !== selected.id))
      setSelected(null)
      setReason('')
      setStatusTone('success')
      setStatusMessage(`Rekaman ${tableLabel} (${restoredId}) berhasil dipulihkan dan tercatat permanen di audit.`)
      await onRestored?.()
    } catch (error) {
      setStatusTone('error')
      setStatusMessage(error instanceof Error ? error.message : 'Gagal memulihkan rekaman terhapus.')
    } finally {
      setRestoringId('')
    }
  }

  return (
    <section
      className="sd-restore-panel"
      data-owner-restore-panel={table}
      aria-label={`Pemulihan rekaman terhapus ${tableLabel}`}
    >
      <div className="sd-restore-head">
        <div className="sd-restore-title-group">
          <h3 className="sd-restore-title">Pemulihan Rekaman Terhapus · {tableLabel}</h3>
          <p className="sd-restore-subtitle">
            Khusus Owner (online). Penandaan pemulihan tercatat satu kali pada catatan penghapusan dan diaudit di riwayat perubahan.
          </p>
        </div>
        <div className="sd-restore-head-actions">
          <button
            type="button"
            className="sd-restore-toggle-btn"
            aria-expanded={open}
            onClick={handleToggle}
          >
            {open ? 'Tutup Daftar Terhapus' : `Lihat Terhapus${loadedOnce ? ` (${rows.length})` : ''}`}
          </button>
          {open && (
            <YinYangRefreshButton
              busy={busy}
              disabled={isOffline}
              label="Muat Ulang"
              title="Muat ulang daftar rekaman terhapus dari server"
              className="sd-restore-refresh-btn"
              onClick={() => void refresh()}
            />
          )}
        </div>
      </div>

      {open && isOffline && (
        <div className="sd-restore-status is-warning" role="status">
          Mode offline · Pemulihan rekaman terhapus hanya dapat dilakukan saat perangkat kembali online.
        </div>
      )}

      {open && statusMessage && (
        <div
          className={`sd-restore-status is-${statusTone}`}
          role={statusTone === 'error' ? 'alert' : 'status'}
        >
          {statusMessage}
        </div>
      )}

      {open && !isOffline && (
        <div className="sd-restore-body">
          <div className="table-wrap sd-restore-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Waktu Hapus (WIT)</th>
                  <th>ID &amp; Ringkasan</th>
                  <th>Pelaku Hapus</th>
                  <th>Alasan Hapus</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {busy && !rows.length ? (
                  <TableSkeletonRows columns={5} rows={3} label={`Memuat rekaman ${tableLabel} terhapus…`} />
                ) : (
                  rows.map(item => (
                    <tr key={item.id}>
                      <td>{item.waktuWit}</td>
                      <td>
                        <strong>{item.idRekaman}</strong>
                        {item.snapshotSummary && (
                          <span className="sd-restore-snapshot">{item.snapshotSummary}</span>
                        )}
                      </td>
                      <td>{item.dihapusOleh}</td>
                      <td>{item.alasan}</td>
                      <td>
                        <button
                          type="button"
                          className="sd-restore-action-btn"
                          disabled={busy || Boolean(restoringId)}
                          onClick={() => {
                            setSelected(item)
                            setReason('Pemulihan rekaman oleh Owner')
                            setStatusMessage('')
                          }}
                        >
                          {restoringId === item.id ? 'Memulihkan…' : 'Pulihkan'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
                {!busy && loadedOnce && !rows.length && (
                  <tr>
                    <td colSpan={5} className="empty">
                      Tidak ada rekaman {tableLabel} terhapus yang belum dipulihkan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {selected && (
            <div className="sd-restore-form" role="region" aria-label="Konfirmasi pemulihan rekaman">
              <p className="sd-restore-form-title">
                Pulihkan rekaman {tableLabel}: <code>{selected.idRekaman}</code>
              </p>
              <label>
                Alasan pemulihan (minimal 3 karakter)
                <input
                  type="text"
                  maxLength={500}
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="Contoh: Dihapus keliru, dipulihkan untuk penyesuaian data"
                />
              </label>
              <div className="sd-restore-form-actions">
                <button
                  type="button"
                  className="sd-restore-confirm-btn"
                  disabled={Boolean(restoringId) || reason.trim().length < 3}
                  onClick={() => void confirmRestore()}
                >
                  {restoringId === selected.id ? 'Memulihkan…' : 'Konfirmasi Pulihkan'}
                </button>
                <button
                  type="button"
                  className="sd-restore-cancel-btn"
                  disabled={Boolean(restoringId)}
                  onClick={() => {
                    setSelected(null)
                    setReason('')
                  }}
                >
                  Batal
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
