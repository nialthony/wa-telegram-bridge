import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { Store } from './store.js';
import { WhatsAppBridge } from './whatsapp.js';
import { COMMANDS, createTelegramBot } from './telegram.js';

const rootDir = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));

let config;
try {
  config = loadConfig(process.env, rootDir);
} catch (err) {
  console.error(`[config] ${err.message}`);
  console.error('[config] Salin .env.example jadi .env lalu isi. Jangan paste token ke chat mana pun.');
  process.exit(1);
}

const store = await new Store(path.join(config.dataDir, 'store.json')).load();
const wa = new WhatsAppBridge({ authDir: config.authDir, logLevel: config.logLevel });
const bot = createTelegramBot({ config, store, wa });

wa.on('error', (err) => console.error('[wa] error:', err.message));

await bot.api.setMyCommands(
  COMMANDS.map(([command, description]) => ({ command, description })),
).catch((err) => console.error('[tg] gagal set daftar perintah:', err.message));

const me = await bot.api.getMe();
console.log(`[tg] Bot @${me.username} jalan. Pemilik: ${config.ownerId}`);
console.log('[wa] Kirim /login ke bot Telegram untuk scan QR WhatsApp.');

// Kalau sesi WhatsApp sudah pernah login, sambungkan lagi otomatis.
wa.connect().catch((err) => console.error('[wa] gagal connect awal:', err.message));

const shutdown = async (signal) => {
  console.log(`[info] ${signal}, berhenti…`);
  await store.save().catch(() => {});
  await bot.stop().catch(() => {});
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

await bot.start({
  drop_pending_updates: true,
  onStart: () => console.log('[tg] Polling Telegram mulai.'),
});
