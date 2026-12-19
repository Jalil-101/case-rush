import { useState } from 'react'
import './App.css'

const difficulties = ['Beginner', 'Average', 'Pro'] as const
type Difficulty = (typeof difficulties)[number]
type Mode = 'Single Player' | 'Multiplayer'

function DifficultyPicker() {
  const [selected, setSelected] = useState<Difficulty | null>(null)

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
            onChange={() => setSelected(level)}
          />
          <span>{level}</span>
          {selected === level && <span aria-hidden="true">✓</span>}
        </label>
      ))}
    </fieldset>
  )
}

function App() {
  const [mode, setMode] = useState<Mode | null>(null)

  if (mode) {
    return (
      <main className="home mode">
        <h1>{mode}</h1>
        <DifficultyPicker />
        {mode === 'Multiplayer' && <p>Room setup coming next.</p>}
        <button type="button" className="back" onClick={() => setMode(null)}>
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
