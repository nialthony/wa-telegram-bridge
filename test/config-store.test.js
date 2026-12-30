import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { Store } from '../src/store.js';

test('loadConfig gagal keras saat variabel wajib kosong', () => {
  assert.throws(() => loadConfig({}), /TELEGRAM_BOT_TOKEN kosong/);
  assert.throws(
    () => loadConfig({ TELEGRAM_BOT_TOKEN: '123456:ABC-def' }),
    /OWNER_TELEGRAM_ID kosong/,
  );
  assert.throws(
    () =>
      loadConfig({
        TELEGRAM_BOT_TOKEN: '123456:ABC-def',
        OWNER_TELEGRAM_ID: '@username',
      }),
    /harus angka/,
  );
});

test('loadConfig mendeteksi nama variabel nyaris benar', () => {
  assert.throws(
    () =>
      loadConfig({
        TELEGRAM_TOKEN: '123456:ABC-def',
        OWNER_TELEGRAM_ID: '12345',
      }),
    /TELEGRAM_BOT_TOKEN/,
  );
});

test('loadConfig membaca nilai valid tanpa membocorkan token di error', () => {
  const config = loadConfig(
    { TELEGRAM_BOT_TOKEN: '123456:ABC-def', OWNER_TELEGRAM_ID: '12345' },
    '/tmp/repo',
  );
  assert.equal(config.ownerId, 12345);
  assert.equal(config.forwardStatus, false);
  assert.equal(config.autoRejectCalls, true);
});

test('Store menyimpan dan memuat ulang chat, peta pesan, chat aktif', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wa-bridge-test-'));
  const file = path.join(dir, 'store.json');
  const store = await new Store(file).load();
  store.upsertChat('6281234567890@s.whatsapp.net', {
    name: 'Budi',
    phone: '6281234567890',
    lastAt: 1000,
  });
  store.upsertChat('120363000000000000@g.us', {
    name: 'Grup Keluarga',
    isGroup: true,
    lastAt: 2000,
  });
  store.setActiveChat('6281234567890@s.whatsapp.net');
  store.rememberMessage(42, {
    jid: '6281234567890@s.whatsapp.net',
    key: { id: 'ABC', remoteJid: '6281234567890@s.whatsapp.net', fromMe: false },
    fromMe: false,
  });
  await store.save();

  const reloaded = await new Store(file).load();
  assert.equal(reloaded.recentChats()[0].name, 'Grup Keluarga');
  assert.equal(reloaded.searchChats('budi')[0].phone, '6281234567890');
  assert.equal(reloaded.activeChat, '6281234567890@s.whatsapp.net');
  assert.equal(reloaded.lookupMessage(42).key.id, 'ABC');
  assert.ok((await readFile(file, 'utf8')).includes('Grup Keluarga'));
});
