import { io, Socket } from 'socket.io-client';
import { API_URL, getSession } from './api';

let socket: Socket | null = null;

export async function connectShopSocket(shopId: string, onEvent: (eventName: string, eventId?: string) => void) {
  const session = await getSession();
  if (!session) return () => {};
  if (!socket) {
    socket = io(API_URL, { auth: { token: session.accessToken }, transports: ['websocket'], reconnection: true });
  }
  const events = ['order.created', 'order.updated', 'order.revised', 'order.status', 'kitchen.ready', 'payment.requested', 'payment.confirmed', 'task.updated', 'notification.created', 'table.updated'];
  const handlers = events.map((eventName) => {
    const handler = (payload: { eventId?: string }) => onEvent(eventName, payload?.eventId);
    socket!.on(eventName, handler);
    return [eventName, handler] as const;
  });
  socket.emit('shop.subscribe', { shopId }, (reply: { ok?: boolean }) => {
    if (!reply?.ok) onEvent('shop:revoked');
  });
  return () => {
    handlers.forEach(([eventName, handler]) => socket!.off(eventName, handler));
  };
}

export function disconnectShopSocket() {
  socket?.disconnect();
  socket = null;
}
