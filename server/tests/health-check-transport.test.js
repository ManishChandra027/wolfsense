import dns from 'node:dns';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { afterEach, expect, it, vi } from 'vitest';
import { monitorPolicy } from '../src/config/monitor.js';
import { checkMonitorTarget } from '../src/services/health-check.service.js';
import { requestMonitorHeaders } from '../src/utils/monitorHttp.js';

// The engine's production resolver and classifier reject loopback. Only transport
// fixtures in this file substitute approved local peers for isolated listeners.
vi.mock('../src/utils/monitorUrl.js', async (importOriginal) => ({
  ...await importOriginal(),
  isPublicMonitorAddress: (address) => ['127.0.0.1', '::1', '0:0:0:0:0:0:0:1'].includes(address),
  resolveMonitorAddresses: async () => [{ address: '127.0.0.1', family: 4 }],
}));

const host = '127.0.0.1';
const peer = { address: host, family: 4 };
const fixture = JSON.parse(readFileSync(new URL('./fixtures/health-check/tls.json', import.meta.url), 'utf8'));
const tlsOptions = { key: fixture.key, cert: fixture.cert };
const servers = [];
const ports = { ...monitorPolicy.ports };
const deadlines = { ...monitorPolicy.healthCheck };
const defaultCAs = tls.getCACertificates('default');

async function listen(server, protocol, address = host) {
  const sockets = new Set();
  servers.push({ server, sockets });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => {}); // Expected when a client closes during a fixture write.
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, address);
  await once(server, 'listening');
  const port = server.address().port;
  monitorPolicy.ports[protocol] = String(port);
  return port;
}

function request(url, candidate = peer, signal = new AbortController().signal) {
  return requestMonitorHeaders(new URL(url), candidate, signal);
}

