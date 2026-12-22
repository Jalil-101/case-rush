import { useCallback, useEffect, useRef, useState } from 'react'

// Keep countdown callbacks stable while the player toggles sound.
export function useMathSound() {
  const [muted, setMuted] = useState(false)
  const disabled = useRef(false)
  const sound = useRef<AudioContext | null>(null)

  useEffect(() => () => {
    const audio = sound.current
    sound.current = null
    void audio?.close().catch(() => {})
  }, [])

  const beep = useCallback((hz: number) => {
    const audio = sound.current
    if (disabled.current || !audio || audio.state !== 'running') return
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.frequency.value = hz
    volume.gain.setValueAtTime(.12, audio.currentTime)
    volume.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .14)
    tone.connect(volume).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + .15)
  }, [])

  // Call from a user interaction so mobile browsers can unlock Web Audio.
  const enableSound = useCallback(() => {
    if (disabled.current || !window.AudioContext) return
    try {
      sound.current ??= new AudioContext()
      void sound.current.resume().catch(() => {})
    } catch { /* Gameplay remains available without audio. */ }
  }, [])

  function toggleMute() {
    disabled.current = !disabled.current
    setMuted(disabled.current)
    if (disabled.current) void sound.current?.suspend().catch(() => {})
    else enableSound()
  }

  return { muted, toggleMute, enableSound, beep }
}
