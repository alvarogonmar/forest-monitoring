const clamp = value => Math.max(0, Math.min(1, value))

// Pure position mapping: scrolling back to the same place restores the same frame.
export function sceneMotion(top, height, viewportHeight, reverse = false) {
  if (![top, height, viewportHeight].every(Number.isFinite) || height <= 0 || viewportHeight <= 0) {
    return { visibility: 1, y: 0, scale: 1, tilt: 0 }
  }
  const progress = (viewportHeight - top) / (viewportHeight + height)
  const ramp = clamp(Math.min(progress / .25, (1 - progress) / .25))
  const visibility = ramp * ramp * (3 - 2 * ramp)
  return {
    visibility, y: (1 - visibility) * 54,
    scale: .94 + visibility * .06,
    tilt: (reverse ? 1 : -1) * (3 + (1 - visibility) * 8),
  }
}
