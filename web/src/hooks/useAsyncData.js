import { useEffect, useRef, useState } from 'react'

// The loader must be a stable service function, defined outside a component.
export default function useAsyncData(loader, { refreshInterval = 0 } = {}) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState({ status: 'loading', data: null, error: null })
  const currentRequest = useRef(null)

  useEffect(() => {
    let disposed = false
    let pending = false
    let timer
    let authorizationFailed = false
    const polling = refreshInterval > 0

    async function load() {
      if (disposed || pending || authorizationFailed || (polling && document.hidden)) return
      clearTimeout(timer)
      pending = true
      const controller = new AbortController()
      currentRequest.current = controller
      try {
        const data = await loader({ signal: controller.signal })
        if (!disposed && !controller.signal.aborted) {
          setState({ status: 'success', data, error: null, updatedAt: new Date() })
        }
      } catch (error) {
        authorizationFailed = [401, 403].includes(error.status)
        if (!disposed && !controller.signal.aborted) {
          setState(previous => polling && previous.data !== null && !authorizationFailed
            ? { ...previous, error }
            : { status: 'error', data: null, error })
        }
      } finally {
        pending = false
        if (!disposed && polling && !authorizationFailed && !document.hidden) {
          // Wait after completion: slow requests never overlap.
          timer = setTimeout(load, refreshInterval)
        }
      }
    }

    function onVisibilityChange() {
      clearTimeout(timer)
      if (!document.hidden) load()
    }

    load()
    if (polling) document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      disposed = true
      clearTimeout(timer)
      currentRequest.current?.abort()
      if (polling) document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [loader, revision, refreshInterval])

  function reload() {
    currentRequest.current?.abort()
    setState({ status: 'loading', data: null, error: null })
    setRevision(value => value + 1)
  }

  function refresh() {
    currentRequest.current?.abort()
    setRevision(value => value + 1)
  }

  function updateData(updater) {
    // Cancel older reads before applying a confirmed write, then reconcile with the server.
    currentRequest.current?.abort()
    setState(previous => previous.data === null ? previous
      : { ...previous, data: updater(previous.data), error: null })
    setRevision(value => value + 1)
  }

  return { ...state, reload, refresh, updateData }
}
