import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { generateQuestion, type Level, type Question } from '../arcade-preview/questions.js'
import s from './MathRush.module.css'

import { avatars, chooseAvatar, loadProfile, recordFinish, usingMemory, type Avatar } from './mathRushStorage'
import watch from './assets/math-rush/stopwatch.svg'

const levels = ['Beginner', 'Average', 'Pro'] as const
type Finish = ReturnType<typeof recordFinish> & { elapsed: number }
type Run = { level: Level; question: Question; id: number; restored?: Finish }
type Snapshot =
  | { screen: 'picker' }
  | { screen: 'ready'; level: Level }
  | { screen: 'result'; level: Level; question: Question; finish: Finish }

function remember(snapshot: Snapshot) {
  history.replaceState({ ...history.state, mathRush: { version: 1, ...snapshot } }, '')
}

function restore(): Snapshot {
  const saved = history.state?.mathRush
  if (saved?.version === 1 && levels.includes(saved.level)) {
    if (saved.screen === 'ready') return saved
    const { question, finish } = saved
    if (saved.screen === 'result' &&
        typeof question?.template === 'string' && typeof question.prompt === 'string' &&
        Number.isInteger(question.answer) && question.answer >= 0 &&
        Number.isFinite(finish?.elapsed) && finish.elapsed >= 0 &&
        Number.isFinite(finish.best) && finish.best >= 0 &&
        typeof finish.improved === 'boolean') return saved
  }
  return { screen: 'picker' }
}

function Portrait({ id }: { id: Avatar }) {
  return <span aria-hidden="true" className={s.face} data-avatar={id} />
}

