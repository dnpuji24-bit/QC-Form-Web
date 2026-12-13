/**
 * Excel & PDF exporters for Permintaan Pengisian BBM (PRD Fase 3).
 * Both formats strictly respect visibleKeys — Harga/L and Total Biaya are completely
 * omitted from headers, rows, and totals whenever unchecked.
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
  resolveBbmItemLocation,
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
  const headers = ['tanggal', 'status', 'pelapor', ...activeCols.map(c => c.key)]
  const rows: Array<Array<string | number>> = []

  for (const req of requests) {
    for (const item of req.items || []) {
      const unitPrice = item.harga_saat_itu > 0 ? item.harga_saat_itu : req.harga_saat_itu
      const cost = calculateBbmItemCost(item, unitPrice)
      const valMap: Record<BbmColumnKey, string | number> = {
        kode_unit: item.kode_unit,
        lokasi: resolveBbmItemLocation(item, req),
        jam: item.jam,
        liter_diminta: item.liter_diminta,
        liter_aktual: item.liter_aktual,
        harga_saat_itu: unitPrice,
        biaya: cost,
        keterangan: item.keterangan || '',
      }
      rows.push([
        req.tanggal,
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
  const show = new Set(visibleKeys)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 14
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - margin * 2
  let y = 16

  doc.setFillColor(4, 102, 69)
  doc.rect(margin, y - 6, usableW, 11, 'F')
  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.text('PERMINTAAN & AKTUAL PENGISIAN BBM', margin + 3, y + 1)

  y += 11
  doc.setTextColor(0, 31, 31)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9.5)
  doc.text(`Tanggal (WIT): ${request.tanggal}   |   Status: ${request.status.toUpperCase()}   |   Pelapor: ${request.username || '—'}`, margin, y)
  if (show.has('lokasi')) {
    y += 5.5
    doc.text(`Lokasi: ${resolveBbmLocationLabel(request)}`, margin, y)
  }
  if (show.has('harga_saat_itu')) {
    y += 5.5
    doc.text(`Harga BBM Berlaku: ${formatRupiah(request.harga_saat_itu)} / Liter`, margin, y)
  }
  y += 7

  const activeCols = BBM_DEFAULT_COLUMNS.filter(c => show.has(c.key))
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
      lokasi: resolveBbmItemLocation(item, request),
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

  const totals = calculateBbmTotals(request.items || [], request.harga_saat_itu)
  const summaryParts: string[] = []
  if (show.has('liter_diminta')) summaryParts.push(`Total Diminta: ${formatLiter(totals.totalLiterDiminta)}`)
  if (show.has('liter_aktual')) summaryParts.push(`Total Aktual: ${formatLiter(totals.totalLiterAktual)}`)
  if (show.has('biaya')) summaryParts.push(`Total Biaya: ${formatRupiah(totals.totalBiaya)}`)
  if (summaryParts.length) {
    y += 4
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9.5)
    doc.text(summaryParts.join('   |   '), margin, y)
  }

  const fileName = `Permintaan_BBM_${request.tanggal}_${request.id_permintaan || 'draft'}.pdf`
  doc.save(fileName)
  return fileName
}