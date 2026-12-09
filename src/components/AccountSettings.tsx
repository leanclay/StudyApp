import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import type { ReadingWeek } from '../data/curriculum'
import { deleteMyAccount, joinCouple, leaveCouple, mergeStudyBackup, removePartner, type CoupleInfo, type Reflection, type StudyBackupReflection, type WeeklyCompletion } from '../lib/coupleSync'
import { disablePushReminder, enablePushReminder, loadPushReminderSettings, updatePushReminderTime, type PushReminderSettings } from '../lib/pushReminders'
import { DestructiveConfirmation } from './DestructiveConfirmation'

type Props = {
  user: User
  couple: CoupleInfo
  reflections: Reflection[]
  weeks: ReadingWeek[]
  weeklyCompletions: Record<string, WeeklyCompletion>
  onStudyDataImported: () => void
  onSignOut: () => Promise<void>
  onSpaceChanged: (message: string) => void
  onAccountDeleted: () => void
}

type Action = 'remove-partner' | 'leave-space' | 'delete-account'
type ImportPreview = { fileName: string; reflections: StudyBackupReflection[]; completedWeekIds: string[] }
type ParsedBackup = Omit<ImportPreview, 'fileName'>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function dateStamp(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

function isValidDateStamp(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return date.getFullYear() === Number(match[1])
    && date.getMonth() === Number(match[2]) - 1
    && date.getDate() === Number(match[3])
}

function inferSharedDay(day: string, week: ReadingWeek, exportedAt: string) {
  const date = new Date(exportedAt)
  if (Number.isNaN(date.getTime())) throw new Error('The backup has an invalid export date.')
  if (day === 'Yesterday') date.setDate(date.getDate() - 1)
  if (day === 'Today' || day === 'Yesterday') return dateStamp(date)

  const cursor = new Date(`${week.startDate}T12:00:00`)
  const end = new Date(`${week.endDate}T12:00:00`)
  const formatter = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' })
  while (cursor <= end) {
    if (formatter.format(cursor) === day) return dateStamp(cursor)
    cursor.setDate(cursor.getDate() + 1)
  }
  throw new Error(`The backup is missing the exact date for an entry in week ${week.number}. Export a fresh backup and try again.`)
}

function parseStudyBackup(value: unknown, user: User, weeks: ReadingWeek[]): ParsedBackup {
  if (!isRecord(value) || value.format !== 'Bound study data' || value.version !== 1) {
    throw new Error('This file is not a supported Bound study data export.')
  }
  if (!isRecord(value.account)) throw new Error('The backup is missing its account information.')
  const backupUserId = value.account.id
  const backupEmail = value.account.email
  const belongsToUser = (typeof backupUserId === 'string' && backupUserId === user.id)
    || (typeof backupEmail === 'string' && backupEmail.trim().toLowerCase() === user.email?.trim().toLowerCase())
  if (!belongsToUser) throw new Error('This backup belongs to a different account. Sign in to the account that created it.')
  if (typeof value.exportedAt !== 'string' || !Array.isArray(value.reflections) || !Array.isArray(value.weeklyProgress)) {
    throw new Error('The backup is missing reflections or weekly progress.')
  }
  if (Number.isNaN(new Date(value.exportedAt).getTime())) throw new Error('The backup has an invalid export date.')

  const weeksById = new Map(weeks.map((week) => [week.id, week]))
  const reflectionsById = new Map<string, StudyBackupReflection>()
  for (const item of value.reflections) {
    if (!isRecord(item) || typeof item.author !== 'string') throw new Error('The backup contains an invalid reflection.')
    if (item.author !== 'You') continue
    const id = item.id
    const text = item.text
    const weekId = item.weekId
    const day = item.day
    const rawReferences = item.scriptureReferences
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error('The backup contains a reflection with an invalid ID.')
    }
    if (typeof text !== 'string' || text.trim().length === 0 || text.length > 1000) {
      throw new Error('The backup contains a reflection with invalid text.')
    }
    if (!Array.isArray(rawReferences)) {
      throw new Error('The backup contains invalid scripture references.')
    }
    const refs = rawReferences.filter((ref): ref is string => typeof ref === 'string')
    if (refs.length !== rawReferences.length) throw new Error('The backup contains invalid scripture references.')
    const week = typeof weekId === 'string' ? weeksById.get(weekId) : undefined
    if (!week || typeof day !== 'string') {
      throw new Error('The backup contains a reflection for an unknown reading week.')
    }
    const sharedDay = typeof item.sharedDay === 'string'
      ? item.sharedDay
      : item.sharedDay === undefined
        ? inferSharedDay(day, week, value.exportedAt)
        : ''
    if (!isValidDateStamp(sharedDay)) throw new Error('The backup contains a reflection with an invalid date.')
    reflectionsById.set(id, {
      id,
      weekId: week.id,
      sharedDay,
      text,
      refs,
    })
  }

  const completedWeekIds = new Set<string>()
  for (const item of value.weeklyProgress) {
    if (!isRecord(item) || typeof item.weekId !== 'string' || !weeksById.has(item.weekId) || typeof item.completedByYou !== 'boolean') {
      throw new Error('The backup contains invalid weekly progress.')
    }
    if (item.completedByYou) completedWeekIds.add(item.weekId)
  }

  return {
    reflections: [...reflectionsById.values()],
    completedWeekIds: [...completedWeekIds],
  }
}

