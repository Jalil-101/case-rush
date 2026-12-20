import { useEffect, useRef, useState } from 'react'
import {
  lobbyConfigured, messages, newSeat, requestRoom, restoreSeat, saveSeat, validCode,
  type Progress, type Room, type Seat,
} from './lib/lobby'
import MultiplayerProgress from './MultiplayerProgress'

// Server snapshots and action responses can arrive in either order.
function mergeProgress(current: Progress, incoming: Progress): Progress {
  return {
    revealedClues: incoming.revealedClues.length > current.revealedClues.length
      ? incoming.revealedClues : current.revealedClues,
    solved: current.solved || incoming.solved,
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

export default function MultiplayerLobby({ onBack }: { onBack: () => void }) {
  const [seat, setSeat] = useState(restoreSeat)
  const [room, setRoom] = useState<Room | null>(null)
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(false)
  const [offline, setOffline] = useState(false)
  const [starting, setStarting] = useState(false)
  const hasRoom = room !== null
  const round = room?.round
  const hasRound = Boolean(round)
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
    if (!seat || retry || !lobbyConfigured) return
    const session = starting && seat.action === 'sync'
      ? { action: 'start' as const, roomId: seat.roomId, token: seat.token }
      : seat
    const controller = new AbortController()
    current.current = controller
    const { signal } = controller
    let timer: number

    async function poll() {
      if (signal.aborted) return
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
          if (session.action === 'create' || session.action === 'join') {
            const active: Seat = { action: 'sync', roomId: data.roomId, token: session.token }
            saveSeat(active)
            setSeat(active)
          }
          // A room has at most one round. Late lobby snapshots cannot undo Start.
          setRoom(previous => {
            if (previous?.roomId !== data.roomId || previous.yourSeat !== data.yourSeat) return data
            if (previous.round && !data.round) return previous
            if (previous.round?.id !== data.round?.id || !previous.myProgress) return data
            const myProgress = data.myProgress
              ? mergeProgress(previous.myProgress, data.myProgress) : previous.myProgress
            return { ...data, myProgress }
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
          if (data.status === 'closed' && (hasRound || (leaving && session.started))) {
            transition(null, leaving ? 'Room closed for both players.' : 'The other player left. The room is closed.')
          } else {
            transition(null, leaving ? 'You left the room.' : messages[data.status])
          }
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
      }
    }

    timer = window.setTimeout(poll, hasRoom && !starting ? 3000 : 0)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [seat, hasRoom, hasRound, retry, starting])

  function exit() {
    transition(null)
    onBack()
  }

  const normalized = code.trim().toUpperCase()
  return (
    <main className={round ? 'home mode lobby preview shared-round' : 'home mode lobby'}>
      <h1>{round?.title ?? 'Multiplayer'}</h1>
      {!lobbyConfigured ? (
        <p>Set the Supabase URL and publishable key in .env.local and restart Vite.</p>
      ) : !seat ? (
        <>
          <button onClick={() => transition(newSeat())}>Create Room</button>
          <form className="answer" onSubmit={event => {
            event.preventDefault()
            if (!validCode.test(normalized)) return setMessage(messages.invalid_code)
            transition(newSeat(normalized))
          }}>
            <label htmlFor="join-code">Or enter a room code</label>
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
          ) : <RoomCode code={room.roomCode} />}
          <section className="feedback" role="status">
            {offline ? <p>Connection lost. Reconnecting…</p> : (
              <>
                <p><strong>{room.connectedCount}/2 players connected</strong></p>
                {[room.player1Connected, room.player2Connected].map((connected, index) => (
                  <p key={index}>Player {index + 1}{room.yourSeat === index + 1 && ' (you)'}
                    {' · '}{connected ? 'Connected' : 'Waiting'}</p>
                ))}
              </>
            )}
          </section>
          {round ? (
            <>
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
                  onProgress={next => setRoom(previous =>
                    previous?.round?.id === round.id && previous.myProgress
                      ? { ...previous, myProgress: mergeProgress(previous.myProgress, next) }
                      : previous
                  )}
                  onExit={notice => transition(null, notice)}
                />
              )}
              <small>Leaving closes the room for both players.</small>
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
            transition({ token: seat.token, action: 'leave', roomId: room.roomId, started: hasRound })
          }>{round || room.yourSeat === 1 ? 'Close Room' : 'Leave Room'}</button>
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
    </main>
  )
}
