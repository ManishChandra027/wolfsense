import { addAbortListener } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import { isIP, SocketAddress } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { monitorPolicy } from '../config/monitor.js';
import { isPublicMonitorAddress } from './monitorUrl.js';

const localErrors = new Set([
  'EACCES', 'EADDRINUSE', 'EADDRNOTAVAIL', 'EMFILE', 'ENFILE', 'ENOBUFS',
  'ENOMEM', 'ENETDOWN', 'EPERM', 'ERR_MONITOR_LOOKUP',
]);

function transportFailure({ code }, secure) {
  if (localErrors.has(code)) return 'INTERNAL_CHECK_ERROR';
  if (code === 'HPE_HEADER_OVERFLOW') return 'RESPONSE_HEADERS_TOO_LARGE';
  if (code?.startsWith('HPE_')) return 'INVALID_HTTP_RESPONSE';
  if (secure && /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|SELF_SIGNED_|DEPTH_ZERO_)/.test(code)) {
    return 'TLS_ERROR';
  }
  if (code === 'ETIMEDOUT') return 'CONNECTION_TIMEOUT';
  return 'CONNECTION_FAILED';
}

function rejectLookup(_host, _options, callback) {
  callback(Object.assign(new Error('Numeric monitor destination required'), { code: 'ERR_MONITOR_LOOKUP' }));
}

function matchesPeer(socket, destination) {
  if (socket.remoteFamily !== (destination.family === 'ipv4' ? 'IPv4' : 'IPv6') ||
      socket.remotePort !== destination.port) return false;
  try {
    const peer = new SocketAddress({ address: socket.remoteAddress, family: destination.family });
    return peer.address === destination.address;
  } catch {
    return false;
  }
}

export async function requestMonitorHeaders(url, { address, family }, signal) {
  const { method, userAgent, maxHeaderSize, connectionTimeoutMs } = monitorPolicy.healthCheck;
  const port = monitorPolicy.ports[url.protocol];
  if (!port || (url.port && url.port !== port) || isIP(address) !== family ||
      !isPublicMonitorAddress(address)) {
    return { failureCode: 'TARGET_NOT_ALLOWED' };
  }
  if (signal.aborted) return { failureCode: 'CHECK_CANCELLED' };

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const secure = url.protocol === 'https:';
  const destination = new SocketAddress({ address, family: family === 4 ? 'ipv4' : 'ipv6', port: Number(port) });
  const options = {
    hostname: address,
    port: destination.port,
    family,
    autoSelectFamily: false,
    lookup: rejectLookup,
    agent: false,
    method,
    path: url.pathname + url.search,
    headers: { Host: url.host, 'User-Agent': userAgent, Connection: 'close' },
    maxHeaderSize,
    insecureHTTPParser: false,
  };
  if (secure) {
    options.rejectUnauthorized = true;
    options.servername = isIP(hostname) ? '' : hostname;
    options.checkServerIdentity = (_name, certificate) => checkServerIdentity(hostname, certificate);
  }

  const connectionStartedAt = performance.now();
  const request = (secure ? https : http).request(options);
  return new Promise((resolve) => {
    let socket;
    let socketClosed = false;
    let requestClosed = false;
    let result;

    function resolveAfterClose() {
      if (!result || !requestClosed || (socket && !socketClosed)) return;
      socket?.removeListener('connect', verifyPeer);
      socket?.removeListener('secureConnect', connected);
      resolve(result);
    }

    function finish(outcome) {
      if (result) return;
      result = { ...outcome, observedAt: performance.now() };
      clearTimeout(connectionTimer);
      abortListener[Symbol.dispose]();
      request.destroy();
      socket?.destroy();
      resolveAfterClose();
    }

    function connected() {
      clearTimeout(connectionTimer);
      if (performance.now() - connectionStartedAt >= connectionTimeoutMs) {
        finish({ failureCode: 'CONNECTION_TIMEOUT' });
      }
    }

    function verifyPeer() {
      if (!matchesPeer(socket, destination)) finish({ failureCode: 'TARGET_NOT_ALLOWED' });
      else if (!secure) connected();
    }

    const connectionTimer = setTimeout(() => finish({ failureCode: 'CONNECTION_TIMEOUT' }), connectionTimeoutMs);
    const abortListener = addAbortListener(signal, () => finish({ failureCode: 'CHECK_CANCELLED' }));

    request.once('socket', (assignedSocket) => {
      socket = assignedSocket;
      socket.once('close', () => {
        socketClosed = true;
        resolveAfterClose();
      });
      socket.once('connect', verifyPeer);
      if (secure) socket.once('secureConnect', connected);
      if (result) socket.destroy();
    });
    request.once('response', (response) => {
      // Destroying an incomplete response can emit an error after the result is decided.
      response.on('error', () => {});
      const { statusCode } = response;
      if (statusCode >= 200 && statusCode <= 599) finish({ statusCode });
      else finish({ failureCode: 'INVALID_HTTP_RESPONSE' });
      response.destroy();
    });
    request.once('upgrade', (_response, upgradedSocket) => {
      upgradedSocket.on('error', () => {});
      finish({ failureCode: 'INVALID_HTTP_RESPONSE' });
      upgradedSocket.destroy();
    });
    request.on('error', (error) => finish({ failureCode: transportFailure(error, secure) }));
    request.once('close', () => {
      requestClosed = true;
      if (result) resolveAfterClose();
      else finish({ failureCode: 'CONNECTION_FAILED' });
    });
    request.end();
  });
}
