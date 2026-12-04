import { Navigate, Link, useLocation } from 'react-router-dom'
import { Skeleton, SkeletonList } from '@munlink/ui'
import type { ReactElement } from 'react'
import { useAppStore } from '@/lib/store'
import { useLang } from '@/lib/i18n'
import VerificationSteps, { useVerificationState } from '@/components/VerificationSteps'
import { gateCopy, gateStatusFor } from '@/components/GatedAction'

type Props = {
  children: ReactElement
  allow: Array<'public' | 'resident' | 'admin'>
  /** If true, will show an auth gate page instead of redirecting */
  showGate?: boolean
}

export default function ProtectedRoute({ children, allow, showGate = true }: Props) {
  const { t } = useLang()
  const role = useAppStore((s) => s.role)
  const isAuthBootstrapped = useAppStore((s) => s.isAuthBootstrapped)
  const location = useLocation()
  const state = useVerificationState()

  // Wait for auth to bootstrap before making decisions
  if (!isAuthBootstrapped) {
    return (
      <div className="container-responsive space-y-4 py-10" role="status" aria-busy="true">
        <span className="sr-only">Loading</span>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <SkeletonList rows={3} avatar={false} className="mt-6" />
      </div>
    )
  }

  let gateStatus = gateStatusFor(state, 'fullyVerified')
  const isPublicAllowed = allow.includes('public')
  const roleAllowed = allow.includes(role)
  if (!roleAllowed && !isPublicAllowed && gateStatus === 'allowed') gateStatus = 'notLoggedIn'

  const canProceed = (isPublicAllowed && role === 'public') || (roleAllowed && gateStatus === 'allowed')
  if (canProceed) return children

  if (!showGate) return <Navigate to="/login" state={{ from: location.pathname }} replace />

  const copy = gateCopy(gateStatus, t)

  return (
    <div className="container-responsive py-10">
      <div className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">{copy.title}</h1>
        <p className="mt-2 text-slate-700">{copy.message}</p>

        {gateStatus === 'notLoggedIn' ? (
          <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-slate-600">
            <li>{t('Request documents from your municipal or barangay hall', 'Humiling ng dokumento sa munisipyo o barangay')}</li>
            <li>{t('Apply for assistance programs', 'Mag-apply sa mga programang tulong')}</li>
            <li>{t('Sell, lend or give away on the marketplace', 'Magbenta, magpahiram o mamigay sa palengke')}</li>
            <li>{t('Report problems in your area', 'Mag-ulat ng problema sa inyong lugar')}</li>
          </ul>
        ) : null}

        <div className="mt-6">
          <VerificationSteps />
        </div>

        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          {copy.action ? (
            <Link to={copy.action.path} state={{ from: location.pathname }} className="btn btn-primary flex-1">{copy.action.label}</Link>
          ) : null}
          {copy.secondary ? (
            <Link to={copy.secondary.path} state={{ from: location.pathname }} className="btn btn-secondary flex-1">{copy.secondary.label}</Link>
          ) : null}
          {gateStatus === 'pendingApproval' ? (
            <Link to="/" className="btn btn-secondary flex-1">{t('Back to home', 'Bumalik sa home')}</Link>
          ) : null}
        </div>
      </div>
    </div>
  )
}
