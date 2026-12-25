import { useLayoutEffect, useRef, useState } from 'react'
import {
  configured, enableAssistance, requestClue, startCase, submitGuess,
  type Opening, type Result,
} from './lib/soloCase'
import MathRush from './MathRush'
import TriviaRush from './TriviaRush'
import HomeScreen from './HomeScreen'
import ClinicalEntry, { DifficultyIcon } from './ClinicalEntry'
import MultiplayerLobby from './MultiplayerLobby'
import { difficulties, gameplayId, restoreSeat, type Difficulty, type RoomMode } from './lib/lobby'
import './App.css'

type Mode = 'Math Rush' | 'Trivia Rush' | 'Single Player' | { host?: RoomMode; joinOnly: boolean }

const CLUE_PENALTY_SECONDS = 60

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

type Action = () => Promise<() => void>

function SoloCase({ data, onHome }: { data: Opening, onHome: () => void }) {
  const [clues, setClues] = useState<string[]>([])
  const [guess, setGuess] = useState('')
  const [options, setOptions] = useState<string[] | null>(null)
  const [incorrect, setIncorrect] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [pending, setPending] = useState(false)
  const [retry, setRetry] = useState<Action | null>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const active = useRef(false)
  const busy = useRef(false)
  const completed = result !== null
  const locked = completed || pending || retry !== null
  const assisted = options !== null
  const revealed = clues.length
  const total = data.totalClues
  const penalty = revealed * CLUE_PENALTY_SECONDS
  const startedAt = useRef(0)
  const [elapsed, setElapsed] = useState(0)

  useLayoutEffect(() => {
    if (completed) {
      resultHeading.current?.focus()
      return
    }
    active.current = true
    startedAt.current = performance.now()
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((performance.now() - startedAt.current) / 1000))
    }, 250)
    return () => {
      active.current = false
      window.clearInterval(timer)
    }
  }, [completed])

  // Keep the original closure for retries. Apply responses only to this mounted round.
  async function run(action: Action) {
    if (busy.current || completed || !active.current) return
    busy.current = true
    setPending(true)
    setRetry(null)
    try {
      const apply = await action()
      if (active.current) apply()
    } catch {
      if (active.current) setRetry(() => action)
    } finally {
      busy.current = false
      if (active.current) setPending(false)
    }
  }

  function submitAnswer(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locked || !guess.trim()) return
    const id = gameplayId()
    const seconds = Math.floor((performance.now() - startedAt.current) / 1000)
    run(async () => {
      const response = await submitGuess(data.runId, id, guess, assisted)
      return () => {
        setIncorrect(response.status === 'incorrect')
        if (response.status !== 'incorrect') {
          setElapsed(seconds)
          setResult(response)
        }
      }
    })
  }

  function revealClue() {
    if (locked || revealed >= total) return
    const id = gameplayId()
    run(async () => {
      const { clueNumber, clue } = await requestClue(data.runId, id)
      return () => setClues(previous =>
        clueNumber === previous.length + 1 ? [...previous, clue] : previous
      )
    })
  }

  function assist() {
    run(async () => {
      const response = await enableAssistance(data.runId)
      return () => {
        setGuess('')
        setIncorrect(false)
        setOptions(response.options)
      }
    })
  }

  return (
    <ClinicalEntry playing>
      <div className="solo-case">
        <header>
          <h1>{data.title}</h1>
          {data.difficulty} · {data.setting}
          <div className="clock" role="timer">Elapsed {formatTime(elapsed)}</div>
        </header>
        <section>
          <h2>Patient</h2>
          <blockquote>“{data.patientDialogue}”</blockquote>
        </section>
        <section>
          <h2>Question</h2>
          <strong>{data.question}</strong>
        </section>
        <section aria-live="polite">
          <h2>Clues revealed {revealed}/{total}</h2>
          {clues.map((clue, index) => (
            <p key={clue}><strong>Clue {index + 1}</strong> {clue}</p>
          ))}
        </section>
        {!completed && <>
          <button
            type="button"
            disabled={locked || revealed >= total}
            onClick={revealClue}
          >
            Ask for a clue (+1:00)
          </button>
          <form className="answer" onSubmit={submitAnswer}>
            {assisted ? (
              <fieldset className="choices" disabled={locked}>
                <legend>Assisted Solve · One attempt</legend>
                {options.map(option => (
                  <label key={option}>
                    <input
                      type="radio"
                      name="choice"
                      value={option}
                      checked={guess === option}
                      onChange={() => setGuess(option)}
                    />
                    {option}
                  </label>
                ))}
              </fieldset>
            ) : (
              <>
                <label htmlFor="guess">Your answer</label>
                <input
                  id="guess"
                  type="text"
                  autoComplete="off"
                  value={guess}
                  disabled={locked}
                  onChange={event => {
                    setGuess(event.target.value)
                    setIncorrect(false)
                  }}
                />
              </>
            )}
            <button type="submit" disabled={locked || !guess.trim()}>
              Submit Answer
            </button>
          </form>
        </>}
        <div role="status">
          {retry && (
            <section role="alert">
              Couldn't confirm the request. Your progress is still on screen.
              <button type="button" onClick={() => run(retry)}>Retry</button>
            </section>
          )}
          {incorrect && (
            <section className="feedback incorrect">
              <h2>Not quite. Try again.</h2>
            </section>
          )}
          {completed && (
            <section className={result.status === 'unsolved' ? 'feedback incorrect' : 'feedback'}>
              <h2 tabIndex={-1} ref={resultHeading}>
                {result.status === 'unsolved' ? 'Not solved.' : assisted ? 'Solved with help.' : 'Correct'}
              </h2>
              <strong>{assisted ? 'Assisted' : 'Unassisted'}</strong>
              <dl className="round-stats">
                <dt>Elapsed time</dt><dd>{formatTime(elapsed)}</dd>
                <dt>Extra clues</dt><dd>{revealed}</dd>
                {result.status === 'solved' && (
                  <>
                    <dt>Clue penalty</dt><dd>+{formatTime(penalty)}</dd>
                    <dt>Adjusted time</dt><dd>{formatTime(elapsed + penalty)}</dd>
                  </>
                )}
              </dl>
              <p><strong>{result.answer}</strong>{result.acceptedAnswers.length > 0 && ` (${result.acceptedAnswers.join(', ')})`}</p>
              <p>{result.explanation}</p>
            </section>
          )}
        </div>
        {!completed && !assisted && revealed === total && (
          <div className="assist">
            <button
              type="button"
              aria-describedby="assist-note"
              disabled={locked}
              onClick={assist}
            >
              Assisted Solve
            </button>
            <small id="assist-note">See four choices. You’ll get one assisted attempt.</small>
          </div>
        )}
        <button type="button" className="back" onClick={onHome}>
          ← Home
        </button>
      </div>
    </ClinicalEntry>
  )
}

