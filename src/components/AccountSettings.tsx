import { useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { deleteMyAccount, leaveCouple, removePartner, type CoupleInfo } from '../lib/coupleSync'

type Props = {
  user: User
  couple: CoupleInfo
  onSignOut: () => Promise<void>
  onSpaceChanged: (message: string) => void
  onAccountDeleted: () => void
}

type Action = 'remove-partner' | 'leave-space' | 'delete-account'

export function AccountSettings({ user, couple, onSignOut, onSpaceChanged, onAccountDeleted }: Props) {
  const [busyAction, setBusyAction] = useState<Action | null>(null)
  const [message, setMessage] = useState('')

  async function runAction(action: Action) {
    if (busyAction) return
    const confirmation = {
      'remove-partner': `Remove ${couple.partnerName} from the shared space? Their reflections and reading progress will be deleted. Your account and entries stay, and the invite code will change.`,
      'leave-space': couple.hasPartner
        ? 'Leave this shared space? Your reflections and reading progress here will be deleted. Your partner keeps their account and entries, and the invite code will change.'
        : 'Leave this shared space? Your reflections and reading progress will be deleted, and the unused shared space will be removed.',
      'delete-account': couple.hasPartner
        ? 'Permanently delete your account, reflections, and reading progress? Your partner’s account and content will remain. This cannot be undone.'
        : 'Permanently delete your account, reflections, and reading progress? The unused shared space will be removed. This cannot be undone.',
    }[action]
    if (!window.confirm(confirmation)) return

    setBusyAction(action)
    setMessage('')
    try {
      if (action === 'remove-partner') {
        await removePartner()
        onSpaceChanged('Your partner was removed. The invite code on Home has been changed.')
      } else if (action === 'leave-space') {
        await leaveCouple()
        onSpaceChanged('You left the shared space. You can create or join another one.')
      } else {
        await deleteMyAccount()
        onAccountDeleted()
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to complete that action.')
    } finally {
      setBusyAction(null)
    }
  }

  return <div className="page-content subpage">
    <div className="subpage-intro">
      <span className="eyebrow">ACCOUNT</span>
      <h2>Account and partner</h2>
      <p>Manage your account and shared space.</p>
    </div>
    {message && <p className="account-message" role="alert">{message}</p>}
    <section className="panel account-settings-panel">
      <span className="eyebrow">SHARED SPACE</span>
      <h3>{couple.hasPartner ? `Connected with ${couple.partnerName}` : 'Waiting for your partner'}</h3>
      <p>{couple.hasPartner ? 'You can remove your partner or leave the shared space.' : 'Your invite code is on Home. It stays there until someone joins.'}</p>
      <div className="account-settings-actions">
        {couple.hasPartner && <button className="button-danger" onClick={() => void runAction('remove-partner')} disabled={busyAction !== null}>
          {busyAction === 'remove-partner' ? 'Removing…' : 'Remove partner'}
        </button>}
        <button className="button-outline" onClick={() => void runAction('leave-space')} disabled={busyAction !== null}>
          {busyAction === 'leave-space' ? 'Leaving…' : 'Leave shared space'}
        </button>
      </div>
    </section>
    <section className="panel account-settings-panel">
      <span className="eyebrow">ACCOUNT</span>
      <h3>Sign out</h3>
      <p>{user.email}. Sign out of your Bound account on this device.</p>
      <button className="button-outline" onClick={() => void onSignOut()}>Sign out</button>
    </section>
    <section className="panel account-settings-panel">
      <span className="eyebrow">ACCOUNT</span>
      <h3>Delete account</h3>
      <p>{user.email}. Deleting your account also deletes your reflections and reading progress. {couple.hasPartner ? 'Your partner’s account and content stay.' : 'The unused shared space will be removed.'}</p>
      <button className="button-danger" onClick={() => void runAction('delete-account')} disabled={busyAction !== null}>
        {busyAction === 'delete-account' ? 'Deleting…' : 'Delete my account'}
      </button>
    </section>
  </div>
}
