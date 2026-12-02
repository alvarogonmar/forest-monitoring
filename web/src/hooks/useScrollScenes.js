import { useLayoutEffect, useRef } from 'react'
import { sceneMotion } from '../utils/sceneMotion.js'

export default function useScrollScenes() {
  const root = useRef(null)
  useLayoutEffect(() => {
    const page = root.current
    const header = page?.previousElementSibling
    const scenes = [...(root.current?.querySelectorAll('[data-scroll-scene]') ?? [])]
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let headerHeight = -1
    function update() {
      cancelAnimationFrame(frame)
      frame = 0
      const measuredHeaderHeight = header?.getBoundingClientRect().height ?? 0
      if (headerHeight !== measuredHeaderHeight) {
        headerHeight = measuredHeaderHeight
        page?.style.setProperty('--public-header-height', `${headerHeight}px`)
      }
      const viewport = window.innerHeight
      for (const scene of scenes) {
        const bounds = scene.getBoundingClientRect()
        const motion = reduced.matches ? { visibility: 1, y: 0, scale: 1, tilt: 0 }
          : sceneMotion(bounds.top, bounds.height, viewport, scene.dataset.reverse === 'true')
        scene.style.setProperty('--scene-visibility', motion.visibility.toFixed(4))
        scene.style.setProperty('--phone-y', `${motion.y.toFixed(2)}px`)
        scene.style.setProperty('--phone-scale', motion.scale.toFixed(4))
        scene.style.setProperty('--phone-tilt', `${motion.tilt.toFixed(2)}deg`)
        scene.style.setProperty('--copy-y', `${(motion.y * .4).toFixed(2)}px`)
      }
    }
    function schedule() {
      if (!frame && !reduced.matches) frame = requestAnimationFrame(update)
    }
    function resized() {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const headerObserver = header && 'ResizeObserver' in window ? new ResizeObserver(resized) : null
    if (headerObserver) headerObserver.observe(header)
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', resized)
    reduced.addEventListener('change', update)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', resized)
      headerObserver?.disconnect()
      reduced.removeEventListener('change', update)
    }
  }, [])
  return root
}
