import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { Spinner } from '@/components/ui'
import type { AccountType } from '@/lib/types'
import { homeFor } from '@/nav'
import { useAuth } from './AuthProvider'

/** Signed-in, not blocked, and (optionally) one of the given roles. */
export function RequireRole({ roles, children }: { roles?: AccountType[]; children: ReactNode }) {
  const { session, profile, loading } = useAuth()
  const location = useLocation()
  if (loading || (session && !profile)) return <Spinner />
  if (!session) return <Navigate to="/login" state={{ from: location.pathname }} replace />
  if (!profile) return <Navigate to="/login" replace />
  if (profile.is_blocked || profile.is_deleted) return <Navigate to="/blocked" replace />
  if (roles && !roles.includes(profile.role)) return <Navigate to={homeFor(profile.role)} replace />
  return <>{children}</>
}

/** Bubble `index` page: send each user to their role's home. */
export function HomeRedirect() {
  const { session, profile, loading } = useAuth()
  if (loading || (session && !profile)) return <Spinner />
  if (!session || !profile) return <Navigate to="/login" replace />
  if (profile.is_blocked || profile.is_deleted) return <Navigate to="/blocked" replace />
  return <Navigate to={homeFor(profile.role)} replace />
}
