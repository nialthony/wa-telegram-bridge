import path from 'node:path';

function parseBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (['true', '1', 'yes', 'on'].includes(String(value).toLowerCase())) return true;
  if (['false', '0', 'no', 'off'].includes(String(value).toLowerCase())) return false;
  return fallback;
}

/**
 * Baca konfigurasi dari environment.
 * Gagal keras (fail loudly) kalau variabel wajib kosong atau formatnya salah,
 * supaya tidak ada fallback diam-diam ke akun/token yang salah.
 * Nilai token tidak pernah dimasukkan ke pesan error.
 */
export function loadConfig(env = process.env, rootDir = process.cwd()) {
  const problems = [];

  const telegramToken = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!telegramToken) {
    problems.push('TELEGRAM_BOT_TOKEN kosong. Buat bot lewat @BotFather lalu isi tokennya di .env');
  } else if (!/^\d+:[A-Za-z0-9_-]+$/.test(telegramToken)) {
    problems.push('TELEGRAM_BOT_TOKEN formatnya tidak dikenal (harusnya seperti 123456:ABC-DEF...)');
  }

  const ownerRaw = (env.OWNER_TELEGRAM_ID ?? '').trim();
  const ownerId = Number(ownerRaw);
  if (!ownerRaw) {
    problems.push('OWNER_TELEGRAM_ID kosong. Isi ID numerik Telegram lu (cek lewat @userinfobot)');
  } else if (!Number.isSafeInteger(ownerId) || ownerId <= 0) {
    problems.push('OWNER_TELEGRAM_ID harus angka ID Telegram, bukan username');
  }

  // Deteksi nama variabel yang nyaris benar, sumber bug klasik.
  for (const key of Object.keys(env)) {
    if (/^TELEGRAM_?TOKEN$/i.test(key) && key !== 'TELEGRAM_BOT_TOKEN') {
      problems.push(`Ada variabel ${key}, yang dibaca program adalah TELEGRAM_BOT_TOKEN`);
    }
    if (/^OWNER_?ID$/i.test(key) && key !== 'OWNER_TELEGRAM_ID') {
      problems.push(`Ada variabel ${key}, yang dibaca program adalah OWNER_TELEGRAM_ID`);
    }
  }

  if (problems.length > 0) {
    throw new Error(`Konfigurasi belum beres:\n- ${problems.join('\n- ')}`);
  }

  return {
    telegramToken,
    ownerId,
    dataDir: path.resolve(rootDir, env.DATA_DIR?.trim() || 'data'),
    authDir: path.resolve(rootDir, env.AUTH_DIR?.trim() || 'auth_info_baileys'),
    forwardStatus: parseBool(env.FORWARD_STATUS, false),
    forwardOwnMessages: parseBool(env.FORWARD_OWN_MESSAGES, true),
    autoRejectCalls: parseBool(env.AUTO_REJECT_CALLS, true),
    markReadOnForward: parseBool(env.MARK_READ_ON_FORWARD, false),
    logLevel: env.LOG_LEVEL?.trim() || 'info',
  };
}
