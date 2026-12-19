import { useLayoutEffect, useRef, useState } from 'react'
import { afterTheShift, type ClinicalCase } from './afterTheShift'
import './App.css'

const difficulties = ['Beginner', 'Average', 'Pro'] as const
type Difficulty = ClinicalCase['difficulty']
type Mode = 'Single Player' | 'Multiplayer'

function DifficultyPicker({ selected, onSelect }: {
  selected: Difficulty | null
  onSelect: (level: Difficulty) => void
}) {
  return (
    <fieldset className="choices">
      <legend>Choose difficulty</legend>
      {difficulties.map((level) => (
        <label key={level}>
          <input
            type="radio"
            name="difficulty"
            value={level}
            checked={selected === level}
            onChange={() => onSelect(level)}
          />
          <span>{level}</span>
          {selected === level && <span aria-hidden="true">✓</span>}
        </label>
      ))}
    </fieldset>
  )
}

const CLUE_PENALTY_SECONDS = 60

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function normalizeAnswer(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function CasePreview({ data, onBack }: { data: ClinicalCase, onBack: () => void }) {
  const [revealed, setRevealed] = useState(0)
  const [guess, setGuess] = useState('')
  const [assisted, setAssisted] = useState(false)
  const [feedback, setFeedback] = useState<'idle' | 'incorrect' | 'correct' | 'unsolved'>('idle')
  const completed = feedback === 'correct' || feedback === 'unsolved'
  const normalizedGuess = normalizeAnswer(guess)
  const total = data.clues.length
  const penalty = revealed * CLUE_PENALTY_SECONDS
  const startedAt = useRef(0)
  const [elapsed, setElapsed] = useState(0)

  useLayoutEffect(() => {
    if (completed) return
    startedAt.current = performance.now()
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((performance.now() - startedAt.current) / 1000))
    }, 250)
    return () => window.clearInterval(timer)
  }, [completed])

  function submitAnswer(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (completed || !normalizedGuess) return
    const answers = [data.answer, ...data.acceptedAnswers].map(normalizeAnswer)
    const correct = answers.includes(normalizedGuess)
    if (!correct && !assisted) {
      setFeedback('incorrect')
      return
    }
    setElapsed(Math.floor((performance.now() - startedAt.current) / 1000))
    setFeedback(correct ? 'correct' : 'unsolved')
  }

  function revealClue() {
    if (completed || revealed >= total) return
    setRevealed(count => Math.min(count + 1, total))
  }

  return (
    <main className="home preview">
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
        {data.clues.slice(0, revealed).map((clue, index) => (
          <p key={clue}><strong>Clue {index + 1}</strong> {clue}</p>
        ))}
      </section>
      <button
        type="button"
        disabled={completed || revealed >= total}
        onClick={revealClue}
      >
        Ask for a clue
      </button>
      <form className="answer" onSubmit={submitAnswer}>
        {assisted ? (
          <fieldset className="choices" disabled={completed}>
            <legend>Assisted Solve · One attempt</legend>
            {data.options.map(option => (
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
              disabled={completed}
              onChange={event => {
                setGuess(event.target.value)
                setFeedback('idle')
              }}
            />
          </>
        )}
        <button type="submit" disabled={completed || !normalizedGuess}>
          Submit Answer
        </button>
      </form>
      <div role="status">
        {feedback === 'incorrect' && (
          <section className="feedback incorrect">
            <h2>Not quite. Try again.</h2>
          </section>
        )}
        {completed && (
          <section className={feedback === 'unsolved' ? 'feedback incorrect' : 'feedback'}>
            <h2>{feedback === 'unsolved' ? 'Not solved.' : assisted ? 'Solved with help.' : 'Correct'}</h2>
            <strong>{assisted ? 'Assisted' : 'Unassisted'}</strong>
            <dl className="round-stats">
              <dt>Elapsed time</dt><dd>{formatTime(elapsed)}</dd>
              <dt>Extra clues</dt><dd>{revealed}</dd>
              {feedback === 'correct' && (
                <>
                  <dt>Clue penalty</dt><dd>+{formatTime(penalty)}</dd>
                  <dt>Adjusted time</dt><dd>{formatTime(elapsed + penalty)}</dd>
                </>
              )}
            </dl>
            <p><strong>{data.answer}</strong> ({data.acceptedAnswers[0]}, also called {data.acceptedAnswers[1]})</p>
            <p>{data.explanation}</p>
          </section>
        )}
      </div>
      {!completed && !assisted && revealed === total && (
        <div className="assist">
          <button
            type="button"
            className="secondary"
            aria-describedby="assist-note"
            onClick={() => {
              setGuess('')
              setFeedback('idle')
              setAssisted(true)
            }}
          >
            Assisted Solve
          </button>
          <small id="assist-note">See four choices. You’ll get one assisted attempt.</small>
        </div>
      )}
      <button type="button" className="back" onClick={onBack}>
        Back to Difficulty
      </button>
    </main>
  )
}

function App() {
  const [mode, setMode] = useState<Mode | null>(null)
  const [selected, setSelected] = useState<Difficulty | null>(null)
  const [caseOpen, setCaseOpen] = useState(false)

  if (caseOpen) {
    return <CasePreview data={afterTheShift} onBack={() => setCaseOpen(false)} />
  }

  function goHome() {
    setSelected(null)
    setMode(null)
  }

  if (mode) {
    return (
      <main className="home mode">
        <h1>{mode}</h1>
        <DifficultyPicker selected={selected} onSelect={setSelected} />
        {mode === 'Single Player' && selected === afterTheShift.difficulty && (
          <button type="button" onClick={() => setCaseOpen(true)}>Start Case</button>
        )}
        {mode === 'Multiplayer' && <p>Room setup coming next.</p>}
        <button type="button" className="back" onClick={goHome}>
          Back to Home
        </button>
      </main>
    )
  }

  return (
    <main className="home">
      <h1>Case Rush</h1>
      <button type="button" onClick={() => setMode('Single Player')}>
        Single Player
      </button>
      <button type="button" className="secondary" onClick={() => setMode('Multiplayer')}>
        Multiplayer
      </button>
    </main>
  )
}

export default App
