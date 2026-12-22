import { useEffect, useRef, useState } from 'react'
import {
  lobbyConfigured, messages, newSeat, requestRoom, restoreSeat, saveSeat, validCode,
  type Progress, type Room, type Seat,
} from './lib/lobby'
import MultiplayerProgress from './MultiplayerProgress'
import ClinicalEntry from './ClinicalEntry'
import MultiplayerResults, { PlayClock } from './MultiplayerResults'

type Snapshot = Room & { boundary: number | null }
const phaseOrder = { lobby: 0, countdown: 1, playing: 2, untimed: 2, finished: 3 }

// Server snapshots and action responses can arrive in either order.
function mergeProgress(current: Progress, incoming: Progress): Progress {
  return {
    revealedClues: incoming.revealedClues.length > current.revealedClues.length
      ? incoming.revealedClues : current.revealedClues,
    solved: current.solved || incoming.solved,
    elapsedSeconds: current.elapsedSeconds ?? incoming.elapsedSeconds,
    adjustedSeconds: current.adjustedSeconds ?? incoming.adjustedSeconds,
    penaltySeconds: Math.max(current.penaltySeconds, incoming.penaltySeconds),
  }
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
  return (
    <div className="answer">
      <label htmlFor="share-code">Room code</label>
      <input id="share-code" ref={input} readOnly value={code}
        onFocus={event => event.target.select()} onClick={event => event.currentTarget.select()} />
      <button className="secondary" onClick={copy}>Copy Code</button>
      {hint && <p role="status">{hint}</p>}
    </div>
  )
}

