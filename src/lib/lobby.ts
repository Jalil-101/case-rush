import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const validCode = /^[A-HJ-NP-Z2-9]{6}$/
const storageKey = 'case-rush.lobby.v1'
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const lobbyConfigured = Boolean(url && key)

export const mathLevels = ['Beginner', 'Average', 'Pro'] as const
export const topics = ['General', 'Animals', 'Science', 'Objects', 'Geography'] as const
export type Settings =
  | { mode: 'clinical', category: null, difficulty: 'Beginner' }
  | { mode: 'math', category: null, difficulty: typeof mathLevels[number] }
  | { mode: 'trivia', category: typeof topics[number], difficulty: 'General' }
export type RoomMode = Settings['mode']

export type Seat = { token: string } & (
  | { action: 'create', settings?: Settings } // no settings = pre-upgrade pending intent
  | { action: 'join', code: string }
  | { action: 'sync', roomId: string }
  | { action: 'leave', roomId: string, expectedRoundId?: string | null }
)
export type ActiveSeat = Extract<Seat, { action: 'sync' }>

export function clock(seconds: number | null) {
  if (seconds === null) return 'Unsolved'
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function raceTime(ms: number | null) {
  return ms === null ? 'Unsolved' : (ms / 1000).toFixed(3) + ' s'
}

export type Progress = {
  revealedClues: string[]
  solved: boolean
  elapsedSeconds: number | null
  penaltySeconds: number
  adjustedSeconds: number | null
}

type Outcome = { outcome: 'winner' | 'draw' | 'no_winner', winnerSeat: 1 | 2 | null }
type Score = { elapsedMs: number | null, correct: number, answered: number }
type QuizQuestion = { topic: string, prompt: string, choices: string[] }
type Gameplay = {
  mode: 'clinical'
  myProgress: Progress | null
  round: {
    id: string, title: string, setting: string, patientDialogue: string, question: string
  } | null
  result: Outcome & {
    player1AdjustedSeconds: number | null, player2AdjustedSeconds: number | null
    answer: string, explanation: string
  } | null
} | ({
  myProgress: Score & { solved: boolean } | null
  result: Outcome & { players: [Score, Score] } | null
} & (
  | { mode: 'math', round: { id: string, prompt: string } | null }
  | { mode: 'trivia', round: { id: string, question: QuizQuestion | null } | null }
))

export type Room = Settings & Gameplay & {
  protocolVersion: 1 | 2
  roundId: string | null
  roundNumber: number
  revision: number
  hostReady: boolean
  guestReady: boolean
  actionStatus?: 'revealed' | 'answered' | 'incorrect' | 'solved'
  phase: 'lobby' | 'countdown' | 'playing' | 'finished' | 'untimed'
  serverNow: string
  startedAt: string | null
  deadlineAt: string | null
  finishedAt: string | null
  status: 'waiting' | 'ready'
  roomId: string
  roomCode: string
  yourSeat: 1 | 2
  connectedCount: number
  player1Connected: boolean
  player2Connected: boolean
}

export const messages = {
  invalid_request: 'This request is no longer valid.',
  stale_round: 'The round has changed. Refreshing…',
  stale_revision: 'Readiness changed. Refreshing…',
  round_not_finished: 'This round is still in progress.',
  rematch_not_ready: 'Both players must agree to a rematch.',
  unsupported_category: 'Choose a supported category.',
  unsupported_mode: 'Multiplayer is unavailable for this mode.',
  unsupported_difficulty: 'Multiplayer is unavailable for this difficulty.',
  upgrade_required: 'Refresh Case Rush to use this room.',
  v2_disabled: 'This room version is not available yet.',
  host_only: 'Only the host can start the round.',
  not_ready: 'Both players must be connected to start.',
  case_unavailable: 'The case is unavailable. Please try again later.',
  invalid_code: 'Enter a six-character room code without I, O, 0 or 1.',
  not_found: 'Room not found. Check your code.',
  full: 'This room is full.',
  expired: 'This room has expired.',
  closed: 'This room is closed.',
  left: 'You left the room.',
  invalid_session: 'Your seat is no longer available.',
  invalid_token: 'Your seat credential is invalid.',
  already_host: 'You already host this room.',
  rate_limited: 'Too many attempts. Wait a minute before retrying.',
  try_again: 'Could not reserve a code. Please retry.',
}

type Response = Room | { status: keyof typeof messages }
type LegacyRoom = Omit<Extract<Room, { mode: 'clinical' }>,
  'mode' | 'difficulty' | 'category' | 'protocolVersion' | 'roundId' | 'roundNumber'
  | 'revision' | 'hostReady' | 'guestReady'>

export function newSeat(intent: Settings | string): Seat {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return typeof intent === 'string'
    ? { action: 'join', code: intent, token }
    : { action: 'create', settings: intent, token }
}

export function saveSeat(seat: Seat | null) {
  if (seat) sessionStorage.setItem(storageKey, JSON.stringify(seat))
  else sessionStorage.removeItem(storageKey)
}

export function restoreSeat(): Seat | null {
  try {
    const seat = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (!seat || !/^[a-f0-9]{64}$/.test(seat.token)) return null
    if (seat.action === 'create') return seat
    if (seat.action === 'join' && validCode.test(seat.code)) return seat
    if (['sync', 'leave'].includes(seat.action) && typeof seat.roomId === 'string') return seat
  } catch {
    // Storage may be blocked. Require a successful save before starting.
  }
  return null
}

let client: SupabaseClient | undefined

// Control requests are transient. After refresh, sync is the authority.
export type Control = {
  protocolVersion: 1 | 2, expectedRoundId: string | null, revision: number
} & ({ action: 'start', id: string } | { action: 'ready', ready: boolean })
type RoomRequest = Seat | (Control & { roomId: string, token: string })

export function lobbyClient() {
  client ??= createClient(url, key, {
    auth: {
      storageKey: 'case-rush-lobby-auth',
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    },
  })
  return client
}

function normalize(data: Response | LegacyRoom, legacy: boolean): Response {
  if (!data || !('roomId' in data)) {
    if (data && Object.hasOwn(messages, data.status)) return data
    throw new Error('Lobby request failed')
  }
  if (!('protocolVersion' in data) && !legacy) return { status: 'upgrade_required' }
  if (!('protocolVersion' in data) ||
    data.protocolVersion === 1 && data.mode === 'clinical' && data.difficulty === 'Beginner') {
    return { ...data, mode: 'clinical', difficulty: 'Beginner', category: null, protocolVersion: 1,
      roundId: data.round?.id ?? null, roundNumber: data.phase === 'lobby' ? 0 : 1,
      revision: 0, hostReady: false, guestReady: false }
  }
  if (data.protocolVersion !== 2 ||
    !(data.mode === 'clinical' && data.difficulty === 'Beginner' && data.category === null ||
      data.mode === 'math' && mathLevels.includes(data.difficulty) && data.category === null ||
      data.mode === 'trivia' && data.difficulty === 'General' && topics.includes(data.category))) {
    return { status: 'upgrade_required' }
  }
  return data
}

export async function requestRoom(seat: RoomRequest, signal: AbortSignal): Promise<Response> {
  const base = {
    p_token: seat.token,
    ...('code' in seat && { p_code: seat.code }),
    ...('roomId' in seat && { p_room_id: seat.roomId }),
  }
  const settings = seat.action === 'create' && seat.settings
  const v2 = seat.action === 'join' || seat.action === 'sync' || !!settings ||
    ('protocolVersion' in seat && seat.protocolVersion === 2) ||
    (seat.action === 'leave' && 'expectedRoundId' in seat)
  const args = {
    ...base,
    ...(seat.action === 'join' && { p_protocol: 2 }),
    ...(settings && { p_mode: settings.mode, p_category: settings.category, p_difficulty: settings.difficulty }),
    ...(v2 && 'expectedRoundId' in seat && { p_expected_round_id: seat.expectedRoundId }),
    ...(v2 && 'revision' in seat && { p_revision: seat.revision }),
    ...(v2 && seat.action === 'start' && { p_request_id: seat.id }),
    ...(seat.action === 'ready' && { p_ready: seat.ready }),
  }
  const name = seat.action === 'start' ? 'start_room_round'
    : seat.action === 'ready' ? 'set_rematch_ready' : seat.action + '_room'
  let response = await lobbyClient().rpc(v2 ? name + '_v2' : name, args).abortSignal(signal)
  // A missing RPC can fall back on old deployments only. Don't reissue denied
  // or ambiguous requests, or ever downgrade round-specific commands.
  const missing = response.error?.code === 'PGRST202'
  const fallback = missing && (seat.action === 'join' || seat.action === 'sync' ||
    settings && settings.mode === 'clinical')
  if (fallback && !signal.aborted) response = await lobbyClient().rpc(name, base).abortSignal(signal)
  else if (missing) return { status: 'v2_disabled' }
  if (response.error) throw new Error('Lobby request failed')
  return normalize(response.data, !v2 || !!fallback)
}

// randomUUID is unavailable on local HTTP phone connections.
export function gameplayId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return Array.from(bytes, (byte, i) =>
    ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0')
  ).join('')
}

