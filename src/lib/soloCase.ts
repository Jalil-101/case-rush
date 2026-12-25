import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Difficulty } from './lobby'

export type Opening = {
  runId: string
  title: string
  difficulty: Difficulty
  setting: string
  patientDialogue: string
  question: string
  totalClues: number
}

export type Result = {
  status: 'solved' | 'unsolved'
  answer: string
  acceptedAnswers: string[]
  explanation: string
}

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const configured = Boolean(url && key)
let client: SupabaseClient | undefined

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!configured) throw new Error('Missing Supabase configuration')
  client ??= createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await client.rpc(name, args)
  if (error || !data) throw new Error('Case request failed')
  return data as T
}

export function startCase(difficulty: Difficulty, previousRun: string | null) {
  return rpc<Opening>('start_solo_case', {
    p_difficulty: difficulty, p_previous_run_id: previousRun,
  })
}

export function requestClue(runId: string, requestId: string) {
  return rpc<{ clueNumber: number, clue: string }>('reveal_next_clue', {
    p_run_id: runId, p_request_id: requestId,
  })
}

export function enableAssistance(runId: string) {
  return rpc<{ options: string[] }>('enable_assisted_solve', { p_run_id: runId })
}

export function submitGuess(runId: string, requestId: string, guess: string, assisted: boolean) {
  return rpc<Result | { status: 'incorrect' }>('submit_guess', {
    p_run_id: runId, p_request_id: requestId, p_guess: guess, p_assisted: assisted,
  })
}
