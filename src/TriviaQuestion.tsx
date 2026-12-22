import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Question } from '../trivia-preview/questions.js'
import s from './TriviaRush.module.css'

export type Prompt = Pick<Question, 'topic' | 'prompt' | 'choices'>

export default function TriviaQuestion({ question, index, selected, choose, answer, children }: {
  question: Prompt
  index: number
  selected?: string
  choose: (choice: string) => void
  answer?: string
  children: ReactNode
}) {
  const prompt = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { prompt.current?.focus() }, [index])

  useEffect(() => {
    if (selected) return
    function shortcut(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          event.repeat || !/^[1-4]$/.test(event.key)) return
      event.preventDefault()
      choose(question.choices[Number(event.key) - 1])
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [choose, selected, question])

  return <section>
    <div className={s.row}>
      <strong id="trivia-step">Question {index + 1} of 5</strong>
      <span className={s.topic}>{question.topic}</span>
    </div>
    <div className={s.progress} aria-hidden="true">
      {[0, 1, 2, 3, 4].map(i => <i key={i} className={i <= index ? s.filled : undefined} />)}
    </div>
    <h2 ref={prompt} tabIndex={-1} aria-describedby="trivia-step">{question.prompt}</h2>
    <div className={s.choices}>
      {question.choices.map((choice, i) => {
        const right = choice === answer
        const marked = selected && answer && (right || choice === selected)
        return <button key={choice} disabled={!!selected} onClick={() => choose(choice)}
          className={marked ? right ? s.right : s.wrong : selected === choice ? s.selected : undefined}>
          <span>{i + 1}</span>{choice}
          {marked && <b aria-hidden="true">{right ? '✓' : '✕'}</b>}
        </button>
      })}
    </div>
    <p className={s.feedback} role="status">{children}</p>
  </section>
}
