import { EventEmitter } from 'node:events';
import { rm } from 'node:fs/promises';
import pino from 'pino';
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';

/**
 * Pembungkus Baileys (WhatsApp Web multi-device, unofficial).
 * Emit event: qr, connected, disconnected, loggedOut,
 * message, messageUpdate, receipt, chats, contacts, call.
 */
export class WhatsAppBridge extends EventEmitter {
  constructor({ authDir, logLevel = 'info' }) {
    super();
    this.authDir = authDir;
    this.logger = pino({ level: logLevel === 'debug' ? 'debug' : 'silent' });
    this.sock = null;
    this.connected = false;
    this.me = null;
    this.connecting = false;
    this.reconnectDelayMs = 2_000;
    this.intentionalClose = false;
    // ID pesan yang kita kirim sendiri, supaya echo-nya tidak diteruskan balik.
    this.sentIds = new Set();
  }

  get status() {
    if (this.connected) return 'connected';
    if (this.connecting || this.sock) return 'connecting';
    return 'offline';
  }

  async connect() {
    if (this.sock || this.connecting) return;
    this.connecting = true;
    this.intentionalClose = false;
    try {
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
      const sock = makeWASocket({
        version,
        auth: state,
        logger: this.logger,
        browser: ['WA-Telegram Bridge', 'Chrome', '1.0.0'],
        markOnlineOnConnect: false,
        syncFullHistory: false,
      });
      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
        if (qr) this.emit('qr', qr);
        if (connection === 'open') {
          this.connected = true;
          this.connecting = false;
          this.reconnectDelayMs = 2_000;
          this.me = sock.user ?? null;
          this.emit('connected', this.me);
        }
        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          this.connected = false;
          this.connecting = false;
          this.sock = null;
          if (this.intentionalClose) return;
          if (statusCode === DisconnectReason.loggedOut) {
            // Sesi dicabut dari HP. Bersihkan auth supaya /login berikutnya fresh.
            rm(this.authDir, { recursive: true, force: true }).catch(() => {});
            this.emit('loggedOut');
            return;
          }
          this.emit('disconnected', statusCode);
          const delay = this.reconnectDelayMs;
          this.reconnectDelayMs = Math.min(60_000, this.reconnectDelayMs * 2);
          setTimeout(() => this.connect().catch((err) => this.emit('error', err)), delay).unref?.();
        }
      });

      sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
          if (msg.key?.id && this.sentIds.has(msg.key.id)) continue;
          this.emit('message', msg);
        }
      });

      sock.ev.on('messages.update', (updates) => {
        for (const update of updates) this.emit('messageUpdate', update);
      });

      sock.ev.on('message-receipt.update', (receipts) => {
        for (const receipt of receipts) this.emit('receipt', receipt);
      });

      sock.ev.on('chats.upsert', (chats) => this.emit('chats', chats));
      sock.ev.on('chats.update', (chats) => this.emit('chats', chats));
      sock.ev.on('contacts.upsert', (contacts) => this.emit('contacts', contacts));
      sock.ev.on('contacts.update', (contacts) => this.emit('contacts', contacts));
      sock.ev.on('groups.upsert', (groups) => this.emit('groups', groups));
      sock.ev.on('groups.update', (groups) => this.emit('groups', groups));

      sock.ev.on('messaging-history.set', ({ chats = [], contacts = [] }) => {
        // Hanya metadata untuk daftar chat/kontak. Pesan lama tidak diteruskan.
        if (chats.length) this.emit('chats', chats);
        if (contacts.length) this.emit('contacts', contacts);
      });

      sock.ev.on('call', (calls) => {
        for (const call of calls) this.emit('call', call);
      });
    } catch (err) {
      this.connecting = false;
      this.sock = null;
      throw err;
    }
  }

  requireSock() {
    if (!this.sock || !this.connected) {
      throw new Error('WhatsApp belum terhubung. Kirim /login lalu scan QR-nya.');
    }
    return this.sock;
  }

  async send(jid, content, options = {}) {
    const sock = this.requireSock();
    const sent = await sock.sendMessage(jid, content, options);
    if (sent?.key?.id) {
      this.sentIds.add(sent.key.id);
      if (this.sentIds.size > 1000) this.sentIds.clear();
    }
    return sent;
  }

  sendText(jid, text, options = {}) {
    return this.send(jid, { text }, options);
  }

  async downloadMedia(msg) {
    const sock = this.requireSock();
    return downloadMediaMessage(
      msg,
      'buffer',
      {},
      { logger: this.logger, reuploadRequest: sock.updateMediaMessage },
    );
  }

  readMessages(keys) {
    return this.requireSock().readMessages(keys);
  }

  sendPresence(type, jid) {
    return this.requireSock().sendPresenceUpdate(type, jid);
  }

  react(jid, key, emoji) {
    return this.send(jid, { react: { text: emoji, key } });
  }

  edit(jid, key, text) {
    return this.send(jid, { text, edit: key });
  }

  deleteForEveryone(jid, key) {
    return this.send(jid, { delete: key });
  }

  updateBlockStatus(jid, action) {
    return this.requireSock().updateBlockStatus(jid, action);
  }

  chatModify(mod, jid) {
    return this.requireSock().chatModify(mod, jid);
  }

  groupFetchAllParticipating() {
    return this.requireSock().groupFetchAllParticipating();
  }

  groupMetadata(jid) {
    return this.requireSock().groupMetadata(jid);
  }

  groupInviteCode(jid) {
    return this.requireSock().groupInviteCode(jid);
  }

  profilePictureUrl(jid) {
    return this.requireSock().profilePictureUrl(jid, 'image').catch(() => undefined);
  }

  async fetchAbout(jid) {
    const result = await this.requireSock().fetchStatus(jid).catch(() => undefined);
    const first = Array.isArray(result) ? result[0] : undefined;
    return first?.status?.status ?? first?.status ?? null;
  }

  onWhatsApp(phone) {
    return this.requireSock().onWhatsApp(phone);
  }

  updateProfileName(name) {
    return this.requireSock().updateProfileName(name);
  }

  updateProfileStatus(status) {
    return this.requireSock().updateProfileStatus(status);
  }

  rejectCall(callId, callFrom) {
    return this.requireSock().rejectCall(callId, callFrom);
  }

  async logout() {
    this.intentionalClose = true;
    try {
      if (this.sock) await this.sock.logout().catch(() => {});
    } finally {
      this.sock = null;
      this.connected = false;
      this.me = null;
      await rm(this.authDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
