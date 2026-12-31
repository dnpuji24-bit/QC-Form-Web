import type * as XLSX from 'xlsx'

export type ExcelColumnType = 'string' | 'number' | 'date_wit' | 'boolean' | 'choice'

export type ExcelColumnDef = {
  key: string
  header: string
  type: ExcelColumnType
  required?: boolean
  choices?: string[]
  pattern?: RegExp
  patternMessage?: string
  uppercase?: boolean
  note?: string
  example: string | number | boolean
}

export type ExcelPageSchema = {
  pageKey: string
  pageTitle: string
  formatVersion: string
  sheetName: string
  filePrefix: string
  columns: ExcelColumnDef[]
}

export type ExcelRowIssue = {
  rowNumber: number
  column: string
  message: string
}

export type ExcelValidationResult = {
  ok: boolean
  errors: string[]
  rowIssues: ExcelRowIssue[]
  validRows: Record<string, string | number | boolean>[]
  totalRows: number
  formatVersion: string
  pageKey: string
}

export type NormalizedNikResult = {
  nik: string
  raw: string
  empty: boolean
  valid: boolean
  problematic: boolean
  reason: string
}

export type EmployeeValidationInput = {
  employeeIdRaw: unknown
  fullNameRaw: unknown
  jobTitleRaw?: unknown
  supervisorEmployeeIdRaw?: unknown
  supervisorNameRaw?: unknown
  unitCodeRaw?: unknown
  frontRaw?: unknown
  shiftRaw?: unknown
  reserveStatusRaw?: unknown
}

export type EmployeeValidationOutput = {
  invalid: boolean
  incomplete: boolean
  needsReview: boolean
  missingOptionalFields: string[]
  issues: Array<{ column: string; message: string }>
  warnings: string[]
  record: {
    employeeId: string
    fullName: string
    jobTitle: string
    supervisorEmployeeId: string
    supervisorName: string
    unitCode: string
    front: string
    frontRaw: string
    shift: string
    shiftRaw: string
    reserveStatus: string
  }
}

export declare function normalizeEmployeeNik(raw: unknown, label?: string): NormalizedNikResult

export declare function extractWorksheetNikCellValue(
  sheet: XLSX.WorkSheet | undefined,
  rowIndex: number,
  colIndex: number,
  fallbackRaw: unknown,
): unknown

export declare function validateAndNormalizeEmployeeRecord(
  input: EmployeeValidationInput,
): EmployeeValidationOutput

export declare function buildPageWorkbook(
  schema: ExcelPageSchema,
  rows: Array<Record<string, unknown>>,
  includeGuide?: boolean,
): XLSX.WorkBook

export declare function validateImportWorkbook(
  buffer: ArrayBuffer | Uint8Array,
  schema: ExcelPageSchema,
): ExcelValidationResult

export declare function assertSchemaRoundTrip(
  schema: ExcelPageSchema,
  sampleRows?: Array<Record<string, unknown>>,
): ExcelValidationResult

export declare const SCHEMA_MASTER_PADDOCK: ExcelPageSchema
export declare const SCHEMA_MASTER_ACTIVITY: ExcelPageSchema
export declare const SCHEMA_MASTER_RESOURCE: ExcelPageSchema
export declare const SCHEMA_MASTER_KARYAWAN: ExcelPageSchema
export declare const SCHEMA_COMPANY_PREFIX: ExcelPageSchema
export declare const SCHEMA_MASTER_UNIT: ExcelPageSchema
export declare const SCHEMA_UNIT_DISPATCH: ExcelPageSchema
export declare const SCHEMA_MONTHLY_PLAN: ExcelPageSchema
export declare const SCHEMA_DAILY_PLAN: ExcelPageSchema
export declare const SCHEMA_ACTUAL_PLAN: ExcelPageSchema
export declare const SCHEMA_REKONSILIASI: ExcelPageSchema
export declare const SCHEMA_BBM_REQUEST: ExcelPageSchema
export declare const SCHEMA_MATERIAL_WITHDRAWAL: ExcelPageSchema
export declare const ALL_EXCEL_SCHEMAS: ExcelPageSchema[]
