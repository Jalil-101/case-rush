import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import {
  difficulties, gameplayId, lobbyConfigured, messages, newSeat, requestRoom, restoreSeat, saveSeat,
  topics, validCode, type Control, type Room, type RoomMode, type Seat, type Settings,
} from './lib/lobby'
import ClinicalEntry from './ClinicalEntry'
import MultiplayerProgress from './MultiplayerProgress'
import MultiplayerResults from './MultiplayerResults'
import { useMathSound } from './useMathSound'
import s from './Multiplayer.module.css'
import trivia from './TriviaRush.module.css'

type Snapshot = Room & { boundary: number | null }
const phaseOrder = { lobby: 0, countdown: 1, playing: 2, untimed: 2, finished: 3 }

// Action responses and heartbeats may arrive out of order. Never merge an
// earlier round's private progress into the new one, even during countdown.
function reconcile(current: Snapshot | null, next: Snapshot): Snapshot {
  if (!current) return next
  if (current.roomId !== next.roomId || current.yourSeat !== next.yourSeat ||
      current.roundNumber > next.roundNumber) return current
  if (current.roundNumber < next.roundNumber) return next
  if (current.roundId && current.roundId !== next.roundId ||
      phaseOrder[current.phase] > phaseOrder[next.phase] ||
      current.revision > next.revision ||
      Date.parse(current.serverNow) > Date.parse(next.serverNow)) return current
  // PostgreSQL timestamps can differ by less than a browser millisecond.
  if (current.myProgress?.solved && !next.myProgress?.solved) return current
  if (current.mode === 'clinical' && next.mode === 'clinical' &&
      (current.myProgress?.revealedClues.length ?? 0) > (next.myProgress?.revealedClues.length ?? 0)) return current
  if (current.mode === 'trivia' && next.mode === 'trivia' &&
      (current.myProgress?.answered ?? 0) > (next.myProgress?.answered ?? 0)) return current
  if (current.phase === next.phase && current.boundary !== null && next.boundary !== null) {
    return { ...next, boundary: Math.min(current.boundary, next.boundary) }
  }
  return next
}

function RoomCode({ code }: { code: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [hint, setHint] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setHint('Copied')
    } catch {
      input.current?.focus()
      input.current?.select()
      setHint('Select and copy the code above.')
    }
  }
  return <div className={s.share}>
    <label htmlFor="share-code">Room code</label>
    <input id="share-code" ref={input} readOnly value={code}
      onFocus={event => event.target.select()} onClick={event => event.currentTarget.select()} />
    <button type="button" onClick={copy}>Copy Code</button>
    {hint && <p role="status">{hint}</p>}
  </div>
}

function JoinCode({ inline, connect }: { inline: boolean, connect: (code: string) => void }) {
  const [code, setCode] = useState('')
  const [invalid, setInvalid] = useState(false)

  return <form className={inline ? s.joinCode : undefined} onSubmit={event => {
    event.preventDefault()
    const normalized = code.trim().toUpperCase()
    if (!validCode.test(normalized)) return setInvalid(true)
    connect(normalized)
  }}>
    {inline ? <h2>Join with Code</h2> : <label htmlFor="join-code">Room code</label>}
    <input id="join-code" value={code} placeholder={inline ? 'Room code' : '6 characters'}
      aria-label={inline ? 'Room code' : undefined} aria-describedby={invalid ? 'code-error' : undefined}
      autoComplete="off" autoCorrect="off" enterKeyHint="go"
      autoCapitalize="characters" spellCheck={false} aria-invalid={invalid} onChange={event => {
        setCode(event.target.value)
        setInvalid(false)
      }} />
    <button type="submit">{inline ? 'Join' : 'Join Room'}</button>
    {invalid && <p id="code-error" role="alert">{messages.invalid_code}</p>}
  </form>
}

