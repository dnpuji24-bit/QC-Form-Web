// Server-side append-only proof for locked audit collections against LOCAL Firestore Emulator.
// Follows the project's @firebase/rules-unit-testing pattern (initializeTestEnvironment, assertSucceeds, assertFails).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp } from 'firebase/firestore'

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
const env = await initializeTestEnvironment({
  projectId: 'demo-qc-activity-logs-readonly',
  firestore: { host: '127.0.0.1', port: 8085, rules },
})

const ownerUid = 'owner-audit-proof'
const asistenUid = 'asisten-audit-proof'
const adminFinalUid = 'admin-final-audit-proof'
const targetUid = 'target-user-audit-proof'
const results = []

function record(collectionName, operation, actor, expected, actual) {
  results.push({ collectionName, operation, actor, expected, actual })
}

try {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore()
    await setDoc(doc(db, 'users', ownerUid), {
      role: 'owner', username: 'owner_proof', fullName: 'Owner Proof',
      email: 'owner@proof.test', status: 'approved', active: true,
    })
    await setDoc(doc(db, 'users', asistenUid), {
      role: 'asisten', username: 'asisten_proof', fullName: 'Asisten Proof',
      email: 'asisten@proof.test', status: 'approved', active: true,
    })
    await setDoc(doc(db, 'users', adminFinalUid), {
      role: 'admin', username: 'admin_final_proof', fullName: 'Admin Final Proof',
      email: 'admin.final@proof.test', status: 'approved', active: true,
    })
    await setDoc(doc(db, 'users', targetUid), {
      role: 'manager', username: 'target_proof', fullName: 'Target Proof',
      email: 'target@proof.test', status: 'approved', active: true,
    })
    await setDoc(doc(db, 'role_access', 'asisten'), {
      role: 'asisten',
      permissions: {
        qc_spraying: 'edit',
        qc_records: 'view',
        qc_logs: 'view',
        data_master_employees: 'edit',
        ubah_rekaman_final: 'none',
      },
    })
    await setDoc(doc(db, 'role_access', 'admin'), {
      role: 'admin',
      permissions: {
        qc_records: 'edit',
        qc_logs: 'view',
        ubah_rekaman_final: 'edit',
      },
    })
  })

  const owner = env.authenticatedContext(ownerUid, { email: 'owner@proof.test' }).firestore()
  const asisten = env.authenticatedContext(asistenUid, { email: 'asisten@proof.test' }).firestore()
  const adminWithFinalPerm = env.authenticatedContext(adminFinalUid, { email: 'admin.final@proof.test' }).firestore()
  const noAuth = env.unauthenticatedContext().firestore()

  // =========================================================================
  // 1. qc_admin_audit (PR #72 append-only lock)
  // =========================================================================
  {
    const col = 'qc_admin_audit'
    const auditId = 'ua_' + '1'.repeat(32)
    const auditPayload = {
      actorUid: ownerUid,
      action: 'setRole',
      target: targetUid,
      before: 'manager',
      after: 'asisten',
      createdAt: serverTimestamp(),
    }
    const batch = writeBatch(owner)
    batch.update(doc(owner, 'users', targetUid), {
      role: 'asisten',
      adminUpdatedBy: ownerUid,
      adminUpdatedAt: serverTimestamp(),
      adminAuditId: auditId,
    })
    batch.set(doc(owner, col, auditId), auditPayload)
    await assertSucceeds(batch.commit())
    record(col, 'create', 'owner (atomic batch)', 'ALLOW', 'ALLOW')

    // Update existing (non-owner + owner) -> DENY
    await assertFails(updateDoc(doc(asisten, col, auditId), { after: 'owner' }))
    record(col, 'update', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(owner, col, auditId), { after: 'owner' }))
    record(col, 'update', 'owner', 'DENY', 'DENY')

    // Delete existing (non-owner + owner) -> DENY
    await assertFails(deleteDoc(doc(asisten, col, auditId)))
    record(col, 'delete', 'asisten', 'DENY', 'DENY')
    await assertFails(deleteDoc(doc(owner, col, auditId)))
    record(col, 'delete', 'owner', 'DENY', 'DENY')

    // Overwrite existing with setDoc (standalone & atomic batch reuse) -> DENY
    await assertFails(setDoc(doc(asisten, col, auditId), auditPayload))
    record(col, 'overwrite (setDoc)', 'asisten', 'DENY', 'DENY')
    await assertFails(setDoc(doc(owner, col, auditId), { ...auditPayload, after: 'pengunjung' }))
    const overwriteBatch = writeBatch(owner)
    overwriteBatch.update(doc(owner, 'users', targetUid), {
      role: 'pengunjung',
      adminUpdatedBy: ownerUid,
      adminUpdatedAt: serverTimestamp(),
      adminAuditId: auditId,
    })
    overwriteBatch.set(doc(owner, col, auditId), { ...auditPayload, before: 'asisten', after: 'pengunjung' })
    await assertFails(overwriteBatch.commit())
    record(col, 'overwrite (setDoc/batch)', 'owner', 'DENY', 'DENY')

    // Unauthenticated write -> DENY
    await assertFails(setDoc(doc(noAuth, col, 'ua_' + '9'.repeat(32)), auditPayload))
    await assertFails(updateDoc(doc(noAuth, col, auditId), { after: 'hacked' }))
    await assertFails(deleteDoc(doc(noAuth, col, auditId)))
    record(col, 'write (unauthenticated)', 'unauthenticated', 'DENY', 'DENY')
  }

  // =========================================================================
  // 2. qc_operational_audit (PR #72 append-only lock)
  // =========================================================================
  {
    const col = 'qc_operational_audit'
    const recordId = 'qc-v2-proof-001'
    const rev = 'rev-proof-001'
    const auditId = `${recordId}:${rev}`
    const opPayload = {
      recordId,
      revision: rev,
      actorUid: asistenUid,
      username: 'asisten_proof',
      formType: 'spray',
      saveType: 'draft',
      createdAt: serverTimestamp(),
    }
    const batch = writeBatch(asisten)
    batch.set(doc(asisten, 'qc_records', recordId), {
      id: recordId,
      ownerUid: asistenUid,
      inputtedBy: 'asisten_proof',
      clientRevision: rev,
      operationalSaveId: rev,
      formType: 'spray',
      saveType: 'draft',
      date: '2026-12-10',
      updatedAt: serverTimestamp(),
    })
    batch.set(doc(asisten, col, auditId), opPayload)
    await assertSucceeds(batch.commit())
    record(col, 'create', 'asisten (atomic batch)', 'ALLOW', 'ALLOW')

    // Update existing (non-owner + owner) -> DENY
    await assertFails(updateDoc(doc(asisten, col, auditId), { saveType: 'uploaded' }))
    record(col, 'update', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(owner, col, auditId), { saveType: 'uploaded' }))
    record(col, 'update', 'owner', 'DENY', 'DENY')

    // Delete existing (non-owner + owner) -> DENY
    await assertFails(deleteDoc(doc(asisten, col, auditId)))
    record(col, 'delete', 'asisten', 'DENY', 'DENY')
    await assertFails(deleteDoc(doc(owner, col, auditId)))
    record(col, 'delete', 'owner', 'DENY', 'DENY')

    // Overwrite existing with setDoc -> DENY
    await assertFails(setDoc(doc(asisten, col, auditId), opPayload))
    record(col, 'overwrite (setDoc)', 'asisten', 'DENY', 'DENY')
    await assertFails(setDoc(doc(owner, col, auditId), { ...opPayload, actorUid: ownerUid, username: 'owner_proof' }))
    record(col, 'overwrite (setDoc)', 'owner', 'DENY', 'DENY')

    // Unauthenticated write -> DENY
    await assertFails(setDoc(doc(noAuth, col, `${recordId}:rev-noauth`), opPayload))
    await assertFails(updateDoc(doc(noAuth, col, auditId), { saveType: 'ready' }))
    await assertFails(deleteDoc(doc(noAuth, col, auditId)))
    record(col, 'write (unauthenticated)', 'unauthenticated', 'DENY', 'DENY')
  }

  // =========================================================================
  // 3. rekaman_ubah (PR #72 append-only lock)
  // =========================================================================
  {
    const col = 'rekaman_ubah'
    const docId = 'ubah-proof-001'
    const ubahPayload = {
      tabel: 'qc_records',
      id_rekaman: 'qc-v2-proof-001',
      kolom: 'actualAreaHa',
      nilai_lama: '10',
      nilai_baru: '12',
      diubah_oleh: 'owner_proof',
      diubah_oleh_uid: ownerUid,
      waktu_wit: '10 Des 2026, 11.00 WIT',
      tanggal_wit: '2026-12-10',
      waktu: serverTimestamp(),
      alasan: 'Koreksi luas lapangan',
    }
    await assertSucceeds(setDoc(doc(owner, col, docId), ubahPayload))
    record(col, 'create', 'owner', 'ALLOW', 'ALLOW')

    // Update existing (non-owner + owner) -> DENY
    await assertFails(updateDoc(doc(asisten, col, docId), { alasan: 'Diubah asisten' }))
    record(col, 'update', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(owner, col, docId), { alasan: 'Diubah owner' }))
    record(col, 'update', 'owner', 'DENY', 'DENY')

    // Delete existing (non-owner + owner) -> DENY
    await assertFails(deleteDoc(doc(asisten, col, docId)))
    record(col, 'delete', 'asisten', 'DENY', 'DENY')
    await assertFails(deleteDoc(doc(owner, col, docId)))
    record(col, 'delete', 'owner', 'DENY', 'DENY')

    // Overwrite existing with setDoc -> DENY
    await assertFails(setDoc(doc(asisten, col, docId), { ...ubahPayload, diubah_oleh: 'asisten_proof', diubah_oleh_uid: asistenUid }))
    record(col, 'overwrite (setDoc)', 'asisten', 'DENY', 'DENY')
    await assertFails(setDoc(doc(owner, col, docId), { ...ubahPayload, nilai_baru: '99' }))
    record(col, 'overwrite (setDoc)', 'owner', 'DENY', 'DENY')

    // Unauthenticated write -> DENY
    await assertFails(setDoc(doc(noAuth, col, 'ubah-proof-noauth'), ubahPayload))
    await assertFails(updateDoc(doc(noAuth, col, docId), { alasan: 'Anomali' }))
    await assertFails(deleteDoc(doc(noAuth, col, docId)))
    record(col, 'write (unauthenticated)', 'unauthenticated', 'DENY', 'DENY')
  }

  // =========================================================================
  // 4. rekaman_hapus (approved narrow exception: Owner-only, one-time, 3 restore columns only)
  // =========================================================================
  {
    const col = 'rekaman_hapus'
    const docId = 'hapus-proof-001'
    const hapusPayload = {
      tabel: 'bbm_requests',
      id_rekaman: 'bbm-proof-001',
      alasan: 'Duplikat input lapangan',
      dihapus_oleh: 'asisten_proof',
      dihapus_oleh_uid: asistenUid,
      waktu_wit: '10 Des 2026, 11.05 WIT',
      waktu: serverTimestamp(),
      dipulihkan_oleh: '',
      waktu_pulih: null,
      snapshot: { id: 'bbm-proof-001' },
    }
    await assertSucceeds(setDoc(doc(asisten, col, docId), hapusPayload))
    record(col, 'create', 'asisten', 'ALLOW', 'ALLOW')

    const validRestoreUpdate = {
      dipulihkan_oleh: 'owner_proof',
      waktu_pulih_wit: '10 Des 2026, 11.10 WIT',
      waktu_pulih: serverTimestamp(),
    }

    // Non-Owner roles MUST be denied even when granted ubah_rekaman_final == 'edit'
    await assertFails(updateDoc(doc(asisten, col, docId), { ...validRestoreUpdate, dipulihkan_oleh: 'asisten_proof' }))
    record(col, 'update (restore mark)', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(adminWithFinalPerm, col, docId), { ...validRestoreUpdate, dipulihkan_oleh: 'admin_final_proof' }))
    record(col, 'update (restore mark)', 'admin (ubah_rekaman_final=edit)', 'DENY', 'DENY')

    // Modifying original fields alone -> DENY for non-Owner and Owner
    await assertFails(updateDoc(doc(asisten, col, docId), { alasan: 'Diubah asisten' }))
    record(col, 'update (original field alone)', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(owner, col, docId), { alasan: 'Diubah owner' }))
    record(col, 'update (original field alone)', 'owner', 'DENY', 'DENY')

    // Modifying ANY original field IN THE SAME OPERATION as the 3 restore columns -> atomic DENY (nothing partially applied)
    const tamperedFields = [
      ['tabel', 'monthly_plans'],
      ['id_rekaman', 'bbm-tampered'],
      ['alasan', 'Alasan dipalsukan bersamaan restore'],
      ['dihapus_oleh', 'pelaku_palsu'],
      ['dihapus_oleh_uid', ownerUid],
      ['waktu_wit', '01 Jan 2026, 00.00 WIT'],
      ['waktu', serverTimestamp()],
      ['snapshot', { id: 'tampered' }],
    ]
    for (const [field, badValue] of tamperedFields) {
      await assertFails(updateDoc(doc(owner, col, docId), { ...validRestoreUpdate, [field]: badValue }))
    }
    record(col, 'update (mixed restore + original field x8)', 'owner', 'DENY', 'DENY')

    // Verify zero partial application occurred after rejected mixed attempts
    const intactBeforeRestore = (await getDoc(doc(owner, col, docId))).data()
    assert.equal(intactBeforeRestore.tabel, 'bbm_requests')
    assert.equal(intactBeforeRestore.id_rekaman, 'bbm-proof-001')
    assert.equal(intactBeforeRestore.alasan, 'Duplikat input lapangan')
    assert.equal(intactBeforeRestore.dihapus_oleh, 'asisten_proof')
    assert.equal(intactBeforeRestore.dipulihkan_oleh, '')
    assert.equal(intactBeforeRestore.waktu_pulih, null)

    // Partial restore (missing required restore column) or whitespace-only values -> DENY even for Owner
    await assertFails(updateDoc(doc(owner, col, docId), { dipulihkan_oleh: 'owner_proof' }))
    await assertFails(updateDoc(doc(owner, col, docId), { ...validRestoreUpdate, dipulihkan_oleh: '   ' }))
    await assertFails(updateDoc(doc(owner, col, docId), { ...validRestoreUpdate, waktu_pulih_wit: '          ' }))
    record(col, 'update (partial / blank restore)', 'owner', 'DENY', 'DENY')

    // Overwriting existing doc with setDoc changing content -> DENY for both non-Owner and Owner
    await assertFails(setDoc(doc(asisten, col, docId), { ...hapusPayload, alasan: 'Timpa asisten' }))
    record(col, 'overwrite (setDoc changing content)', 'asisten', 'DENY', 'DENY')
    await assertFails(setDoc(doc(owner, col, docId), { ...hapusPayload, alasan: 'Timpa owner' }))
    record(col, 'overwrite (setDoc changing content)', 'owner', 'DENY', 'DENY')

    // First restore mark by Owner (3 restore columns only) -> ALLOW
    await assertSucceeds(updateDoc(doc(owner, col, docId), validRestoreUpdate))
    record(col, 'update (1st restore mark)', 'owner', 'ALLOW', 'ALLOW')

    const savedAfterRestore = (await getDoc(doc(owner, col, docId))).data()
    assert.equal(savedAfterRestore.dipulihkan_oleh, 'owner_proof')
    assert.equal(savedAfterRestore.waktu_pulih_wit, '10 Des 2026, 11.10 WIT')
    assert.equal(savedAfterRestore.alasan, 'Duplikat input lapangan')

    // Second restore attempt on the same record -> DENY at server even for Owner
    await assertFails(updateDoc(doc(owner, col, docId), {
      dipulihkan_oleh: 'owner_kedua',
      waktu_pulih_wit: '10 Des 2026, 11.12 WIT',
      waktu_pulih: serverTimestamp(),
    }))
    record(col, 'update (2nd restore attempt)', 'owner', 'DENY', 'DENY')

    // Overwrite via setDoc after restore -> DENY even for Owner
    await assertFails(setDoc(doc(owner, col, docId), hapusPayload))
    await assertFails(setDoc(doc(owner, col, docId), { ...savedAfterRestore, dipulihkan_oleh: 'owner_ketiga', waktu_pulih: serverTimestamp() }))
    record(col, 'overwrite (setDoc after restore)', 'owner', 'DENY', 'DENY')

    // Delete existing -> DENY for non-Owner, admin with ubah_rekaman_final, and Owner
    await assertFails(deleteDoc(doc(asisten, col, docId)))
    await assertFails(deleteDoc(doc(adminWithFinalPerm, col, docId)))
    record(col, 'delete', 'non-owner (asisten/admin)', 'DENY', 'DENY')
    await assertFails(deleteDoc(doc(owner, col, docId)))
    record(col, 'delete', 'owner', 'DENY', 'DENY')

    // Unauthenticated write -> DENY
    await assertFails(setDoc(doc(noAuth, col, 'hapus-proof-noauth'), hapusPayload))
    await assertFails(updateDoc(doc(noAuth, col, docId), validRestoreUpdate))
    await assertFails(deleteDoc(doc(noAuth, col, docId)))
    record(col, 'write (unauthenticated)', 'unauthenticated', 'DENY', 'DENY')
  }

  // =========================================================================
  // 5. import_batch (PR #72 append-only lock)
  // =========================================================================
  {
    const col = 'import_batch'
    const docId = 'batch-proof-001'
    const batchPayload = {
      username: 'asisten_proof',
      uid: asistenUid,
      modul: 'master_paddocks',
      jenis: 'ekspor',
      berkas: 'master_paddocks_2026-12-10.xlsx',
      versi_format: 'v1',
      jumlah_baris: 12,
      jumlah_gagal: 0,
      status: 'BERHASIL',
      retention_state: 'full',
      waktu_wit: '10 Des 2026, 11.15 WIT',
      tanggal_wit: '2026-12-10',
      waktu: serverTimestamp(),
    }
    await assertSucceeds(setDoc(doc(asisten, col, docId), batchPayload))
    record(col, 'create', 'asisten', 'ALLOW', 'ALLOW')

    // Update existing (non-owner + owner) -> DENY
    await assertFails(updateDoc(doc(asisten, col, docId), { status: 'GAGAL' }))
    record(col, 'update', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(owner, col, docId), { status: 'GAGAL' }))
    record(col, 'update', 'owner', 'DENY', 'DENY')

    // Delete existing (non-owner + owner) -> DENY
    await assertFails(deleteDoc(doc(asisten, col, docId)))
    record(col, 'delete', 'asisten', 'DENY', 'DENY')
    await assertFails(deleteDoc(doc(owner, col, docId)))
    record(col, 'delete', 'owner', 'DENY', 'DENY')

    // Overwrite existing with setDoc -> DENY
    await assertFails(setDoc(doc(asisten, col, docId), { ...batchPayload, jumlah_baris: 999 }))
    record(col, 'overwrite (setDoc)', 'asisten', 'DENY', 'DENY')
    await assertFails(setDoc(doc(owner, col, docId), { ...batchPayload, uid: ownerUid, username: 'owner_proof', status: 'GAGAL' }))
    record(col, 'overwrite (setDoc)', 'owner', 'DENY', 'DENY')

    // Unauthenticated write -> DENY
    await assertFails(setDoc(doc(noAuth, col, 'batch-proof-noauth'), batchPayload))
    await assertFails(updateDoc(doc(noAuth, col, docId), { status: 'GAGAL' }))
    await assertFails(deleteDoc(doc(noAuth, col, docId)))
    record(col, 'write (unauthenticated)', 'unauthenticated', 'DENY', 'DENY')
  }

  // =========================================================================
  // 6. employee_org_audit (PR #76 append-only lock, also read by ActivityLogs)
  // =========================================================================
  {
    const col = 'employee_org_audit'
    const docId = 'emp-org-proof-001'
    const empAuditPayload = {
      employeeDocId: 'emp-000123456',
      employeeId: '000123456',
      employeeName: 'Budi Santoso',
      actorUid: ownerUid,
      actorName: 'owner_proof',
      beforeJobTitle: 'Mandor',
      afterJobTitle: 'Asisten',
      beforeSupervisorEmployeeId: '000000001',
      afterSupervisorEmployeeId: '000000002',
      beforeSupervisorName: 'Atasan Lama',
      afterSupervisorName: 'Atasan Baru',
      createdAt: serverTimestamp(),
    }
    await assertSucceeds(setDoc(doc(owner, col, docId), empAuditPayload))
    record(col, 'create', 'owner', 'ALLOW', 'ALLOW')

    // Update existing (non-owner + owner) -> DENY
    await assertFails(updateDoc(doc(asisten, col, docId), { afterJobTitle: 'Manager' }))
    record(col, 'update', 'asisten', 'DENY', 'DENY')
    await assertFails(updateDoc(doc(owner, col, docId), { afterJobTitle: 'Manager' }))
    record(col, 'update', 'owner', 'DENY', 'DENY')

    // Delete existing (non-owner + owner) -> DENY
    await assertFails(deleteDoc(doc(asisten, col, docId)))
    record(col, 'delete', 'asisten', 'DENY', 'DENY')
    await assertFails(deleteDoc(doc(owner, col, docId)))
    record(col, 'delete', 'owner', 'DENY', 'DENY')

    // Overwrite existing with setDoc -> DENY
    await assertFails(setDoc(doc(asisten, col, docId), { ...empAuditPayload, actorUid: asistenUid, actorName: 'asisten_proof' }))
    record(col, 'overwrite (setDoc)', 'asisten', 'DENY', 'DENY')
    await assertFails(setDoc(doc(owner, col, docId), { ...empAuditPayload, afterJobTitle: 'Direktur' }))
    record(col, 'overwrite (setDoc)', 'owner', 'DENY', 'DENY')

    // Unauthenticated write -> DENY
    await assertFails(setDoc(doc(noAuth, col, 'emp-org-proof-noauth'), empAuditPayload))
    await assertFails(updateDoc(doc(noAuth, col, docId), { afterJobTitle: 'Hacked' }))
    await assertFails(deleteDoc(doc(noAuth, col, docId)))
    record(col, 'write (unauthenticated)', 'unauthenticated', 'DENY', 'DENY')
  }

  // Verify setDoc with untouched original fields + 3 restore columns is also strictly Owner-only and one-time
  {
    const col = 'rekaman_hapus'
    const docId2 = 'hapus-proof-setdoc-restore'
    const hapusPayload2 = {
      tabel: 'monthly_plans',
      id_rekaman: 'mp-proof-002',
      alasan: 'Uji batas setDoc pada penandaan pemulihan',
      dihapus_oleh: 'asisten_proof',
      dihapus_oleh_uid: asistenUid,
      waktu_wit: '10 Des 2026, 11.20 WIT',
      waktu: serverTimestamp(),
      dipulihkan_oleh: '',
      waktu_pulih: null,
      snapshot: null,
    }
    await assertSucceeds(setDoc(doc(asisten, col, docId2), hapusPayload2))
    const saved2 = (await getDoc(doc(owner, col, docId2))).data()
    // Non-Owner admin (even with ubah_rekaman_final) cannot mark via setDoc
    await assertFails(setDoc(doc(adminWithFinalPerm, col, docId2), {
      ...saved2,
      dipulihkan_oleh: 'admin_final_proof',
      waktu_pulih_wit: '10 Des 2026, 11.25 WIT',
      waktu_pulih: serverTimestamp(),
    }))
    // Owner changing original field via setDoc alongside restore columns -> DENY
    await assertFails(setDoc(doc(owner, col, docId2), {
      ...saved2,
      alasan: 'Alasan diubah lewat setDoc',
      dipulihkan_oleh: 'owner_proof',
      waktu_pulih_wit: '10 Des 2026, 11.25 WIT',
      waktu_pulih: serverTimestamp(),
    }))
    // Owner 1st restore mark with 100% untouched original fields -> ALLOW once
    await assertSucceeds(setDoc(doc(owner, col, docId2), {
      ...saved2,
      dipulihkan_oleh: 'owner_proof',
      waktu_pulih_wit: '10 Des 2026, 11.25 WIT',
      waktu_pulih: serverTimestamp(),
    }))
    // Owner 2nd attempt via setDoc -> DENY
    await assertFails(setDoc(doc(owner, col, docId2), {
      ...saved2,
      dipulihkan_oleh: 'owner_lagi',
      waktu_pulih_wit: '10 Des 2026, 11.26 WIT',
      waktu_pulih: serverTimestamp(),
    }))
    record(col, 'setDoc restore (owner 1x only, untouched original)', 'owner', 'ALLOW once then DENY', 'ALLOW once then DENY')
  }

  // =========================================================================
  // 7. End-to-end Option B atomic 3-write restore batch (target + rekaman_hapus + rekaman_ubah)
  // =========================================================================
  {
    const targetDocId = 'bbm-atomic-restore-001'
    const hapusDocId = 'hapus-atomic-restore-001'
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore()
      await setDoc(doc(db, 'bbm_requests', targetDocId), {
        ownerUid: asistenUid,
        status: 'final',
        deleted: true,
        deletedBy: 'asisten_proof',
        deletedReason: 'Salah pilih unit',
      })
    })
    await assertSucceeds(setDoc(doc(asisten, 'rekaman_hapus', hapusDocId), {
      tabel: 'bbm_requests',
      id_rekaman: targetDocId,
      alasan: 'Salah pilih unit',
      dihapus_oleh: 'asisten_proof',
      dihapus_oleh_uid: asistenUid,
      waktu_wit: '10 Des 2026, 12.00 WIT',
      waktu: serverTimestamp(),
      dipulihkan_oleh: '',
      waktu_pulih: null,
      snapshot: { id: targetDocId },
    }))

    const buildAtomicRestoreBatch = (db, uid, actorName, auditId) => {
      const batch = writeBatch(db)
      batch.set(doc(db, 'bbm_requests', targetDocId), {
        deleted: false,
        restoredBy: actorName,
        restoredAt: serverTimestamp(),
        restoreReason: 'Pemulihan sah oleh Owner',
        updatedAt: serverTimestamp(),
        updatedBy: actorName,
      }, { merge: true })
      batch.update(doc(db, 'rekaman_hapus', hapusDocId), {
        dipulihkan_oleh: actorName,
        waktu_pulih: serverTimestamp(),
        waktu_pulih_wit: '10 Des 2026, 12.05 WIT',
      })
      batch.set(doc(db, 'rekaman_ubah', auditId), {
        tabel: 'bbm_requests',
        id_rekaman: targetDocId,
        kolom: 'deleted',
        nilai_lama: 'true',
        nilai_baru: 'false',
        diubah_oleh: actorName,
        diubah_oleh_uid: uid,
        waktu_wit: '10 Des 2026, 12.05 WIT',
        tanggal_wit: '2026-12-10',
        waktu: serverTimestamp(),
        alasan: 'Pemulihan sah oleh Owner',
      })
      return batch
    }

    // Non-Owner admin (even with ubah_rekaman_final='edit') -> entire atomic batch DENIED
    await assertFails(buildAtomicRestoreBatch(adminWithFinalPerm, adminFinalUid, 'admin_final_proof', 'ubah-restore-admin').commit())
    assert.equal((await getDoc(doc(owner, 'bbm_requests', targetDocId))).data().deleted, true)
    record('rekaman_hapus+bbm_requests', 'atomic 3-write restore batch', 'admin (ubah_rekaman_final=edit)', 'DENY', 'DENY')

    // Owner 1st atomic restore batch -> ALLOW
    await assertSucceeds(buildAtomicRestoreBatch(owner, ownerUid, 'owner_proof', 'ubah-restore-owner-1').commit())
    assert.equal((await getDoc(doc(owner, 'bbm_requests', targetDocId))).data().deleted, false)
    assert.equal((await getDoc(doc(owner, 'rekaman_hapus', hapusDocId))).data().dipulihkan_oleh, 'owner_proof')
    assert.equal((await getDoc(doc(owner, 'rekaman_ubah', 'ubah-restore-owner-1'))).data().nilai_baru, 'false')
    record('rekaman_hapus+bbm_requests', 'atomic 3-write restore batch (1st)', 'owner', 'ALLOW', 'ALLOW')

    // Owner 2nd atomic restore batch on same rekaman_hapus -> DENIED atomically
    await assertFails(buildAtomicRestoreBatch(owner, ownerUid, 'owner_proof', 'ubah-restore-owner-2').commit())
    record('rekaman_hapus+bbm_requests', 'atomic 3-write restore batch (2nd)', 'owner', 'DENY', 'DENY')
  }

  console.log(`PASS: Verified ${results.length} append-only & Owner-only restore-mark rules checks across 6 audit collections.`)
  for (const r of results) {
    console.log(`  [${r.actual}] ${r.collectionName} | ${r.operation} | ${r.actor}`)
  }
} finally {
  await env.cleanup()
}
