import { useEffect, useState } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { io } from 'socket.io-client'
import { getApiUrl } from './apiClient'

type Connection = 'connecting' | 'connected' | 'offline'
type LiveEvent = { name: string; eventId?: string; shopId: string }

export function useShopRealtime(userId: string, shopId: string, queryClient: QueryClient) {
  const [state, setState] = useState<{ shopId: string; status: Connection; event?: LiveEvent }>({
    shopId: '', status: 'offline',
  })

  useEffect(() => {
    if (!userId || !shopId) return

    const socket = io(import.meta.env.VITE_SOCKET_URL || getApiUrl() || window.location.origin, {
      autoConnect: false,
      withCredentials: true,
      forceNew: true,
    })
    const recentEvents = new Set<string>()
    let active = true
    let subscribed = false

    function invalidate() {
      return queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[1] === shopId || ['admin-dashboard', 'admin-analytics', 'admin-live-health'].includes(String(queryKey[0])),
      })
    }

    const update = (status: Connection, event?: LiveEvent) => {
      if (active) setState({ shopId, status, event })
    }

    socket.on('connect', () => {
      update('connecting')
      socket.timeout(5_000).emit('shop.subscribe', { shopId }, (error: Error | null, result?: { ok: boolean }) => {
        if (!active || !socket.connected) return
        subscribed = !error && result?.ok === true
        update(subscribed ? 'connected' : 'offline')
        if (subscribed) void invalidate()
      })
    })

    socket.onAny((name: string, payload?: { eventId?: string; shopId?: string }) => {
      if (!subscribed || payload?.shopId !== shopId) return
      const eventId = payload.eventId
      if (eventId && recentEvents.has(eventId)) return
      if (eventId) {
        recentEvents.add(eventId)
        if (recentEvents.size > 500) recentEvents.delete(recentEvents.values().next().value!)
      }
      update('connected', { name, shopId, eventId })
      void invalidate()
    })

    socket.on('shop:revoked', () => { subscribed = false; update('offline'); void invalidate() })
    socket.on('auth:revoked', () => window.dispatchEvent(new CustomEvent('restaurant:unauthorized')))
    socket.on('disconnect', () => { subscribed = false; update('offline') })
    socket.on('connect_error', () => update('offline'))
    socket.io.on('reconnect_attempt', () => update('connecting'))

    update('connecting')
    socket.connect()

    return () => {
      active = false
      socket.disconnect()
    }
  }, [shopId, userId, queryClient])

  return userId && state.shopId === shopId ? state : { status: shopId ? 'connecting' as const : 'offline' as const, event: undefined }
}
