import { useEffect, useRef } from 'react'

// Content is visible by default; an unavailable observer never hides information.
export default function useScrollReveal() {
  const root = useRef(null)
  useEffect(() => {
    if (!root.current || !('IntersectionObserver' in window)
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.classList.add('is-revealed')
        observer.unobserve(entry.target)
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -20px 0px' })
    root.current.querySelectorAll('[data-reveal]').forEach(element => observer.observe(element))
    return () => observer.disconnect()
  }, [])
  return root
}
