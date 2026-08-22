// ws-min.js — 极简 WebSocket 实现（RFC 6455 服务端）
// 只做两件事：握手 + 帧编解码。不依赖任何外部库。
// 由 src/ws/hub.js 在 http.Server 的 'upgrade' 事件里调用 new WS(socket, req)。
// 这是平台通用件，通常不需要改；要改先想清楚是不是业务该待在 hub.js 里。

'use strict';

const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** 计算 Sec-WebSocket-Accept */
function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

// 操作码
const OP_CONT = 0x0;
const OP_TEXT = 0x1;
const OP_BIN = 0x2;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xA;

/**
 * 解析一个完整帧。返回 { fin, opcode, payload, consumed }；缓冲不足时返回 null。
 */
function parseFrame(buf) {
  if (buf.length < 2) return null;
  const b0 = buf[0];
  const b1 = buf[1];
  const fin = (b0 & 0x80) !== 0;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;
  let offset = 2;

  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }

  let maskKey = null;
  if (masked) {
    if (buf.length < offset + 4) return null;
    maskKey = buf.slice(offset, offset + 4);
    offset += 4;
  }

  if (buf.length < offset + len) return null;
  let payload = buf.slice(offset, offset + len);
  if (masked) {
    const out = Buffer.allocUnsafe(payload.length);
    for (let i = 0; i < payload.length; i++) {
      out[i] = payload[i] ^ maskKey[i % 4];
    }
    payload = out;
  }
  return { fin, opcode, payload, consumed: offset + len };
}

/**
 * 包装一个已 upgrade 的 socket，完成握手并提供收发接口。
 * 事件：onmessage(payload:Buffer|string, isBinary:boolean)、onclose()
 */
class WS {
  constructor(socket, req) {
    this.socket = socket;
    this.alive = true;
    this._buf = Buffer.alloc(0);
    this._frag = null; // 分片累积 { opcode, payload }

    const key = req.headers['sec-websocket-key'];
    const accept = acceptKey(key);
    const head =
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n';
    socket.write(head);

    socket.on('data', (d) => this._onData(d));
    socket.on('close', () => this._handleClose());
    socket.on('error', () => this._handleClose());
  }

  _handleClose() {
    if (!this.alive) return;
    this.alive = false;
    if (this.onclose) this.onclose();
  }

  _onData(d) {
    this._buf = Buffer.concat([this._buf, d]);
    for (;;) {
      const frame = parseFrame(this._buf);
      if (!frame) break;
      this._buf = this._buf.slice(frame.consumed);
      this._handleFrame(frame);
      if (!this.alive) break;
    }
  }

  _handleFrame(frame) {
    switch (frame.opcode) {
      case OP_CLOSE:
        this.close();
        return;
      case OP_PING:
        this._send(OP_PONG, frame.payload);
        return;
      case OP_PONG:
        return;
      default:
        break;
    }
    // 数据帧：文本 / 二进制 / 续帧
    if (frame.opcode === OP_CONT) {
      if (!this._frag) return;
      this._frag.payload = Buffer.concat([this._frag.payload, frame.payload]);
      if (frame.fin) {
        this._emit(this._frag);
        this._frag = null;
      }
    } else {
      if (frame.fin) {
        this._emit({ opcode: frame.opcode, payload: frame.payload });
      } else {
        this._frag = { opcode: frame.opcode, payload: frame.payload };
      }
    }
  }

  _emit(msg) {
    if (msg.opcode === OP_TEXT) {
      if (this.onmessage) this.onmessage(msg.payload.toString('utf8'), false);
    } else if (msg.opcode === OP_BIN) {
      if (this.onmessage) this.onmessage(msg.payload, true);
    }
  }

  sendText(str) {
    this._send(OP_TEXT, Buffer.from(str, 'utf8'));
  }

  sendBinary(buf) {
    this._send(OP_BIN, Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
  }

  /** 发送 JSON 文本帧 */
  send(obj) {
    this.sendText(JSON.stringify(obj));
  }

  _send(opcode, payload) {
    if (!this.alive) return;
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
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  close(code) {
    if (!this.alive) return;
    try {
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code || 1000, 0);
      this._send(OP_CLOSE, payload);
    } catch (e) {
      /* ignore */
    }
    this._handleClose();
    this.socket.destroy();
  }
}

module.exports = { WS, acceptKey, parseFrame };
