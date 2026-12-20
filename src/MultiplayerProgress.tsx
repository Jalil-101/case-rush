import { useLayoutEffect, useRef, useState } from 'react'
import { gameplayId, messages, play, type Play, type Progress, type Seat } from './lib/lobby'
import { Breakdown } from './MultiplayerResults'

const CLUE_LIMIT = 3 // After the Shift

type Props = {
  seat: Extract<Seat, { action: 'sync' }>
  progress: Progress
  deadline: number | null
  expired: boolean
  onSync: () => void
  onProgress: (progress: Progress) => void
  onExit: (notice: string) => void
}

export default function MultiplayerProgress({
  seat, progress, deadline, expired, onSync, onProgress, onExit,
}: Props) {
  const [confirming, setConfirming] = useState(false)
  const [guess, setGuess] = useState('')
  const [feedback, setFeedback] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<Play | null>(null)
  const active = useRef<AbortController | null>(null)
  const { revealedClues, solved } = progress
  const count = revealedClues.length
  // Sync can confirm a lost response before the player presses Retry.
  const retry = failed?.kind === 'clue' && count > failed.previousCount ? null : failed
  const locked = pending || retry !== null

  useLayoutEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  async function send(action: Play) {
    if (active.current || solved || confirming || (deadline !== null && performance.now() >= deadline)) return
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    setFailed(null)
    setFeedback('')
    const timeout = window.setTimeout(() => controller.abort(), 10000)
    try {
      const result = await play(seat, action, controller.signal)
      if (active.current !== controller) return
      switch (result.status) {
        case 'revealed':
          if (result.clueNumber === count + 1) {
            onProgress({ ...progress, revealedClues: [...revealedClues, result.clue] })
            onSync()
          }
          break
        case 'solved':
        case 'already_solved':
          setGuess('')
          onProgress({ ...progress, solved: true })
          onSync()
          break
        case 'round_finished':
          setConfirming(true)
          onSync()
          break
        case 'countdown':
          setFeedback('Waiting for the round to start…')
          onSync()
          break
        case 'incorrect':
          setFeedback('Not quite. Try again.')
          break
        case 'invalid_guess':
          setFeedback('Enter a nonempty answer of at most 256 bytes.')
          break
        case 'no_more_clues':
          setFeedback('All clues have been revealed.')
          break
        case 'closed':
        case 'expired':
        case 'invalid_session':
          onExit(messages[result.status])
          break
        default:
          setFeedback('Could not confirm this action. Check your round and try again.')
      }
    } catch {
      if (active.current === controller) setFailed(action)
    } finally {
      window.clearTimeout(timeout)
      if (active.current === controller) {
        active.current = null
        setPending(false)
      }
    }
  }

  return (
    <>
      <section aria-live="polite">
        <h2>Your clues · {count}/{CLUE_LIMIT}</h2>
        {revealedClues.map((clue, index) => (
          <p key={index}><strong>Clue {index + 1}</strong> {clue}</p>
        ))}
      </section>
      {expired || confirming ? (
        <p role="status">Confirming results…</p>
      ) : solved ? (
        <div className="feedback" role="status">
          Correct! You solved the case.
          {deadline !== null && (progress.adjustedSeconds === null
            ? <p>Loading your time…</p>
            : <><Breakdown progress={progress} /><small>Waiting for the round to finish…</small></>)}
        </div>
      ) : (
        <>
          <button disabled={locked || count >= CLUE_LIMIT}
            onClick={() => send({ kind: 'clue', id: gameplayId(), previousCount: count })}>
            Ask for a clue
          </button>
          <form className="answer" onSubmit={event => {
            event.preventDefault()
            if (!locked && guess.trim()) send({ kind: 'guess', id: gameplayId(), guess })
          }}>
            <label htmlFor="room-guess">Your answer</label>
            <input id="room-guess" autoComplete="off" disabled={locked} value={guess}
              maxLength={256} onChange={event => {
                setGuess(event.target.value)
                setFeedback('')
              }} />
            <button disabled={locked || !guess.trim()}>Submit Answer</button>
          </form>
          {feedback && <p role="status">{feedback}</p>}
          {retry && (
            <>
              <p role="alert">Couldn’t confirm your request. Retry the same action.</p>
              <button onClick={() => send(retry)}>Retry</button>
            </>
          )}
        </>
      )}
    </>
  )
}
