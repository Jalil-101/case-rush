import { clock, raceTime, type Progress, type Room } from './lib/lobby'
import s from './Multiplayer.module.css'

export function Breakdown({ progress }: { progress: Progress }) {
  return (
    <dl className={s.stats}>
      <dt>Your elapsed time</dt><dd>{clock(progress.elapsedSeconds)}</dd>
      <dt>Your clue penalty</dt><dd>+{clock(progress.penaltySeconds)}</dd>
      <dt>Your adjusted time</dt><dd>{clock(progress.adjustedSeconds)}</dd>
    </dl>
  )
}

export default function MultiplayerResults({ room }: { room: Room }) {
  const { result, yourSeat } = room
  if (!result) return <p role="status">Confirming results…</p>
  if (result.forfeitedSeat) {
    return <section className={s.outcome} role="status">
      <h2>{result.winnerSeat === yourSeat
        ? 'You win! Your opponent forfeited'
        : 'You forfeited this round.'}</h2>
    </section>
  }
  const heading = result.outcome === 'draw' ? 'Draw'
    : result.outcome === 'no_winner' ? 'No winner'
    : result.winnerSeat === yourSeat ? 'You won!' : `Player ${result.winnerSeat} won`

  function score(i: number) {
    if (room.mode === 'clinical') return clock(i === 0 ? room.result!.player1AdjustedSeconds : room.result!.player2AdjustedSeconds)
    const player = room.result!.players[i]
    if (room.mode === 'math') return raceTime(player.elapsedMs)
    return <>{player.correct}/5 · {raceTime(player.elapsedMs)}
      {player.answered < 5 && <small> · {5 - player.answered} unanswered</small>}</>
  }

  return <>
    <section className={s.outcome} role="status">
      <h2>{heading}</h2>
      <p>{room.mode === 'clinical' ? 'Adjusted times'
        : room.mode === 'math' ? 'First correct answer wins' : 'Correct answers · Answer time'}</p>
      <dl className={s.stats}>
        <dt>Player 1 {yourSeat === 1 && '(you)'}</dt><dd>{score(0)}</dd>
        <dt>Player 2 {yourSeat === 2 && '(you)'}</dt><dd>{score(1)}</dd>
      </dl>
    </section>
    {room.mode === 'clinical' && room.result && <>
      {room.myProgress && <Breakdown progress={room.myProgress} />}
      <section className={s.case}>
        <h2>Answer</h2>
        <strong>{room.result.answer}</strong>
        <p>{room.result.explanation}</p>
      </section>
    </>}
  </>
}
