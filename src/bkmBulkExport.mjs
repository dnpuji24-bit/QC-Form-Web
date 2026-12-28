// Pure PKZIP 2.0 (STORE method) builder and filename/target helpers for BKM bulk downloads.
// Zero external dependencies; UTF-8 filenames (flag 0x0800) with IEEE CRC-32 checksums.

const textEncoder = new TextEncoder()

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(dateInput) {
  const d = dateInput instanceof Date && !Number.isNaN(dateInput.getTime()) ? dateInput : new Date()
  const year = Math.min(2107, Math.max(1980, d.getFullYear()))
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hours = d.getHours()
  const minutes = d.getMinutes()
  const seconds = Math.floor(d.getSeconds() / 2)
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f)
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f)
  return { dosTime, dosDate }
}

/**
 * Builds a valid PKZIP 2.0 archive using STORE (uncompressed, method 0).
 * Ideal for bundling already-compressed .xlsx files with full compatibility on Windows/macOS/Android.
 */
export function buildStoreZip(entries) {
  const list = Array.isArray(entries) ? entries : []
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of list) {
    const nameBytes = textEncoder.encode(String(entry.name || 'file.bin'))
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0)
    const crc = crc32(data)
    const size = data.length
    const { dosTime, dosDate } = dosDateTime(entry.modifiedAt)

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(localHeader.buffer)
    lv.setUint32(0, 0x04034b50, true) // Local file header signature
    lv.setUint16(4, 20, true)         // Version needed to extract (2.0)
    lv.setUint16(6, 0x0800, true)     // General purpose bit flag (UTF-8)
    lv.setUint16(8, 0, true)          // Compression method: STORE
    lv.setUint16(10, dosTime, true)   // Last mod file time
    lv.setUint16(12, dosDate, true)   // Last mod file date
    lv.setUint32(14, crc, true)       // CRC-32
    lv.setUint32(18, size, true)      // Compressed size
    lv.setUint32(22, size, true)      // Uncompressed size
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)         // Extra field length
    localHeader.set(nameBytes, 30)

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(centralHeader.buffer)
    cv.setUint32(0, 0x02014b50, true) // Central file header signature
    cv.setUint16(4, 20, true)         // Version made by
    cv.setUint16(6, 20, true)         // Version needed to extract
    cv.setUint16(8, 0x0800, true)     // General purpose bit flag (UTF-8)
    cv.setUint16(10, 0, true)         // Compression method: STORE
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)         // Extra field length
    cv.setUint16(32, 0, true)         // File comment length
    cv.setUint16(34, 0, true)         // Disk number start
    cv.setUint16(36, 0, true)         // Internal file attributes
    cv.setUint32(38, 0, true)         // External file attributes
    cv.setUint32(42, offset, true)    // Relative offset of local header
    centralHeader.set(nameBytes, 46)

    localParts.push(localHeader, data)
    centralParts.push(centralHeader)
    offset += localHeader.length + data.length
  }

  const centralOffset = offset
  let centralSize = 0
  for (const part of centralParts) centralSize += part.length

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, list.length, true)
  ev.setUint16(10, list.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, centralOffset, true)
  ev.setUint16(20, 0, true)

  const totalLength = centralOffset + centralSize + eocd.length
  const output = new Uint8Array(totalLength)
  let cursor = 0
  for (const part of localParts) {
    output.set(part, cursor)
    cursor += part.length
  }
  for (const part of centralParts) {
    output.set(part, cursor)
    cursor += part.length
  }
  output.set(eocd, cursor)
  return output
}

export function sanitizeBkmFilePart(value, maxLen = 40) {
  const cleaned = String(value ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  if (!cleaned) return ''
  return cleaned.slice(0, Math.max(1, maxLen)).replace(/^[-.]+|[-.]+$/g, '')
}

export function buildBkmBulkFileName(report = {}, index = 0, usedNames = undefined) {
  const datePart = sanitizeBkmFilePart(report.date, 16) || `rekap-${index + 1}`
  const companyPart = sanitizeBkmFilePart(report.company, 20)
  const divisionPart = sanitizeBkmFilePart(report.division, 20)
  const numberPart = sanitizeBkmFilePart(report.number, 24)
  const inputterPart = sanitizeBkmFilePart(report.inputtedByLabel, 28)

  const segments = [`Rekap-BKM-${datePart}`]
  if (companyPart) segments.push(companyPart)
  if (divisionPart) segments.push(divisionPart)
  if (numberPart) segments.push(`No-${numberPart}`)
  if (inputterPart) segments.push(inputterPart)

  const base = segments.join('_')
  let candidate = `${base}.xlsx`
  if (usedNames instanceof Set) {
    let suffix = 2
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}.xlsx`
      suffix++
    }
    usedNames.add(candidate.toLowerCase())
  }
  return candidate
}

export function buildBkmBulkArchiveName(ext, dateFrom, dateTo, count) {
  const safeExt = ext === 'pdf' ? 'pdf' : 'zip'
  const from = sanitizeBkmFilePart(dateFrom, 16) || 'tanggal'
  const to = sanitizeBkmFilePart(dateTo, 16) || from
  const safeCount = Math.max(0, Number(count) || 0)
  const rangePart = from === to ? from : `${from}_sd_${to}`
  return `Rekap-BKM-Bulk_${rangePart}_(${safeCount}-rekap).${safeExt}`
}

export function resolveBkmBulkTargets(saved = [], selectedIds = []) {
  const list = Array.isArray(saved) ? saved : []
  const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds : [])
  const picked = selectedSet.size > 0 ? list.filter(item => selectedSet.has(item.id)) : list
  const target = picked.length > 0 ? picked : list
  return [...target].sort((a, b) => {
    const byDate = String(a?.date || '').localeCompare(String(b?.date || ''))
    if (byDate !== 0) return byDate
    const byCompany = String(a?.company || '').localeCompare(String(b?.company || ''))
    if (byCompany !== 0) return byCompany
    return String(a?.number || '').localeCompare(String(b?.number || ''), undefined, { numeric: true })
  })
}