export function AccountSettings({ user, couple, reflections, weeks, weeklyCompletions, onStudyDataImported, onSignOut, onSpaceChanged, onAccountDeleted }: Props) {
  const [busyAction, setBusyAction] = useState<Action | 'join-space' | null>(null)
  const [message, setMessage] = useState('')
  const [exportMessage, setExportMessage] = useState('')
  const [importMessage, setImportMessage] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(null)
  const [pendingImport, setPendingImport] = useState<ImportPreview | null>(null)
  const [importing, setImporting] = useState(false)
  const [pendingAction, setPendingAction] = useState<Action | null>(null)
  const [reminderSettings, setReminderSettings] = useState<PushReminderSettings>({
    supported: false,
    enabled: false,
    time: '19:00',
    permission: 'unsupported',
  })
  const [reminderTimeDraft, setReminderTimeDraft] = useState('19:00')
  const [reminderBusy, setReminderBusy] = useState(false)
  const [reminderMessage, setReminderMessage] = useState('')
  const importInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    loadPushReminderSettings(user.id).then((settings) => {
      if (!active) return
      setReminderSettings(settings)
      setReminderTimeDraft(settings.time)
    }).catch((error: unknown) => {
      if (active) {
        setReminderSettings((current) => ({ ...current, supported: true }))
        setReminderMessage(error instanceof Error ? error.message : 'Unable to load reminder settings.')
      }
    })
    return () => { active = false }
  }, [user.id, couple.id])

  async function runReminderAction(action: 'enable' | 'disable' | 'save-time') {
    if (reminderBusy) return
    setReminderBusy(true)
    setReminderMessage('')
    try {
      if (action === 'enable') {
        await enablePushReminder(user.id, couple.id, reminderTimeDraft)
        setReminderSettings((current) => ({ ...current, enabled: true, time: reminderTimeDraft, permission: 'granted' }))
        setReminderMessage('Daily reading reminders are on for this device.')
      } else if (action === 'disable') {
        await disablePushReminder(user.id)
        setReminderSettings((current) => ({ ...current, enabled: false }))
        setReminderMessage('Reading reminders are off for this device.')
      } else {
        await updatePushReminderTime(user.id, reminderTimeDraft)
        setReminderSettings((current) => ({ ...current, time: reminderTimeDraft }))
        setReminderMessage('Reminder time saved.')
      }
    } catch (error) {
      setReminderMessage(error instanceof Error ? error.message : 'Unable to update reminder settings.')
    } finally {
      setReminderBusy(false)
    }
  }

  async function runAction(action: Action) {
    if (busyAction) return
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
      setPendingAction(null)
    } finally {
      setBusyAction(null)
    }
  }

  function reviewJoinSpace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyAction) return
    setMessage('')
    setPendingJoinCode(joinCode.trim().toUpperCase())
  }

  async function joinPartnerSpace() {
    if (!pendingJoinCode || busyAction) return
    setBusyAction('join-space')
    setMessage('')
    try {
      await joinCouple(pendingJoinCode)
      setPendingJoinCode(null)
      setJoinCode('')
      onSpaceChanged('You joined your partner’s shared space. Your reflections and completed weeks came with you.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to join that shared space.')
      setPendingJoinCode(null)
    } finally {
      setBusyAction(null)
    }
  }

  function exportStudyData() {
    try {
      const now = new Date()
      const dateStamp = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
      const data = {
        format: 'Bound study data',
        version: 1,
        exportedAt: now.toISOString(),
        account: { id: user.id, email: user.email },
        sharedSpace: { partnerName: couple.partnerName, hasPartner: couple.hasPartner },
        reflections: reflections.map((reflection) => ({
          id: reflection.id,
          author: reflection.author,
          text: reflection.text,
          scriptureReferences: reflection.refs,
          day: reflection.day,
          sharedDay: reflection.sharedDay,
          weekId: reflection.weekId,
        })),
        weeklyProgress: weeks.map((week) => {
          const completion = weeklyCompletions[week.id] ?? { you: false, partner: false }
          return {
            weekId: week.id,
            title: week.title,
            year: week.year,
            weekNumber: week.number,
            dates: week.dates,
            completedByYou: completion.you,
            completedByPartner: completion.partner,
          }
        }),
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `bound-study-export-${dateStamp}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setExportMessage('Your study data download has started.')
    } catch (error) {
      setExportMessage(error instanceof Error ? `Unable to export your study data: ${error.message}` : 'Unable to export your study data.')
    }
  }

  async function selectBackup(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return

    setPendingImport(null)
    setImportMessage('')
    if (file.size > 10 * 1024 * 1024) {
      setImportMessage('This file is larger than 10 MB. Choose a smaller Bound backup.')
      return
    }

    try {
      const backup: unknown = JSON.parse(await file.text())
      setPendingImport({ ...parseStudyBackup(backup, user, weeks), fileName: file.name })
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : 'Unable to read this backup file.')
    }
  }

  async function importStudyData() {
    if (!pendingImport || importing) return
    setImporting(true)
    setImportMessage('')
    try {
      const result = await mergeStudyBackup(couple.id, user.id, pendingImport.reflections, pendingImport.completedWeekIds)
      const importedItems = [
        result.importedReflections > 0 && `${result.importedReflections} ${result.importedReflections === 1 ? 'reflection' : 'reflections'}`,
        result.importedWeeks > 0 && `${result.importedWeeks} completed ${result.importedWeeks === 1 ? 'week' : 'weeks'}`,
      ].filter((item): item is string => Boolean(item))
      setPendingImport(null)
      if (result.importedReflections > 0 || result.importedWeeks > 0) onStudyDataImported()
      setImportMessage(importedItems.length > 0
        ? `Imported ${importedItems.join(' and ')}. Existing data was left unchanged.`
        : 'No new data to import. Existing data was left unchanged.')
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unable to import this backup.'
      setImportMessage(`Import stopped: ${detail} Re-select the file to safely continue; already imported items will be skipped.`)
    } finally {
      setImporting(false)
    }
  }

  const confirmation = pendingAction ? {
    'remove-partner': {
      title: `Remove ${couple.partnerName} from your shared space?`,
      description: `Their reflections and reading progress in this space will be deleted. Your account and entries will remain, and the invite code will change.`,
      finalMessage: `This permanently removes ${couple.partnerName}’s saved work from this shared space. This can’t be undone.`,
      confirmLabel: 'Remove partner',
    },
    'leave-space': {
      title: 'Leave this shared space?',
      description: couple.hasPartner
        ? 'Your reflections and reading progress in this space will be deleted. Your partner keeps their account and saved entries, and the invite code will change.'
        : 'Your reflections and reading progress will be deleted, and the unused shared space will be removed.',
      finalMessage: 'Your saved work in this space will be permanently removed. This can’t be undone.',
      confirmLabel: 'Leave shared space',
    },
    'delete-account': {
      title: 'Delete your Bound account?',
      description: couple.hasPartner
        ? 'Your account, reflections, and reading progress will be deleted. Your partner’s account and content will remain.'
        : 'Your account, reflections, and reading progress will be deleted. The unused shared space will also be removed.',
      finalMessage: 'Your account and saved data will be permanently deleted. This can’t be undone.',
      confirmLabel: 'Delete account',
    },
  }[pendingAction] : null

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
        {couple.hasPartner && <button className="button-danger" onClick={() => setPendingAction('remove-partner')} disabled={busyAction !== null}>
          {busyAction === 'remove-partner' ? 'Removing…' : 'Remove partner'}
        </button>}
        <button className="button-outline" onClick={() => setPendingAction('leave-space')} disabled={busyAction !== null}>
          {busyAction === 'leave-space' ? 'Leaving…' : 'Leave shared space'}
        </button>
      </div>
    </section>
    <section className="panel account-settings-panel">
      <span className="eyebrow">READING REMINDERS</span>
      <h3>Make time for Come, Follow Me</h3>
      {reminderSettings.supported ? <>
        <p>Get one notification each day at your chosen local time if you haven’t saved a reflection today. Your reflection counts as your personal daily read check-in; your partner’s activity doesn’t affect your reminders. Reminders are for this Android device only.</p>
        <div className="reading-reminder-controls">
          <label htmlFor="reading-reminder-time">Daily reminder time</label>
          <input
            id="reading-reminder-time"
            type="time"
            value={reminderTimeDraft}
            onChange={(event) => setReminderTimeDraft(event.target.value)}
            disabled={reminderBusy}
          />
        </div>
        <div className="account-settings-actions">
          {reminderSettings.enabled
            ? <>
              <button className="button-outline" onClick={() => void runReminderAction('disable')} disabled={reminderBusy}>
                {reminderBusy ? 'Updating…' : 'Turn reminders off'}
              </button>
              {reminderTimeDraft !== reminderSettings.time && <button className="button-primary" onClick={() => void runReminderAction('save-time')} disabled={reminderBusy}>
                Save reminder time
              </button>}
            </>
            : <button className="button-primary" onClick={() => void runReminderAction('enable')} disabled={reminderBusy}>
              {reminderBusy ? 'Turning on…' : 'Turn on daily reminders'}
            </button>}
        </div>
        {reminderSettings.permission === 'denied' && <p className="account-message">Notifications are blocked by Android. Allow Bound notifications in Android app settings before turning reminders on.</p>}
      </> : <p>Daily push reminders are available in the installed Bound app on Android. Open Bound from your Android Home Screen to set them up.</p>}
      {reminderMessage && <p className="account-message" role="status">{reminderMessage}</p>}
    </section>
    {!couple.hasPartner && <section className="panel account-settings-panel">
      <span className="eyebrow">JOIN A SHARED SPACE</span>
      <h3>Already made separate spaces?</h3>
      <p>Enter your partner’s code to join their space. Your reflections and completed weeks will move with you, and your old solo space will be removed. Their space must have room for one more person.</p>
      <form className="account-form" onSubmit={reviewJoinSpace}>
        <label>Partner’s share code<input value={joinCode} onChange={(event) => setJoinCode(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} required minLength={8} maxLength={8} /></label>
        <button className="button-outline" disabled={busyAction !== null}>{busyAction === 'join-space' ? 'Joining…' : 'Review and join'}</button>
      </form>
    </section>}
    <section className="panel account-settings-panel">
      <span className="eyebrow">YOUR DATA</span>
      <h3>Export study data</h3>
      <p>Download a JSON file with reflections available to you and weekly reading progress.</p>
      <button className="button-outline" onClick={exportStudyData}>Download JSON export</button>
      {exportMessage && <p className="account-message" role="status">{exportMessage}</p>}
      <div className="account-data-import">
        <h4>Restore from a backup</h4>
        <p>Import adds missing reflections and completed weeks only. Existing data is never overwritten, and your partner’s entries are not imported.</p>
        <input ref={importInput} className="account-data-import-input" type="file" accept=".json,application/json" onChange={(event) => void selectBackup(event)} aria-label="Choose a Bound JSON backup" />
        <button className="button-outline" onClick={() => importInput.current?.click()} disabled={importing}>Choose JSON backup</button>
        {pendingImport && <div className="account-data-import-preview">
          <strong>{pendingImport.fileName}</strong>
          <p>Found {pendingImport.reflections.length} {pendingImport.reflections.length === 1 ? 'reflection' : 'reflections'} of yours and {pendingImport.completedWeekIds.length} completed {pendingImport.completedWeekIds.length === 1 ? 'week' : 'weeks'}.</p>
          <div className="account-data-import-actions">
            <button className="text-button" onClick={() => setPendingImport(null)} disabled={importing}>Cancel</button>
            <button className="button-primary" onClick={() => void importStudyData()} disabled={importing || (pendingImport.reflections.length === 0 && pendingImport.completedWeekIds.length === 0)}>
              {importing ? 'Importing…' : 'Import missing data'}
            </button>
          </div>
        </div>}
        {importMessage && <p className="account-message" role="status">{importMessage}</p>}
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
      <button className="button-danger" onClick={() => setPendingAction('delete-account')} disabled={busyAction !== null}>
        {busyAction === 'delete-account' ? 'Deleting…' : 'Delete my account'}
      </button>
    </section>
    {confirmation && <DestructiveConfirmation
      {...confirmation}
      busy={busyAction !== null}
      busyLabel={busyAction === 'delete-account' ? 'Deleting…' : busyAction === 'remove-partner' ? 'Removing…' : 'Leaving…'}
      onCancel={() => setPendingAction(null)}
      onConfirm={() => { if (pendingAction) void runAction(pendingAction) }}
    />}
    {pendingJoinCode && <DestructiveConfirmation
      title={`Join the space for code ${pendingJoinCode}?`}
      description="Your reflections and completed weeks will move to your partner’s space. Your current solo space will be removed; your partner’s data will stay as it is."
      finalMessage="This will move your saved work to the space for this code. Only continue if this is the code your partner gave you."
      confirmLabel="Join shared space"
      busy={busyAction === 'join-space'}
      busyLabel="Joining…"
      onCancel={() => setPendingJoinCode(null)}
      onConfirm={() => void joinPartnerSpace()}
    />}
  </div>
}
