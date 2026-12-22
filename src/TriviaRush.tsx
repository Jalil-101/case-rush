import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { bank, draw, openQuestion, type Question } from '../trivia-preview/questions.js'
import TriviaQuestion from './TriviaQuestion'
import DailyTrivia from './DailyTrivia'
import s from './TriviaRush.module.css'

type Result = { score: number; ms: number; ids: string[] }
type Screen =
  | { phase: 'landing' }
  | { phase: 'daily' }
  | { phase: 'countdown'; questions: Question[] }
  | { phase: 'quiz'; questions: Question[]; index: number; score: number; ms: number }
  | { phase: 'results'; result: Result }

function restore(): Screen {
  if (history.state?.triviaDaily === true) return { phase: 'daily' }
  const result = history.state?.triviaResult
  if (result && Number.isInteger(result.score) && result.score >= 0 && result.score <= 5 &&
      Number.isFinite(result.ms) && result.ms >= 0 && Array.isArray(result.ids) &&
      result.ids.length === 5 && new Set(result.ids).size === 5 &&
      result.ids.every((id: unknown) => bank.some(q => q.id === id))) {
    return { phase: 'results', result }
  }
  return { phase: 'landing' }
}

function Countdown({ onFinish }: { onFinish: () => void }) {
  const [left, setLeft] = useState(3)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (left === 1) onFinish()
      else setLeft(left - 1)
    }, 1000)
    return () => clearTimeout(timer)
  }, [left, onFinish])

  return <section className={s.center}>
    <div className={s.topic}>Get ready</div>
    <div className={s.count} role="status">{left}</div>
  </section>
}

function Quiz({ question, index, advance }: {
  question: Question
  index: number
  advance: (correct: boolean, ms: number) => void
}) {
  const [selected, setSelected] = useState<string>()
  const accept = useRef<ReturnType<typeof openQuestion> | null>(null)
  const timer = useRef<number>(0)

  useLayoutEffect(() => {
    accept.current = openQuestion(question)
    return () => clearTimeout(timer.current)
  }, [question])

  function choose(choice: string) {
    const result = accept.current?.(choice)
    if (!result) return
    setSelected(choice)
    timer.current = window.setTimeout(() => advance(result.correct, result.ms), 1000)
  }

  return <TriviaQuestion question={question} index={index} selected={selected}
    choose={choose} answer={question.answer}>
    {selected && (selected === question.answer ? 'Correct!' : 'Incorrect. Answer: ' + question.answer)}
  </TriviaQuestion>
}

export default function TriviaRush({ onHome }: { onHome: () => void }) {
  const [screen, setScreen] = useState<Screen>(restore)
  const landing = screen.phase === 'landing'

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  function daily() {
    history.replaceState({ ...history.state, triviaDaily: true, triviaResult: null }, '')
    setScreen({ phase: 'daily' })
  }

  function start() {
    const previous = screen.phase === 'results' ? screen.result.ids.map(id => ({ id })) : []
    // During a run the history entry only remembers how to get home.
    history.replaceState({ ...history.state, triviaResult: null, triviaDaily: false }, '')
    setScreen({ phase: 'countdown', questions: draw(previous) })
  }

  function advance(correct: boolean, elapsed: number) {
    if (screen.phase !== 'quiz') return
    const score = screen.score + Number(correct)
    const ms = screen.ms + elapsed
    const index = screen.index + 1
    if (index < screen.questions.length) {
      setScreen({ ...screen, index, score, ms })
      return
    }
    const result = { score, ms, ids: screen.questions.map(q => q.id) }
    history.replaceState({ ...history.state, triviaResult: result }, '')
    setScreen({ phase: 'results', result })
  }

  return (
    <main className={landing ? s.board : s.game} onKeyDown={event => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
    }}>
      <div className={s.content}>
        <header><b>CASE <span>RUSH</span></b>{!landing && <small>Trivia Rush</small>}</header>
        {landing && <section className={s.intro}>
          <div className={s.topic}>General knowledge</div>
          <h1>Trivia Rush</h1>
          <p>5 questions · 4 choices each<br />Practice as often as you like.</p>
          <button onClick={start}>Start practice</button>
          <button className={s.daily} onClick={daily}>Daily challenge</button>
        </section>}
        {screen.phase === 'daily' && <DailyTrivia onPractice={start} />}
        {screen.phase === 'countdown' && <Countdown onFinish={() =>
          setScreen({ phase: 'quiz', questions: screen.questions, index: 0, score: 0, ms: 0 })} />}
        {screen.phase === 'quiz' && <Quiz key={screen.index} index={screen.index}
          question={screen.questions[screen.index]} advance={advance} />}
        {screen.phase === 'results' && <section className={s.center} role="status">
          <div className={s.topic}>Round complete</div>
          <h2 className={s.score}>{screen.result.score} / 5</h2>
          <strong>{screen.result.score * 20}% accuracy</strong>
          <p>Total answering time <span className={s.time}>{(screen.result.ms / 1000).toFixed(2)} s</span></p>
          <button onClick={start}>Play Again</button>
          <button className={s.daily} onClick={daily}>Daily challenge</button>
        </section>}
        <button className={s.home} onClick={onHome}>← Home</button>
      </div>
    </main>
  )
}
