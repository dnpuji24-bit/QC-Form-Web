export const WA_SAFE_ENCODED_LIMIT: number
export const WA_EMPTY_CHAT_URL: string

export interface SafeWhatsAppShare {
  url: string
  isLong: boolean
  charCount: number
  encodedLength: number
}

export function buildSafeWhatsAppShare(text: string): SafeWhatsAppShare
export function buildLongWhatsAppNotice(label: string, charCount: number): string
