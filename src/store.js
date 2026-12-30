import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_MESSAGE_MAP = 2000;

/**
 * Penyimpanan JSON sederhana: daftar chat/kontak yang pernah terlihat,
 * peta pesan Telegram <-> pesan WhatsApp (untuk reply/edit/hapus/reaksi),
 * dan chat aktif. Ditulis atomik (tmp + rename) supaya tidak korup saat mati lampu.
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = {
      chats: {}, // jid -> { jid, name, phone, isGroup, lastAt, lastKey, unread }
      contacts: {}, // jid -> { jid, name, phone }
      messages: {}, // telegramMessageId -> { jid, key, fromMe, waMessage, at }
      activeChat: null,
    };
    this.saveTimer = null;
  }

  async load() {
    try {
      const raw = await readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = { ...this.data, ...parsed };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error(`[store] file rusak/tidak terbaca (${err.message}), mulai dari kosong`);
      }
    }
    return this;
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save().catch((err) => console.error('[store] gagal simpan:', err.message));
    }, 500);
    this.saveTimer.unref?.();
  }

  async save() {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.data, null, 2));
    await rename(tmp, this.file);
  }

  upsertChat(jid, patch = {}) {
    if (!jid) return null;
    const existing = this.data.chats[jid] ?? { jid, unread: 0 };
    const next = { ...existing, ...patch, jid };
    // Jangan timpa nama/nomor yang sudah diketahui dengan nilai kosong.
    if (!patch.name && existing.name) next.name = existing.name;
    if (!patch.phone && existing.phone) next.phone = existing.phone;
    this.data.chats[jid] = next;
    this.scheduleSave();
    return next;
  }

  upsertContact(jid, patch = {}) {
    if (!jid) return null;
    const existing = this.data.contacts[jid] ?? { jid };
    const next = { ...existing, ...patch, jid };
    if (!patch.name && existing.name) next.name = existing.name;
    if (!patch.phone && existing.phone) next.phone = existing.phone;
    this.data.contacts[jid] = next;
    this.scheduleSave();
    return next;
  }

  getChat(jid) {
    return this.data.chats[jid] ?? null;
  }

  recentChats(limit = 20) {
    return Object.values(this.data.chats)
      .filter((chat) => chat.jid !== 'status@broadcast' && !chat.jid.endsWith('@newsletter'))
      .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
      .slice(0, limit);
  }

  searchChats(query, limit = 10) {
    const needle = String(query).trim().toLowerCase();
    if (!needle) return [];
    const digits = needle.replace(/\D/g, '');
    return Object.values(this.data.chats)
      .filter((chat) => {
        if (chat.name?.toLowerCase().includes(needle)) return true;
        if (digits && chat.phone?.includes(digits)) return true;
        if (digits && chat.jid.includes(digits)) return true;
        return false;
      })
      .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
      .slice(0, limit);
  }

  searchContacts(query, limit = 20) {
    const needle = String(query ?? '').trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    return Object.values(this.data.contacts)
      .filter((contact) => {
        if (!needle) return true;
        if (contact.name?.toLowerCase().includes(needle)) return true;
        if (digits && contact.phone?.includes(digits)) return true;
        return false;
      })
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
      .slice(0, limit);
  }

  rememberMessage(telegramMessageId, entry) {
    if (!telegramMessageId) return;
    this.data.messages[String(telegramMessageId)] = { ...entry, at: Date.now() };
    const ids = Object.keys(this.data.messages);
    if (ids.length > MAX_MESSAGE_MAP) {
      ids
        .sort((a, b) => (this.data.messages[a].at ?? 0) - (this.data.messages[b].at ?? 0))
        .slice(0, ids.length - MAX_MESSAGE_MAP)
        .forEach((id) => delete this.data.messages[id]);
    }
    this.scheduleSave();
  }

  lookupMessage(telegramMessageId) {
    if (!telegramMessageId) return null;
    return this.data.messages[String(telegramMessageId)] ?? null;
  }

  setActiveChat(jid) {
    this.data.activeChat = jid;
    this.scheduleSave();
  }

  get activeChat() {
    return this.data.activeChat;
  }
}
