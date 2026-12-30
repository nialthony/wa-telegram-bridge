import { Bot, InlineKeyboard, InputFile } from 'grammy';
import QRCode from 'qrcode';
import {
  chatLabel,
  escapeHtml,
  extractWaContent,
  isGroupJid,
  isNewsletterJid,
  isStatusJid,
  jidToPhone,
  normalizePhone,
  phoneFromVcard,
  phoneToJid,
  senderInfo,
  truncate,
} from './format.js';

const PAGE_SIZE = 8;
const TELEGRAM_MEDIA_LIMIT = 49 * 1024 * 1024;

export const COMMANDS = [
  ['start', 'Menu utama'],
  ['menu', 'Menu utama'],
  ['login', 'Login WhatsApp scan QR'],
  ['logout', 'Putuskan sesi WhatsApp'],
  ['status', 'Status koneksi'],
  ['chats', 'Chat terakhir'],
  ['groups', 'Daftar grup'],
  ['contacts', 'Daftar kontak'],
  ['to', 'Pilih chat aktif: /to nomor/nama'],
  ['send', 'Kirim langsung: /send nomor pesan'],
  ['active', 'Lihat chat aktif'],
  ['read', 'Tandai chat dibaca'],
  ['react', 'Reaksi (reply pesan): /react emoji'],
  ['edit', 'Edit pesan sendiri (reply): /edit teks'],
  ['delete', 'Hapus pesan sendiri (reply)'],
  ['profile', 'Profil chat/kontak'],
  ['pp', 'Foto profil'],
  ['groupinfo', 'Info grup'],
  ['invite', 'Link undangan grup'],
  ['typing', 'Kirim status mengetik'],
  ['archive', 'Arsipkan chat'],
  ['unarchive', 'Buka arsip chat'],
  ['mute', 'Senyapkan chat 8 jam'],
  ['unmute', 'Bunyikan chat lagi'],
  ['pin', 'Sematkan chat'],
  ['unpin', 'Lepas sematan chat'],
  ['block', 'Blokir kontak'],
  ['unblock', 'Buka blokir kontak'],
  ['myname', 'Ganti nama profil WhatsApp'],
  ['myabout', 'Ganti about WhatsApp'],
  ['poststatus', 'Posting status teks WhatsApp'],
  ['help', 'Bantuan lengkap'],
  ['id', 'Lihat ID Telegram lu'],
];

