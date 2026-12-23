/**
 * Shared domain model for "Pekerjaan Belum Jelas" (PRD Fase 2 & Fase 3).
 * Single source of truth used by both UnclearWorkWorkspace and Beranda pending indicator,
 * sharing the official 1-day WIT overdue rule (`isPlanOverdueWit`) with Calendar Rekap.
 */
import { isPlanOverdueWit, witToday } from './witTime.mjs'
import { resolveActualQuantity } from './bkmActualSync.mjs'

export type UnclearWorkKind =
  | 'overdue_plan'
  | 'cancelled_without_reason'
  | 'actual_without_plan'
  | 'shortfall_without_note'
  | 'large_variance_unreviewed'
  | 'qc_unrecorded_in_plan'
  | 'legacy_missing_source'

export type UnclearWorkSeverity = 'high' | 'medium' | 'low'

export type UnclearWorkMeta = {
  kind: UnclearWorkKind
  label: string
  shortLabel: string
  description: string
  severity: UnclearWorkSeverity
  urgencyOrder: number
}

export const UNCLEAR_WORK_META: Record<UnclearWorkKind, UnclearWorkMeta> = {
  overdue_plan: {
    kind: 'overdue_plan',
    label: 'Rencana terlewat tanpa realisasi',
    shortLabel: 'rencana terlewat',
    description: 'Tanggal rencana sudah lewat 1 hari (00.00 WIT hari berikutnya) tanpa realisasi dan belum dibatalkan.',
    severity: 'high',
    urgencyOrder: 1,
  },
  cancelled_without_reason: {
    kind: 'cancelled_without_reason',
    label: 'Batal tanpa alasan',
    shortLabel: 'batal tanpa alasan',
    description: 'Pekerjaan ditandai batal tetapi belum mencantumkan alasan pembatalan.',
    severity: 'high',
    urgencyOrder: 2,
  },
  actual_without_plan: {
    kind: 'actual_without_plan',
    label: 'Realisasi tanpa rencana',
    shortLabel: 'realisasi tanpa rencana',
    description: 'Realisasi harian berdiri sendiri tanpa tautan Daily Plan dan belum diberi keterangan kerja di luar rencana.',
    severity: 'medium',
    urgencyOrder: 3,
  },
  shortfall_without_note: {
    kind: 'shortfall_without_note',
    label: 'Realisasi < rencana tanpa keterangan',
    shortLabel: 'realisasi kurang',
    description: 'Luas realisasi lebih kecil dari rencana harian tanpa catatan penyebab.',
    severity: 'medium',
    urgencyOrder: 4,
  },
  large_variance_unreviewed: {
    kind: 'large_variance_unreviewed',
    label: 'Selisih besar belum diperiksa',
    shortLabel: 'selisih besar',
    description: 'Selisih rencana vs realisasi ≥ 20% atau ≥ 2 Ha dan belum ditandai sudah diperiksa.',
    severity: 'medium',
    urgencyOrder: 5,
  },
  qc_unrecorded_in_plan: {
    kind: 'qc_unrecorded_in_plan',
    label: 'QC tak tercatat di rencana/realisasi',
    shortLabel: 'QC tak tercatat',
    description: 'Rekaman QC final tidak ditemukan pasangannya di Daily Plan maupun Actual Plan.',
    severity: 'medium',
    urgencyOrder: 6,
  },
  legacy_missing_source: {
    kind: 'legacy_missing_source',
    label: 'Baris lama sumber data kosong',
    shortLabel: 'sumber kosong',
    description: 'Baris lama belum memiliki penanda sumber (WO / Monthly Plan / jenis sumber).',
    severity: 'low',
    urgencyOrder: 7,
  },
}

export const ALL_UNCLEAR_KINDS: UnclearWorkKind[] = [
  'overdue_plan',
  'cancelled_without_reason',
  'actual_without_plan',
  'shortfall_without_note',
  'large_variance_unreviewed',
  'qc_unrecorded_in_plan',
  'legacy_missing_source',
]

export type UnclearWorkItem = {
  id: string
  kind: UnclearWorkKind
  label: string
  severity: UnclearWorkSeverity
  entityType: 'daily_plan' | 'daily_report' | 'qc_record'
  entityId: string
  workGroupId: string
  date: string
  pid: string
  activity: string
  planAreaHa: number
  actualAreaHa: number
  varianceHa: number
  responsible: string
  summary: string
  existingNote: string
  sourceStatus: string
}

