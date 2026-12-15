/**
 * Halaman "Pengambilan Material" (Data UnM › Pengambilan Material).
 * - Format 19 kolom mengikuti Template_Pengambilan_Barang.ods.
 * - Multi-material batch input dalam satu Nomor WO / No. Yonyou Req F1 (tersimpan sebagai baris per material).
 * - Pemakaian Material, Luas Hasil, dan PIC ditarik otomatis dari Form QC (`qc_records`)
 *   dengan prioritas Opsi A: Nomor WO + Nama Material (lintas tanggal), fallback Tanggal + Lokasi + Material.
 * - Kekurangan Request = max(0, Qty Request - Qty Diambil).
 * - Return = Qty Diambil - Pemakaian Material (signed; angka minus tetap ditampilkan).
 * - Lokasi diambil dari Master Paddock, tetapi mendukung ketik manual (otomatis ditandai Luar Paddock).
 * - Hak akses dikendalikan per peran melalui izin `data_material_withdrawal`.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { collection, query } from 'firebase/firestore'
import { canEditAccess } from './accessControl'
import { firestoreDb } from './firebase'
import { loadCollectionOfflineAware } from './firestoreOfflineRead'
import OfflineFreshnessNotice from './components/OfflineFreshnessNotice'
import PageTabs from './components/PageTabs'
import ExcelExportMenu from './components/ExcelExportMenu'
import { TableSkeletonRows } from './components/TableSkeletonRows'
import { TablePaginationFooter } from './components/TablePaginationFooter'
import { SoftDeleteRestorePanel } from './components/SoftDeleteRestorePanel'
import YinYangRefreshButton from './YinYangRefreshButton'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useProgressiveRows } from './hooks/useProgressiveRows'
import { SCHEMA_MATERIAL_WITHDRAWAL } from './excelExchange'
import {
  exportMaterialWithdrawalTemplate,
  parseMaterialWithdrawalWorkbook,
  type WithdrawalImportParseResult,
} from './materialWithdrawalExport'
import {
  loadMaterialWithdrawalsWithMeta,
  saveMaterialWithdrawalBatch,
  softDeleteMaterialWithdrawal,
} from './materialWithdrawalFirestore'
import {
  calculateKekuranganRequest,
  calculateReturnQty,
  calculateWithdrawalSummary,
  cleanText,
  computeWithdrawalRow,
  expandWithdrawalBatchInput,
  formatQty,
  formatWithdrawalWhatsappText,
  MATERIAL_WITHDRAWAL_STATUSES,
  normalizeKeyText,
  normalizeWithdrawalStatus,
  reconcileWithdrawalWithQc,
  resolveWithdrawalLocation,
  roundQty,
  toFiniteNumber,
  toSchemaExchangeRow,
  type ComputedMaterialWithdrawalRow,
  type MaterialWithdrawalDoc,
  type MaterialWithdrawalStatus,
  type WithdrawalBatchHeaderInput,
  type WithdrawalBatchItemInput,
} from './materialWithdrawalModel.mjs'
import type { OfflineFreshnessInfo } from './offlineCacheAndQueue.mjs'
import type { User } from './types'
import { witToday } from './witTime.mjs'

type Tab = 'list' | 'form' | 'excel'

interface MasterMaterialOption {
  id: string
  materialName: string
  unit: string
  category: string
  active: boolean
}

interface MasterActivityOption {
  id: string
  label: string
  activity: string
  description: string
  active: boolean
}

interface MonthlyPlanWoOption {
  id: string
  woNumber: string
  pid: string
  activity: string
  description: string
  targetAreaHa: number
  monthKey: string
}

function makeBlankItem(defaultStatus: MaterialWithdrawalStatus = 'Belum'): WithdrawalBatchItemInput {
  return {
    nomorWo: '',
    lokasi: '',
    aktivitas: '',
    luasPlan: '',
    namaMaterial: '',
    materialId: '',
    kemasan: '',
    uom: '',
    qtyRequest: '',
    qtyDiambil: '',
    status: defaultStatus,
    keterangan: '',
  }
}

function makeBlankHeader(): WithdrawalBatchHeaderInput {
  return {
    tanggal: witToday(),
    noYonyouReqF1: '',
    status: 'Belum',
    keterangan: '',
  }
}

function openWhatsappDirect(text: string): boolean {
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`
  const win = window.open(url, '_blank', 'noopener,noreferrer')
  return Boolean(win)
}

export default function MaterialWithdrawalWorkspace({ user }: { user: User }) {
  const canEdit = canEditAccess(user, 'data_material_withdrawal')
  const [tab, setTab] = useState<Tab>('list')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [freshness, setFreshness] = useState<OfflineFreshnessInfo | null>(null)

  // Live collections
  const [withdrawals, setWithdrawals] = useState<MaterialWithdrawalDoc[]>([])
  const [qcRecords, setQcRecords] = useState<Array<Record<string, unknown>>>([])
  const [masterMaterials, setMasterMaterials] = useState<MasterMaterialOption[]>([])
  const [masterActivities, setMasterActivities] = useState<MasterActivityOption[]>([])
  const [masterPaddocks, setMasterPaddocks] = useState<string[]>([])
  const [monthlyPlans, setMonthlyPlans] = useState<MonthlyPlanWoOption[]>([])

  // Filters
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [statusFilter, setStatusFilter] = useState<'ALL' | MaterialWithdrawalStatus>('ALL')
  const [materialFilter, setMaterialFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  // Multi-material form state
  const [editingRowId, setEditingRowId] = useState('')
  const [headerForm, setHeaderForm] = useState<WithdrawalBatchHeaderInput>(() => makeBlankHeader())
  const [itemRows, setItemRows] = useState<WithdrawalBatchItemInput[]>(() => [makeBlankItem()])

  // Detail & WA fallback modal states
  const [qcModalRow, setQcModalRow] = useState<ComputedMaterialWithdrawalRow | null>(null)
  const [waFallbackText, setWaFallbackText] = useState('')

  // Direct Template (.ods/.xlsx) import state
  const templateFileRef = useRef<HTMLInputElement>(null)
  const [templateImportResult, setTemplateImportResult] = useState<WithdrawalImportParseResult | null>(null)
  const [templateImportName, setTemplateImportName] = useState('')

  async function loadAll(statusNote = '') {
    setLoading(true)
    setError('')
    try {
      const db = firestoreDb
      const [withdrawalRes, qcRes, matRes, actRes, padRes, mpRes] = await Promise.all([
        loadMaterialWithdrawalsWithMeta(),
        db
          ? loadCollectionOfflineAware<Record<string, unknown>>(
              query(collection(db, 'qc_records')),
              'mw_qc_records_v1',
              (id, raw) => ({ ...raw, id }),
            )
          : Promise.resolve({ items: [] as Array<Record<string, unknown>> }),
        db
          ? loadCollectionOfflineAware<MasterMaterialOption>(
              query(collection(db, 'master_materials')),
              'mw_master_materials_v1',
              (id, raw) => ({
                id,
                materialName: cleanText(raw.materialName || raw.material || raw.name),
                unit: cleanText(raw.unit || raw.uom),
                category: cleanText(raw.category),
                active: raw.active !== false,
              }),
            )
          : Promise.resolve({ items: [] as MasterMaterialOption[] }),
        db
          ? loadCollectionOfflineAware<MasterActivityOption>(
              query(collection(db, 'master_activities')),
              'mw_master_activities_v1',
              (id, raw) => {
                const activity = cleanText(raw.activity)
                const description = cleanText(raw.description)
                return {
                  id,
                  activity,
                  description,
                  label: description && description.toLowerCase() !== activity.toLowerCase()
                    ? `${activity} — ${description}`
                    : activity || description,
                  active: raw.active !== false,
                }
              },
            )
          : Promise.resolve({ items: [] as MasterActivityOption[] }),
        db
          ? loadCollectionOfflineAware<string>(
              query(collection(db, 'master_paddocks')),
              'mw_master_paddocks_v1',
              (id, raw) => cleanText(raw.pid || raw.paddock || id),
            )
          : Promise.resolve({ items: [] as string[] }),
        db
          ? loadCollectionOfflineAware<MonthlyPlanWoOption>(
              query(collection(db, 'monthly_plans')),
              'mw_monthly_plans_v1',
              (id, raw) => ({
                id,
                woNumber: cleanText(raw.woNumber),
                pid: cleanText(raw.pid),
                activity: cleanText(raw.activity),
                description: cleanText(raw.description),
                targetAreaHa: roundQty(raw.targetAreaHa),
                monthKey: cleanText(raw.monthKey),
              }),
            )
          : Promise.resolve({ items: [] as MonthlyPlanWoOption[] }),
      ])

      setWithdrawals(withdrawalRes.items)
      setFreshness(withdrawalRes.freshness)
      setQcRecords(qcRes.items)
      setMasterMaterials(
        matRes.items
          .filter(m => m.materialName)
          .sort((a, b) => a.materialName.localeCompare(b.materialName)),
      )
      setMasterActivities(
        actRes.items
          .filter(a => a.active && (a.activity || a.description))
          .sort((a, b) => a.label.localeCompare(b.label)),
      )
      setMasterPaddocks(
        Array.from(new Set(padRes.items.filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      )
      setMonthlyPlans(
        mpRes.items
          .filter(p => p.woNumber)
          .sort((a, b) => b.monthKey.localeCompare(a.monthKey) || a.woNumber.localeCompare(b.woNumber)),
      )
      if (statusNote) setMessage(statusNote)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Pengambilan Material.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
  }, [])

  const materialByNormName = useMemo(() => {
    const map = new Map<string, MasterMaterialOption>()
    for (const m of masterMaterials) {
      const k = normalizeKeyText(m.materialName)
      if (k && !map.has(k)) map.set(k, m)
    }
    return map
  }, [masterMaterials])

  const activeMaterials = useMemo(
    () => masterMaterials.filter(m => m.active),
    [masterMaterials],
  )

  const uniqueActivityNames = useMemo(() => {
    const set = new Set<string>()
    for (const a of masterActivities) {
      if (a.activity) set.add(a.activity)
      if (a.label) set.add(a.label)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [masterActivities])

  const monthlyPlansByWo = useMemo(() => {
    const map = new Map<string, MonthlyPlanWoOption[]>()
    for (const mp of monthlyPlans) {
      const k = normalizeKeyText(mp.woNumber)
      if (!k) continue
      const existing = map.get(k) || []
      if (!existing.some(e => normalizeKeyText(e.pid) === normalizeKeyText(mp.pid) && normalizeKeyText(e.activity) === normalizeKeyText(mp.activity))) {
        existing.push(mp)
        map.set(k, existing)
      }
    }
    return map
  }, [monthlyPlans])

  const distinctWoSuggestions = useMemo(() => {
    const out: Array<{ woNumber: string; label: string }> = []
    for (const list of monthlyPlansByWo.values()) {
      const first = list[0]
      if (!first) continue
      const pids = Array.from(new Set(list.map(x => x.pid).filter(Boolean)))
      const pidText = pids.length > 3 ? `${pids.slice(0, 3).join(', ')} (+${pids.length - 3} PID)` : pids.join(', ')
      out.push({
        woNumber: first.woNumber,
        label: `${first.woNumber} · ${pids.length} PID (${pidText || '-'}) · ${first.activity || first.description || '-'}`,
      })
    }
    return out
  }, [monthlyPlansByWo])

  // Reconcile every withdrawal row live against qc_records (Option A: WO + PID + Material)
  const computedRows = useMemo<ComputedMaterialWithdrawalRow[]>(() => {
    return withdrawals.map(row => computeWithdrawalRow(row, qcRecords))
  }, [withdrawals, qcRecords])

  const filteredRows = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    const matFilter = materialFilter.trim().toLowerCase()
    return computedRows.filter(row => {
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false
      if (matFilter && row.namaMaterial.toLowerCase() !== matFilter) return false
      if (dateFrom && row.tanggal < dateFrom) return false
      if (dateTo && row.tanggal > dateTo) return false
      if (!q) return true
      const haystack = [
        row.tanggal,
        row.namaMaterial,
        row.kemasan,
        row.uom,
        row.aktivitas,
        row.lokasi,
        row.nomorWo,
        row.noYonyouReqF1,
        row.status,
        row.pic,
        row.keterangan,
      ].join(' ').toLowerCase()
      return haystack.includes(q)
    })
  }, [computedRows, debouncedSearch, statusFilter, materialFilter, dateFrom, dateTo])

  const summary = useMemo(() => calculateWithdrawalSummary(filteredRows), [filteredRows])
  const pagination = useProgressiveRows(filteredRows, {
    pageSize: 50,
    resetKey: `${debouncedSearch}|${statusFilter}|${materialFilter}|${dateFrom}|${dateTo}`,
  })

  const distinctUsedMaterials = useMemo(
    () => Array.from(new Set(computedRows.map(r => r.namaMaterial).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [computedRows],
  )

  const allSchemaRows = useMemo(() => computedRows.map(toSchemaExchangeRow), [computedRows])
  const filteredSchemaRows = useMemo(() => filteredRows.map(toSchemaExchangeRow), [filteredRows])

  function updateItemRow(index: number, patch: Partial<WithdrawalBatchItemInput>) {
    setItemRows(prev => prev.map((row, i) => {
      if (i !== index) return row
      const next = { ...row, ...patch }
      if (patch.namaMaterial !== undefined) {
        const hit = materialByNormName.get(normalizeKeyText(patch.namaMaterial))
        if (hit) {
          next.materialId = hit.id
          next.uom = hit.unit
        } else if (!cleanText(patch.namaMaterial)) {
          next.materialId = ''
          next.uom = ''
        }
      }
      return next
    }))
  }

  function handleRowWoChange(index: number, rawWo: string) {
    const matches = monthlyPlansByWo.get(normalizeKeyText(rawWo)) || []
    setItemRows(prev => prev.map((row, i) => {
      if (i !== index) return row
      const next: WithdrawalBatchItemInput = { ...row, nomorWo: rawWo }
      if (matches.length === 1) {
        const mp = matches[0]
        next.aktivitas = mp.activity || mp.description || row.aktivitas
        next.lokasi = mp.pid || row.lokasi
        if ((row.luasPlan === '' || Number(row.luasPlan) === 0 || row.nomorWo !== rawWo) && mp.targetAreaHa > 0) {
          next.luasPlan = mp.targetAreaHa
        }
      } else if (matches.length > 1) {
        // 1 WO covers multiple PIDs: auto-fill Aktivitas, let user pick PID chip or type manually
        const firstAct = matches[0].activity || matches[0].description
        if (firstAct) next.aktivitas = firstAct
        const currentPidHit = matches.find(m => normalizeKeyText(m.pid) === normalizeKeyText(row.lokasi))
        if (currentPidHit && currentPidHit.targetAreaHa > 0) {
          next.luasPlan = currentPidHit.targetAreaHa
        }
      }
      return next
    }))
  }

  function applyWoPidToRow(index: number, mp: MonthlyPlanWoOption) {
    setItemRows(prev => prev.map((row, i) => (
      i !== index
        ? row
        : {
            ...row,
            lokasi: mp.pid,
            aktivitas: mp.activity || mp.description || row.aktivitas,
            luasPlan: mp.targetAreaHa > 0 ? mp.targetAreaHa : row.luasPlan,
          }
    )))
  }

  function expandAllPidsForRowWo(index: number) {
    const source = itemRows[index]
    if (!source) return
    const matches = monthlyPlansByWo.get(normalizeKeyText(source.nomorWo)) || []
    if (matches.length < 2) return
    const existingPidsForSameWoAndMat = new Set(
      itemRows
        .filter(r =>
          normalizeKeyText(r.nomorWo) === normalizeKeyText(source.nomorWo)
          && normalizeKeyText(r.namaMaterial) === normalizeKeyText(source.namaMaterial),
        )
        .map(r => normalizeKeyText(r.lokasi))
        .filter(Boolean),
    )
    const missing = matches.filter(mp => !existingPidsForSameWoAndMat.has(normalizeKeyText(mp.pid)))
    if (!missing.length) return

    setItemRows(prev => {
      const next = [...prev]
      let cursor = index
      // If current row has empty lokasi, fill the first missing PID into the current row itself
      const toAppend = [...missing]
      if (!cleanText(source.lokasi) && toAppend.length > 0) {
        const firstMp = toAppend.shift()!
        next[index] = {
          ...source,
          lokasi: firstMp.pid,
          aktivitas: firstMp.activity || firstMp.description || source.aktivitas,
          luasPlan: firstMp.targetAreaHa > 0 ? firstMp.targetAreaHa : source.luasPlan,
        }
      }
      for (const mp of toAppend) {
        cursor++
        next.splice(cursor, 0, {
          nomorWo: source.nomorWo,
          lokasi: mp.pid,
          aktivitas: mp.activity || mp.description || source.aktivitas,
          luasPlan: mp.targetAreaHa > 0 ? mp.targetAreaHa : '',
          namaMaterial: source.namaMaterial,
          materialId: source.materialId,
          kemasan: source.kemasan,
          uom: source.uom,
          qtyRequest: '',
          qtyDiambil: '',
          status: source.status || headerForm.status,
          keterangan: '',
        })
      }
      return next
    })
  }

  function cloneRowForOtherPid(index: number) {
    const src = itemRows[index]
    if (!src) return
    const clone: WithdrawalBatchItemInput = {
      nomorWo: src.nomorWo,
      lokasi: '',
      aktivitas: src.aktivitas,
      luasPlan: '',
      namaMaterial: src.namaMaterial,
      materialId: src.materialId,
      kemasan: src.kemasan,
      uom: src.uom,
      qtyRequest: '',
      qtyDiambil: '',
      status: src.status || headerForm.status,
      keterangan: '',
    }
    setItemRows(prev => {
      const next = [...prev]
      next.splice(index + 1, 0, clone)
      return next
    })
  }

  function cloneRowForOtherMaterial(index: number) {
    const src = itemRows[index]
    if (!src) return
    const clone: WithdrawalBatchItemInput = {
      nomorWo: src.nomorWo,
      lokasi: src.lokasi,
      aktivitas: src.aktivitas,
      luasPlan: src.luasPlan,
      namaMaterial: '',
      materialId: '',
      kemasan: '',
      uom: '',
      qtyRequest: '',
      qtyDiambil: '',
      status: src.status || headerForm.status,
      keterangan: '',
    }
    setItemRows(prev => {
      const next = [...prev]
      next.splice(index + 1, 0, clone)
      return next
    })
  }

  function addItemRow() {
    setItemRows(prev => [...prev, makeBlankItem(normalizeWithdrawalStatus(headerForm.status))])
  }

  function removeItemRow(index: number) {
    setItemRows(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)))
  }

  function resetForm(switchToList = false) {
    setEditingRowId('')
    setHeaderForm(makeBlankHeader())
    setItemRows([makeBlankItem()])
    setError('')
    if (switchToList) setTab('list')
  }

  function startCreateNew() {
    resetForm(false)
    setTab('form')
  }

  function startEditRow(row: ComputedMaterialWithdrawalRow) {
    if (!canEdit) return
    setEditingRowId(row.id)
    setHeaderForm({
      batchGroupId: row.batchGroupId || '',
      tanggal: row.tanggal || witToday(),
      noYonyouReqF1: row.noYonyouReqF1 || '',
      status: row.status || 'Belum',
      keterangan: row.keterangan || '',
      ownerUid: row.ownerUid || '',
    })
    setItemRows([
      {
        id: row.id,
        tanggal: row.tanggal || witToday(),
        nomorWo: row.nomorWo || '',
        lokasi: row.lokasi || '',
        aktivitas: row.aktivitas || '',
        luasPlan: row.luasPlan || '',
        namaMaterial: row.namaMaterial,
        materialId: row.materialId || '',
        kemasan: row.kemasan,
        uom: row.uom,
        qtyRequest: row.qtyRequest,
        qtyDiambil: row.qtyDiambil,
        status: row.status || 'Belum',
        noYonyouReqF1: row.noYonyouReqF1 || '',
        keterangan: row.keterangan,
        ownerUid: row.ownerUid,
        createdBy: row.createdBy,
      },
    ])
    setError('')
    setMessage('')
    setTab('form')
  }

  async function handleSubmitBatch(e: React.FormEvent) {
    e.preventDefault()
    if (!canEdit || busy) return
    setError('')
    setMessage('')

    const expanded = expandWithdrawalBatchInput(
      headerForm,
      itemRows,
      masterPaddocks,
      { uid: user.firebaseUid, username: user.username, fullName: user.fullName },
    )
    if (!expanded.ok) {
      setError(expanded.errors.join(' '))
      return
    }

    setBusy(true)
    try {
      const existingMap = new Map(withdrawals.map(w => [w.id, w]))
      const { savedCount } = await saveMaterialWithdrawalBatch(user, expanded.docs, existingMap)
      const note = editingRowId
        ? `Perubahan disimpan (${savedCount} baris material).`
        : `${savedCount} baris pengambilan material tersimpan ke database.`
      resetForm(true)
      await loadAll(note)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Pengambilan Material.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteRow(row: ComputedMaterialWithdrawalRow) {
    if (!canEdit || busy) return
    const reason = window.prompt(
      `Alasan menghapus pengambilan "${row.namaMaterial}" (${row.tanggal}, WO ${row.nomorWo || '-'}) — min. 3 karakter:`,
      '',
    )
    if (reason === null) return
    if (reason.trim().length < 3) {
      setError('Alasan hapus wajib diisi minimal 3 karakter.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await softDeleteMaterialWithdrawal(user, row, reason.trim())
      await loadAll(`Baris "${row.namaMaterial}" (${row.tanggal}) dipindahkan ke arsip hapus (soft-delete).`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus data.')
    } finally {
      setBusy(false)
    }
  }

  async function handleExportTemplate(format: 'xlsx' | 'ods') {
    if (!filteredRows.length) {
      setError('Tidak ada data untuk diekspor.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const isFiltered = filteredRows.length !== computedRows.length
      const fileName = await exportMaterialWithdrawalTemplate(filteredRows, {
        format,
        scope: isFiltered ? 'filtered' : 'all',
        user,
      })
      setMessage(`Berhasil mengekspor ${filteredRows.length} baris ke ${fileName}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ekspor gagal.')
    } finally {
      setBusy(false)
    }
  }

  function handleShareWhatsapp() {
    if (!filteredRows.length) {
      setError('Tidak ada data untuk dibagikan ke WhatsApp.')
      return
    }
    const periodLabel = dateFrom || dateTo
      ? `${dateFrom || 'Awal'} s.d. ${dateTo || 'Sekarang'}`
      : 'Semua Tanggal'
    const text = formatWithdrawalWhatsappText(filteredRows.slice(0, 30), {
      title: 'REKAP PENGAMBILAN MATERIAL',
      periodLabel: filteredRows.length > 30 ? `${periodLabel} (30 baris pertama dari ${filteredRows.length})` : periodLabel,
    })
    const opened = openWhatsappDirect(text)
    if (!opened) {
      setWaFallbackText(text)
    }
  }

  async function handleSchemaImportRows(rows: Array<Record<string, unknown>>) {
    if (!canEdit) throw new Error('Peran Anda tidak memiliki izin impor Pengambilan Material.')
    const batchGroupId = `mwimp_${Date.now().toString(36)}`
    const docs: MaterialWithdrawalDoc[] = []
    const rejected: Array<{ rowNumber?: number; identifier?: string; reason: string }> = []

    rows.forEach((raw, idx) => {
      const tanggal = cleanText(raw.tanggal)
      const rawMat = cleanText(raw.nama_material)
      if (!tanggal || !rawMat) {
        rejected.push({ rowNumber: idx + 2, identifier: rawMat || tanggal, reason: 'TANGGAL dan NAMA MATERIAL wajib diisi.' })
        return
      }
      const hit = materialByNormName.get(normalizeKeyText(rawMat))
      const loc = resolveWithdrawalLocation(raw.lokasi, masterPaddocks)
      const qtyRequest = roundQty(Math.max(0, toFiniteNumber(raw.qty_request, 0)))
      const qtyDiambil = roundQty(Math.max(0, toFiniteNumber(raw.qty_diambil, 0)))
      docs.push({
        id: `mw_${tanggal.replace(/-/g, '')}_${Date.now().toString(36)}_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`,
        batchGroupId,
        tanggal,
        namaMaterial: hit?.materialName || rawMat,
        materialId: hit?.id || '',
        kemasan: cleanText(raw.kemasan),
        uom: hit?.unit || cleanText(raw.uom),
        qtyRequest,
        qtyDiambil,
        kekuranganRequest: calculateKekuranganRequest(qtyRequest, qtyDiambil),
        luasPlan: roundQty(Math.max(0, toFiniteNumber(raw.luas_plan, 0))),
        aktivitas: cleanText(raw.aktivitas),
        lokasi: loc.lokasi,
        kodePaddock: loc.kodePaddock,
        luarPaddock: loc.luarPaddock,
        nomorWo: cleanText(raw.nomor_wo),
        noYonyouReqF1: cleanText(raw.no_yonyou_req_f1),
        status: normalizeWithdrawalStatus(raw.status),
        keterangan: cleanText(raw.keterangan),
        ownerUid: user.firebaseUid || '',
        createdBy: user.username || user.fullName,
        updatedBy: user.username || user.fullName,
        deleted: false,
      })
    })

    if (docs.length > 0) {
      await saveMaterialWithdrawalBatch(user, docs)
      await loadAll(`Impor selesai: ${docs.length} baris Pengambilan Material tersimpan.`)
    }
    return {
      applied: docs.length,
      totalRead: rows.length,
      rejectedItems: rejected,
      message: `${docs.length} baris berhasil disimpan.`,
    }
  }

  async function handleTemplateFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    setMessage('')
    try {
      const buf = await file.arrayBuffer()
      const parsed = parseMaterialWithdrawalWorkbook(buf, {
        materialUnitByName: materialByNormName,
        paddockCodes: masterPaddocks,
        actor: { uid: user.firebaseUid, username: user.username, fullName: user.fullName },
      })
      setTemplateImportName(file.name)
      setTemplateImportResult(parsed)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca berkas template.')
    }
  }

  async function commitTemplateImport() {
    if (!canEdit || !templateImportResult?.rows.length || busy) return
    setBusy(true)
    setError('')
    try {
      const docs = templateImportResult.rows.map(r => r.doc)
      const { savedCount } = await saveMaterialWithdrawalBatch(user, docs)
      setTemplateImportResult(null)
      setTemplateImportName('')
      await loadAll(`Impor berkas template berhasil: ${savedCount} baris tersimpan.`)
      setTab('list')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan hasil impor template.')
    } finally {
      setBusy(false)
    }
  }

  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'list', label: `Daftar & Rekap (${computedRows.length})` },
    { value: 'form', label: editingRowId ? 'Edit Pengambilan' : 'Input Pengambilan Material' },
    { value: 'excel', label: 'Update / Import Excel' },
  ]

  return (
    <section className="material-withdrawal-workspace">
      <div className="mw-modern-heading">
        <div className="mw-heading-copy">
          <div className="mw-eyebrow-pill">DATA UNM · PENGAMBILAN MATERIAL</div>
          <h2>Pengambilan Material &amp; Pemakaian QC</h2>
          <p className="muted">
            Catat permintaan &amp; pengambilan material (multi-material per WO / Yonyou Req F1).
            Pemakaian aktual, Luas Hasil, dan PIC ditarik otomatis dari Form QC.
          </p>
        </div>
        <div className="mw-heading-actions">
          <YinYangRefreshButton busy={loading || busy} onClick={() => void loadAll('Data diperbarui.')} label="Muat Ulang" />
          {canEdit && tab !== 'form' && (
            <button type="button" className="primary ux-bounce-glass" onClick={startCreateNew}>
              + Input Pengambilan
            </button>
          )}
        </div>
      </div>

      {freshness && <OfflineFreshnessNotice info={freshness} />}
      {message && <div className="alert">{message}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}

      <PageTabs
        className="plan-sub-tabs mw-sub-tabs"
        options={tabs}
        value={tab}
        onChange={next => setTab(next)}
        ariaLabel="Sub-menu Pengambilan Material"
      />

      {/* ==================== TAB 1: DAFTAR & REKAP ==================== */}
      {tab === 'list' && (
        <div className="mw-panel-stack">
          {/* KPI Strip */}
          <div className="mw-kpi-grid" aria-label="Ringkasan Pengambilan Material">
            <div className="mw-kpi-card">
              <span>Total Baris</span>
              <strong>{summary.totalRows}</strong>
              <small>Belum: {summary.belumCount} · Selesai: {summary.selesaiCount} · Cancel: {summary.cancelCount}</small>
            </div>
            <div className="mw-kpi-card">
              <span>Total Qty Request</span>
              <strong>{formatQty(summary.totalRequest)}</strong>
              <small>Luas Plan: {formatQty(summary.totalLuasPlan)} Ha</small>
            </div>
            <div className="mw-kpi-card">
              <span>Total Qty Diambil</span>
              <strong>{formatQty(summary.totalDiambil)}</strong>
              <small>Dari gudang / Yonyou F1</small>
            </div>
            <div className={`mw-kpi-card${summary.totalKekurangan > 0 ? ' is-warn' : ''}`}>
              <span>Kekurangan Request</span>
              <strong>{formatQty(summary.totalKekurangan)}</strong>
              <small>Diminta tetapi belum diambil</small>
            </div>
            <div className="mw-kpi-card is-positive">
              <span>Pemakaian QC</span>
              <strong>{formatQty(summary.totalPemakaian)}</strong>
              <small>Luas Hasil QC: {formatQty(summary.totalLuasHasil)} Ha</small>
            </div>
            <div className={`mw-kpi-card${summary.totalReturn < 0 || summary.minusReturnCount > 0 ? ' is-danger' : ' is-positive'}`}>
              <span>Return (Diambil − Pakai)</span>
              <strong>{formatQty(summary.totalReturn)}</strong>
              <small>
                {summary.minusReturnCount > 0
                  ? `${summary.minusReturnCount} baris selisih minus`
                  : 'Sisa siap dikembalikan'}
              </small>
            </div>
          </div>

          {/* Filter & Action Toolbar */}
          <div className="panel mw-filter-card">
            <div className="mw-filter-grid">
              <label>
                <span>Cari (WO / Yonyou F1 / Material / Lokasi / PIC)</span>
                <input
                  type="search"
                  placeholder="Ketik kata kunci…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
              <label>
                <span>Dari Tanggal</span>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
              </label>
              <label>
                <span>Sampai Tanggal</span>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
              </label>
              <label>
                <span>Status</span>
                <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as 'ALL' | MaterialWithdrawalStatus)}>
                  <option value="ALL">Semua Status</option>
                  {MATERIAL_WITHDRAWAL_STATUSES.map(st => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Nama Material</span>
                <select value={materialFilter} onChange={e => setMaterialFilter(e.target.value)}>
                  <option value="">Semua Material</option>
                  {distinctUsedMaterials.map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mw-toolbar-actions">
              <button
                type="button"
                className="secondary ux-bounce-glass"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('ALL')
                  setMaterialFilter('')
                  setDateFrom('')
                  setDateTo('')
                }}
              >
                Reset Filter
              </button>
              <div className="mw-toolbar-right">
                <button
                  type="button"
                  className="mw-wa-btn ux-bounce-glass"
                  disabled={busy || !filteredRows.length}
                  onClick={handleShareWhatsapp}
                >
                  Share ke WA
                </button>
                <button
                  type="button"
                  className="secondary ux-bounce-glass"
                  disabled={busy || !filteredRows.length}
                  onClick={() => void handleExportTemplate('xlsx')}
                >
                  Export Excel (.xlsx)
                </button>
                <button
                  type="button"
                  className="secondary ux-bounce-glass"
                  disabled={busy || !filteredRows.length}
                  onClick={() => void handleExportTemplate('ods')}
                >
                  Export ODS (.ods)
                </button>
              </div>
            </div>
          </div>

          {/* 19-Column Table matching Template_Pengambilan_Barang.ods */}
          <div className="panel mw-table-panel">
            <div className="section-head">
              <div>
                <h3>Tabel Pengambilan Material (19 Kolom Templat)</h3>
                <p className="muted">
                  Tautan QC aktif (Opsi A: <strong>Nomor WO + Nama Material</strong>, fallback Tanggal + Lokasi + Material).
                </p>
              </div>
              <span className="badge">{filteredRows.length} baris</span>
            </div>

            <div className="table-wrap mw-table-wrap">
              <table className="mw-table">
                <thead>
                  <tr>
                    <th>TANGGAL</th>
                    <th>NAMA MATERIAL</th>
                    <th>KEMASAN</th>
                    <th>UOM</th>
                    <th className="num">QTY REQUEST</th>
                    <th className="num">QTY DIAMBIL</th>
                    <th className="num">KEKURANGAN REQUEST</th>
                    <th className="num">Return</th>
                    <th>UOM</th>
                    <th className="num">Luas Plan</th>
                    <th>AKTIVITAS</th>
                    <th>LOKASI</th>
                    <th>NOMOR WO</th>
                    <th>NO. YONYOU REQ F1</th>
                    <th>STATUS</th>
                    <th>PIC</th>
                    <th>KETERANGAN</th>
                    <th className="num">PEMAKAIAN MATERIAL</th>
                    <th className="num">Luas Hasil</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <TableSkeletonRows columns={20} rows={5} />
                  ) : pagination.visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={20} className="empty">
                        Belum ada data pengambilan material yang cocok dengan filter.
                      </td>
                    </tr>
                  ) : (
                    pagination.visibleRows.map(row => (
                      <tr key={row.id} className={row.returnQty < 0 ? 'mw-row-minus' : undefined}>
                        <td className="nowrap">{row.tanggal}</td>
                        <td><strong>{row.namaMaterial}</strong></td>
                        <td>{row.kemasan || '-'}</td>
                        <td>{row.uom || '-'}</td>
                        <td className="num">{formatQty(row.qtyRequest)}</td>
                        <td className="num">{formatQty(row.qtyDiambil)}</td>
                        <td className={`num${row.kekuranganRequest > 0 ? ' mw-val-warn' : ''}`}>
                          {formatQty(row.kekuranganRequest)}
                        </td>
                        <td className={`num ${row.returnQty < 0 ? 'mw-val-minus' : row.returnQty > 0 ? 'mw-val-pos' : ''}`}>
                          <strong>{formatQty(row.returnQty)}</strong>
                        </td>
                        <td>{row.uomReturn || '-'}</td>
                        <td className="num">{row.luasPlan ? `${formatQty(row.luasPlan)} Ha` : '-'}</td>
                        <td>{row.aktivitas || '-'}</td>
                        <td>
                          <div className="mw-loc-cell">
                            <span>{row.lokasi || '-'}</span>
                            {row.luarPaddock && <span className="mw-badge-luar">Luar Paddock</span>}
                          </div>
                        </td>
                        <td className="nowrap">{row.nomorWo || '-'}</td>
                        <td className="nowrap">{row.noYonyouReqF1 || '-'}</td>
                        <td>
                          <span className={`mw-status-pill is-${row.status.toLowerCase()}`}>
                            {row.status}
                          </span>
                        </td>
                        <td>{row.pic || <span className="muted">—</span>}</td>
                        <td>{row.keterangan || '-'}</td>
                        <td className="num">
                          <div className="mw-qc-cell">
                            <strong>{formatQty(row.pemakaianMaterial)}</strong>
                            <button
                              type="button"
                              className={`mw-qc-chip${row.qcLink.matchedQcCount > 0 ? ' has-match' : ''}`}
                              onClick={() => setQcModalRow(row)}
                              title="Lihat rincian sumber Form QC"
                            >
                              {row.qcLink.matchedQcCount > 0 ? `${row.qcLink.matchedQcCount} QC` : '0 QC'}
                            </button>
                          </div>
                        </td>
                        <td className="num">{row.luasHasil ? `${formatQty(row.luasHasil)} Ha` : '0'}</td>
                        <td className="nowrap">
                          <div className="row-actions">
                            <button type="button" onClick={() => setQcModalRow(row)}>QC</button>
                            {canEdit && (
                              <>
                                <button type="button" onClick={() => startEditRow(row)}>Edit</button>
                                <button type="button" className="danger" onClick={() => void handleDeleteRow(row)}>Hapus</button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <TablePaginationFooter
              visibleCount={pagination.visibleRows.length}
              totalCount={pagination.totalCount}
              hasMore={pagination.hasMore}
              loading={loading}
              onLoadMore={pagination.loadMore}
            />
          </div>
        </div>
      )}

      {/* ==================== TAB 2: INPUT / EDIT MULTI-BARIS (BANYAK WO, PID & MATERIAL) ==================== */}
      {tab === 'form' && (
        <div className="panel mw-form-panel">
          {!canEdit ? (
            <div className="alert">
              Peran Anda saat ini memiliki akses <strong>Lihat Saja</strong> untuk Pengambilan Material. Hubungi Owner jika membutuhkan izin edit.
            </div>
          ) : (
            <form onSubmit={e => void handleSubmitBatch(e)} className="mw-form">
              <div className="section-head">
                <div>
                  <div className="eyebrow">
                    {editingRowId ? 'SUNTING BARIS PENGAMBILAN' : '1 TANGGAL · 1 YONYOU REQ F1 · BANYAK WO, PID & MATERIAL'}
                  </div>
                  <h3>
                    {editingRowId
                      ? 'Perbarui Data Pengambilan Material'
                      : 'Formulir Pengambilan Material'}
                  </h3>
                  <p className="muted">
                    Dalam satu tanggal &amp; satu No. Yonyou Req F1, Anda dapat menginput banyak baris dengan
                    <strong> banyak Nomor WO, banyak PID/Lokasi, dan banyak Material</strong> sekaligus.
                    Satu Nomor WO juga dapat dipecah ke banyak PID.
                  </p>
                </div>
                {editingRowId && (
                  <button type="button" className="secondary" onClick={() => resetForm(true)}>
                    Batal Edit
                  </button>
                )}
              </div>

              {/* Shared Document / Slip Header */}
              <div className="mw-form-section">
                <h4>1. Informasi Slip Pengambilan (Berlaku untuk Semua Baris)</h4>
                <div className="mw-header-grid mw-slip-header-grid">
                  <label>
                    <span>Tanggal *</span>
                    <input
                      type="date"
                      required
                      value={headerForm.tanggal}
                      onChange={e => setHeaderForm(prev => ({ ...prev, tanggal: e.target.value }))}
                    />
                  </label>

                  <label>
                    <span>No. Yonyou Req F1</span>
                    <input
                      type="text"
                      placeholder="Contoh: F1-2026-0012 (bisa untuk banyak WO, PID & Material)"
                      value={headerForm.noYonyouReqF1}
                      onChange={e => setHeaderForm(prev => ({ ...prev, noYonyouReqF1: e.target.value }))}
                    />
                  </label>

                  <label>
                    <span>Status Default *</span>
                    <select
                      value={headerForm.status}
                      onChange={e => {
                        const nextStatus = normalizeWithdrawalStatus(e.target.value)
                        setHeaderForm(prev => ({ ...prev, status: nextStatus }))
                      }}
                    >
                      {MATERIAL_WITHDRAWAL_STATUSES.map(st => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </label>

                  <label className="mw-span-2">
                    <span>Keterangan Umum (Opsional)</span>
                    <input
                      type="text"
                      placeholder="Catatan bersama untuk seluruh baris pada slip ini…"
                      value={headerForm.keterangan}
                      onChange={e => setHeaderForm(prev => ({ ...prev, keterangan: e.target.value }))}
                    />
                  </label>
                </div>
              </div>

              {/* Shared Master Datalists */}
              <datalist id="mw-wo-list">
                {distinctWoSuggestions.map(wo => (
                  <option key={wo.woNumber} value={wo.woNumber} label={wo.label} />
                ))}
              </datalist>
              <datalist id="mw-activity-list">
                {uniqueActivityNames.map(act => (
                  <option key={act} value={act} />
                ))}
              </datalist>
              <datalist id="mw-paddock-list">
                {masterPaddocks.map(pid => (
                  <option key={pid} value={pid} />
                ))}
              </datalist>
              <datalist id="mw-material-list">
                {activeMaterials.map(m => (
                  <option
                    key={m.id}
                    value={m.materialName}
                    label={`${m.materialName} (${m.unit || '-'}${m.category ? ` · ${m.category}` : ''})`}
                  />
                ))}
              </datalist>

              {/* Multi-WO / Multi-PID / Multi-Material Rows */}
              <div className="mw-form-section">
                <div className="section-head">
                  <div>
                    <h4>2. Daftar Baris Pengambilan ({itemRows.length} baris)</h4>
                    <p className="muted">
                      Tiap baris bebas memiliki Nomor WO, Lokasi/PID (atau ketik manual), Aktivitas, Luas Plan, dan Material sendiri.
                      Gunakan tombol <strong>+ PID lain</strong> atau <strong>+ Material lain</strong> untuk mempercepat input.
                    </p>
                  </div>
                  <button type="button" className="secondary ux-bounce-glass" onClick={addItemRow}>
                    + Tambah Baris Kosong
                  </button>
                </div>

                <div className="mw-item-list">
                  {itemRows.map((item, idx) => {
                    const rowLocInfo = resolveWithdrawalLocation(item.lokasi, masterPaddocks)
                    const woMatches = monthlyPlansByWo.get(normalizeKeyText(item.nomorWo)) || []
                    const qtyReq = Math.max(0, toFiniteNumber(item.qtyRequest, 0))
                    const qtyTak = Math.max(0, toFiniteNumber(item.qtyDiambil, 0))
                    const kekurangan = calculateKekuranganRequest(qtyReq, qtyTak)
                    const liveQc = reconcileWithdrawalWithQc(
                      {
                        tanggal: headerForm.tanggal,
                        namaMaterial: item.namaMaterial,
                        nomorWo: item.nomorWo,
                        lokasi: rowLocInfo.lokasi,
                        kodePaddock: rowLocInfo.kodePaddock,
                        luarPaddock: rowLocInfo.luarPaddock,
                      },
                      qcRecords,
                    )
                    const liveReturn = calculateReturnQty(qtyTak, liveQc.pemakaianMaterial)

                    return (
                      <article key={item.id || `new-${idx}`} className="mw-item-card">
                        <div className="mw-item-card-head">
                          <div className="mw-item-title-wrap">
                            <strong>Baris #{idx + 1}</strong>
                            {item.nomorWo && <span className="mw-mini-tag">WO {item.nomorWo}</span>}
                            {rowLocInfo.lokasi && (
                              <span className={`mw-mini-tag${rowLocInfo.luarPaddock ? ' is-warn' : ''}`}>
                                {rowLocInfo.lokasi}{rowLocInfo.luarPaddock ? ' (Luar Paddock)' : ''}
                              </span>
                            )}
                          </div>
                          <div className="mw-item-head-actions">
                            <button
                              type="button"
                              className="secondary mw-btn-sm"
                              onClick={() => cloneRowForOtherPid(idx)}
                              title="Gandakan baris ini untuk PID lain pada WO & Material yang sama"
                            >
                              + PID lain (WO sama)
                            </button>
                            <button
                              type="button"
                              className="secondary mw-btn-sm"
                              onClick={() => cloneRowForOtherMaterial(idx)}
                              title="Gandakan baris ini untuk Material lain pada WO & PID yang sama"
                            >
                              + Material lain (PID sama)
                            </button>
                            {itemRows.length > 1 && (
                              <button
                                type="button"
                                className="danger mw-btn-sm"
                                onClick={() => removeItemRow(idx)}
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Sub-row A: WO, Lokasi/PID, Aktivitas, Luas Plan, Status */}
                        <div className="mw-work-grid">
                          <label>
                            <span>Nomor WO (Monthly Plan)</span>
                            <input
                              type="text"
                              list="mw-wo-list"
                              placeholder="Pilih / ketik Nomor WO…"
                              value={item.nomorWo}
                              onChange={e => handleRowWoChange(idx, e.target.value)}
                            />
                          </label>

                          <label>
                            <span>
                              Lokasi (PID / Ketik Manual)
                              {rowLocInfo.luarPaddock && <em className="mw-inline-tag"> · Luar Paddock</em>}
                            </span>
                            <input
                              type="text"
                              list="mw-paddock-list"
                              placeholder="Pilih PID paddock / ketik manual…"
                              value={item.lokasi}
                              onChange={e => updateItemRow(idx, { lokasi: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>Aktivitas (Master Activity)</span>
                            <input
                              type="text"
                              list="mw-activity-list"
                              placeholder="Pilih aktivitas…"
                              value={item.aktivitas}
                              onChange={e => updateItemRow(idx, { aktivitas: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>Luas Plan (Ha)</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0.00"
                              value={item.luasPlan}
                              onChange={e => updateItemRow(idx, { luasPlan: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>Status Baris</span>
                            <select
                              value={item.status || headerForm.status}
                              onChange={e => updateItemRow(idx, { status: normalizeWithdrawalStatus(e.target.value) })}
                            >
                              {MATERIAL_WITHDRAWAL_STATUSES.map(st => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                          </label>
                        </div>

                        {/* Multi-PID WO helper strip when 1 WO covers >= 2 PIDs in Monthly Plan */}
                        {woMatches.length > 1 && (
                          <div className="mw-wo-pids-bar">
                            <span className="mw-wo-pids-label">
                              WO <strong>{item.nomorWo}</strong> punya {woMatches.length} PID:
                            </span>
                            <div className="mw-wo-pids-chips">
                              {woMatches.map(mp => {
                                const selected = normalizeKeyText(item.lokasi) === normalizeKeyText(mp.pid)
                                return (
                                  <button
                                    key={mp.id}
                                    type="button"
                                    className={`mw-pid-chip${selected ? ' is-selected' : ''}`}
                                    onClick={() => applyWoPidToRow(idx, mp)}
                                  >
                                    {mp.pid}{mp.targetAreaHa > 0 ? ` (${formatQty(mp.targetAreaHa)} Ha)` : ''}
                                  </button>
                                )
                              })}
                              <button
                                type="button"
                                className="mw-pid-chip is-expand-all"
                                onClick={() => expandAllPidsForRowWo(idx)}
                              >
                                + Buat baris untuk semua PID WO ini
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Sub-row B: Material, UoM, Kemasan, Qty Request, Qty Diambil, Catatan */}
                        <div className="mw-item-grid">
                          <label className="mw-col-mat">
                            <span>Nama Material (Master Bahan) *</span>
                            <input
                              type="text"
                              list="mw-material-list"
                              required
                              placeholder="Pilih material dari Master Bahan…"
                              value={item.namaMaterial}
                              onChange={e => updateItemRow(idx, { namaMaterial: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>UoM (Otomatis)</span>
                            <input
                              type="text"
                              placeholder="Otomatis dari Master Bahan"
                              value={item.uom}
                              onChange={e => updateItemRow(idx, { uom: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>Kemasan (Manual)</span>
                            <input
                              type="text"
                              placeholder="Jerigen 20L / Zak 50kg…"
                              value={item.kemasan}
                              onChange={e => updateItemRow(idx, { kemasan: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>Qty Request *</span>
                            <input
                              type="number"
                              step="0.001"
                              min="0"
                              required
                              placeholder="0"
                              value={item.qtyRequest}
                              onChange={e => updateItemRow(idx, { qtyRequest: e.target.value })}
                            />
                          </label>

                          <label>
                            <span>Qty Diambil</span>
                            <input
                              type="number"
                              step="0.001"
                              min="0"
                              placeholder="0"
                              value={item.qtyDiambil}
                              onChange={e => updateItemRow(idx, { qtyDiambil: e.target.value })}
                            />
                          </label>

                          <label className="mw-col-note">
                            <span>Keterangan Baris (Opsional)</span>
                            <input
                              type="text"
                              placeholder="Kosongkan untuk ikut keterangan umum"
                              value={item.keterangan || ''}
                              onChange={e => updateItemRow(idx, { keterangan: e.target.value })}
                            />
                          </label>
                        </div>

                        {/* Live Auto Calculation Preview */}
                        <div className="mw-live-calc-strip">
                          <div className={`mw-calc-chip${kekurangan > 0 ? ' is-warn' : ''}`}>
                            <span>Kekurangan Request</span>
                            <strong>{formatQty(kekurangan)} {item.uom}</strong>
                          </div>
                          <div className="mw-calc-chip is-qc">
                            <span>Pemakaian QC ({liveQc.matchedQcCount} lap.)</span>
                            <strong>{formatQty(liveQc.pemakaianMaterial)} {item.uom}</strong>
                          </div>
                          <div className={`mw-calc-chip${liveReturn < 0 ? ' is-danger' : ' is-positive'}`}>
                            <span>Return (Diambil − Pakai)</span>
                            <strong>{formatQty(liveReturn)} {item.uom}</strong>
                          </div>
                          <div className="mw-calc-chip">
                            <span>Luas Hasil QC</span>
                            <strong>{formatQty(liveQc.luasHasil)} Ha</strong>
                          </div>
                          <div className="mw-calc-chip">
                            <span>PIC Form QC</span>
                            <strong>{liveQc.pic || '—'}</strong>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>

                <div className="mw-add-bottom-wrap">
                  <button type="button" className="secondary ux-bounce-glass mw-add-bottom-btn" onClick={addItemRow}>
                    + Tambah Baris Baru (WO / PID / Material Lain)
                  </button>
                </div>
              </div>

              <div className="form-actions mw-form-actions">
                <button type="button" className="secondary" disabled={busy} onClick={() => resetForm(false)}>
                  Reset Form
                </button>
                <button type="submit" className="primary ux-bounce-glass" disabled={busy}>
                  {busy
                    ? 'Menyimpan…'
                    : editingRowId
                      ? 'Simpan Perubahan'
                      : `Simpan ${itemRows.length} Baris Pengambilan Material`}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ==================== TAB 3: UPDATE / IMPORT EXCEL ==================== */}
      {tab === 'excel' && (
        <div className="mw-panel-stack">
          <div className="panel mw-excel-card">
            <div className="section-head">
              <div>
                <div className="eyebrow">EKSPOR &amp; IMPOR TERSTANDAR</div>
                <h3>Format Tukar Data Excel &amp; Template Pengambilan Barang</h3>
                <p className="muted">
                  Mendukung ekspor/impor standar (Penjaga Kesamaan Format) sekaligus ekspor &amp; impor langsung berkas
                  <code>Template_Pengambilan_Barang.ods</code> / <code>.xlsx</code> (19 kolom).
                </p>
              </div>
            </div>

            <div className="mw-excel-block">
              <h4>1. Format Standar Aplikasi (Ekspor = Impor)</h4>
              <ExcelExportMenu
                schema={SCHEMA_MATERIAL_WITHDRAWAL}
                allRows={allSchemaRows}
                filteredRows={filteredSchemaRows}
                user={user}
                showTemplate
                importHint="Kolom Pemakaian Material, Luas Hasil, dan PIC dihitung otomatis dari Form QC setelah data masuk."
                onStatus={msg => setMessage(msg)}
                onImportRows={canEdit ? handleSchemaImportRows : undefined}
              />
            </div>

            <div className="mw-excel-block">
              <h4>2. Format Langsung Template_Pengambilan_Barang (.xlsx / .ods)</h4>
              <p className="muted">
                Ekspor langsung persis 19 header templat (termasuk dua kolom UOM), atau unggah berkas <code>.ods</code>/<code>.xlsx</code> langsung dari komputer Anda.
              </p>
              <div className="mw-toolbar-actions">
                <button
                  type="button"
                  className="secondary ux-bounce-glass"
                  disabled={busy || !computedRows.length}
                  onClick={() => void handleExportTemplate('xlsx')}
                >
                  Unduh Format Templat (.xlsx)
                </button>
                <button
                  type="button"
                  className="secondary ux-bounce-glass"
                  disabled={busy || !computedRows.length}
                  onClick={() => void handleExportTemplate('ods')}
                >
                  Unduh Format Templat (.ods)
                </button>
                {canEdit && (
                  <>
                    <input
                      ref={templateFileRef}
                      type="file"
                      accept=".xlsx,.xls,.ods,.csv"
                      style={{ display: 'none' }}
                      onChange={e => void handleTemplateFilePicked(e)}
                    />
                    <button
                      type="button"
                      className="primary ux-bounce-glass"
                      disabled={busy}
                      onClick={() => templateFileRef.current?.click()}
                    >
                      Unggah Template (.ods / .xlsx)
                    </button>
                  </>
                )}
              </div>

              {templateImportResult && (
                <div className="mw-import-preview">
                  <div className="mw-import-preview-head">
                    <strong>Pratinjau Impor: {templateImportName}</strong>
                    <span className="badge">
                      Siap simpan: {templateImportResult.rows.length} · Ditolak: {templateImportResult.errors.length}
                    </span>
                  </div>
                  {templateImportResult.errors.length > 0 && (
                    <div className="alert error">
                      <strong>Baris bermasalah ({templateImportResult.errors.length}):</strong>
                      <ul>
                        {templateImportResult.errors.slice(0, 10).map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {templateImportResult.warnings.length > 0 && (
                    <div className="alert">
                      <strong>Catatan ({templateImportResult.warnings.length}):</strong>
                      <ul>
                        {templateImportResult.warnings.slice(0, 8).map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="form-actions">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setTemplateImportResult(null)
                        setTemplateImportName('')
                      }}
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || templateImportResult.rows.length === 0}
                      onClick={() => void commitTemplateImport()}
                    >
                      {busy ? 'Menyimpan…' : `Simpan ${templateImportResult.rows.length} Baris ke Database`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <SoftDeleteRestorePanel
            user={user}
            table="material_withdrawals"
            tableLabel="Pengambilan Material"
            onRestored={() => void loadAll('Rekaman Pengambilan Material berhasil dipulihkan.')}
          />
        </div>
      )}

      {/* ==================== MODAL DETAIL TAUTAN FORM QC ==================== */}
      {qcModalRow && (
        <div className="report-backdrop" role="dialog" aria-modal="true" aria-label="Detail Sumber Form QC" onClick={() => setQcModalRow(null)}>
          <div className="report-dialog mw-modal-dialog" onClick={e => e.stopPropagation()}>
            <div className="report-toolbar">
              <div>
                <strong>Sumber Pemakaian dari Form QC</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {qcModalRow.namaMaterial} ({qcModalRow.uom || '-'}) · WO {qcModalRow.nomorWo || '—'} · Lokasi {qcModalRow.lokasi || '—'}
                </div>
              </div>
              <button type="button" className="report-close-button" onClick={() => setQcModalRow(null)}>
                Tutup ×
              </button>
            </div>

            <div className="mw-modal-body">
              <div className="mw-live-calc-strip" style={{ marginBottom: 14 }}>
                <div className="mw-calc-chip">
                  <span>Dasar Pencocokan</span>
                  <strong>
                    {qcModalRow.qcLink.matchBasis === 'wo_pid'
                      ? 'Nomor WO + PID + Material (Opsi A · Lintas Tanggal)'
                      : qcModalRow.qcLink.matchBasis === 'wo'
                        ? 'Nomor WO + Material (Opsi A · Lintas Tanggal)'
                        : qcModalRow.qcLink.matchBasis === 'date_location'
                          ? 'Tanggal + Lokasi + Material (Fallback)'
                          : 'WO & Lokasi belum diisi'}
                  </strong>
                </div>
                <div className="mw-calc-chip">
                  <span>Qty Diambil</span>
                  <strong>{formatQty(qcModalRow.qtyDiambil)} {qcModalRow.uom}</strong>
                </div>
                <div className="mw-calc-chip is-qc">
                  <span>Pemakaian QC</span>
                  <strong>{formatQty(qcModalRow.pemakaianMaterial)} {qcModalRow.uom}</strong>
                </div>
                <div className={`mw-calc-chip${qcModalRow.returnQty < 0 ? ' is-danger' : ' is-positive'}`}>
                  <span>Return</span>
                  <strong>{formatQty(qcModalRow.returnQty)} {qcModalRow.uom}</strong>
                </div>
                <div className="mw-calc-chip">
                  <span>Luas Hasil</span>
                  <strong>{formatQty(qcModalRow.luasHasil)} Ha</strong>
                </div>
              </div>

              {qcModalRow.qcLink.matchedQcDetails.length === 0 ? (
                <div className="alert">
                  Belum ada laporan Form QC (Spraying / Fertilizer) yang cocok dengan material{' '}
                  <strong>{qcModalRow.namaMaterial}</strong> pada{' '}
                  {qcModalRow.nomorWo ? `WO ${qcModalRow.nomorWo}` : `tanggal ${qcModalRow.tanggal} di ${qcModalRow.lokasi || '-'}`}.
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Tanggal</th>
                        <th>Jenis</th>
                        <th>WO</th>
                        <th>Paddock</th>
                        <th>Unit</th>
                        <th>PIC</th>
                        <th className="num">Pemakaian</th>
                        <th className="num">Luas Hasil</th>
                        <th>Status QC</th>
                      </tr>
                    </thead>
                    <tbody>
                      {qcModalRow.qcLink.matchedQcDetails.map((d, i) => (
                        <tr key={`${d.id}-${d.workId || i}`}>
                          <td className="nowrap">{d.date}</td>
                          <td>{d.formType}</td>
                          <td>{d.woNumber || '-'}</td>
                          <td>{d.paddock || '-'}</td>
                          <td>{d.unit || '-'}</td>
                          <td>{d.pic || '-'}</td>
                          <td className="num"><strong>{formatQty(d.qtyUsed)}</strong> {qcModalRow.uom}</td>
                          <td className="num">{formatQty(d.areaHa)} Ha</td>
                          <td>{d.saveType || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL FALLBACK SHARE WA ==================== */}
      {waFallbackText && (
        <div className="report-backdrop" role="dialog" aria-modal="true" aria-label="Salin Teks WhatsApp" onClick={() => setWaFallbackText('')}>
          <div className="report-dialog mw-modal-dialog" onClick={e => e.stopPropagation()}>
            <div className="report-toolbar">
              <strong>Teks Rekap WhatsApp</strong>
              <button type="button" className="report-close-button" onClick={() => setWaFallbackText('')}>
                Tutup ×
              </button>
            </div>
            <div className="mw-modal-body">
              <p className="muted">Popup browser diblokir. Anda dapat langsung klik tombol di bawah untuk membuka WhatsApp atau menyalin teksnya.</p>
              <textarea readOnly rows={12} value={waFallbackText} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} />
              <div className="form-actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    void navigator.clipboard?.writeText(waFallbackText)
                    setMessage('Teks WhatsApp disalin ke clipboard.')
                  }}
                >
                  Salin Teks
                </button>
                <a
                  className="primary mw-wa-link"
                  href={`https://wa.me/?text=${encodeURIComponent(waFallbackText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Buka WhatsApp
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
