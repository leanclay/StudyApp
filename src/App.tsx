import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { AccountAccess } from './components/AccountAccess'
import { AccountSettings } from './components/AccountSettings'
import { getCoupleInfo, loadCoupleData, saveReflection, saveWeeklyCompletion, updateReflection, type CoupleInfo, type LockedReflectionDay, type Reflection } from './lib/coupleSync'
import { supabase, supabaseConfigIncomplete } from './lib/supabase'
import { curriculumWeeks, getCurrentWeekIndex, getTodayLabels, getWeekReferenceSuggestions, type ReadingWeek } from './data/curriculum'

type Screen = 'home' | 'journal' | 'shared' | 'history' | 'account'
type Thought = Reflection

const weeks = curriculumWeeks
const initialThoughts: Thought[] = [
  { id: 'demo-4', author: 'Jordan', text: 'Today I’m trying to trust that I don’t have to have the whole path figured out. One next step is enough.', refs: ['Daniel 6:10'], day: 'Today', weekId: '' },
  { id: 'demo-1', author: 'Jordan', text: 'Daniel chose obedience even when it put him at risk. His example helped me think about how to handle pressure in my own life.', refs: ['Daniel 1:8'], day: 'Yesterday', weekId: '' },
  { id: 'demo-2', author: 'You', text: 'I noticed how God gives Daniel knowledge through prayer. I should make more room for prayer when decisions feel difficult.', refs: ['Daniel 2:20–21'], day: 'Yesterday', weekId: '' },
  { id: 'demo-3', author: 'Jordan', text: 'This week I was reminded that faith does not remove hard choices. It gives us courage to act on what we know is right.', refs: ['Daniel 3:17–18'], day: 'November 12', weekId: '' },
]
const STORAGE_KEY = 'bound-together-state-v1'

type PersistedState = {
  thoughts: Thought[]
  weeklyCompletions: Record<string, { you: boolean; partner: boolean }>
  weeklyUnlocks: Record<string, boolean>
}

function loadPersistedState(currentIndex: number): PersistedState {
  const completions: Record<string, { you: boolean; partner: boolean }> = {}
  for (const week of weeks.slice(Math.max(0, currentIndex - 3), currentIndex)) {
    completions[week.id] = { you: true, partner: true }
  }
  completions[weeks[currentIndex].id] = { you: false, partner: true }

  const unlocks: Record<string, boolean> = {}
  for (const week of weeks.slice(Math.max(0, currentIndex - 3), currentIndex)) {
    unlocks[week.id] = true
  }

  const fallback: PersistedState = {
    thoughts: initialThoughts,
    weeklyCompletions: completions,
    weeklyUnlocks: unlocks,
  }

  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (!saved) return fallback
    const parsed = JSON.parse(saved) as Partial<PersistedState>
    return {
      thoughts: Array.isArray(parsed.thoughts) ? parsed.thoughts as Thought[] : fallback.thoughts,
      weeklyCompletions: parsed.weeklyCompletions ?? fallback.weeklyCompletions,
      weeklyUnlocks: parsed.weeklyUnlocks ?? fallback.weeklyUnlocks,
    }
  } catch {
    return fallback
  }
}

function getLocalLockedReflectionDays(thoughts: Thought[], weekId: string): LockedReflectionDay[] {
  const ownDays = new Set(thoughts
    .filter((thought) => thought.author === 'You')
    .map((thought) => thought.sharedDay ?? thought.day))
  const lockedDays = new Map<string, LockedReflectionDay>()

  for (const thought of thoughts) {
    if (thought.author === 'You') continue
    const sharedDay = thought.sharedDay ?? thought.day
    if (!ownDays.has(sharedDay) && !lockedDays.has(sharedDay)) {
      lockedDays.set(sharedDay, { weekId, sharedDay, day: thought.day })
    }
  }

  return [...lockedDays.values()]
}

const navItems: { id: Screen; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: '⌂' },
  { id: 'journal', label: 'Journal', icon: '✎' },
  { id: 'shared', label: 'Shared', icon: '♡' },
  { id: 'history', label: 'Library', icon: '◷' },
  { id: 'account', label: 'Account', icon: '◎' },
]

