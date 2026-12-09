import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import type { Row } from '@/lib/types'
import { Badge, Button, Field, Input, Modal } from './ui'

/**
 * Shows "Has login" for linked records, otherwise a button that calls the
 * invite-user Edge Function to create a login and email an invite.
 */
export function InviteLogin({ table, row, invalidate }: { table: string; row: Row; invalidate: string }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState<string>(row.email ?? '')
  const [busy, setBusy] = useState(false)

  if (row.user_id) return <Badge tone="green">Has login</Badge>

  const send = async () => {
    setBusy(true)
    const { data, error } = await supabase.functions.invoke('invite-user', {
      body: { email, first_name: row.first_name, last_name: row.last_name, target: { table, id: row.id } },
    })
    setBusy(false)
    if (error || data?.error) {
      let msg = data?.error ?? error?.message ?? 'Invite failed'
      // FunctionsHttpError carries the JSON body in context
      try { msg = (await (error as any)?.context?.json())?.error ?? msg } catch { /* keep msg */ }
      toast.error(msg)
      return
    }
    toast.success(`Invite sent to ${email}`)
    setOpen(false)
    qc.invalidateQueries({ queryKey: [invalidate] })
  }

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>Invite login</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Create login and send invite">
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            They will get an email with a link to set their password, and then sign in to their own LKEMS page.
          </p>
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <div className="flex justify-end">
            <Button onClick={send} disabled={busy || !email}>{busy ? 'Sending…' : 'Send invite'}</Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
