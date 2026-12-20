import { useState } from 'react'
import { Alert, Input, Modal } from 'antd'
import DailyActionIcon from './DailyPlanActionIcon'
import { cancelDailyActivity, cancellationReasonLimit, type DailyCancellationTarget, type DailyPlanCancellation } from './dailyPlanCancellation'
import type { User } from './types'

export function DailyCancellationNote({ cancellation }: { cancellation: DailyPlanCancellation }) {
  return <div className="daily-cancellation-note">
    <DailyActionIcon name="cancel" />
    <div>
      <strong>Dibatalkan</strong>
      <p>{cancellation.reason}</p>
      <small>{[cancellation.by, cancellation.at?.toLocaleString('id-ID')].filter(Boolean).join(' · ')}</small>
    </div>
  </div>
}

export default function DailyPlanCancellationDialog({ user, target, onClose, onSaved }: {
  user: User
  target: DailyCancellationTarget
  onClose: () => void
  onSaved: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (busy || !reason.trim()) return
    setBusy(true)
    setError('')
    try {
      await cancelDailyActivity(user, target, reason)
      onClose()
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Pembatalan gagal disimpan.')
      setBusy(false)
    }
  }

  return <Modal open title="Batalkan kegiatan" onCancel={() => { if (!busy) onClose() }}
    onOk={() => void save()} okText="Simpan pembatalan" cancelText="Kembali"
    confirmLoading={busy} okButtonProps={{ danger: true, disabled: !reason.trim() }}
    cancelButtonProps={{ disabled: busy }} mask={{ closable: !busy }} keyboard={!busy}>
    <p><strong>{target.activity}</strong> · {target.date}</p>
    {target.workGroupId && <p>Pembatalan berlaku untuk seluruh paddock dalam kegiatan ini.</p>}
    <label>
      <span>Alasan pembatalan (wajib)</span>
      <Input.TextArea value={reason} onChange={event => setReason(event.target.value)}
        maxLength={cancellationReasonLimit} showCount rows={3} disabled={busy} autoFocus
        placeholder="Contoh akibat hujan lebat atau unit rusak" />
    </label>
    {error && <Alert type="error" title={error} showIcon />}
  </Modal>
}
