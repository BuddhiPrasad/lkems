import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/auth/AuthProvider'
import { Button, Field, Input } from '@/components/ui'
import { supabase } from '@/lib/supabase'

function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-ink px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-10 w-10" />
          <div>
            <p className="text-lg font-semibold text-ink">LKEMS</p>
            <p className="text-xs text-gray-500">Karate management for Sri Lanka</p>
          </div>
        </div>
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </div>
  )
}

export function LoginPage() {
  const { session } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  if (session) return <Navigate to="/" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (error) toast.error(error.message)
  }

  return (
    <AuthLayout title="Sign in">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <Link to="/forgot-password" className="mt-4 block text-center text-sm text-brand-600 hover:underline">Forgot password?</Link>
    </AuthLayout>
  )
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/set-password` })
    if (error) toast.error(error.message)
    else setSent(true)
  }
  return (
    <AuthLayout title="Reset password">
      {sent ? (
        <p className="text-sm text-gray-600">If that email has an account, a reset link is on its way.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Button type="submit" className="w-full">Send reset link</Button>
        </form>
      )}
      <Link to="/login" className="mt-4 block text-center text-sm text-brand-600 hover:underline">Back to sign in</Link>
    </AuthLayout>
  )
}

/** Landing page for invite and password-reset links. */
export function SetPasswordPage() {
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 8) return toast.error('Use at least 8 characters')
    if (password !== confirm) return toast.error('Passwords do not match')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return toast.error(error.message)
    toast.success('Password set')
    navigate('/', { replace: true })
  }
  return (
    <AuthLayout title="Set your password">
      {loading ? (
        <p className="text-sm text-gray-600">Checking your link…</p>
      ) : !session ? (
        <p className="text-sm text-gray-600">Open this page from the link in your email. The link may have expired; ask for a new one from the sign-in page.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="New password"><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <Field label="Confirm password"><Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
          <Button type="submit" className="w-full">Save password</Button>
        </form>
      )}
    </AuthLayout>
  )
}

export function BlockedPage() {
  const { signOut } = useAuth()
  return (
    <AuthLayout title="Account blocked">
      <p className="text-sm text-gray-600">Your account has been blocked. Please contact your association or the LKEMS administrator.</p>
      <Button variant="secondary" className="mt-6 w-full" onClick={signOut}>Sign out</Button>
    </AuthLayout>
  )
}

export function DownloadAppPage() {
  const { signOut } = useAuth()
  return (
    <AuthLayout title="Use the LKEMS mobile app">
      <p className="text-sm text-gray-600">
        Students and parents use the LKEMS mobile app to see tournaments, upload medical reports, buy tickets and follow live events. The app is coming soon.
      </p>
      <Button variant="secondary" className="mt-6 w-full" onClick={signOut}>Sign out</Button>
    </AuthLayout>
  )
}

export function NotFoundPage() {
  return (
    <AuthLayout title="Page not found">
      <Link to="/" className="text-sm text-brand-600 hover:underline">Go home</Link>
    </AuthLayout>
  )
}
