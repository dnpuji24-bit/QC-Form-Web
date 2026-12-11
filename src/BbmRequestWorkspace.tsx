/**
 * Halaman "Permintaan Pengisian BBM" (PRD Fase 3 — Data UnM › Permintaan Pengisian BBM).
 * - Terbuka untuk semua petugas; satu formulir per tanggal memuat banyak unit.
 * - Lokasi dari Master Paddock, atau diisi manual & ditandai Pengisian Luar.
 * - Biaya dihitung otomatis dari satu harga BBM aktif (ditetapkan Admin/Owner) dan dikunci saat finalisasi.
 * - Ekspor Excel & PDF mengikuti kolom yang tampil, plus Salin Teks WhatsApp rapi.
 */
import { useEffect, useMemo, useState } from 'react'
import { collection, query } from 'firebase/firestore'
import { canEditAccess } from './accessControl'
import { firestoreDb } from './firebase'
import { loadCollectionOfflineAware } from './firestoreOfflineRead'
import { canModifyFinalRecord } from './finalRecordGovernance'
import OfflineFreshnessNotice from './components/OfflineFreshnessNotice'
import PageTabs from './components/PageTabs'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { SoftDeleteRestorePanel } from './components/SoftDeleteRestorePanel'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_BBM_REQUEST } from './excelExchange'
import { exportBbmExcel, exportBbmPdf } from './bbmExport'
import {
  canManageBbmPrice,
  flushBbmOfflineQueue,
  loadBbmPricesWithMeta,
  loadBbmRequestsWithMeta,
  saveBbmRequest,
  setActiveBbmPrice,
  softDeleteBbmRequest,
  unfinalizeBbmRequest,
  type BbmRequestViewDoc,
} from './bbmFirestore'
import {
  BBM_DEFAULT_COLUMNS,
  calculateBbmItemCost,
  calculateBbmTotals,
  formatBbmWhatsappText,
  formatLiter,
  formatRupiah,
  resolveBbmLocationLabel,
  type BbmColumnKey,
  type BbmHargaDoc,
  type BbmRequestDoc,
  type BbmRequestItem,
} from './bbmModel.mjs'
import type { OfflineFreshnessInfo } from './offlineCacheAndQueue.mjs'
import type { User } from './types'
import { witNowParts, witToday } from './witTime.mjs'

type Tab = 'form' | 'history' | 'price'

function blankItem(index: number): BbmRequestItem {
  return {
    id_item: `item_${Date.now().toString(36)}_${index}`,
    kode_unit: '',
    jam: witNowParts().time,
    liter_diminta: 0,
    liter_aktual: 0,
    harga_saat_itu: 0,
    biaya: 0,
    keterangan: '',
  }
}

function createEmptyDraft(user: User, activePrice: number): BbmRequestDoc {
  return {
    id_permintaan: '',
    tanggal: witToday(),
    kode_paddock: '',
    lokasi_lain: '',
    pengisian_luar: false,
    username: user.username || user.fullName,
    ownerUid: user.firebaseUid || '',
    status: 'draft',
    catatan: '',
    harga_saat_itu: activePrice,
    total_liter_diminta: 0,
    total_liter_aktual: 0,
    total_biaya: 0,
    items: [blankItem(1)],
  }
}

