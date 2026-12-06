/**
 * Reusable Excel Export & Template control (PRD: Ekspor di Semua Halaman Data & Ekspor = Impor).
 * Supports exporting "Semua Data" or "Hanya yang Tersaring" plus downloading the matching template.
 */
import { useState } from 'react'
import {
  downloadTemplateExcel,
  exportPageExcel,
  type ExcelPageSchema,
} from '../excelExchange'
import type { User } from '../types'

type Props = {
  schema: ExcelPageSchema
  allRows: Array<Record<string, unknown>>
  filteredRows?: Array<Record<string, unknown>>
  user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>
  showTemplate?: boolean
  onStatus?: (message: string) => void
}

export default function ExcelExportMenu({
  schema,
  allRows,
  filteredRows,
  user,
  showTemplate = true,
  onStatus,
}: Props) {
  const [busy, setBusy] = useState(false)
  const hasFilterDiff = Boolean(filteredRows && filteredRows.length !== allRows.length)

  async function handleExport(scope: 'all' | 'filtered') {
    const target = scope === 'filtered' && filteredRows ? filteredRows : allRows
    if (!target.length) {
      onStatus?.('Tidak ada data untuk diekspor.')
      return
    }
    setBusy(true)
    try {
      const fileName = await exportPageExcel(schema, target, { scope, user })
      onStatus?.(`Ekspor selesai (${target.length} baris): ${fileName}`)
    } catch (cause) {
      onStatus?.(cause instanceof Error ? cause.message : 'Ekspor Excel gagal.')
    } finally {
      setBusy(false)
    }
  }

  return (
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
            const fileName = downloadTemplateExcel(schema)
            onStatus?.(`Templat diunduh: ${fileName}`)
          }}
          title={`Unduh templat impor ${schema.pageTitle} (${schema.formatVersion})`}
        >
          Templat Excel
        </button>
      )}
    </span>
  )
}
