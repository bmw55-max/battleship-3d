// Free peer-to-peer multiplayer using PeerJS (WebRTC). The public PeerJS cloud
// server only introduces the two players; game data then flows directly between them.
const PREFIX = 'battleship3d-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function randomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export class Net {
  constructor() {
    this.peer = null;
    this.conn = null;
    this.isHost = false;
    this.onMessage = () => {};
    this.onClose = () => {};
  }

  host(onCode, onConnected, onError, attempt = 0) {
    this.destroy();
    this.isHost = true;
    const code = randomCode();
    const peer = (this.peer = new window.Peer(PREFIX + code));
    peer.on('open', () => onCode(code));
    peer.on('connection', (conn) => {
      if (this.conn) { conn.close(); return; }
      this._bind(conn, onConnected);
    });
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && attempt < 5) return this.host(onCode, onConnected, onError, attempt + 1);
      onError(err);
    });
  }

  join(code, onConnected, onError) {
    this.destroy();
    this.isHost = false;
    const peer = (this.peer = new window.Peer());
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true });
      this._bind(conn, onConnected);
    });
    peer.on('error', (err) => onError(err));
  }

  _bind(conn, onConnected) {
    this.conn = conn;
    conn.on('open', () => onConnected());
    conn.on('data', (d) => this.onMessage(d));
    conn.on('close', () => { if (this.conn === conn) { this.conn = null; this.onClose(); } });
    conn.on('error', () => {});
  }

  send(msg) { if (this.conn && this.conn.open) this.conn.send(msg); }

  destroy() {
    const peer = this.peer;
    this.conn = null;
    this.peer = null;
    if (peer) { try { peer.destroy(); } catch (_) {} }
  }
}
