/**
 * Excel & PDF exporters for Permintaan Pengisian BBM (PRD Fase 3).
 * Both formats always carry the exact columns currently visible on screen.
 */
import * as XLSX from 'xlsx'
import { logExcelExchangeAudit } from './excelExchange'
import { archiveExcelToPrivateStorage } from './qcExcelStorageClient'
import {
  BBM_DEFAULT_COLUMNS,
  calculateBbmItemCost,
  calculateBbmTotals,
  formatLiter,
  formatRupiah,
  resolveBbmLocationLabel,
  type BbmColumnKey,
  type BbmRequestDoc,
} from './bbmModel.mjs'
import type { User } from './types'
import { formatWitTimestamp, witToday } from './witTime.mjs'

const META_SHEET = '_META'

export async function exportBbmExcel(
  requests: BbmRequestDoc[],
  visibleKeys: BbmColumnKey[],
  user?: Pick<User, 'username' | 'fullName' | 'firebaseUid'>,
): Promise<string> {
  const activeCols = BBM_DEFAULT_COLUMNS.filter(c => visibleKeys.includes(c.key))
  const headers = ['tanggal', 'lokasi', 'pengisian_luar', 'status', 'pelapor', ...activeCols.map(c => c.key)]
  const rows: Array<Array<string | number>> = []

  for (const req of requests) {
    const loc = resolveBbmLocationLabel(req)
    for (const item of req.items || []) {
      const unitPrice = item.harga_saat_itu > 0 ? item.harga_saat_itu : req.harga_saat_itu
      const cost = calculateBbmItemCost(item, unitPrice)
      const valMap: Record<BbmColumnKey, string | number> = {
        kode_unit: item.kode_unit,
        jam: item.jam,
        liter_diminta: item.liter_diminta,
        liter_aktual: item.liter_aktual,
        harga_saat_itu: unitPrice,
        biaya: cost,
        keterangan: item.keterangan,
      }
      rows.push([
        req.tanggal,
        loc,
        req.pengisian_luar ? 'YA' : 'TIDAK',
        req.status.toUpperCase(),
        req.username,
        ...activeCols.map(c => valMap[c.key]),
      ])
    }
  }

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...rows]), 'Permintaan_BBM')
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['key', 'value'],
      ['pageKey', 'permintaan_bbm'],
      ['formatVersion', 'v1'],
      ['timezone', 'Asia/Jayapura'],
      ['exportedAtWit', formatWitTimestamp(Date.now())],
    ]),
    META_SHEET,
  )

  const fileName = `Permintaan_BBM_${witToday()}.xlsx`
  XLSX.writeFile(wb, fileName)
  const workbookBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  const archived = await archiveExcelToPrivateStorage({
    direction: 'export',
    pageKey: 'permintaan_bbm',
    formatVersion: 'v1',
    fileName,
    bytes: workbookBytes,
  })
  await logExcelExchangeAudit({
    user,
    modul: 'permintaan_bbm',
    jenis: 'ekspor',
    berkas: fileName,
    versiFormat: 'v1',
    jumlahBaris: rows.length,
    jumlahGagal: 0,
    status: 'BERHASIL',
    berkasStoragePath: archived?.objectPath,
    storageBucket: archived?.bucket,
  })
  return fileName
}

export async function exportBbmPdf(
  request: BbmRequestDoc,
  visibleKeys: BbmColumnKey[],
): Promise<string> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 14
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - margin * 2
  let y = 16

  doc.setFillColor(22, 121, 74)
  doc.rect(margin, y - 6, usableW, 11, 'F')
  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.text('PERMINTAAN & AKTUAL PENGISIAN BBM', margin + 3, y + 1)

  y += 11
  doc.setTextColor(27, 42, 34)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9.5)
  doc.text(`Tanggal (WIT): ${request.tanggal}   |   Status: ${request.status.toUpperCase()}`, margin, y)
  y += 5.5
  doc.text(`Lokasi: ${resolveBbmLocationLabel(request)}   |   Pelapor: ${request.username || '—'}`, margin, y)
  y += 5.5
  doc.text(`Harga BBM Berlaku: ${formatRupiah(request.harga_saat_itu)} / Liter`, margin, y)
  y += 7

  const activeCols = BBM_DEFAULT_COLUMNS.filter(c => visibleKeys.includes(c.key))
  const colW = usableW / Math.max(1, activeCols.length)

  // Table header
  doc.setFillColor(231, 243, 236)
  doc.rect(margin, y - 4.5, usableW, 7.5, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  activeCols.forEach((col, idx) => {
    doc.text(col.label, margin + idx * colW + 1.5, y)
  })
  y += 6.5

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  for (const item of request.items || []) {
    if (y > 270) {
      doc.addPage()
      y = 18
    }
    const unitPrice = item.harga_saat_itu > 0 ? item.harga_saat_itu : request.harga_saat_itu
    const cost = calculateBbmItemCost(item, unitPrice)
    const cells: Record<BbmColumnKey, string> = {
      kode_unit: item.kode_unit || '—',
      jam: item.jam || '—',
      liter_diminta: formatLiter(item.liter_diminta),
      liter_aktual: formatLiter(item.liter_aktual),
      harga_saat_itu: formatRupiah(unitPrice),
      biaya: formatRupiah(cost),
      keterangan: item.keterangan || '—',
    }
    activeCols.forEach((col, idx) => {
      const txt = doc.splitTextToSize(cells[col.key], colW - 3)[0] || ''
      doc.text(txt, margin + idx * colW + 1.5, y)
    })
    doc.setDrawColor(226, 232, 228)
    doc.line(margin, y + 2, margin + usableW, y + 2)
    y += 6.5
  }

  y += 4
  const totals = calculateBbmTotals(request.items || [], request.harga_saat_itu)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9.5)
  doc.text(
    `Total Diminta: ${formatLiter(totals.totalLiterDiminta)}   |   Total Aktual: ${formatLiter(totals.totalLiterAktual)}   |   Total Biaya: ${formatRupiah(totals.totalBiaya)}`,
    margin,
    y,
  )
  if (request.catatan) {
    y += 6
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.text(`Catatan: ${request.catatan}`, margin, y)
  }

  const fileName = `Permintaan_BBM_${request.tanggal}_${request.id_permintaan}.pdf`
  doc.save(fileName)
  return fileName
}
