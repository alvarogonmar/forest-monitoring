export function createNotificationSound({ createContext = () => new window.AudioContext() } = {}) {
  let context = null
  let enabled = false
  return {
    async enable() {
      try {
        context ??= createContext()
        await context.resume()
        enabled = context.state === 'running'
      } catch { enabled = false }
      return enabled
    },
    mute() { enabled = false },
    async play() {
      if (!enabled || !context) return false
      try {
        if (context.state !== 'running') await context.resume()
        if (context.state !== 'running' || !enabled) return false
        for (const [offset, frequency] of [[0, 880], [0.22, 1174.66], [0.44, 880]]) {
          const oscillator = context.createOscillator()
          const gain = context.createGain()
          const start = context.currentTime + offset
          oscillator.type = 'sine'
          oscillator.frequency.value = frequency
          gain.gain.setValueAtTime(0, start)
          gain.gain.linearRampToValueAtTime(0.18, start + 0.02)
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.19)
          oscillator.connect(gain)
          gain.connect(context.destination)
          oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
          oscillator.start(start)
          oscillator.stop(start + 0.2)
        }
        return true
      } catch { return false }
    },
    dispose() {
      enabled = false
      if (context) void context.close().catch(() => {})
      context = null
    },
  }
}
