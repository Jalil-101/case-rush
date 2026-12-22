import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const validCode = /^[A-HJ-NP-Z2-9]{6}$/
const storageKey = 'case-rush.lobby.v1'
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const lobbyConfigured = Boolean(url && key)

export type Seat = { token: string } & (
  | { action: 'create' }
  | { action: 'join', code: string }
  | { action: 'sync', roomId: string }
  | { action: 'leave', roomId: string, started?: boolean }
)

export type Progress = {
  revealedClues: string[]
  solved: boolean
  elapsedSeconds: number | null
  penaltySeconds: number
  adjustedSeconds: number | null
}

export type RoundResult = {
  outcome: 'winner' | 'draw' | 'no_winner'
  winnerSeat: 1 | 2 | null
  player1AdjustedSeconds: number | null
  player2AdjustedSeconds: number | null
  answer: string
  explanation: string
}

export type Room = {
  mode: 'clinical'
  difficulty: 'Beginner'
  protocolVersion: 1
  phase: 'lobby' | 'countdown' | 'playing' | 'finished' | 'untimed'
  serverNow: string
  startedAt: string | null
  deadlineAt: string | null
  finishedAt: string | null
  result: RoundResult | null
  myProgress: Progress | null
  round: {
    id: string
    title: string
    difficulty: string
    setting: string
    patientDialogue: string
    question: string
  } | null
  status: 'waiting' | 'ready'
  roomId: string
  roomCode: string
  yourSeat: 1 | 2
  connectedCount: number
  player1Connected: boolean
  player2Connected: boolean
}

export const messages = {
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

export function newSeat(code?: string): Seat {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return code ? { action: 'join', code, token } : { action: 'create', token }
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

// Start is transient. Refresh always restores sync, even during a lost Start response.
type RoomRequest = Seat | { action: 'start', roomId: string, token: string }

function lobbyClient() {
  client ??= createClient(url, key, {
    auth: {
      storageKey: 'case-rush-lobby-auth',
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    },
  })
  return client
}

export async function requestRoom(seat: RoomRequest, signal: AbortSignal): Promise<Response> {
  const args = {
    p_token: seat.token,
    ...('code' in seat && { p_code: seat.code }),
    ...('roomId' in seat && { p_room_id: seat.roomId }),
  }
  // Only discovery uses the new contract. Creation and gameplay stay on v1.
  const legacy = seat.action === 'start' ? 'start_room_round' : `${seat.action}_room`
  const discover = seat.action === 'join' || seat.action === 'sync'
  const call = (name: string) => lobbyClient().rpc(name, args).abortSignal(signal)
  let response = await call(discover ? `${legacy}_v2` : legacy)
  // A pre-007 server has no discovery RPC. Never retry a denied or ambiguous
  // seat claim via another endpoint.
  const missing = discover && response.error?.code === 'PGRST202'
  if (missing && !signal.aborted) response = await call(legacy)
  const { data, error } = response
  if (error || !data || !(['ready', 'waiting'].includes(data.status) ||
    Object.hasOwn(messages, data.status))) throw new Error('Lobby request failed')
  if (data.status !== 'ready' && data.status !== 'waiting') return data
  if ((!discover || missing) && !('mode' in data || 'difficulty' in data || 'protocolVersion' in data)) {
    return { ...data, mode: 'clinical', difficulty: 'Beginner', protocolVersion: 1 }
  }
  if (data.mode !== 'clinical' || data.difficulty !== 'Beginner' || data.protocolVersion !== 1) {
    return { status: 'upgrade_required' }
  }
  return data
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

export type Play = { id: string } & (
  | { kind: 'clue', previousCount: number }
  | { kind: 'guess', guess: string }
)

type PlayResult =
  | { status: 'revealed', clueNumber: number, clue: string }
  | { status: 'incorrect' | 'solved' | 'already_solved' | 'no_more_clues'
      | 'invalid_guess' | 'invalid_request' | 'round_not_started' | 'round_finished' | 'countdown'
      | 'closed' | 'expired' | 'invalid_session' }

export async function play(
  seat: Extract<Seat, { action: 'sync' }>, action: Play, signal: AbortSignal,
): Promise<PlayResult> {
  const rpc = action.kind === 'clue' ? 'reveal_room_clue' : 'submit_room_guess'
  const { data, error } = await lobbyClient().rpc(rpc, {
    p_room_id: seat.roomId, p_token: seat.token, p_request_id: action.id,
    ...(action.kind === 'guess' && { p_guess: action.guess }),
  }).abortSignal(signal)
  if (error || !data?.status) throw new Error('Gameplay request failed')
  return data
}