function Setup({ mode, connect }: { mode?: RoomMode, connect: (intent: Settings | string) => void }) {
  const [level, setLevel] = useState<typeof difficulties[number]>('Beginner')
  const [topic, setTopic] = useState<typeof topics[number]>('General')

  if (!mode) return <JoinCode inline={false} connect={connect} />

  const settings: Settings = mode === 'trivia' ? { mode, category: topic, difficulty: 'General' }
    : { mode, category: null, difficulty: level }
  return <>
    {mode !== 'trivia' && <fieldset>
      <legend>Choose difficulty</legend>
      {difficulties.map(name => <label key={name}>
        <input type="radio" name="difficulty" checked={level === name} onChange={() => setLevel(name)} />
        {name}
        {mode === 'clinical' && level === name && <span aria-hidden="true">✓</span>}
      </label>)}
    </fieldset>}
    {mode === 'trivia' && <>
      <label htmlFor="room-category">Choose category</label>
      <select id="room-category" value={topic} onChange={event => setTopic(topics[event.target.selectedIndex])}>
        {topics.map(name => <option key={name} value={name}>{name === 'General' ? 'All categories' : name}</option>)}
      </select>
      <p>Five questions · Four choices each</p>
    </>}
    {mode === 'clinical' && <p>Three minutes · +60 s per clue</p>}
    <button onClick={() => connect(settings)}>Create Room</button>
    <JoinCode inline connect={connect} />
  </>
}

function Frame({ mode, started, children }: { mode?: RoomMode, started: boolean, children: ReactNode }) {
  if (mode === 'clinical') return <ClinicalEntry playing={started}>
    <div className={s.body}>{children}</div>
  </ClinicalEntry>
  return <main className={mode === 'trivia' ? trivia.board : s.scene}>
    <div className={mode === 'math' ? s.arcade : mode === 'trivia' ? s.scoreboard : s.join}>
      <header>Case Rush{mode && <b>{mode === 'math' ? 'Math Rush' : 'Trivia Rush'}</b>}</header>
      <div className={s.body}>{children}</div>
    </div>
  </main>
}

function Rematch({ room, disabled, ready, start }: {
  room: Room, disabled: boolean, ready: (value: boolean) => void, start: () => void,
}) {
  const me = room.yourSeat === 1 ? room.hostReady : room.guestReady
  const them = room.yourSeat === 1 ? room.guestReady : room.hostReady
  return <>
    <p role="status">{me && them ? (room.yourSeat === 1 ? 'Both players ready.' : 'Waiting for the host to start…')
      : them ? 'Your opponent wants a rematch.' : me ? 'Waiting for your opponent…' : 'Play another round?'}</p>
    {room.yourSeat === 1 && me && them &&
      <button disabled={disabled} onClick={start}>Start Rematch</button>}
    <button disabled={disabled} onClick={() => ready(!me)}>{me ? 'Cancel Rematch' : 'Rematch'}</button>
  </>
}

