/**
 * Reusable Excel Export, Template & Bidirectional Round-Trip Import control
 * (PRD: Ekspor di Semua Halaman Data & Format Tukar Data Ekspor = Impor).
 */
import { useRef, useState } from 'react'
import { Alert, Button, Modal, Tag } from 'antd'
import {
  downloadTemplateExcel,
  exportPageExcel,
  recordBidirectionalImportAudit,
  validateImportWorkbook,
  type ExcelPageSchema,
  type ExcelValidationResult,
} from '../excelExchange'
import type { User } from '../types'

export type ExcelImportApplyResult = {
  applied: number
  skipped?: number
  message?: string
}

type Props = {
  schema: ExcelPageSchema
  allRows: Array<Record<string, unknown>>
  filteredRows?: Array<Record<string, unknown>>
  user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>
  showTemplate?: boolean
  onStatus?: (message: string) => void
  onImportRows?: (rows: Array<Record<string, unknown>>) => Promise<ExcelImportApplyResult>
}

export default function ExcelExportMenu({
  schema,
  allRows,
  filteredRows,
  user,
  showTemplate = true,
  onStatus,
  onImportRows,
}: Props) {
  const [busy, setBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [fileName, setFileName] = useState('')
  const [fileBytes, setFileBytes] = useState<ArrayBuffer | null>(null)
  const [validation, setValidation] = useState<ExcelValidationResult | null>(null)
  const [applying, setApplying] = useState(false)
  const [importError, setImportError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasFilterDiff = Boolean(filteredRows && filteredRows.length !== allRows.length)

  async function handleExport(scope: 'all' | 'filtered') {
    const target = scope === 'filtered' && filteredRows ? filteredRows : allRows
    if (!target.length) {
      onStatus?.('Tidak ada data untuk diekspor.')
      return
    }
    setBusy(true)
    try {
      const exported = await exportPageExcel(schema, target, { scope, user })
      onStatus?.(`Ekspor selesai (${target.length} baris): ${exported}`)
    } catch (cause) {
      onStatus?.(cause instanceof Error ? cause.message : 'Ekspor Excel gagal.')
    } finally {
      setBusy(false)
    }
  }

  function openImportModal() {
    setFileName('')
    setFileBytes(null)
    setValidation(null)
    setImportError('')
    setImportOpen(true)
  }

  async function handleFileSelected(file: File | undefined) {
    if (!file) return
    setImportError('')
    setValidation(null)
    try {
      const buffer = await file.arrayBuffer()
      const parsed = validateImportWorkbook(buffer, schema)
      setFileName(file.name)
      setFileBytes(buffer)
      setValidation(parsed)
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : 'Berkas Excel tidak dapat dibaca.')
    }
  }

  async function handleApplyImport() {
    if (!onImportRows || !validation || validation.errors.length > 0 || !validation.validRows.length) return
    const warn = validation.rowIssues.length
      ? `\n\nCatatan: ${validation.rowIssues.length} baris bermasalah akan dilewati.`
      : ''
    if (!window.confirm(`Terapkan ${validation.validRows.length} baris valid ke ${schema.pageTitle}?${warn}`)) return
    setApplying(true)
    setImportError('')
    try {
      const res = await onImportRows(validation.validRows)
      const failedCount = validation.rowIssues.length + (res.skipped || 0)
      await recordBidirectionalImportAudit(schema, {
        fileName: fileName || `${schema.filePrefix}.xlsx`,
        bytes: fileBytes || undefined,
        totalRows: validation.totalRows,
        failedRows: failedCount,
        status: failedCount === 0 ? 'BERHASIL' : res.applied > 0 ? 'SEBAGIAN' : 'GAGAL',
        user,
      })
      const summary = res.message || `Impor ${schema.pageTitle} selesai: ${res.applied} baris diterapkan${failedCount ? `, ${failedCount} dilewati/gagal` : ''}.`
      onStatus?.(summary)
      setImportOpen(false)
    } catch (cause) {
      const errMsg = cause instanceof Error ? cause.message : 'Penerapan impor Excel gagal.'
      setImportError(errMsg)
      await recordBidirectionalImportAudit(schema, {
        fileName: fileName || `${schema.filePrefix}.xlsx`,
        bytes: fileBytes || undefined,
        totalRows: validation.totalRows,
        failedRows: validation.totalRows,
        status: 'GAGAL',
        user,
      })
    } finally {
      setApplying(false)
    }
  }

  const canApply = Boolean(
    onImportRows &&
    validation &&
    validation.errors.length === 0 &&
    validation.validRows.length > 0 &&
    !applying,
  )

  return (
    <>
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <button
          type="button"
          disabled={busy || !allRows.length}
          onClick={() => void handleExport('all')}
          title={`Ekspor semua data ${schema.pageTitle} (${schema.formatVersion})`}
        >
          Ekspor Excel ({allRows.length})
        </button>
        {hasFilterDiff && (
          <button
            type="button"
            disabled={busy || !filteredRows?.length}
            onClick={() => void handleExport('filtered')}
            title={`Ekspor hanya data tersaring (${filteredRows?.length || 0} baris)`}
          >
            Ekspor Tersaring ({filteredRows?.length || 0})
          </button>
        )}
        {showTemplate && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const exported = downloadTemplateExcel(schema)
              onStatus?.(`Templat diunduh: ${exported}`)
            }}
            title={`Unduh templat impor ${schema.pageTitle} (${schema.formatVersion})`}
          >
            Templat Excel
          </button>
        )}
        {onImportRows && (
          <button
            type="button"
            disabled={busy}
            onClick={openImportModal}
            title={`Unggah balik berkas hasil ekspor atau templat ${schema.pageTitle} (${schema.formatVersion})`}
          >
            Impor Balik Excel
          </button>
        )}
      </span>

      {onImportRows && (
        <Modal
          open={importOpen}
          title={`Impor Balik Excel — ${schema.pageTitle} (${schema.formatVersion})`}
          width={860}
          onCancel={() => { if (!applying) setImportOpen(false) }}
          footer={[
            <Button key="tpl" disabled={applying} onClick={() => {
              const exported = downloadTemplateExcel(schema)
              onStatus?.(`Templat diunduh: ${exported}`)
            }}>
              Unduh Templat ({schema.formatVersion})
            </Button>,
            <Button key="cancel" disabled={applying} onClick={() => setImportOpen(false)}>
              Tutup
            </Button>,
            <Button key="apply" type="primary" loading={applying} disabled={!canApply} onClick={() => void handleApplyImport()}>
              {applying ? 'Menerapkan…' : `Terapkan ${validation?.validRows.length || 0} Baris Valid`}
            </Button>,
          ]}
        >
          <div style={{ display: 'grid', gap: 12 }}>
            <Alert
              type="info"
              showIcon
              message="Format Tukar Data Satu Arah & Dua Arah (Ekspor = Impor)"
              description={`Unggah langsung berkas hasil Ekspor Excel atau Templat halaman ${schema.pageTitle} (versi ${schema.formatVersion}) tanpa mengubah susunan kolom. Semua tanggal mengikuti WIT (YYYY-MM-DD).`}
            />

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls"
                disabled={applying}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  void handleFileSelected(f)
                  e.target.value = ''
                }}
              />
              {fileName && <Tag color="green">{fileName}</Tag>}
            </div>

            {importError && <Alert type="error" showIcon message={importError} />}

            {validation && validation.errors.length > 0 && (
              <Alert
                type="error"
                showIcon
                message="Berkas ditolak — format tidak cocok"
                description={
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {validation.errors.map((err, i) => <li key={i}>{err}</li>)}
                  </ul>
                }
              />
            )}

            {validation && validation.errors.length === 0 && (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Tag color="blue">Total baris: {validation.totalRows}</Tag>
                  <Tag color="green">Valid: {validation.validRows.length}</Tag>
                  <Tag color={validation.rowIssues.length ? 'red' : 'default'}>Bermasalah: {validation.rowIssues.length}</Tag>
                  {validation.formatVersion && <Tag>Versi: {validation.formatVersion}</Tag>}
                </div>

                {validation.rowIssues.length > 0 && (
                  <div style={{ maxHeight: 180, overflow: 'auto', border: '1px solid #fecaca', borderRadius: 8, padding: 8, background: '#fef2f2' }}>
                    <strong style={{ display: 'block', marginBottom: 6, color: '#991b1b' }}>Laporan Baris Bermasalah ({validation.rowIssues.length})</strong>
                    <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                      <thead><tr><th align="left">Baris</th><th align="left">Kolom</th><th align="left">Keterangan</th></tr></thead>
                      <tbody>
                        {validation.rowIssues.slice(0, 50).map((issue, idx) => (
                          <tr key={idx}>
                            <td>#{issue.rowNumber}</td>
                            <td><code>{issue.column}</code></td>
                            <td>{issue.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {validation.validRows.length > 0 && (
                  <div style={{ maxHeight: 240, overflow: 'auto', border: '1px solid #e2e8e4', borderRadius: 8 }}>
                    <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: '#f5f7f4' }}>
                          {schema.columns.map(col => (
                            <th key={col.key} style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid #e2e8e4', whiteSpace: 'nowrap' }}>{col.header}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {validation.validRows.slice(0, 25).map((row, rIdx) => (
                          <tr key={rIdx}>
                            {schema.columns.map(col => (
                              <td key={col.key} style={{ padding: '5px 8px', borderBottom: '1px solid #eef2ef', whiteSpace: 'nowrap' }}>
                                {typeof row[col.key] === 'boolean' ? (row[col.key] ? 'AKTIF' : 'NONAKTIF') : String(row[col.key] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {validation.validRows.length > 25 && (
                      <div style={{ padding: 6, fontSize: 12, color: '#5c6b62' }}>
                        Menampilkan 25 dari {validation.validRows.length} baris valid…
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
