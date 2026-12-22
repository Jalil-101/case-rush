import { useLayoutEffect, useRef, useState } from 'react'
import TriviaQuestion from './TriviaQuestion'
import triviaStyle from './TriviaRush.module.css'
import { clock, gameplayId, messages, play, raceTime, type ActiveSeat, type Play, type Room } from './lib/lobby'
import { Breakdown } from './MultiplayerResults'
import s from './Multiplayer.module.css'

type Props = {
  seat: ActiveSeat
  room: Room
  deadline: number | null
  seconds: number
  onSync: () => void
  onSnapshot: (room: Room) => void
  onExit: (notice: string) => void
}

// Each question gets a fresh lock. A failed retry retains the exact UUID,
// round, payload and index, even if a poll arrives before the server reply.
export default function MultiplayerProgress({
  seat, room, deadline, seconds, onSync, onSnapshot, onExit,
}: Props) {
  const [guess, setGuess] = useState('')
  const [feedback, setFeedback] = useState('')
  const [pending, setPending] = useState<Play | null>(null)
  const [failed, setFailed] = useState<Play | null>(null)
  const active = useRef<AbortController | null>(null)
  const answer = useRef<HTMLInputElement>(null)
  const clues = room.mode === 'clinical' ? room.myProgress?.revealedClues ?? [] : []
  const retry = failed?.kind === 'clue' && clues.length > failed.previousCount ? null : failed
  const action = pending ?? retry
  const locked = action !== null
  const expired = room.phase === 'playing' && seconds === 0
  const solved = room.myProgress?.solved
  const trivia = room.mode === 'trivia' && room.round?.question
  const roundId = room.round?.id

  useLayoutEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  async function send(action: Play) {
    if (active.current || solved || expired || (deadline !== null && performance.now() >= deadline)) return
    const controller = new AbortController()
    active.current = controller
    setPending(action)
    setFailed(null)
    setFeedback('')
    const timeout = window.setTimeout(() => controller.abort(), 10000)
    try {
      const result = await play(seat, room.protocolVersion, action, controller.signal)
      if (active.current !== controller) return
      if ('roomId' in result) {
        onSnapshot(result)
        if (result.actionStatus !== 'incorrect') return
      }
      const status = 'roomId' in result ? 'incorrect' : result.status
      switch (status) {
        case 'incorrect':
          setFeedback('Not quite. Try again.')
          answer.current?.focus()
          answer.current?.select()
          break
        case 'invalid_guess':
          setFeedback(room.mode === 'math' ? 'Enter a whole number.' : 'Enter an answer of at most 256 bytes.')
          break
        case 'no_more_clues':
          setFeedback('All clues have been revealed.')
          onSync()
          break
        case 'closed':
        case 'expired':
        case 'invalid_session':
          onExit(messages[status])
          break
        default:
          setFeedback('Checking the latest round…')
          onSync()
      }
    } catch {
      if (active.current === controller) {
        setFailed(action)
        onSync()
      }
    } finally {
      window.clearTimeout(timeout)
      if (active.current === controller) {
        active.current = null
        setPending(null)
      }
    }
  }

  function choose(value: string) {
    if (locked || !roundId || room.mode !== 'trivia' || !room.myProgress) return
    void send({ kind: 'choice', id: gameplayId(), roundId, value, index: room.myProgress.answered })
  }

  if (!room.round || !room.myProgress || !roundId) return null
  if (expired) return <p role="status">Confirming results…</p>
  return <>
    {deadline !== null && <div className={s.clock}>
      <span role="timer">Time left {clock(seconds)}</span>
      {room.mode === 'clinical' && <span>Clue penalty +{clock(room.myProgress.penaltySeconds)}</span>}
    </div>}
    {solved ? (
      <div role="status">
        <p>{room.mode === 'trivia' ? 'All five answers locked.' : 'Correct!'}</p>
        {room.mode === 'clinical' && deadline !== null && <Breakdown progress={room.myProgress} />}
        {room.mode === 'math' && <p>Your time · {raceTime(room.myProgress.elapsedMs)}</p>}
        <p>Waiting for the other player or the timer…</p>
      </div>
    ) : (
      <>
        {room.mode === 'clinical' && <>
          <section className={s.case}>
            <h2>Patient · {room.round.setting}</h2>
            <blockquote>“{room.round.patientDialogue}”</blockquote>
            <strong>{room.round.question}</strong>
          </section>
          <section className={s.case} aria-live="polite">
            <h2>Your clues · {clues.length}/3</h2>
            {clues.map((clue, index) => (
              <p key={index}><strong>Clue {index + 1}</strong> {clue}</p>
            ))}
          </section>
          <button disabled={locked || clues.length >= 3}
            onClick={() => send({ kind: 'clue', id: gameplayId(), roundId, previousCount: clues.length })}>
            Ask for a clue
          </button>
        </>}
        {room.mode === 'math' && <h2 className={s.equation}>{room.round.prompt}</h2>}
        {room.mode === 'trivia' ? trivia && <div className={triviaStyle.content}>
          <TriviaQuestion question={trivia} index={room.myProgress.answered} choose={choose}
            selected={action?.kind === 'choice' ? action.value : undefined}>
            {pending && 'Checking answer…'}
          </TriviaQuestion>
        </div> : <form onSubmit={event => {
          event.preventDefault()
          if (locked || !guess.trim()) return
          if (room.mode === 'math' && !/^\d+$/.test(guess.trim())) {
            setFeedback('Enter a whole number.')
            return
          }
          void send({ kind: 'guess', id: gameplayId(), roundId, value: guess.trim() })
        }}>
          <label htmlFor="room-guess">Your answer</label>
          <input ref={answer} id="room-guess" autoComplete="off" readOnly={locked}
            value={guess} autoFocus={room.mode === 'math'} enterKeyHint="done"
            inputMode={room.mode === 'math' ? 'numeric' : 'text'}
            maxLength={256} onChange={event => {
              setGuess(event.target.value)
              setFeedback('')
            }} />
          <button disabled={locked || !guess.trim()}>Submit Answer</button>
        </form>}
        {feedback && <p role="status">{feedback}</p>}
        {retry && <>
          <p role="alert">Couldn’t confirm your request. Retry the same action.</p>
          <button onClick={() => send(retry)}>Retry</button>
        </>}
      </>
    )}
  </>
}
