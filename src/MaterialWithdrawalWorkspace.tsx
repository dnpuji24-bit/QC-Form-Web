/**
 * Halaman "Pengambilan Material" (Data UnM › Pengambilan Material).
 * - Format 19 kolom mengikuti Template_Pengambilan_Barang.ods.
 * - Multi-material batch input dalam satu Nomor WO / No. Yonyou Req F1 (tersimpan sebagai baris per material).
 * - Pemakaian Material, Luas Hasil, dan PIC ditarik otomatis 100% dari Rekap BKM (Actual Plan: `daily_reports` dengan `sourceOrigin === 'BKM'`)
 *   dengan prioritas Nomor WO + PID + Material (lintas tanggal/shift), fallback WO + Material / Tanggal + Lokasi + Material.
 * - Kekurangan Request = max(0, Qty Request - Qty Diambil).
 * - Return = Qty Diambil - Pemakaian Material (signed; angka minus tetap ditampilkan).
 * - Lokasi diambil dari Master Paddock, tetapi mendukung ketik manual (otomatis ditandai Luar Paddock).
 * - Hak akses dikendalikan per peran melalui izin `data_material_withdrawal`.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { collection, query, where, type QueryConstraint } from 'firebase/firestore'
import { canEditAccess } from './accessControl'
import { firestoreDb } from './firebase'
import { loadCollectionOfflineAware } from './firestoreOfflineRead'
import { getCachedMasterCollection } from './masterDataCache'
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
  buildNextSheetRow,
  calculateWithdrawalSummary,
  cleanText,
  computeWithdrawalRow,
  expandWithdrawalBatchInput,
  fillDownSheetColumn,
  formatQty,
  formatWithdrawalWhatsappText,
  MATERIAL_WITHDRAWAL_STATUSES,
  normalizeKeyText,
  normalizeWithdrawalStatus,
  reconcileWithdrawalWithBkm,
  resolveWithdrawalLocation,
  roundQty,
  toFiniteNumber,
  toSchemaExchangeRow,
  type ComputedMaterialWithdrawalRow,
  type MaterialWithdrawalDoc,
  type MaterialWithdrawalStatus,
  type SheetStickyFlags,
  type WithdrawalBatchHeaderInput,
  type WithdrawalBatchItemInput,
} from './materialWithdrawalModel.mjs'
import type { OfflineFreshnessInfo } from './offlineCacheAndQueue.mjs'
import type { User } from './types'
import { witToday } from './witTime.mjs'
import {
  getDefaultWithdrawalPeriod,
  resolveMonthlyPlanKeysForWithdrawal,
  resolveWithdrawalPeriodRange,
} from './materialWithdrawalPeriod.mjs'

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

function makeBlankItem(defaultStatus: MaterialWithdrawalStatus = 'Belum', defaultDate = witToday()): WithdrawalBatchItemInput {
  return {
    tanggal: defaultDate,
    noYonyouReqF1: '',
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
  const [bkmActualRecords, setBkmActualRecords] = useState<Array<Record<string, unknown>>>([])
  const [masterMaterials, setMasterMaterials] = useState<MasterMaterialOption[]>([])
  const [masterActivities, setMasterActivities] = useState<MasterActivityOption[]>([])
  const [masterPaddocks, setMasterPaddocks] = useState<string[]>([])
  const [monthlyPlans, setMonthlyPlans] = useState<MonthlyPlanWoOption[]>([])

  // Period (server-side read scope) & filters
  const todayWit = witToday()
  const defaultPeriod = useMemo(() => getDefaultWithdrawalPeriod(todayWit), [todayWit])
  const [periodYear, setPeriodYear] = useState<string>(() => getDefaultWithdrawalPeriod(witToday()).year)
  const [periodMonth, setPeriodMonth] = useState<string>(() => getDefaultWithdrawalPeriod(witToday()).month)
  const periodRange = useMemo(
    () => resolveWithdrawalPeriodRange({ year: periodYear, month: periodMonth }),
    [periodYear, periodMonth],
  )
  const isCurrentPeriod = periodYear === defaultPeriod.year && periodMonth === defaultPeriod.month
  const isAllPeriod = periodYear === 'ALL' || periodMonth === 'ALL'
  const activeMonthInputValue = !isAllPeriod
    ? `${periodYear}-${periodMonth}`
    : `${defaultPeriod.year}-${defaultPeriod.month}`
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 200)
  const [statusFilter, setStatusFilter] = useState<'ALL' | MaterialWithdrawalStatus>('ALL')
  const [materialFilter, setMaterialFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const hasActiveFilter = Boolean(search.trim() || statusFilter !== 'ALL' || materialFilter || dateFrom || dateTo)

  // Excel-style multi-row form state
  const [editingRowId, setEditingRowId] = useState('')
  const [headerForm, setHeaderForm] = useState<WithdrawalBatchHeaderInput>(() => makeBlankHeader())
  const [itemRows, setItemRows] = useState<WithdrawalBatchItemInput[]>(() => [makeBlankItem()])
  const [quickDate, setQuickDate] = useState(() => witToday())
  const [quickYonyou, setQuickYonyou] = useState('')
  const [quickWo, setQuickWo] = useState('')
  const [quickMaterial, setQuickMaterial] = useState('')
  const [stickyFlags, setStickyFlags] = useState<SheetStickyFlags>({
    tanggal: true,
    noYonyouReqF1: true,
    nomorWo: false,
    namaMaterial: false,
  })

  // Detail & WA fallback modal states
  const [bkmModalRow, setBkmModalRow] = useState<ComputedMaterialWithdrawalRow | null>(null)
  const [waFallbackText, setWaFallbackText] = useState('')
  const [formInfoOpen, setFormInfoOpen] = useState(false)

  // Direct Template (.ods/.xlsx) import state
  const templateFileRef = useRef<HTMLInputElement>(null)
  const loadedPlanMonthsKeyRef = useRef('')
  const [templateImportResult, setTemplateImportResult] = useState<WithdrawalImportParseResult | null>(null)
  const [templateImportName, setTemplateImportName] = useState('')

  const formPlanMonthsKey = useMemo(
    () => resolveMonthlyPlanKeysForWithdrawal({ year: periodYear, month: periodMonth }, todayWit, [quickDate.slice(0, 7)]).join(','),
    [periodYear, periodMonth, todayWit, quickDate],
  )

  async function loadAll(statusNote = '', overridePeriod?: { year: string; month: string }) {
    setLoading(true)
    setError('')
    try {
      const db = firestoreDb
      const targetRange = resolveWithdrawalPeriodRange(overridePeriod ?? { year: periodYear, month: periodMonth })
      const bkmConstraints: QueryConstraint[] = [where('sourceOrigin', '==', 'BKM')]
      if (targetRange.bkmFromDate) bkmConstraints.push(where('date', '>=', targetRange.bkmFromDate))
      if (targetRange.bkmToDate) bkmConstraints.push(where('date', '<=', targetRange.bkmToDate))
      const [withdrawalRes, bkmRes, matRes, actRes, padRes] = await Promise.all([
        loadMaterialWithdrawalsWithMeta({
          fromDate: targetRange.fromDate,
          toDate: targetRange.toDate,
          cacheKeySuffix: targetRange.cacheKeySuffix,
        }),
        db
          ? loadCollectionOfflineAware<Record<string, unknown>>(
              query(collection(db, 'daily_reports'), ...bkmConstraints),
              `mw_bkm_actual_records_v1:${targetRange.cacheKeySuffix}`,
              (id, raw) => ({ ...raw, id }),
            )
          : Promise.resolve({ items: [] as Array<Record<string, unknown>> }),
        db
          ? getCachedMasterCollection('master_materials', { db }).then(docs => ({
              items: docs.map(d => {
                const raw = d.data
                return {
                  id: d.id,
                  materialName: cleanText(raw.materialName || raw.material || raw.name),
                  unit: cleanText(raw.unit || raw.uom),
                  category: cleanText(raw.category),
                  active: raw.active !== false,
                }
              }),
            }))
          : Promise.resolve({ items: [] as MasterMaterialOption[] }),
        db
          ? getCachedMasterCollection('master_activities', { db }).then(docs => ({
              items: docs.map(d => {
                const raw = d.data
                const activity = cleanText(raw.activity)
                const description = cleanText(raw.description)
                return {
                  id: d.id,
                  activity,
                  description,
                  label: description && description.toLowerCase() !== activity.toLowerCase()
                    ? `${activity} — ${description}`
                    : activity || description,
                  active: raw.active !== false,
                }
              }),
            }))
          : Promise.resolve({ items: [] as MasterActivityOption[] }),
        db
          ? getCachedMasterCollection('master_paddocks', { db }).then(docs => ({
              items: docs.map(d => cleanText(d.data.pid || d.data.paddock || d.id)).filter(Boolean),
            }))
          : Promise.resolve({ items: [] as string[] }),
      ])

      setWithdrawals(withdrawalRes.items)
      setFreshness(withdrawalRes.freshness)
      setBkmActualRecords(bkmRes.items)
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
      if (statusNote) setMessage(statusNote)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Pengambilan Material.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
  }, [periodYear, periodMonth])

  useEffect(() => {
    if (tab !== 'form' || !firestoreDb || !formPlanMonthsKey) return
    if (loadedPlanMonthsKeyRef.current === formPlanMonthsKey) return
    const db = firestoreDb
    const monthKeys = formPlanMonthsKey.split(',').filter(Boolean)
    if (!monthKeys.length) return
    let cancelled = false
    void loadCollectionOfflineAware<MonthlyPlanWoOption>(
      query(collection(db, 'monthly_plans'), where('monthKey', 'in', monthKeys)),
      `mw_monthly_plans_v2:${formPlanMonthsKey}`,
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
      .then(res => {
        if (cancelled) return
        loadedPlanMonthsKeyRef.current = formPlanMonthsKey
        setMonthlyPlans(
          res.items
            .filter(p => p.woNumber)
            .sort((a, b) => b.monthKey.localeCompare(a.monthKey) || a.woNumber.localeCompare(b.woNumber)),
        )
      })
      .catch(() => {
        // Keep manual WO / Paddock input usable even if Monthly Plan suggestions fail
      })
    return () => { cancelled = true }
  }, [tab, formPlanMonthsKey])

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

  // Reconcile every withdrawal row live against Rekap BKM actual records (WO + PID + Material)
  const computedRows = useMemo<ComputedMaterialWithdrawalRow[]>(() => {
    return withdrawals.map(row => computeWithdrawalRow(row, bkmActualRecords))
  }, [withdrawals, bkmActualRecords])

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
        // 1 WO covers multiple PIDs: auto-fill Aktivitas, user selects PID via smart-search dropdown or types manually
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

  function handleRowLocationChange(index: number, rawLokasi: string) {
    setItemRows(prev => prev.map((row, i) => {
      if (i !== index) return row
      const next: WithdrawalBatchItemInput = { ...row, lokasi: rawLokasi }
      const matches = monthlyPlansByWo.get(normalizeKeyText(row.nomorWo)) || []
      const hit = matches.find(mp => normalizeKeyText(mp.pid) === normalizeKeyText(rawLokasi))
      if (hit) {
        next.aktivitas = hit.activity || hit.description || row.aktivitas
        if (hit.targetAreaHa > 0) next.luasPlan = hit.targetAreaHa
      }
      return next
    }))
  }

  function cloneRowForOtherPid(index: number) {
    const src = itemRows[index]
    if (!src) return
    const clone: WithdrawalBatchItemInput = {
      tanggal: src.tanggal || quickDate || headerForm.tanggal,
      noYonyouReqF1: src.noYonyouReqF1 || '',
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
      tanggal: src.tanggal || quickDate || headerForm.tanggal,
      noYonyouReqF1: src.noYonyouReqF1 || '',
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

  function addMultipleRows(count = 1) {
    setItemRows(prev => {
      const next = [...prev]
      const fallbackDate = quickDate || headerForm.tanggal || witToday()
      const fallbackStatus = normalizeWithdrawalStatus(headerForm.status)
      for (let i = 0; i < count; i++) {
        const last = next[next.length - 1]
        const seed = buildNextSheetRow(last, stickyFlags, fallbackDate, fallbackStatus)
        if (!seed.noYonyouReqF1 && stickyFlags.noYonyouReqF1 && quickYonyou) seed.noYonyouReqF1 = quickYonyou
        if (!seed.nomorWo && stickyFlags.nomorWo && quickWo) seed.nomorWo = quickWo
        if (!seed.namaMaterial && stickyFlags.namaMaterial && quickMaterial) {
          const hit = materialByNormName.get(normalizeKeyText(quickMaterial))
          seed.namaMaterial = hit?.materialName || quickMaterial
          seed.materialId = hit?.id || ''
          seed.uom = hit?.unit || ''
        }
        next.push(seed)
      }
      return next
    })
  }

  function addItemRow() {
    addMultipleRows(1)
  }

  function applyQuickFieldToAll(field: 'tanggal' | 'noYonyouReqF1' | 'nomorWo' | 'namaMaterial', rawValue: string) {
    const val = cleanText(rawValue)
    if (!val) return
    if (field === 'tanggal') {
      setHeaderForm(prev => ({ ...prev, tanggal: val }))
      setItemRows(prev => fillDownSheetColumn(prev, 'tanggal', { value: val }))
      return
    }
    if (field === 'noYonyouReqF1') {
      setHeaderForm(prev => ({ ...prev, noYonyouReqF1: val }))
      setItemRows(prev => fillDownSheetColumn(prev, 'noYonyouReqF1', { value: val }))
      return
    }
    if (field === 'namaMaterial') {
      const hit = materialByNormName.get(normalizeKeyText(val))
      setItemRows(prev => fillDownSheetColumn(prev, 'namaMaterial', {
        value: hit?.materialName || val,
        uom: hit?.unit || '',
        materialId: hit?.id || '',
      }))
      return
    }
    if (field === 'nomorWo') {
      const matches = monthlyPlansByWo.get(normalizeKeyText(val)) || []
      setItemRows(prev => prev.map(row => {
        const next: WithdrawalBatchItemInput = { ...row, nomorWo: val }
        if (matches.length === 1) {
          const mp = matches[0]
          next.aktivitas = mp.activity || mp.description || row.aktivitas
          if (!cleanText(row.lokasi)) next.lokasi = mp.pid
          if ((row.luasPlan === '' || Number(row.luasPlan) === 0) && mp.targetAreaHa > 0) next.luasPlan = mp.targetAreaHa
        } else if (matches.length > 1) {
          const firstAct = matches[0].activity || matches[0].description
          if (firstAct && !cleanText(row.aktivitas)) next.aktivitas = firstAct
        }
        return next
      }))
    }
  }

  function expandQuickWoAllPids() {
    const wo = cleanText(quickWo)
    if (!wo) return
    const matches = monthlyPlansByWo.get(normalizeKeyText(wo)) || []
    if (!matches.length) return
    const matHit = quickMaterial ? materialByNormName.get(normalizeKeyText(quickMaterial)) : undefined
    const dateVal = quickDate || headerForm.tanggal || witToday()
    const yonyouVal = cleanText(quickYonyou) || headerForm.noYonyouReqF1
    const generated: WithdrawalBatchItemInput[] = matches.map(mp => ({
      tanggal: dateVal,
      noYonyouReqF1: yonyouVal,
      nomorWo: wo,
      lokasi: mp.pid,
      aktivitas: mp.activity || mp.description || '',
      luasPlan: mp.targetAreaHa > 0 ? mp.targetAreaHa : '',
      namaMaterial: matHit?.materialName || cleanText(quickMaterial),
      materialId: matHit?.id || '',
      kemasan: '',
      uom: matHit?.unit || '',
      qtyRequest: '',
      qtyDiambil: '',
      status: normalizeWithdrawalStatus(headerForm.status),
      keterangan: '',
    }))
    setItemRows(prev => {
      const isSingleEmpty = prev.length === 1 && !cleanText(prev[0].namaMaterial) && !cleanText(prev[0].nomorWo) && !cleanText(prev[0].lokasi)
      return isSingleEmpty ? generated : [...prev, ...generated]
    })
  }

  function handleFillDownColumn(field: 'tanggal' | 'noYonyouReqF1' | 'nomorWo' | 'namaMaterial') {
    setItemRows(prev => {
      const filled = fillDownSheetColumn(prev, field)
      if (field === 'nomorWo') {
        return filled.map((row, idx) => {
          if (row.nomorWo === prev[idx]?.nomorWo) return row
          const matches = monthlyPlansByWo.get(normalizeKeyText(row.nomorWo)) || []
          if (matches.length >= 1 && !cleanText(row.aktivitas)) {
            return { ...row, aktivitas: matches[0].activity || matches[0].description || row.aktivitas }
          }
          return row
        })
      }
      return filled
    })
  }

  function handleCellKeyDown(
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    idx: number,
    field: keyof WithdrawalBatchItemInput,
  ) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      if (idx <= 0) return
      const above = itemRows[idx - 1]
      if (!above) return
      if (field === 'nomorWo') {
        handleRowWoChange(idx, String(above.nomorWo || ''))
        return
      }
      if (field === 'namaMaterial') {
        updateItemRow(idx, {
          namaMaterial: String(above.namaMaterial || ''),
          materialId: above.materialId || '',
          uom: above.uom || '',
        })
        return
      }
      updateItemRow(idx, { [field]: above[field] } as Partial<WithdrawalBatchItemInput>)
    }
  }

  function removeItemRow(index: number) {
    setItemRows(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)))
  }

  function resetForm(switchToList = false) {
    const today = witToday()
    setEditingRowId('')
    setHeaderForm(makeBlankHeader())
    setQuickDate(today)
    setQuickYonyou('')
    setQuickWo('')
    setQuickMaterial('')
    setItemRows([makeBlankItem('Belum', today)])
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
    setQuickDate(row.tanggal || witToday())
    setQuickYonyou(row.noYonyouReqF1 || '')
    setQuickWo(row.nomorWo || '')
    setQuickMaterial(row.namaMaterial || '')
    setItemRows([
      {
        id: row.id,
        tanggal: row.tanggal || witToday(),
        noYonyouReqF1: row.noYonyouReqF1 || '',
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
      const firstSavedDate = expanded.docs[0]?.tanggal || ''
      resetForm(true)
      const outsideCurrent = Boolean(
        firstSavedDate
        && /^\d{4}-\d{2}-\d{2}$/.test(firstSavedDate)
        && ((periodRange.fromDate && firstSavedDate < periodRange.fromDate)
          || (periodRange.toDate && firstSavedDate > periodRange.toDate)),
      )
      if (outsideCurrent) {
        const nextPeriod = getDefaultWithdrawalPeriod(firstSavedDate)
        setPeriodYear(nextPeriod.year)
        setPeriodMonth(nextPeriod.month)
        setDateFrom('')
        setDateTo('')
        setMessage(`${note} Periode dialihkan ke ${resolveWithdrawalPeriodRange(nextPeriod).label}.`)
      } else {
        await loadAll(note)
      }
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
      ? `${dateFrom || periodRange.fromDate || 'Awal'} s.d. ${dateTo || periodRange.toDate || 'Sekarang'}`
      : periodRange.label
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
          <h2>Pengambilan Material &amp; Pemakaian BKM</h2>
          <p className="muted">
            Catat permintaan &amp; pengambilan material (multi-material per WO / Yonyou Req F1).
            Pemakaian aktual, Luas Hasil, dan PIC ditarik otomatis dari Rekap BKM (Actual Plan).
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
              <span>Pemakaian BKM</span>
              <strong>{formatQty(summary.totalPemakaian)}</strong>
              <small>Luas Hasil BKM: {formatQty(summary.totalLuasHasil)} Ha</small>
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
            <div className="mw-period-bar" role="region" aria-label="Filter Periode Bulan dan Tahun Pengambilan Material">
              <div className="mw-period-controls">
                <label className="mw-period-field mw-period-calendar-field">
                  <span>Periode (Bulan &amp; Tahun)</span>
                  <input
                    type="month"
                    className={'mw-period-month-input' + (!isAllPeriod ? ' is-active' : '')}
                    aria-label="Filter Periode Bulan dan Tahun"
                    value={activeMonthInputValue}
                    onChange={e => {
                      const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(e.target.value.trim())
                      if (!match) return
                      setPeriodYear(match[1])
                      setPeriodMonth(match[2])
                      setDateFrom('')
                      setDateTo('')
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="mw-period-today-btn"
                  disabled={isCurrentPeriod}
                  onClick={() => {
                    setPeriodYear(defaultPeriod.year)
                    setPeriodMonth(defaultPeriod.month)
                    setDateFrom('')
                    setDateTo('')
                  }}
                >
                  Bulan Ini
                </button>
                <button
                  type="button"
                  className={'mw-period-all-btn' + (isAllPeriod ? ' is-active' : '')}
                  aria-pressed={isAllPeriod}
                  onClick={() => {
                    if (isAllPeriod) {
                      setPeriodYear(defaultPeriod.year)
                      setPeriodMonth(defaultPeriod.month)
                    } else {
                      setPeriodYear('ALL')
                      setPeriodMonth('ALL')
                    }
                    setDateFrom('')
                    setDateTo('')
                  }}
                >
                  Semua Periode
                </button>
              </div>
              <div className="mw-period-meta">
                <span className="mw-period-badge">Periode: {periodRange.label}</span>
                <small>{!isAllPeriod ? 'hemat kuota baca' : 'seluruh riwayat'}</small>
              </div>
            </div>

            <div className="mw-filter-grid">
              <div className="mw-filter-row-primary">
                <label className="mw-filter-search-field">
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
                  <input
                    type="date"
                    min={periodRange.fromDate || undefined}
                    max={periodRange.toDate || undefined}
                    value={dateFrom}
                    onChange={e => setDateFrom(e.target.value)}
                  />
                </label>
                <label>
                  <span>Sampai Tanggal</span>
                  <input
                    type="date"
                    min={periodRange.fromDate || undefined}
                    max={periodRange.toDate || undefined}
                    value={dateTo}
                    onChange={e => setDateTo(e.target.value)}
                  />
                </label>
              </div>

              <div className="mw-filter-row-secondary">
                <div className="mw-filter-secondary-fields">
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
                  <button
                    type="button"
                    className={'mw-reset-icon-btn ux-bounce-glass' + (hasActiveFilter ? ' is-active' : '')}
                    aria-label="Reset Filter"
                    title="Reset Filter"
                    onClick={() => {
                      setSearch('')
                      setStatusFilter('ALL')
                      setMaterialFilter('')
                      setDateFrom('')
                      setDateTo('')
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                      <path d="M3 3v5h5" />
                    </svg>
                  </button>
                </div>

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
          </div>

          {/* 19-Column Table matching Template_Pengambilan_Barang.ods */}
          <div className="panel mw-table-panel">
            <div className="section-head">
              <div>
                <h3>Tabel Pengambilan Material (19 Kolom Templat)</h3>
                <p className="muted">
                  Tautan Rekap BKM aktif (<strong>Nomor WO + PID + Material</strong>, fallback WO + Material / Tanggal + Lokasi + Material).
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
                              className={`mw-qc-chip${row.bkmLink.matchedBkmCount > 0 ? ' has-match' : ''}`}
                              onClick={() => setBkmModalRow(row)}
                              title="Lihat rincian sumber Rekap BKM"
                            >
                              {row.bkmLink.matchedBkmCount > 0 ? `${row.bkmLink.matchedBkmCount} BKM` : '0 BKM'}
                            </button>
                          </div>
                        </td>
                        <td className="num">{row.luasHasil ? `${formatQty(row.luasHasil)} Ha` : '0'}</td>
                        <td className="nowrap">
                          <div className="row-actions">
                            <button type="button" onClick={() => setBkmModalRow(row)}>BKM</button>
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

      {/* ==================== TAB 2: INPUT / EDIT BERGAYA EXCEL (SPREADSHEET GRID) ==================== */}
      {tab === 'form' && (
        <div className="panel mw-form-panel">
          {!canEdit ? (
            <div className="alert">
              Peran Anda saat ini memiliki akses <strong>Lihat Saja</strong> untuk Pengambilan Material. Hubungi Owner jika membutuhkan izin edit.
            </div>
          ) : (
            <form onSubmit={e => void handleSubmitBatch(e)} className="mw-form">
              <div className="section-head">
                <div className="mw-form-title-row">
                  <h3>
                    {editingRowId
                      ? 'Perbarui Data Pengambilan Material'
                      : 'Formulir Pengambilan Material'}
                  </h3>
                  <div
                    className={`ua-info-wrap${formInfoOpen ? ' is-open' : ''}`}
                    onMouseLeave={() => setFormInfoOpen(false)}
                  >
                    <button
                      type="button"
                      className="ua-info-btn ux-bounce-glass"
                      aria-label="Informasi cara input Pengambilan Material"
                      aria-expanded={formInfoOpen}
                      onClick={() => setFormInfoOpen(open => !open)}
                    >
                      i
                    </button>
                    <div className="ua-info-popover" role="tooltip">
                      <strong>
                        {editingRowId
                          ? 'Sunting Baris Pengambilan'
                          : 'Input Bergaya Excel · Banyak WO, PID & Material'}
                      </strong>
                      <div style={{ marginTop: 4 }}>
                        Dalam satu tanggal &amp; satu No. Yonyou Req F1, Anda dapat menginput banyak baris dengan{' '}
                        <strong>banyak Nomor WO, banyak PID/Lokasi, dan banyak Material</strong> sekaligus.
                        Satu Nomor WO juga dapat dipecah ke banyak PID.
                      </div>
                      <div style={{ marginTop: 6 }}>
                        <strong>Tips cepat:</strong> gunakan bar <em>Isi Cepat</em> di atas tabel, klik tombol{' '}
                        <code>↓</code> pada header kolom untuk menyamakan nilai ke bawah, aktifkan centang{' '}
                        <em>Auto-salin</em> saat tambah baris, atau tekan <code>Ctrl+D</code> di sel mana pun untuk menyalin dari baris tepat di atasnya.
                      </div>
                    </div>
                  </div>
                </div>
                {editingRowId && (
                  <button type="button" className="secondary" onClick={() => resetForm(true)}>
                    Batal Edit
                  </button>
                )}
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

              {/* Quick-Fill Ribbon: Effortless Same-Value Entry for Tanggal, No. Yonyou, No. WO, Material */}
              <div className="mw-quickfill-bar">
                <div className="mw-quickfill-grid">
                  <div className="mw-quickfill-item">
                    <label>
                      <span>Tanggal Sama</span>
                      <div className="mw-quickfill-input-row">
                        <input
                          type="date"
                          value={quickDate}
                          onChange={e => setQuickDate(e.target.value)}
                        />
                        <button
                          type="button"
                          className="secondary mw-qf-btn"
                          title="Terapkan tanggal ini ke semua baris"
                          onClick={() => applyQuickFieldToAll('tanggal', quickDate)}
                        >
                          Samakan ↓
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="mw-quickfill-item">
                    <label>
                      <span>No. Yonyou Req F1 Sama</span>
                      <div className="mw-quickfill-input-row">
                        <input
                          type="text"
                          placeholder="F1-2026-0012"
                          value={quickYonyou}
                          onChange={e => setQuickYonyou(e.target.value)}
                        />
                        <button
                          type="button"
                          className="secondary mw-qf-btn"
                          disabled={!cleanText(quickYonyou)}
                          title="Terapkan No. Yonyou ini ke semua baris"
                          onClick={() => applyQuickFieldToAll('noYonyouReqF1', quickYonyou)}
                        >
                          Samakan ↓
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="mw-quickfill-item">
                    <label>
                      <span>Nomor WO Sama</span>
                      <div className="mw-quickfill-input-row">
                        <input
                          type="text"
                          list="mw-wo-list"
                          placeholder="Pilih Nomor WO…"
                          value={quickWo}
                          onChange={e => setQuickWo(e.target.value)}
                        />
                        <button
                          type="button"
                          className="secondary mw-qf-btn"
                          disabled={!cleanText(quickWo)}
                          title="Terapkan Nomor WO ini ke semua baris"
                          onClick={() => applyQuickFieldToAll('nomorWo', quickWo)}
                        >
                          Samakan ↓
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="mw-quickfill-item">
                    <label>
                      <span>Nama Material Sama</span>
                      <div className="mw-quickfill-input-row">
                        <input
                          type="text"
                          list="mw-material-list"
                          placeholder="Pilih Material…"
                          value={quickMaterial}
                          onChange={e => setQuickMaterial(e.target.value)}
                        />
                        <button
                          type="button"
                          className="secondary mw-qf-btn"
                          disabled={!cleanText(quickMaterial)}
                          title="Terapkan Nama Material & UoM ke semua baris"
                          onClick={() => applyQuickFieldToAll('namaMaterial', quickMaterial)}
                        >
                          Samakan ↓
                        </button>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Auto-Copy Sticky Checkboxes + Quick Multi-PID Expand */}
                <div className="mw-sticky-bar">
                  <div className="mw-sticky-group" role="group" aria-label="Auto-salin saat tambah baris">
                    <span className="mw-sticky-label">Auto-salin saat tambah baris:</span>
                    <label className={`mw-sticky-chip${stickyFlags.tanggal ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(stickyFlags.tanggal)}
                        onChange={e => setStickyFlags(prev => ({ ...prev, tanggal: e.target.checked }))}
                      />
                      <span>Tanggal</span>
                    </label>
                    <label className={`mw-sticky-chip${stickyFlags.noYonyouReqF1 ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(stickyFlags.noYonyouReqF1)}
                        onChange={e => setStickyFlags(prev => ({ ...prev, noYonyouReqF1: e.target.checked }))}
                      />
                      <span>No. Yonyou</span>
                    </label>
                    <label className={`mw-sticky-chip${stickyFlags.nomorWo ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(stickyFlags.nomorWo)}
                        onChange={e => setStickyFlags(prev => ({ ...prev, nomorWo: e.target.checked }))}
                      />
                      <span>No. WO</span>
                    </label>
                    <label className={`mw-sticky-chip${stickyFlags.namaMaterial ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(stickyFlags.namaMaterial)}
                        onChange={e => setStickyFlags(prev => ({ ...prev, namaMaterial: e.target.checked }))}
                      />
                      <span>Nama Material</span>
                    </label>
                  </div>

                  <div className="mw-sticky-actions">
                    {(monthlyPlansByWo.get(normalizeKeyText(quickWo))?.length || 0) > 1 && (
                      <button
                        type="button"
                        className="mw-pid-chip is-expand-all"
                        onClick={expandQuickWoAllPids}
                      >
                        + Buat baris semua PID ({monthlyPlansByWo.get(normalizeKeyText(quickWo))?.length}) WO {quickWo}
                      </button>
                    )}
                    <button type="button" className="secondary mw-btn-sm" onClick={() => addMultipleRows(1)}>
                      +1 Baris
                    </button>
                    <button type="button" className="secondary mw-btn-sm" onClick={() => addMultipleRows(5)}>
                      +5 Baris
                    </button>
                  </div>
                </div>
              </div>

              {/* Excel-Style Spreadsheet Input Table */}
              <div className="mw-sheet-wrap">
                <table className="mw-sheet-table">
                  <thead>
                    <tr>
                      <th className="mw-col-idx">#</th>
                      <th className="mw-col-date">
                        <div className="mw-th-fill">
                          <span>TANGGAL *</span>
                          <button
                            type="button"
                            className="mw-th-fill-btn"
                            title="Samakan Tanggal dari baris di atas (Fill Down)"
                            onClick={() => handleFillDownColumn('tanggal')}
                          >
                            ↓
                          </button>
                        </div>
                      </th>
                      <th className="mw-col-yonyou">
                        <div className="mw-th-fill">
                          <span>NO. YONYOU F1</span>
                          <button
                            type="button"
                            className="mw-th-fill-btn"
                            title="Samakan No. Yonyou Req F1 dari baris di atas (Fill Down)"
                            onClick={() => handleFillDownColumn('noYonyouReqF1')}
                          >
                            ↓
                          </button>
                        </div>
                      </th>
                      <th className="mw-col-wo">
                        <div className="mw-th-fill">
                          <span>NOMOR WO</span>
                          <button
                            type="button"
                            className="mw-th-fill-btn"
                            title="Samakan Nomor WO dari baris di atas (Fill Down)"
                            onClick={() => handleFillDownColumn('nomorWo')}
                          >
                            ↓
                          </button>
                        </div>
                      </th>
                      <th className="mw-col-loc">LOKASI (PID / Manual)</th>
                      <th className="mw-col-act">AKTIVITAS</th>
                      <th className="mw-col-num">LUAS PLAN</th>
                      <th className="mw-col-mat">
                        <div className="mw-th-fill">
                          <span>NAMA MATERIAL *</span>
                          <button
                            type="button"
                            className="mw-th-fill-btn"
                            title="Samakan Nama Material & UoM dari baris di atas (Fill Down)"
                            onClick={() => handleFillDownColumn('namaMaterial')}
                          >
                            ↓
                          </button>
                        </div>
                      </th>
                      <th className="mw-col-uom">UOM</th>
                      <th className="mw-col-pack">KEMASAN</th>
                      <th className="mw-col-num">QTY REQ *</th>
                      <th className="mw-col-num">QTY DIAMBIL</th>
                      <th className="mw-col-ro num">KURANG</th>
                      <th className="mw-col-ro num">PAKAI BKM</th>
                      <th className="mw-col-ro num">RETURN</th>
                      <th className="mw-col-ro num">LUAS HASIL</th>
                      <th className="mw-col-ro">PIC BKM</th>
                      <th className="mw-col-status">STATUS</th>
                      <th className="mw-col-note">KETERANGAN</th>
                      <th className="mw-col-act-btns">AKSI</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itemRows.map((item, idx) => {
                      const rowDate = item.tanggal || quickDate || headerForm.tanggal
                      const rowLocInfo = resolveWithdrawalLocation(item.lokasi, masterPaddocks)
                      const woMatches = monthlyPlansByWo.get(normalizeKeyText(item.nomorWo)) || []
                      const rowPidListId = woMatches.length > 0 ? `mw-wo-pids-${idx}` : 'mw-paddock-list'
                      const qtyReq = Math.max(0, toFiniteNumber(item.qtyRequest, 0))
                      const qtyTak = Math.max(0, toFiniteNumber(item.qtyDiambil, 0))
                      const kekurangan = calculateKekuranganRequest(qtyReq, qtyTak)
                      const liveBkm = reconcileWithdrawalWithBkm(
                        {
                          tanggal: rowDate,
                          namaMaterial: item.namaMaterial,
                          nomorWo: item.nomorWo,
                          lokasi: rowLocInfo.lokasi,
                          kodePaddock: rowLocInfo.kodePaddock,
                          luarPaddock: rowLocInfo.luarPaddock,
                        },
                        bkmActualRecords,
                      )
                      const liveReturn = calculateReturnQty(qtyTak, liveBkm.pemakaianMaterial)

                      return (
                          <tr key={item.id || `sheet-${idx}`} className={liveReturn < 0 ? 'mw-row-minus' : undefined}>
                            <td className="mw-cell-idx">{idx + 1}</td>

                            <td className="mw-cell-input">
                              <input
                                type="date"
                                required
                                aria-label={`Baris ${idx + 1} Tanggal`}
                                value={rowDate}
                                onChange={e => updateItemRow(idx, { tanggal: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'tanggal')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                aria-label={`Baris ${idx + 1} No. Yonyou Req F1`}
                                placeholder="F1-…"
                                value={item.noYonyouReqF1 || ''}
                                onChange={e => updateItemRow(idx, { noYonyouReqF1: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'noYonyouReqF1')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                list="mw-wo-list"
                                aria-label={`Baris ${idx + 1} Nomor WO`}
                                placeholder="WO…"
                                value={item.nomorWo}
                                onChange={e => handleRowWoChange(idx, e.target.value)}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'nomorWo')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <div className="mw-cell-loc-wrap">
                                <input
                                  type="text"
                                  list={rowPidListId}
                                  aria-label={`Baris ${idx + 1} Lokasi`}
                                  placeholder="PID / manual…"
                                  value={item.lokasi}
                                  onChange={e => handleRowLocationChange(idx, e.target.value)}
                                  onKeyDown={e => handleCellKeyDown(e, idx, 'lokasi')}
                                />
                                {woMatches.length > 0 && (
                                  <datalist id={rowPidListId}>
                                    {woMatches.map(mp => (
                                      <option
                                        key={mp.id}
                                        value={mp.pid}
                                        label={[
                                          mp.targetAreaHa > 0 ? `${formatQty(mp.targetAreaHa)} Ha` : '',
                                          mp.activity || mp.description,
                                        ].filter(Boolean).join(' · ')}
                                      />
                                    ))}
                                  </datalist>
                                )}
                                {rowLocInfo.luarPaddock && (
                                  <span className="mw-badge-luar" title="Lokasi manual di luar Master Paddock">Luar</span>
                                )}
                              </div>
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                list="mw-activity-list"
                                aria-label={`Baris ${idx + 1} Aktivitas`}
                                placeholder="Aktivitas…"
                                value={item.aktivitas}
                                onChange={e => updateItemRow(idx, { aktivitas: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'aktivitas')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                className="num"
                                aria-label={`Baris ${idx + 1} Luas Plan`}
                                placeholder="0"
                                value={item.luasPlan}
                                onChange={e => updateItemRow(idx, { luasPlan: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'luasPlan')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                list="mw-material-list"
                                required
                                aria-label={`Baris ${idx + 1} Nama Material`}
                                placeholder="Pilih bahan…"
                                value={item.namaMaterial}
                                onChange={e => updateItemRow(idx, { namaMaterial: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'namaMaterial')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                aria-label={`Baris ${idx + 1} UoM`}
                                placeholder="Auto"
                                value={item.uom}
                                onChange={e => updateItemRow(idx, { uom: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'uom')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                aria-label={`Baris ${idx + 1} Kemasan`}
                                placeholder="Jerigen…"
                                value={item.kemasan}
                                onChange={e => updateItemRow(idx, { kemasan: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'kemasan')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="number"
                                step="0.001"
                                min="0"
                                required
                                className="num"
                                aria-label={`Baris ${idx + 1} Qty Request`}
                                placeholder="0"
                                value={item.qtyRequest}
                                onChange={e => updateItemRow(idx, { qtyRequest: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'qtyRequest')}
                              />
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="number"
                                step="0.001"
                                min="0"
                                className="num"
                                aria-label={`Baris ${idx + 1} Qty Diambil`}
                                placeholder="0"
                                value={item.qtyDiambil}
                                onChange={e => updateItemRow(idx, { qtyDiambil: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'qtyDiambil')}
                              />
                            </td>

                            <td className={`mw-cell-ro num${kekurangan > 0 ? ' mw-val-warn' : ''}`}>
                              {formatQty(kekurangan)}
                            </td>

                            <td className="mw-cell-ro num" title={`${liveBkm.matchedBkmCount} baris BKM tertaut`}>
                              {formatQty(liveBkm.pemakaianMaterial)}
                              {liveBkm.matchedBkmCount > 0 && <small className="mw-qc-mini"> ({liveBkm.matchedBkmCount})</small>}
                            </td>

                            <td className={`mw-cell-ro num ${liveReturn < 0 ? 'mw-val-minus' : liveReturn > 0 ? 'mw-val-pos' : ''}`}>
                              <strong>{formatQty(liveReturn)}</strong>
                            </td>

                            <td className="mw-cell-ro num">
                              {liveBkm.luasHasil ? `${formatQty(liveBkm.luasHasil)}` : '0'}
                            </td>

                            <td className="mw-cell-ro">
                              <span className="mw-pic-trunc" title={liveBkm.pic || '-'}>{liveBkm.pic || '—'}</span>
                            </td>

                            <td className="mw-cell-input">
                              <select
                                aria-label={`Baris ${idx + 1} Status`}
                                value={item.status || headerForm.status}
                                onChange={e => updateItemRow(idx, { status: normalizeWithdrawalStatus(e.target.value) })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'status')}
                              >
                                {MATERIAL_WITHDRAWAL_STATUSES.map(st => (
                                  <option key={st} value={st}>{st}</option>
                                ))}
                              </select>
                            </td>

                            <td className="mw-cell-input">
                              <input
                                type="text"
                                aria-label={`Baris ${idx + 1} Keterangan`}
                                placeholder="Catatan…"
                                value={item.keterangan || ''}
                                onChange={e => updateItemRow(idx, { keterangan: e.target.value })}
                                onKeyDown={e => handleCellKeyDown(e, idx, 'keterangan')}
                              />
                            </td>

                            <td className="mw-cell-actions">
                              <button
                                type="button"
                                className="mw-mini-act"
                                title="Duplikat baris ini untuk PID lain pada WO & Material yang sama"
                                onClick={() => cloneRowForOtherPid(idx)}
                              >
                                +PID
                              </button>
                              <button
                                type="button"
                                className="mw-mini-act"
                                title="Duplikat baris ini untuk Material lain pada WO & PID yang sama"
                                onClick={() => cloneRowForOtherMaterial(idx)}
                              >
                                +Mat
                              </button>
                              {itemRows.length > 1 && (
                                <button
                                  type="button"
                                  className="mw-mini-act is-danger"
                                  title="Hapus baris ini"
                                  onClick={() => removeItemRow(idx)}
                                >
                                  ×
                                </button>
                              )}
                            </td>
                          </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Spreadsheet Bottom Footer */}
              <div className="mw-sheet-footer">
                <div className="mw-sheet-footer-left">
                  <button type="button" className="secondary ux-bounce-glass" onClick={addItemRow}>
                    + Tambah Baris
                  </button>
                  <button type="button" className="secondary ux-bounce-glass" onClick={() => addMultipleRows(5)}>
                    +5 Baris
                  </button>
                  <button type="button" className="secondary" disabled={busy} onClick={() => resetForm(false)}>
                    Reset
                  </button>
                </div>
                <div className="mw-sheet-footer-right">
                  <span className="badge">{itemRows.length} baris</span>
                  <button type="submit" className="primary ux-bounce-glass" disabled={busy}>
                    {busy
                      ? 'Menyimpan…'
                      : editingRowId
                        ? 'Simpan Perubahan'
                        : `Simpan ${itemRows.length} Baris`}
                  </button>
                </div>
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
                importHint="Kolom Pemakaian Material, Luas Hasil, dan PIC dihitung otomatis dari Rekap BKM setelah data masuk."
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

      {/* ==================== MODAL DETAIL TAUTAN REKAP BKM ==================== */}
      {bkmModalRow && (
        <div className="report-backdrop" role="dialog" aria-modal="true" aria-label="Detail Sumber Rekap BKM" onClick={() => setBkmModalRow(null)}>
          <div className="report-dialog mw-modal-dialog" onClick={e => e.stopPropagation()}>
            <div className="report-toolbar">
              <div>
                <strong>Sumber Pemakaian dari Rekap BKM</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {bkmModalRow.namaMaterial} ({bkmModalRow.uom || '-'}) · WO {bkmModalRow.nomorWo || '—'} · Lokasi {bkmModalRow.lokasi || '—'}
                </div>
              </div>
              <button type="button" className="report-close-button" onClick={() => setBkmModalRow(null)}>
                Tutup ×
              </button>
            </div>

            <div className="mw-modal-body">
              <div className="mw-live-calc-strip" style={{ marginBottom: 14 }}>
                <div className="mw-calc-chip">
                  <span>Dasar Pencocokan</span>
                  <strong>
                    {bkmModalRow.bkmLink.matchBasis === 'wo_pid'
                      ? 'Nomor WO + PID + Material (Lintas Tanggal/Shift)'
                      : bkmModalRow.bkmLink.matchBasis === 'wo'
                        ? 'Nomor WO + Material (Lintas Tanggal/Shift)'
                        : bkmModalRow.bkmLink.matchBasis === 'date_location'
                          ? 'Tanggal + Lokasi + Material (Fallback)'
                          : 'WO & Lokasi belum diisi'}
                  </strong>
                </div>
                <div className="mw-calc-chip">
                  <span>Qty Diambil</span>
                  <strong>{formatQty(bkmModalRow.qtyDiambil)} {bkmModalRow.uom}</strong>
                </div>
                <div className="mw-calc-chip is-qc">
                  <span>Pemakaian BKM</span>
                  <strong>{formatQty(bkmModalRow.pemakaianMaterial)} {bkmModalRow.uom}</strong>
                </div>
                <div className={`mw-calc-chip${bkmModalRow.returnQty < 0 ? ' is-danger' : ' is-positive'}`}>
                  <span>Return</span>
                  <strong>{formatQty(bkmModalRow.returnQty)} {bkmModalRow.uom}</strong>
                </div>
                <div className="mw-calc-chip">
                  <span>Luas Hasil</span>
                  <strong>{formatQty(bkmModalRow.luasHasil)} Ha</strong>
                </div>
              </div>

              {bkmModalRow.bkmLink.matchedBkmDetails.length === 0 ? (
                <div className="alert">
                  Belum ada data Rekap BKM (Actual Plan) yang cocok dengan material{' '}
                  <strong>{bkmModalRow.namaMaterial}</strong> pada{' '}
                  {bkmModalRow.nomorWo ? `WO ${bkmModalRow.nomorWo}` : `tanggal ${bkmModalRow.tanggal} di ${bkmModalRow.lokasi || '-'}`}.
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Tanggal</th>
                        <th>No BKM</th>
                        <th>Shift</th>
                        <th>WO</th>
                        <th>Paddock</th>
                        <th>Aktivitas</th>
                        <th>PIC</th>
                        <th className="num">Pemakaian</th>
                        <th className="num">Luas Hasil</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bkmModalRow.bkmLink.matchedBkmDetails.map((d, i) => (
                        <tr key={`${d.id}-${i}`}>
                          <td className="nowrap">{d.date}</td>
                          <td className="nowrap">{d.bkmNumber || '-'}</td>
                          <td>{d.shift || '-'}</td>
                          <td>{d.woNumber || '-'}</td>
                          <td>{d.paddock || '-'}</td>
                          <td>{d.activity || '-'}</td>
                          <td>{d.pic || '-'}</td>
                          <td className="num"><strong>{formatQty(d.qtyUsed)}</strong> {bkmModalRow.uom}</td>
                          <td className="num">{formatQty(d.areaHa)} Ha</td>
                          <td>{d.status || 'final'}</td>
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
