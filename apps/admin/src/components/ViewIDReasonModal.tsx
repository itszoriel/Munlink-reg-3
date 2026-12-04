import { useEffect, useState } from 'react'
import { Modal, ModalActions } from '@munlink/ui'

interface ViewIDReasonModalProps {
  isOpen: boolean
  docType: 'id_front' | 'id_back'
  onClose: () => void
  onConfirm: (reason: string, notes: string) => void
}

const REASONS = [
  'Initial verification review',
  'Re-verification after document update',
  'Investigation of discrepancy',
  'Quality check',
  'Resident support request',
  'Audit/compliance review',
  'Other (specify in notes)',
]

const LABELS = { id_front: 'the front of the ID', id_back: 'the back of the ID' }

/** Asks why staff are opening a resident's ID. The reason goes to the audit log. */
export function ViewIDReasonModal({ isOpen, docType, onClose, onConfirm }: ViewIDReasonModalProps) {
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    if (isOpen) { setReason(''); setNotes('') }
  }, [isOpen])

  const other = reason === 'Other (specify in notes)'
  const canConfirm = !!reason && (!other || notes.trim().length > 0)

  return (
    <Modal
      open={isOpen}
      onOpenChange={(o) => { if (!o) onClose() }}
      size="sm"
      title={`Why are you opening ${LABELS[docType]}?`}
      description="Every view of a resident's ID is recorded in the audit log with this reason."
      footer={
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!canConfirm}
            onClick={() => onConfirm(other ? notes.trim() : reason, notes.trim())}>
            Open the ID
          </button>
        </ModalActions>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="id-view-reason" className="mb-1 block text-sm font-medium text-slate-800">Reason</label>
          <select id="id-view-reason" className="input-field" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose a reason</option>
            {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="id-view-notes" className="mb-1 block text-sm font-medium text-slate-800">{other ? 'Explain the reason' : 'Notes (optional)'}</label>
          <textarea id="id-view-notes" rows={3} className="input-field resize-y" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
    </Modal>
  )
}
