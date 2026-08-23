// ws-lite.js
// A minimal, dependency-free WebSocket server implementation using only Node core
// modules (http, crypto, events). Written so this project needs no `npm install`
// step at all -- just `node server.js`. Supports text frames, ping/pong, and close,
// which is everything a browser WebSocket client needs for JSON messaging.

const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const OP = {
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
};

class WSConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = null;
    this.alive = true;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._onClose());
    socket.on('error', () => this._onClose());
  }

  _onData(chunk) {
    this._buffer = this._buffer.length ? Buffer.concat([this._buffer, chunk]) : chunk;
    // Try to parse as many complete frames as are available.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const parsed = this._tryParseFrame(this._buffer);
      if (!parsed) return;
      this._buffer = this._buffer.subarray(parsed.frameLength);
      this._handleFrame(parsed);
    }
  }

  _tryParseFrame(buf) {
    if (buf.length < 2) return null;
    const byte0 = buf[0];
    const byte1 = buf[1];
    const fin = (byte0 & 0x80) !== 0;
    const opcode = byte0 & 0x0f;
    const masked = (byte1 & 0x80) !== 0;
    let payloadLen = byte1 & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (buf.length < offset + 2) return null;
      payloadLen = buf.readUInt16BE(offset);
      offset += 2;
    } else if (payloadLen === 127) {
      if (buf.length < offset + 8) return null;
      const high = buf.readUInt32BE(offset);
      const low = buf.readUInt32BE(offset + 4);
      payloadLen = high * 2 ** 32 + low;
      offset += 8;
    }

    let maskKey = null;
    if (masked) {
      if (buf.length < offset + 4) return null;
      maskKey = buf.subarray(offset, offset + 4);
      offset += 4;
    }

    if (buf.length < offset + payloadLen) return null;

    let payload = buf.subarray(offset, offset + payloadLen);
    if (masked) {
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ maskKey[i % 4];
      }
      payload = unmasked;
    }

    return { fin, opcode, payload, frameLength: offset + payloadLen };
  }

  _handleFrame({ fin, opcode, payload }) {
    if (opcode === OP.CLOSE) {
      this._sendFrame(OP.CLOSE, Buffer.alloc(0));
      this.socket.end();
      return;
    }
    if (opcode === OP.PING) {
      this._sendFrame(OP.PONG, payload);
      return;
    }
    if (opcode === OP.PONG) {
      this.alive = true;
      return;
    }

    if (opcode === OP.TEXT || opcode === OP.BINARY) {
      if (fin) {
        this.emit('message', payload.toString('utf8'));
      } else {
        this._fragments = [payload];
        this._fragmentOpcode = opcode;
      }
      return;
    }

    if (opcode === OP.CONTINUATION) {
      this._fragments.push(payload);
      if (fin) {
        const full = Buffer.concat(this._fragments);
        this._fragments = [];
        this.emit('message', full.toString('utf8'));
      }
    }
  }

  _sendFrame(opcode, payload) {
    if (this.socket.destroyed) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeUInt32BE(Math.floor(len / 2 ** 32), 2);
      header.writeUInt32BE(len % 2 ** 32, 6);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (e) {
      // socket already gone; ignore
    }
  }

  send(data) {
    const payload = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
    this._sendFrame(OP.TEXT, payload);
  }

  ping() {
    this._sendFrame(OP.PING, Buffer.alloc(0));
  }

  close() {
    this._sendFrame(OP.CLOSE, Buffer.alloc(0));
    this.socket.end();
  }

  _onClose() {
    if (this._closed) return;
    this._closed = true;
    this.emit('close');
  }
}

class WSServer extends EventEmitter {
  constructor() {
    super();
  }

  handleUpgrade(req, socket) {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n');
    socket.write(headers);

    const conn = new WSConnection(socket);
    this.emit('connection', conn, req);
  }
}

module.exports = { WSServer };
