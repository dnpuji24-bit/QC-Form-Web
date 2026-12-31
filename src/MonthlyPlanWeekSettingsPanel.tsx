import { useEffect, useMemo, useState } from 'react'
import { canEditAccess } from './accessControl'
import type { User } from './types'
import {
  buildCalendarPresetWeeks,
  buildDefaultMonthWeeks,
  buildEqualSplitWeeks,
  isValidMonthKey,
  lastDayOfMonth,
  normalizeWeekCode,
  proposeNextWeekItem,
  validateMonthWeeks,
  type PlanWeekItem,
} from './planWeekCore.mjs'
import {
  resetMonthWeekConfig,
  saveMonthWeekConfig,
  useYearWeekConfigs,
} from './planWeekStore'

type Props = {
  user: User
  selectedMonth: string
  onSelectMonth: (monthKey: string) => void
  onBackToList?: () => void
  onSaved?: () => void
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const FULL_MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const WEEK_PALETTE = ['#0f766e', '#2563eb', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#4d7c0f', '#c2410c']

function formatMonthLong(monthKey: string): string {
  if (!isValidMonthKey(monthKey)) return monthKey
  const [y, m] = monthKey.split('-').map(Number)
  return `${FULL_MONTHS[m - 1] || m} ${y}`
}

function dayFromDateOrFallback(monthKey: string, dateStr: string, fallbackDay: number): number {
  if (typeof dateStr === 'string' && dateStr.startsWith(`${monthKey}-`) && dateStr.length === 10) {
    const n = Number(dateStr.slice(8, 10))
    if (Number.isInteger(n) && n >= 1 && n <= 31) return n
  }
  return fallbackDay
}

export default function MonthlyPlanWeekSettingsPanel({
  user,
  selectedMonth,
  onSelectMonth,
  onBackToList,
  onSaved,
}: Props) {
  const canEdit = canEditAccess(user, 'data_plan_monthly')
  const safeMonth = isValidMonthKey(selectedMonth) ? selectedMonth : new Date().toISOString().slice(0, 7)
  const initialYear = Number(safeMonth.slice(0, 4))
  const [viewYear, setViewYear] = useState(initialYear)
  const [draftWeeks, setDraftWeeks] = useState<PlanWeekItem[]>(() => buildDefaultMonthWeeks(safeMonth))
  const [syncExistingPlans, setSyncExistingPlans] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const [dirty, setDirty] = useState(false)

  const { byMonth, loading, reload } = useYearWeekConfigs(viewYear)
  const activeConfig = byMonth[safeMonth]

  useEffect(() => {
    const nextYear = Number(safeMonth.slice(0, 4))
    if (Number.isInteger(nextYear) && nextYear !== viewYear) {
      setViewYear(nextYear)
    }
  }, [safeMonth])

  useEffect(() => {
    if (activeConfig) {
      setDraftWeeks(activeConfig.weeks.map((item) => ({ ...item })))
    } else {
      setDraftWeeks(buildDefaultMonthWeeks(safeMonth))
    }
    setDirty(false)
    setMessage(null)
  }, [safeMonth, activeConfig?.isCustom, activeConfig?.updatedBy, activeConfig?.weeks.map((w) => `${w.code}:${w.startDate}:${w.endDate}`).join('|')])

  const totalDays = lastDayOfMonth(safeMonth)
  const minDate = `${safeMonth}-01`
  const maxDate = `${safeMonth}-${String(totalDays).padStart(2, '0')}`

  const validation = useMemo(() => validateMonthWeeks(safeMonth, draftWeeks), [safeMonth, draftWeeks])

  const codeColorMap = useMemo(() => {
    const map = new Map<string, string>()
    draftWeeks.forEach((row, idx) => {
      const code = normalizeWeekCode(row.code) || row.code.trim().toUpperCase()
      if (code && !map.has(code)) {
        map.set(code, WEEK_PALETTE[idx % WEEK_PALETTE.length])
      }
    })
    return map
  }, [draftWeeks])

  function changeYear(nextYear: number) {
    const clamped = Math.max(2020, Math.min(2050, Math.round(nextYear)))
    setViewYear(clamped)
    const activeMonthPart = safeMonth.slice(5, 7)
    onSelectMonth(`${clamped}-${activeMonthPart}`)
  }

  function updateRow(index: number, patch: Partial<PlanWeekItem>) {
    setDraftWeeks((prev) => prev.map((row, i) => {
      if (i !== index) return row
      const next = { ...row, ...patch }
      if (patch.startDate !== undefined) {
        next.startDay = dayFromDateOrFallback(safeMonth, patch.startDate, row.startDay)
      }
      if (patch.endDate !== undefined) {
        next.endDay = dayFromDateOrFallback(safeMonth, patch.endDate, row.endDay)
      }
      return next
    }))
    setDirty(true)
    setMessage(null)
  }

  function normalizeRowCodeOnBlur(index: number) {
    setDraftWeeks((prev) => prev.map((row, i) => {
      if (i !== index) return row
      const upper = row.code.trim().toUpperCase()
      return { ...row, code: normalizeWeekCode(upper) || upper }
    }))
  }

  function handleAddWeek() {
    const nextItem = proposeNextWeekItem(safeMonth, draftWeeks)
    setDraftWeeks((prev) => [...prev, nextItem])
    setDirty(true)
    setMessage(null)
  }

  function handleRemoveWeek(index: number) {
    setDraftWeeks((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)))
    setDirty(true)
    setMessage(null)
  }

  function handleApplyPreset(nextWeeks: PlanWeekItem[], label: string) {
    setDraftWeeks(nextWeeks)
    setDirty(true)
    setMessage({ tone: 'info', text: `Template "${label}" diterapkan (${nextWeeks.length} Week). Klik Simpan Pengaturan Week untuk mengaktifkan.` })
  }

  async function handleResetDefault() {
    if (!canEdit) return
    if (activeConfig?.isCustom) {
      if (!window.confirm(`Kembalikan pengaturan Week ${formatMonthLong(safeMonth)} ke default 4 Week (W1: 1–7, W2: 8–15, W3: 16–22, W4: 23–${totalDays})?`)) {
        return
      }
      setBusy(true)
      setMessage(null)
      try {
        const res = await resetMonthWeekConfig(user, safeMonth, { syncExistingPlans })
        setDraftWeeks(res.config.weeks.map((item) => ({ ...item })))
        setDirty(false)
        setMessage({
          tone: 'ok',
          text: `Week ${formatMonthLong(safeMonth)} dikembalikan ke default 4 Week${res.syncedPlansCount > 0 ? ` (${res.syncedPlansCount} baris Monthly Plan diperbarui).` : '.'}`,
        })
        onSaved?.()
      } catch (err) {
        setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Gagal mereset pengaturan Week.' })
      } finally {
        setBusy(false)
      }
    } else {
      handleApplyPreset(buildDefaultMonthWeeks(safeMonth), 'Default 4 Week')
    }
  }

  async function handleSave() {
    if (!canEdit || !validation.valid) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await saveMonthWeekConfig(user, safeMonth, draftWeeks, { syncExistingPlans })
      setDraftWeeks(res.config.weeks.map((item) => ({ ...item })))
      setDirty(false)
      setMessage({
        tone: 'ok',
        text: `Pengaturan ${res.config.weeks.length} Week untuk ${formatMonthLong(safeMonth)} tersimpan${res.syncedPlansCount > 0 ? ` · ${res.syncedPlansCount} baris Monthly Plan ikut disinkronkan.` : '.'}`,
      })
      onSaved?.()
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan Week.' })
    } finally {
      setBusy(false)
    }
  }

  const coveragePct = totalDays > 0 ? Math.round((validation.coverage.coveredDays / totalDays) * 100) : 0

  return (
    <section className="panel monthly-week-settings-panel">
      <div className="monthly-week-settings-head">
        <div className="monthly-heading-main">
          <div className="monthly-eyebrow-row">
            <span className="monthly-eyebrow-pill">MONTHLY PLAN · KALENDER WEEK</span>
            <span className={'monthly-week-status-chip' + (activeConfig?.isCustom ? ' is-custom' : '')}>
              {activeConfig?.isCustom ? `Custom · ${activeConfig.weeks.length} Week` : 'Default · 4 Week'}
            </span>
          </div>
          <h3>Pengaturan Rentang Tanggal Week</h3>
          <p className="muted">
            Atur jumlah Week dan rentang tanggal secara fleksibel per tahun &amp; per bulan (di dalam bulan yang sama, tidak dibatasi 4 Week).
          </p>
        </div>
        <div className="monthly-week-head-actions">
          <div className="monthly-week-year-stepper" role="group" aria-label="Pilih Tahun">
            <button type="button" onClick={() => changeYear(viewYear - 1)} disabled={busy} aria-label="Tahun sebelumnya">‹</button>
            <input
              type="number"
              aria-label="Tahun"
              min={2020}
              max={2050}
              value={viewYear}
              onChange={(e) => {
                const next = Number(e.target.value)
                if (Number.isInteger(next) && next >= 2020 && next <= 2050) changeYear(next)
              }}
            />
            <button type="button" onClick={() => changeYear(viewYear + 1)} disabled={busy} aria-label="Tahun berikutnya">›</button>
          </div>
          {onBackToList && (
            <button type="button" className="monthly-secondary-cta" onClick={onBackToList}>
              ← Plan per Periode
            </button>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="alert">
          Mode Hanya Lihat: hanya akun dengan izin <strong>Edit Monthly Plan</strong> yang dapat mengubah atau menyimpan rentang tanggal Week.
        </div>
      )}

      <div className="monthly-week-year-grid" role="tablist" aria-label={`Daftar bulan tahun ${viewYear}`}>
        {SHORT_MONTHS.map((label, idx) => {
          const mk = `${viewYear}-${String(idx + 1).padStart(2, '0')}`
          const cfg = byMonth[mk]
          const isActive = mk === safeMonth
          const isCustom = Boolean(cfg?.isCustom)
          const count = cfg?.weeks.length ?? 4
          return (
            <button
              key={mk}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={'monthly-week-month-tile' + (isActive ? ' is-active' : '') + (isCustom ? ' is-custom' : '')}
              onClick={() => onSelectMonth(mk)}
            >
              <strong>{label}</strong>
              <small>{loading ? '…' : `${count}W · ${isCustom ? 'Custom' : 'Default'}`}</small>
            </button>
          )
        })}
      </div>

      <div className="monthly-week-editor-card">
        <div className="monthly-week-editor-head">
          <div>
            <h4>{formatMonthLong(safeMonth)}</h4>
            <p className="muted">
              {totalDays} hari ({minDate} s.d. {maxDate})
              {activeConfig?.isCustom && activeConfig.updatedBy ? ` · Terakhir diubah oleh ${activeConfig.updatedBy}` : ' · Belum dikustom (menggunakan aturan default)'}
            </p>
          </div>
          <div className="monthly-week-preset-bar">
            <button type="button" className="monthly-week-btn-add" disabled={!canEdit || busy || draftWeeks.length >= totalDays} onClick={handleAddWeek}>
              + Tambah Week
            </button>
            <button type="button" disabled={!canEdit || busy} onClick={() => handleApplyPreset(buildCalendarPresetWeeks(safeMonth, 1), 'Senin–Minggu')}>
              Otomatis Senin–Minggu
            </button>
            <button type="button" disabled={!canEdit || busy} onClick={() => handleApplyPreset(buildEqualSplitWeeks(safeMonth, 5), 'Bagi 5 Week')}>
              Bagi 5 Week
            </button>
            <button type="button" className="monthly-week-btn-reset" disabled={!canEdit || busy} onClick={() => void handleResetDefault()}>
              Reset Default (4W)
            </button>
          </div>
        </div>

        <div className="monthly-week-coverage-box" aria-label="Cakupan tanggal bulan ini">
          <div className="monthly-week-coverage-head">
            <span>Cakupan Tanggal Bulan Ini</span>
            <strong className={validation.coverage.overlapDays.length > 0 ? 'is-error' : validation.coverage.missingDays.length > 0 ? 'is-warn' : 'is-ok'}>
              {validation.coverage.coveredDays}/{totalDays} hari tercakup ({coveragePct}%)
              {validation.coverage.overlapDays.length > 0 ? ` · ${validation.coverage.overlapDays.length} tumpang tindih` : ''}
            </strong>
          </div>
          <div className="monthly-week-coverage-bar">
            {Array.from({ length: totalDays }, (_, idx) => {
              const day = idx + 1
              const owners = validation.coverage.dayMap[day] || []
              const isOverlap = owners.length > 1
              const isEmpty = owners.length === 0
              const color = isOverlap ? '#dc2626' : isEmpty ? '#e2e8f0' : (codeColorMap.get(owners[0]) || '#0f766e')
              const textColor = isEmpty ? '#64748b' : '#ffffff'
              const title = isOverlap
                ? `Tanggal ${day}: tumpang tindih (${owners.join(', ')})`
                : isEmpty
                  ? `Tanggal ${day}: belum masuk Week`
                  : `Tanggal ${day}: ${owners[0]}`
              return (
                <span
                  key={day}
                  className={'monthly-week-day-pill' + (isOverlap ? ' is-overlap' : '') + (isEmpty ? ' is-empty' : '')}
                  style={{ background: color, color: textColor }}
                  title={title}
                >
                  {day}
                </span>
              )
            })}
          </div>
          {draftWeeks.length > 0 && (
            <div className="monthly-week-legend">
              {draftWeeks.map((row, idx) => {
                const code = normalizeWeekCode(row.code) || row.code.trim().toUpperCase() || `W?`
                const color = codeColorMap.get(code) || WEEK_PALETTE[idx % WEEK_PALETTE.length]
                return (
                  <span key={`${code}-${idx}`} className="monthly-week-legend-item">
                    <i style={{ background: color }} aria-hidden="true" />
                    {code}: {row.startDay}–{row.endDay}
                  </span>
                )
              })}
            </div>
          )}
        </div>

        <div className="table-wrap monthly-week-table-wrap">
          <table className="monthly-week-table">
            <thead>
              <tr>
                <th>Kode Week</th>
                <th>Tanggal Mulai</th>
                <th>Tanggal Selesai</th>
                <th>Durasi</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {draftWeeks.map((row, idx) => {
                const startD = dayFromDateOrFallback(safeMonth, row.startDate, row.startDay)
                const endD = dayFromDateOrFallback(safeMonth, row.endDate, row.endDay)
                const span = endD >= startD ? endD - startD + 1 : 0
                const rowColor = codeColorMap.get(normalizeWeekCode(row.code) || row.code.trim().toUpperCase()) || WEEK_PALETTE[idx % WEEK_PALETTE.length]
                return (
                  <tr key={idx}>
                    <td>
                      <div className="monthly-week-code-cell">
                        <span className="monthly-week-dot" style={{ background: rowColor }} aria-hidden="true" />
                        <input
                          type="text"
                          aria-label={`Kode Week baris ${idx + 1}`}
                          value={row.code}
                          maxLength={6}
                          disabled={!canEdit || busy}
                          onChange={(e) => updateRow(idx, { code: e.target.value.toUpperCase() })}
                          onBlur={() => normalizeRowCodeOnBlur(idx)}
                          placeholder="W1"
                        />
                      </div>
                    </td>
                    <td>
                      <input
                        type="date"
                        aria-label={`Tanggal mulai ${row.code || `baris ${idx + 1}`}`}
                        min={minDate}
                        max={maxDate}
                        value={row.startDate}
                        disabled={!canEdit || busy}
                        onChange={(e) => updateRow(idx, { startDate: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="date"
                        aria-label={`Tanggal selesai ${row.code || `baris ${idx + 1}`}`}
                        min={minDate}
                        max={maxDate}
                        value={row.endDate}
                        disabled={!canEdit || busy}
                        onChange={(e) => updateRow(idx, { endDate: e.target.value })}
                      />
                    </td>
                    <td>
                      <span className={'monthly-week-duration' + (span <= 0 ? ' is-invalid' : '')}>
                        {span > 0 ? `${span} hari` : 'Tidak valid'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="danger monthly-week-remove-btn"
                        disabled={!canEdit || busy || draftWeeks.length <= 1}
                        onClick={() => handleRemoveWeek(idx)}
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {validation.errors.length > 0 && (
          <div className="alert danger" role="alert">
            <strong>Perlu diperbaiki sebelum menyimpan:</strong>
            <ul className="monthly-week-feedback-list">
              {validation.errors.map((err, i) => <li key={i}>{err}</li>)}
            </ul>
          </div>
        )}

        {validation.warnings.length > 0 && (
          <div className="alert" role="status">
            <strong>Catatan cakupan tanggal:</strong>
            <ul className="monthly-week-feedback-list">
              {validation.warnings.map((warn, i) => <li key={i}>{warn}</li>)}
            </ul>
          </div>
        )}

        {message && (
          <div className={'alert' + (message.tone === 'error' ? ' danger' : message.tone === 'ok' ? ' is-success' : '')} role="status">
            {message.text}
          </div>
        )}

        {canEdit && (
          <div className="monthly-week-save-bar">
            <label className="monthly-week-sync-check">
              <input
                type="checkbox"
                checked={syncExistingPlans}
                disabled={busy}
                onChange={(e) => setSyncExistingPlans(e.target.checked)}
              />
              <span>Sekaligus perbarui Start/End Date pada Monthly Plan yang sudah tersimpan di bulan ini</span>
            </label>
            <div className="monthly-week-save-actions">
              <button type="button" className="monthly-secondary-cta" disabled={busy} onClick={() => void reload(true)}>
                Muat Ulang
              </button>
              <button
                type="button"
                className="primary monthly-week-save-btn"
                disabled={busy || !validation.valid}
                onClick={() => void handleSave()}
              >
                {busy ? 'Menyimpan…' : dirty ? 'Simpan Pengaturan Week*' : 'Simpan Pengaturan Week'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
