import cookieParser from 'cookie-parser';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { findActiveSession } from '../repositories/auth-session.repository.js';
import { accessCookie } from '../utils/authCookies.js';
import { verifyAccessToken } from '../utils/token.js';

const maxConnections = 128;
const maxPerOwner = 8;
let io;
const room = (userId) => 'owner:' + userId;

export function startMonitorLive(server) {
  const sockets = new Server(server, {
    path: '/api/v1/live',
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: 4096,
    connectTimeout: 10000,
    allowRequest: (req, done) => done(null, sockets.engine.clientsCount < maxConnections &&
      env.AUTH_TRUSTED_ORIGINS.includes(req.headers.origin)),
  });
  io = sockets;
  sockets.engine.use(cookieParser());
  sockets.use(async (socket, next) => {
    try {
      const { userId, sessionId, expiresAt } = verifyAccessToken(socket.request.cookies[accessCookie.name]);
      const user = await findActiveSession(sessionId, userId);
      const count = socket.nsp.adapter.rooms.get(room(userId))?.size ?? 0;
      if (io === sockets && user?.isEmailVerified && expiresAt > Date.now() && count < maxPerOwner) {
        socket.data = { userId, sessionId, expiresAt };
        return next();
      }
    } catch {
      // Never expose token or database errors to clients.
    }
    next(new Error('Session unavailable'));
  });
  sockets.on('connection', (socket) => {
    const { userId, expiresAt } = socket.data;
    socket.join(room(userId));
    const timer = setTimeout(() => socket.disconnect(true), expiresAt - Date.now());
    socket.once('disconnect', () => clearTimeout(timer));
  });
}

export function monitorUpdated(userId, monitorId) {
  if (!io) return;
  const namespace = io.of('/');
  const members = namespace.adapter.rooms.get(room(userId));
  if (!members) return;

  // An open tab may have been signed out elsewhere. Recheck each distinct session
  // once per update and only send to the sockets present before the lookup.
  const sessions = new Map();
  for (const id of members) {
    const socket = namespace.sockets.get(id);
    const { sessionId, expiresAt } = socket.data;
    if (!sessions.has(sessionId)) sessions.set(sessionId, findActiveSession(sessionId, userId));
    sessions.get(sessionId).then((user) => {
      if (!socket.connected) return;
      if (!user?.isEmailVerified || Date.now() >= expiresAt) return socket.disconnect(true);
      // A null ID invalidates the whole account on suspension or reactivation.
      if (user.isSuspended && monitorId !== null) return;
      socket.emit('monitor:updated', { monitorId });
    }).catch(() => socket.disconnect(true));
  }
}

export function monitoringSettingChanged() {
  // The existing account invalidation asks connected dashboards to refresh /me.
  io?.emit('monitor:updated', { monitorId: null });
}

export async function stopMonitorLive() {
  const sockets = io;
  io = undefined;
  // Socket.IO also closes its attached HTTP listener.
  await sockets?.close();
}
