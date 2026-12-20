/**
 * Halaman "Pekerjaan Belum Jelas" (PRD Fase 3 — Data UnM › Plan › Pekerjaan Belum Jelas).
 * Mengumpulkan seluruh pekerjaan menggantung (7 kategori) dengan patokan terlewat 1 hari WIT,
 * menampilkan jenis masalah, angka, penanggung jawab, dan tindakan cepat.
 */
import { useEffect, useMemo, useState } from 'react'
import { collection, query, where } from 'firebase/firestore'
import { Alert, Input, Modal } from 'antd'
import { canEditAccess, canViewAccess } from './accessControl'
import { firestoreDb } from './firebase'
import { loadCollectionOfflineAware } from './firestoreOfflineRead'
import { monthDays } from './planWeek'
import OfflineFreshnessNotice from './components/OfflineFreshnessNotice'
import PageTabs from './components/PageTabs'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import PlanOfflineBanner from './PlanOfflineBanner'
import type { DailyPlanJump } from './dailyPlanWorkspaceTypes'
import type { OfflineFreshnessInfo } from './offlineCacheAndQueue.mjs'
import type { User } from './types'
import {
  ALL_UNCLEAR_KINDS,
  detectUnclearWork,
  loadLocalResolvedIds,
  UNCLEAR_WORK_META,
  type RawRow,
  type UnclearWorkItem,
  type UnclearWorkKind,
} from './unclearWorkModel'
import {
  cancelUnclearOverduePlan,
  markUnclearItemResolved,
  submitUnclearClarification,
} from './unclearWorkActions'
import { witMonthKey, witToday } from './witTime'

type FilterKind = 'all' | UnclearWorkKind

type ActionModalState = {
  item: UnclearWorkItem
  mode: 'clarify' | 'cancel' | 'review'
}

type Props = {
  user: User
  onOpenDaily?: (request: DailyPlanJump) => void
  onOpenActual?: () => void
}

const fmtHa = (value: number) =>
  new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' Ha'

async function loadRange(
  collectionName: string,
  start: string,
  end: string,
): Promise<{ items: RawRow[]; freshness: OfflineFreshnessInfo }> {
  if (!firestoreDb) {
    return {
      items: [],
      freshness: { state: 'unloaded', label: 'Data belum tersegarkan (offline).', savedAtWit: '' },
    }
  }
  return loadCollectionOfflineAware<RawRow>(
    query(collection(firestoreDb, collectionName), where('date', '>=', start), where('date', '<=', end)),
    `unclear_${collectionName}_${start.slice(0, 7)}`,
    (id, data) => ({ ...data, id }),
  )
}

