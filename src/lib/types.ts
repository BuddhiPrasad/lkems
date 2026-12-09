// Hand-written row types for the tables the web app uses.
// Regenerate full types later with: supabase gen types typescript --linked > src/lib/database.types.ts

export type AccountType =
  | 'super_admin' | 'admin_staff' | 'association' | 'dojo' | 'coach'
  | 'event_organizer' | 'event_organizer_staff' | 'referee' | 'student' | 'parent'

export type StaffPower =
  | 'create_branch' | 'update_branch' | 'delete_branch'
  | 'add_staff' | 'update_staff' | 'delete_staff'
  | 'mark_attendance' | 'issue_certificates'

export type ApprovalStatus = 'draft' | 'waiting_for_approval' | 'approved' | 'denied'
export type RequestType = 'in_association' | 'all_island'
export type EventKind = 'kumite' | 'kata'
export type DrawType = 'single_elimination' | 'single_elimination_repechage' | 'double_elimination' | 'round_robin'

export interface Profile {
  id: string
  email: string | null
  first_name: string | null
  last_name: string | null
  full_name: string | null
  contact_no: string | null
  address: string | null
  profile_pic: string | null
  role: AccountType
  staff_powers: StaffPower[]
  is_blocked: boolean
  is_deleted: boolean
}

export interface Belt { id: number; name: string; kyu: number | null; color_hex: string; sort_order: number }
export interface DanLevel { id: number; name: string; japanese_name: string | null }

export interface Tournament {
  id: string
  code: string
  name: string
  logo: string | null
  location: string | null
  request_type: RequestType
  status: ApprovalStatus
  is_published: boolean
  starts_at: string | null
  ends_at: string | null
  day_start: string | null
  day_end: string | null
  assign_deadline: string | null
  medical_deadline: string | null
  payment_deadline: string | null
  final_due: string | null
  ticket_price_lkr: number
  draw_type: DrawType
  wizard_step: number
  association_id: string | null
  event_organizer_id: string | null
  request_id: string | null
}

export interface TournamentEvent {
  id: string
  tournament_id: string
  kind: EventKind
  is_solo: boolean
  name: string
  gender: 'male' | 'female' | null
  age_from: number | null
  age_to: number | null
  belt_from_id: number | null
  belt_to_id: number | null
  merge_levels: boolean
  weight_from: number | null
  weight_to: number | null
  team_size: number | null
  time_per_fight_sec: number | null
  time_whole_event_min: number | null
  mat_id: string | null
  status: string
}

export interface Mat {
  id: string
  tournament_id: string
  name: string
  manager_referee_id: string | null
  third_umpire_referee_id: string | null
  sort_order: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>
