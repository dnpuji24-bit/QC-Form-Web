export interface AuditChangeItem {
  fieldKey: string
  label: string
  before: string
  after: string
  text: string
}

export interface AuditChangeSummary {
  kind: 'structured' | 'fallback'
  subject: string
  items: AuditChangeItem[]
  fallbackText: string
}

export declare function isSecretAuditField(fieldKey: unknown): boolean
export declare function fieldLabelId(fieldKey: unknown): string
export declare function formatRoleLabel(value: unknown): string
export declare function formatAuditValue(
  value: unknown,
  options?: { fieldKey?: string; valueKind?: string },
): string
export declare function buildObjectDiffItems(
  beforeInput: unknown,
  afterInput: unknown,
): AuditChangeItem[]
export declare function summarizeAuditLogChanges(
  log?: Record<string, unknown>,
): AuditChangeSummary
