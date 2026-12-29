export const WA_SAFE_ENCODED_LIMIT = 4500
export const WA_EMPTY_CHAT_URL = 'https://api.whatsapp.com/send?text='

/**
 * Builds a WhatsApp share URL safely.
 * When the URL-encoded text exceeds WA_SAFE_ENCODED_LIMIT, returns an empty
 * WhatsApp composer URL so the browser/WhatsApp never truncates or rejects
 * the query string; the caller should copy the full text to the clipboard.
 */
export function buildSafeWhatsAppShare(text) {
  const raw = String(text ?? '')
  const encoded = encodeURIComponent(raw)
  const isLong = encoded.length > WA_SAFE_ENCODED_LIMIT
  return {
    url: isLong ? WA_EMPTY_CHAT_URL : `https://wa.me/?text=${encoded}`,
    isLong,
    charCount: raw.length,
    encodedLength: encoded.length,
  }
}

export function buildLongWhatsAppNotice(label, charCount) {
  const count = Number.isFinite(Number(charCount)) ? Number(charCount).toLocaleString('id-ID') : '0'
  return `Teks ${label} (${count} karakter) melebihi batas link WhatsApp. Seluruh teks otomatis disalin ke clipboard — klik "Salin & Buka WhatsApp ↗" lalu tempel (Paste / Ctrl+V) di chat tujuan agar tidak terpotong.`
}
