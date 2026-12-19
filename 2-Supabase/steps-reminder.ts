// JPR Coach · función steps-reminder
// Cada hora la llama la base de datos (pg_cron). A la hora elegida (21:00 por defecto, hora de Madrid)
// manda un aviso al móvil a cada cliente con Salud conectada que no llega a la meta de pasos.
// También felicita el cumpleaños a cada cliente activo el día que cumple años.
// Y manda Navidad (24 dic) y Año Nuevo (31 dic) a las 18:00 de Madrid a cada cliente activo.
// También sirve para que un usuario se mande un aviso de prueba a sí mismo ({"test": true} con su sesión).
// Verify JWT desactivado: comprueba la clave del cron o la sesión del usuario por su cuenta.
import { createClient } from 'npm:@supabase/supabase-js@2';

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(p); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; } return out;
};
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

async function vapidHeader(endpoint: string, subject: string, pub: string, priv: string) {
  const raw = unb64u(pub);
  const jwk = { kty: 'EC', crv: 'P-256', d: priv, x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${pub}`;
}

async function encryptPayload(p256dh: string, auth: string, payload: Uint8Array, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);
  return concat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

type Sub = { endpoint: string; p256dh: string; auth: string };
async function sendPush(sub: Sub, data: unknown, vapid: { publicKey: string; privateKey: string; subject: string }, ttl = 6 * 3600) {
  const body = await encryptPayload(sub.p256dh, sub.auth, enc.encode(JSON.stringify(data)));
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, vapid.subject, vapid.publicKey, vapid.privateKey),
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'normal',
    },
    body,
  });
  return { status: res.status, ok: res.ok, gone: res.status === 404 || res.status === 410, text: res.ok ? '' : (await res.text()).slice(0, 200) };
}

const URL_ = Deno.env.get('SUPABASE_URL')!;
const sb = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const VAPID = { publicKey: Deno.env.get('VAPID_PUBLIC_KEY')!, privateKey: Deno.env.get('VAPID_PRIVATE_KEY')!, subject: 'https://n2wh4yyffb-dot.github.io/jpr-coach/' };
const CRON_KEY = Deno.env.get('CRON_KEY') || '';
const APP_URL = 'https://n2wh4yyffb-dot.github.io/jpr-coach/';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
const fmt = (n: number) => new Intl.NumberFormat('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions).format(Math.round(n));
const madrid = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, hm: `${p.hour}:${p.minute}` };
};

async function pushTo(userId: string, data: Record<string, unknown>) {
  const { data: subs } = await sb.from('push_subs').select('id, endpoint, p256dh, auth').eq('user_id', userId);
  let sent = 0;
  for (const s of subs || []) {
    try {
      const r = await sendPush(s, data, VAPID);
      if (r.ok) { sent++; await sb.from('push_subs').update({ last_ok_at: new Date().toISOString() }).eq('id', s.id); }
      else if (r.gone) await sb.from('push_subs').delete().eq('id', s.id);
      else console.log('push', r.status, r.text);
    } catch (e) { console.log('push error', String(e)); }
  }
  return { subs: (subs || []).length, sent };
}

// ---------- Aviso de check-in (día y frecuencia según la Ficha del cliente o, si no, día general y su programa) ----------
// El día de revisión de cada cliente (checkin_freq[clientId].day; si no tiene, el general checkin_day),
// a la hora elegida, aviso al móvil a quien aún no lo ha enviado (si ese día también le tocan fotos
// según el programa, el aviso lo dice). Si al día siguiente sigue sin enviarlo, mensaje automático
// en su chat (como enviado por el coach) + aviso al móvil; y a los 3 días, otro mensaje + aviso.
// Después, nada más en esa ventana. Solo clientes activos y solo en la ventana que les toca
// (cada semana, cada 2 o cada 4 según ficha/programa).
// Sin duplicados aunque el cron pase varias veces: app_settings.checkin_reminder_log
// {clientId: {fechaInicioVentana: {d0: 'push', d1: idMensaje, d3: idMensaje}}}.
// Los ids d1/d3 los usa la app para que el recordatorio automático NO cuente como respuesta
// del coach en la cola de revisiones ni tape un mensaje del cliente sin contestar.
// Textos editables en Perfil del coach: checkin_reminder_message (día siguiente) y
// checkin_reminder_message2 (a los 3 días), con {nombre}; vacío = texto por defecto.
// Si la pasada de la hora elegida fallara, sale en la siguiente del mismo día (el log evita repetir).
const CK_REMINDER_DEFAULT = 'Hola {nombre}, te falta el check-in de esta semana. Cuando puedas mándamelo por la app y te reviso cómo vas. Si esta semana no puedes hacerlo, dímelo y lo dejamos para la siguiente.';
const CK_REMINDER2_DEFAULT = 'Hola {nombre}, todavía me falta tu check-in de esta semana. Cuando puedas mándamelo por la app y te reviso cómo vas. Si esta semana no puedes hacerlo, dímelo y lo dejamos para la siguiente.';
const pd = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
function ckWindow(day: string, dow: number, f?: { every?: number | string; from?: string }) {
  const d = pd(day); let back = (d.getUTCDay() - dow + 7) % 7;
  const every = f && +(f.every ?? 1) > 1 && f.from ? +f.every! : 1;
  if (every > 1) {
    const last = new Date(d.getTime() - back * 864e5);
    const wk = Math.round((last.getTime() - pd(f!.from!).getTime()) / 864e5 / 7);
    back += 7 * (((wk % every) + every) % every);
  }
  return { start: isoDay(new Date(d.getTime() - back * 864e5)), back, every };
}
// Reglas según el plan (nombre en Pagos). Igual que PLAN_RULES en app.js: si añades un plan allí, añádelo aquí.
const PLAN_RULES = [{ re: /basic/, every: 2, photos: 4 }, { re: /premium/, every: 4, photos: 4 }];
// Catálogo por defecto (igual que PROG_DEFAULT en app.js). Si el coach edita sus programas en la app, manda app_settings.program_catalog.
const PROG_DEFAULT = [
  { name: 'Program Basic Nutrición', every: 2, photos: 4 },
  { name: 'Program Basic Nutrición Afiliados', every: 1, photos: 4 },
  { name: 'Program Premium', every: 4, photos: 4 },
  { name: 'Program Platinum', every: 1, photos: 2 },
  { name: 'Program Partner', every: 1, photos: 2 },
  { name: 'Program Pro', every: 1, photos: 2 },
];
const CK_ANCHOR = '2026-11-23';
const normS = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
async function checkinReminders(now: ReturnType<typeof madrid>, force = false) {
  const { data: st } = await sb.from('app_settings').select('key, value')
    .in('key', ['checkin_reminder', 'checkin_hour', 'checkin_day', 'checkin_freq', 'client_program', 'program_catalog',
      'checkin_reminder_message', 'checkin_reminder_message2', 'checkin_reminder_log']);
  const set = Object.fromEntries((st || []).map(x => [x.key, x.value]));
  const on = (set.checkin_reminder ?? 'on') !== 'off';
  const hour = Math.min(23, Math.max(0, parseInt(set.checkin_hour ?? '10')));
  if (!force && (!on || now.hour < hour)) return { skip: `no toca (aviso a las ${hour}:00${on ? '' : ', desactivado'})` };
  const dowN = parseInt(set.checkin_day ?? '1'); const dow = dowN >= 0 && dowN <= 6 ? dowN : 1;
  let freq: Record<string, { every?: number; from?: string; day?: number }> = {};
  try { freq = JSON.parse(set.checkin_freq || '{}') || {}; } catch { /* sin datos */ }
  // Log anti-duplicados; se podan ventanas de hace más de 60 días para que no crezca sin fin.
  type CkLog = Record<string, Record<string, Record<string, string>>>;
  let log: CkLog = {};
  try { log = JSON.parse(set.checkin_reminder_log || '{}') || {}; } catch { /* sin datos */ }
  if (!log || typeof log !== 'object' || Array.isArray(log)) log = {};
  const cutoff = isoDay(new Date(pd(now.day).getTime() - 60 * 864e5));
  let logChanged = false;
  for (const cid of Object.keys(log)) {
    if (!log[cid] || typeof log[cid] !== 'object') { delete log[cid]; logChanged = true; continue; }
    for (const win of Object.keys(log[cid])) if (win < cutoff) { delete log[cid][win]; logChanged = true; }
    if (!Object.keys(log[cid]).length) { delete log[cid]; logChanged = true; }
  }
  const { data: clients } = await sb.from('profiles').select('id, full_name').eq('role', 'client').eq('status', 'active');
  const { data: bills } = await sb.from('billing').select('client_id, plan_name');
  let prog: Record<string, string> = {}; try { prog = JSON.parse(set.client_program || '{}') || {}; } catch { /* sin datos */ }
  let cat: { name: string; every?: number; photos?: number }[] = PROG_DEFAULT;
  try { const v = JSON.parse(set.program_catalog || 'null'); if (Array.isArray(v) && v.length) cat = v; } catch { /* sin datos */ }
  const ruleFor = (name: string) => { const n = normS(name), x = cat.find(p => normS(p.name) === n);
    if (x) return { every: +(x.every ?? 1) || 1, photos: +(x.photos ?? 2) || 2 };
    return PLAN_RULES.find(r => r.re.test(n)) || null; };
  const planOf = { ...Object.fromEntries((bills || []).map(b => [b.client_id, b.plan_name || ''])), ...prog };
  const text1 = String(set.checkin_reminder_message || '').trim() ? String(set.checkin_reminder_message) : CK_REMINDER_DEFAULT;
  const text2 = String(set.checkin_reminder_message2 || '').trim() ? String(set.checkin_reminder_message2) : CK_REMINDER2_DEFAULT;
  let coach: { id: string; full_name: string } | null | undefined; // se busca solo si hay que mandar mensaje al chat
  const out: unknown[] = [];
  for (const c of clients || []) {
    const rule = ruleFor(planOf[c.id] || '');
    const f = freq[c.id];
    const dowC = f && Number.isInteger(f.day) && f.day! >= 0 && f.day! <= 6 ? f.day! : dow;
    // La frecuencia manual de la Ficha manda solo si every está puesto; una entrada solo con day no pisa la del programa.
    const w = ckWindow(now.day, dowC, f && f.every != null ? f : (rule && rule.every > 1 ? { every: rule.every, from: CK_ANCHOR } : undefined));
    if (w.back !== 0 && w.back !== 1 && w.back !== 3) { out.push({ c: c.id, skip: 'hoy no toca' }); continue; }
    const tramo = 'd' + w.back;
    if (log[c.id]?.[w.start]?.[tramo]) { out.push({ c: c.id, skip: 'ya recordado en esta ventana' }); continue; }
    // Enviado = medidas de check-in guardadas en la ventana (peso o cintura, y sueño o energía),
    // igual que isCheckin en app.js. Cuenta aunque el mensaje del chat no llegara (caso Paco/Elena).
    const { data: mets } = await sb.from('body_metrics').select('weight_kg, waist_cm, sleep, energy')
      .eq('client_id', c.id).gte('date', w.start).lte('date', now.day);
    if ((mets || []).some(m => (m.weight_kg != null || m.waist_cm != null) && (m.sleep != null || m.energy != null))) { out.push({ c: c.id, skip: 'ya enviado' }); continue; }
    const { data: ph } = await sb.from('progress_photos').select('date').eq('client_id', c.id).order('date', { ascending: false }).limit(1);
    const lastPh = ph?.[0]?.date as string | undefined, pw = rule?.photos || 2;
    const photos = !lastPh || daysBetween(lastPh, now.day) >= pw * 7 - 3;
    const name = String(c.full_name || '').trim().split(/\s+/)[0];
    if (w.back === 0) {
      // Día que toca: solo aviso al móvil, como hasta ahora.
      const msg = { title: photos ? 'Hoy toca check-in y fotos' : 'Hoy toca tu check-in',
        body: `${name ? name + ', hoy' : 'Hoy'} toca tu check-in${photos ? ' con fotos' : ''}. Peso, medidas${photos ? ', fotos' : ''} y cómo ha ido la semana. Son ${photos ? 5 : 3} minutos.` };
      const r = await pushTo(c.id, { ...msg, url: APP_URL, tag: 'checkin-' + w.start });
      log[c.id] = { ...(log[c.id] || {}), [w.start]: { ...(log[c.id]?.[w.start] || {}), d0: 'push' } }; logChanged = true;
      out.push({ c: c.id, back: 0, every: w.every, photos, ...r });
      continue;
    }
    // Día siguiente (back=1) y a los 3 días (back=3): mensaje en el chat + aviso al móvil.
    if (coach === undefined) {
      const { data } = await sb.from('profiles').select('id, full_name').eq('role', 'coach').limit(1).maybeSingle();
      coach = data || null;
    }
    if (!coach) { out.push({ c: c.id, error: 'sin coach' }); continue; }
    const coachName = String(coach.full_name || 'tu coach').trim().split(/\s+/)[0];
    let body = (w.back === 1 ? text1 : text2).replace(/\{nombre\}/gi, name).replace(/\s+,/g, ',').trim();
    if (photos) body += ' Esta vez también tocan fotos: de frente, de perfil y de espalda.';
    const msgId = crypto.randomUUID();
    const { error } = await sb.from('messages').insert({ id: msgId, client_id: c.id, sender_id: coach.id, body });
    if (error) { out.push({ c: c.id, error: error.message }); continue; }
    const r = await pushTo(c.id, { title: `Mensaje de ${coachName}`,
      body: body.length > 160 ? body.slice(0, 157) + '…' : body, url: APP_URL + '?go=chat', tag: `checkin-pendiente-${w.start}-${tramo}` });
    log[c.id] = { ...(log[c.id] || {}), [w.start]: { ...(log[c.id]?.[w.start] || {}), [tramo]: msgId } }; logChanged = true;
    out.push({ c: c.id, back: w.back, every: w.every, photos, sent_msg: true, ...r });
  }
  if (logChanged) await sb.from('app_settings').upsert({ key: 'checkin_reminder_log', value: JSON.stringify(log), updated_at: new Date().toISOString() });
  return { results: out };
}

// ---------- Aviso para conectar Salud ----------
// A la hora elegida, a cada cliente activo sin Salud conectada le llega un mensaje del coach (en Mensajes) y un aviso al móvil.
// Se repite cada N días, como mucho NUDGE_MAX veces. Lo enviado se apunta en app_settings.health_nudge_log {cid: {last, n}}.
const NUDGE_MAX = 3;
const NUDGE_TEXT = 'Hola {nombre}, para ajustar mejor tu plan me ayuda mucho ver tus pasos, tu sueño y tus pulsaciones. Puedes compartirlos conmigo desde la app: entra en Perfil › Salud del iPhone y sigue los pasos. Son 2 minutos. Si tienes Android o te atascas, escríbeme por aquí y lo vemos.';
const daysBetween = (a: string, b: string) => Math.round((pd(b).getTime() - pd(a).getTime()) / 864e5);
async function healthNudge(now: ReturnType<typeof madrid>, force = false) {
  const { data: st } = await sb.from('app_settings').select('key, value').in('key', ['health_nudge', 'health_nudge_every', 'health_nudge_hour', 'health_nudge_text', 'health_nudge_skip', 'health_nudge_log']);
  const set = Object.fromEntries((st || []).map(x => [x.key, x.value]));
  const on = set.health_nudge === 'on';
  const hour = Math.min(23, Math.max(0, parseInt(set.health_nudge_hour ?? '12')));
  const every = Math.max(1, parseInt(set.health_nudge_every) || 7);
  if (!force && (!on || now.hour !== hour)) return { skip: `no toca (a las ${hour}:00${on ? '' : ', desactivado'})` };
  const parse = (v: string | undefined) => { try { return JSON.parse(v || '{}') || {}; } catch { return {}; } };
  const skip: Record<string, boolean> = parse(set.health_nudge_skip);
  const log: Record<string, { last: string; n: number }> = parse(set.health_nudge_log);
  const { data: coach } = await sb.from('profiles').select('id, full_name').eq('role', 'coach').limit(1).maybeSingle();
  if (!coach) return { error: 'sin coach' };
  const coachName = String(coach.full_name || 'tu coach').trim().split(/\s+/)[0];
  const { data: clients } = await sb.from('profiles').select('id, full_name').eq('role', 'client').eq('status', 'active');
  const { data: links } = await sb.from('health_links').select('client_id');
  const linked = new Set((links || []).map(l => l.client_id));
  const text = String(set.health_nudge_text || NUDGE_TEXT);
  const out: unknown[] = []; let changed = false;
  for (const c of clients || []) {
    if (linked.has(c.id) || skip[c.id]) continue;
    const lg = log[c.id];
    if (lg && (lg.n >= NUDGE_MAX || lg.last === now.day)) continue;
    if (!force && lg && daysBetween(lg.last, now.day) < every) continue;
    const name = String(c.full_name || '').trim().split(/\s+/)[0];
    const body = text.replace(/\{nombre\}/gi, name).replace(/\s+,/g, ',').trim();
    const { error } = await sb.from('messages').insert({ client_id: c.id, sender_id: coach.id, body });
    if (error) { out.push({ c: c.id, error: error.message }); continue; }
    const r = await pushTo(c.id, { title: `Mensaje de ${coachName}`, body: body.length > 160 ? body.slice(0, 157) + '…' : body, url: APP_URL, tag: 'salud-conectar' });
    log[c.id] = { last: now.day, n: (lg?.n || 0) + 1 }; changed = true;
    out.push({ c: c.id, sent_msg: true, n: log[c.id].n, ...r });
  }
  if (changed) await sb.from('app_settings').upsert({ key: 'health_nudge_log', value: JSON.stringify(log), updated_at: new Date().toISOString() });
  return { results: out };
}

// ---------- Felicitación de cumpleaños ----------
// El día del cumpleaños de cada cliente activo, a la hora elegida (9:00 por defecto, hora de Madrid),
// le llega un mensaje del coach en Mensajes y un aviso al móvil. Una vez al año por cliente:
// lo enviado se apunta en app_settings.birthday_log {clientId: año}, así aunque el cron pase
// cada hora no se repite. Si a la hora elegida la función no corrió, sale en la siguiente pasada
// del mismo día. Quien nació un 29 de febrero lo celebra el 28 en años no bisiestos.
// Ajustes (Perfil del coach): birthday (on/off), birthday_hour, birthday_text con {nombre} y {edad}.
const BIRTHDAY_DEFAULT = '¡Feliz cumpleaños, {nombre}! 🎂 Que tengas un día genial, rodeado de los tuyos. Hoy se celebra sin culpa: disfruta, que mañana seguimos a por ello. Un abrazo fuerte 💪';
function birthdayDue(birth: string | null | undefined, day: string) {
  const b = String(birth || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const [by, bm, bd] = b.split('-').map(Number), y = +day.slice(0, 4);
  const chk = new Date(Date.UTC(by, bm - 1, bd));
  if (chk.getUTCFullYear() !== by || chk.getUTCMonth() !== bm - 1 || chk.getUTCDate() !== bd) return null;
  if (b > day || by < y - 110) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const md = b.slice(5) === '02-29' && !leap ? '02-28' : b.slice(5);
  return day.slice(5) === md ? { age: y - by, year: y } : null;
}
async function birthdayMessages(now: ReturnType<typeof madrid>, force = false) {
  const { data: st } = await sb.from('app_settings').select('key, value').in('key', ['birthday', 'birthday_hour', 'birthday_text', 'birthday_log']);
  const set = Object.fromEntries((st || []).map(x => [x.key, x.value]));
  const on = set.birthday !== 'off';
  const hour = Math.min(23, Math.max(0, parseInt(set.birthday_hour ?? '9')));
  if (!force && (!on || now.hour < hour)) return { skip: `no toca (a las ${hour}:00${on ? '' : ', desactivado'})` };
  let log: Record<string, number> = {};
  try { log = JSON.parse(set.birthday_log || '{}') || {}; } catch { /* sin datos */ }
  const { data: coach } = await sb.from('profiles').select('id, full_name').eq('role', 'coach').limit(1).maybeSingle();
  if (!coach) return { error: 'sin coach' };
  const coachName = String(coach.full_name || 'tu coach').trim().split(/\s+/)[0];
  const { data: clients } = await sb.from('profiles').select('id, full_name, birth_date').eq('role', 'client').eq('status', 'active');
  const text = String(set.birthday_text || '').trim() ? String(set.birthday_text) : BIRTHDAY_DEFAULT;
  const out: unknown[] = []; let changed = false;
  for (const c of clients || []) {
    const due = birthdayDue(c.birth_date, now.day);
    if (!due) continue;
    if (log[c.id] === due.year) { out.push({ c: c.id, skip: 'ya felicitado este año' }); continue; }
    const name = String(c.full_name || '').trim().split(/\s+/)[0];
    const body = text.replace(/\{nombre\}/gi, name).replace(/\{edad\}/gi, String(due.age)).replace(/\s+,/g, ',').trim();
    const { error } = await sb.from('messages').insert({ client_id: c.id, sender_id: coach.id, body });
    if (error) { out.push({ c: c.id, error: error.message }); continue; }
    const r = await pushTo(c.id, { title: `Mensaje de ${coachName}`, body: body.length > 160 ? body.slice(0, 157) + '…' : body, url: APP_URL + '?go=chat', tag: 'cumpleanos-' + due.year });
    log[c.id] = due.year; changed = true;
    out.push({ c: c.id, sent_msg: true, age: due.age, ...r });
  }
  if (changed) await sb.from('app_settings').upsert({ key: 'birthday_log', value: JSON.stringify(log), updated_at: new Date().toISOString() });
  return { results: out };
}

// ---------- Navidad y Año Nuevo ----------
// El 24 y el 31 de diciembre, desde las 18:00 de Madrid, cada cliente activo recibe
// el mensaje del coach en Mensajes y un aviso al móvil. Una vez por cliente y año:
// app_settings.holiday_log {christmas:{clientId:año}, newyear:{clientId:año}}.
// Si la pasada de las 18:00 fallara, sale en la siguiente del mismo día.
const HOLIDAYS = [
  { key: 'christmas', md: '12-24', tag: 'navidad', text: 'Desde JPR Coach te deseo una feliz Nochebuena y una feliz Navidad. Hoy a disfrutar con la familia, sin culpa. El lunes seguimos trabajando.' },
  { key: 'newyear', md: '12-31', tag: 'ano-nuevo', text: 'Se acaba el año y quería darte las gracias. Gracias por confiar en mi trabajo y por dar el paso de cuidarte, que no todo el mundo lo da. Quiero que sepas que valoro mucho el esfuerzo que haces por llevar unos hábitos de vida saludables, porque sé que con familia, trabajo y poco tiempo cuesta mucho. Y eso es de admirar. Has puesto tu salud en mis manos y eso no me lo tomo a la ligera. Recuerda el día que empezamos y mírate ahora, lo que has progresado. El año que viene seguimos, paso a paso, hasta conseguir lo que buscas. JPR Coach te desea un feliz año 2027.' },
] as const;
async function holidayMessages(now: ReturnType<typeof madrid>) {
  const holiday = HOLIDAYS.find(h => now.day.slice(5) === h.md);
  if (!holiday) return { skip: 'hoy no es 24 ni 31 de diciembre' };
  if (now.hour < 18) return { skip: 'sale a las 18:00' };
  const year = +now.day.slice(0, 4);
  const { data: st } = await sb.from('app_settings').select('key, value').eq('key', 'holiday_log').maybeSingle();
  let log: Record<string, Record<string, number>> = {};
  try { log = JSON.parse(st?.value || '{}') || {}; } catch { /* sin datos */ }
  if (!log[holiday.key] || typeof log[holiday.key] !== 'object') log[holiday.key] = {};
  const { data: coach } = await sb.from('profiles').select('id, full_name').eq('role', 'coach').limit(1).maybeSingle();
  if (!coach) return { error: 'sin coach' };
  const coachName = String(coach.full_name || 'tu coach').trim().split(/\s+/)[0];
  const { data: clients } = await sb.from('profiles').select('id').eq('role', 'client').eq('status', 'active');
  const out: unknown[] = []; let changed = false;
  for (const c of clients || []) {
    if (log[holiday.key][c.id] === year) { out.push({ c: c.id, skip: 'ya enviado este año' }); continue; }
    const { error } = await sb.from('messages').insert({ client_id: c.id, sender_id: coach.id, body: holiday.text });
    if (error) { out.push({ c: c.id, error: error.message }); continue; }
    const r = await pushTo(c.id, { title: `Mensaje de ${coachName}`, body: holiday.text, url: APP_URL + '?go=chat', tag: `${holiday.tag}-${year}` });
    log[holiday.key][c.id] = year; changed = true;
    out.push({ c: c.id, sent_msg: true, ...r });
  }
  if (changed) await sb.from('app_settings').upsert({ key: 'holiday_log', value: JSON.stringify(log), updated_at: new Date().toISOString() });
  return { holiday: holiday.key, year, results: out };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, error: 'Usa POST' }, 405);
  let body: Record<string, unknown> = {}; try { body = await req.json(); } catch { /* vacío */ }

  if (body.test) {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return json({ ok: false, error: 'Sin sesión' }, 401);
    const r = await pushTo(u.user.id, body.test === 'checkin' ? { title: 'Hoy toca tu check-in', body: 'Así te llegará el aviso del check-in. Peso, medidas y cómo ha ido la semana. Son 3 minutos.', url: APP_URL, tag: 'checkin-prueba' } : { title: 'JPR Coach', body: 'Avisos activados. Así te llegarán los recordatorios de pasos.', url: APP_URL });
    return json({ ok: r.sent > 0, ...r });
  }

  // Aviso puntual del coach a un cliente (archivo nuevo, plan actualizado, mensaje). Solo con sesión de coach.
  if (body.notify) {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return json({ ok: false, error: 'Sin sesión' }, 401);
    const { data: me } = await sb.from('profiles').select('role').eq('id', u.user.id).maybeSingle();
    if (me?.role !== 'coach') return json({ ok: false, error: 'Solo el coach' }, 403);
    const n = body.notify as { client_id?: string; title?: string; body?: string; view?: string; tag?: string };
    if (!n.client_id) return json({ ok: false, error: 'Falta el cliente' }, 400);
    const view = /^[a-z]{2,12}$/.test(n.view || '') ? n.view : '';
    const r = await pushTo(n.client_id, { title: String(n.title || 'JPR Coach').slice(0, 80), body: String(n.body || '').slice(0, 180), url: APP_URL + (view ? '?go=' + view : ''), tag: n.tag ? String(n.tag).slice(0, 60) : undefined });
    return json({ ok: true, ...r });
  }

  if (body.birthday_now) {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return json({ ok: false, error: 'Sin sesión' }, 401);
    const { data: me } = await sb.from('profiles').select('role').eq('id', u.user.id).maybeSingle();
    if (me?.role !== 'coach') return json({ ok: false, error: 'Solo el coach' }, 403);
    return json({ ok: true, birthday: await birthdayMessages(madrid(), true) });
  }

  if (body.nudge_now) {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return json({ ok: false, error: 'Sin sesión' }, 401);
    const { data: me } = await sb.from('profiles').select('role').eq('id', u.user.id).maybeSingle();
    if (me?.role !== 'coach') return json({ ok: false, error: 'Solo el coach' }, 403);
    return json({ ok: true, nudge: await healthNudge(madrid(), true) });
  }

  if (!CRON_KEY || req.headers.get('x-cron-key') !== CRON_KEY) return json({ ok: false, error: 'No autorizado' }, 401);
  const checkin = await checkinReminders(madrid(), body.force_checkin === true).catch(e => ({ error: String(e) }));
  const nudge = await healthNudge(madrid()).catch(e => ({ error: String(e) }));
  const birthday = await birthdayMessages(madrid()).catch(e => ({ error: String(e) }));
  const holiday = await holidayMessages(madrid()).catch(e => ({ error: String(e) }));
  const { data: st } = await sb.from('app_settings').select('key, value').in('key', ['steps_reminder', 'steps_goal', 'steps_hour']);
  const set = Object.fromEntries((st || []).map(x => [x.key, x.value]));
  const on = (set.steps_reminder ?? 'on') !== 'off';
  const goal = Math.max(1000, parseInt(set.steps_goal) || 10000);
  const hour = Math.min(23, Math.max(0, parseInt(set.steps_hour ?? '21')));
  const now = madrid();
  if (!body.force && (!on || now.hour !== hour)) return json({ ok: true, skip: `${now.hm}: no toca (aviso a las ${hour}:00${on ? '' : ', desactivado'})`, checkin, nudge, birthday, holiday });

  const { data: links } = await sb.from('health_links').select('client_id, metrics, last_sync_at');
  const out: unknown[] = [];
  for (const l of links || []) {
    if (!(l.metrics || []).includes('steps')) continue;
    const { data: row } = await sb.from('health_daily').select('steps, updated_at').eq('client_id', l.client_id).eq('day', now.day).maybeSingle();
    if (row?.steps == null) { out.push({ c: l.client_id, skip: 'sin datos hoy' }); continue; }
    if (row.steps >= goal) { out.push({ c: l.client_id, skip: 'meta cumplida' }); continue; }
    const { data: done } = await sb.from('health_reminders').select('day').eq('client_id', l.client_id).eq('day', now.day).maybeSingle();
    if (done) { out.push({ c: l.client_id, skip: 'ya avisado' }); continue; }
    const t = madrid(new Date(row.updated_at));
    const old = Date.now() - new Date(row.updated_at).getTime() > 90 * 60e3;
    const msg = `Llevas ${fmt(row.steps)} pasos hoy${old ? ` (dato de las ${t.hm})` : ''}. Te faltan ${fmt(goal - row.steps)} para los ${fmt(goal)}. Un paseo y lo tienes.`;
    const r = await pushTo(l.client_id, { title: 'Te faltan pasos hoy', body: msg, url: APP_URL, tag: 'pasos-' + now.day });
    await sb.from('health_reminders').upsert({ client_id: l.client_id, day: now.day, steps: row.steps, goal, sent: r.sent });
    out.push({ c: l.client_id, steps: row.steps, ...r });
  }
  return json({ ok: true, day: now.day, goal, results: out, checkin, nudge, birthday, holiday });
});