function splitText(text, max = 3500) {
  const chunks = [];
  let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = max;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function createTelegramBot({ config, store, wa }) {
  const bot = new Bot(config.telegramToken);
  const ownerChatId = config.ownerId;
  let qrMessageId = null;
  let forwardQueue = Promise.resolve();

  const sendOwner = (text, options = {}) =>
    bot.api.sendMessage(ownerChatId, text, { parse_mode: 'HTML', ...options });

  // ---------- Navigasi inline ----------

  function homeMenu() {
    const connected = wa.status === 'connected';
    const active = store.activeChat ? chatLabel(store.getChat(store.activeChat), store.activeChat) : '-';
    const text = [
      '<b>WA-Telegram Bridge</b>',
      '',
      `WhatsApp: <b>${connected ? 'terhubung' : wa.status === 'connecting' ? 'menghubungkan…' : 'belum login'}</b>`,
      wa.me?.id ? `Nomor: +${jidToPhone(wa.me.id) ?? '-'}` : null,
      `Chat aktif: <b>${escapeHtml(active)}</b>`,
      '',
      'Pesan WhatsApp masuk akan diteruskan ke sini.',
      'Reply pesan itu untuk membalas, atau pilih chat aktif lalu kirim pesan biasa.',
    ]
      .filter(Boolean)
      .join('\n');
    const keyboard = new InlineKeyboard()
      .text('Cek status koneksi', 'nav:status')
      .text(connected ? 'Chat terakhir' : 'Login scan QR', connected ? 'nav:chats:0' : 'nav:login')
      .row()
      .text('Grup', 'nav:groups:0')
      .text('Kontak', 'nav:contacts:0')
      .row()
      .text('Chat aktif', 'nav:active')
      .text('Bantuan', 'nav:help');
    if (connected) keyboard.row().text('Logout WhatsApp', 'nav:logout-confirm');
    return { text, keyboard };
  }

  function helpMenu() {
    const text = [
      '<b>Cara pakai</b>',
      '',
      '<b>Balas chat</b>',
      'Reply pesan WhatsApp yang diteruskan ke sini. Balasan terkirim sebagai quote di WhatsApp.',
      'Atau tekan tombol <b>Balas</b> / pilih chat dari menu, lalu kirim pesan, foto, video, voice note, dokumen, stiker, lokasi, atau kontak seperti biasa.',
      '',
      '<b>Perintah utama</b>',
      '/login scan QR WhatsApp',
      '/chats, /groups, /contacts navigasi pakai tombol',
      '/to 62812… atau /to nama untuk pilih chat aktif',
      '/send 62812… halo untuk kirim langsung',
      '',
      '<b>Aksi pesan (reply dulu pesannya)</b>',
      '/react 😀, /edit teks baru, /delete',
      '',
      '<b>Aksi chat</b>',
      '/read /profile /pp /typing /archive /mute /pin /block',
      'Semua juga tersedia lewat tombol di menu chat.',
      '',
      '<b>Profil sendiri</b>',
      '/myname, /myabout, /poststatus teks',
      '',
      'Panggilan suara/video WhatsApp tidak bisa dijawab dari Telegram, bridge hanya memberi tahu (dan menolak otomatis kalau diatur).',
    ].join('\n');
    const keyboard = new InlineKeyboard().text('Kembali ke menu', 'nav:home');
    return { text, keyboard };
  }

  function statusMenu() {
    const label =
      wa.status === 'connected'
        ? 'terhubung'
        : wa.status === 'connecting'
          ? 'menghubungkan…'
          : 'tidak terhubung';
    const checkedAt = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date());
    const text = [
      '<b>Status koneksi WhatsApp</b>',
      '',
      `Koneksi: <b>${label}</b>`,
      wa.me?.id ? `Login sebagai: +${jidToPhone(wa.me.id) ?? wa.me.id}` : 'Belum ada sesi login.',
      `Chat tersimpan: ${Object.keys(store.data.chats).length}`,
      `Kontak tersimpan: ${Object.keys(store.data.contacts).length}`,
      `Chat aktif: ${escapeHtml(store.activeChat ? chatLabel(store.getChat(store.activeChat), store.activeChat) : '-')}`,
      '',
      `Terakhir dicek: ${checkedAt} WIB`,
    ].join('\n');
    const keyboard = new InlineKeyboard()
      .text('Refresh status', 'nav:status')
      .text(wa.status === 'connected' ? 'Chat terakhir' : 'Login scan QR', wa.status === 'connected' ? 'nav:chats:0' : 'nav:login')
      .row()
      .text('Menu utama', 'nav:home');
    return { text, keyboard };
  }

  function listMenu({ title, items, page, kind }) {
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const slice = items.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
    const keyboard = new InlineKeyboard();
    for (const item of slice) {
      const label = truncate(chatLabel(item, item.jid), 42);
      keyboard.text(label, `chat:${item.jid}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 0) keyboard.text('Sebelumnya', `nav:${kind}:${safePage - 1}`);
      keyboard.text(`${safePage + 1}/${totalPages}`, 'nav:noop');
      if (safePage < totalPages - 1) keyboard.text('Berikutnya', `nav:${kind}:${safePage + 1}`);
      keyboard.row();
    }
    keyboard.text('Menu utama', 'nav:home');
    const text = slice.length
      ? `<b>${title}</b>\nTekan untuk membuka menu chat.`
      : `<b>${title}</b>\nBelum ada data. Login dulu, lalu tunggu chat masuk atau kirim /send ke nomor tujuan.`;
    return { text, keyboard };
  }

  function chatMenu(jid) {
    const chat = store.getChat(jid);
    const label = chatLabel(chat, jid);
    const isActive = store.activeChat === jid;
    const text = [
      `<b>${escapeHtml(label)}</b>`,
      isGroupJid(jid) ? 'Grup WhatsApp' : chat?.phone ? `+${chat.phone}` : 'Chat WhatsApp',
      isActive ? 'Ini chat aktif. Pesan biasa yang lu kirim akan masuk ke sini.' : '',
    ]
      .filter(Boolean)
      .join('\n');
    const keyboard = new InlineKeyboard()
      .text(isActive ? 'Chat aktif saat ini' : 'Jadikan chat aktif', `act:active:${jid}`)
      .row()
      .text('Tandai dibaca', `act:read:${jid}`)
      .text('Profil', `act:profile:${jid}`)
      .row()
      .text('Foto profil', `act:pp:${jid}`)
      .text('Mengetik…', `act:typing:${jid}`)
      .row();
    if (isGroupJid(jid)) {
      keyboard.text('Info grup', `act:groupinfo:${jid}`).text('Link undangan', `act:invite:${jid}`).row();
    }
    keyboard
      .text('Arsipkan', `act:archive:${jid}`)
      .text('Senyapkan 8 jam', `act:mute:${jid}`)
      .row()
      .text('Sematkan', `act:pin:${jid}`)
      .text('Lainnya', `act:more:${jid}`)
      .row()
      .text('Chat terakhir', 'nav:chats:0')
      .text('Menu utama', 'nav:home');
    return { text, keyboard };
  }

  function chatMoreMenu(jid) {
    const label = chatLabel(store.getChat(jid), jid);
    const text = `<b>${escapeHtml(label)}</b>\nAksi lanjutan:`;
    const keyboard = new InlineKeyboard()
      .text('Buka arsip', `act:unarchive:${jid}`)
      .text('Bunyikan lagi', `act:unmute:${jid}`)
      .row()
      .text('Lepas sematan', `act:unpin:${jid}`)
      .row()
      .text('Blokir', `confirm:block:${jid}`)
      .text('Buka blokir', `act:unblock:${jid}`)
      .row()
      .text('Kembali', `chat:${jid}`);
    return { text, keyboard };
  }

  async function showMenu(ctx, view) {
    const options = { parse_mode: 'HTML', reply_markup: view.keyboard };
    if (ctx.callbackQuery) {
      try {
        await ctx.editMessageText(view.text, options);
        return;
      } catch {
        // Pesan lama mungkin foto/QR, kirim menu baru saja.
      }
    }
    await ctx.reply(view.text, options);
  }

  async function groupsList() {
    const groups = await wa.groupFetchAllParticipating();
    return Object.values(groups)
      .map((group) => {
        store.upsertChat(group.id, {
          name: group.subject,
          isGroup: true,
          lastAt: store.getChat(group.id)?.lastAt ?? 0,
        });
        return store.getChat(group.id);
      })
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }

  // ---------- Resolusi target ----------

  async function resolveJidFromArg(arg) {
    const phone = normalizePhone(arg ?? '');
    if (phone && /^[\d+\s-]+$/.test(String(arg).trim())) {
      const jid = phoneToJid(phone);
      if (wa.status === 'connected') {
        const [result] = await wa.onWhatsApp(phone).catch(() => []);
        if (result && !result.exists) throw new Error(`Nomor +${phone} tidak terdaftar di WhatsApp.`);
        if (result?.jid) return result.jid;
      }
      return jid;
    }
    const matches = store.searchChats(arg);
    if (matches.length === 1) return matches[0].jid;
    if (matches.length > 1) {
      const keyboard = new InlineKeyboard();
      for (const match of matches.slice(0, PAGE_SIZE)) {
        keyboard.text(truncate(chatLabel(match, match.jid), 42), `chat:${match.jid}`).row();
      }
      const err = new Error('Ada beberapa chat yang cocok, pilih dari tombol:');
      err.keyboard = keyboard;
      throw err;
    }
    throw new Error(`Chat "${arg}" tidak ketemu. Pakai nomor lengkap, contoh /to 6281234567890`);
  }

  async function targetFromContext(ctx, arg) {
    if (arg?.trim()) return resolveJidFromArg(arg.trim());
    const replied = ctx.message?.reply_to_message?.message_id;
    const entry = store.lookupMessage(replied);
    if (entry?.jid) return entry.jid;
    if (store.activeChat) return store.activeChat;
    throw new Error('Belum ada chat tujuan. Pilih dulu lewat /chats atau /to nomor.');
  }

  // ---------- Aksi chat bersama (perintah + tombol) ----------

  async function doChatAction(action, jid) {
    const label = chatLabel(store.getChat(jid), jid);
    switch (action) {
      case 'active':
        store.setActiveChat(jid);
        return `Chat aktif: <b>${escapeHtml(label)}</b>. Kirim pesan/media biasa, akan diteruskan ke WhatsApp ini.`;
      case 'read': {
        const lastKey = store.getChat(jid)?.lastKey;
        if (!lastKey) return 'Belum ada pesan terakhir yang tercatat untuk ditandai dibaca.';
        await wa.readMessages([lastKey]);
        store.upsertChat(jid, { unread: 0 });
        return `Chat ${escapeHtml(label)} ditandai dibaca.`;
      }
      case 'typing':
        await wa.sendPresence('composing', jid);
        setTimeout(() => wa.sendPresence('paused', jid).catch(() => {}), 4000).unref?.();
        return `Status mengetik dikirim ke ${escapeHtml(label)}.`;
      case 'archive':
      case 'unarchive': {
        const lastKey = store.getChat(jid)?.lastKey;
        await wa.chatModify(
          { archive: action === 'archive', lastMessages: lastKey ? [{ key: lastKey, messageTimestamp: Math.floor(Date.now() / 1000) }] : [] },
          jid,
        );
        return action === 'archive' ? `Chat ${escapeHtml(label)} diarsipkan.` : `Arsip ${escapeHtml(label)} dibuka.`;
      }
      case 'mute':
        await wa.chatModify({ mute: Date.now() + 8 * 60 * 60 * 1000 }, jid);
        return `Chat ${escapeHtml(label)} disenyapkan 8 jam.`;
      case 'unmute':
        await wa.chatModify({ mute: null }, jid);
        return `Chat ${escapeHtml(label)} dibunyikan lagi.`;
      case 'pin':
        await wa.chatModify({ pin: true }, jid);
        return `Chat ${escapeHtml(label)} disematkan.`;
      case 'unpin':
        await wa.chatModify({ pin: false }, jid);
        return `Sematan ${escapeHtml(label)} dilepas.`;
      case 'block':
        await wa.updateBlockStatus(jid, 'block');
        return `<b>${escapeHtml(label)}</b> diblokir di WhatsApp.`;
      case 'unblock':
        await wa.updateBlockStatus(jid, 'unblock');
        return `Blokir <b>${escapeHtml(label)}</b> dibuka.`;
      default:
        throw new Error(`Aksi tidak dikenal: ${action}`);
    }
  }

  async function sendProfile(jid) {
    const chat = store.getChat(jid);
    const label = chatLabel(chat, jid);
    const lines = [`<b>${escapeHtml(label)}</b>`];
    if (isGroupJid(jid)) {
      const meta = await wa.groupMetadata(jid).catch(() => null);
      if (meta) {
        lines.push(`Grup, ${meta.participants?.length ?? '?'} anggota`);
        if (meta.desc) lines.push('', escapeHtml(truncate(meta.desc, 800)));
      }
    } else {
      if (chat?.phone) lines.push(`+${chat.phone}`);
      const about = await wa.fetchAbout(jid).catch(() => null);
      if (about) lines.push('', escapeHtml(truncate(String(about), 500)));
    }
    const keyboard = new InlineKeyboard()
      .text('Jadikan chat aktif', `act:active:${jid}`)
      .text('Menu chat', `chat:${jid}`)
      .row()
      .text('Menu utama', 'nav:home');
    await sendOwner(lines.join('\n'), { reply_markup: keyboard });
  }

  async function sendProfilePicture(jid) {
    const url = await wa.profilePictureUrl(jid);
    if (!url) {
      await sendOwner('Foto profil tidak tersedia (kosong atau disembunyikan).');
      return;
    }
    await bot.api.sendPhoto(ownerChatId, url, {
      caption: chatLabel(store.getChat(jid), jid),
    });
  }

  async function startLogin(ctx) {
    if (wa.status === 'connected') {
      await showMenu(ctx, statusMenu());
      return;
    }
    await wa.connect();
    const text = 'Menghubungkan ke WhatsApp… QR login akan muncul di sini. Siapkan HP: WhatsApp, Pengaturan, Perangkat tertaut, Tautkan perangkat.';
    if (ctx.callbackQuery) await ctx.reply(text);
    else await ctx.reply(text);
  }

  // ---------- Event WhatsApp -> Telegram ----------

  wa.on('qr', async (qr) => {
    try {
      const png = await QRCode.toBuffer(qr, { width: 640, margin: 2 });
      const caption = [
        'Scan QR ini dari WhatsApp di HP lu:',
        'Pengaturan, Perangkat tertaut, Tautkan perangkat.',
        '',
        'QR berganti otomatis. Jangan bagikan QR ini ke siapa pun, ini kunci sesi WhatsApp lu.',
      ].join('\n');
      const keyboard = new InlineKeyboard().text('Batalkan login', 'nav:cancel-login');
      if (qrMessageId) {
        try {
          await bot.api.editMessageMedia(ownerChatId, qrMessageId, {
            type: 'photo',
            media: new InputFile(png, 'qr.png'),
            caption,
          }, { reply_markup: keyboard });
          return;
        } catch {
          qrMessageId = null;
        }
      }
      const sent = await bot.api.sendPhoto(ownerChatId, new InputFile(png, 'qr.png'), {
        caption,
        reply_markup: keyboard,
      });
      qrMessageId = sent.message_id;
    } catch (err) {
      console.error('[qr] gagal kirim QR:', err.message);
    }
  });

  wa.on('connected', async (me) => {
    if (qrMessageId) {
      await bot.api.deleteMessage(ownerChatId, qrMessageId).catch(() => {});
      qrMessageId = null;
    }
    const view = homeMenu();
    await sendOwner(
      `WhatsApp terhubung sebagai <b>+${jidToPhone(me?.id ?? '') ?? '-'}</b>.\n\n${view.text}`,
      { reply_markup: view.keyboard },
    ).catch((err) => console.error('[tg] gagal kirim notif connected:', err.message));
  });

  wa.on('loggedOut', async () => {
    qrMessageId = null;
    const keyboard = new InlineKeyboard().text('Login lagi scan QR', 'nav:login').text('Menu utama', 'nav:home');
    await sendOwner('Sesi WhatsApp dicabut/logout dari HP. Login lagi kalau mau lanjut.', {
      reply_markup: keyboard,
    }).catch(() => {});
  });

  wa.on('disconnected', (code) => {
    console.log(`[wa] koneksi putus (${code ?? '?'}), reconnect otomatis…`);
  });

  wa.on('chats', (chats) => {
    for (const chat of chats) {
      if (!chat.id) continue;
      store.upsertChat(chat.id, {
        name: chat.name ?? chat.subject,
        phone: isGroupJid(chat.id) ? undefined : jidToPhone(chat.id),
        isGroup: isGroupJid(chat.id),
        unread: chat.unreadCount ?? store.getChat(chat.id)?.unread ?? 0,
        lastAt: chat.conversationTimestamp
          ? Number(chat.conversationTimestamp) * 1000
          : store.getChat(chat.id)?.lastAt ?? 0,
      });
    }
  });

  wa.on('contacts', (contacts) => {
    for (const contact of contacts) {
      const jid = contact.id ?? contact.lid;
      if (!jid) continue;
      const phone = contact.phoneNumber ? jidToPhone(contact.phoneNumber) : jidToPhone(jid);
      const name = contact.name ?? contact.notify ?? contact.verifiedName;
      store.upsertContact(jid, { name, phone });
      if (store.getChat(jid)) store.upsertChat(jid, { name, phone });
    }
  });

  wa.on('groups', (groups) => {
    for (const group of groups) {
      if (!group.id) continue;
      store.upsertChat(group.id, { name: group.subject, isGroup: true });
    }
  });

  wa.on('call', async (call) => {
    const from = call.from ?? '';
    const label = chatLabel(store.getChat(from), from);
    if (config.autoRejectCalls && call.id && from && call.status === 'offer') {
      await wa.rejectCall(call.id, from).catch(() => {});
    }
    if (call.status === 'offer') {
      await sendOwner(
        `Panggilan WhatsApp masuk dari <b>${escapeHtml(label)}</b>. Bridge tidak bisa menjawab panggilan${config.autoRejectCalls ? ', panggilan ditolak otomatis' : ', jawab dari HP lu'}.`,
      ).catch(() => {});
    }
  });

  async function forwardWaMessage(msg) {
    const info = senderInfo(msg);
    const jid = info.chatJid;
    if (!jid) return;
    const status = isStatusJid(jid);
    const newsletter = isNewsletterJid(jid);
    if (status && !config.forwardStatus) return;
    if (info.fromMe && !config.forwardOwnMessages) return;

    const content = extractWaContent(msg);
    if (content.kind === 'protocol') {
      if (content.protocolType === 0) {
        await sendOwner(`Pesan di <b>${escapeHtml(chatLabel(store.getChat(jid), jid))}</b> dihapus oleh pengirim.`);
      } else if (content.protocolType === 14 && content.editedText) {
        await sendOwner(
          `Pesan di <b>${escapeHtml(chatLabel(store.getChat(jid), jid))}</b> diedit jadi:\n${escapeHtml(truncate(content.editedText))}`,
        );
      }
      return;
    }

    // Catat chat untuk navigasi.
    const knownName = info.group ? store.getChat(jid)?.name : info.pushName;
    store.upsertChat(jid, {
      name: knownName,
      phone: info.group ? undefined : info.phone,
      isGroup: info.group,
      lastAt: Number(msg.messageTimestamp ?? Math.floor(Date.now() / 1000)) * 1000,
      lastKey: msg.key,
      unread: info.fromMe ? 0 : (store.getChat(jid)?.unread ?? 0) + 1,
    });
    if (!info.group && info.pushName) {
      store.upsertContact(jid, { name: info.pushName, phone: info.phone });
    }

    const chatName = chatLabel(store.getChat(jid), jid);
    let header;
    if (status) header = `Status dari ${info.pushName ?? (info.phone ? `+${info.phone}` : 'kontak')}`;
    else if (newsletter) header = `Channel ${chatName}`;
    else if (info.fromMe) header = `Lu (dari HP) ke ${chatName}`;
    else if (info.group) header = `${chatName} · ${info.pushName ?? (info.phone ? `+${info.phone}` : 'anggota')}`;
    else header = info.pushName ? `${info.pushName} (+${info.phone ?? '-'})` : chatName;

    const quotedNote = content.quoted?.text
      ? `\n<i>mengutip: ${escapeHtml(truncate(content.quoted.text, 160))}</i>`
      : '';
    const keyboard = status || newsletter
      ? undefined
      : new InlineKeyboard()
          .text('Balas', `act:active:${jid}`)
          .text('Tandai dibaca', `act:read:${jid}`)
          .text('Profil', `act:profile:${jid}`)
          .row()
          .text('Menu chat', `chat:${jid}`)
          .text('Menu utama', 'nav:home');

    const remember = (telegramMessageId) => {
      store.rememberMessage(telegramMessageId, {
        jid,
        key: msg.key,
        fromMe: info.fromMe,
        waMessage: msg,
      });
    };

    const captionFor = (extra = '') =>
      truncate(`<b>${escapeHtml(header)}</b>${quotedNote}${extra ? `\n${escapeHtml(extra)}` : ''}`, 1000);

    try {
      if (content.viewOnce && ['image', 'video', 'audio', 'voice'].includes(content.kind)) {
        const sent = await sendOwner(
          `<b>${escapeHtml(header)}</b>\nMengirim media sekali lihat. Bridge tidak membukanya, buka dari HP lu kalau mau.`,
          { reply_markup: keyboard },
        );
        remember(sent.message_id);
        return;
      }

      switch (content.kind) {
        case 'text': {
          const chunks = splitText(content.text);
          for (const [index, chunk] of chunks.entries()) {
            const sent = await sendOwner(
              index === 0
                ? `<b>${escapeHtml(header)}</b>${quotedNote}\n${escapeHtml(chunk)}`
                : escapeHtml(chunk),
              { reply_markup: index === chunks.length - 1 ? keyboard : undefined },
            );
            remember(sent.message_id);
          }
          break;
        }
        case 'reaction': {
          const sent = await sendOwner(
            `<b>${escapeHtml(header)}</b>\nBereaksi ${escapeHtml(content.text || '(reaksi dihapus)')} ke pesan lu.`,
            { reply_markup: keyboard },
          );
          remember(sent.message_id);
          break;
        }
        case 'poll': {
          const options = content.options.map((option, i) => `${i + 1}. ${option}`).join('\n');
          const sent = await sendOwner(
            `<b>${escapeHtml(header)}</b>\nPolling: ${escapeHtml(content.text)}\n${escapeHtml(options)}\n<i>Vote dari HP lu, bridge belum bisa vote.</i>`,
            { reply_markup: keyboard },
          );
          remember(sent.message_id);
          break;
        }
        case 'location': {
          const sent = await bot.api.sendLocation(ownerChatId, content.latitude, content.longitude, {
            reply_markup: keyboard,
          });
          remember(sent.message_id);
          await sendOwner(
            `<b>${escapeHtml(header)}</b>\n${content.live ? 'Lokasi langsung' : 'Lokasi'}${content.name ? `: ${escapeHtml(content.name)}` : ''}${content.address ? `\n${escapeHtml(content.address)}` : ''}`,
          );
          break;
        }
        case 'contact': {
          const phone = phoneFromVcard(content.vcard);
          if (phone) {
            const sent = await bot.api.sendContact(ownerChatId, `+${phone}`, content.displayName, {
              reply_markup: keyboard,
            });
            remember(sent.message_id);
          } else {
            const sent = await sendOwner(
              `<b>${escapeHtml(header)}</b>\nMengirim kontak: ${escapeHtml(content.displayName)}`,
              { reply_markup: keyboard },
            );
            remember(sent.message_id);
          }
          break;
        }
        case 'image':
        case 'video':
        case 'audio':
        case 'voice':
        case 'document':
        case 'sticker': {
          const buffer = await wa.downloadMedia(msg);
          if (buffer.length > TELEGRAM_MEDIA_LIMIT) {
            const sent = await sendOwner(
              `<b>${escapeHtml(header)}</b>\nMengirim ${content.kind} ${(buffer.length / 1024 / 1024).toFixed(1)} MB, terlalu besar untuk bot Telegram. Buka dari HP lu.`,
              { reply_markup: keyboard },
            );
            remember(sent.message_id);
            break;
          }
          const file = new InputFile(buffer, content.fileName ?? `whatsapp-${content.kind}`);
          const caption = captionFor(content.caption);
          let sent;
          if (content.kind === 'image') {
            sent = await bot.api.sendPhoto(ownerChatId, file, { caption, parse_mode: 'HTML', reply_markup: keyboard });
          } else if (content.kind === 'video' && content.gif) {
            sent = await bot.api.sendAnimation(ownerChatId, file, { caption, parse_mode: 'HTML', reply_markup: keyboard });
          } else if (content.kind === 'video') {
            sent = await bot.api.sendVideo(ownerChatId, file, { caption, parse_mode: 'HTML', reply_markup: keyboard });
          } else if (content.kind === 'voice') {
            sent = await bot.api.sendVoice(ownerChatId, file, { caption, parse_mode: 'HTML', reply_markup: keyboard });
          } else if (content.kind === 'audio') {
            sent = await bot.api.sendAudio(ownerChatId, file, { caption, parse_mode: 'HTML', reply_markup: keyboard });
          } else if (content.kind === 'sticker') {
            sent = await bot.api.sendSticker(ownerChatId, file, { reply_markup: keyboard });
            await sendOwner(`<b>${escapeHtml(header)}</b> mengirim stiker.`);
          } else {
            sent = await bot.api.sendDocument(ownerChatId, file, { caption, parse_mode: 'HTML', reply_markup: keyboard });
          }
          remember(sent.message_id);
          break;
        }
        default: {
          const sent = await sendOwner(
            `<b>${escapeHtml(header)}</b>\nMengirim pesan tipe yang belum didukung bridge. Buka dari HP lu.`,
            { reply_markup: keyboard },
          );
          remember(sent.message_id);
        }
      }

      if (config.markReadOnForward && !info.fromMe && !status) {
        await wa.readMessages([msg.key]).catch(() => {});
        store.upsertChat(jid, { unread: 0 });
      }
    } catch (err) {
      console.error('[forward] gagal meneruskan pesan:', err.message);
      await sendOwner(
        `<b>${escapeHtml(header)}</b>\nPesan masuk tapi gagal diteruskan (${escapeHtml(truncate(err.message, 200))}). Buka dari HP lu.`,
        { reply_markup: keyboard },
      ).catch(() => {});
    }
  }

  wa.on('message', (msg) => {
    forwardQueue = forwardQueue
      .then(() => forwardWaMessage(msg))
      .catch((err) => console.error('[forward] error:', err.message));
  });

  // ---------- Perintah Telegram ----------

  bot.command('id', async (ctx) => {
    await ctx.reply(`ID Telegram lu: ${ctx.from?.id}`);
  });

  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== config.ownerId) {
      if (ctx.message) await ctx.reply('Bot ini pribadi, khusus pemiliknya.').catch(() => {});
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: 'Bot ini pribadi.' }).catch(() => {});
      return;
    }
    await next();
  });

  bot.catch((err) => {
    console.error('[tg] error:', err.message);
    const ctx = err.ctx;
    if (ctx) {
      ctx.reply(`Gagal: ${truncate(err.message, 300)}`).catch(() => {});
    }
  });

  bot.command(['start', 'menu'], async (ctx) => {
    const view = homeMenu();
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('help', async (ctx) => {
    const view = helpMenu();
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('login', (ctx) => startLogin(ctx));

  bot.command('logout', async (ctx) => {
    const keyboard = new InlineKeyboard()
      .text('Ya, logout', 'nav:logout')
      .text('Batal', 'nav:home');
    await ctx.reply('Logout WhatsApp dari bridge? Nanti harus scan QR lagi.', { reply_markup: keyboard });
  });

  bot.command('status', async (ctx) => {
    const view = statusMenu();
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('chats', async (ctx) => {
    const view = listMenu({ title: 'Chat terakhir', items: store.recentChats(100), page: 0, kind: 'chats' });
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('groups', async (ctx) => {
    const items = await groupsList();
    const view = listMenu({ title: 'Grup WhatsApp', items, page: 0, kind: 'groups' });
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('contacts', async (ctx) => {
    const query = ctx.match?.trim();
    const items = store.searchContacts(query, 100).map((contact) => ({
      ...contact,
      jid: contact.jid,
    }));
    const view = listMenu({ title: query ? `Kontak: ${query}` : 'Kontak', items, page: 0, kind: 'contacts' });
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('to', async (ctx) => {
    const arg = ctx.match?.trim();
    if (!arg) {
      const view = listMenu({ title: 'Pilih chat aktif', items: store.recentChats(100), page: 0, kind: 'chats' });
      await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
      return;
    }
    try {
      const jid = await resolveJidFromArg(arg);
      const view = chatMenu(jid);
      await ctx.reply(`${await doChatAction('active', jid)}\n\n${view.text}`, {
        parse_mode: 'HTML',
        reply_markup: view.keyboard,
      });
    } catch (err) {
      await ctx.reply(err.message, { reply_markup: err.keyboard });
    }
  });

  bot.command('active', async (ctx) => {
    if (!store.activeChat) {
      await ctx.reply('Belum ada chat aktif. Pilih lewat /chats atau /to nomor.');
      return;
    }
    const view = chatMenu(store.activeChat);
    await ctx.reply(view.text, { parse_mode: 'HTML', reply_markup: view.keyboard });
  });

  bot.command('send', async (ctx) => {
    const match = ctx.match?.trim().match(/^(\S+)\s+([\s\S]+)$/);
    if (!match) {
      await ctx.reply('Format: /send 6281234567890 isi pesan');
      return;
    }
    const jid = await resolveJidFromArg(match[1]);
    const sent = await wa.sendText(jid, match[2]);
    store.setActiveChat(jid);
    store.upsertChat(jid, { lastAt: Date.now(), lastKey: sent?.key });
    store.rememberMessage(ctx.message.message_id, { jid, key: sent?.key, fromMe: true });
    await ctx.reply(`Terkirim ke <b>${escapeHtml(chatLabel(store.getChat(jid), jid))}</b>. Chat ini jadi chat aktif.`, {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('Menu chat', `chat:${jid}`).text('Menu utama', 'nav:home'),
    });
  });

  const chatActionCommand = (action) => async (ctx) => {
    const jid = await targetFromContext(ctx, ctx.match);
    await ctx.reply(await doChatAction(action, jid), { parse_mode: 'HTML' });
  };

  bot.command('read', chatActionCommand('read'));
  bot.command('typing', chatActionCommand('typing'));
  bot.command('archive', chatActionCommand('archive'));
  bot.command('unarchive', chatActionCommand('unarchive'));
  bot.command('mute', chatActionCommand('mute'));
  bot.command('unmute', chatActionCommand('unmute'));
  bot.command('pin', chatActionCommand('pin'));
  bot.command('unpin', chatActionCommand('unpin'));
  bot.command('unblock', chatActionCommand('unblock'));

  bot.command('block', async (ctx) => {
    const jid = await targetFromContext(ctx, ctx.match);
    const keyboard = new InlineKeyboard()
      .text('Ya, blokir', `act:block:${jid}`)
      .text('Batal', `chat:${jid}`);
    await ctx.reply(`Blokir <b>${escapeHtml(chatLabel(store.getChat(jid), jid))}</b> di WhatsApp?`, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  });

  bot.command('profile', async (ctx) => {
    const jid = await targetFromContext(ctx, ctx.match);
    await sendProfile(jid);
  });

  bot.command('pp', async (ctx) => {
    const jid = await targetFromContext(ctx, ctx.match);
    await sendProfilePicture(jid);
  });

  bot.command('groupinfo', async (ctx) => {
    const jid = await targetFromContext(ctx, ctx.match);
    if (!isGroupJid(jid)) throw new Error('Chat aktif bukan grup. Pilih grup dulu lewat /groups.');
    await sendProfile(jid);
  });

  bot.command('invite', async (ctx) => {
    const jid = await targetFromContext(ctx, ctx.match);
    if (!isGroupJid(jid)) throw new Error('Chat aktif bukan grup. Pilih grup dulu lewat /groups.');
    const code = await wa.groupInviteCode(jid);
    await ctx.reply(code ? `Link undangan grup:\nhttps://chat.whatsapp.com/${code}` : 'Link undangan tidak tersedia (mungkin bukan admin).');
  });

  function repliedEntry(ctx) {
    const replied = ctx.message?.reply_to_message?.message_id;
    const entry = store.lookupMessage(replied);
    if (!entry?.key) {
      throw new Error('Reply dulu pesan WhatsApp-nya (pesan yang diteruskan, atau pesan lu yang sudah terkirim), baru jalankan perintah ini.');
    }
    return entry;
  }

  bot.command('react', async (ctx) => {
    const emoji = ctx.match?.trim();
    if (!emoji) throw new Error('Format: reply pesan lalu /react 😀 (kirim /react tanpa emoji untuk menghapus reaksi tidak didukung, pakai emoji kosong dari HP).');
    const entry = repliedEntry(ctx);
    await wa.react(entry.jid, entry.key, emoji);
    await ctx.reply(`Reaksi ${emoji} terkirim.`);
  });

  bot.command('edit', async (ctx) => {
    const text = ctx.match?.trim();
    if (!text) throw new Error('Format: reply pesan lu yang sudah terkirim lalu /edit teks baru');
    const entry = repliedEntry(ctx);
    if (!entry.fromMe) throw new Error('Hanya pesan kiriman lu sendiri yang bisa diedit.');
    await wa.edit(entry.jid, entry.key, text);
    await ctx.reply('Pesan diedit di WhatsApp.');
  });

  bot.command('delete', async (ctx) => {
    const entry = repliedEntry(ctx);
    if (!entry.fromMe) throw new Error('Hanya pesan kiriman lu sendiri yang bisa dihapus untuk semua orang.');
    await wa.deleteForEveryone(entry.jid, entry.key);
    await ctx.reply('Pesan dihapus untuk semua orang di WhatsApp.');
  });

  bot.command('myname', async (ctx) => {
    const name = ctx.match?.trim();
    if (!name) throw new Error('Format: /myname Nama Baru');
    await wa.updateProfileName(name);
    await ctx.reply(`Nama profil WhatsApp diganti jadi ${name}.`);
  });

  bot.command('myabout', async (ctx) => {
    const about = ctx.match?.trim();
    if (!about) throw new Error('Format: /myabout teks about baru');
    await wa.updateProfileStatus(about);
    await ctx.reply('About WhatsApp diperbarui.');
  });

  bot.command('poststatus', async (ctx) => {
    const text = ctx.match?.trim();
    if (!text) throw new Error('Format: /poststatus teks status');
    const recipients = Object.values(store.data.contacts)
      .map((contact) => contact.jid)
      .filter((jid) => jid.endsWith('@s.whatsapp.net'));
    await wa.send('status@broadcast', { text }, { statusJidList: recipients });
    await ctx.reply(`Status teks terposting ke ${recipients.length} kontak yang tercatat.`);
  });

  // ---------- Callback tombol inline ----------

  bot.callbackQuery('nav:noop', async (ctx) => ctx.answerCallbackQuery());
  bot.callbackQuery('nav:home', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showMenu(ctx, homeMenu());
  });
  bot.callbackQuery('nav:help', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showMenu(ctx, helpMenu());
  });
  bot.callbackQuery('nav:status', async (ctx) => {
    await ctx.answerCallbackQuery({
      text: wa.status === 'connected' ? 'WhatsApp terhubung' : wa.status === 'connecting' ? 'WhatsApp menghubungkan…' : 'WhatsApp tidak terhubung',
    });
    await showMenu(ctx, statusMenu());
  });
  bot.callbackQuery('nav:active', async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!store.activeChat) {
      await showMenu(ctx, listMenu({ title: 'Pilih chat aktif', items: store.recentChats(100), page: 0, kind: 'chats' }));
      return;
    }
    await showMenu(ctx, chatMenu(store.activeChat));
  });
  bot.callbackQuery(/^nav:(chats|groups|contacts):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const kind = ctx.match[1];
    const page = Number(ctx.match[2]);
    try {
      const items =
        kind === 'chats'
          ? store.recentChats(100)
          : kind === 'groups'
            ? await groupsList()
            : store.searchContacts('', 100);
      const title = kind === 'chats' ? 'Chat terakhir' : kind === 'groups' ? 'Grup WhatsApp' : 'Kontak';
      await showMenu(ctx, listMenu({ title, items, page, kind }));
    } catch (err) {
      await ctx.reply(`Gagal: ${truncate(err.message, 300)}`);
    }
  });
  bot.callbackQuery('nav:login', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Menyiapkan QR…' });
    await startLogin(ctx).catch((err) => ctx.reply(`Gagal login: ${err.message}`));
  });
  bot.callbackQuery('nav:cancel-login', async (ctx) => {
    await ctx.answerCallbackQuery();
    await wa.logout().catch(() => {});
    if (qrMessageId) {
      await bot.api.deleteMessage(ownerChatId, qrMessageId).catch(() => {});
      qrMessageId = null;
    }
    await ctx.reply('Login dibatalkan.', {
      reply_markup: new InlineKeyboard().text('Menu utama', 'nav:home'),
    });
  });
  bot.callbackQuery('nav:logout-confirm', async (ctx) => {
    await ctx.answerCallbackQuery();
    const keyboard = new InlineKeyboard().text('Ya, logout', 'nav:logout').text('Batal', 'nav:home');
    await showMenu(ctx, { text: 'Logout WhatsApp dari bridge? Nanti harus scan QR lagi.', keyboard });
  });
  bot.callbackQuery('nav:logout', async (ctx) => {
    await ctx.answerCallbackQuery();
    await wa.logout();
    await showMenu(ctx, homeMenu());
    await ctx.reply('Sudah logout dari WhatsApp.');
  });

  bot.callbackQuery(/^chat:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await showMenu(ctx, chatMenu(ctx.match[1]));
  });

  bot.callbackQuery(/^confirm:block:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const jid = ctx.match[1];
    const keyboard = new InlineKeyboard()
      .text('Ya, blokir', `act:block:${jid}`)
      .text('Batal', `chat:${jid}`);
    await showMenu(ctx, {
      text: `Blokir <b>${escapeHtml(chatLabel(store.getChat(jid), jid))}</b> di WhatsApp?`,
      keyboard,
    });
  });

  bot.callbackQuery(/^act:([a-z]+):(.+)$/, async (ctx) => {
    const action = ctx.match[1];
    const jid = ctx.match[2];
    try {
      if (action === 'more') {
        await ctx.answerCallbackQuery();
        await showMenu(ctx, chatMoreMenu(jid));
        return;
      }
      if (action === 'profile') {
        await ctx.answerCallbackQuery();
        await sendProfile(jid);
        return;
      }
      if (action === 'pp') {
        await ctx.answerCallbackQuery();
        await sendProfilePicture(jid);
        return;
      }
      if (action === 'groupinfo') {
        await ctx.answerCallbackQuery();
        await sendProfile(jid);
        return;
      }
      if (action === 'invite') {
        await ctx.answerCallbackQuery();
        const code = await wa.groupInviteCode(jid);
        await ctx.reply(code ? `Link undangan grup:\nhttps://chat.whatsapp.com/${code}` : 'Link undangan tidak tersedia.');
        return;
      }
      const result = await doChatAction(action, jid);
      await ctx.answerCallbackQuery({ text: 'Beres' });
      if (action === 'active') {
        await ctx.reply(result, {
          parse_mode: 'HTML',
          reply_markup: new InlineKeyboard().text('Menu chat', `chat:${jid}`).text('Menu utama', 'nav:home'),
        });
      } else {
        await ctx.reply(result, { parse_mode: 'HTML' });
      }
    } catch (err) {
      await ctx.answerCallbackQuery({ text: truncate(err.message, 180), show_alert: true }).catch(() => {});
    }
  });

  // ---------- Pesan Telegram -> WhatsApp ----------

  async function downloadTelegramFile(fileId) {
    const file = await bot.api.getFile(fileId);
    if (!file.file_path) throw new Error('File Telegram tidak bisa diambil.');
    const url = `https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Gagal unduh file dari Telegram (${response.status}).`);
    return Buffer.from(await response.arrayBuffer());
  }

  bot.on('message', async (ctx) => {
    const message = ctx.message;
    if (message.text?.startsWith('/')) return; // perintah tak dikenal, abaikan

    const replied = message.reply_to_message?.message_id;
    const entry = store.lookupMessage(replied);
    const jid = entry?.jid ?? store.activeChat;
    if (!jid) {
      const view = listMenu({ title: 'Pilih chat tujuan dulu', items: store.recentChats(100), page: 0, kind: 'chats' });
      await ctx.reply(
        `Belum ada chat tujuan. Reply pesan WhatsApp yang diteruskan, atau pilih chat dari tombol ini, atau /to 6281234567890.\n\n${view.text}`,
        { parse_mode: 'HTML', reply_markup: view.keyboard },
      );
      return;
    }
    if (isNewsletterJid(jid) || isStatusJid(jid)) {
      await ctx.reply('Channel/status tidak bisa dibalas dari bridge.');
      return;
    }

    const quoted = entry?.waMessage ? { quoted: entry.waMessage } : {};
    const caption = message.caption ?? '';
    let sent;

    await wa.sendPresence('composing', jid).catch(() => {});
    try {
      if (message.text) {
        sent = await wa.sendText(jid, message.text, quoted);
      } else if (message.photo?.length) {
        const largest = message.photo[message.photo.length - 1];
        const buffer = await downloadTelegramFile(largest.file_id);
        sent = await wa.send(jid, { image: buffer, caption }, quoted);
      } else if (message.video) {
        const buffer = await downloadTelegramFile(message.video.file_id);
        sent = await wa.send(jid, { video: buffer, caption, mimetype: message.video.mime_type }, quoted);
      } else if (message.animation) {
        const buffer = await downloadTelegramFile(message.animation.file_id);
        sent = await wa.send(jid, { video: buffer, caption, gifPlayback: true }, quoted);
      } else if (message.voice) {
        const buffer = await downloadTelegramFile(message.voice.file_id);
        sent = await wa.send(jid, { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' }, quoted);
      } else if (message.audio) {
        const buffer = await downloadTelegramFile(message.audio.file_id);
        sent = await wa.send(
          jid,
          { audio: buffer, ptt: false, mimetype: message.audio.mime_type ?? 'audio/mpeg' },
          quoted,
        );
      } else if (message.document) {
        const buffer = await downloadTelegramFile(message.document.file_id);
        sent = await wa.send(
          jid,
          {
            document: buffer,
            caption,
            fileName: message.document.file_name ?? 'dokumen',
            mimetype: message.document.mime_type ?? 'application/octet-stream',
          },
          quoted,
        );
      } else if (message.sticker) {
        const buffer = await downloadTelegramFile(message.sticker.file_id);
        sent = await wa.send(jid, { sticker: buffer }, quoted);
      } else if (message.location) {
        sent = await wa.send(
          jid,
          {
            location: {
              degreesLatitude: message.location.latitude,
              degreesLongitude: message.location.longitude,
            },
          },
          quoted,
        );
      } else if (message.contact) {
        const phone = normalizePhone(message.contact.phone_number);
        const name = [message.contact.first_name, message.contact.last_name].filter(Boolean).join(' ');
        const vcard = [
          'BEGIN:VCARD',
          'VERSION:3.0',
          `FN:${name}`,
          phone ? `TEL;type=CELL;type=VOICE;waid=${phone}:+${phone}` : `TEL:${message.contact.phone_number}`,
          'END:VCARD',
        ].join('\n');
        sent = await wa.send(jid, { contacts: { displayName: name, contacts: [{ vcard }] } }, quoted);
      } else if (message.poll) {
        sent = await wa.send(
          jid,
          {
            poll: {
              name: message.poll.question,
              values: message.poll.options.map((option) => option.text),
              selectableCount: message.poll.allows_multiple_answers ? 0 : 1,
            },
          },
          quoted,
        );
      } else {
        await ctx.reply('Tipe pesan ini belum bisa diteruskan ke WhatsApp.');
        return;
      }
    } finally {
      await wa.sendPresence('paused', jid).catch(() => {});
    }

    store.setActiveChat(jid);
    store.upsertChat(jid, { lastAt: Date.now(), lastKey: sent?.key, unread: 0 });
    // Peta pesan Telegram lu -> pesan WhatsApp, untuk /edit /delete /react via reply.
    store.rememberMessage(message.message_id, { jid, key: sent?.key, fromMe: true, waMessage: sent });
    await bot.api
      .setMessageReaction(ctx.chat.id, message.message_id, [{ type: 'emoji', emoji: '👍' }])
      .catch(() => {});
  });

  return bot;
}
