# WA-Telegram Bridge

Bot Telegram pribadi untuk memakai WhatsApp dari Telegram. Login cukup scan QR
dari chat Telegram, pesan WhatsApp masuk diteruskan ke Telegram, dan balasan dari
Telegram terkirim ke WhatsApp.

Satu bot untuk satu pemilik. Hanya `OWNER_TELEGRAM_ID` yang boleh memakai bot,
dan QR login hanya dikirim ke pemilik itu.

## Fitur

Navigasi pakai inline button:

- Menu utama: cek status koneksi, login scan QR, chat terakhir, grup, kontak,
  chat aktif, bantuan, logout
- Halaman status koneksi WhatsApp dengan tombol refresh
- Daftar chat/grup/kontak berpaginasi, tekan untuk membuka menu chat
- Menu per chat: jadikan chat aktif, tandai dibaca, profil, foto profil,
  status mengetik, info grup, link undangan, arsip, senyapkan, sematkan,
  blokir, dan aksi lanjutan
- Tombol Balas, Tandai dibaca, Profil, Menu chat di setiap pesan masuk

Chat dua arah:

- Masuk: teks, foto, video, GIF, voice note, audio, dokumen, stiker, lokasi,
  kontak, polling (tampil), reaksi, notifikasi edit/hapus, channel, dan status
  (opsional, default mati)
- Keluar: teks, foto, video, animasi, voice note, audio, dokumen, stiker,
  lokasi, kontak, polling
- Reply pesan di Telegram terkirim sebagai quote di WhatsApp
- Chat aktif: pilih sekali, lalu kirim pesan/media biasa tanpa reply
- Reply pesan sendiri lalu `/react`, `/edit`, atau `/delete`
- Profil dan foto profil, info grup dan link undangan
- Ganti nama/about profil sendiri, posting status teks
- Panggilan masuk diberi tahu ke Telegram (tidak bisa dijawab dari bridge,
  bisa ditolak otomatis)

Yang tidak bisa: menjawab panggilan suara/video, vote polling, membuka media
sekali lihat (sengaja tidak dibuka), dan media di atas batas bot Telegram
(sekitar 50 MB) hanya diberi tahu.

## Cara jalan

Butuh Node.js 20+.

1. Buat bot Telegram lewat [@BotFather](https://t.me/BotFather), simpan tokennya.
2. Cek ID numerik Telegram lu lewat [@userinfobot](https://t.me/userinfobot),
   atau jalankan bot lalu kirim `/id`.
3. Salin konfigurasi dan isi:

```bash
cp .env.example .env
# isi TELEGRAM_BOT_TOKEN dan OWNER_TELEGRAM_ID
npm install
npm start
```

4. Buka bot Telegram lu, kirim `/start`, tekan **Login scan QR**.
5. Scan QR yang muncul dari HP: WhatsApp, Pengaturan, Perangkat tertaut,
   Tautkan perangkat.

Sesi tersimpan di `auth_info_baileys/`, data chat di `data/`. Keduanya
sensitif, sudah masuk `.gitignore`, jangan pernah di-commit atau dibagikan.
QR login setara kunci sesi WhatsApp, jangan bagikan ke siapa pun.

## Perintah

`/start` `/menu` `/login` `/logout` `/status` `/chats` `/groups` `/contacts`
`/to` `/send` `/active` `/read` `/react` `/edit` `/delete` `/profile` `/pp`
`/groupinfo` `/invite` `/typing` `/archive` `/unarchive` `/mute` `/unmute`
`/pin` `/unpin` `/block` `/unblock` `/myname` `/myabout` `/poststatus`
`/help` `/id`

Kirim `/help` di bot untuk panduan lengkap.

## Konfigurasi

Lihat `.env.example`. Opsi penting: `FORWARD_STATUS`, `FORWARD_OWN_MESSAGES`,
`AUTO_REJECT_CALLS`, `MARK_READ_ON_FORWARD`, `DATA_DIR`, `AUTH_DIR`.

## Peringatan

Bridge ini memakai [Baileys](https://github.com/WhiskeySockets/Baileys),
klien WhatsApp Web tidak resmi. Ini melanggar ketentuan WhatsApp dan nomor
bisa dibatasi atau diblokir, apalagi kalau dipakai spam/broadcast. Pakai
dengan risiko sendiri, sebaiknya nomor cadangan dulu untuk uji coba.
Jangan jalankan dua instance dengan sesi yang sama.

## Tes

```bash
npm test
npm run check
```

## Lisensi

MIT
