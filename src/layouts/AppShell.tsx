import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { ROLE_LABELS } from '@/lib/options'
import { NAV } from '@/nav'

export function AppShell() {
  const { profile, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  if (!profile) return null
  const items = NAV[profile.role] ?? []

  const sidebar = (
    <nav className="flex h-full flex-col bg-ink text-gray-300">
      <div className="flex items-center gap-3 px-5 py-5">
        <img src="/favicon.svg" alt="" className="h-9 w-9" />
        <div>
          <p className="font-semibold text-white">LKEMS</p>
          <p className="text-xs text-gray-400">{ROLE_LABELS[profile.role]}</p>
        </div>
      </div>
      <ul className="flex-1 space-y-0.5 px-3">
        {items.map((it) => (
          <li key={it.to}>
            <NavLink
              to={it.to}
              end={it.to.split('/').length <= 2}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `block rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-brand-500 text-white' : 'hover:bg-white/10 hover:text-white'}`
              }
            >
              {it.label}
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="border-t border-white/10 p-4">
        <p className="truncate text-sm text-white">{profile.full_name || profile.email}</p>
        <p className="truncate text-xs text-gray-400">{profile.email}</p>
        <button onClick={signOut} className="mt-3 text-sm text-gray-300 hover:text-white">Sign out</button>
      </div>
    </nav>
  )

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 md:block">
        <div className="fixed inset-y-0 w-64">{sidebar}</div>
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden" onClick={() => setOpen(false)}>
          <div className="h-full w-64" onClick={(e) => e.stopPropagation()}>{sidebar}</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-3 md:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu" className="text-xl">☰</button>
          <span className="font-semibold">LKEMS</span>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