function Portraits({ editable }: { editable: boolean }) {
  const [avatar, setAvatar] = useState(() => loadProfile().avatarId)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  return (
    <>
      <div className={s.arena} />
      <div className={s.fighter + ' ' + s.left}>
        {editable ? (
          <button ref={trigger} className={s.pick} aria-label="Choose avatar"
            aria-expanded={open} onClick={() => setOpen(!open)}>
            <Portrait id={avatar} />
            <span className={s.edit}>Change</span>
          </button>
        ) : <Portrait id={avatar} />}
      </div>
      <img alt="" className={s.fighter + ' ' + s.right} src={watch} />
      <div className={s.name}>YOU</div>
      <div className={s.name + ' ' + s.two}>CLOCK</div>
      {!open && <strong>V<span>S</span></strong>}
      {open && (
        <div className={s.picker} role="group" aria-label="Choose avatar">
          {avatars.map((id, i) => (
            <button key={id} aria-label={'Avatar ' + (i + 1)} aria-pressed={avatar === id}
              onClick={() => {
                chooseAvatar(id)
                setAvatar(id)
                setOpen(false)
                trigger.current?.focus({ preventScroll: true })
              }}>
              <Portrait id={id} />
              {avatar === id && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
      {editable && usingMemory() && <div className={s.warning} role="status">Saved for this session only</div>}
    </>
  )
}

function Challenge({ run, beep, rematch, change }: {
  run: Run
  beep: (hz: number) => void
  rematch: () => void
  change: () => void
}) {
  const { level, question } = run
  const [time, setTime] = useState(run.restored?.elapsed ?? 0)
  const [done, setDone] = useState<Finish | undefined>(run.restored)
  const [feedback, setFeedback] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const start = useRef(0)
  const notice = useRef<number>(0)
  const timer = useRef<number>(0)

  useLayoutEffect(() => {
    if (run.restored) return
    start.current = performance.now()
    timer.current = window.setInterval(() => setTime(performance.now() - start.current), 50)
    return () => {
      clearInterval(timer.current)
      clearTimeout(notice.current)
    }
  }, [run.restored])

  function submit(event: FormEvent) {
    event.preventDefault()
    const field = input.current
    if (!field || done) return
    const value = field.value.trim()
    if (!/^\d+$/.test(value) || Number(value) !== question.answer) {
      setFeedback(value ? 'Try again.' : 'Enter an answer.')
      clearTimeout(notice.current)
      notice.current = window.setTimeout(() => setFeedback(''), 1500)
      field.focus()
      field.select()
      return
    }
    clearInterval(timer.current)
    const elapsed = performance.now() - start.current
    setTime(elapsed)
    const finish = { elapsed, ...recordFinish(level, elapsed) }
    setDone(finish)
    remember({ screen: 'result', level, question, finish })
    beep(1040)
  }

  const seconds = (time / 1000).toFixed(2) + ' s'
  return (
    <article>
      <div className={s.meta}>Solo · {level}{!done && <span>{seconds}</span>}</div>
      <div className={s.prompt + (question.prompt.length > 14 ? ' ' + s.long : '')}>
        {question.prompt}
      </div>
      {done ? <>
        <div className={s.result} role={run.restored ? undefined : 'status'}>
          Correct · Answer {question.answer}
          <div className={s.times}>
            <div>This Round<b>{seconds}</b></div>
            <div>Personal Best<b>{(done.best / 1000).toFixed(2)} s</b></div>
          </div>
          {done.improved && <em>★ New Personal Best</em>}
          {usingMemory() && <small>Saved for this session only</small>}
        </div>
        <button className={s.primary} onClick={rematch}>Rematch</button>
        <button onClick={change}>Change Difficulty</button>
      </> : (
        <form onSubmit={submit}>
          <label>Your answer
            <input ref={input} autoFocus inputMode="numeric" enterKeyHint="done" autoComplete="off" />
          </label>
          <button className={s.primary}>Submit</button>
          <p className={s.feedback} role="status">{feedback}</p>
        </form>
      )}
    </article>
  )
}

export default function MathRush({ onHome }: { onHome: () => void }) {
  const [initial] = useState(restore)
  const [ready, setReady] = useState(initial.screen === 'ready' ? initial.level : null)
  const [run, setRun] = useState<Run | null>(() => initial.screen === 'result'
    ? { id: 1, level: initial.level, question: initial.question, restored: initial.finish }
    : null)
  const [count, setCount] = useState(initial.screen === 'result' ? 0 : 6)
  const [muted, setMuted] = useState(false)
  const sound = useRef<AudioContext | null>(null)

  useEffect(() => () => { void sound.current?.close() }, [])

  function beep(hz: number) {
    const audio = sound.current
    if (!audio || audio.state !== 'running') return
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.frequency.value = hz
    volume.gain.setValueAtTime(.12, audio.currentTime)
    volume.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .14)
    tone.connect(volume).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + .15)
  }

  function enableSound() {
    if (!window.AudioContext) return
    try {
      sound.current ??= new AudioContext()
      void sound.current.resume().catch(() => {})
    } catch { /* Practice remains playable without audio. */ }
  }

  function begin(level: Level, replay = false) {
    // Only remember the level until a correct submission replaces this entry.
    remember({ screen: 'ready', level })
    setReady(null)
    if (!muted) enableSound()
    const question = replay && run ? run.question : generateQuestion(level, run?.question)
    setCount(6)
    setRun({ level, question, id: (run?.id ?? 0) + 1 })
  }

  function changeDifficulty() {
    remember({ screen: 'picker' })
    setReady(null)
    setRun(null)
  }

  useEffect(() => {
    if (!run || run.restored) return
    const end = performance.now() + 6700
    let timer: number
    function tick() {
      const remaining = Math.max(0, Math.min(5, Math.ceil((end - performance.now()) / 1000)))
      setCount(remaining)
      beep(remaining ? 440 : 880)
      if (remaining) timer = window.setTimeout(tick, Math.ceil(end - performance.now()) - (remaining - 1) * 1000)
    }
    timer = window.setTimeout(tick, 1700)
    return () => clearTimeout(timer)
  }, [run])

  return (
    <main className={s.rush}>
      <section key={run?.id} className={run && !run.restored ? s.play : undefined}>
        {[s.trim, s.tr, s.bl, s.br].map(c => <div key={c} className={s.art + ' ' + c} />)}
        <header>CASE RUSH</header>
        <h2><span>MATH RUSH</span></h2>
        {(!run || count > 0) && <Portraits editable={!run} />}
        {!run ? (
          <div className={s.menu}>
            {ready ? <>
              <p>Solo practice · {ready}</p>
              <button onClick={() => begin(ready)}>Start Fresh Round</button>
              <button onClick={changeDifficulty}>Change Difficulty</button>
            </> : <>
              <p>Solo practice · Choose difficulty</p>
              {levels.map(level =>
                <button key={level} onClick={() => begin(level)}>{level}</button>)}
            </>}
          </div>
        ) : count === 6 ? <div className={s.ready}>GET READY</div>
          : count ? <output key={count} className={s.tick}>{count}</output>
          : <Challenge run={run} beep={beep} rematch={() => begin(run.level)} change={changeDifficulty} />}
      </section>
      <footer>
        <button onClick={onHome} aria-label="Back to Case Rush home">← Home</button>
        {run && <button className={s.replay} onClick={() => begin(run.level, true)}>Replay</button>}
        <button aria-pressed={muted} onClick={() => {
          if (muted) enableSound()
          else void sound.current?.suspend()
          setMuted(!muted)
        }}>{muted ? 'Unmute' : 'Mute'}</button>
      </footer>
    </main>
  )
}