export type Play = { id: string, roundId: string } & (
  | { kind: 'clue', previousCount: number }
  | { kind: 'guess', value: string }
  | { kind: 'choice', value: string, index: number }
)

type PlayResult = Room | { status: 'incorrect' | 'already_solved' | 'no_more_clues'
  | 'invalid_guess' | 'invalid_request' | 'round_not_started' | 'round_finished' | 'countdown'
  | keyof typeof messages }

export async function play(
  seat: ActiveSeat, version: number, action: Play, signal: AbortSignal,
): Promise<PlayResult> {
  const base = { p_room_id: seat.roomId, p_token: seat.token, p_request_id: action.id }
  if (version === 1) {
    if (action.kind === 'choice') return { status: 'invalid_request' }
    const rpc = action.kind === 'clue' ? 'reveal_room_clue' : 'submit_room_guess'
    const { data, error } = await lobbyClient().rpc(rpc, {
      ...base, ...(action.kind === 'guess' && { p_guess: action.value }),
    }).abortSignal(signal)
    if (error || !data?.status) throw new Error('Gameplay request failed')
    // Read the full authoritative state, including the clue penalty.
    if (data.status === 'solved' || data.status === 'revealed') return requestRoom(seat, signal)
    return data
  }
  const { data, error } = await lobbyClient().rpc('submit_room_action_v2', {
    ...base, p_round_id: action.roundId, p_action: action.kind,
    p_value: action.kind === 'clue' ? null : action.value,
    p_index: action.kind === 'choice' ? action.index : null,
  }).abortSignal(signal)
  if (error || !data?.status) throw new Error('Gameplay request failed')
  return data.roomId ? normalize(data, false) : data
}