const mathHash = '#/math-rush'
const triviaHash = '#/trivia-rush'

function soloRoute() {
  if (location.hash === mathHash) return 'Math Rush'
  if (location.hash === triviaHash) return 'Trivia Rush'
  return null
}

function App() {
  const [mode, setMode] = useState<Mode | null>(() =>
    soloRoute() ?? (restoreSeat() ? { joinOnly: false } : null)
  )
  const [opening, setOpening] = useState<Opening | null>(null)
  const [difficulty, setDifficulty] = useState<Difficulty>('Beginner')
  const previousRun = useRef<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState(false)
  const startToken = useRef<symbol | null>(null)

  useLayoutEffect(() => {
    function syncSoloRoute() {
      const route = soloRoute()
      setMode(current => route ?? (current === 'Math Rush' || current === 'Trivia Rush' ? null : current))
    }
    window.addEventListener('popstate', syncSoloRoute)
    window.addEventListener('hashchange', syncSoloRoute)
    return () => {
      window.removeEventListener('popstate', syncSoloRoute)
      window.removeEventListener('hashchange', syncSoloRoute)
    }
  }, [])

  function enterMath() {
    history.pushState({ mathFromHome: true }, '', mathHash)
    setMode('Math Rush')
  }

  function enterTrivia() {
    history.pushState({ triviaFromHome: true }, '', triviaHash)
    setMode('Trivia Rush')
  }

  function exitSolo() {
    const marker = mode === 'Trivia Rush' ? 'triviaFromHome' : 'mathFromHome'
    if (history.state?.[marker] === true) {
      history.back()
    } else {
      // A direct link may have a different site behind it.
      history.replaceState(null, '', location.pathname + location.search)
      goHome()
    }
  }

  if (opening) {
    return <SoloCase data={opening} onHome={goHome} />
  }

  async function begin() {
    if (startToken.current) return
    const token = Symbol()
    startToken.current = token
    setStarting(true)
    setFailed(false)
    try {
      const data = await startCase(difficulty, previousRun.current)
      if (startToken.current === token) {
        previousRun.current = data.runId
        setOpening(data)
      }
    } catch {
      if (startToken.current === token) setFailed(true)
    } finally {
      if (startToken.current === token) cancelStart()
    }
  }

  function cancelStart() {
    startToken.current = null
    setStarting(false)
  }

  function goHome() {
    cancelStart()
    setFailed(false)
    setOpening(null)
    setMode(null)
  }

  if (mode === 'Math Rush') return <MathRush onHome={exitSolo} />
  if (mode === 'Trivia Rush') return <TriviaRush onHome={exitSolo} />
  if (mode && typeof mode === 'object') {
    return <MultiplayerLobby mode={mode.host} onBack={goHome} joinOnly={mode.joinOnly} />
  }

  if (mode) {
    return (
      <ClinicalEntry>
        <h1>{mode}</h1>
        <fieldset disabled={starting}>
          <legend>Difficulty</legend>
          {difficulties.map(level => <label key={level}>
            <input type="radio" name="difficulty" value={level}
              checked={difficulty === level} onChange={() => setDifficulty(level)} />
            <DifficultyIcon level={level} />
            {level}
            {difficulty === level && <span aria-hidden="true">✓</span>}
          </label>)}
        </fieldset>
        <button type="button" disabled={starting} onClick={begin}>{starting ? 'Starting…' : 'Start Case'}</button>
        {failed && (
          <p role="alert">{configured
            ? 'Could not start the case. Please try again.'
            : 'Clinical Cases is currently unavailable.'}</p>
        )}
        <button type="button" className="back" onClick={goHome}>
          Back to Home
        </button>
      </ClinicalEntry>
    )
  }

  return (
    <HomeScreen
      onMath={enterMath}
      onTrivia={enterTrivia}
      onSolo={() => setMode('Single Player')}
      onFriend={host => setMode({ host, joinOnly: false })}
      onJoin={() => setMode({ joinOnly: true })}
    />
  )
}

export default App
