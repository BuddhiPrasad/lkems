import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/auth/AuthProvider'
import { RecordForm } from '@/components/CrudTable'
import { Badge, Card, PageHeader } from '@/components/ui'
import { ROLE_LABELS } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row } from '@/lib/types'

export function ProfilePage() {
  const { profile, refreshProfile } = useAuth()
  const save = useMutation({
    mutationFn: async (v: Row) => unwrap(await supabase.from('profiles').update(v).eq('id', profile!.id)),
    onSuccess: async () => {
      await refreshProfile()
      toast.success('Profile saved')
    },
    onError: (e: Error) => toast.error(e.message),
  })
  if (!profile) return null
  return (
    <div className="max-w-2xl">
      <PageHeader title="Profile" />
      <Card>
        <div className="mb-4 flex items-center gap-2 text-sm text-gray-600">
          {profile.email} <Badge tone="blue">{ROLE_LABELS[profile.role]}</Badge>
        </div>
        <RecordForm
          isNew={false}
          initial={profile as unknown as Row}
          saving={save.isPending}
          onSubmit={(v) => save.mutate(v)}
          fields={[
            { name: 'first_name', label: 'First name', required: true },
            { name: 'last_name', label: 'Last name' },
            { name: 'contact_no', label: 'Contact No', type: 'tel' },
            { name: 'address', label: 'Address', type: 'textarea' },
          ]}
        />
      </Card>
    </div>
  )
}
