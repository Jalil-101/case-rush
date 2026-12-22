import type { Level } from '../arcade-preview/questions.js'

export const avatars = ['arcade-01', 'arcade-02'] as const
export type Avatar = typeof avatars[number]
type Profile = { avatarId: Avatar; bestMs: Record<Level, number | null> }

const key = 'case-rush.math-rush.v1'
let temporary: Profile | undefined

function validTime(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function loadProfile(): Profile {
  if (temporary) return temporary
  let raw: string | null
  try {
    raw = window.localStorage.getItem(key)
  } catch {
    // Never overwrite records we cannot read.
    temporary = { avatarId: avatars[0], bestMs: { Beginner: null, Average: null, Pro: null } }
    return temporary
  }
  let data
  try {
    data = raw && JSON.parse(raw)
  } catch {
    // A malformed profile is replaced only on the next save.
  }
  return {
    avatarId: avatars.includes(data?.avatarId) ? data.avatarId : avatars[0],
    bestMs: {
      Beginner: validTime(data?.bestMs?.Beginner),
      Average: validTime(data?.bestMs?.Average),
      Pro: validTime(data?.bestMs?.Pro),
    },
  }
}

function save(profile: Profile) {
  if (temporary) {
    temporary = profile
    return
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(profile))

  } catch {
    temporary = profile
  }
}

export function usingMemory() {
  return temporary !== undefined
}

export function chooseAvatar(avatarId: Avatar) {
  save({ ...loadProfile(), avatarId })
}

export function recordFinish(level: Level, elapsed: number, replay = false) {
  const profile = loadProfile()
  const previous = profile.bestMs[level]
  if (replay || (previous !== null && elapsed >= previous)) {
    return { best: previous, improved: false, replay }
  }
  save({ ...profile, bestMs: { ...profile.bestMs, [level]: elapsed } })
  return { best: elapsed, improved: previous !== null, replay }
}
