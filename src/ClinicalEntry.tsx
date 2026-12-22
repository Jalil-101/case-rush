import type { ReactNode } from 'react'
import s from './ClinicalEntry.module.css'

export default function ClinicalEntry({ children, playing = false }: { children: ReactNode; playing?: boolean }) {
  return (
    <main className={playing ? `${s.scene} ${s.playing}` : s.scene}>
      <div className={s.panel}>
        <header className={s.brand}>
          <span>Case Rush</span>
          Clinical Cases
        </header>
        {children}
      </div>
    </main>
  )
}

const icons = {
  Beginner: <path d="M1 10 16 4l15 6-15 6Zm6 5 9 3.5 9-3.5v8q-9 6-18 0Zm21-1 2-1v10h-2Z" />,
  Average: <path d="M3 27V17h6v10Zm10 0V10h6v17Zm10 0V4h6v23Z" />,
  Pro: <>
    <path d="M7 4h18c0 10-2 15-7 17v4h5v3H9v-3h5v-4C9 19 7 14 7 4Z" />
    <path d="M8 7H3q0 10 9 10m12-10h5q0 10-9 10" fill="none" stroke="currentColor" strokeWidth="2.5" />
  </>,
}

export function DifficultyIcon({ level }: { level: keyof typeof icons }) {
  return <svg viewBox="0 0 32 32" aria-hidden="true" fill="currentColor">{icons[level]}</svg>
}