function App() {
  const [screen, setScreen] = useState<Screen>('home')
  const currentWeekIndex = getCurrentWeekIndex()
  const currentWeekId = weeks[currentWeekIndex].id
  const [user, setUser] = useState<User | null>(null)
  const authUserId = useRef<string | null>(null)
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [authLoading, setAuthLoading] = useState(Boolean(supabase))
  const [splashState, setSplashState] = useState<'visible' | 'fading' | 'hidden'>('visible')
  const [couple, setCouple] = useState<CoupleInfo | null>(null)
  const [coupleLoading, setCoupleLoading] = useState(Boolean(supabase))
  const [coupleRefresh, setCoupleRefresh] = useState(0)
  const [syncLoading, setSyncLoading] = useState(Boolean(supabase))
  const [syncStatus, setSyncStatus] = useState<'local' | 'syncing' | 'synced'>(supabase ? 'syncing' : 'local')
  const [partnerName, setPartnerName] = useState('Jordan')
  const [persistedState] = useState(() => loadPersistedState(currentWeekIndex))
  const [weekIndex, setWeekIndex] = useState(currentWeekIndex)
  const [thoughts, setThoughts] = useState(persistedState.thoughts)
  const [entryText, setEntryText] = useState('')
  const [reflectionDate, setReflectionDate] = useState('')
  const [editingThoughtId, setEditingThoughtId] = useState<string | null>(null)
  const [referenceInput, setReferenceInput] = useState('')
  const [references, setReferences] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [weeklyCompletions, setWeeklyCompletions] = useState(persistedState.weeklyCompletions)
  const [weeklyUnlocks, setWeeklyUnlocks] = useState(persistedState.weeklyUnlocks)
  const [lockedReflectionDays, setLockedReflectionDays] = useState<LockedReflectionDay[]>([])

  useEffect(() => {
    if (!supabase) return
    let active = true
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      const nextUser = session?.user ?? null
      if (authUserId.current !== nextUser?.id) {
        authUserId.current = nextUser?.id ?? null
        setCouple(null)
      }
      setUser(nextUser)
      setAuthLoading(false)
    })
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setNotice(error.message)
      const sessionUser = data.session?.user ?? null
      authUserId.current = sessionUser?.id ?? null
      setUser(sessionUser)
      setAuthLoading(false)
    }).catch((error: unknown) => {
      if (active) {
        setNotice(error instanceof Error ? error.message : 'Unable to load your sign-in session.')
        setAuthLoading(false)
      }
    })
    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!supabase || !user) {
      setCouple(null)
      setCoupleLoading(false)
      return
    }
    let active = true
    setCoupleLoading(true)
    getCoupleInfo(user.id).then((info) => {
      if (!active) return
      setCouple(info)
      if (info) setPartnerName(info.partnerName)
    }).catch((error: unknown) => {
      if (active) {
        setNotice(error instanceof Error ? error.message : 'Unable to load your shared space.')
        setSyncStatus('syncing')
      }
    }).finally(() => {
      if (active) setCoupleLoading(false)
    })
    return () => { active = false }
  }, [user?.id, coupleRefresh])

  useEffect(() => {
    if (supabase && (!user || !couple)) return
    const storageKey = `bound-how-it-works-seen:${user?.id ?? 'local'}`
    try {
      setTutorialOpen(window.localStorage.getItem(storageKey) !== 'true')
    } catch (error) {
      setTutorialOpen(true)
      setNotice(error instanceof Error ? `Could not remember the tutorial preference: ${error.message}` : 'Could not remember the tutorial preference.')
    }
  }, [user?.id, couple?.id])

  useEffect(() => {
    const client = supabase
    if (!client || !user || !couple) return
    let active = true
    let refreshVersion = 0
    setSyncLoading(true)
    setSyncStatus('syncing')
    const refresh = async () => {
      const version = ++refreshVersion
      try {
        const data = await loadCoupleData(couple.id, user.id, couple.partnerName)
        if (!active || version !== refreshVersion) return
        setThoughts(data.reflections)
        setWeeklyCompletions(data.completions)
        setWeeklyUnlocks(data.unlocks)
        setLockedReflectionDays(data.lockedReflectionDays)
      } catch (error) {
        if (!active || version !== refreshVersion) return
        setSyncStatus('syncing')
        setNotice(error instanceof Error ? error.message : 'Unable to sync shared study data.')
      } finally {
        if (active && version === refreshVersion) setSyncLoading(false)
      }
    }
    void refresh()
    const channel = client.channel(`couple-sync:${couple.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'reflections',
        filter: `couple_id=eq.${couple.id}`,
      }, () => { void refresh() })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'weekly_progress',
        filter: `couple_id=eq.${couple.id}`,
      }, () => { void refresh() })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'reflection_activity',
        filter: `couple_id=eq.${couple.id}`,
      }, () => { void refresh() })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'couple_members',
        filter: `couple_id=eq.${couple.id}`,
      }, () => { setCoupleRefresh((value) => value + 1) })
      .subscribe((status) => {
        if (!active) return
        if (status === 'SUBSCRIBED') {
          setSyncStatus('synced')
          void refresh()
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setSyncStatus('syncing')
      })
    return () => {
      active = false
      void client.removeChannel(channel)
    }
  }, [user?.id, couple])

  useEffect(() => {
    if (supabase) return
    const state: PersistedState = { thoughts, weeklyCompletions, weeklyUnlocks }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }, [thoughts, weeklyCompletions, weeklyUnlocks])

  const week = weeks[weekIndex]
  const isCurrentWeek = week.id === currentWeekId
  const weekCompletion = weeklyCompletions[week.id] ?? { you: false, partner: false }
  const yourWeekComplete = weekCompletion.you
  const partnerWeekComplete = weekCompletion.partner
  const weeklyUnlocked = Boolean(weeklyUnlocks[week.id])
  const hasTodayEntry = isCurrentWeek && thoughts.some((thought) => thought.author === 'You' && thought.day === 'Today')
  const partnerTodayDone = isCurrentWeek && (
    thoughts.some((thought) => (
      supabase ? thought.userId !== user?.id && thought.day === 'Today' : thought.author === partnerName && thought.day === 'Today'
    ))
    || lockedReflectionDays.some((day) => day.day === 'Today')
  )
  const unlocked = hasTodayEntry && partnerTodayDone
  const weekThoughts = thoughts.filter((thought) => (
    thought.weekId === week.id
    || (!supabase && !thought.weekId && isCurrentWeek)
  ))
  const yourWeekThoughts = weekThoughts.filter((thought) => supabase ? thought.userId === user?.id : thought.author === 'You')
  const partnerWeekThoughts = weekThoughts.filter((thought) => supabase ? thought.userId !== user?.id : thought.author !== 'You')
  const weekLockedReflectionDays = weeklyUnlocked ? [] : supabase
    ? lockedReflectionDays.filter((day) => day.weekId === week.id)
    : getLocalLockedReflectionDays(weekThoughts, week.id)
  const ownJournalEntries = yourWeekThoughts

  const pageTitle = useMemo(() => ({
    home: 'Study together',
    journal: 'Your journal',
    shared: 'Shared reflections',
    history: 'Your library',
    account: 'Account and partner',
  }[screen]), [screen])
  const todayLabels = getTodayLabels()

  const startupLoading = Boolean(supabase && (
    authLoading || (user && (coupleLoading || (couple && syncLoading)))
  ))

  useEffect(() => {
    if (startupLoading || splashState !== 'visible') return
    const timeout = window.setTimeout(() => setSplashState('fading'), 1000)
    return () => window.clearTimeout(timeout)
  }, [startupLoading, splashState])

  useEffect(() => {
    if (splashState !== 'fading') return
    const timeout = window.setTimeout(() => setSplashState('hidden'), 1000)
    return () => window.clearTimeout(timeout)
  }, [splashState])

  function withStartupSplash(content: ReactNode) {
    return <>
      {content}
      {splashState !== 'hidden' && <StartupSplash fading={splashState === 'fading'} />}
    </>
  }

  function changeWeek(direction: number) {
    setWeekIndex((index) => Math.min(weeks.length - 1, Math.max(0, index + direction)))
  }

  async function toggleWeeklyCompletion() {
    const next = !yourWeekComplete
    if (supabase) {
      if (!user || !couple) {
        setNotice('Sign in and connect to a shared space before saving study progress.')
        return
      }
      try {
        await saveWeeklyCompletion(couple.id, user.id, week.id, next)
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Unable to save weekly progress.')
        return
      }
    }
    setWeeklyCompletions((current) => ({
      ...current,
      [week.id]: { ...(current[week.id] ?? { you: false, partner: false }), you: next },
    }))
    setWeeklyUnlocks((current) => ({ ...current, [week.id]: next }))
  }

  function addReference() {
    const value = referenceInput.trim().replace(/[,.]$/, '')
    if (value && !references.some((ref) => ref.toLowerCase() === value.toLowerCase())) {
      setReferences((current) => [...current, value])
      setReferenceInput('')
    }
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!entryText.trim()) {
      setNotice('Add a thought or a few words before saving.')
      return
    }
    const text = entryText.trim()
    if (editingThoughtId) {
      if (supabase) {
        if (!user || !couple) {
          setNotice('Sign in and connect to a shared space before editing reflections.')
          return
        }
        try {
          const updated = await updateReflection(couple.id, user.id, editingThoughtId, text, references)
          setThoughts((current) => current.map((thought) => thought.id === updated.id ? {
            ...thought,
            text: updated.body,
            refs: updated.scripture_references,
          } : thought))
        } catch (error) {
          setNotice(error instanceof Error ? error.message : 'Unable to update your reflection.')
          return
        }
      } else {
        setThoughts((current) => current.map((thought) => thought.id === editingThoughtId
          ? { ...thought, text, refs: references }
          : thought))
      }
    } else if (supabase) {
      if (!user || !couple) {
        setNotice('Sign in and connect to a shared space before saving reflections.')
        return
      }
      try {
        const sharedDay = reflectionDate || getTodayDateKey()
        const saved = await saveReflection(couple.id, user.id, week.id, sharedDay, text, references)
        setThoughts((current) => [{
          id: saved.id,
          userId: saved.user_id,
          author: 'You',
          text: saved.body,
          refs: saved.scripture_references,
          day: getReflectionDayLabel(sharedDay),
          sharedDay: saved.shared_day,
          weekId: saved.week_id,
        }, ...current])
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Unable to save your reflection.')
        return
      }
    } else {
      const sharedDay = reflectionDate || getTodayDateKey()
      setThoughts((current) => [
        { id: String(Date.now()), author: 'You', text, refs: references, day: getReflectionDayLabel(sharedDay), sharedDay, weekId: week.id },
        ...current,
      ])
    }
    setEntryText('')
    setReferences([])
    setReferenceInput('')
    setEditingThoughtId(null)
    setNotice(editingThoughtId ? 'Your reflection was updated.' : 'Your reflection is saved.')
    setScreen('home')
  }

  async function signOut() {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) setNotice(error.message)
  }

  async function copyInviteCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setNotice('Invite code copied. Send it to your partner.')
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Clipboard access was denied.'
      setNotice(`Could not copy the invite code: ${detail} Select and copy the code manually.`)
    }
  }

  function openJournal() {
    setNotice('')
    setEditingThoughtId(null)
    setEntryText('')
    setReferences([])
    setReferenceInput('')
    setReflectionDate(isCurrentWeek ? getTodayDateKey() : week.endDate)
    setScreen('journal')
  }

  function editThought(thought: Thought) {
    setNotice('')
    setEditingThoughtId(thought.id)
    setEntryText(thought.text)
    setReferences(thought.refs)
    setReferenceInput('')
    setReflectionDate(thought.sharedDay ?? getTodayDateKey())
    setScreen('journal')
  }

  function cancelJournal() {
    setEditingThoughtId(null)
    setEntryText('')
    setReferences([])
    setReferenceInput('')
    setReflectionDate('')
    setScreen('home')
  }

  function handleAccountDeleted() {
    setNotice('Your account has been deleted.')
    setScreen('home')
    setCouple(null)
  }

  function handleSpaceChanged(message: string) {
    setNotice(message)
    setScreen('home')
    setCoupleRefresh((value) => value + 1)
  }

  function dismissTutorial() {
    setTutorialOpen(false)
    const storageKey = `bound-how-it-works-seen:${user?.id ?? 'local'}`
    try {
      window.localStorage.setItem(storageKey, 'true')
    } catch (error) {
      setNotice(error instanceof Error ? `Could not remember the tutorial preference: ${error.message}` : 'Could not remember the tutorial preference.')
    }
  }

  if (startupLoading) return <StartupSplash />
  if (supabase && passwordRecovery) return withStartupSplash(<AccountAccess
    recoveryMode
    onRecoveryComplete={() => {
      setPasswordRecovery(false)
      setNotice('Your password has been updated.')
    }}
    onComplete={() => setNotice('Signed in.')}
    onAccountDeleted={handleAccountDeleted}
  />)
  if (supabaseConfigIncomplete) return withStartupSplash(<main className="account-page"><section className="account-card"><h1>Supabase setup is incomplete</h1><p>Set both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, or remove both values to use local-only mode.</p></section></main>)
  if (supabase && !user) return withStartupSplash(<AccountAccess onComplete={() => setNotice('Signed in.')} onAccountDeleted={handleAccountDeleted} externalMessage={notice} />)
  if (supabase && user && !couple) return withStartupSplash(<AccountAccess user={user} externalMessage={notice} onComplete={(inviteCode) => {
    if (inviteCode) setNotice('Your shared space is ready. The invite code is on your home screen.')
    setCoupleRefresh((value) => value + 1)
  }} onAccountDeleted={handleAccountDeleted} />)

  return withStartupSplash(
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setScreen('home')} aria-label="Bound home">
          <span className="brand-mark"><img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" /></span>
          <span className="brand-name">Bound</span>
        </button>
        <div className="topbar-tagline">Study the scriptures together.</div>
        <div className="profile-button" aria-label={`You and ${partnerName}`}><span className="profile-label">You &amp; {partnerName}</span></div>
        {supabase && <span className={`sync-indicator ${syncStatus === 'synced' ? 'synced' : 'syncing'}`} role="status">{syncStatus === 'synced' ? 'Up to date' : 'Updating'}</span>}
        {!supabase && <span className="sync-indicator local" role="status">Saved on this device</span>}
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-label">YOUR SPACE</div>
          <Navigation screen={screen} setScreen={setScreen} />
          <div className="sidebar-note">
            <span className="note-spark">✳</span>
            <p>Read, record impressions, and share with one another.</p>
          </div>
          <div className="sidebar-footer">A shared study journal <span>♡</span></div>
        </aside>

        <main className="main-content">
          {screen === 'home' && <div className="mobile-greeting">
            <span className="eyebrow">{todayLabels.long.toUpperCase()}</span>
            <h1>{pageTitle}</h1>
          </div>}
          {notice && <div className="notice" role="status"><span>✳</span>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
          {screen === 'home' && <Home
            week={week}
            inviteCode={couple && !couple.hasPartner ? couple.inviteCode : null}
            onCopyInviteCode={copyInviteCode}
            tutorialOpen={tutorialOpen}
            onShowTutorial={() => setTutorialOpen(true)}
            onDismissTutorial={dismissTutorial}
            partnerName={partnerName}
            isCurrentWeek={isCurrentWeek}
            isPastWeek={weekIndex < currentWeekIndex}
            yourWeekThoughtCount={yourWeekThoughts.length}
            partnerWeekThoughtCount={partnerWeekThoughts.length}
            weekIndex={weekIndex}
            onChangeWeek={changeWeek}
            onJournal={openJournal}
            onShared={() => setScreen('shared')}
            yourDone={hasTodayEntry}
            partnerDone={partnerTodayDone}
            yourWeekComplete={yourWeekComplete}
            partnerWeekComplete={partnerWeekComplete}
            onToggleWeeklyCompletion={toggleWeeklyCompletion}
            weeklyUnlocked={weeklyUnlocked}
            unlocked={unlocked}
          />}
          {screen === 'journal' && <Journal
            week={week}
            weeklyUnlocked={weeklyUnlocked}
            entries={ownJournalEntries}
            reflectionDate={reflectionDate}
            setReflectionDate={setReflectionDate}
            isCurrentWeek={isCurrentWeek}
            isPastWeek={weekIndex < currentWeekIndex}
            editingThoughtId={editingThoughtId}
            entryText={entryText}
            setEntryText={setEntryText}
            referenceInput={referenceInput}
            setReferenceInput={setReferenceInput}
            references={references}
            setReferences={setReferences}
            onAddReference={addReference}
            onSave={saveEntry}
            onEdit={editThought}
            onCancel={cancelJournal}
          />}
          {screen === 'shared' && <Shared
            thoughts={weekThoughts}
            lockedReflectionDays={weekLockedReflectionDays}
            week={week}
            partnerName={partnerName}
            onJournal={openJournal}
            onHistory={() => setScreen('history')}
          />}
          {screen === 'history' && <History
            thoughts={thoughts}
            weeks={weeks}
            currentWeekIndex={currentWeekIndex}
            userId={user?.id}
            partnerName={partnerName}
          />}
          {screen === 'account' && supabase && user && couple && <AccountSettings
            user={user}
            couple={couple}
            reflections={thoughts}
            weeks={weeks}
            weeklyCompletions={weeklyCompletions}
            onStudyDataImported={() => setCoupleRefresh((value) => value + 1)}
            onSignOut={signOut}
            onSpaceChanged={handleSpaceChanged}
            onAccountDeleted={handleAccountDeleted}
          />}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Main navigation">
        <Navigation screen={screen} setScreen={setScreen} />
      </nav>
    </div>,
  )
}

function StartupSplash({ fading = false }: { fading?: boolean }) {
  return <div className={`startup-splash ${fading ? 'is-fading' : ''}`} role="status" aria-label="Opening your study space">
    <img src={`${import.meta.env.BASE_URL}icons/LoadingScreen.jpg`} alt="" />
  </div>
}

function Navigation({ screen, setScreen }: { screen: Screen; setScreen: (screen: Screen) => void }) {
  const items = supabase ? navItems : navItems.filter((item) => item.id !== 'account')
  return <div className="nav-items">{items.map((item) => (
    <button key={item.id} className={`nav-item ${screen === item.id ? 'active' : ''}`} onClick={() => setScreen(item.id)} aria-current={screen === item.id ? 'page' : undefined}>
      <span className="nav-icon">{item.icon}</span><span>{item.label}</span>
    </button>
  ))}</div>
}

function WeekSwitcher({ week, weekIndex, onChangeWeek }: { week: ReadingWeek; weekIndex: number; onChangeWeek: (direction: number) => void }) {
  return <div className="week-switcher">
    <button className="round-control" onClick={() => onChangeWeek(-1)} disabled={weekIndex === 0} aria-label="Previous week">←</button>
    <div className="week-switcher-copy"><span>COME, FOLLOW ME {week.year} <i>·</i> WEEK {week.number}</span><strong>{week.dates}</strong></div>
    <button className="round-control" onClick={() => onChangeWeek(1)} disabled={weekIndex === weeks.length - 1} aria-label="Next week">→</button>
  </div>
}

function Home(props: {
  week: ReadingWeek; inviteCode: string | null; onCopyInviteCode: (code: string) => void; partnerName: string; weekIndex: number; onChangeWeek: (direction: number) => void; onJournal: () => void; onShared: () => void;
  isCurrentWeek: boolean; isPastWeek: boolean; yourWeekThoughtCount: number; partnerWeekThoughtCount: number;
  tutorialOpen: boolean; onShowTutorial: () => void; onDismissTutorial: () => void;
  yourDone: boolean; partnerDone: boolean; yourWeekComplete: boolean; partnerWeekComplete: boolean; onToggleWeeklyCompletion: () => void; weeklyUnlocked: boolean; unlocked: boolean
}) {
  const { week, inviteCode, onCopyInviteCode, tutorialOpen, onShowTutorial, onDismissTutorial, partnerName, isCurrentWeek, isPastWeek, yourWeekThoughtCount, partnerWeekThoughtCount, weekIndex, onChangeWeek, onJournal, onShared, yourDone, partnerDone, yourWeekComplete, partnerWeekComplete, onToggleWeeklyCompletion, weeklyUnlocked, unlocked } = props
  const todayLabels = getTodayLabels()
  const attestationCount = Number(yourWeekComplete) + Number(partnerWeekComplete)
  const attestationSummary = yourWeekComplete && partnerWeekComplete
    ? 'You and your partner completed the reading'
    : yourWeekComplete
      ? 'You attested · waiting for your partner'
      : partnerWeekComplete
        ? `${partnerName} attested · your response is still needed`
        : 'Tap to confirm when you finish the reading'
  return <div className="page-content">
    {inviteCode && <section className="partner-invite" aria-labelledby="partner-invite-title">
      <div className="partner-invite-copy">
        <span className="eyebrow">SHARE WITH YOUR PARTNER</span>
        <h3 id="partner-invite-title">Invite your partner</h3>
        <p>They can join your shared space using this code.</p>
      </div>
      <code className="partner-invite-code" aria-label="Partner invite code">{inviteCode}</code>
      <button type="button" className="button-outline" onClick={() => onCopyInviteCode(inviteCode)}>Copy invite code</button>
    </section>}
    {tutorialOpen ? <section className="tutorial-card" aria-labelledby="tutorial-title">
      <div className="tutorial-heading">
        <div><span className="eyebrow">WELCOME TO BOUND</span><h3 id="tutorial-title">A simple way to study together</h3></div>
      </div>
      <p className="tutorial-intro">Read this week’s Come, Follow Me assignment, write a reflection, and share your thoughts. {inviteCode ? 'Your partner can join with the code above.' : 'Your partner’s activity appears here.'}</p>
      <div className="tutorial-steps">
        <article className="tutorial-step"><span>1</span><div><h4>Read</h4><p>Read this week’s Come, Follow Me assignment. Use the arrows to browse other weeks.</p></div></article>
        <article className="tutorial-step"><span>2</span><div><h4>Write</h4><p>Save a thought, question, or scripture reference in Journal.</p></div></article>
        <article className="tutorial-step"><span>3</span><div><h4>Share</h4><p>During the week, you can read your partner’s reflections only on days you both wrote.</p></div></article>
        <article className="tutorial-step"><span>4</span><div><h4>Attest and celebrate</h4><p>Miss a day? That day’s partner reflection stays locked until you confirm finishing the week’s reading. Then all reflections for the week unlock for you.</p></div></article>
      </div>
      <div className="tutorial-footer">
        <button type="button" className="button-primary tutorial-dismiss" onClick={onDismissTutorial}>Got it, start studying <span>→</span></button>
      </div>
    </section> : null}
    <section className="week-hero">
      <div className="hero-texture" />
      <div className="hero-top"><span className="hero-kicker">YOUR WEEKLY READING</span><span className="hero-flower">✳</span></div>
      <h2>{week.title}</h2>
      <p className="hero-theme">This week’s scripture reading.</p>
      <WeekSwitcher week={week} weekIndex={weekIndex} onChangeWeek={onChangeWeek} />
    </section>

    <div className="home-grid">
      <section className="panel today-panel">
        {isCurrentWeek ? <>
          <div className="panel-heading"><div><span className="eyebrow">DAILY JOURNAL</span><h3>Today’s journal</h3></div><span className="date-stamp">{todayLabels.short.toUpperCase()}</span></div>
          <div className="daily-status">
            <PersonStatus name="You" subtitle={yourDone ? 'Reflection saved' : 'Not yet written'} done={yourDone} />
            <div className="status-divider"><span>+</span></div>
            <PersonStatus name={partnerName} subtitle={partnerDone ? 'Reflection shared' : 'Not yet shared'} done={partnerDone} partner />
          </div>
          <p className={`daily-share-note ${unlocked ? 'is-open' : ''}`}>
            {unlocked ? 'You both shared today. Your reflections are ready to read.' : 'Your reflections are always available. Your partner’s today will appear when you both share.'}
          </p>
          <div className="today-actions">
            <button className="button-primary" onClick={onJournal}><span>✎</span>{yourDone ? 'Review or add a reflection' : 'Write a reflection'}</button>
            {unlocked && <button className="button-outline" onClick={onShared}>Read this week’s reflections <span>→</span></button>}
          </div>
        </> : isPastWeek ? <>
          <div className="panel-heading"><div><span className="eyebrow">PAST WEEK</span><h3>Add to this past week?</h3></div><span className="date-stamp">WEEK {week.number}</span></div>
          <div className="past-week-activity" aria-label={`${yourWeekThoughtCount} of your reflections and ${partnerWeekThoughtCount} of ${partnerName}’s reflections`}>
            <span><i className={`mini-dot ${yourWeekThoughtCount ? 'you-dot' : ''}`} />You · {yourWeekThoughtCount}</span>
            <span><i className={`mini-dot ${partnerWeekThoughtCount ? 'jordan-dot' : ''}`} />{partnerName} · {partnerWeekThoughtCount}</span>
          </div>
          <p className="daily-share-note">Looking back at week {week.number}? Add another thought to it whenever you like.</p>
          <div className="today-actions">
            <button className="button-primary" onClick={onJournal}><span>✎</span>Add a thought to this past week</button>
            <button className="button-outline" onClick={onShared}>Read this week’s reflections <span>→</span></button>
          </div>
        </> : <>
          <div className="panel-heading"><div><span className="eyebrow">UPCOMING WEEK</span><h3>Get ready for this week</h3></div><span className="date-stamp">WEEK {week.number}</span></div>
          <p className="daily-share-note">This reading week has not started yet.</p>
        </>}
      </section>
    </div>

    <details className={`weekly-attestation panel ${weeklyUnlocked ? 'is-achieved' : ''}`}>
      <summary className="attestation-summary">
        <span className="attestation-summary-emblem" aria-hidden="true">{weeklyUnlocked ? '✧' : '✳'}</span>
        <span className="attestation-summary-copy">
          <span className="eyebrow">COME, FOLLOW ME · WEEK {week.number}</span>
          <span className="attestation-summary-title">Have you completed this week’s reading?</span>
          <span className="attestation-summary-status">{attestationSummary}</span>
        </span>
        <span className="attestation-summary-count" aria-label={`${attestationCount} of 2 complete`}>{attestationCount}/2</span>
        <span className="attestation-chevron" aria-hidden="true">⌄</span>
      </summary>
      <div className="attestation-content">
        <p className="attestation-explanation">When you finish this week’s Come, Follow Me assignment, confirm your reading below.</p>
        <button
          type="button"
          className={`attestation-button ${yourWeekComplete ? 'is-attested' : ''}`}
          onClick={onToggleWeeklyCompletion}
          aria-pressed={yourWeekComplete}
        >
          <span aria-hidden="true">{yourWeekComplete ? '✓' : '○'}</span>
          {yourWeekComplete ? 'Reading complete — undo my attestation' : 'Yes, I completed this week’s reading'}
        </button>
        <div className="attestation-members" role="group" aria-label="Weekly reading attestations">
          <AttestationStatus name="You" complete={yourWeekComplete} own />
          <AttestationStatus name={partnerName} complete={partnerWeekComplete} />
        </div>
        <div className="attestation-progress">
          <div
            className="attestation-progress-track"
            role="progressbar"
            aria-label="Reading attestations"
            aria-valuenow={attestationCount}
            aria-valuemin={0}
            aria-valuemax={2}
          ><span style={{ width: `${attestationCount * 50}%` }} /></div>
          <span>{attestationCount} of 2 complete</span>
        </div>
        {weeklyUnlocked ? <div className="attestation-achievement" role="status">
          <span className="achievement-star" aria-hidden="true">✧</span>
          <div><strong>Your weekly reflections are unlocked!</strong><p>You confirmed completing this week’s reading. You can now see every reflection from the week.</p></div>
          <button type="button" className="button-outline" onClick={onShared}>Review all weekly reflections <span>→</span></button>
        </div> : <p className="attestation-hint">Your reflections are always available to you. Before you confirm the reading, your partner’s entries appear only on days you both wrote.</p>}
      </div>
    </details>
    {!tutorialOpen && <button type="button" className="tutorial-trigger" onClick={onShowTutorial}>How Bound works <span>→</span></button>}
  </div>
}

function AttestationStatus({ name, complete, own = false }: { name: string; complete: boolean; own?: boolean }) {
  return <div className={`attestation-member ${complete ? 'is-complete' : ''}`}>
    <span className={`avatar ${own ? 'you-avatar' : 'jordan-avatar'}`}>{own ? 'Y' : name.charAt(0).toUpperCase()}</span>
    <span className="attestation-member-copy"><strong>{name}</strong><small>{complete ? 'Reading attested' : own ? 'Not confirmed yet' : 'Waiting for partner'}</small></span>
    <span className="attestation-member-mark" aria-hidden="true">{complete ? '✓' : '·'}</span>
  </div>
}

function PersonStatus({ name, subtitle, done, partner = false }: { name: string; subtitle: string; done: boolean; partner?: boolean }) {
  return <div className="person-status"><span className={`avatar ${partner ? 'jordan-avatar' : 'you-avatar'}`}>{partner ? name.charAt(0).toUpperCase() : 'Y'}</span><div className="person-copy"><strong>{name}</strong><span>{subtitle}</span></div><span className={`status-check ${done ? 'done' : ''}`}>{done ? '✓' : '·'}</span></div>
}

function Journal(props: {
  week: ReadingWeek; weeklyUnlocked: boolean; entries: Thought[]; reflectionDate: string; setReflectionDate: (value: string) => void; isCurrentWeek: boolean; isPastWeek: boolean; editingThoughtId: string | null; entryText: string; setEntryText: (value: string) => void; referenceInput: string; setReferenceInput: (value: string) => void;
  references: string[]; setReferences: (values: string[]) => void; onAddReference: () => void; onSave: (event: FormEvent<HTMLFormElement>) => void; onEdit: (thought: Thought) => void; onCancel: () => void
}) {
  const { week, weeklyUnlocked, entries, reflectionDate, setReflectionDate, isCurrentWeek, isPastWeek, editingThoughtId, entryText, setEntryText, referenceInput, setReferenceInput, references, setReferences, onAddReference, onSave, onEdit, onCancel } = props
  const referenceSuggestions = getWeekReferenceSuggestions(week)
  const dateHeading = isCurrentWeek ? getTodayLabels().long.toUpperCase() : week.dates.toUpperCase()
  return <div className="page-content subpage">
    <div className="subpage-intro"><span className="eyebrow">{dateHeading} <i>·</i> WEEK {week.number}</span><h2>{editingThoughtId ? 'Edit a reflection' : 'Add a reflection'}</h2><p>{editingThoughtId ? 'Update this entry; your other reflections will stay separate.' : 'Write what you learned, a question, or a scripture reference.'}</p></div>
    <section className="journal-existing panel" aria-labelledby="journal-existing-title">
      <div className="journal-existing-heading">
        <div><span className="eyebrow">{isCurrentWeek ? 'THIS WEEK' : isPastWeek ? 'PAST WEEK' : 'UPCOMING WEEK'}</span><h3 id="journal-existing-title">{isCurrentWeek ? 'Your entries this week' : 'Your entries in this week'}</h3></div>
        <span className="journal-entry-count">{entries.length}</span>
      </div>
      {entries.length > 0 ? <div className="journal-existing-list">{entries.map((thought, index) => <article className="journal-existing-entry" key={thought.id}>
        <div className="journal-existing-entry-heading"><strong>{thought.day} · Entry {index + 1}</strong><button type="button" className="text-button" onClick={() => onEdit(thought)} aria-pressed={editingThoughtId === thought.id}>{editingThoughtId === thought.id ? 'Editing' : 'Edit'}</button></div>
        <p>{thought.text}</p>
        {thought.refs.length > 0 && <div className="thought-refs">{thought.refs.map((ref) => <span key={ref}>{ref}</span>)}</div>}
      </article>)}</div> : <p className="journal-empty">No reflections saved for this week yet.</p>}
    </section>
    <form className="journal-form panel" onSubmit={onSave}>
      {!isCurrentWeek && <label className="field-label" htmlFor="reflection-date">Day in this week
        <select id="reflection-date" value={reflectionDate} onChange={(event) => setReflectionDate(event.target.value)} disabled={Boolean(editingThoughtId)}>
          {getWeekDays(week).map((day) => <option value={day.date} key={day.date}>{day.label}</option>)}
        </select>
      </label>}
      <label className="field-label" htmlFor="reflection">Reflection</label>
      <textarea id="reflection" value={entryText} onChange={(event) => setEntryText(event.target.value)} placeholder="What did you learn or notice?" rows={6} maxLength={1000} autoFocus />
      <div className="form-meta"><span>{weeklyUnlocked ? 'Your weekly confirmation makes every reflection for this week visible to you.' : 'Daily reflections are shared when you both write that day. Your weekly confirmation reveals every reflection for the week to you.'}</span><span>{entryText.length} / 1,000</span></div>
      <div className="reference-field">
        <label className="field-label" htmlFor="reference">Scripture references <span>OPTIONAL</span></label>
        <div className="reference-input-row"><span className="reference-icon">⌕</span><input id="reference" value={referenceInput} onChange={(event) => setReferenceInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onAddReference() } }} placeholder="Add a scripture reference" /><button type="button" className="add-reference" onClick={onAddReference} disabled={!referenceInput.trim()}>Add</button></div>
        {referenceSuggestions.length > 0 && <div className="reference-suggestions">{referenceSuggestions.filter((ref) => !references.includes(ref)).map((ref) => <button type="button" key={ref} onClick={() => setReferences([...references, ref])}>+ {ref}</button>)}</div>}
        {references.length > 0 && <div className="reference-chips">{references.map((ref) => <span className="reference-chip" key={ref}>{ref}<button type="button" onClick={() => setReferences(references.filter((item) => item !== ref))} aria-label={`Remove ${ref}`}>×</button></span>)}</div>}
      </div>
      <div className="journal-footer"><button type="button" className="text-button" onClick={onCancel}>Cancel</button><button type="submit" className="button-primary" disabled={entryText.length > 1000}>{editingThoughtId ? 'Save changes' : 'Save reflection'} <span>→</span></button></div>
    </form>
    <div className="privacy-note"><span>⌑</span><p>{weeklyUnlocked ? 'You confirmed the reading, so all reflections for this week are visible to you.' : 'Your reflections are always available to you. Your partner’s entries appear on days you both wrote; your confirmation reveals the rest of the week to you.'}</p></div>
  </div>
}

function Shared(props: {
  thoughts: Thought[]; lockedReflectionDays: LockedReflectionDay[]; week: ReadingWeek; partnerName: string; onJournal: () => void; onHistory: () => void
}) {
  const { thoughts, lockedReflectionDays, week, partnerName, onJournal, onHistory } = props
  return <div className="page-content subpage">
    <div className="subpage-intro"><span className="eyebrow">SHARED JOURNAL <i>·</i> WEEK {week.number} · {week.year}</span><h2>Shared reflections</h2><p>{week.dates} · Your reflections are always visible to you.</p></div>
    {lockedReflectionDays.length > 0 && <details className="shared-access-note">
      <summary>
        <span aria-hidden="true">i</span>
        <strong>Why some reflections are locked</strong>
        <span className="shared-access-chevron" aria-hidden="true">⌄</span>
      </summary>
      <p>Missed a day? Finish this week’s reading to unlock that reflection. Your confirmation unlocks all of this week’s reflections for you.</p>
    </details>}
    <SharedWeekDays thoughts={thoughts} lockedReflectionDays={lockedReflectionDays} week={week} partnerName={partnerName} />
    <div className="shared-footer"><span>Week {week.number} · {week.year} <b>♡</b></span><button className="text-button" onClick={onJournal}>Write a reflection <span>→</span></button><button className="text-button" onClick={onHistory}>View library <span>→</span></button></div>
  </div>
}

function SharedWeekDays({ thoughts, lockedReflectionDays, week, partnerName }: {
  thoughts: Thought[]; lockedReflectionDays: LockedReflectionDay[]; week: ReadingWeek; partnerName: string
}) {
  const days = getWeekDays(week)
  return <div className="shared-week-days">
    {days.map(({ date, label }) => {
      const dayThoughts = thoughts.filter((thought) => getThoughtDate(thought) === date)
      const lockedDays = lockedReflectionDays.filter((lockedDay) => lockedDay.sharedDay === date)
      const hasYou = dayThoughts.some((thought) => thought.author === 'You')
      const hasPartner = dayThoughts.some((thought) => thought.author !== 'You') || lockedDays.length > 0
      return <details className="shared-day" key={date}>
        <summary>
          <span className="shared-day-name">{label}</span>
          <span className="shared-day-status">
            <span className={hasYou ? 'is-active' : ''} aria-label={`You ${hasYou ? 'shared' : 'did not share'}`}><i className="mini-dot you-dot" />You</span>
            <span className={hasPartner ? 'is-active' : ''} aria-label={`${partnerName} ${hasPartner ? 'shared' : 'did not share'}`}><i className="mini-dot jordan-dot" />{partnerName}</span>
          </span>
          <span className="shared-day-chevron" aria-hidden="true">⌄</span>
        </summary>
        <div className="shared-day-content">
          {dayThoughts.length || lockedDays.length
            ? <ReflectionList thoughts={dayThoughts} lockedReflectionDays={lockedDays} partnerName={partnerName} emptyMessage="No reflections for this day yet." />
            : <p className="shared-day-empty">No reflections for this day yet.</p>}
        </div>
      </details>
    })}
  </div>
}

function getTodayDateKey() {
  const today = new Date()
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-')
}

function getReflectionDayLabel(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00`)
  const todayKey = getTodayDateKey()
  if (dateKey === todayKey) return 'Today'
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const yesterdayKey = [yesterday.getFullYear(), String(yesterday.getMonth() + 1).padStart(2, '0'), String(yesterday.getDate()).padStart(2, '0')].join('-')
  if (dateKey === yesterdayKey) return 'Yesterday'
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' }).format(date)
}

function getThoughtDate(thought: Thought) {
  if (thought.sharedDay) return thought.sharedDay
  if (thought.day === 'Today') return getTodayDateKey()
  if (thought.day === 'Yesterday') {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    return [yesterday.getFullYear(), String(yesterday.getMonth() + 1).padStart(2, '0'), String(yesterday.getDate()).padStart(2, '0')].join('-')
  }
  return ''
}

function getLegacyThoughtDate(thought: Thought, year: number) {
  if (!/^[A-Za-z]+\s+\d{1,2}$/.test(thought.day)) return ''
  const date = new Date(`${thought.day} ${year} 12:00:00`)
  if (Number.isNaN(date.getTime())) return ''
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

function getWeekDays(week: ReadingWeek) {
  const start = new Date(`${week.startDate}T12:00:00`)
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    const dateKey = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
    return {
      date: dateKey,
      label: new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).format(date),
    }
  })
}

