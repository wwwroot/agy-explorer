import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const HEARTBEAT_MS = 25_000
const MAX_CLIENT_FRAME_BYTES = 64 * 1024

export interface WsWatcherBinding {
  subscribe: (
    dir: string,
    listener: (ev: { seq: number; watching: boolean }) => void
  ) => { seq: number; watching: boolean; unsubscribe: () => void }
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.allocUnsafe(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.allocUnsafe(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

function writeWsText(socket: Duplex, payload: unknown): void {
  if (socket.destroyed || !socket.writable) return
  try {
    const buf = Buffer.from(JSON.stringify(payload), 'utf-8')
    socket.write(encodeWsFrame(0x1, buf))
  } catch {

  }
}

function writeWsControl(socket: Duplex, opcode: number, payload: Buffer = Buffer.alloc(0)): void {
  if (socket.destroyed || !socket.writable) return
  try {
    socket.write(encodeWsFrame(opcode, payload.subarray(0, 125)))
  } catch {

  }
}

export function rejectWsUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  if (socket.destroyed) return
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(reason)}\r\n\r\n${reason}`
    )
  } catch {}
  try {
    socket.destroy()
  } catch {}
}

export function createWsLiveServer(watcherServer: WsWatcherBinding): {
  handleUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer, targetDir: string) => void
  closeAll: () => void
  connectionCount: () => number
} {
  const activeSockets = new Set<Duplex>()

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, targetDir: string): void {
    const upgradeHeader = String(req.headers.upgrade || '').toLowerCase()
    const wsKey = req.headers['sec-websocket-key']
    if (upgradeHeader !== 'websocket' || typeof wsKey !== 'string' || !wsKey.trim()) {
      rejectWsUpgrade(socket, 400, 'Bad Request')
      return
    }

    const accept = createHash('sha1').update(`${wsKey.trim()}${WS_GUID}`).digest('base64')
    const handshake = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n')

    try {
      if ('setNoDelay' in socket && typeof (socket as { setNoDelay?: (v: boolean) => void }).setNoDelay === 'function') {
        ;(socket as { setNoDelay: (v: boolean) => void }).setNoDelay(true)
      }
      socket.write(handshake)
    } catch {
      try {
        socket.destroy()
      } catch {}
      return
    }

    activeSockets.add(socket)
    let closed = false
    let rxBuf: Buffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0)

    const sub = watcherServer.subscribe(targetDir, (ev) => {
      if (!closed) {
        writeWsText(socket, { type: 'change', seq: ev.seq, watching: ev.watching })
      }
    })

    const heartbeat = setInterval(() => {
      if (!closed) {
        writeWsControl(socket, 0x9)
      }
    }, HEARTBEAT_MS)
    heartbeat.unref()

    const cleanup = () => {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      sub.unsubscribe()
      activeSockets.delete(socket)
    }

    socket.on('close', cleanup)
    socket.on('end', cleanup)
    socket.on('error', () => {
      cleanup()
      try {
        socket.destroy()
      } catch {}
    })

    const processIncoming = () => {
      while (rxBuf.length >= 2 && !closed) {
        const b0 = rxBuf[0]!
        const b1 = rxBuf[1]!
        const opcode = b0 & 0x0f
        const masked = (b1 & 0x80) !== 0
        let payloadLen = b1 & 0x7f
        let offset = 2

        if (payloadLen === 126) {
          if (rxBuf.length < 4) return
          payloadLen = rxBuf.readUInt16BE(2)
          offset = 4
        } else if (payloadLen === 127) {
          if (rxBuf.length < 10) return
          const bigLen = rxBuf.readBigUInt64BE(2)
          if (bigLen > BigInt(MAX_CLIENT_FRAME_BYTES)) {
            writeWsControl(socket, 0x8)
            socket.end()
            cleanup()
            return
          }
          payloadLen = Number(bigLen)
          offset = 10
        }

        if (payloadLen > MAX_CLIENT_FRAME_BYTES) {
          writeWsControl(socket, 0x8)
          socket.end()
          cleanup()
          return
        }

        const maskBytes = masked ? 4 : 0
        if (rxBuf.length < offset + maskBytes + payloadLen) return

        let payload = rxBuf.subarray(offset + maskBytes, offset + maskBytes + payloadLen)
        if (masked) {
          const mask = rxBuf.subarray(offset, offset + 4)
          const unmasked = Buffer.allocUnsafe(payloadLen)
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i]! ^ mask[i & 3]!
          }
          payload = unmasked
        }
        rxBuf = rxBuf.subarray(offset + maskBytes + payloadLen)

        if (opcode === 0x8) {
          writeWsControl(socket, 0x8)
          socket.end()
          cleanup()
          return
        }
        if (opcode === 0x9) {
          writeWsControl(socket, 0xa, payload)
          continue
        }
        if (opcode === 0xa) {
          continue
        }
        if (opcode === 0x1) {
          try {
            const msg = JSON.parse(payload.toString('utf-8')) as { type?: string; ts?: number }
            if (msg?.type === 'ping') {
              writeWsText(socket, { type: 'pong', ts: msg.ts ?? Date.now() })
            }
          } catch {
            // Ignore malformed client messages.
          }
        }
      }
    }

    socket.on('data', (chunk: Buffer) => {
      if (closed) return
      rxBuf = rxBuf.length > 0 ? Buffer.concat([rxBuf, chunk]) : chunk
      if (rxBuf.length > MAX_CLIENT_FRAME_BYTES * 2) {
        writeWsControl(socket, 0x8)
        socket.end()
        cleanup()
        return
      }
      processIncoming()
    })

    // Deliver initial ready payload immediately so the client confirms live sync.
    writeWsText(socket, { type: 'ready', seq: sub.seq, watching: sub.watching })
    if (rxBuf.length > 0) {
      processIncoming()
    }
  }

  function closeAll(): void {
    for (const socket of Array.from(activeSockets)) {
      try {
        writeWsControl(socket, 0x8)
        socket.destroy()
      } catch {}
    }
    activeSockets.clear()
  }

  return {
    handleUpgrade,
    closeAll,
    connectionCount: () => activeSockets.size,
  }
}
