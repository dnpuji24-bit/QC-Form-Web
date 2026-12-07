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

function compactObject(obj) {
  if (!obj || typeof obj !== 'object') return ''
  const parts = Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}:${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
  const joined = parts.join(', ')
  return joined.length > 220 ? joined.slice(0, 217) + '...' : joined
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

export function projectUnreadAuditRecords(sources = {}, options = {}) {
  const actorNames = options?.actorNames || {}
  const out = []

  for (const x of sources.ownerCorrections || []) {
    const changedKeys = x.changes && typeof x.changes === 'object' ? Object.keys(x.changes).join(', ') : ''
    out.push({
      AuditId: 'ownercorr:' + x.id,
      Timestamp: isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: resolveName(x.actorUid, actorNames),
      FullName: resolveName(x.actorUid, actorNames),
      Role: 'owner',
      ActionType: 'KOREKSI_QC_OWNER',
      Description: `[${String(x.recordId || '-')}] rev ${String(x.revision || '-')}${changedKeys ? ` · kolom: ${changedKeys}` : ''} (Alasan: ${String(x.reason || '-')})`,
      BeforeValue: compactObject(x.beforeQc),
      AfterValue: compactObject(x.changes),
      IP_Device: 'Web',
      Source: 'qc_fertilizer_owner_corrections',
    })
  }

  for (const x of sources.archiveMarkers || []) {
    out.push({
      AuditId: 'archmarker:' + x.id,
      Timestamp: isoTime(x.archivedAt) || isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: resolveName(x.actorUid, actorNames),
      FullName: resolveName(x.actorUid, actorNames),
      Role: '-',
      ActionType: 'ARSIP_QC',
      Description: `[${String(x.formType || 'qc')} · ${String(x.recordId || x.id)}] rev ${String(x.baseRevision || '-')} (Alasan: ${String(x.reason || '-')})`,
      IP_Device: 'Web',
      Source: 'qc_archive_markers',
    })
  }

  for (const x of sources.archiveHistory || []) {
    out.push({
      AuditId: 'archhist:' + x.id,
      Timestamp: isoTime(x.createdAt) || isoTime(x.archivedAt) || String(x.Timestamp || ''),
      Username: resolveName(x.actorUid, actorNames),
      FullName: resolveName(x.actorUid, actorNames),
      Role: 'owner',
      ActionType: 'RIWAYAT_ARSIP_QC',
      Description: `[${String(x.recordId || x.operationId || x.id)}] ${String(x.reason || x.status || 'Arsip QC')}`,
      IP_Device: 'Backend',
      Source: 'qc_archive_history',
    })
  }

  for (const x of sources.catalogHistory || []) {
    const beforeStr = compactObject(x.before)
    const afterStr = compactObject(x.after)
    out.push({
      AuditId: 'cathist:' + x.id,
      Timestamp: isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: String(x.createdBy || '-'),
      FullName: String(x.createdBy || '-'),
      Role: '-',
      ActionType: 'KATALOG_AKTIVITAS_' + String(x.action || 'UBAH').toUpperCase(),
      Description: `[${String(x.catalogId || '-')}] ${beforeStr ? `${beforeStr} → ` : ''}${afterStr || '-'}`,
      BeforeValue: beforeStr,
      AfterValue: afterStr,
      IP_Device: 'Web',
      Source: 'master_activity_catalog_history',
    })
  }

  for (const x of sources.unitEvents || []) {
    const unitLabel = String(x.unitCode || x.unitId || '-')
    const evType = String(x.type || 'EVENT').toUpperCase()
    out.push({
      AuditId: 'unitev:' + x.id,
      Timestamp: isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: String(x.actorName || resolveName(x.actorUid, actorNames)),
      FullName: String(x.actorName || resolveName(x.actorUid, actorNames)),
      Role: '-',
      ActionType: 'KONDISI_UNIT_' + evType,
      Description: `[Unit ${unitLabel} · ${String(x.date || '-')} Shift ${String(x.shift || '-')}] ${String(x.note || '-')}`,
      IP_Device: 'Web',
      Source: 'unit_events',
    })
  }

  for (const x of sources.employeeOrgAudit || []) {
    const empLabel = x.employeeId ? `${String(x.employeeName || '-')} (${String(x.employeeId)})` : String(x.employeeName || x.employeeDocId || '-')
    const beforeParts = [
      x.beforeJobTitle !== x.afterJobTitle ? `Jabatan: ${String(x.beforeJobTitle || '—')}` : '',
      (x.beforeSupervisorEmployeeId !== x.afterSupervisorEmployeeId || x.beforeSupervisorName !== x.afterSupervisorName)
        ? `Atasan: ${String(x.beforeSupervisorName || x.beforeSupervisorEmployeeId || '—')}` : '',
    ].filter(Boolean)
    const afterParts = [
      x.beforeJobTitle !== x.afterJobTitle ? `Jabatan: ${String(x.afterJobTitle || '—')}` : '',
      (x.beforeSupervisorEmployeeId !== x.afterSupervisorEmployeeId || x.beforeSupervisorName !== x.afterSupervisorName)
        ? `Atasan: ${String(x.afterSupervisorName || x.afterSupervisorEmployeeId || '—')}` : '',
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

  for (const x of sources.resourceImportLogs || []) {
    const kind = String(x.kind || 'resource').toUpperCase()
    out.push({
      AuditId: 'resimp:' + x.id,
      Timestamp: isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: String(x.createdBy || resolveName(x.createdByUid, actorNames)),
      FullName: String(x.createdBy || resolveName(x.createdByUid, actorNames)),
      Role: '-',
      ActionType: 'IMPOR_MASTER_' + kind,
      Description: `[${String(x.fileName || '-')}${x.sheetName ? ` / ${String(x.sheetName)}` : ''}] ${Number(x.createdCount || 0)} baru, ${Number(x.existingSkipped || 0)} dilewati, ${Number(x.invalidCount || 0)} tidak valid`,
      IP_Device: 'Web',
      Source: 'master_resource_import_logs',
    })
  }

  for (const x of sources.moduleImportLogs || []) {
    const srcCol = String(x.sourceCollection || 'import_logs')
    const counts = [
      x.created !== undefined ? `${Number(x.created)} baru` : '',
      x.updated !== undefined ? `${Number(x.updated)} diubah` : '',
      x.unchanged !== undefined ? `${Number(x.unchanged)} tetap` : '',
      Number(x.warnings || 0) > 0 ? `${Number(x.warnings)} peringatan` : '',
      Number(x.errors || 0) > 0 ? `${Number(x.errors)} gagal` : '',
    ].filter(Boolean).join(', ')
    out.push({
      AuditId: `modimp:${srcCol}:${x.id}`,
      Timestamp: isoTime(x.importedAt) || isoTime(x.createdAt) || String(x.Timestamp || ''),
      Username: String(x.importedBy || x.createdBy || '-'),
      FullName: String(x.importedBy || x.createdBy || '-'),
      Role: '-',
      ActionType: 'IMPOR_MODUL',
      Description: `[${srcCol}${x.companyCode ? ` · ${String(x.companyCode)}` : ''}] ${String(x.sourceFileName || x.fileName || x.batchId || '-')}${counts ? ` — ${counts}` : ''}`,
      IP_Device: 'Web',
      Source: srcCol,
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
