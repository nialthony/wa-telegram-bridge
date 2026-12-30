// Helper murni: JID, nomor telepon, dan ekstraksi isi pesan WhatsApp.
// Tidak ada efek samping di file ini supaya gampang diuji.

export function escapeHtml(text = '') {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function truncate(text = '', max = 3500) {
  const value = String(text);
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/**
 * Normalisasi nomor Indonesia/internasional ke format digit saja.
 * 0812... -> 62812..., +62 812... -> 62812...
 * Mengembalikan null kalau tidak masuk akal sebagai nomor.
 */
export function normalizePhone(input = '') {
  let digits = String(input).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  if (digits.length < 9 || digits.length > 15) return null;
  return digits;
}

export function phoneToJid(phone) {
  const normalized = normalizePhone(phone);
  return normalized ? `${normalized}@s.whatsapp.net` : null;
}

export function isGroupJid(jid = '') {
  return String(jid).endsWith('@g.us');
}

export function isStatusJid(jid = '') {
  return jid === 'status@broadcast';
}

export function isNewsletterJid(jid = '') {
  return String(jid).endsWith('@newsletter');
}

export function isLidJid(jid = '') {
  return String(jid).endsWith('@lid');
}

/** Nomor dari JID biasa. Untuk JID @lid hasilnya bukan nomor telepon. */
export function jidToPhone(jid = '') {
  const user = String(jid).split('@')[0].split(':')[0];
  return /^\d+$/.test(user) ? user : null;
}

/**
 * Info pengirim dari key pesan Baileys.
 * Baileys v7 memakai LID: remoteJid bisa @lid, nomor aslinya di remoteJidAlt.
 */
export function senderInfo(msg) {
  const key = msg?.key ?? {};
  const chatJid = key.remoteJid ?? '';
  const group = isGroupJid(chatJid);
  const participant = group ? (key.participant ?? '') : chatJid;
  const participantAlt = group ? (key.participantAlt ?? '') : (key.remoteJidAlt ?? '');
  const phoneJid = isLidJid(participant) ? participantAlt : participant;
  return {
    chatJid,
    group,
    participant,
    phone: jidToPhone(phoneJid),
    pushName: msg?.pushName?.trim() || null,
    fromMe: Boolean(key.fromMe),
  };
}

const WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
];

export function isViewOnce(message) {
  if (!message) return false;
  return Boolean(
    message.viewOnceMessage ||
      message.viewOnceMessageV2 ||
      message.viewOnceMessageV2Extension ||
      message.imageMessage?.viewOnce ||
      message.videoMessage?.viewOnce ||
      message.audioMessage?.viewOnce,
  );
}

/** Buka bungkus ephemeral/view-once/dokumen-caption sampai pesan intinya. */
export function unwrapMessage(message) {
  let current = message ?? {};
  for (let depth = 0; depth < 6; depth += 1) {
    const wrapper = WRAPPER_KEYS.find((key) => current[key]?.message);
    if (!wrapper) break;
    current = current[wrapper].message;
  }
  return current;
}

function contextInfoOf(content) {
  for (const value of Object.values(content ?? {})) {
    if (value && typeof value === 'object' && value.contextInfo) return value.contextInfo;
  }
  return null;
}

/**
 * Ubah pesan WhatsApp (WAMessage) jadi bentuk sederhana untuk diteruskan.
 * kind: text | image | video | audio | voice | document | sticker |
 *       location | contact | poll | reaction | protocol | unknown
 */
export function extractWaContent(msg) {
  const raw = msg?.message ?? {};
  const viewOnce = isViewOnce(raw);
  const content = unwrapMessage(raw);
  const context = contextInfoOf(content);
  const quoted = context?.quotedMessage
    ? extractWaContent({ message: context.quotedMessage, key: {} })
    : null;
  const base = { viewOnce, quoted, mentionedJids: context?.mentionedJid ?? [] };

  if (content.conversation) return { ...base, kind: 'text', text: content.conversation };
  if (content.extendedTextMessage?.text) {
    return { ...base, kind: 'text', text: content.extendedTextMessage.text };
  }
  if (content.imageMessage) {
    return {
      ...base,
      kind: 'image',
      caption: content.imageMessage.caption ?? '',
      mimetype: content.imageMessage.mimetype,
    };
  }
  if (content.videoMessage) {
    return {
      ...base,
      kind: 'video',
      caption: content.videoMessage.caption ?? '',
      mimetype: content.videoMessage.mimetype,
      gif: Boolean(content.videoMessage.gifPlayback),
    };
  }
  if (content.audioMessage) {
    return {
      ...base,
      kind: content.audioMessage.ptt ? 'voice' : 'audio',
      mimetype: content.audioMessage.mimetype,
      seconds: content.audioMessage.seconds,
    };
  }
  if (content.documentMessage) {
    return {
      ...base,
      kind: 'document',
      caption: content.documentMessage.caption ?? '',
      mimetype: content.documentMessage.mimetype,
      fileName: content.documentMessage.fileName ?? 'dokumen',
    };
  }
  if (content.stickerMessage) return { ...base, kind: 'sticker', mimetype: 'image/webp' };
  if (content.locationMessage || content.liveLocationMessage) {
    const loc = content.locationMessage ?? content.liveLocationMessage;
    return {
      ...base,
      kind: 'location',
      latitude: loc.degreesLatitude,
      longitude: loc.degreesLongitude,
      name: loc.name ?? '',
      address: loc.address ?? '',
      live: Boolean(content.liveLocationMessage),
    };
  }
  if (content.contactMessage) {
    return {
      ...base,
      kind: 'contact',
      displayName: content.contactMessage.displayName ?? 'Kontak',
      vcard: content.contactMessage.vcard ?? '',
    };
  }
  if (content.contactsArrayMessage?.contacts?.length) {
    const first = content.contactsArrayMessage.contacts[0];
    return {
      ...base,
      kind: 'contact',
      displayName: first.displayName ?? 'Kontak',
      vcard: first.vcard ?? '',
      extraCount: content.contactsArrayMessage.contacts.length - 1,
    };
  }
  const poll =
    content.pollCreationMessage ?? content.pollCreationMessageV2 ?? content.pollCreationMessageV3;
  if (poll) {
    return {
      ...base,
      kind: 'poll',
      text: poll.name ?? 'Polling',
      options: (poll.options ?? []).map((option) => option.optionName).filter(Boolean),
    };
  }
  if (content.reactionMessage) {
    return {
      ...base,
      kind: 'reaction',
      text: content.reactionMessage.text ?? '',
      targetKey: content.reactionMessage.key ?? null,
    };
  }
  if (content.protocolMessage) {
    const type = content.protocolMessage.type;
    // type 0 = revoke (dihapus), 14 = edit pesan
    return {
      ...base,
      kind: 'protocol',
      protocolType: type,
      editedText:
        content.protocolMessage.editedMessage?.conversation ??
        content.protocolMessage.editedMessage?.extendedTextMessage?.text ??
        '',
      targetKey: content.protocolMessage.key ?? null,
    };
  }
  if (content.buttonsResponseMessage || content.listResponseMessage || content.templateButtonReplyMessage) {
    const text =
      content.buttonsResponseMessage?.selectedDisplayText ??
      content.listResponseMessage?.title ??
      content.templateButtonReplyMessage?.selectedDisplayText ??
      '';
    return { ...base, kind: 'text', text };
  }
  return { ...base, kind: 'unknown', text: '' };
}

/** Ambil nomor dari vCard kontak WhatsApp, kalau ada. */
export function phoneFromVcard(vcard = '') {
  const match = String(vcard).match(/waid=(\d+)/i) ?? String(vcard).match(/TEL[^:]*:([+\d\s-]+)/i);
  return match ? normalizePhone(match[1]) : null;
}

export function chatLabel(chat, fallbackJid = '') {
  if (chat?.name) return chat.name;
  if (chat?.phone) return `+${chat.phone}`;
  const jid = chat?.jid ?? fallbackJid;
  if (isGroupJid(jid)) return 'Grup WhatsApp';
  const phone = jidToPhone(jid);
  return phone && !isLidJid(jid) ? `+${phone}` : 'Chat WhatsApp';
}
