import { useEffect } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { HomeRedirect, RequireRole } from './auth/guards'
import { authLinkType } from './lib/supabase'
import { AppShell } from './layouts/AppShell'
import {
  AdminDashboard, AssociationDetailPage, AssociationsPage, EventOrganizersPage, RefereesPage, StaffPage, SubscriptionPlansPage,
} from './pages/admin/AdminPages'
import { TournamentWizard } from './pages/admin/TournamentWizard'
import * as R from './pages/RolePages'
import { BlockedPage, DownloadAppPage, ForgotPasswordPage, LoginPage, NotFoundPage, SetPasswordPage } from './pages/shared/AuthPages'
import { DrawsPage } from './pages/draws/DrawsPage'
import { KataJudgingPage } from './pages/scoring/KataJudging'
import { KumiteScoringPage } from './pages/scoring/KumiteScoring'
import { MatControlPage } from './pages/scoring/MatControl'
import { EntriesPage } from './pages/entries/EntriesPage'
import { DrawSetupPage } from './pages/draws/DrawSetupPage'
import { MatchScoreboardPage, MatScoreboardPage } from './pages/scoring/Scoreboard'
import { ProfilePage } from './pages/shared/ProfilePage'
import { AdminRequestsPage, TournamentsList } from './pages/shared/tournaments'

/** Send invite / password-reset link visitors to the set-password page wherever they landed. */
function useAuthLinkRedirect() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => {
    if ((authLinkType === 'invite' || authLinkType === 'recovery') && pathname !== '/set-password') {
      navigate('/set-password', { replace: true })
    }
    // only on first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

export default function App() {
  useAuthLinkRedirect()
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route path="/blocked" element={<BlockedPage />} />
      <Route path="/download-app" element={<RequireRole roles={['student', 'parent']}><DownloadAppPage /></RequireRole>} />
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/tournaments/:id/draws" element={<DrawsPage />} />
      <Route path="/scoreboard/:matchId" element={<MatchScoreboardPage />} />
      <Route path="/scoreboard/mat/:matId" element={<MatScoreboardPage />} />

      <Route element={<RequireRole><AppShell /></RequireRole>}>
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/tournaments/:id/mats" element={<MatControlPage />} />
        <Route path="/tournaments/:id/entries" element={<EntriesPage />} />
        <Route path="/tournaments/:id/draw-setup" element={<DrawSetupPage />} />
        <Route path="/score/:matchId" element={<KumiteScoringPage />} />
        <Route path="/score/kata/:eventId" element={<KataJudgingPage />} />
      </Route>

      <Route element={<RequireRole roles={['super_admin', 'admin_staff']}><AppShell /></RequireRole>}>
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/admin/tournaments" element={<AdminTournaments />} />
        <Route path="/admin/tournaments/:id/edit" element={<TournamentWizard />} />
        <Route path="/admin/associations" element={<AssociationsPage />} />
        <Route path="/admin/associations/:id" element={<AssociationDetailPage />} />
        <Route path="/admin/event-organizers" element={<EventOrganizersPage />} />
        <Route path="/admin/referees" element={<RefereesPage />} />
      </Route>
      <Route element={<RequireRole roles={['super_admin']}><AppShell /></RequireRole>}>
        <Route path="/admin/requests" element={<AdminRequestsPage />} />
        <Route path="/admin/staff" element={<StaffPage />} />
        <Route path="/admin/subscription-plans" element={<SubscriptionPlansPage />} />
      </Route>

      <Route element={<RequireRole roles={['association']}><AppShell /></RequireRole>}>
        <Route path="/association" element={<R.AssociationDashboard />} />
        <Route path="/association/dojos" element={<R.AssociationDojos />} />
        <Route path="/association/coaches" element={<R.AssociationCoaches />} />
        <Route path="/association/students" element={<R.AssociationStudents />} />
        <Route path="/association/requests" element={<R.AssociationRequests />} />
        <Route path="/association/tournaments" element={<R.AssociationTournaments />} />
      </Route>

      <Route element={<RequireRole roles={['dojo']}><AppShell /></RequireRole>}>
        <Route path="/dojo" element={<R.DojoDashboard />} />
        <Route path="/dojo/students" element={<R.DojoStudents />} />
        <Route path="/dojo/coaches" element={<R.DojoCoaches />} />
        <Route path="/dojo/tournaments" element={<R.DojoTournaments />} />
      </Route>

      <Route element={<RequireRole roles={['coach']}><AppShell /></RequireRole>}>
        <Route path="/coach" element={<R.CoachDashboard />} />
        <Route path="/coach/students" element={<R.CoachStudents />} />
        <Route path="/coach/dojos" element={<R.CoachDojos />} />
        <Route path="/coach/tournaments" element={<R.CoachTournaments />} />
      </Route>

      <Route element={<RequireRole roles={['event_organizer', 'event_organizer_staff']}><AppShell /></RequireRole>}>
        <Route path="/organizer" element={<R.OrganizerDashboard />} />
        <Route path="/organizer/requests" element={<R.OrganizerRequests />} />
        <Route path="/organizer/tournaments" element={<R.OrganizerTournaments />} />
      </Route>

      <Route element={<RequireRole roles={['referee']}><AppShell /></RequireRole>}>
        <Route path="/referee" element={<R.RefereeDashboard />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

function AdminTournaments() {
  return <TournamentsList manageBase="/admin/tournaments" canCreate canScore canEnter />
}
