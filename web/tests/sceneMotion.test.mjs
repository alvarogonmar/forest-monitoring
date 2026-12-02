import assert from 'node:assert/strict'
import test from 'node:test'
import { sceneMotion } from '../src/utils/sceneMotion.js'

test('phone enters, becomes fully readable and leaves with scroll position', () => {
  const below = sceneMotion(800, 800, 800)
  const entering = sceneMotion(600, 800, 800)
  const centered = sceneMotion(0, 800, 800)
  const above = sceneMotion(-800, 800, 800)
  assert.equal(below.visibility, 0)
  assert.ok(entering.visibility > 0 && entering.visibility < 1)
  assert.equal(centered.visibility, 1)
  assert.equal(centered.y, 0)
  assert.equal(centered.scale, 1)
  assert.equal(above.visibility, 0)
  assert.ok(entering.y < below.y)
})

test('scrolling upward restores the same frames; alternate phones tilt the other way', () => {
  const positions = [900, 600, 300, 0, -300, -600, -900]
  const downward = positions.map(top => sceneMotion(top, 900, 800))
  const upward = [...positions].reverse().map(top => sceneMotion(top, 900, 800)).reverse()
  assert.deepEqual(upward, downward)
  for (const top of positions) {
    const normal = sceneMotion(top, 900, 800)
    const reverse = sceneMotion(top, 900, 800, true)
    assert.equal(reverse.tilt, -normal.tilt)
    assert.equal(reverse.visibility, normal.visibility)
    assert.equal(reverse.y, normal.y)
  }
})

test('motion stays bounded across mobile/desktop sizes and makes invalid geometry visible', () => {
  for (const viewport of [320, 844, 1080]) {
    for (const height of [700, 1200]) {
      for (let top = -2000; top <= 2000; top += 50) {
        const motion = sceneMotion(top, height, viewport)
        assert.ok(motion.visibility >= 0 && motion.visibility <= 1)
        assert.ok(motion.scale >= .94 && motion.scale <= 1)
        assert.ok(motion.y >= 0 && motion.y <= 54)
        assert.ok(Object.values(motion).every(Number.isFinite))
      }
    }
  }
  for (const values of [[0, 0, 0], [NaN, 800, 800], [0, 800, Infinity]]) {
    assert.equal(sceneMotion(...values).visibility, 1)
  }
})
