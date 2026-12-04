import { Modal, ModalActions } from '@munlink/ui'

/** Step-by-step history of one marketplace hand-over. */
export default function TransactionAuditDialog({ selected, onClose }: { selected: { tx: any; audit: any[] } | null; onClose: () => void }) {
  const tx = selected?.tx
  return (
    <Modal
      open={!!selected}
      onOpenChange={(o) => { if (!o) onClose() }}
      title={tx ? `Transaction #${tx.id}` : 'Transaction'}
      description={tx ? `Status: ${String(tx.status || '').replace(/_/g, ' ')}` : undefined}
      footer={<ModalActions><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></ModalActions>}
    >
      {selected?.audit?.length ? (
        <ol className="space-y-3 border-l border-slate-200 pl-4 text-sm">
          {selected.audit.map((a, i) => (
            <li key={i}>
              <p className="font-medium capitalize text-slate-900">{String(a.action || '').replace(/_/g, ' ')}</p>
              <p className="text-slate-600">
                {[String(a.created_at || '').replace('T', ' ').slice(0, 16), a.actor_role, a.from_status && a.to_status ? `${a.from_status} → ${a.to_status}` : null].filter(Boolean).join(' · ')}
              </p>
              {a.notes ? <p className="mt-0.5 break-words text-slate-700">{a.notes}</p> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-slate-600">No actions recorded yet.</p>
      )}
    </Modal>
  )
}
