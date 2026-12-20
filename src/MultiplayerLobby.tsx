import { useEffect, useRef, useState } from 'react'
import {
  lobbyConfigured, messages, newSeat, requestRoom, restoreSeat, saveSeat, validCode,
  type Room, type Seat,
} from './lib/lobby'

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
  const hasRoom = room !== null
  const current = useRef<AbortController | null>(null)

  function transition(next: Seat | null, notice = '') {
    try {
      saveSeat(next)
    } catch {
      setMessage('Allow session storage to use the lobby.')
      if (next) return
    }
    current.current?.abort()
    setSeat(next)
    setRoom(null)
    setMessage(notice)
    setOffline(false)
    setRetry(false)
  }

  useEffect(() => {
    if (!seat || retry || !lobbyConfigured) return
    const session = seat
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
        setOffline(false)
        if ('roomId' in data) {
          if (session.action !== 'sync') {
            const active: Seat = { action: 'sync', roomId: data.roomId, token: session.token }
            saveSeat(active)
            setSeat(active)
          }
          setRoom(data)
          setMessage('')
          // The first snapshot starts a fresh effect. Only subsequent
          // heartbeats schedule their successor here, after completion.
          if (hasRoom) timer = window.setTimeout(poll, 3000)
        } else if (data.status === 'rate_limited' || data.status === 'try_again') {
          setMessage(messages[data.status])
          setRetry(true)
        } else {
          const leaving = session.action === 'leave'
          transition(null, leaving ? 'You left the room.' : messages[data.status])
        }
      } catch {
        if (signal.aborted) return
        if (session.action === 'sync') {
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

    timer = window.setTimeout(poll, hasRoom ? 3000 : 0)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [seat, hasRoom, retry])

  function exit() {
    transition(null)
    onBack()
  }

  const normalized = code.trim().toUpperCase()
  return (
    <main className="home mode lobby">
      <h1>Multiplayer</h1>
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
          <RoomCode code={room.roomCode} />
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
          <button className="secondary" onClick={() =>
            transition({ ...seat, action: 'leave', roomId: room.roomId })
          }>{room.yourSeat === 1 ? 'Close Room' : 'Leave Room'}</button>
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
