import type { Progress, Room } from './lib/lobby'

function time(seconds: number | null) {
  if (seconds === null) return 'Unsolved'
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function PlayClock({ seconds, penalty }: { seconds: number, penalty: number }) {
  return (
    <div className="match-clock">
      <span role="timer">Time left <strong>{time(seconds)}</strong></span>
      <span>Clue penalty +{time(penalty)}</span>
    </div>
  )
}

export function Breakdown({ progress }: { progress: Progress }) {
  return (
    <dl className="round-stats">
      <dt>Your elapsed time</dt><dd>{time(progress.elapsedSeconds)}</dd>
      <dt>Your clue penalty</dt><dd>+{time(progress.penaltySeconds)}</dd>
      <dt>Your adjusted time</dt><dd>{time(progress.adjustedSeconds)}</dd>
    </dl>
  )
}

export default function MultiplayerResults({ room }: { room: Room }) {
  const { result, myProgress, yourSeat } = room
  if (room.phase !== 'finished' || !result) return <p>Confirming results…</p>
  const heading = result.outcome === 'draw' ? 'Draw'
    : result.outcome === 'no_winner' ? 'No winner'
    : result.winnerSeat === yourSeat ? 'You won!' : `Player ${result.winnerSeat} won`

  return (
    <>
      <section className="feedback">
        <h2>{heading}</h2>
        <strong>Adjusted times</strong>
        <dl className="round-stats">
          <dt>Player 1 {yourSeat === 1 && '(you)'}</dt>
          <dd>{time(result.player1AdjustedSeconds)}</dd>
          <dt>Player 2 {yourSeat === 2 && '(you)'}</dt>
          <dd>{time(result.player2AdjustedSeconds)}</dd>
        </dl>
      </section>
      {myProgress && <Breakdown progress={myProgress} />}
      <section>
        <h2>Answer</h2>
        <p><strong>{result.answer}</strong></p>
        <h2>Explanation</h2>
        <p>{result.explanation}</p>
      </section>
    </>
  )
}
