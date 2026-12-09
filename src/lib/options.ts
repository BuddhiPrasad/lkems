import type { AccountType, ApprovalStatus, DrawType, RequestType, StaffPower } from './types'

export type Option = { value: string; label: string }

const toOptions = (m: Record<string, string>): Option[] => Object.entries(m).map(([value, label]) => ({ value, label }))

export const ROLE_LABELS: Record<AccountType, string> = {
  super_admin: 'Super Admin',
  admin_staff: 'Admin Staff',
  association: 'Association',
  dojo: 'Dojo/School',
  coach: 'Coach',
  event_organizer: 'Event Organizer',
  event_organizer_staff: 'Event Organizer Staff',
  referee: 'Referee',
  student: 'Student',
  parent: 'Parent',
}

export const STAFF_POWER_LABELS: Record<StaffPower, string> = {
  create_branch: 'Create Branch',
  update_branch: 'Update Branch',
  delete_branch: 'Delete Branch',
  add_staff: 'Add Staff',
  update_staff: 'Update Staff',
  delete_staff: 'Delete Staff',
  mark_attendance: 'Mark Attendance',
  issue_certificates: 'Issue Certificates',
}

export const STATUS_LABELS: Record<ApprovalStatus, string> = {
  draft: 'Draft',
  waiting_for_approval: 'Waiting for Approval',
  approved: 'Approved',
  denied: 'Denied',
}

export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  in_association: 'In Association',
  all_island: 'All Island',
}

export const DRAW_TYPE_LABELS: Record<DrawType, string> = {
  single_elimination: 'Single Elimination',
  single_elimination_repechage: 'Single Elimination - Repechage',
  double_elimination: 'Double Elimination',
  round_robin: 'Round Robin',
}

export const COACH_TYPE_LABELS = { training: 'Training Coach', assistant: 'Assistant Coach', junior: 'Junior Coach', senior: 'Senior Coach' }
export const ORG_TYPE_LABELS = { type_1: 'Type 1', type_2: 'Type 2' }
export const GENDER_LABELS = { male: 'Male', female: 'Female' }

export const coachTypeOptions = toOptions(COACH_TYPE_LABELS)
export const orgTypeOptions = toOptions(ORG_TYPE_LABELS)
export const genderOptions = toOptions(GENDER_LABELS)
export const requestTypeOptions = toOptions(REQUEST_TYPE_LABELS)
export const drawTypeOptions = toOptions(DRAW_TYPE_LABELS)
export const staffPowerOptions = toOptions(STAFF_POWER_LABELS)

export const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
