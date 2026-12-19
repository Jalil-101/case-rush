import { useState } from 'react'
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
    <fieldset className="difficulty">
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

function CasePreview({ data, onBack }: { data: ClinicalCase, onBack: () => void }) {
  const [revealed, setRevealed] = useState(0)
  const total = data.clues.length

  return (
    <main className="home preview">
      <header>
        <h1>{data.title}</h1>
        {data.difficulty} · {data.setting}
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
        disabled={revealed >= total}
        onClick={() => setRevealed(count => Math.min(count + 1, total))}
      >
        Ask for a clue
      </button>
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
