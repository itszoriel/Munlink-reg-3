import { useEffect, useState } from 'react'
import { documentsApi } from '@/lib/api'
import { formatPeso, useLang } from '@/lib/i18n'
import { MediaPicker, releaseMedia, type MediaItem } from '@munlink/ui'
import { usePickerLabels } from '@/lib/pickerLabels'

/**
 * Online payment for a document request: QR Ph scan-to-pay into the
 * treasurer's account (GCash, Maya or any bank app), then upload the receipt.
 * Staff confirm the payment; the resident then enters the Payment ID that was
 * emailed to them. Everything else is paid at the office.
 */
type PaymentFormProps = {
  requestId: number
  amount: number
  manualPaymentStatus?: string | null
  manualPaymentLast4?: string | null
  manualReviewNotes?: string | null
  disabled?: boolean
  onPaid?: () => void
}

type PaymentConfig = {
  manual_qr?: {
    available?: boolean
    qr_image_url?: string | null
    instructions?: string | null
    pay_to_name?: string | null
    pay_to_number?: string | null
  }
}

export default function PaymentForm({
  requestId,
  amount,
  manualPaymentStatus,
  manualPaymentLast4,
  manualReviewNotes,
  disabled,
  onPaid,
}: PaymentFormProps) {
  const { t } = useLang()
  const [config, setConfig] = useState<PaymentConfig | null>(null)
  const [configLoaded, setConfigLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'upload' | 'resend' | 'submit' | null>(null)
  const [paymentId, setPaymentId] = useState('')
  const [proof, setProof] = useState<MediaItem[]>([])
  const pickerLabels = usePickerLabels()
  const [qrBlobUrl, setQrBlobUrl] = useState<string | null>(null)

  const status = (manualPaymentStatus || 'not_started').toLowerCase()
  const available = !!config?.manual_qr?.available

  useEffect(() => {
    let cancelled = false
    documentsApi.getPaymentConfig()
      .then((res) => { if (!cancelled) setConfig(res.data || null) })
      .catch(() => { if (!cancelled) setConfig(null) })
      .finally(() => { if (!cancelled) setConfigLoaded(true) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!available || qrBlobUrl) return
    let active = true
    documentsApi.getManualQrImage(config?.manual_qr?.qr_image_url || undefined)
      .then((res) => {
        if (active) setQrBlobUrl(URL.createObjectURL(new Blob([res.data], { type: 'image/jpeg' })))
      })
      .catch(() => { if (active) setQrBlobUrl(null) })
    return () => { active = false }
  }, [available, config?.manual_qr?.qr_image_url, qrBlobUrl])

  useEffect(() => () => { if (qrBlobUrl) URL.revokeObjectURL(qrBlobUrl) }, [qrBlobUrl])

  const run = async (kind: 'upload' | 'resend' | 'submit', action: () => Promise<unknown>, fallback: string) => {
    setBusy(kind)
    setError(null)
    try {
      await action()
      onPaid?.()
      return true
    } catch (err: any) {
      setError(err?.response?.data?.error || fallback)
      return false
    } finally {
      setBusy(null)
    }
  }

  const uploadProof = async () => {
    const item = proof[0]
    if (!item || item.kind !== 'new') {
      setError(t('Add a photo of your payment receipt first.', 'Maglagay muna ng larawan ng resibo ng bayad.'))
      return
    }
    const ok = await run('upload', () => documentsApi.uploadManualPaymentProof(requestId, item.file), t('Could not upload the receipt.', 'Hindi na-upload ang resibo.'))
    if (ok) { releaseMedia(proof); setProof([]) }
  }

  const submitPaymentId = async () => {
    if (!paymentId.trim()) {
      setError(t('Enter the Payment ID from your email.', 'Ilagay ang Payment ID mula sa iyong email.'))
      return
    }
    const ok = await run('submit', () => documentsApi.submitManualPaymentId(requestId, paymentId.trim()), t('Could not submit the Payment ID.', 'Hindi naipasa ang Payment ID.'))
    if (ok) setPaymentId('')
  }

  if (!configLoaded) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="skeleton h-4 w-40" />
        <div className="skeleton h-48 w-48 mx-auto" />
      </div>
    )
  }

  if (!available) {
    return (
      <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
        {t(
          'Online payment is not set up for this office yet. Pay at the municipal treasurer when you claim the document.',
          'Wala pang online na bayad ang opisinang ito. Magbayad sa municipal treasurer pagkuha ng dokumento.',
        )}
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-700">
        {t('Amount to pay', 'Halagang babayaran')}: <span className="font-semibold tabular-nums">{formatPeso(amount)}</span>
      </p>

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr] sm:items-start">
        <div className="mx-auto sm:mx-0 w-48">
          {qrBlobUrl ? (
            <img src={qrBlobUrl} alt={t('QR Ph code for payment', 'QR Ph code para sa bayad')} className="w-48 h-48 rounded-lg border border-slate-200 bg-white object-contain" />
          ) : (
            <div className="skeleton w-48 h-48" />
          )}
        </div>
        <div className="text-sm text-slate-700 space-y-2 min-w-0">
          <p className="whitespace-pre-line">
            {config?.manual_qr?.instructions || t(
              'Scan with GCash, Maya or your bank app and pay the exact amount. Then upload a photo of the receipt.',
              'I-scan gamit ang GCash, Maya o bank app at bayaran ang eksaktong halaga. Pagkatapos, i-upload ang larawan ng resibo.',
            )}
          </p>
          {config?.manual_qr?.pay_to_name && (
            <p>{t('Account name', 'Pangalan ng account')}: <span className="font-semibold break-words">{config.manual_qr.pay_to_name}</span></p>
          )}
          {config?.manual_qr?.pay_to_number && (
            <p>{t('Account number', 'Numero ng account')}: <span className="font-semibold tabular-nums">{config.manual_qr.pay_to_number}</span></p>
          )}
        </div>
      </div>

      {status === 'rejected' && manualReviewNotes && (
        <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {t('Receipt not accepted', 'Hindi tinanggap ang resibo')}: {manualReviewNotes}
        </p>
      )}

      {(status === 'not_started' || status === 'rejected') && (
        <div className="space-y-3">
          <MediaPicker
            items={proof}
            onChange={setProof}
            max={1}
            accept="image/jpeg,image/png,application/pdf"
            label={t('Payment receipt', 'Resibo ng bayad')}
            hint={t('A screenshot or photo of the confirmation screen. JPG, PNG or PDF.', 'Screenshot o larawan ng confirmation screen. JPG, PNG o PDF.')}
            labels={pickerLabels}
          />
          <button type="button" className="btn btn-primary w-full sm:w-auto" disabled={busy !== null || disabled} onClick={uploadProof}>
            {busy === 'upload' ? t('Uploading...', 'Ina-upload...') : t('Send receipt', 'Ipadala ang resibo')}
          </button>
        </div>
      )}

      {(status === 'proof_uploaded' || status === 'id_sent') && (
        <div className="space-y-2">
          <label htmlFor={`payment-id-${requestId}`} className="block text-sm text-slate-700">
            {t('Payment ID sent to your email', 'Payment ID na ipinadala sa iyong email')}
            {manualPaymentLast4 ? ` (${t('ends with', 'nagtatapos sa')} ${manualPaymentLast4})` : ''}
          </label>
          <input
            id={`payment-id-${requestId}`}
            type="text"
            inputMode="text"
            autoComplete="one-time-code"
            value={paymentId}
            onChange={(e) => setPaymentId(e.target.value)}
            className="input-field"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={submitPaymentId}>
              {busy === 'submit' ? t('Submitting...', 'Ipinapasa...') : t('Submit Payment ID', 'Ipasa ang Payment ID')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy !== null}
              onClick={() => run('resend', () => documentsApi.resendManualPaymentId(requestId), t('Could not resend the Payment ID.', 'Hindi naipadala muli ang Payment ID.'))}
            >
              {busy === 'resend' ? t('Sending...', 'Ipinapadala...') : t('Send the ID again', 'Ipadala muli ang ID')}
            </button>
          </div>
        </div>
      )}

      {status === 'submitted' && (
        <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          {t('Received. The treasurer will confirm your payment.', 'Natanggap. Kukumpirmahin ng treasurer ang iyong bayad.')}
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
      )}
    </div>
  )
}
