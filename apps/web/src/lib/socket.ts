import type { ReturnState } from '@heron/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';

export interface ReturnChangedEvent {
  id: number;
  state: ReturnState;
  version: number;
  by: number | null;
}
export interface StockChangedEvent {
  productId: number;
  stock: number;
}
export interface Viewer {
  userId: number;
  name: string;
}

interface ServerEvents {
  'return.changed': (e: ReturnChangedEvent) => void;
  'stock.changed': (e: StockChangedEvent) => void;
  'product.changed': (e: { productId: number }) => void;
  'org.changed': () => void;
  presence: (e: { returnId: number; viewers: Viewer[] }) => void;
}
interface ClientEvents {
  'return:view': (p: { returnId: number }, ack: (r: { ok: boolean }) => void) => void;
  'return:leave': (p: { returnId: number }) => void;
}

/**
 * One websocket per signed-in tab, to the same origin (the Vite proxy in development, nginx
 * in Docker), signed in by the session cookie. Websocket only: no sticky sessions needed.
 */
let socket: Socket<ServerEvents, ClientEvents> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function connectSocket() {
  if (socket) return socket;
  socket = io({ transports: ['websocket'], withCredentials: true });
  socket.on('connect', notify);
  socket.on('disconnect', notify);
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  notify();
}

export const getSocket = () => socket;

/** Whether live updates are flowing; pages fall back to polling when not. */
export function useSocketConnected(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => socket?.connected ?? false,
  );
}

/** Subscribes to a server event while the component is mounted. */
export function useSocketEvent<E extends keyof ServerEvents>(event: E, handler: ServerEvents[E]) {
  const connected = useSocketConnected();
  useEffect(() => {
    const s = socket;
    if (!s) return;
    s.on(event, handler as never);
    return () => {
      s.off(event, handler as never);
    };
  }, [event, handler, connected]);
}

/** Who else has this return open (one entry per person, the signed-in user excluded). */
export function usePresence(returnId: number, myUserId: number): Viewer[] {
  const connected = useSocketConnected();
  const [state, setState] = useState<{ returnId: number; viewers: Viewer[] }>({
    returnId,
    viewers: [],
  });
  useEffect(() => {
    const s = socket;
    if (!s || !connected) return;
    const onPresence = (e: { returnId: number; viewers: Viewer[] }) => {
      if (e.returnId === returnId) setState(e);
    };
    s.on('presence', onPresence);
    // Joining again after a reconnect puts us back on the list.
    s.emit('return:view', { returnId }, () => undefined);
    return () => {
      s.off('presence', onPresence);
      s.emit('return:leave', { returnId });
    };
  }, [returnId, connected]);
  const viewers = state.returnId === returnId && connected ? state.viewers : [];
  return viewers.filter((v) => v.userId !== myUserId);
}