afterEach(async () => {
  for (const { server, sockets } of servers.splice(0)) {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
  Object.assign(monitorPolicy.ports, ports);
  Object.assign(monitorPolicy.healthCheck, deadlines);
  tls.setDefaultCACertificates(defaultCAs);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('pins real TCP connections, preserves Host and path, and closes without collecting an unfinished body', async () => {
  const requests = [];
  const closed = [];
  const socketPeers = [];
  const server = http.createServer((incoming, response) => {
    requests.push({ headers: incoming.headers, method: incoming.method, path: incoming.url });
    closed.push(once(incoming.socket, 'close'));
    socketPeers.push(incoming.socket.localAddress);
    response.writeHead(200, { 'Content-Encoding': 'gzip' });
    response.write('fixture body intentionally left open');
  });
  const port = await listen(server, 'http:');
  const lookup = vi.spyOn(dns, 'lookup').mockImplementation(() => { throw new Error('Unexpected DNS lookup'); });
  const globalAgent = vi.spyOn(http.globalAgent, 'addRequest').mockImplementation(() => {
    throw new Error('Unexpected use of global agent');
  });
  const url = 'http://monitor.example.test:' + port + '/a%2fb?key=secret&key=two';
  for (let count = 0; count < 2; count += 1) {
    expect(await request(url)).toEqual({ statusCode: 200, observedAt: expect.any(Number) });
  }
  await Promise.all(closed);
  expect(socketPeers).toEqual([host, host]);
  expect(lookup).not.toHaveBeenCalled();
  expect(globalAgent).not.toHaveBeenCalled();
  expect(requests).toEqual([0, 1].map(() => ({
    method: 'GET',
    path: '/a%2fb?key=secret&key=two',
    headers: {
      host: 'monitor.example.test:' + port,
      'user-agent': monitorPolicy.healthCheck.userAgent,
      connection: 'close',
    },
  })));
});

it('rejects a prohibited candidate or mismatched address family before creating any socket', async () => {
  const nativeRequest = vi.spyOn(http, 'request');
  await expect(request('http://monitor.example.test/', { address: '10.0.0.1', family: 4 }))
    .resolves.toEqual({ failureCode: 'TARGET_NOT_ALLOWED' });
  await expect(request('http://monitor.example.test/', { address: host, family: 6 }))
    .resolves.toEqual({ failureCode: 'TARGET_NOT_ALLOWED' });
  expect(nativeRequest).not.toHaveBeenCalled();
});

it('connects over IPv6 and sends a bracketed literal Host header', async () => {
  const incomingHost = vi.fn();
  const server = http.createServer((incoming, response) => {
    incomingHost(incoming.headers.host);
    response.writeHead(204).end();
  });
  const port = await listen(server, 'http:', '::1');
  const authority = '[::1]:' + port;
  expect(await request('http://' + authority + '/', { address: '0:0:0:0:0:0:0:1', family: 6 }))
    .toMatchObject({ statusCode: 204 });
  expect(incomingHost).toHaveBeenCalledExactlyOnceWith(authority);
});

it('ignores interim responses and refuses redirects without contacting their destination', async () => {
  const redirectHits = vi.fn();
  const sink = http.createServer((_incoming, response) => { redirectHits(); response.end(); });
  const sinkPort = await listen(sink, 'http:');
  const server = http.createServer((_incoming, response) => {
    response.writeContinue();
    response.writeEarlyHints({ link: '</style.css>; rel=preload; as=style' });
    response.writeHead(302, { Location: 'http://' + host + ':' + sinkPort + '/secret' }).end();
  });
  const port = await listen(server, 'http:');
  const result = await checkMonitorTarget('http://monitor.example.com:' + port + '/');
  expect(result).toMatchObject({ outcome: 'DOWN', statusCode: 302, failureCode: 'REDIRECT_NOT_FOLLOWED' });
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(redirectHits).not.toHaveBeenCalled();
});

it.each([
  ['upgrade', 'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: fixture\r\n\r\n', 'INVALID_HTTP_RESPONSE'],
  ['malformed status', 'not an HTTP response\r\n\r\n', 'INVALID_HTTP_RESPONSE'],
  ['oversized headers', 'HTTP/1.1 200 OK\r\nX-Large: ' + 'x'.repeat(16_384) + '\r\n\r\n', 'RESPONSE_HEADERS_TOO_LARGE'],
])('rejects %s', async (_scenario, raw, failureCode) => {
  const server = net.createServer((socket) => socket.once('data', () => socket.write(raw)));
  const port = await listen(server, 'http:');
  const result = await request('http://monitor.example.test:' + port + '/');
  expect(result).toEqual({ failureCode, observedAt: expect.any(Number) });
});

it('enforces a hard total deadline on a peer that keeps sending incomplete headers', async () => {
  monitorPolicy.healthCheck.totalTimeoutMs = 250;
  const connected = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const server = net.createServer((socket) => {
    socket.once('data', () => {
      connected.resolve();
      socket.write('HTTP/1.1 200 OK\r\nX-Incomplete: ');
      const timer = setInterval(() => socket.write('x'), 10);
      socket.once('close', () => {
        clearInterval(timer);
        disconnected.resolve();
      });
    });
  });
  const port = await listen(server, 'http:');
  const check = checkMonitorTarget('http://monitor.example.com:' + port + '/');
  await connected.promise;
  expect(await check).toMatchObject({ outcome: 'DOWN', failureCode: 'TIMEOUT', statusCode: null, responseTimeMs: null });
  await disconnected.promise;
});

it('closes an outstanding real request on cancellation', async () => {
  const accepted = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const server = http.createServer((incoming) => {
    incoming.socket.once('close', disconnected.resolve);
    accepted.resolve();
  });
  const port = await listen(server, 'http:');
  const controller = new AbortController();
  const check = checkMonitorTarget('http://monitor.example.com:' + port + '/', { signal: controller.signal });
  await accepted.promise;
  controller.abort(new Error('private reason'));
  expect(await check).toMatchObject({ outcome: 'UNKNOWN', failureCode: 'CHECK_CANCELLED' });
  await disconnected.promise;
});

it('times out a real TCP connection stalled during TLS and closes its socket', async () => {
  monitorPolicy.healthCheck.connectionTimeoutMs = 100;
  const closed = Promise.withResolvers();
  const server = net.createServer((socket) => {
    socket.resume();
    socket.once('close', closed.resolve);
  });
  const port = await listen(server, 'https:');
  expect(await request('https://monitor.example.test:' + port + '/')).toMatchObject({ failureCode: 'CONNECTION_TIMEOUT' });
  await closed.promise;
});

it('destroys an HTTP request whose socket never connects and waits for both close events', async () => {
  vi.useFakeTimers();
  const nativeRequest = new EventEmitter();
  const socket = new EventEmitter();
  nativeRequest.end = () => nativeRequest.emit('socket', socket);
  nativeRequest.destroy = vi.fn();
  socket.destroy = vi.fn();
  vi.spyOn(http, 'request').mockReturnValue(nativeRequest);
  const settled = vi.fn();
  const check = request('http://monitor.example.test/').then(settled);
  await vi.advanceTimersByTimeAsync(monitorPolicy.healthCheck.connectionTimeoutMs - 1);
  expect(socket.destroy).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(nativeRequest.destroy).toHaveBeenCalledOnce();
  expect(socket.destroy).toHaveBeenCalledOnce();
  nativeRequest.emit('close');
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  socket.emit('close');
  await check;
  expect(settled).toHaveBeenCalledExactlyOnceWith({
    failureCode: 'CONNECTION_TIMEOUT', observedAt: expect.any(Number),
  });
});

it('verifies the real TLS chain and DNS identity, with SNI only for DNS names', async () => {
  const seenRequests = vi.fn();
  const server = https.createServer(tlsOptions, (incoming, response) => {
    seenRequests(incoming.socket.servername, incoming.headers.host);
    response.writeHead(204).end();
  });
  const port = await listen(server, 'https:');
  const dnsHost = 'monitor.example.test:' + port;
  const literalHost = host + ':' + port;

  expect(await request('https://' + dnsHost + '/')).toMatchObject({ failureCode: 'TLS_ERROR' });
  tls.setDefaultCACertificates([...defaultCAs, fixture.ca]);
  expect(await request('https://' + dnsHost + '/')).toMatchObject({ statusCode: 204 });
  expect(await request('https://wrong.example.test:' + port + '/')).toMatchObject({ failureCode: 'TLS_ERROR' });
  expect(await request('https://127.0.0.2:' + port + '/')).toMatchObject({ failureCode: 'TLS_ERROR' });
  expect(await request('https://' + literalHost + '/')).toMatchObject({ statusCode: 204 });
  expect(seenRequests.mock.calls).toEqual([['monitor.example.test', dnsHost], [false, literalHost]]);
});

it('rejects a real expired leaf signed by a trusted test CA', async () => {
  const handler = vi.fn();
  const server = https.createServer({ key: fixture.key, cert: fixture.expiredCert }, handler);
  const port = await listen(server, 'https:');
  tls.setDefaultCACertificates([...defaultCAs, fixture.ca]);
  expect(await request('https://monitor.example.test:' + port + '/')).toMatchObject({ failureCode: 'TLS_ERROR' });
  expect(handler).not.toHaveBeenCalled();
});