export default function MultiplayerLobby({ onBack, joinOnly = false }: {
  onBack: () => void
  joinOnly?: boolean
}) {
  const [seat, setSeat] = useState(restoreSeat)
  const [room, setRoom] = useState<Snapshot | null>(null)
  const [now, setNow] = useState(0)
  const syncNow = useRef<(() => void) | null>(null)
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(false)
  const [offline, setOffline] = useState(false)
  const [starting, setStarting] = useState(false)
  const hasRoom = room !== null
  const round = room?.round
  const started = hasRoom && room.phase !== 'lobby'
  const finished = room?.phase === 'finished'
  const boundary = room?.boundary ?? null
  const seconds = boundary === null ? 0 : Math.max(0, Math.ceil((boundary - now) / 1000))
  const current = useRef<AbortController | null>(null)

  function transition(next: Seat | null, notice = '') {
    try {
      saveSeat(next)
    } catch {
      setMessage('Allow session storage to use the lobby.')
      if (next) return
    }
    current.current?.abort()
    setStarting(false)
    setSeat(next)
    setRoom(null)
    setMessage(notice)
    setOffline(false)
    setRetry(false)
  }

  useEffect(() => {
    if (!seat || retry || finished || !lobbyConfigured) return
    const session = starting && seat.action === 'sync'
      ? { action: 'start' as const, roomId: seat.roomId, token: seat.token }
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
    if (session.action === 'sync') syncNow.current = wake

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
        setStarting(false)
        setOffline(false)
        if ('roomId' in data) {
          const received = performance.now()
          const target = data.phase === 'countdown' ? data.startedAt
            : data.phase === 'playing' ? data.deadlineAt : null
          const sample = target ? received + Date.parse(target) - Date.parse(data.serverNow) : null
          setNow(received)
          if (session.action === 'create' || session.action === 'join') {
            const active: Seat = { action: 'sync', roomId: data.roomId, token: session.token }
            saveSeat(active)
            setSeat(active)
          }
          // A room has at most one round. Late lobby snapshots cannot undo Start.
          setRoom(previous => {
            const next = { ...data, boundary: sample }
            if (previous?.roomId !== data.roomId || previous.yourSeat !== data.yourSeat) return next
            if (previous.phase === 'finished' || phaseOrder[data.phase] < phaseOrder[previous.phase]
              || Date.parse(data.serverNow) < Date.parse(previous.serverNow)
              || (previous.round && previous.round.id !== data.round?.id)) return previous
            if (previous.phase === data.phase && previous.boundary !== null && sample !== null) {
              next.boundary = Math.min(previous.boundary, sample)
            }
            if (previous.myProgress) {
              next.myProgress = data.myProgress
                ? mergeProgress(previous.myProgress, data.myProgress) : previous.myProgress
            }
            return next
          })
          setMessage('')
          // The first snapshot starts a fresh effect. Only subsequent
          // heartbeats schedule their successor here, after completion.
          if (hasRoom && !starting) timer = window.setTimeout(poll, 3000)
        } else if (data.status === 'host_only' || data.status === 'not_ready' ||
          data.status === 'case_unavailable') {
          setMessage(messages[data.status])
          if (data.status === 'not_ready') setRoom(previous => previous && {
            ...previous, status: 'waiting', connectedCount: 1, player2Connected: false,
          })
        } else if (data.status === 'rate_limited' || data.status === 'try_again') {
          setMessage(messages[data.status])
          setRetry(true)
        } else {
          const leaving = session.action === 'leave'
          transition(null, leaving && session.started ? 'You left the round.' : messages[data.status])
        }
      } catch {
        if (signal.aborted) return
        if (starting) {
          setStarting(false)
          setOffline(true)
          setMessage('Checking whether the round started…')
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

    timer = window.setTimeout(poll, hasRoom && !starting ? 3000 : 0)
    return () => {
      controller.abort()
      syncNow.current = null
      window.clearTimeout(timer)
    }
  }, [seat, hasRoom, finished, retry, starting])

  // The local clock only displays the server window. Reaching zero asks
  // the existing poller to fetch the next phase, never to decide it.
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

  function exit() {
    transition(null)
    onBack()
  }

  const normalized = code.trim().toUpperCase()
  const Entry = !seat && !room ? ClinicalEntry : 'main'
  return (
    <Entry className={round ? 'home mode lobby preview shared-round' : 'home mode lobby'}>
      <h1>{round?.title ?? (joinOnly && !seat ? 'Join with a code' : 'Multiplayer')}</h1>
      {!lobbyConfigured ? (
        <p>Set the Supabase URL and publishable key in .env.local and restart Vite.</p>
      ) : !seat ? (
        <>
          {!joinOnly && <button onClick={() => transition(newSeat())}>Create Room</button>}
          <form className="answer" onSubmit={event => {
            event.preventDefault()
            if (!validCode.test(normalized)) return setMessage(messages.invalid_code)
            transition(newSeat(normalized))
          }}>
            <label htmlFor="join-code">{joinOnly ? 'Clinical Cases room code' : 'Or enter a room code'}</label>
            <input id="join-code" value={code} placeholder="6 characters" autoComplete="off"
              autoCapitalize="characters" spellCheck={false} onChange={event => {
                setCode(event.target.value)
                setMessage('')
              }} />
            <button className="secondary" type="submit">Join Room</button>
          </form>
        </>
      ) : room ? (
        <>
          {round ? (
            <p>Multiplayer · {round.difficulty} · {round.setting}</p>
          ) : !started && <RoomCode code={room.roomCode} />}
          {!finished && <section className="feedback" role="status">
            {offline ? <p>Connection lost. Reconnecting…</p> : (
              <>
                <p><strong>{room.connectedCount}/2 players connected</strong></p>
                {[room.player1Connected, room.player2Connected].map((connected, index) => (
                  <p key={index}>Player {index + 1}{room.yourSeat === index + 1 && ' (you)'}
                    {' · '}{connected ? 'Connected' : 'Waiting'}</p>
                ))}
              </>
            )}
          </section>}
          {finished ? <MultiplayerResults room={room} /> : room.phase === 'countdown' ? (
            <section className="round-countdown">
              <h2>{seconds ? 'Round starts in' : 'Loading the case…'}</h2>
              <strong role="timer">{seconds}</strong>
            </section>
          ) : round ? (
            <>
              {room.phase === 'playing' && (
                <PlayClock seconds={seconds} penalty={room.myProgress?.penaltySeconds ?? 0} />
              )}
              <section>
                <h2>Patient</h2>
                <blockquote>“{round.patientDialogue}”</blockquote>
              </section>
              <section>
                <h2>Question</h2>
                <strong>{round.question}</strong>
              </section>
              {seat.action === 'sync' && room.myProgress && (
                <MultiplayerProgress
                  key={round.id}
                  seat={seat}
                  progress={room.myProgress}
                  deadline={boundary}
                  expired={room.phase === 'playing' && seconds === 0}
                  onSync={() => syncNow.current?.()}
                  onProgress={next => setRoom(previous =>
                    previous?.phase !== 'finished' && previous?.round?.id === round.id && previous.myProgress
                      ? { ...previous, myProgress: mergeProgress(previous.myProgress, next) }
                      : previous
                  )}
                  onExit={notice => transition(null, notice)}
                />
              )}
            </>
          ) : !offline && (room.yourSeat === 2 ? (
            <p>Waiting for the host to start…</p>
          ) : room.status === 'ready' && room.connectedCount === 2 && (
            <button disabled={starting} onClick={() => {
              current.current?.abort()
              setMessage('')
              setStarting(true)
            }}>{starting ? 'Starting…' : 'Start Round'}</button>
          ))}
          <button className="secondary" onClick={() =>
            transition({ token: seat.token, action: 'leave', roomId: room.roomId, started })
          }>{finished ? 'Leave Results' : started ? 'Leave Round'
            : room.yourSeat === 1 ? 'Close Room' : 'Leave Room'}</button>
        </>
      ) : !retry && (
        <p role="status">{offline ? 'Reconnecting…' : seat.action === 'leave'
          ? 'Leaving room…' : 'Connecting…'}</p>
      )}
      {message && <p role="alert">{message}</p>}
      {retry && <button onClick={() => { setMessage(''); setRetry(false) }}>Retry</button>}
      {!room && <button className="back" onClick={exit}>
        {seat ? 'Abandon and Go Home' : 'Back to Home'}
      </button>}
    </Entry>
  )
}