export default function UnclearWorkWorkspace({ user, onOpenDaily, onOpenActual }: Props) {
  const todayWit = witToday()
  const [month, setMonth] = useState<string>(() => witMonthKey())
  const [kindFilter, setKindFilter] = useState<FilterKind>('all')
  const [search, setSearch] = useState('')
  const [dailyPlans, setDailyPlans] = useState<RawRow[]>([])
  const [dailyReports, setDailyReports] = useState<RawRow[]>([])
  const [qcRecords, setQcRecords] = useState<RawRow[]>([])
  const [freshness, setFreshness] = useState<OfflineFreshnessInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [modal, setModal] = useState<ActionModalState | null>(null)
  const [reasonInput, setReasonInput] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [resolvedVersion, setResolvedVersion] = useState(0)

  const userScope = user.firebaseUid || user.username || 'default'
  const canEditDaily = canEditAccess(user, 'data_plan_daily')
  const canEditActual = canEditAccess(user, 'data_plan_actual')
  const canViewDaily = canViewAccess(user, 'data_plan_daily')
  const canViewActual = canViewAccess(user, 'data_plan_actual')

  async function load() {
    const days = monthDays(month)
    if (!days.length) return
    const start = days[0]
    const end = days[days.length - 1]
    setBusy(true)
    setError('')
    try {
      const [plansRes, reportsRes, qcsRes] = await Promise.all([
        loadRange('daily_plans', start, end),
        loadRange('daily_reports', start, end),
        loadRange('qc_records', start, end).catch(() => ({
          items: [] as RawRow[],
          freshness: { state: 'online' as const, label: '', savedAtWit: '' },
        })),
      ])
      setDailyPlans(plansRes.items)
      setDailyReports(reportsRes.items)
      setQcRecords(qcsRes.items)
      const combined =
        plansRes.freshness.state === 'unloaded' && reportsRes.freshness.state === 'unloaded'
          ? plansRes.freshness
          : plansRes.freshness.state !== 'online'
            ? plansRes.freshness
            : reportsRes.freshness
      setFreshness(combined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Data Pekerjaan Belum Jelas gagal dimuat.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void load()
  }, [month])

  const localResolvedIds = useMemo(
    () => loadLocalResolvedIds(userScope),
    [userScope, resolvedVersion],
  )

  const detected = useMemo(
    () =>
      detectUnclearWork({
        dailyPlans,
        dailyReports,
        qcRecords,
        todayWit,
        localResolvedIds,
      }),
    [dailyPlans, dailyReports, qcRecords, todayWit, localResolvedIds],
  )

  const debouncedSearch = useDebouncedValue(search)

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    return detected.items.filter(item => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false
      if (!q) return true
      return [item.date, item.pid, item.activity, item.label, item.responsible, item.summary, item.existingNote]
        .some(value => value.toLowerCase().includes(q))
    })
  }, [detected.items, kindFilter, debouncedSearch])

  const unclearPager = useProgressiveRows(filtered, {
    getId: item => item.id,
    resetKey: `${month}|${kindFilter}|${debouncedSearch}`,
  })

  function openModal(item: UnclearWorkItem, mode: ActionModalState['mode']) {
    setModal({ item, mode })
    setReasonInput(mode === 'clarify' ? item.existingNote : '')
    setActionError('')
  }

  async function confirmModalAction() {
    if (!modal || actionBusy) return
    setActionBusy(true)
    setActionError('')
    try {
      let notice = ''
      if (modal.mode === 'clarify') {
        notice = await submitUnclearClarification(user, modal.item, reasonInput)
      } else if (modal.mode === 'cancel') {
        notice = await cancelUnclearOverduePlan(user, modal.item, reasonInput)
      } else {
        notice = await markUnclearItemResolved(user, modal.item, 'reviewed', reasonInput)
      }
      setModal(null)
      setReasonInput('')
      setMessage(notice)
      setResolvedVersion(v => v + 1)
      await load()
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Tindakan gagal disimpan.')
    } finally {
      setActionBusy(false)
    }
  }

  async function quickComplete(item: UnclearWorkItem) {
    if (actionBusy) return
    setActionBusy(true)
    setError('')
    try {
      const notice = await markUnclearItemResolved(user, item, 'completed')
      setMessage(notice)
      setResolvedVersion(v => v + 1)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Gagal menandai selesai.')
    } finally {
      setActionBusy(false)
    }
  }

  async function exportExcel(onlyFiltered: boolean) {
    const rows = onlyFiltered ? filtered : detected.items
    if (!rows.length) {
      setMessage('Tidak ada baris Pekerjaan Belum Jelas untuk diekspor.')
      return
    }
    try {
      const XLSX = await import('xlsx')
      const headers = [
        'Tanggal (WIT)',
        'Jenis Masalah',
        'Prioritas',
        'Paddock (PID)',
        'Activity',
        'Rencana (Ha)',
        'Realisasi (Ha)',
        'Selisih (Ha)',
        'Penanggung Jawab',
        'Ringkasan Masalah',
        'Keterangan',
      ]
      const body = rows.map(item => [
        item.date,
        item.label,
        item.severity === 'high' ? 'Mendesak' : item.severity === 'medium' ? 'Perlu Tindak Lanjut' : 'Info',
        item.pid,
        item.activity,
        item.planAreaHa,
        item.actualAreaHa,
        item.varianceHa,
        item.responsible,
        item.summary,
        item.existingNote,
      ])
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...body]), 'Pekerjaan_Belum_Jelas')
      XLSX.writeFile(book, `Pekerjaan_Belum_Jelas_${month}_${todayWit}.xlsx`)
      setMessage(`Berhasil mengekspor ${rows.length} baris ke Excel.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ekspor Excel gagal.')
    }
  }

  return (
    <section className="unclear-work-workspace">
      <PlanOfflineBanner />
      <OfflineFreshnessNotice info={freshness} />
      <div className="section-head">
        <div>
          <div className="eyebrow">DATA UnM / PLAN</div>
          <h2>Pekerjaan Belum Jelas</h2>
          <p className="muted">
            Daftar pekerjaan menggantung untuk ditindaklanjuti. Patokan rencana terlewat: melewati 00.00 WIT hari berikutnya tanpa realisasi (sama dengan penanda Beranda &amp; Calendar Rekap).
          </p>
        </div>
        <div className="row-actions">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Periode</span>
            <input
              type="month"
              aria-label="Periode Pekerjaan Belum Jelas"
              value={month}
              onChange={e => {
                if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value)
              }}
            />
          </label>
          <button type="button" disabled={busy} onClick={() => void load()}>
            ↻ Refresh
          </button>
          <button type="button" disabled={busy || !filtered.length} onClick={() => void exportExcel(true)}>
            Ekspor Excel
          </button>
        </div>
      </div>

      {error && <div className="alert danger" role="alert">{error}</div>}
      {message && <div className="alert" role="status">{message}</div>}

      {/* Summary KPI Strip */}
      <div className="prd-today-strip" aria-label="Ringkasan Pekerjaan Belum Jelas">
        <div className="prd-kpi-tile">
          <span>Total Belum Jelas</span>
          <strong style={{ color: detected.summary.total > 0 ? 'var(--kuning-teks)' : 'var(--hijau-utama)' }}>
            {detected.summary.total}
          </strong>
        </div>
        <div className="prd-kpi-tile">
          <span>Rencana Terlewat</span>
          <strong>{detected.summary.byKind.overdue_plan}</strong>
        </div>
        <div className="prd-kpi-tile">
          <span>Batal Tanpa Alasan</span>
          <strong>{detected.summary.byKind.cancelled_without_reason}</strong>
        </div>
        <div className="prd-kpi-tile">
          <span>Realisasi / Selisih</span>
          <strong>
            {detected.summary.byKind.actual_without_plan +
              detected.summary.byKind.shortfall_without_note +
              detected.summary.byKind.large_variance_unreviewed}
          </strong>
        </div>
        <div className="prd-kpi-tile">
          <span>QC / Sumber Lama</span>
          <strong>
            {detected.summary.byKind.qc_unrecorded_in_plan + detected.summary.byKind.legacy_missing_source}
          </strong>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <PageTabs<FilterKind>
        ariaLabel="Filter jenis pekerjaan belum jelas"
        value={kindFilter}
        onChange={setKindFilter}
        options={[
          { value: 'all', label: 'Semua', badge: detected.summary.total },
          ...ALL_UNCLEAR_KINDS.map(kind => ({
            value: kind,
            label: UNCLEAR_WORK_META[kind].label,
            badge: detected.summary.byKind[kind] || undefined,
          })),
        ]}
      />

      <div className="panel">
        <label style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
          <span>Cari Paddock (PID), Activity, Mandor, atau Tanggal</span>
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Contoh: A12, Spraying, nama mandor…"
          />
        </label>

        {busy && (
          <div className="table-wrap" style={{ maxHeight: 620, overflow: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Tanggal (WIT)</th>
                  <th>Jenis Masalah</th>
                  <th>Paddock &amp; Activity</th>
                  <th>Angka (Ha)</th>
                  <th>Perlu Menjawab</th>
                  <th>Tindakan Cepat</th>
                </tr>
              </thead>
              <tbody>
                <TableSkeletonRows columns={6} label={`Memeriksa data rencana, realisasi, dan QC pada ${month}…`} />
              </tbody>
            </table>
          </div>
        )}

        {!busy && detected.summary.total === 0 && (
          <div className="prd-pending-banner is-calm" style={{ marginBottom: 0 }}>
            <strong>Semua pekerjaan pada periode {month} sudah jelas dan lengkap.</strong>
            <span style={{ fontSize: 13 }}>
              Tidak ditemukan rencana terlewat (&gt; 1 hari WIT), batal tanpa alasan, selisih besar belum diperiksa, maupun QC tanpa tautan.
            </span>
          </div>
        )}

        {!busy && detected.summary.total > 0 && filtered.length === 0 && (
          <p className="muted">Tidak ada baris yang cocok dengan filter atau kata kunci pencarian.</p>
        )}

        {!busy && filtered.length > 0 && (
          <>
            <div className="table-wrap" style={{ maxHeight: 620, overflow: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Tanggal (WIT)</th>
                    <th>Jenis Masalah</th>
                    <th>Paddock &amp; Activity</th>
                    <th>Angka (Ha)</th>
                    <th>Perlu Menjawab</th>
                    <th>Tindakan Cepat</th>
                  </tr>
                </thead>
                <tbody>
                  {unclearPager.visibleRows.map(item => (
                    <tr key={item.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <strong>{item.date || '—'}</strong>
                      </td>
                      <td>
                        <span
                          className={
                            'status-pill ' +
                            (item.severity === 'high' ? 'danger' : item.severity === 'medium' ? 'warning' : 'neutral')
                          }
                        >
                          <span className="status-dot" aria-hidden="true" />
                          {item.label}
                        </span>
                        <div style={{ fontSize: 12, color: 'var(--teks-lembut)', marginTop: 4 }}>{item.summary}</div>
                      </td>
                      <td>
                        <strong>{item.pid}</strong>
                        <div style={{ fontSize: 13 }}>{item.activity}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                        <div>Plan: <strong>{fmtHa(item.planAreaHa)}</strong></div>
                        <div>Aktual: <strong>{fmtHa(item.actualAreaHa)}</strong></div>
                        <div>Selisih: <strong>{fmtHa(item.varianceHa)}</strong></div>
                      </td>
                      <td>
                        <strong>{item.responsible}</strong>
                      </td>
                      <td>
                        <div className="row-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {(item.kind === 'cancelled_without_reason' ||
                            item.kind === 'shortfall_without_note' ||
                            item.kind === 'actual_without_plan') && (
                            <button type="button" onClick={() => openModal(item, 'clarify')}>
                              Isi Alasan
                            </button>
                          )}
                          {item.kind === 'overdue_plan' && item.entityType === 'daily_plan' && canEditDaily && (
                            <button type="button" onClick={() => openModal(item, 'cancel')}>
                              Tandai Batal
                            </button>
                          )}
                          <button type="button" onClick={() => openModal(item, 'review')}>
                            Tandai Diperiksa
                          </button>
                          {(item.kind === 'overdue_plan' || item.kind === 'shortfall_without_note') && (
                            <button type="button" disabled={actionBusy} onClick={() => void quickComplete(item)}>
                              Tandai Selesai
                            </button>
                          )}
                          {item.entityType === 'daily_plan' && canViewDaily && onOpenDaily && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenDaily({
                                  date: item.date,
                                  dailyPlanId: item.entityId,
                                  pid: item.pid === '—' ? '' : item.pid,
                                  monthlyPlanLineId: '',
                                })
                              }
                            >
                              Buka Daily Plan →
                            </button>
                          )}
                          {(item.kind === 'overdue_plan' || item.kind === 'qc_unrecorded_in_plan') &&
                            canViewActual &&
                            onOpenActual && (
                              <button type="button" onClick={onOpenActual}>
                                Lengkapi Realisasi →
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePaginationFooter
              visibleCount={unclearPager.visibleCount}
              totalCount={unclearPager.totalCount}
              hasMore={unclearPager.hasMore}
              loading={busy}
              itemLabel="pekerjaan"
              onLoadMore={unclearPager.loadMore}
            />
          </>
        )}
      </div>

      <Modal
        open={Boolean(modal)}
        title={
          modal?.mode === 'cancel'
            ? 'Tandai Rencana Batal (Alasan Wajib)'
            : modal?.mode === 'clarify'
              ? 'Isi Alasan / Keterangan'
              : 'Tandai Sudah Diperiksa'
        }
        onCancel={() => {
          if (!actionBusy) setModal(null)
        }}
        onOk={() => void confirmModalAction()}
        okText={
          modal?.mode === 'cancel'
            ? 'Simpan Pembatalan'
            : modal?.mode === 'clarify'
              ? 'Simpan Keterangan'
              : 'Konfirmasi Diperiksa'
        }
        cancelText="Kembali"
        confirmLoading={actionBusy}
        okButtonProps={{
          danger: modal?.mode === 'cancel',
          disabled: (modal?.mode === 'cancel' || modal?.mode === 'clarify') && !reasonInput.trim(),
        }}
      >
        {modal && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div>
              <strong>{modal.item.pid}</strong> · {modal.item.activity} ({modal.item.date})
              <div style={{ fontSize: 13, color: 'var(--teks-lembut)' }}>{modal.item.summary}</div>
            </div>
            <label style={{ display: 'grid', gap: 6 }}>
              <span>
                {modal.mode === 'review' ? 'Catatan pemeriksaan (opsional)' : 'Alasan / Keterangan (wajib)'}
              </span>
              <Input.TextArea
                rows={3}
                maxLength={500}
                showCount
                value={reasonInput}
                onChange={e => setReasonInput(e.target.value)}
                disabled={actionBusy}
                placeholder={
                  modal.mode === 'cancel'
                    ? 'Contoh: Hujan deras sejak pagi, pekerjaan dijadwalkan ulang'
                    : modal.mode === 'clarify'
                      ? 'Contoh: Sebagian paddock tergenang sehingga realisasi lebih kecil'
                      : 'Contoh: Sudah diverifikasi bersama mandor lapangan'
                }
              />
            </label>
            {modal.item.entityType === 'daily_plan' && !canEditDaily && (
              <Alert
                type="info"
                showIcon
                message="Akun Anda tidak memiliki izin edit Daily Plan; tindak lanjut akan dicatat pada perangkat ini."
              />
            )}
            {modal.item.entityType === 'daily_report' && !canEditActual && (
              <Alert
                type="info"
                showIcon
                message="Akun Anda tidak memiliki izin edit Actual Plan; tindak lanjut akan dicatat pada perangkat ini."
              />
            )}
            {actionError && <Alert type="error" showIcon message={actionError} />}
          </div>
        )}
      </Modal>
    </section>
  )
}
