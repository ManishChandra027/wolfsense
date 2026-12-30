import { createContext, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import { restoreSession } from '../features/auth/sessionCoordinator.js';

export const MonitorLive = createContext({ live: false });

// Owned by the verified dashboard layout, independent of the active page.
export function useMonitorLive(userId) {
  const [connected, setConnected] = useState(null);
  const channel = useMemo(() => ({ userId, listeners: new Set() }), [userId]);

  useEffect(() => {
    if (!channel.userId) return;
    const socket = io({
      path: '/api/v1/live', transports: ['websocket'], autoConnect: false,
      forceNew: true, reconnectionDelayMax: 30000,
    });
    let stopped = false;
    let retry;
    let missed = false;
    let delay = 3000;
    function notify(id) {
      for (const listener of channel.listeners) listener(id);
    }
    function connect() {
      delay = 3000;
      setConnected(channel);
      if (missed) {
        void restoreSession();
        notify();
      }
      missed = false;
    }
    function renew() {
      // Socket.IO retries transport failures itself. A namespace rejection or
      // server disconnect needs a fresh cookie via the existing REST flow.
      clearTimeout(retry);
      retry = setTimeout(async () => {
        const user = await restoreSession();
        if (stopped) return;
        if (user?.id === channel.userId && user.isEmailVerified) socket.connect();
        else if (!user) renew();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    }
    function offline() {
      setConnected(null);
      missed = true;
      if (!socket.active && !stopped) renew();
    }
    function update(event) {
      if (event?.monitorId === null) {
        void restoreSession();
        notify();
      } else if (typeof event?.monitorId === 'string') notify(event.monitorId);
    }
    socket.on('connect', connect);
    socket.on('disconnect', offline);
    socket.on('connect_error', offline);
    socket.on('monitor:updated', update);
    socket.connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.off('connect', connect);
      socket.off('disconnect', offline);
      socket.off('connect_error', offline);
      socket.off('monitor:updated', update);
      socket.disconnect();
    };
  }, [channel]);

  return { live: connected === channel, listeners: channel.listeners };
}
