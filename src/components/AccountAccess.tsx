import { useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { deleteMyAccount } from '../lib/coupleSync'
import { supabase } from '../lib/supabase'
import { DestructiveConfirmation } from './DestructiveConfirmation'

type Props = {
  user?: User
  onComplete: (inviteCode?: string) => void
  onAccountDeleted: () => void
  recoveryMode?: boolean
  onRecoveryComplete?: () => void
  externalMessage?: string
}

export function AccountAccess({ user, onComplete, onAccountDeleted, recoveryMode, onRecoveryComplete, externalMessage }: Props) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up' | 'reset-password'>('sign-in')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false)

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setMessage('')
    try {
      if (mode === 'reset-password') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).toString(),
        })
        if (error) {
          setMessage(error.message)
          return
        }
        setMessage('If an account exists for that email, you’ll receive a password reset link.')
        return
      }
      const result = mode === 'sign-up'
        ? await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName.trim() } },
        })
        : await supabase.auth.signInWithPassword({ email, password })
      if (result.error) {
        setMessage(result.error.message)
        return
      }
      if (mode === 'sign-up' && !result.data.session) {
        setMessage('Check your email to confirm your account, then sign in.')
        return
      }
      onComplete()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to reach Supabase.')
    } finally {
      setBusy(false)
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    if (password !== confirmPassword) {
      setMessage('Passwords do not match.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) {
        setMessage(error.message)
        return
      }
      onRecoveryComplete?.()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to update your password.')
    } finally {
      setBusy(false)
    }
  }

  async function pair(event: FormEvent<HTMLFormElement>, action: 'create_couple' | 'join_couple') {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = action === 'create_couple'
        ? await supabase.rpc('create_couple')
        : await supabase.rpc('join_couple', { invite_code_input: inviteCode.trim().toUpperCase() })
      if (error) {
        setMessage(error.message)
        return
      }
      if (action === 'create_couple') {
        const { data: couple, error: coupleError } = await supabase
          .from('couples')
          .select('invite_code')
          .eq('id', data)
          .single()
        if (coupleError) {
          setMessage(coupleError.message)
          return
        }
        onComplete(couple.invite_code)
      } else {
        onComplete()
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to connect to the shared space.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    if (!supabase) return
    try {
      const { error } = await supabase.auth.signOut()
      if (error) setMessage(error.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to sign out.')
    }
  }

  async function deleteAccount() {
    if (!user) return
    setBusy(true)
    setMessage('')
    try {
      await deleteMyAccount()
      onAccountDeleted()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to delete your account.')
      setDeleteConfirmationOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return <main className="account-page">
    <section className="account-card">
      <div className="account-brand"><span className="brand-mark"><img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" /></span><strong>Bound</strong></div>
      {recoveryMode ? <>
        <h1>Choose a new password</h1>
        <p>Use at least 8 characters for your new password.</p>
        <form onSubmit={updatePassword} className="account-form">
          <label>New password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
          <label>Confirm new password<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required /></label>
          <button className="button-primary" disabled={busy}>{busy ? 'Please wait…' : 'Update password'}</button>
        </form>
      </> : !user ? <>
        <h1>{mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create your account' : 'Reset your password'}</h1>
        <p>{mode === 'reset-password' ? 'Enter the email address for your account and we’ll send a reset link.' : 'Sign in on both devices to sync your shared study.'}</p>
        <form onSubmit={submitAuth} className="account-form">
          {mode === 'sign-up' && <label>Your name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" required maxLength={60} /></label>}
          <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
          {mode !== 'reset-password' && <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} minLength={8} required /></label>}
          <button className="button-primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : 'Send reset link'}</button>
        </form>
        {mode === 'sign-in' && <button className="account-link" onClick={() => { setMode('reset-password'); setMessage('') }}>Forgot password?</button>}
        <button className="account-link" onClick={() => {
          setMode(mode === 'sign-up' || mode === 'reset-password' ? 'sign-in' : 'sign-up')
          setMessage('')
        }}>
          {mode === 'sign-up' ? 'Already registered? Sign in' : mode === 'reset-password' ? 'Back to sign in' : 'New here? Create an account'}
        </button>
      </> : <>
        <h1>Choose how to start</h1>
        <p>Either create a space and invite your partner, or join a space they created.</p>
        <div className="account-choice-list">
          <section className="account-choice">
            <span className="eyebrow">OPTION 1 · CREATE</span>
            <h2>Create a new shared space</h2>
            <p>You’ll get a share code. Send it to your partner so they can join.</p>
            <form onSubmit={(event) => pair(event, 'create_couple')} className="account-form">
              <button className="button-primary" disabled={busy}>{busy ? 'Please wait…' : 'Create space and get a code'}</button>
            </form>
          </section>
          <section className="account-choice">
            <span className="eyebrow">OPTION 2 · JOIN</span>
            <h2>Enter your partner’s share code</h2>
            <p>If your partner already created a space, enter the code they shared with you.</p>
            <form onSubmit={(event) => pair(event, 'join_couple')} className="account-form">
              <label>Share code<input value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} autoComplete="off" required maxLength={16} /></label>
              <button className="button-outline" disabled={busy}>{busy ? 'Please wait…' : 'Join shared space'}</button>
            </form>
          </section>
        </div>
        <button className="account-link" onClick={signOut}>Sign out</button>
        <button className="danger-link" onClick={() => setDeleteConfirmationOpen(true)} disabled={busy}>Delete account</button>
      </>}
      {(message || externalMessage) && <p className="account-message" role="status">{message || externalMessage}</p>}
    </section>
    {deleteConfirmationOpen && <DestructiveConfirmation
      title="Delete your Bound account?"
      description="Your account, reflections, and reading progress will be permanently deleted. This cannot be undone."
      finalMessage="This is the last confirmation. Your account and saved data will be deleted permanently."
      confirmLabel="Delete account"
      busy={busy}
      busyLabel="Deleting…"
      onCancel={() => setDeleteConfirmationOpen(false)}
      onConfirm={() => void deleteAccount()}
    />}
  </main>
}
