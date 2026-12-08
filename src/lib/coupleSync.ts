import { supabase } from './supabase'

export type Reflection = {
  id: string
  userId?: string
  author: string
  text: string
  refs: string[]
  day: string
  sharedDay?: string
  weekId: string
}

export type LockedReflectionDay = {
  weekId: string
  sharedDay: string
  day: string
}

export type WeeklyCompletion = { you: boolean; partner: boolean }

export type StudyBackupReflection = {
  id: string
  weekId: string
  sharedDay: string
  text: string
  refs: string[]
}

export type CoupleInfo = {
  id: string
  inviteCode: string
  partnerName: string
  hasPartner: boolean
}

function dayLabel(day: string) {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  const date = new Date(year, month - 1, dayOfMonth)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const sameDate = (left: Date, right: Date) => (
    left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
  )

  if (sameDate(date, today)) return 'Today'
  if (sameDate(date, yesterday)) return 'Yesterday'
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' }).format(date)
}

export async function getCoupleInfo(userId: string): Promise<CoupleInfo | null> {
  if (!supabase) return null
  const { data: membership, error: membershipError } = await supabase
    .from('couple_members')
    .select('couple_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (membershipError) throw membershipError
  if (!membership) return null

  const { data: couple, error: coupleError } = await supabase
    .from('couples')
    .select('id, invite_code')
    .eq('id', membership.couple_id)
    .single()
  if (coupleError) throw coupleError

  const { data: members, error: membersError } = await supabase
    .from('couple_members')
    .select('user_id')
    .eq('couple_id', couple.id)
  if (membersError) throw membersError
  const partnerId = members.find((member) => member.user_id !== userId)?.user_id
  if (!partnerId) return { id: couple.id, inviteCode: couple.invite_code, partnerName: 'Partner', hasPartner: false }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('display_name')
    .eq('id', partnerId)
    .single()
  if (profileError) throw profileError
  return {
    id: couple.id,
    inviteCode: couple.invite_code,
    partnerName: profile.display_name,
    hasPartner: true,
  }
}

export async function removePartner() {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.rpc('remove_partner')
  if (error) throw error
}

export async function leaveCouple() {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.rpc('leave_couple')
  if (error) throw error
}

export async function joinCouple(inviteCode: string) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.rpc('join_couple', { invite_code_input: inviteCode })
  if (error) throw error
}

export async function deleteMyAccount() {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.rpc('delete_my_account')
  if (error) throw error

  const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
  if (signOutError) throw signOutError
}

export async function loadCoupleData(coupleId: string, userId: string, partnerName: string) {
  if (!supabase) throw new Error('Supabase is not configured')
  const [reflectionsResult, progressResult, lockedDaysResult] = await Promise.all([
    supabase
      .from('reflections')
      .select('id, user_id, body, scripture_references, week_id, shared_day, created_at')
      .eq('couple_id', coupleId)
      .order('created_at', { ascending: false }),
    supabase
      .from('weekly_progress')
      .select('user_id, week_id, completed')
      .eq('couple_id', coupleId),
    supabase.rpc('get_locked_reflection_days'),
  ])
  if (reflectionsResult.error) throw reflectionsResult.error
  if (progressResult.error) throw progressResult.error
  if (lockedDaysResult.error) throw lockedDaysResult.error

  const reflections: Reflection[] = reflectionsResult.data.map((row) => ({
    id: row.id,
    userId: row.user_id,
    author: row.user_id === userId ? 'You' : partnerName,
    text: row.body,
    refs: row.scripture_references,
    day: dayLabel(row.shared_day),
    sharedDay: row.shared_day,
    weekId: row.week_id,
  }))

  const completions: Record<string, WeeklyCompletion> = {}
  for (const row of progressResult.data) {
    const completion = completions[row.week_id] ?? { you: false, partner: false }
    if (row.user_id === userId) completion.you = row.completed
    else completion.partner = row.completed
    completions[row.week_id] = completion
  }
  const unlocks: Record<string, boolean> = {}
  for (const [weekId, completion] of Object.entries(completions)) {
    unlocks[weekId] = completion.you
  }

  const lockedReflectionDays: LockedReflectionDay[] = lockedDaysResult.data.map((row: { week_id: string; shared_day: string }) => ({
    weekId: row.week_id,
    sharedDay: row.shared_day,
    day: dayLabel(row.shared_day),
  }))

  return { reflections, completions, unlocks, lockedReflectionDays }
}

export async function saveReflection(
  coupleId: string,
  userId: string,
  weekId: string,
  sharedDay: string,
  text: string,
  refs: string[],
) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase
    .from('reflections')
    .insert({
      couple_id: coupleId,
      user_id: userId,
      week_id: weekId,
      shared_day: sharedDay,
      body: text,
      scripture_references: refs,
    })
    .select('id, user_id, body, scripture_references, week_id, shared_day, created_at')
    .single()
  if (error) throw error
  return data
}

export async function updateReflection(
  coupleId: string,
  userId: string,
  reflectionId: string,
  text: string,
  refs: string[],
) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase
    .from('reflections')
    .update({ body: text, scripture_references: refs })
    .eq('id', reflectionId)
    .eq('couple_id', coupleId)
    .eq('user_id', userId)
    .select('id, user_id, body, scripture_references, week_id, shared_day, created_at')
    .single()
  if (error) throw error
  return data
}

export async function mergeStudyBackup(
  coupleId: string,
  userId: string,
  reflections: StudyBackupReflection[],
  completedWeekIds: string[],
) {
  if (!supabase) throw new Error('Supabase is not configured')

  let importedReflections = 0
  let importedWeeks = 0

  if (reflections.length > 0) {
    const { data: existing, error } = await supabase
      .from('reflections')
      .select('id')
      .eq('couple_id', coupleId)
      .eq('user_id', userId)
    if (error) throw error

    const existingIds = new Set(existing.map((reflection) => reflection.id))
    const missing = reflections.filter((reflection) => !existingIds.has(reflection.id))
    for (let start = 0; start < missing.length; start += 500) {
      const { error: insertError } = await supabase
        .from('reflections')
        .insert(missing.slice(start, start + 500).map((reflection) => ({
          id: reflection.id,
          couple_id: coupleId,
          user_id: userId,
          week_id: reflection.weekId,
          shared_day: reflection.sharedDay,
          body: reflection.text,
          scripture_references: reflection.refs,
        })))
      if (insertError) throw insertError
    }
    importedReflections = missing.length
  }

  if (completedWeekIds.length > 0) {
    const { data: existing, error } = await supabase
      .from('weekly_progress')
      .select('week_id')
      .eq('couple_id', coupleId)
      .eq('user_id', userId)
    if (error) throw error

    const existingWeeks = new Set(existing.map((progress) => progress.week_id))
    const missing = completedWeekIds.filter((weekId) => !existingWeeks.has(weekId))
    if (missing.length > 0) {
      const { error: insertError } = await supabase
        .from('weekly_progress')
        .insert(missing.map((weekId) => ({
          couple_id: coupleId,
          user_id: userId,
          week_id: weekId,
          completed: true,
        })))
      if (insertError) throw insertError
    }
    importedWeeks = missing.length
  }

  return { importedReflections, importedWeeks }
}

export async function saveWeeklyCompletion(coupleId: string, userId: string, weekId: string, completed: boolean) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase
    .from('weekly_progress')
    .upsert(
      { couple_id: coupleId, user_id: userId, week_id: weekId, completed, updated_at: new Date().toISOString() },
      { onConflict: 'couple_id,user_id,week_id' },
    )
  if (error) throw error
}
