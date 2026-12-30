import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escapeHtml,
  extractWaContent,
  normalizePhone,
  phoneFromVcard,
  phoneToJid,
  senderInfo,
} from '../src/format.js';

test('normalizePhone menangani format Indonesia', () => {
  assert.equal(normalizePhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizePhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizePhone('6281234567890'), '6281234567890');
  assert.equal(normalizePhone('123'), null);
  assert.equal(phoneToJid('081234567890'), '6281234567890@s.whatsapp.net');
});

test('escapeHtml aman untuk parse_mode HTML Telegram', () => {
  assert.equal(escapeHtml('<b>a & b</b>'), '&lt;b&gt;a &amp; b&lt;/b&gt;');
});

test('extractWaContent membaca teks, media, lokasi, polling', () => {
  assert.deepEqual(
    extractWaContent({ message: { conversation: 'halo' } }).kind,
    'text',
  );
  const image = extractWaContent({
    message: { imageMessage: { caption: 'foto', mimetype: 'image/jpeg' } },
  });
  assert.equal(image.kind, 'image');
  assert.equal(image.caption, 'foto');
  const voice = extractWaContent({
    message: { audioMessage: { ptt: true, mimetype: 'audio/ogg' } },
  });
  assert.equal(voice.kind, 'voice');
  const location = extractWaContent({
    message: { locationMessage: { degreesLatitude: -7.7, degreesLongitude: 110.6 } },
  });
  assert.equal(location.kind, 'location');
  const poll = extractWaContent({
    message: {
      pollCreationMessageV3: {
        name: 'Makan apa?',
        options: [{ optionName: 'Bakso' }, { optionName: 'Sate' }],
      },
    },
  });
  assert.deepEqual(poll.options, ['Bakso', 'Sate']);
});

test('extractWaContent membuka bungkus ephemeral dan menandai view-once', () => {
  const ephemeral = extractWaContent({
    message: { ephemeralMessage: { message: { conversation: 'rahasia' } } },
  });
  assert.equal(ephemeral.text, 'rahasia');
  const viewOnce = extractWaContent({
    message: {
      viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } },
    },
  });
  assert.equal(viewOnce.kind, 'image');
  assert.equal(viewOnce.viewOnce, true);
});

test('senderInfo membaca nomor asli di balik LID', () => {
  const info = senderInfo({
    pushName: 'Budi',
    key: {
      remoteJid: '123456789@lid',
      remoteJidAlt: '6281234567890@s.whatsapp.net',
      fromMe: false,
    },
  });
  assert.equal(info.phone, '6281234567890');
  assert.equal(info.group, false);
  const group = senderInfo({
    key: {
      remoteJid: '120363000000000000@g.us',
      participant: '987654321@lid',
      participantAlt: '6289876543210@s.whatsapp.net',
    },
  });
  assert.equal(group.group, true);
  assert.equal(group.phone, '6289876543210');
});

test('phoneFromVcard mengambil waid', () => {
  assert.equal(
    phoneFromVcard('BEGIN:VCARD\nFN:Budi\nTEL;waid=6281234567890:+6281234567890\nEND:VCARD'),
    '6281234567890',
  );
});