export default function MultiplayerLobby({ onBack, joinOnly = false, mode }: {
  onBack: () => void
  joinOnly?: boolean
  mode?: RoomMode
}) {
  const [seat, setSeat] = useState(restoreSeat)
  const [room, setRoom] = useState<Snapshot | null>(null)
  const [now, setNow] = useState(0)
  const syncNow = useRef<(() => void) | null>(null)
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(false)
  const [offline, setOffline] = useState(false)
  const [control, setControl] = useState<Control | null>(null)
  const current = useRef<AbortController | null>(null)
  const { muted, toggleMute, enableSound, beep } = useMathSound()
  const hasRoom = room !== null
  const started = hasRoom && room.phase !== 'lobby'
  const forfeited = !!room?.result?.forfeitedSeat
  const finished = forfeited || room?.phase === 'finished'
  const done = forfeited || (finished && room?.protocolVersion === 1)
  const boundary = finished ? null : room?.boundary ?? null
  const seconds = boundary === null ? 0 : Math.max(0, Math.ceil((boundary - now) / 1000))
  const home = useEffectEvent(onBack)

  function transition(next: Seat | null, notice = '') {
    try {
      saveSeat(next)
    } catch {
      setMessage('Allow session storage to use the lobby.')
      if (next) return
    }
    current.current?.abort()
    setControl(null)
    setSeat(next)
    setRoom(null)
    setMessage(notice)
    setOffline(false)
    setRetry(false)
  }

  function receive(data: Room) {
    const received = performance.now()
    const target = data.phase === 'countdown' ? data.startedAt
      : data.phase === 'playing' ? data.deadlineAt : null
    const sample = target ? received + Date.parse(target) - Date.parse(data.serverNow) : null
    setNow(received)
    setRoom(previous => reconcile(previous, { ...data, boundary: sample }))
  }

  useEffect(() => {
    if (!seat || retry || done || !lobbyConfigured) return
    const session = control && seat.action === 'sync'
      ? { ...control, roomId: seat.roomId, token: seat.token }
      : seat
    const controller = new AbortController()
    current.current = controller
    const { signal } = controller
    let timer: number
    let busy = false
    let queued = false

    function wake() {
      if (signal.aborted) return
      if (busy) {
        queued = true
        return
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(poll, 0)
    }
    if (session.action === 'sync') {
      syncNow.current = wake
      window.addEventListener('online', wake)
      document.addEventListener('visibilitychange', wake)
    }

    async function poll() {
      if (signal.aborted) return
      busy = true
      const request = new AbortController()
      const cancel = () => request.abort()
      signal.addEventListener('abort', cancel)
      const timeout = window.setTimeout(cancel, 10000)
      try {
        const data = await requestRoom(session, request.signal)
        if (signal.aborted) return
        setControl(null)
        setOffline(false)
        if ('roomId' in data) {
          if (session.action === 'create' || session.action === 'join') {
            const active: Seat = { action: 'sync', roomId: data.roomId, token: session.token }
            saveSeat(active)
            setSeat(active)
          }
          receive(data)
          setMessage('')
          if (hasRoom && session.action === 'sync') timer = window.setTimeout(poll, 3000)
        } else if (session.action === 'leave' && data.status !== 'stale_round') {
          transition(null)
          home()
        } else if (data.status === 'stale_round' && session.action === 'leave') {
          // A delayed Leave cannot eject this player from a different round.
          transition({ action: 'sync', roomId: session.roomId, token: session.token }, messages.stale_round)
        } else if (control && !['closed', 'expired', 'invalid_session'].includes(data.status)) {
          setMessage(messages[data.status])
        } else if (data.status === 'rate_limited' || data.status === 'try_again') {
          setMessage(messages[data.status])
          setRetry(true)
        } else {
          transition(null, messages[data.status])
        }
      } catch {
        if (signal.aborted) return
        if (control) {
          setControl(null)
          setOffline(true)
          setMessage('Checking the latest room state…')
        } else if (session.action === 'sync') {
          setOffline(true)
          timer = window.setTimeout(poll, 3000)
        } else {
          setMessage('Could not confirm the request. Retry to check your seat.')
          setRetry(true)
        }
      } finally {
        window.clearTimeout(timeout)
        signal.removeEventListener('abort', cancel)
        busy = false
        if (queued) {
          queued = false
          wake()
        }
      }
    }

    timer = window.setTimeout(poll, hasRoom && !control ? 3000 : 0)
    return () => {
      controller.abort()
      syncNow.current = null
      window.clearTimeout(timer)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [seat, hasRoom, done, retry, control])

  // Only the server advances phases. At the boundary request an immediate sync.
  useEffect(() => {
    if (boundary === null) return
    const target = boundary
    let timer: number
    function tick() {
      const instant = performance.now()
      setNow(instant)
      const remaining = target - instant
      if (remaining <= 0) syncNow.current?.()
      else timer = window.setTimeout(tick, Math.min(remaining, 200))
    }
    timer = window.setTimeout(tick, Math.max(0, Math.min(200, boundary - performance.now())))
    return () => window.clearTimeout(timer)
  }, [boundary])

  useEffect(() => {
    if (room?.mode === 'math' && room.phase === 'countdown') beep(seconds ? 440 : 880)
  }, [beep, room?.mode, room?.phase, seconds])

  function sendControl(intent: {action: 'start', id: string} | {action: 'ready', ready: boolean}) {
    if (!room || control) return
    current.current?.abort()
    setMessage('')
    setControl({ ...intent, expectedRoundId: room.roundId,
      revision: room.revision, protocolVersion: room.protocolVersion })
  }

  const start = () => sendControl({ action: 'start', id: gameplayId() })
  const selected = room?.mode ?? (seat?.action === 'create' ? seat.settings?.mode
    : joinOnly ? undefined : mode)
  const title = room?.mode === 'clinical' && room.round ? room.round.title
    : !selected && !seat ? 'Join with a code' : 'Multiplayer'

  return <Frame mode={selected} started={started}>
    <h1>{title}</h1>
    {!lobbyConfigured ? (
      <p>Multiplayer is unavailable. Check your connection settings.</p>
    ) : !seat ? (
      <Setup mode={selected} connect={intent => {
        if (typeof intent === 'string' || intent.mode === 'math') enableSound()
        transition(newSeat(intent))
      }} />
    ) : room && seat.action === 'sync' ? (
      <>
        <p className={s.details}>
          Player {room.yourSeat} (you) · {room.category === 'General' ? 'All categories' : room.category ?? room.difficulty}
          {started && <> · Round {room.roundNumber}</>}
        </p>
        {!started && <RoomCode code={room.roomCode} />}
        {!finished && <p role="status">{offline ? 'Connection lost. Reconnecting…'
          : room.status === 'ready' ? '2/2 players connected' : 'Waiting for your opponent to connect…'}</p>}
        {finished ? <>
          <MultiplayerResults room={room} />
          {!done && (offline || room.status === 'waiting'
            ? <p role="status">{offline ? 'Connection lost. Reconnecting…' : 'Your opponent left or disconnected.'}</p>
            : <Rematch room={room} disabled={!!control} start={start}
                ready={ready => sendControl({ action: 'ready', ready })} />)}
        </> : room.phase === 'countdown' ? (
          <section className={s.countdown}>
            <h2>{seconds ? 'Round starts in' : 'Loading the round…'}</h2>
            <strong role="timer">{seconds}</strong>
          </section>
        ) : room.round && room.myProgress ? (
          <MultiplayerProgress
            key={room.round.id + (room.mode === 'trivia' ? ':' + room.myProgress.answered : '')}
            seat={seat}
            room={room}
            deadline={boundary}
            seconds={seconds}
            onSync={() => syncNow.current?.()}
            onSnapshot={receive}
            onExit={notice => transition(null, notice)}
          />
        ) : !offline && (room.yourSeat === 2 ? (
          <p>Waiting for the host to start…</p>
        ) : room.status === 'ready' && (
          <button disabled={!!control} onClick={start}>{control ? 'Starting…' : 'Start Round'}</button>
        ))}
        {selected === 'math' && <button className="back" aria-pressed={muted} onClick={toggleMute}>
          {muted ? 'Unmute' : 'Mute'}
        </button>}
        <button className="back" disabled={!!control} onClick={() => transition({
          token: seat.token, action: 'leave', roomId: room.roomId,
          ...(room.protocolVersion === 2 && { expectedRoundId: room.roundId }),
        })}>{finished ? 'Home' : started ? 'Leave Room & Forfeit'
          : room.yourSeat === 1 ? 'Close Room & Go Home' : 'Leave & Go Home'}</button>
      </>
    ) : !retry && <p role="status">{offline ? 'Reconnecting…' : seat.action === 'leave'
      ? 'Leaving room…' : 'Connecting…'}</p>}
    {message && <p role="alert">{message}</p>}
    {retry && <button onClick={() => { setMessage(''); setRetry(false) }}>Retry</button>}
    {!room && <button className="back" onClick={() => { transition(null); onBack() }}>
      {seat ? 'Abandon and Go Home' : 'Back to Home'}
    </button>}
  </Frame>
}
