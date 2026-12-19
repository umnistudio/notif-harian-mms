/**
 * Worker: notif-harian-mms
 * Mengirim dua jenis WhatsApp lewat Fonnte, tanpa perlu web dibuka:
 *   1. Reminder Agenda: 30 menit sebelum jam agenda.
 *   2. Reminder Amalan Sunnah: pukul 09.00 WIB pada hari amalan.
 *
 * Data dibaca dari Firestore: shared/ht_notif_harian (ditulis otomatis oleh web).
 *
 * Cron Trigger : setiap 5 menit (ekspresi cron: lihat catatan setup)
 * Secrets      : BOT_EMAIL, BOT_PASSWORD, FONNTE_TOKEN
 */

const API_KEY = 'AIzaSyBUzXiLImy01GiucBuzIe4ePfJna18s9vI';
const PROJECT = 'humas-mms-tracker';
const WIB_MS = 7 * 3600 * 1000;
const TICK_MS = 5 * 60 * 1000;
const LEAD_MS = 30 * 60 * 1000;

const HARI = ['Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(run(event.scheduledTime, env));
  },
  // Buka URL Worker untuk cek cepat bahwa Worker aktif.
  async fetch() {
    return new Response('notif-harian-mms aktif');
  },
};

async function run(ts, env) {
  const token = await login(env);
  if (!token) return;
  const reg = await readRegistry(token);
  if (!reg) return;

  await kirimAgenda(ts, reg, env);
  await kirimAmalan(ts, reg, env);
}

/* ---------- Reminder Agenda: 30 menit sebelum ---------- */
async function kirimAgenda(ts, reg, env) {
  const penerima = nomor(reg.rcvAgenda);
  if (!penerima.length) return;

  // Jendela tepat satu putaran cron, jadi setiap agenda hanya terkirim sekali.
  const jatuhTempo = (reg.agenda || []).filter((a) => {
    const mulai = Date.parse(`${a.tgl}T${a.jam}:00+07:00`);
    if (Number.isNaN(mulai)) return false;
    const kirimPada = mulai - LEAD_MS;
    return kirimPada > ts - TICK_MS && kirimPada <= ts;
  });
  if (!jatuhTempo.length) return;

  // Agenda dengan jam yang sama digabung dalam satu pesan.
  const perJam = {};
  jatuhTempo.forEach((a) => {
    const k = `${a.tgl} ${a.jam}`;
    (perJam[k] = perJam[k] || []).push(a);
  });

  for (const k of Object.keys(perJam)) {
    const list = perJam[k];
    const jam = list[0].jam.replace(':', '.');
    const baris = list
      .map((a) => `• *${a.judul}*${a.ket ? `\n   ${a.ket}` : ''}`)
      .join('\n');
    const pesan = `*Reminder Agenda — 30 Menit Lagi*\n\nPukul ${jam} WIB\n${baris}\n\nSemoga dimudahkan dan diberkahi.`;
    await kirimWA(env, penerima, pesan);
  }
}

/* ---------- Reminder Amalan Sunnah: 09.00 WIB ---------- */
async function kirimAmalan(ts, reg, env) {
  const penerima = nomor(reg.rcvAmalan);
  if (!penerima.length) return;

  const wib = new Date(ts + WIB_MS);
  if (wib.getUTCHours() !== 9 || wib.getUTCMinutes() >= 5) return;

  const iso = wib.toISOString().slice(0, 10);
  const hariIni = reg.amalan && reg.amalan[iso];
  if (!hariIni || !hariIni.items || !hariIni.items.length) return;

  const butir = hariIni.items.map((x) => `• ${x}`).join('\n');
  const pesan = `*Reminder Amalan Sunnah*\n\nHari ini, ${hariIni.lbl}:\n${butir}\n\nSemoga Allah mudahkan dan terima amalan kita.`;
  await kirimWA(env, penerima, pesan);
}

/* ---------- Helper ---------- */
function nomor(arr) {
  return [...new Set((arr || []).map((u) => String(u.wa || '').replace(/\D/g, '')).filter(Boolean))];
}

async function login(env) {
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: env.BOT_EMAIL,
          password: env.BOT_PASSWORD,
          returnSecureToken: true,
        }),
      }
    );
    const j = await r.json();
    if (!j.idToken) console.warn('Login bot gagal:', JSON.stringify(j.error || j));
    return j.idToken || null;
  } catch (e) {
    console.warn('Login bot error:', e);
    return null;
  }
}

async function readRegistry(token) {
  try {
    const r = await fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/shared/ht_notif_harian`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const d = await r.json();
    const str = d.fields && d.fields.json && d.fields.json.stringValue;
    return str ? JSON.parse(str) : null;
  } catch (e) {
    console.warn('Gagal membaca data notifikasi harian:', e);
    return null;
  }
}

async function kirimWA(env, numbers, message) {
  try {
    const body = new FormData();
    body.append('target', numbers.join(','));
    body.append('message', message);
    body.append('countryCode', '62');
    const r = await fetch('https://api.fonnte.com/send', {
      method: 'POST',
      headers: { Authorization: env.FONNTE_TOKEN },
      body,
    });
    const j = await r.json().catch(() => null);
    if (!j || j.status === false) console.warn('Fonnte menolak:', JSON.stringify(j));
  } catch (e) {
    console.warn('Gagal mengirim WA:', e);
  }
}