function ReflectionList({ thoughts, lockedReflectionDays = [], partnerName, emptyMessage, sortOrder = 'oldest' }: {
  thoughts: Thought[]
  lockedReflectionDays?: LockedReflectionDay[]
  partnerName: string
  emptyMessage: string
  sortOrder?: 'newest' | 'oldest'
}) {
  const orderedThoughts = thoughts.slice().sort((left, right) => (
    (left.sharedDay ?? '').localeCompare(right.sharedDay ?? '') * (sortOrder === 'newest' ? -1 : 1)
  ))
  const dayOrder = new Map<string, number>()
  for (const thought of orderedThoughts) {
    const day = thought.sharedDay ?? thought.day
    if (!dayOrder.has(day)) dayOrder.set(day, dayOrder.size)
  }
  const entries = [
    ...orderedThoughts.map((thought) => ({
      kind: 'reflection' as const,
      day: thought.sharedDay ?? thought.day,
      thought,
    })),
    ...lockedReflectionDays.map((lockedDay) => ({
      kind: 'locked' as const,
      day: lockedDay.sharedDay,
      lockedDay,
    })),
  ]
  const usesDateKeys = entries.some((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry.day))
  entries.sort((left, right) => {
    if (usesDateKeys) return left.day.localeCompare(right.day)
    return (dayOrder.get(left.day) ?? Number.MAX_SAFE_INTEGER) - (dayOrder.get(right.day) ?? Number.MAX_SAFE_INTEGER)
  })

  return entries.length ? <div className="thought-list">{entries.map((entry) => entry.kind === 'reflection'
    ? <article className={`thought-card ${entry.thought.author === 'You' ? 'own-thought' : ''}`} key={entry.thought.id}>
      <div className="thought-header"><span className={`avatar small-avatar ${entry.thought.author === 'You' ? 'you-avatar' : 'jordan-avatar'}`}>{entry.thought.author === 'You' ? 'Y' : partnerName.charAt(0).toUpperCase()}</span><strong>{entry.thought.author}</strong><span className="thought-time">{entry.thought.day === 'Today' ? 'TODAY' : entry.thought.day.toUpperCase()}</span></div>
      <p className="thought-text">{entry.thought.text}</p>
      {entry.thought.refs.length > 0 && <div className="thought-refs">{entry.thought.refs.map((ref) => <span key={ref}>♡ &nbsp;{ref}</span>)}</div>}
    </article>
    : <LockedReflectionCard key={`${entry.lockedDay.weekId}-${entry.lockedDay.sharedDay}`} lockedDay={entry.lockedDay} partnerName={partnerName} />
  )}</div> : <div className="empty-thoughts"><span>✳</span><h3>No reflections yet</h3><p>{emptyMessage}</p></div>
}