export default function BbmRequestWorkspace({ user }: { user: User }) {
  const canEdit = canEditAccess(user, 'data_bbm_request')
  const isPriceAdmin = canManageBbmPrice(user)
  const ownerUid = user.firebaseUid || ''

  const [tab, setTab] = useState<Tab>('form')
  const [prices, setPrices] = useState<BbmHargaDoc[]>([])
  const [requests, setRequests] = useState<BbmRequestViewDoc[]>([])
  const [freshness, setFreshness] = useState<OfflineFreshnessInfo | null>(null)
  const [pendingQueueCount, setPendingQueueCount] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [paddockOptions, setPaddockOptions] = useState<string[]>([])
  const [unitMeta, setUnitMeta] = useState<Array<{ code: string; implement: string; kind: string }>>([])
  const [implementFilter, setImplementFilter] = useState('ALL')
  const [visibleColumns, setVisibleColumns] = useState<BbmColumnKey[]>(
    () => BBM_DEFAULT_COLUMNS.map(c => c.key),
  )

  const implementOptions = useMemo(
    () => [...new Set(unitMeta.map(u => u.implement).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [unitMeta],
  )
  const filteredUnitMeta = useMemo(
    () => (implementFilter === 'ALL' ? unitMeta : unitMeta.filter(u => u.implement === implementFilter)),
    [unitMeta, implementFilter],
  )

  const activePriceDoc = useMemo(() => prices.find(p => p.status === 'aktif') || null, [prices])
  const activePrice = activePriceDoc?.harga_per_liter || 0

  const [draft, setDraft] = useState<BbmRequestDoc>(() => createEmptyDraft(user, 0))
  const [editingDoc, setEditingDoc] = useState<BbmRequestViewDoc | null>(null)
  const [newPriceInput, setNewPriceInput] = useState('')
  const [newPriceDate, setNewPriceDate] = useState(() => witToday())
  const [filterMonth, setFilterMonth] = useState(() => witToday().slice(0, 7))
  const [filterStatus, setFilterStatus] = useState<'all' | 'draft' | 'final'>('all')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function loadAll() {
    setBusy(true)
    setError('')
    try {
      const [priceRes, reqRes] = await Promise.all([
        loadBbmPricesWithMeta(),
        loadBbmRequestsWithMeta(ownerUid),
      ])
      setPrices(priceRes.items)
      setRequests(reqRes.items)
      setPendingQueueCount(reqRes.pendingCount)
      // Prefer the stricter offline freshness state so unloaded/cached status is always visible.
      const combinedFreshness =
        priceRes.freshness.state === 'unloaded' || reqRes.freshness.state === 'unloaded'
          ? (priceRes.freshness.state === 'unloaded' ? priceRes.freshness : reqRes.freshness)
          : priceRes.freshness.state === 'cached' || reqRes.freshness.state === 'cached'
            ? (reqRes.freshness.state === 'cached' ? reqRes.freshness : priceRes.freshness)
            : reqRes.freshness
      setFreshness(combinedFreshness)

      if (firestoreDb) {
        const [padRes, unitRes] = await Promise.all([
          loadCollectionOfflineAware<string>(
            query(collection(firestoreDb, 'master_paddocks')),
            'bbm_master_paddocks',
            (id, raw) => String(raw.pid || id).trim().toUpperCase() || null,
          ).catch(() => null),
          loadCollectionOfflineAware<{ code: string; implement: string; kind: string }>(
            query(collection(firestoreDb, 'master_unit_numbers')),
            'bbm_master_units_v2',
            (id, raw) => {
              if (raw.active === false) return null
              const code = String(raw.name || raw.code || id).trim()
              if (!code) return null
              return {
                code,
                implement: String(raw.implement || '').trim(),
                kind: String(raw.parentUnitName || raw.equipmentType || '').trim(),
              }
            },
          ).catch(() => null),
        ])
        if (padRes) {
          setPaddockOptions([...new Set(padRes.items)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
        }
        if (unitRes) {
          const byCode = new Map<string, { code: string; implement: string; kind: string }>()
          unitRes.items.forEach(item => {
            if (!byCode.has(item.code)) byCode.set(item.code, item)
          })
          setUnitMeta([...byCode.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })))
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Data BBM gagal dimuat.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSyncQueue() {
    if (syncing || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    setSyncing(true)
    try {
      const res = await flushBbmOfflineQueue(user)
      if (res.sent > 0) {
        setMessage(`${res.sent} permintaan BBM dari antrean offline berhasil dikirim ke server.`)
      }
      if (res.failures.length > 0) {
        setError(`Sebagian antrean BBM belum terkirim: ${res.failures[0].error}`)
      }
      await loadAll()
    } finally {
      setSyncing(false)
    }
  }

  useEffect(() => {
    void loadAll()
    const onOnline = () => {
      void handleSyncQueue()
    }
    window.addEventListener('online', onOnline)
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void flushBbmOfflineQueue(user).then(res => {
        if (res.sent > 0) void loadAll()
      })
    }
    return () => window.removeEventListener('online', onOnline)
  }, [ownerUid])

  const effectivePrice =
    editingDoc?.status === 'final' && editingDoc.harga_saat_itu > 0
      ? editingDoc.harga_saat_itu
      : activePrice

  const liveTotals = useMemo(
    () => calculateBbmTotals(draft.items, effectivePrice),
    [draft.items, effectivePrice],
  )

  const debouncedSearch = useDebouncedValue(search)

  const filteredRequests = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    return requests.filter(r => {
      if (filterMonth && !r.tanggal.startsWith(filterMonth)) return false
      if (filterStatus !== 'all' && r.status !== filterStatus) return false
      if (!q) return true
      const units = r.items.map(i => i.kode_unit).join(' ')
      return `${r.tanggal} ${r.kode_paddock} ${r.lokasi_lain} ${r.username} ${units} ${r.catatan}`
        .toLowerCase()
        .includes(q)
    })
  }, [requests, filterMonth, filterStatus, debouncedSearch])

  const requestPager = useProgressiveRows(filteredRequests, {
    sortComparator: (a, b) => String(b.tanggal || '').localeCompare(String(a.tanggal || '')),
    sortDirection: 'desc',
    getId: r => r.id_permintaan,
    resetKey: `${filterMonth}|${filterStatus}|${debouncedSearch}`,
  })

  function toggleColumn(key: BbmColumnKey) {
    setVisibleColumns(prev => {
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev
        return prev.filter(k => k !== key)
      }
      return BBM_DEFAULT_COLUMNS.map(c => c.key).filter(k => prev.includes(k) || k === key)
    })
  }

  function updateItem(index: number, patch: Partial<BbmRequestItem>) {
    setDraft(prev => ({
      ...prev,
      items: prev.items.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    }))
  }

  function addItemRow() {
    setDraft(prev => ({ ...prev, items: [...prev.items, blankItem(prev.items.length + 1)] }))
  }

  function removeItemRow(index: number) {
    setDraft(prev => {
      const next = prev.items.filter((_, idx) => idx !== index)
      return { ...prev, items: next.length ? next : [blankItem(1)] }
    })
  }

  async function handleSave(mode: 'draft' | 'final') {
    if (!canEdit || busy) return
    setError('')
    setMessage('')
    let editReason = ''
    if (editingDoc?.status === 'final') {
      if (!canModifyFinalRecord(user)) {
        setError('Rekaman BBM final terkunci bagi pembuatnya. Diperlukan izin Ubah Rekaman Final.')
        return
      }
      const input = window.prompt('Alasan perubahan rekaman final Permintaan BBM (wajib):', '')
      if (!input || input.trim().length < 3) {
        setError('Alasan perubahan minimal 3 karakter wajib diisi.')
        return
      }
      editReason = input.trim()
    }
    setBusy(true)
    try {
      const saved = await saveBbmRequest(user, draft, mode, activePrice, editReason, editingDoc)
      if (mode === 'final') {
        setMessage(
          saved.pendingSync
            ? `Permintaan BBM (${saved.tanggal}) difinalisasi OFFLINE memakai harga terakhir ${formatRupiah(saved.harga_saat_itu)}/L (perkiraan) dan masuk antrean kirim.`
            : `Permintaan BBM (${saved.tanggal}) difinalisasi dengan harga terkunci ${formatRupiah(saved.harga_saat_itu)}/L.`,
        )
        setEditingDoc(null)
        setDraft(createEmptyDraft(user, activePrice))
      } else {
        setMessage(
          saved.pendingSync
            ? `Draft Permintaan BBM (${saved.tanggal}) tersimpan di antrean offline dan akan disinkronkan saat sinyal kembali.`
            : `Draft Permintaan BBM (${saved.tanggal}) berhasil disimpan.`,
        )
        setEditingDoc(saved)
        setDraft(saved)
      }
      await loadAll()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Gagal menyimpan Permintaan BBM.')
    } finally {
      setBusy(false)
    }
  }

  async function copyWhatsapp(req: BbmRequestDoc) {
    const text = formatBbmWhatsappText(
      { ...req, harga_saat_itu: req.harga_saat_itu || effectivePrice },
      visibleColumns,
    )
    try {
      await navigator.clipboard.writeText(text)
      setMessage('Teks rapi siap tempel WhatsApp berhasil disalin ke clipboard.')
    } catch {
      window.prompt('Salin teks WhatsApp di bawah ini:', text)
    }
  }

  async function handleSetPrice() {
    if (!isPriceAdmin || busy) return
    const val = Number(newPriceInput)
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const created = await setActiveBbmPrice(user, val, newPriceDate)
      setNewPriceInput('')
      setMessage(`Harga BBM aktif diperbarui menjadi ${formatRupiah(created.harga_per_liter)} / Liter (berlaku mulai ${created.berlaku_mulai} WIT). Rekap final lama tetap memakai harga saat finalisasi.`)
      await loadAll()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Gagal menyimpan harga BBM aktif.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="bbm-workspace">
      <div className="section-head">
        <div>
          <div className="eyebrow">DATA UnM / LOGISTIK</div>
          <h2>Permintaan &amp; Aktual Pengisian BBM</h2>
          <p className="muted">
            Formulir multi-unit per tanggal terbuka untuk semua petugas. Biaya dihitung otomatis dari satu harga BBM aktif dan dikunci saat finalisasi (tetap dapat difinalisasi tanpa sinyal memakai harga terakhir di perangkat).
          </p>
        </div>
        <div className="row-actions">
          <button type="button" disabled={busy} onClick={() => void loadAll()}>
            ↻ Refresh
          </button>
        </div>
      </div>

      <OfflineFreshnessNotice
        info={freshness}
        pendingCount={pendingQueueCount}
        onSync={() => void handleSyncQueue()}
        syncing={syncing}
      />

      {/* Active Price Banner (read-only for petugas) */}
      <div className={'prd-pending-banner ' + (activePrice > 0 ? 'is-calm' : 'has-items')}>
        <div className="prd-pending-head">
          <div>
            <span style={{ fontSize: 13, fontWeight: 600, display: 'block' }}>Harga BBM Berlaku (Ditetapkan Admin / Owner)</span>
            {activePrice > 0 ? (
              <strong>
                {formatRupiah(activePrice)} / Liter · berlaku sejak {activePriceDoc?.berlaku_mulai || '—'} WIT
                {freshness?.state === 'cached' ? ' (harga terakhir tersimpan di perangkat)' : ''}
              </strong>
            ) : (
              <strong>
                {freshness?.state === 'unloaded'
                  ? 'Harga BBM aktif belum tersegarkan di perangkat ini. Sambungkan internet sekali untuk memuat harga aktif.'
                  : 'Harga BBM aktif belum ditetapkan. Hubungi Admin atau Owner terlebih dahulu.'}
              </strong>
            )}
          </div>
          {isPriceAdmin && (
            <button type="button" onClick={() => setTab('price')}>
              Atur Harga BBM →
            </button>
          )}
        </div>
      </div>

      <PageTabs<Tab>
        ariaLabel="Tab Permintaan Pengisian BBM"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'form', label: editingDoc ? 'Sunting Formulir BBM' : 'Formulir BBM' },
          { value: 'history', label: 'Riwayat Permintaan', badge: requests.length },
          ...(isPriceAdmin ? [{ value: 'price' as const, label: 'Harga BBM Aktif' }] : []),
        ]}
      />

      {error && <div className="alert danger" role="alert">{error}</div>}
      {message && <div className="alert" role="status">{message}</div>}

      {/* Column selector shared by screen table, Excel, PDF & WhatsApp */}
      <div className="panel" style={{ marginBottom: 12, padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <strong style={{ fontSize: 13 }}>Kolom tampil (ikut terbawa ke Excel, PDF &amp; WhatsApp):</strong>
          {BBM_DEFAULT_COLUMNS.map(col => (
            <label key={col.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={visibleColumns.includes(col.key)}
                onChange={() => toggleColumn(col.key)}
              />
              <span>{col.label}</span>
            </label>
          ))}
        </div>
      </div>

      {tab === 'form' && (
        <div className="panel form-stack">
          <div className="section-head">
            <div>
              <h3>{editingDoc ? `Formulir BBM (${editingDoc.status.toUpperCase()})` : 'Buat Permintaan Pengisian BBM'}</h3>
              <p className="muted">Satu formulir per tanggal memuat banyak unit sekaligus. Petugas tidak mengetik harga BBM.</p>
            </div>
            {editingDoc && (
              <button
                type="button"
                onClick={() => {
                  setEditingDoc(null)
                  setDraft(createEmptyDraft(user, activePrice))
                }}
              >
                + Formulir Baru
              </button>
            )}
          </div>

          <div className="form-grid">
            <label>
              Tanggal Pengisian (WIT)
              <input
                type="date"
                value={draft.tanggal}
                disabled={!canEdit || busy}
                onChange={e => setDraft(prev => ({ ...prev, tanggal: e.target.value }))}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 22, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.pengisian_luar}
                disabled={!canEdit || busy}
                onChange={e =>
                  setDraft(prev => ({
                    ...prev,
                    pengisian_luar: e.target.checked,
                    kode_paddock: e.target.checked ? '' : prev.kode_paddock,
                    lokasi_lain: e.target.checked ? prev.lokasi_lain : '',
                  }))
                }
              />
              <span><strong>Pengisian di luar paddock</strong> (isi lokasi manual)</span>
            </label>

            {draft.pengisian_luar ? (
              <label>
                Lokasi Manual (Ditandai Pengisian Luar)
                <input
                  value={draft.lokasi_lain}
                  disabled={!canEdit || busy}
                  placeholder="Contoh: Workshop Utama / SPBU Merauke / Basecamp"
                  onChange={e => setDraft(prev => ({ ...prev, lokasi_lain: e.target.value }))}
                />
              </label>
            ) : (
              <label>
                Lokasi Pengisian (Master Paddock)
                <input
                  list="bbm-paddock-list"
                  value={draft.kode_paddock}
                  disabled={!canEdit || busy}
                  placeholder="Pilih atau ketik kode paddock…"
                  onChange={e => setDraft(prev => ({ ...prev, kode_paddock: e.target.value.toUpperCase() }))}
                />
                <datalist id="bbm-paddock-list">
                  {paddockOptions.map(pid => (
                    <option key={pid} value={pid} />
                  ))}
                </datalist>
              </label>
            )}

            <label>
              Catatan Umum (Opsional)
              <input
                value={draft.catatan}
                disabled={!canEdit || busy}
                placeholder="Mis. Pengisian shift pagi sebelum operasi"
                onChange={e => setDraft(prev => ({ ...prev, catatan: e.target.value }))}
              />
            </label>
          </div>

          <datalist id="bbm-unit-list">
            {filteredUnitMeta.map(u => (
              <option key={u.code} value={u.code}>
                {u.implement ? `${u.code} · ${u.implement}` : u.kind ? `${u.code} · ${u.kind}` : u.code}
              </option>
            ))}
          </datalist>

          <div className="section-head" style={{ marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
            <h4>Daftar Unit ({draft.items.length})</h4>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {implementOptions.length > 0 && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  <span>Filter Implement:</span>
                  <select
                    aria-label="Filter implement unit BBM"
                    value={implementFilter}
                    onChange={e => setImplementFilter(e.target.value)}
                  >
                    <option value="ALL">Semua Implement ({unitMeta.length})</option>
                    {implementOptions.map(imp => (
                      <option key={imp} value={imp}>{imp}</option>
                    ))}
                  </select>
                </label>
              )}
              {canEdit && (
                <button type="button" disabled={busy} onClick={addItemRow}>
                  + Tambah Unit
                </button>
              )}
            </div>
          </div>

          <div className="table-wrap" style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  {visibleColumns.includes('kode_unit') && <th>Unit</th>}
                  {visibleColumns.includes('jam') && <th>Jam (WIT)</th>}
                  {visibleColumns.includes('liter_diminta') && <th>Liter Diminta</th>}
                  {visibleColumns.includes('liter_aktual') && <th>Liter Aktual</th>}
                  {visibleColumns.includes('harga_saat_itu') && <th>Harga/L</th>}
                  {visibleColumns.includes('biaya') && <th>Biaya (Otomatis)</th>}
                  {visibleColumns.includes('keterangan') && <th>Keterangan</th>}
                  {canEdit && <th>Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {draft.items.map((item, idx) => {
                  const rowCost = calculateBbmItemCost(item, effectivePrice)
                  return (
                    <tr key={item.id_item}>
                      <td>{idx + 1}</td>
                      {visibleColumns.includes('kode_unit') && (
                        <td>
                          <input
                            list="bbm-unit-list"
                            value={item.kode_unit}
                            disabled={!canEdit || busy}
                            placeholder="Kode Unit"
                            onChange={e => updateItem(idx, { kode_unit: e.target.value.toUpperCase() })}
                            style={{ minWidth: 115 }}
                          />
                        </td>
                      )}
                      {visibleColumns.includes('jam') && (
                        <td>
                          <input
                            type="time"
                            value={item.jam}
                            disabled={!canEdit || busy}
                            onChange={e => updateItem(idx, { jam: e.target.value })}
                          />
                        </td>
                      )}
                      {visibleColumns.includes('liter_diminta') && (
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={item.liter_diminta || ''}
                            disabled={!canEdit || busy}
                            onChange={e => updateItem(idx, { liter_diminta: Number(e.target.value) || 0 })}
                            style={{ minWidth: 90 }}
                          />
                        </td>
                      )}
                      {visibleColumns.includes('liter_aktual') && (
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={item.liter_aktual || ''}
                            disabled={!canEdit || busy}
                            onChange={e => updateItem(idx, { liter_aktual: Number(e.target.value) || 0 })}
                            style={{ minWidth: 90 }}
                          />
                        </td>
                      )}
                      {visibleColumns.includes('harga_saat_itu') && (
                        <td style={{ whiteSpace: 'nowrap' }}>{formatRupiah(effectivePrice)}</td>
                      )}
                      {visibleColumns.includes('biaya') && (
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <strong>{formatRupiah(rowCost)}</strong>
                        </td>
                      )}
                      {visibleColumns.includes('keterangan') && (
                        <td>
                          <input
                            value={item.keterangan}
                            disabled={!canEdit || busy}
                            placeholder="Keterangan unit…"
                            onChange={e => updateItem(idx, { keterangan: e.target.value })}
                            style={{ minWidth: 130 }}
                          />
                        </td>
                      )}
                      {canEdit && (
                        <td>
                          <button type="button" disabled={busy} onClick={() => removeItemRow(idx)}>
                            Hapus
                          </button>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="prd-today-strip" style={{ marginTop: 12 }}>
            <div className="prd-kpi-tile"><span>Total Liter Diminta</span><strong>{formatLiter(liveTotals.totalLiterDiminta)}</strong></div>
            <div className="prd-kpi-tile"><span>Total Liter Aktual</span><strong>{formatLiter(liveTotals.totalLiterAktual)}</strong></div>
            <div className="prd-kpi-tile"><span>Total Biaya (Otomatis)</span><strong>{formatRupiah(liveTotals.totalBiaya)}</strong></div>
          </div>

          <div className="row-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {canEdit && (
              <>
                <button type="button" disabled={busy} onClick={() => void handleSave('draft')}>
                  Simpan Draft
                </button>
                <button type="button" className="primary" disabled={busy || activePrice <= 0} onClick={() => void handleSave('final')}>
                  Finalisasi Permintaan
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void copyWhatsapp({ ...draft, harga_saat_itu: effectivePrice })}
            >
              Salin WhatsApp
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const file = await exportBbmPdf({ ...draft, harga_saat_itu: effectivePrice }, visibleColumns)
                setMessage(`PDF diunduh: ${file}`)
              }}
            >
              Ekspor PDF
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const file = await exportBbmExcel([{ ...draft, harga_saat_itu: effectivePrice }], visibleColumns, user)
                setMessage(`Excel diunduh: ${file}`)
              }}
            >
              Ekspor Excel
            </button>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="panel form-stack">
          <div className="section-head">
            <div>
              <h3>Riwayat Permintaan &amp; Aktual BBM ({filteredRequests.length})</h3>
              <p className="muted">Rekaman final mengunci harga BBM saat finalisasi dan hanya dapat diubah oleh Owner atau peran berizin Ubah Rekaman Final.</p>
            </div>
            <div className="row-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <ExcelExportMenu
                schema={SCHEMA_BBM_REQUEST}
                allRows={requests.flatMap(req => (req.items || []).map(it => ({
                  tanggal: req.tanggal,
                  kode_paddock: req.kode_paddock || '',
                  lokasi_lain: req.lokasi_lain || '',
                  pengisian_luar: Boolean(req.pengisian_luar),
                  kode_unit: it.kode_unit,
                  jam: it.jam,
                  liter_diminta: it.liter_diminta,
                  liter_aktual: it.liter_aktual,
                  harga_saat_itu: it.harga_saat_itu > 0 ? it.harga_saat_itu : req.harga_saat_itu,
                  biaya: calculateBbmItemCost(it, it.harga_saat_itu > 0 ? it.harga_saat_itu : req.harga_saat_itu),
                  keterangan: it.keterangan || '',
                  catatan: req.catatan || '',
                })))}
                filteredRows={filteredRequests.flatMap(req => (req.items || []).map(it => ({
                  tanggal: req.tanggal,
                  kode_paddock: req.kode_paddock || '',
                  lokasi_lain: req.lokasi_lain || '',
                  pengisian_luar: Boolean(req.pengisian_luar),
                  kode_unit: it.kode_unit,
                  jam: it.jam,
                  liter_diminta: it.liter_diminta,
                  liter_aktual: it.liter_aktual,
                  harga_saat_itu: it.harga_saat_itu > 0 ? it.harga_saat_itu : req.harga_saat_itu,
                  biaya: calculateBbmItemCost(it, it.harga_saat_itu > 0 ? it.harga_saat_itu : req.harga_saat_itu),
                  keterangan: it.keterangan || '',
                  catatan: req.catatan || '',
                })))}
                user={user}
                onStatus={setMessage}
                onImportRows={canEdit ? async (importedRows) => {
                  const groups = new Map<string, {
                    tanggal: string
                    kode_paddock: string
                    lokasi_lain: string
                    pengisian_luar: boolean
                    catatan: string
                    items: BbmRequestItem[]
                  }>()
                  let skipped = 0
                  for (const row of importedRows) {
                    const tanggal = String(row.tanggal || '').trim()
                    const kodeUnit = String(row.kode_unit || '').trim().toUpperCase()
                    const literDiminta = Number(row.liter_diminta) || 0
                    const literAktual = Number(row.liter_aktual) || 0
                    const pengisianLuar = Boolean(row.pengisian_luar)
                    const kodePaddock = pengisianLuar ? '' : String(row.kode_paddock || '').trim().toUpperCase()
                    const lokasiLain = pengisianLuar ? String(row.lokasi_lain || '').trim() : ''
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || !kodeUnit || (!kodePaddock && !lokasiLain)) {
                      skipped++
                      continue
                    }
                    const gKey = `${tanggal}|${pengisianLuar ? '1' : '0'}|${kodePaddock}|${lokasiLain}`
                    const group = groups.get(gKey) || {
                      tanggal,
                      kode_paddock: kodePaddock,
                      lokasi_lain: lokasiLain,
                      pengisian_luar: pengisianLuar,
                      catatan: String(row.catatan || '').trim(),
                      items: [],
                    }
                    const unitPrice = Number(row.harga_saat_itu) > 0 ? Number(row.harga_saat_itu) : activePrice
                    const item: BbmRequestItem = {
                      id_item: `item_${group.items.length + 1}`,
                      kode_unit: kodeUnit,
                      jam: String(row.jam || witNowParts().time).trim(),
                      liter_diminta: literDiminta,
                      liter_aktual: literAktual,
                      harga_saat_itu: unitPrice,
                      biaya: calculateBbmItemCost({ liter_diminta: literDiminta, liter_aktual: literAktual }, unitPrice),
                      keterangan: String(row.keterangan || '').trim(),
                    }
                    group.items.push(item)
                    groups.set(gKey, group)
                  }
                  let applied = 0
                  for (const g of groups.values()) {
                    const effectiveUnitPrice = activePrice || g.items[0]?.harga_saat_itu || 0
                    const totals = calculateBbmTotals(g.items, effectiveUnitPrice)
                    const docDraft: BbmRequestDoc = {
                      id_permintaan: `bbm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                      tanggal: g.tanggal,
                      kode_paddock: g.kode_paddock,
                      lokasi_lain: g.lokasi_lain,
                      pengisian_luar: g.pengisian_luar,
                      username: user.username || user.fullName || 'petugas',
                      ownerUid: user.firebaseUid || '',
                      status: 'draft',
                      harga_saat_itu: effectiveUnitPrice,
                      total_liter_diminta: totals.totalLiterDiminta,
                      total_liter_aktual: totals.totalLiterAktual,
                      total_biaya: totals.totalBiaya,
                      catatan: g.catatan || 'Diimpor dari Excel BBM',
                      items: g.items,
                    }
                    await saveBbmRequest(user, docDraft, 'draft', effectiveUnitPrice)
                    applied += g.items.length
                  }
                  await loadAll()
                  return {
                    applied,
                    skipped,
                    message: `Impor Permintaan BBM selesai: ${applied} baris (${groups.size} formulir draft) diterapkan${skipped ? `, ${skipped} dilewati` : ''}.`,
                  }
                } : undefined}
              />
              <button
                type="button"
                disabled={busy || !filteredRequests.length}
                onClick={async () => {
                  const file = await exportBbmExcel(filteredRequests, visibleColumns, user)
                  setMessage(`Excel riwayat diunduh: ${file}`)
                }}
              >
                Ekspor Excel ({filteredRequests.length})
              </button>
            </div>
          </div>

          <div className="form-grid">
            <label>
              Filter Bulan
              <input type="month" value={filterMonth} onChange={e => setFilterMonth(e.target.value)} />
            </label>
            <label>
              Status
              <select value={filterStatus} onChange={e => setFilterStatus(e.target.value as 'all' | 'draft' | 'final')}>
                <option value="all">Semua Status</option>
                <option value="draft">Draft</option>
                <option value="final">Final</option>
              </select>
            </label>
            <label>
              Cari Unit / Lokasi / Pelapor
              <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari kode unit, paddock, pelapor…" />
            </label>
          </div>

          {!busy && !filteredRequests.length ? (
            <p className="muted">Belum ada permintaan pengisian BBM pada filter ini.</p>
          ) : (
            <>
              <div className="table-wrap" style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Tanggal (WIT)</th>
                      <th>Lokasi</th>
                      <th>Unit</th>
                      <th>Diminta / Aktual</th>
                      <th>Harga/L &amp; Biaya</th>
                      <th>Pelapor &amp; Status</th>
                      <th>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {busy && !requests.length ? (
                      <TableSkeletonRows columns={7} label="Memuat riwayat permintaan BBM…" />
                    ) : requestPager.visibleRows.map(req => {
                      const isFinal = req.status === 'final'
                      const canModify = canEdit && (!isFinal || canModifyFinalRecord(user))
                      return (
                        <tr key={req.id_permintaan}>
                          <td style={{ whiteSpace: 'nowrap' }}><strong>{req.tanggal}</strong></td>
                          <td>
                            <strong>{resolveBbmLocationLabel(req)}</strong>
                            {req.pengisian_luar && <span className="badge" style={{ marginLeft: 6 }}>Luar Paddock</span>}
                          </td>
                          <td>{req.items.map(i => i.kode_unit).join(', ') || '—'}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {formatLiter(req.total_liter_diminta)} / <strong>{formatLiter(req.total_liter_aktual)}</strong>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div><small>{formatRupiah(req.harga_saat_itu)}/L</small></div>
                            <strong>{formatRupiah(req.total_biaya)}</strong>
                          </td>
                          <td>
                            <div>{req.username}</div>
                            <span className={'status-pill ' + (isFinal ? 'success' : 'warning')}>
                              {isFinal ? 'Final (Terkunci)' : 'Draft'}
                            </span>
                            {req.pendingSync && (
                              <span className="badge" style={{ marginLeft: 6, background: '#fff3cd', color: '#7a4b00' }}>
                                Antrean Offline
                              </span>
                            )}
                            {req.offlineFinalized && (
                              <div><small className="muted">Harga perkiraan offline</small></div>
                            )}
                          </td>
                          <td>
                            <div className="row-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              <button type="button" onClick={() => void copyWhatsapp(req)}>WA</button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const file = await exportBbmPdf(req, visibleColumns)
                                  setMessage(`PDF diunduh: ${file}`)
                                }}
                              >
                                PDF
                              </button>
                              {canModify && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingDoc(req)
                                    setDraft(req)
                                    setTab('form')
                                  }}
                                >
                                  {isFinal ? 'Ubah Final' : 'Sunting'}
                                </button>
                              )}
                              {isFinal && canModifyFinalRecord(user) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const reason = window.prompt('Alasan membatalkan finalisasi (kembali ke draft):', '')
                                    if (!reason || reason.trim().length < 3) return
                                    try {
                                      await unfinalizeBbmRequest(user, req, reason)
                                      setMessage('Permintaan BBM dikembalikan ke draft.')
                                      await loadAll()
                                    } catch (e) {
                                      setError(e instanceof Error ? e.message : 'Gagal membatalkan finalisasi.')
                                    }
                                  }}
                                >
                                  Batal Final
                                </button>
                              )}
                              {canModify && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const reason = window.prompt('Alasan hapus (soft delete, dapat dipulihkan):', '')
                                    if (!reason || reason.trim().length < 3) return
                                    try {
                                      await softDeleteBbmRequest(user, req, reason)
                                      setMessage('Permintaan BBM ditandai terhapus (soft delete).')
                                      await loadAll()
                                    } catch (e) {
                                      setError(e instanceof Error ? e.message : 'Gagal menghapus.')
                                    }
                                  }}
                                >
                                  Hapus
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <TablePaginationFooter
                visibleCount={requestPager.visibleCount}
                totalCount={requestPager.totalCount}
                hasMore={requestPager.hasMore}
                loading={busy}
                itemLabel="permintaan BBM"
                onLoadMore={requestPager.loadMore}
              />
            </>
          )}
          <SoftDeleteRestorePanel
            user={user}
            table="bbm_requests"
            tableLabel="Permintaan BBM"
            onRestored={() => void loadAll()}
          />
        </div>
      )}

      {tab === 'price' && isPriceAdmin && (
        <div className="panel form-stack">
          <h3>Tetapkan Satu Harga BBM Aktif (Admin / Owner)</h3>
          <p className="muted">
            Hanya satu harga yang berstatus aktif pada satu waktu. Memperbarui harga tidak mengubah biaya pada rekaman yang sudah difinalisasi.
          </p>
          <div className="form-grid">
            <label>
              Harga BBM per Liter (Rp)
              <input
                type="number"
                min="1"
                step="100"
                value={newPriceInput}
                onChange={e => setNewPriceInput(e.target.value)}
                placeholder="Contoh: 14500"
              />
            </label>
            <label>
              Berlaku Mulai (WIT)
              <input type="date" value={newPriceDate} onChange={e => setNewPriceDate(e.target.value)} />
            </label>
          </div>
          <div className="row-actions">
            <button type="button" className="primary" disabled={busy || !newPriceInput} onClick={() => void handleSetPrice()}>
              Simpan Harga BBM Aktif
            </button>
          </div>

          <h4 style={{ marginTop: 16 }}>Riwayat Penetapan Harga BBM ({prices.length})</h4>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Berlaku Mulai (WIT)</th><th>Harga / Liter</th><th>Status</th><th>Ditetapkan Oleh</th></tr>
              </thead>
              <tbody>
                {prices.map(p => (
                  <tr key={p.id_harga}>
                    <td>{p.berlaku_mulai}</td>
                    <td><strong>{formatRupiah(p.harga_per_liter)}</strong></td>
                    <td><span className={'status-pill ' + (p.status === 'aktif' ? 'success' : 'neutral')}>{p.status.toUpperCase()}</span></td>
                    <td>{p.ditetapkan_oleh || '—'}</td>
                  </tr>
                ))}
                {!prices.length && <tr><td colSpan={4} className="muted">Belum ada harga BBM tersimpan.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
