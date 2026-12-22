import { useEffect, useState } from 'react'
import { lobbyClient, lobbyConfigured } from './lib/lobby'
import TriviaQuestion, { type Prompt } from './TriviaQuestion'
import s from './TriviaRush.module.css'

type Standing = { rank: number; player: string; mine: boolean; correct: number; ms: number }
type Daily = { day: string } & (
  | { status: 'ready' | 'finished'; standings: Standing[] }
  | { status: 'playing'; question: Prompt; index: number }
)
type Command =
  | { action: 'status' }
  | { action: 'start'; day: string }
  | { action: 'answer'; day: string; index: number; choice: number }

// Independent from room credentials. The server stores only a hash. Clearing
// site data or switching browsers loses this anonymous identity.
function getToken() {
  const key = 'case-rush.daily-trivia.v1'
  const saved = localStorage.getItem(key)
  if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  localStorage.setItem(key, token)
  return token
}

async function requestDaily(command: Command, signal: AbortSignal): Promise<Daily> {
  const { data, error } = await lobbyClient().rpc('daily_trivia', {
    p_token: getToken(),
    p_action: command.action,
    p_day: command.action === 'status' ? null : command.day,
    p_index: command.action === 'answer' ? command.index : null,
    p_choice: command.action === 'answer' ? command.choice : null,
  }).abortSignal(signal)
  if (data?.status === 'day_changed' && command.action !== 'status') {
    return requestDaily({ action: 'status' }, signal)
  }
  if (error || !['ready', 'playing', 'finished'].includes(data?.status)) {
    throw new Error('Daily challenge unavailable')
  }
  return data
}

function Standings({ rows }: { rows: Standing[] }) {
  const mine = rows.find(row => row.mine)
  if (!rows.length) return <p>No scores yet today. Be the first!</p>
  return <>
    {mine && <p role="status">You ranked #{mine.rank} · {mine.correct * 20}% accuracy
      <span className={s.time}>{(mine.ms / 1000).toFixed(3)} s</span>
    </p>}
    <table className={s.standings}>
      <caption>Daily leaderboard · Top 10{mine && mine.rank > 10 ? ' and you' : ''}</caption>
      <thead><tr><th>Rank</th><th>Player</th><th>Score</th><th>Time (s)</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.player} className={row.mine ? s.mine : undefined}>
        <td>{row.rank}</td><th scope="row">{row.mine ? 'You' : row.player}</th>
        <td>{row.correct}/5</td><td>{(row.ms / 1000).toFixed(3)}</td>
      </tr>)}</tbody>
    </table>
  </>
}

export default function DailyTrivia({ onPractice }: { onPractice: () => void }) {
  const [daily, setDaily] = useState<Daily>()
  const [command, setCommand] = useState<Command | null>({ action: 'status' })
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!command || !lobbyConfigured) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 12000)
    let active = true
    requestDaily(command, controller.signal).then(next => {
      if (!active) return
      setDaily(next)
      setCommand(null)
    }).catch(() => {
      if (active) setFailed(true)
    }).finally(() => clearTimeout(timeout))
    return () => {
      active = false
      clearTimeout(timeout)
      controller.abort()
    }
  }, [command])

  function send(next: Command) {
    setCommand(current => current ?? next)
  }

  return <section className={s.challenge}>
    <div className={s.topic}>Daily challenge · {daily?.day} UTC</div>
    {!lobbyConfigured ? <p role="alert">Daily play is offline. Practice is available.</p>
      : daily?.status === 'playing' ? (
        <TriviaQuestion question={daily.question} index={daily.index}
          selected={command?.action === 'answer' ? daily.question.choices[command.choice] : undefined}
          choose={label => send({
            action: 'answer', day: daily.day, index: daily.index,
            choice: daily.question.choices.indexOf(label),
          })}>
          {command && !failed && 'Saving answer…'}
        </TriviaQuestion>
      ) : daily ? <>
        <h2>{daily.status === 'ready' ? 'Five questions for everyone' : 'Daily complete'}</h2>
        {daily.status === 'ready' && <>
          <p>Most correct wins. Faster time breaks ties. Once you start, the server timer keeps running even if you leave.</p>
          <button disabled={!!command} onClick={() => send({ action: 'start', day: daily.day })}>
            Start daily
          </button>
        </>}
        <p>One ranked run per browser. Resets at midnight UTC.</p>
        <Standings rows={daily.standings} />
        <button className={s.daily} disabled={!!command} onClick={() => send({ action: 'status' })}>
          Refresh standings
        </button>
      </> : !failed && <p role="status">Loading daily challenge…</p>}
    {failed && command && <>
      <p role="alert">Couldn’t confirm the daily challenge. Check your connection and browser storage.</p>
      <button onClick={() => { setFailed(false); setCommand({ ...command }) }}>Retry</button>
    </>}
    {daily?.status !== 'playing' && <button className={s.daily} onClick={onPractice}>
      Play unranked practice
    </button>}
  </section>
}
