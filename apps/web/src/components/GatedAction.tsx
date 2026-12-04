import { useMemo, useState, isValidElement, cloneElement } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal, ModalActions } from '@munlink/ui'
import { useLang } from '@/lib/i18n'
import VerificationSteps, { useVerificationState } from '@/components/VerificationSteps'

type Required = 'authenticated' | 'emailVerified' | 'idUploaded' | 'fullyVerified'
export type GateStatus = 'notLoggedIn' | 'emailNotVerified' | 'idNotUploaded' | 'pendingApproval' | 'allowed'

type Props = {
  required?: Required
  onAllowed: () => void | Promise<void>
  children: ReactNode
  className?: string
  tooltip?: string
  disabled?: boolean
  loading?: boolean
  /** Custom message to explain what feature is being gated */
  featureDescription?: string
}

export function gateStatusFor(state: ReturnType<typeof useVerificationState>, required: Required): GateStatus {
  if (!state.signedIn) return 'notLoggedIn'
  if (required === 'authenticated') return 'allowed'
  if (!state.email) return 'emailNotVerified'
  if (required === 'emailVerified') return 'allowed'
  if (!state.id) return 'idNotUploaded'
  if (required === 'idUploaded') return 'allowed'
  return state.approved ? 'allowed' : 'pendingApproval'
}

type Copy = { title: string; message: string; action?: { label: string; path: string }; secondary?: { label: string; path: string } }

export function gateCopy(status: GateStatus, t: (en: string, fil: string) => string): Copy {
  switch (status) {
    case 'notLoggedIn':
      return {
        title: t('Log in to continue', 'Mag-log in para magpatuloy'),
        message: t('This needs a MunLink account. It is free for residents of Zambales.', 'Kailangan ng MunLink account. Libre ito para sa mga residente ng Zambales.'),
        action: { label: t('Log in', 'Mag-log in'), path: '/login' },
        secondary: { label: t('Create an account', 'Gumawa ng account'), path: '/register' },
      }
    case 'emailNotVerified':
      return {
        title: t('Verify your email first', 'I-verify muna ang iyong email'),
        message: t('Open the link we emailed you. Check your spam folder if you cannot find it.', 'Buksan ang link na ipinadala namin sa email. Tingnan ang spam kung hindi makita.'),
        action: { label: t('Verify email', 'I-verify ang email'), path: '/verify-email' },
      }
    case 'idNotUploaded':
      return {
        title: t('Upload a valid ID', 'Mag-upload ng valid ID'),
        message: t('Your municipal office checks your ID once, so only real residents can use these services.', 'Isang beses lang susuriin ng munisipyo ang iyong ID, para tunay na residente lang ang makagamit.'),
        action: { label: t('Upload ID', 'Mag-upload ng ID'), path: '/upload-id' },
      }
    case 'pendingApproval':
      return {
        title: t('Your ID is being checked', 'Sinusuri ang iyong ID'),
        message: t('The municipal office usually checks IDs within 1 to 2 working days. We will email you when it is done.', 'Karaniwang sinusuri ng munisipyo ang ID sa loob ng 1 hanggang 2 araw ng trabaho. Mag-e-email kami kapag tapos na.'),
      }
    default:
      return { title: '', message: '' }
  }
}

export default function GatedAction({
  required = 'fullyVerified',
  onAllowed,
  children,
  className = '',
  tooltip,
  disabled,
  loading,
  featureDescription,
}: Props) {
  const { t } = useLang()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const state = useVerificationState()
  const gateStatus = gateStatusFor(state, required)
  const allowed = gateStatus === 'allowed'
  const copy = gateCopy(gateStatus, t)
  const tooltipText = tooltip || (!allowed ? copy.title : '')

  const wrappedChild = useMemo(() => {
    if (!isValidElement(children)) return children
    const originalOnClick: any = (children as any).props?.onClick
    const injectedOnClick = (e: any) => {
      if (!allowed) {
        e.preventDefault?.()
        e.stopPropagation?.()
        setOpen(true)
        return
      }
      if (disabled || loading) return
      if (typeof onAllowed === 'function') onAllowed()
      if (typeof originalOnClick === 'function') originalOnClick(e)
    }
    const childClass = `${(children as any).props?.className || ''} ${className || ''}`.trim()
    return cloneElement(children as any, {
      onClick: injectedOnClick,
      'aria-disabled': !!disabled,
      'aria-haspopup': allowed ? undefined : 'dialog',
      title: tooltipText || (children as any).props?.title,
      className: childClass,
    })
  }, [children, allowed, disabled, loading, onAllowed, className, tooltipText])

  const go = (path: string) => { setOpen(false); navigate(path) }

  return (
    <>
      {wrappedChild}
      <Modal
        open={open}
        onOpenChange={setOpen}
        size="sm"
        title={copy.title}
        description={featureDescription ? `${t('To', 'Para')}: ${featureDescription}` : undefined}
        footer={
          <ModalActions>
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>{t('Not now', 'Mamaya na')}</button>
            {copy.secondary ? <button type="button" className="btn btn-secondary" onClick={() => go(copy.secondary!.path)}>{copy.secondary.label}</button> : null}
            {copy.action ? <button type="button" className="btn btn-primary" onClick={() => go(copy.action!.path)}>{copy.action.label}</button> : null}
          </ModalActions>
        }
      >
        <div className="space-y-4 text-sm">
          <p className="text-slate-700">{copy.message}</p>
          <VerificationSteps />
        </div>
      </Modal>
    </>
  )
}
