import { useEffect, useState } from 'react'
import { Modal, ModalActions, SkeletonList } from '@munlink/ui'
import { auditAdminApi } from '../../lib/api'

const STATUS: Record<string, string> = {
  pending: 'Waiting for origin town',
  approved: 'Waiting for new town',
  rejected: 'Denied',
  accepted: 'Completed',
}

export default function TransferRequestModal({ open, onClose, transfer }: { open: boolean; onClose: () => void; transfer: any }) {
  const [logs, setLogs] = useState<any[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!open || !transfer?.id) return
    ;(async () => {
      try {
        setLoading(true)
        const res: any = await auditAdminApi.list({ entity_type: 'transfer_request', entity_id: transfer.id, per_page: 50 })
        if (!cancelled) setLogs(res.logs || res.data?.logs || [])
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [open, transfer?.id])

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) onClose() }}
      title={transfer?.resident_name || `Resident #${transfer?.user_id ?? ''}`}
      description={`Transfer #${transfer?.id ?? ''}`}
      footer={<ModalActions><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></ModalActions>}
    >
      <div className="space-y-6 text-sm">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><dt className="text-slate-500">From</dt><dd className="text-slate-900">{transfer?.from_municipality_name || transfer?.from_municipality_id}</dd></div>
          <div><dt className="text-slate-500">To</dt><dd className="text-slate-900">{[transfer?.to_barangay_name, transfer?.to_municipality_name || transfer?.to_municipality_id].filter(Boolean).join(', ')}</dd></div>
          <div><dt className="text-slate-500">Status</dt><dd className="text-slate-900">{STATUS[String(transfer?.status || 'pending')] || transfer?.status}</dd></div>
          <div><dt className="text-slate-500">Requested</dt><dd className="text-slate-900">{String(transfer?.created_at || '').replace('T', ' ').slice(0, 16)}</dd></div>
          {transfer?.notes ? <div className="sm:col-span-2"><dt className="text-slate-500">Resident's note</dt><dd className="break-words text-slate-900">{transfer.notes}</dd></div> : null}
        </dl>
        <section>
          <h3 className="mb-2 font-semibold text-slate-900">History</h3>
          {loading ? (
            <SkeletonList rows={2} avatar={false} label="Loading history" />
          ) : logs.length === 0 ? (
            <p className="text-slate-600">No actions recorded yet.</p>
          ) : (
            <ol className="space-y-3 border-l border-slate-200 pl-4">
              {logs.map((l, i) => (
                <li key={i}>
                  <p className="font-medium capitalize text-slate-900">{String(l.action || '').replace(/_/g, ' ')}</p>
                  <p className="text-slate-500">{String(l.created_at || '').replace('T', ' ').slice(0, 16)} · {l.actor_role || 'admin'}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Modal>
  )
}
