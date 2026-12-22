import s from './HomeScreen.module.css'
import type { RoomMode } from './lib/lobby'

type Actions = {
  onMath: () => void
  onTrivia: () => void
  onSolo: () => void
  onFriend: (mode: RoomMode) => void
  onJoin: () => void
}

export default function HomeScreen({ onMath, onTrivia, onSolo, onFriend, onJoin }: Actions) {
  return (
    <main className={s.screen}>
      <header className={s.brand}>
        <h1>Case Rush</h1>
        <p>Choose your mode</p>
      </header>
      <div className={s.cards}>
        <section className={s.math} aria-labelledby="math-title">
          <h2 id="math-title">Math Rush</h2>
          <p>Race the clock.</p>
          <div className={s.actions}>
            <button type="button" onClick={onMath} aria-label="Math Rush solo practice">Solo practice</button>
            <button type="button" onClick={() => onFriend('math')} aria-label="Play a friend in Math Rush">Play a friend</button>
          </div>
        </section>
        <section className={s.clinical} aria-labelledby="clinical-title">
          <h2 id="clinical-title">Clinical<br />Cases</h2>
          <p>Follow the clues.</p>
          <div className={s.actions}>
            <button type="button" onClick={onSolo} aria-label="Play solo in Clinical Cases">Play solo</button>
            <button type="button" onClick={() => onFriend('clinical')} aria-label="Play a friend in Clinical Cases">Play a friend</button>
          </div>
        </section>
        <section className={s.trivia} aria-labelledby="trivia-title">
          <h2 id="trivia-title">Trivia Rush</h2>
          <p>Think fast.</p>
          <div className={s.actions}>
            <button type="button" onClick={onTrivia} aria-label="Play solo in Trivia Rush">Play solo</button>
            <button type="button" onClick={() => onFriend('trivia')} aria-label="Play a friend in Trivia Rush">Play a friend</button>
          </div>
        </section>
      </div>
      <button type="button" className={s.join} onClick={onJoin}>
        <svg viewBox="0 0 48 32" fill="currentColor" aria-hidden="true">
          <circle cx="15" cy="8" r="7" />
          <circle cx="34" cy="10" r="5.5" />
          <path d="M1 29a14 11 0 0 1 28 0q0 2-2 2H3q-2 0-2-2M28 19q18-5 18 10 0 2-2 2H32q1-8-4-12"/>
        </svg>
        Join with a code
      </button>
    </main>
  )
}
