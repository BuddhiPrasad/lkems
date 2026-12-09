import type { AccountType } from './lib/types'

export interface NavItem { label: string; to: string }

// Mirrors the Bubble sidebar option sets (admin, association, branch_manager, coach, event_organizer).
export const NAV: Partial<Record<AccountType, NavItem[]>> = {
  super_admin: [
    { label: 'Dashboard', to: '/admin' },
    { label: 'Tournaments', to: '/admin/tournaments' },
    { label: 'Requested Tournaments', to: '/admin/requests' },
    { label: 'Associations', to: '/admin/associations' },
    { label: 'Event Organizers', to: '/admin/event-organizers' },
    { label: 'Referee Council', to: '/admin/referees' },
    { label: 'Staff', to: '/admin/staff' },
    { label: 'Subscription Plans', to: '/admin/subscription-plans' },
    { label: 'Profile', to: '/profile' },
  ],
  admin_staff: [
    { label: 'Dashboard', to: '/admin' },
    { label: 'Tournaments', to: '/admin/tournaments' },
    { label: 'Associations', to: '/admin/associations' },
    { label: 'Event Organizers', to: '/admin/event-organizers' },
    { label: 'Referee Council', to: '/admin/referees' },
    { label: 'Profile', to: '/profile' },
  ],
  association: [
    { label: 'Dashboard', to: '/association' },
    { label: 'Dojos & Schools', to: '/association/dojos' },
    { label: 'Coaches', to: '/association/coaches' },
    { label: 'Students', to: '/association/students' },
    { label: 'Request Tournaments', to: '/association/requests' },
    { label: 'Tournaments', to: '/association/tournaments' },
    { label: 'Profile', to: '/profile' },
  ],
  dojo: [
    { label: 'Dashboard', to: '/dojo' },
    { label: 'Students', to: '/dojo/students' },
    { label: 'Coaches', to: '/dojo/coaches' },
    { label: 'Tournaments', to: '/dojo/tournaments' },
    { label: 'Profile', to: '/profile' },
  ],
  coach: [
    { label: 'Dashboard', to: '/coach' },
    { label: 'Assigned Students', to: '/coach/students' },
    { label: 'Assigned Dojos', to: '/coach/dojos' },
    { label: 'Tournaments', to: '/coach/tournaments' },
    { label: 'Profile', to: '/profile' },
  ],
  event_organizer: [
    { label: 'Dashboard', to: '/organizer' },
    { label: 'Request Tournament', to: '/organizer/requests' },
    { label: 'Tournaments', to: '/organizer/tournaments' },
    { label: 'Profile', to: '/profile' },
  ],
  event_organizer_staff: [
    { label: 'Dashboard', to: '/organizer' },
    { label: 'Tournaments', to: '/organizer/tournaments' },
    { label: 'Profile', to: '/profile' },
  ],
  referee: [
    { label: 'Dashboard', to: '/referee' },
    { label: 'Profile', to: '/profile' },
  ],
}

/** Landing page for each role after login (Bubble `index` redirect). */
export function homeFor(role: AccountType): string {
  switch (role) {
    case 'super_admin':
    case 'admin_staff':
      return '/admin'
    case 'association':
      return '/association'
    case 'dojo':
      return '/dojo'
    case 'coach':
      return '/coach'
    case 'event_organizer':
    case 'event_organizer_staff':
      return '/organizer'
    case 'referee':
      return '/referee'
    case 'student':
    case 'parent':
      return '/download-app'
  }
}
