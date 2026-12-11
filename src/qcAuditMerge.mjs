// All inputs are explicit audit projections, never raw secrets or credentials.

const ADMIN_ACTION_LABELS = {
  setRole: 'Ubah Role',
  setActive: 'Ubah Status Aktif',
  setKaryawan: 'Tautan Karyawan',
  resetPassword: 'Atur Ulang Sandi',
  setPermissions: 'Ubah Izin Role',
  approveRegistration: 'Setujui Registrasi',
  rejectRegistration: 'Tolak Registrasi',
}

function isoTime(value) {
  if (value && typeof value === 'object' && typeof value.toDate === 'function') {
    try { return value.toDate().toISOString() } catch { return '' }
  }
  return typeof value === 'string' ? value : ''
}

function resolveName(uidOrName, actorNames = {}) {
  const raw = String(uidOrName ?? '').trim()
  if (!raw) return '-'
  return actorNames[raw] || raw
}

export function mergeQcAuditLogs(legacy, operational, administration = [], options = {}) {
  const actorNames = options?.actorNames || {}
  const rows = [
    ...legacy.map(x => ({
      Timestamp: x.Timestamp,
      Username: x.Username,
      FullName: x.FullName,
      Role: x.Role,
      ActionType: x.ActionType,
      Description: x.Description,
      IP_Device: x.IP_Device,
      Source: 'Apps Script (historis)',
      AuditId: 'legacy:' + x.id,
    })),
    ...operational.map(x => ({
      Timestamp: x.Timestamp,
      Username: x.username,
      ActionType: 'QC ' + x.saveType,
      Description: [x.formType, x.recordId, x.revision].filter(Boolean).join(' · '),
      Source: 'Firestore QC',
      AuditId: 'qc:' + x.id,
    })),
    ...administration.map(x => {
      const act = String(x.action || '')
      const label = ADMIN_ACTION_LABELS[act] || act
      const targetRaw = String(x.target ?? '')
      const targetLabel = actorNames[targetRaw] ? `${actorNames[targetRaw]} (${targetRaw})` : targetRaw
      const before = x.before !== undefined && x.before !== null ? String(x.before) : ''
      const after = x.after !== undefined && x.after !== null ? String(x.after) : ''
      const hasDiff = before !== '' || after !== ''
      const diffText = hasDiff ? `${before || '—'} → ${after || '—'}` : ''
      const desc = [targetLabel, diffText].filter(Boolean).join(' · ')
      return {
        Timestamp: x.Timestamp || isoTime(x.createdAt),
        Username: resolveName(x.actorUid, actorNames),
        FullName: actorNames[String(x.actorUid || '')] || String(x.actorUid || '-'),
        Role: 'owner',
        ActionType: label || act,
        RawAction: act,
        TargetLabel: targetLabel,
        Description: desc,
        BeforeValue: before,
        AfterValue: after,
        IP_Device: 'Web',
        Source: 'Firestore Admin',
        AuditId: 'admin:' + x.id,
      }
    }),
  ]
  const seen = new Set()
  return rows
    .filter(x => {
      if (seen.has(x.AuditId)) return false
      seen.add(x.AuditId)
      return true
    })
    .sort((a, b) => (Date.parse(b.Timestamp) || 0) - (Date.parse(a.Timestamp) || 0) || a.AuditId.localeCompare(b.AuditId))
}

export function projectEmployeeOrgAuditRecords(records = [], options = {}) {
  const actorNames = options?.actorNames || {}
  const out = []
  for (const x of records || []) {
    const empLabel = x.employeeId
      ? `${String(x.employeeName || '-')} (${String(x.employeeId)})`
      : String(x.employeeName || x.employeeDocId || '-')
    const jobChanged = x.beforeJobTitle !== x.afterJobTitle
    const supChanged =
      x.beforeSupervisorEmployeeId !== x.afterSupervisorEmployeeId ||
      x.beforeSupervisorName !== x.afterSupervisorName
    const beforeParts = [
      jobChanged ? `Jabatan: ${String(x.beforeJobTitle || '—')}` : '',
      supChanged ? `Atasan: ${String(x.beforeSupervisorName || x.beforeSupervisorEmployeeId || '—')}` : '',
    ].filter(Boolean)
    const afterParts = [
      jobChanged ? `Jabatan: ${String(x.afterJobTitle || '—')}` : '',
      supChanged ? `Atasan: ${String(x.afterSupervisorName || x.afterSupervisorEmployeeId || '—')}` : '',
    ].filter(Boolean)
    const beforeStr = beforeParts.join('; ') || '—'
    const afterStr = afterParts.join('; ') || '—'
    out.push({
      AuditId: 'emporg:' + x.id,
      Timestamp: isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: String(x.actorName || resolveName(x.actorUid, actorNames)),
      FullName: String(x.actorName || resolveName(x.actorUid, actorNames)),
      Role: '-',
      ActionType: 'UBAH_STRUKTUR_KARYAWAN',
      Description: `[${empLabel}] ${beforeStr} → ${afterStr}`,
      BeforeValue: beforeStr,
      AfterValue: afterStr,
      IP_Device: 'Web',
      Source: 'employee_org_audit',
    })
  }
  const seen = new Set()
  return out
    .filter(row => {
      if (seen.has(row.AuditId)) return false
      seen.add(row.AuditId)
      return true
    })
    .sort((a, b) => (Date.parse(b.Timestamp) || 0) - (Date.parse(a.Timestamp) || 0) || a.AuditId.localeCompare(b.AuditId))
}

/**
 * Strips all sensitive before/after details, descriptions, targets, and device metadata
 * before persisting a minimal offline summary to browser storage:
 * ONLY actor name, action type, timestamp, and source label are retained offline.
 */
export function sanitizeAuditLogsForOfflineCache(logs = []) {
  return (logs || []).slice(0, 300).map(row => ({
    AuditId: String(row?.AuditId || ''),
    Timestamp: String(row?.Timestamp || ''),
    Username: String(row?.Username || row?.FullName || '-'),
    ActionType: String(row?.ActionType || '-'),
    Source: String(row?.Source || '-'),
    OfflineSummaryOnly: true,
  }))
}

export function filterAuditLogs(logs, filters = {}) {
  const q = String(filters.query || '').trim().toLowerCase()
  const actor = String(filters.actor || 'ALL')
  const action = String(filters.action || 'ALL')
  const source = String(filters.source || 'ALL')
  const dateFrom = String(filters.dateFrom || '').trim()
  const dateTo = String(filters.dateTo || '').trim()
  const dateKeyFn = typeof filters.dateKeyFn === 'function'
    ? filters.dateKeyFn
    : (v => String(v || '').slice(0, 10))

  return logs.filter(log => {
    const actorVal = String(log.Username || log.FullName || '').trim()
    if (actor !== 'ALL' && actorVal !== actor) return false
    if (action !== 'ALL' && String(log.ActionType || '').trim() !== action) return false
    if (source !== 'ALL' && String(log.Source || '').trim() !== source) return false
    if (dateFrom || dateTo) {
      const dayKey = dateKeyFn(log.Timestamp)
      if (!dayKey) return false
      if (dateFrom && dayKey < dateFrom) return false
      if (dateTo && dayKey > dateTo) return false
    }
    if (!q) return true
    return JSON.stringify(log).toLowerCase().includes(q)
  })
}