function LockedReflectionCard({ lockedDay, partnerName }: { lockedDay: LockedReflectionDay; partnerName: string }) {
  const [expanded, setExpanded] = useState(false)
  const messageId = `unlock-${lockedDay.weekId}-${encodeURIComponent(lockedDay.sharedDay)}`

  return <article className={`thought-card locked-reflection-card ${expanded ? 'is-expanded' : ''}`}>
    <button
      type="button"
      className="locked-reflection-trigger"
      aria-expanded={expanded}
      aria-controls={messageId}
      aria-label={`${partnerName}’s reflection for ${lockedDay.day} is locked. ${expanded ? 'Hide details' : 'Show details'}`}
      onClick={() => setExpanded((current) => !current)}
    >
      <div className="thought-header">
        <span className="avatar small-avatar jordan-avatar">{partnerName.charAt(0).toUpperCase()}</span>
        <strong>{partnerName}</strong>
        <span className="reflection-lock-label">🔒 LOCKED THOUGHT</span>
        <span className="thought-time">{lockedDay.day === 'Today' ? 'TODAY' : lockedDay.day.toUpperCase()}</span>
        <span className="locked-card-chevron" aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
      </div>
    </button>
    <p className="locked-reflection-message" id={messageId} role="status" hidden={!expanded}>
      {lockedDay.day === 'Today'
        ? 'Write a reflection today, or finish this week’s reading, to unlock this thought.'
        : 'Please finish this week’s reading to unlock this thought.'}
    </p>
  </article>
}

