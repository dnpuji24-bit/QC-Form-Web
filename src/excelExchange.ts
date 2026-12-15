/**
 * Browser Excel Export/Template wrapper & Firestore `import_batch` audit logger.
 * Re-exports pure schema/validation functions from `excelExchangeCore.mjs`.
 */
import * as XLSX from 'xlsx'
import { addDoc, collection, serverTimestamp } from 'firebase/firestore'
import { firebaseAuth, firestoreDb } from './firebase'
import type { User } from './types'
import { formatWitTimestamp, witToday } from './witTime.mjs'
import { buildPageWorkbook, type ExcelPageSchema } from './excelExchangeCore.mjs'
import { archiveExcelToPrivateStorage } from './qcExcelStorageClient'

export {
  buildPageWorkbook,
  validateImportWorkbook,
  assertSchemaRoundTrip,
  SCHEMA_MASTER_PADDOCK,
  SCHEMA_MASTER_ACTIVITY,
  SCHEMA_MASTER_RESOURCE,
  SCHEMA_MASTER_KARYAWAN,
  SCHEMA_COMPANY_PREFIX,
  SCHEMA_MASTER_UNIT,
  SCHEMA_UNIT_DISPATCH,
  SCHEMA_MONTHLY_PLAN,
  SCHEMA_DAILY_PLAN,
  SCHEMA_ACTUAL_PLAN,
  SCHEMA_REKONSILIASI,
  SCHEMA_BBM_REQUEST,
  SCHEMA_MATERIAL_WITHDRAWAL,
  ALL_EXCEL_SCHEMAS,
  type ExcelColumnType,
  type ExcelColumnDef,
  type ExcelPageSchema,
  type ExcelRowIssue,
  type ExcelValidationResult,
} from './excelExchangeCore.mjs'

export async function logExcelExchangeAudit(input: {
  user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>
  modul: string
  jenis: 'impor' | 'ekspor'
  berkas: string
  versiFormat: string
  jumlahBaris: number
  jumlahGagal: number
  status: 'BERHASIL' | 'SEBAGIAN' | 'GAGAL'
  berkasStoragePath?: string
  storageBucket?: string
}): Promise<void> {
  const db = firestoreDb
  if (!db || !firebaseAuth?.currentUser) return
  try {
    await addDoc(collection(db, 'import_batch'), {
      username: input.user?.username || input.user?.fullName || firebaseAuth.currentUser.email || 'user',
      uid: firebaseAuth.currentUser.uid,
      modul: input.modul,
      jenis: input.jenis,
      berkas: input.berkas,
      versi_format: input.versiFormat,
      jumlah_baris: input.jumlahBaris,
      jumlah_gagal: input.jumlahGagal,
      status: input.status,
      ...(input.berkasStoragePath ? { berkas_storage_path: input.berkasStoragePath } : {}),
      ...(input.storageBucket ? { storage_bucket: input.storageBucket } : {}),
      retention_state: 'full',
      waktu_wit: formatWitTimestamp(Date.now()),
      tanggal_wit: witToday(),
      waktu: serverTimestamp(),
    })
  } catch {
    // Non-blocking audit log so export/download still works offline or prior to rules deploy.
  }
}

export async function exportPageExcel(
  schema: ExcelPageSchema,
  rows: Array<Record<string, unknown>>,
  options: {
    scope: 'all' | 'filtered'
    user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>
  },
): Promise<string> {
  const wb = buildPageWorkbook(schema, rows, true)
  const suffix = options.scope === 'filtered' ? 'tersaring' : 'semua'
  const fileName = `${schema.filePrefix}_${suffix}_${witToday()}.xlsx`
  XLSX.writeFile(wb, fileName)
  const workbookBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  const archived = await archiveExcelToPrivateStorage({
    direction: 'export',
    pageKey: schema.pageKey,
    formatVersion: schema.formatVersion,
    fileName,
    bytes: workbookBytes,
  })
  await logExcelExchangeAudit({
    user: options.user,
    modul: schema.pageKey,
    jenis: 'ekspor',
    berkas: fileName,
    versiFormat: schema.formatVersion,
    jumlahBaris: rows.length,
    jumlahGagal: 0,
    status: 'BERHASIL',
    berkasStoragePath: archived?.objectPath,
    storageBucket: archived?.bucket,
  })
  return fileName
}

export function downloadTemplateExcel(schema: ExcelPageSchema): string {
  const exampleRow = Object.fromEntries(schema.columns.map(c => [c.key, c.example]))
  const wb = buildPageWorkbook(schema, [exampleRow], true)
  const fileName = `Templat_${schema.filePrefix}_${schema.formatVersion}.xlsx`
  XLSX.writeFile(wb, fileName)
  return fileName
}

export async function recordBidirectionalImportAudit(
  schema: ExcelPageSchema,
  options: {
    fileName: string
    bytes?: ArrayBuffer
    totalRows: number
    failedRows: number
    status: 'BERHASIL' | 'SEBAGIAN' | 'GAGAL'
    user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>
  },
): Promise<void> {
  const archived = options.bytes
    ? await archiveExcelToPrivateStorage({
        direction: 'import',
        pageKey: schema.pageKey,
        formatVersion: schema.formatVersion,
        fileName: options.fileName,
        bytes: options.bytes,
      })
    : null
  await logExcelExchangeAudit({
    user: options.user,
    modul: schema.pageKey,
    jenis: 'impor',
    berkas: options.fileName,
    versiFormat: schema.formatVersion,
    jumlahBaris: options.totalRows,
    jumlahGagal: options.failedRows,
    status: options.status,
    berkasStoragePath: archived?.objectPath,
    storageBucket: archived?.bucket,
  })
}