export type UnclearWorkSummary = {
  total: number
  byKind: Record<UnclearWorkKind, number>
  urgentTop: Array<{ kind: UnclearWorkKind; label: string; shortLabel: string; count: number }>
}

export type RawRow = Record<string, unknown> & { id: string }

export type DetectUnclearWorkInput = {
  dailyPlans: RawRow[]
  dailyReports: RawRow[]
  qcRecords?: RawRow[]
  todayWit?: string
  localResolvedIds?: Set<string>
}

export const UNCLEAR_WORK_EVENT = 'qc-unclear-work-changed'
const LOCAL_RESOLUTION_PREFIX = 'qc_unclear_resolved_v1:'

function txt(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function num(value: unknown): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

function normKey(value: unknown): string {
  return txt(value).toUpperCase().replace(/\s+/g, ' ')
}

function noteText(row: Record<string, unknown>): string {
  const res = row.unclearResolution as { note?: unknown } | undefined
  const candidates = [
    row.clarificationNote,
    res?.note,
    row.notes,
    row.note,
    row.keterangan,
    row.alasan,
    row.reason,
    row.alasan_batal,
  ]
  for (const c of candidates) {
    const s = txt(c)
    if (s) return s
  }
  return ''
}

function resolutionStatus(row: Record<string, unknown>): string {
  const res = row.unclearResolution as { status?: unknown } | undefined
  return txt(res?.status).toLowerCase()
}

function cancellationInfo(row: Record<string, unknown>): { isCancelled: boolean; reason: string } {
  const wc = row.workCancellation as { reason?: unknown } | undefined
  const wcReason = txt(wc?.reason)
  const fallbackReason = txt(row.alasan_batal || row.cancellationReason)
  const statusStr = (
    txt(row.status_kerja) +
    ' ' +
    txt(row.status) +
    ' ' +
    txt(row.sourceStatus)
  ).toUpperCase()
  const flaggedCancelled =
    row.cancelled === true ||
    Boolean(wc) ||
    statusStr.includes('CANCEL') ||
    statusStr.includes('BATAL')
  return {
    isCancelled: flaggedCancelled,
    reason: wcReason || fallbackReason,
  }
}

function isLargeVariance(planHa: number, actualHa: number): boolean {
  if (planHa <= 0 || actualHa <= 0) return false
  const diff = Math.abs(actualHa - planHa)
  if (diff <= 0.001) return false
  return diff >= 2 || diff / planHa >= 0.2
}

export function loadLocalResolvedIds(scopeKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(LOCAL_RESOLUTION_PREFIX + (scopeKey || 'default'))
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return new Set(Object.keys(parsed || {}))
  } catch {
    return new Set()
  }
}

export function saveLocalResolvedId(scopeKey: string, itemId: string, note: string): void {
  const key = LOCAL_RESOLUTION_PREFIX + (scopeKey || 'default')
  try {
    const raw = localStorage.getItem(key)
    const current = raw ? (JSON.parse(raw) as Record<string, { note: string; at: number }>) : {}
    current[itemId] = { note, at: Date.now() }
    localStorage.setItem(key, JSON.stringify(current))
  } catch {
    // Ignore storage quota errors.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UNCLEAR_WORK_EVENT))
  }
}