type PersonFilter = 'all' | 'you' | 'partner'
type HistorySortOrder = 'newest' | 'oldest'

function History({ thoughts, weeks: historyWeeks, currentWeekIndex, userId, partnerName }: {
  thoughts: Thought[]
  weeks: ReadingWeek[]
  currentWeekIndex: number
  userId?: string
  partnerName: string
}) {
  const [personFilter, setPersonFilter] = useState<PersonFilter>('all')
  const [sortOrder, setSortOrder] = useState<HistorySortOrder>('newest')
  const entries = thoughts.filter((thought) => thought.text.trim()).length
  const visibleThoughts = thoughts.filter((thought) => {
    if (!thought.text.trim()) return false
    if (personFilter === 'you') return supabase ? thought.userId === userId : thought.author === 'You'
    if (personFilter === 'partner') return supabase ? thought.userId !== userId : thought.author !== 'You'
    return true
  })
  const getThoughtWeekIndex = (thought: Thought) => thought.weekId
    ? historyWeeks.findIndex((week) => week.id === thought.weekId)
    : supabase ? -1 : currentWeekIndex
  const thoughtsByWeek = new Map<number, Thought[]>()
  for (const thought of visibleThoughts) {
    const weekIndex = getThoughtWeekIndex(thought)
    if (weekIndex < 0 || weekIndex > currentWeekIndex) continue
    const weekThoughts = thoughtsByWeek.get(weekIndex) ?? []
    weekThoughts.push(thought)
    thoughtsByWeek.set(weekIndex, weekThoughts)
  }
  const direction = sortOrder === 'newest' ? -1 : 1
  const visibleWeeks = [...thoughtsByWeek.entries()].sort(([left], [right]) => (left - right) * direction)

  return <div className="page-content subpage">
    <div className="subpage-intro"><span className="eyebrow">LIBRARY</span><h2>Your study library</h2><p>Review past reflections and scripture study.</p></div>
    <section className="history-summary panel"><div className="history-summary-icon">✳</div><div><span className="eyebrow">STUDY RECORD</span><h3>Study activity</h3><p>{entries} {entries === 1 ? 'reflection' : 'reflections'} saved.</p></div><div className="history-total"><strong>{entries}</strong><span>reflections</span></div></section>
    <div className="history-section-heading"><div><span className="eyebrow">COME, FOLLOW ME</span><h3>Browse reflections</h3></div><span className="history-years">{visibleThoughts.length} {visibleThoughts.length === 1 ? 'reflection' : 'reflections'}</span></div>
    <div className="history-controls">
      <label className="history-control">Filter by person
        <select value={personFilter} onChange={(event) => setPersonFilter(event.target.value as PersonFilter)}>
          <option value="all">All reflections</option>
          <option value="you">Your reflections</option>
          <option value="partner">{partnerName}’s reflections</option>
        </select>
      </label>
      <label className="history-control">Sort by
        <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as HistorySortOrder)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </label>
    </div>
    {visibleWeeks.length > 0 ? <div className="library-week-list">{visibleWeeks.map(([weekIndex, weekThoughts]) => {
      const week = historyWeeks[weekIndex]
      const dayGroups = new Map<string, { date: string; label: string; thoughts: Thought[] }>()
      const activityByDay = new Map<string, Thought[]>()
      for (const thought of weekThoughts) {
        const date = getThoughtDate(thought) || getLegacyThoughtDate(thought, week.year)
        const key = date || thought.day
        const dayGroup = dayGroups.get(key) ?? { date, label: thought.day, thoughts: [] }
        dayGroup.thoughts.push(thought)
        dayGroups.set(key, dayGroup)
      }
      for (const thought of thoughts) {
        if (!thought.text.trim() || getThoughtWeekIndex(thought) !== weekIndex) continue
        const date = getThoughtDate(thought) || getLegacyThoughtDate(thought, week.year)
        const key = date || thought.day
        const dayThoughts = activityByDay.get(key) ?? []
        dayThoughts.push(thought)
        activityByDay.set(key, dayThoughts)
      }
      const sortedDays = [...dayGroups.values()].sort((left, right) => {
        if (left.date && right.date) return left.date.localeCompare(right.date) * direction
        return left.label.localeCompare(right.label) * direction
      })
      return <details className="library-week" key={week.id}>
        <summary className="library-week-summary">
          <span className="library-week-copy"><span className="history-week-kicker">WEEK {week.number} · {week.year} {weekIndex === currentWeekIndex && <b>THIS WEEK</b>}</span><strong>{week.title}</strong><i>{week.dates}</i></span>
          <span className="library-week-count">{weekThoughts.length} {weekThoughts.length === 1 ? 'reflection' : 'reflections'}</span>
          <span className="shared-day-chevron" aria-hidden="true">⌄</span>
        </summary>
        <div className="library-week-days">
          {sortedDays.map((day) => {
            const date = day.date || day.thoughts.map(getThoughtDate).find(Boolean) || ''
            const dayLabel = date
              ? new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00`))
              : day.label
            const activityThoughts = activityByDay.get(day.date || day.label) ?? []
            const hasYou = activityThoughts.some((thought) => supabase ? thought.userId === userId : thought.author === 'You')
            const hasPartner = activityThoughts.some((thought) => supabase ? thought.userId !== userId : thought.author !== 'You')
            return <details className="shared-day history-library-day" key={day.date || day.label}>
              <summary>
                <span className="shared-day-name">{dayLabel}</span>
                <span className="shared-day-status">
                  <span className={hasYou ? 'is-active' : ''} aria-label={`You ${hasYou ? 'shared' : 'did not share'}`}><i className="mini-dot you-dot" />You</span>
                  <span className={hasPartner ? 'is-active' : ''} aria-label={`${partnerName} ${hasPartner ? 'shared' : 'did not share'}`}><i className="mini-dot jordan-dot" />{partnerName}</span>
                </span>
                <span className="shared-day-chevron" aria-hidden="true">⌄</span>
              </summary>
              <div className="shared-day-content"><ReflectionList thoughts={day.thoughts} partnerName={partnerName} emptyMessage="" sortOrder={sortOrder} /></div>
            </details>
          })}
        </div>
      </details>
    })}</div> : <div className="empty-thoughts"><h3>No reflections to show</h3><p>{personFilter === 'all' ? 'Saved reflections will appear here, grouped by week and day.' : `There are no reflections from ${personFilter === 'you' ? 'you' : partnerName} yet.`}</p></div>}
    <div className="history-footer">End of library <span>♡</span></div>
  </div>
}

export default App
