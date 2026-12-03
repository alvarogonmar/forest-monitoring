import assert from 'node:assert/strict'
import test from 'node:test'
import { createNotificationSound } from '../src/services/notificationSound.js'

function audio() {
  const tones = []
  const context = {
    state: 'suspended', currentTime: 10, destination: {},
    async resume() { this.state = 'running' },
    async close() { this.state = 'closed' },
    createOscillator() {
      const node = { frequency: {}, connect() {}, disconnect() {},
        start(at) { tones.push({ at, frequency: this.frequency.value }) }, stop() {} }
      return node
    },
    createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {}, disconnect() {} }),
  }
  return { context, tones }
}

test('sound is silent before activation; enabling allows one short three-tone chime', async () => {
  const { context, tones } = audio()
  let created = 0
  const sound = createNotificationSound({ createContext: () => { created++; return context } })
  assert.equal(await sound.play(), false)
  assert.equal(created, 0)
  assert.equal(await sound.enable(), true)
  assert.equal(await sound.play(), true)
  assert.equal(tones.length, 3)
  assert.deepEqual(tones.map(tone => tone.frequency), [880, 1174.66, 880])
  sound.mute()
  assert.equal(await sound.play(), false)
  assert.equal(tones.length, 3)
  sound.dispose()
  assert.equal(context.state, 'closed')
})

test('blocked or unavailable audio returns failure without rejecting notifications', async () => {
  const sound = createNotificationSound({ createContext: () => { throw new Error('Unavailable') } })
  assert.equal(await sound.enable(), false)
  assert.equal(await sound.play(), false)
  const { context } = audio()
  const blocked = createNotificationSound({ createContext: () => context })
  await blocked.enable()
  context.state = 'suspended'
  context.resume = async () => { throw new Error('Autoplay blocked') }
  assert.equal(await blocked.play(), false)
})