export function detectUnclearWork({
  dailyPlans,
  dailyReports,
  qcRecords = [],
  todayWit = witToday(),
  localResolvedIds = new Set<string>(),
}: DetectUnclearWorkInput): { items: UnclearWorkItem[]; summary: UnclearWorkSummary } {
  const items: UnclearWorkItem[] = []
  const seenItemIds = new Set<string>()

  const push = (item: Omit<UnclearWorkItem, 'id' | 'label' | 'severity'>) => {
    const id = `${item.kind}:${item.entityType}:${item.entityId}`
    if (seenItemIds.has(id) || localResolvedIds.has(id)) return
    seenItemIds.add(id)
    const meta = UNCLEAR_WORK_META[item.kind]
    items.push({
      ...item,
      id,
      label: meta.label,
      severity: meta.severity,
    })
  }

  // Index daily plans & daily reports for fast cross-checking
  const planById = new Map<string, RawRow>()
  const planByDatePid = new Map<string, RawRow[]>()
  for (const row of dailyPlans) {
    const planId = txt(row.dailyPlanId) || row.id
    planById.set(planId, row)
    planById.set(row.id, row)
    const date = txt(row.date)
    const pid = normKey(row.pid || row.paddockRaw)
    if (date && pid) {
      const key = `${date}|${pid}`
      const list = planByDatePid.get(key) ?? []
      list.push(row)
      planByDatePid.set(key, list)
    }
  }

  const reportsByDailyId = new Map<string, RawRow[]>()
  const reportsByDatePid = new Map<string, RawRow[]>()
  const linkedQcIds = new Set<string>()

  for (const row of dailyReports) {
    const dailyId = txt(row.dailyPlanId)
    if (dailyId) {
      const list = reportsByDailyId.get(dailyId) ?? []
      list.push(row)
      reportsByDailyId.set(dailyId, list)
    }
    const date = txt(row.date)
    const pid = normKey(row.pid || row.paddockRaw)
    if (date && pid) {
      const key = `${date}|${pid}`
      const list = reportsByDatePid.get(key) ?? []
      list.push(row)
      reportsByDatePid.set(key, list)
    }
    const qcId = txt(row.qcRecordId)
    if (qcId) linkedQcIds.add(qcId)
  }

  // 1. Inspect daily_plans
  for (const row of dailyPlans) {
    const entityId = row.id
    const dailyPlanId = txt(row.dailyPlanId) || row.id
    const date = txt(row.date)
    const pid = normKey(row.pid || row.paddockRaw) || '—'
    const activity = txt(row.activity || row.description) || 'Tanpa Activity'
    const planAreaHa = num(row.areaHa)
    const foreman = txt(row.foreman)
    const responsible = foreman ? `Mandor: ${foreman}` : 'Admin Plan'
    const workGroupId = txt(row.workGroupId)
    const resStatus = resolutionStatus(row)
    const existingNote = noteText(row)
    const cancel = cancellationInfo(row)

    // Matched actuals: explicit dailyPlanId link OR same date + PID
    const directReports = reportsByDailyId.get(dailyPlanId) || reportsByDailyId.get(row.id) || []
    const datePidReports = date && pid !== '—' ? reportsByDatePid.get(`${date}|${pid}`) || [] : []
    const matchedReports = directReports.length ? directReports : datePidReports
    const actualAreaHa = matchedReports.reduce((sum, r) => sum + resolveActualQuantity(r).areaHa, 0)
    const matchedNote = matchedReports.map(r => noteText(r)).find(Boolean) || existingNote
    const matchedResStatus =
      resStatus || matchedReports.map(r => resolutionStatus(r)).find(Boolean) || ''

    // Category 3: Batal tanpa alasan
    if (cancel.isCancelled && !cancel.reason) {
      push({
        kind: 'cancelled_without_reason',
        entityType: 'daily_plan',
        entityId,
        workGroupId,
        date,
        pid,
        activity,
        planAreaHa,
        actualAreaHa,
        varianceHa: actualAreaHa - planAreaHa,
        responsible,
        summary: 'Rencana ditandai batal tetapi belum memiliki alasan pembatalan.',
        existingNote,
        sourceStatus: txt(row.sourceStatus) || 'BATAL',
      })
      continue
    }

    // Properly cancelled with reason -> not overdue / not shortfall
    if (cancel.isCancelled && cancel.reason) continue

    // Category 1: Rencana terlewat > 1 hari (WIT) tanpa realisasi
    if (
      planAreaHa > 0 &&
      isPlanOverdueWit(date, actualAreaHa > 0, todayWit) &&
      resStatus !== 'completed' &&
      resStatus !== 'reviewed'
    ) {
      push({
        kind: 'overdue_plan',
        entityType: 'daily_plan',
        entityId,
        workGroupId,
        date,
        pid,
        activity,
        planAreaHa,
        actualAreaHa: 0,
        varianceHa: -planAreaHa,
        responsible,
        summary: `Rencana ${planAreaHa.toFixed(2)} Ha pada ${date} sudah melewati batas 00.00 WIT hari berikutnya tanpa realisasi.`,
        existingNote,
        sourceStatus: txt(row.sourceType) || 'PLAN',
      })
    }

    // Category 4: Realisasi < rencana tanpa keterangan
    if (
      planAreaHa > 0 &&
      actualAreaHa > 0 &&
      actualAreaHa < planAreaHa - 0.001 &&
      !matchedNote &&
      matchedResStatus !== 'clarified' &&
      matchedResStatus !== 'completed'
    ) {
      push({
        kind: 'shortfall_without_note',
        entityType: 'daily_plan',
        entityId,
        workGroupId,
        date,
        pid,
        activity,
        planAreaHa,
        actualAreaHa,
        varianceHa: actualAreaHa - planAreaHa,
        responsible,
        summary: `Realisasi ${actualAreaHa.toFixed(2)} Ha lebih kecil dari rencana ${planAreaHa.toFixed(2)} Ha tanpa keterangan penyebab.`,
        existingNote: '',
        sourceStatus: txt(row.sourceType) || 'PLAN',
      })
    }

    // Category 5: Selisih besar belum diperiksa
    if (
      isLargeVariance(planAreaHa, actualAreaHa) &&
      matchedResStatus !== 'reviewed' &&
      matchedResStatus !== 'completed'
    ) {
      const diffPct = Math.round((Math.abs(actualAreaHa - planAreaHa) / planAreaHa) * 100)
      push({
        kind: 'large_variance_unreviewed',
        entityType: 'daily_plan',
        entityId,
        workGroupId,
        date,
        pid,
        activity,
        planAreaHa,
        actualAreaHa,
        varianceHa: actualAreaHa - planAreaHa,
        responsible,
        summary: `Selisih ${Math.abs(actualAreaHa - planAreaHa).toFixed(2)} Ha (${diffPct}%) antara rencana dan realisasi belum ditandai diperiksa.`,
        existingNote: matchedNote,
        sourceStatus: txt(row.sourceType) || 'PLAN',
      })
    }

    // Category 7: Baris lama sumber data kosong
    const hasSource = Boolean(
      txt(row.sourceType) ||
        txt(row.monthlyPlanLineId) ||
        txt(row.woNumber) ||
        txt(row.lastModifiedSource),
    )
    if (!hasSource && resStatus !== 'reviewed' && resStatus !== 'completed') {
      push({
        kind: 'legacy_missing_source',
        entityType: 'daily_plan',
        entityId,
        workGroupId,
        date,
        pid,
        activity,
        planAreaHa,
        actualAreaHa,
        varianceHa: actualAreaHa - planAreaHa,
        responsible: 'Admin Plan',
        summary: 'Baris Daily Plan lama belum memiliki penanda sumber (WO / Monthly Plan / sourceType).',
        existingNote,
        sourceStatus: 'LEGACY',
      })
    }
  }

  // 2. Inspect daily_reports
  for (const row of dailyReports) {
    const entityId = row.id
    const date = txt(row.date)
    const pid = normKey(row.pid || row.paddockRaw) || '—'
    const activity = txt(row.activity || row.description) || 'Tanpa Activity'
    const actualAreaHa = num(row.actualAreaHa)
    const foreman = txt(row.foreman || row.updatedBy || row.createdBy)
    const responsible = foreman ? `Mandor / Pelapor: ${foreman}` : 'Admin Plan'
    const resStatus = resolutionStatus(row)
    const existingNote = noteText(row)
    const cancel = cancellationInfo(row)

    // Category 3 (on actual report): Batal tanpa alasan
    if (cancel.isCancelled && !cancel.reason) {
      push({
        kind: 'cancelled_without_reason',
        entityType: 'daily_report',
        entityId,
        workGroupId: txt(row.workGroupId),
        date,
        pid,
        activity,
        planAreaHa: 0,
        actualAreaHa,
        varianceHa: actualAreaHa,
        responsible,
        summary: 'Baris Actual Plan ditandai batal tanpa alasan pembatalan.',
        existingNote,
        sourceStatus: txt(row.sourceOrigin || row.sourceType) || 'ACTUAL',
      })
    }

    // Category 2: Realisasi tanpa rencana
    const dailyPlanId = txt(row.dailyPlanId)
    const hasLinkedPlan =
      (Boolean(dailyPlanId) && planById.has(dailyPlanId)) ||
      (Boolean(date) && pid !== '—' && (planByDatePid.get(`${date}|${pid}`)?.length || 0) > 0)

    if (
      actualAreaHa > 0 &&
      !hasLinkedPlan &&
      !existingNote &&
      resStatus !== 'clarified' &&
      resStatus !== 'reviewed' &&
      resStatus !== 'completed'
    ) {
      push({
        kind: 'actual_without_plan',
        entityType: 'daily_report',
        entityId,
        workGroupId: txt(row.workGroupId),
        date,
        pid,
        activity,
        planAreaHa: 0,
        actualAreaHa,
        varianceHa: actualAreaHa,
        responsible,
        summary: `Realisasi ${actualAreaHa.toFixed(2)} Ha dilakukan di luar Daily Plan dan belum memiliki keterangan.`,
        existingNote,
        sourceStatus: txt(row.sourceOrigin || row.sourceType) || 'ACTUAL',
      })
    }

    // Category 7: Baris lama sumber data kosong
    const hasSource = Boolean(
      txt(row.sourceOrigin) ||
        txt(row.sourceType) ||
        txt(row.dailyPlanId) ||
        txt(row.monthlyPlanLineId) ||
        txt(row.qcRecordId) ||
        txt(row.woNumber),
    )
    if (!hasSource && resStatus !== 'reviewed' && resStatus !== 'completed') {
      push({
        kind: 'legacy_missing_source',
        entityType: 'daily_report',
        entityId,
        workGroupId: txt(row.workGroupId),
        date,
        pid,
        activity,
        planAreaHa: 0,
        actualAreaHa,
        varianceHa: actualAreaHa,
        responsible: 'Admin Plan',
        summary: 'Baris Actual Plan lama belum memiliki identitas sumber data.',
        existingNote,
        sourceStatus: 'LEGACY',
      })
    }
  }

  // 3. Inspect finalized QC records (Category 6: QC tak tercatat di rencana maupun realisasi)
  for (const row of qcRecords) {
    const saveType = txt(row.saveType).toLowerCase()
    // Draft QC is tracked separately under "Draft QC" in Beranda, not as unrecorded finalized QC
    if (saveType === 'draft' || saveType === 'archived') continue
    const qcId = txt(row.id)
    const date = txt(row.date)
    const pid = normKey(row.paddock || row.pid)
    const dailyPlanId = txt(row.dailyPlanId)
    const linkedByQcId = linkedQcIds.has(qcId)
    const linkedByPlanId = Boolean(dailyPlanId) && planById.has(dailyPlanId)
    const key = date && pid ? `${date}|${pid}` : ''
    const matchedDatePid =
      Boolean(key) && ((planByDatePid.get(key)?.length || 0) > 0 || (reportsByDatePid.get(key)?.length || 0) > 0)

    if (!linkedByQcId && !linkedByPlanId && !matchedDatePid) {
      const areaHa = num(row.actualAreaHa || row.luasAktual || row.areaHa)
      const actor = txt(row.inputtedBy || row.name || row.username)
      push({
        kind: 'qc_unrecorded_in_plan',
        entityType: 'qc_record',
        entityId: qcId,
        workGroupId: '',
        date,
        pid: pid || '—',
        activity: txt(row.activity || row.formType) || 'QC Lapangan',
        planAreaHa: 0,
        actualAreaHa: areaHa,
        varianceHa: areaHa,
        responsible: actor ? `Penginput QC: ${actor}` : 'Petugas QC',
        summary: `Rekaman QC (${txt(row.formType) || 'QC'}) pada ${date || '—'} belum tercatat di Daily Plan maupun Actual Plan.`,
        existingNote: noteText(row),
        sourceStatus: saveType.toUpperCase() || 'FINAL',
      })
    }
  }

  // Sort by urgency then newest date first
  items.sort((a, b) => {
    const uDiff = UNCLEAR_WORK_META[a.kind].urgencyOrder - UNCLEAR_WORK_META[b.kind].urgencyOrder
    if (uDiff !== 0) return uDiff
    return b.date.localeCompare(a.date) || a.pid.localeCompare(b.pid, undefined, { numeric: true })
  })

  const byKind = Object.fromEntries(ALL_UNCLEAR_KINDS.map(k => [k, 0])) as Record<UnclearWorkKind, number>
  for (const item of items) byKind[item.kind] += 1

  const urgentTop = ALL_UNCLEAR_KINDS.map(kind => ({
    kind,
    label: UNCLEAR_WORK_META[kind].label,
    shortLabel: UNCLEAR_WORK_META[kind].shortLabel,
    count: byKind[kind],
  }))
    .filter(entry => entry.count > 0)
    .sort((a, b) => UNCLEAR_WORK_META[a.kind].urgencyOrder - UNCLEAR_WORK_META[b.kind].urgencyOrder)

  return {
    items,
    summary: {
      total: items.length,
      byKind,
      urgentTop,
    },
  }
}
