// JPR Coach · función health-ingest
// Recibe los datos que envía el atajo "JPR Salud" desde el iPhone de cada cliente.
// Supabase > Edge Functions > Deploy a new function > Via Editor > nombre: health-ingest
// Verify JWT desactivado: la función comprueba el código de cada cliente.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

// Convierte lo que manda Atajos en número: 8432, "8432", "8.432 pasos", "7,5 h", "58 lpm"…
export function toNum(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) { const ns = v.map(toNum).filter((n): n is number => n != null); return ns.length ? ns.reduce((a, b) => a + b, 0) : null; }
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/ | /g, ' ');
  const m = s.match(/-?\d[\d.,\s]*/); if (!m) return null;
  s = m[0].replace(/\s/g, '');
  const lastC = s.lastIndexOf(','), lastD = s.lastIndexOf('.');
  if (lastC >= 0 && lastD >= 0) {
    // el último separador es el decimal: "1.234,5" o "1,234.5"
    s = lastC > lastD ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastC >= 0) {
    s = /^-?[1-9]\d{0,2}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastD >= 0 && /[a-záéíóúñ]/i.test(String(v)) && /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) {
    // "8.432 pasos" (texto con formato español) = ocho mil. Un número suelto como "1.708" que manda Atajos es decimal.
    s = s.replace(/\./g, '');
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

// El sueño puede llegar en horas, minutos o segundos según la versión de iOS
export function sleepHours(v: unknown): number | null {
  if (Array.isArray(v)) { const hs = v.map(sleepHours).filter((n): n is number => n != null); return hs.length ? hs.reduce((a, b) => a + b, 0) : null; }
  const raw = String(v ?? '').trim();
  if (/\n/.test(raw)) return sleepHours(raw.split(/\n+/).map(x => x.trim()).filter(Boolean)); // lista de tramos
  const hms = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);            // "7:20" o "7:20:00"
  if (hms) return +hms[1] + +hms[2] / 60 + (+(hms[3] || 0)) / 3600;
  const hm = raw.match(/(\d+(?:[.,]\d+)?)\s*h\D*?(\d+)\s*min/i);       // "7 h 20 min"
  if (hm) return toNum(hm[1])! + +hm[2] / 60;
  let n = toNum(v); if (n == null) return null;
  if (/min/i.test(raw)) n = n / 60;
  else if (/\bs\b|seg|sec/i.test(raw)) n = n / 3600;
  else if (n > 1440) n = n / 3600; else if (n > 24) n = n / 60;
  return n;
}

const madridDay = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
const inRange = (n: number | null, lo: number, hi: number) => (n != null && n >= lo && n <= hi ? n : null);
const round = (n: number | null, d = 1) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

/* El atajo a veces manda una lista (una línea por muestra) en vez de un solo valor.
   Según el dato se suma, se hace la media o se coge el más reciente. */
const listOf = (v: unknown): unknown[] => Array.isArray(v) ? v : (v != null && /\n/.test(String(v)) ? String(v).split(/\n+/).map(x => x.trim()).filter(Boolean) : (v == null || v === '' ? [] : [v]));
const nums = (v: unknown) => listOf(v).map(toNum).filter((n): n is number => n != null);
// Pasos y calorías: con "Agrupar por día" llegan totales por día (se coge el mayor, que es el de hoy); sin agrupar, muchas muestras pequeñas (se suman).
// Si llegan varios totales grandes (varios días agrupados) no se suman: se coge el mayor. Así no salen 40.000 o 60.000 pasos.
const total = (v: unknown, big = 3000) => { const ns = nums(v); if (!ns.length) return null;
  const grandes = ns.filter(n => n >= big).length;
  return ns.length <= 3 || (ns.length <= 10 && grandes >= 2) ? Math.max(...ns) : ns.reduce((a, b) => a + b, 0); };
const avg = (v: unknown) => { const ns = nums(v); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : null; };
const first = (v: unknown) => { const ns = nums(v); return ns.length ? ns[0] : null; };
// Sueño: un solo valor ("7:20", "7 h 20 min", minutos o segundos) o una lista de tramos ("46:30" = 46 min 30 s)
function sleepTotal(v: unknown): number | null {
  const xs = listOf(v); if (!xs.length) return null;
  if (xs.length === 1) return sleepHours(xs[0]);
  // Atajo antiguo (sin horas de inicio y fin): llegan tramos de una o varias noches, a veces el total "en cama" y además cada fase.
  // Si hay un tramo de 4 h o más, ese es la noche entera; si no, se suman los tramos, y si salen más de 12 h no se guarda (serían varias noches).
  const segs: number[] = [];
  for (const x of xs) {
    const r = String(x).trim(); let m: RegExpMatchArray | null;
    if ((m = r.match(/^(\d{1,2}):(\d{2}):(\d{2})$/))) segs.push(+m[1] * 60 + +m[2] + +m[3] / 60);
    else if ((m = r.match(/^(\d{1,3}):(\d{2})$/))) segs.push(+m[1] + +m[2] / 60);
    else { const h = sleepHours(r); if (h != null) segs.push(/min|h/i.test(r) ? h * 60 : (toNum(r) ?? 0) / 60); }
  }
  if (!segs.length) return null;
  const mx = Math.max(...segs), sum = segs.reduce((a, b) => a + b, 0);
  if (mx >= 240) return mx / 60;
  return sum / 60 <= 12 ? sum / 60 : null;
}

/* Sueño a partir de las horas de inicio y fin de cada tramo. Si el reloj, la pulsera y el iPhone
   apuntan la misma noche, los tramos se solapan; al unirlos cada minuto cuenta una sola vez. */
const MESES: Record<string, number> = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, oct: 10, nov: 11, dic: 12,
  jan: 1, apr: 4, aug: 8, dec: 12 };
export function toTime(v: unknown): number | null {
  const s = String(v ?? '').trim(); if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); return Number.isFinite(t) ? t : null; }
  const hm = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/); if (!hm) return null;
  let d: number, mo: number, y: number, m: RegExpMatchArray | null;
  if ((m = s.match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else if ((m = s.match(/(\d{1,2})\s*(?:de\s+)?([a-záéíóú]{3,})\.?\s*(?:de\s+)?(\d{4})/i))) { d = +m[1]; mo = MESES[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)] ?? 0; y = +m[3]; }
  else return null;
  if (y < 100) y += 2000; if (!mo) return null;
  let h = +hm[1]; if (/p\.?\s?m/i.test(s) && h < 12) h += 12; if (/a\.?\s?m/i.test(s) && h === 12) h = 0;
  return Date.UTC(y, mo - 1, d, h, +hm[2], +(hm[3] || 0));
}
// Medianoche de hoy en Madrid, en milisegundos
function madridMidnight(now = Date.now()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return now - ((+p.hour) * 60 + (+p.minute)) * 60e3 - (now % 60e3);
}
// El sueño de hoy es el de la noche que termina hoy: tramos que acaban después de las 18:00 de ayer
export function sleepFromIntervals(ini: unknown, fin: unknown, now = Date.now()): number | null {
  const a = listOf(ini).map(toTime), b = listOf(fin).map(toTime);
  const iso = listOf(fin).some(x => /T\d{2}:\d{2}.*([+-]\d{2}:?\d{2}|Z)$/.test(String(x).trim()));
  const desde = madridMidnight(now) - 6 * 3600e3;
  const iv: [number, number][] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const x = a[i], y = b[i]; if (x != null && y != null && y > x && y - x < 16 * 3600e3 && (!iso || y > desde)) iv.push([x, y]); }
  if (!iv.length) return null;
  iv.sort((p, q) => p[0] - q[0]);
  let total = 0, [cs, ce] = iv[0];
  for (const [s, e] of iv.slice(1)) { if (s <= ce) ce = Math.max(ce, e); else { total += ce - cs; cs = s; ce = e; } }
  total += ce - cs;
  return total / 3600e3;
}

export function parsePayload(b: Record<string, unknown>) {
  return {
    steps: round(inRange(total(b.steps ?? b.pasos), 0, 150000), 0),
    active_kcal: round(inRange(total(b.active_kcal ?? b.calorias), 0, 15000), 0),
    resting_hr: round(inRange(avg(b.resting_hr ?? b.fc_reposo), 25, 150), 0),
    hrv_ms: round(inRange(avg(b.hrv_ms ?? b.vfc), 1, 300), 0),
    sleep_h: round(inRange((b.sueno_ini != null ? sleepFromIntervals(b.sueno_ini, b.sueno_fin) : sleepTotal(b.sleep_h ?? b.sueno)), 0, 20), 2),
    weight_kg: round(inRange(first(b.weight_kg ?? b.peso), 25, 350), 1),
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false, error: 'Usa POST' }, 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ ok: false, error: 'El atajo no ha enviado datos válidos' }, 400); }

  const token = String(body.token ?? body.codigo ?? req.headers.get('x-jpr-token') ?? '').trim();
  if (token.length < 24) return json({ ok: false, error: 'Falta tu código de JPR Coach' }, 401);

  const { data: link, error: e1 } = await sb.from('health_links').select('client_id, metrics').eq('token', token).maybeSingle();
  if (e1) return json({ ok: false, error: 'Error del servidor' }, 500);
  if (!link) return json({ ok: false, error: 'Código no válido. Vuelve a conectar Salud en la app JPR Coach.' }, 401);

  const parsed = parsePayload(body);
  const allowed = new Set(link.metrics || []);
  const row: Record<string, unknown> = { client_id: link.client_id, day: madridDay(), updated_at: new Date().toISOString() };
  for (const [k, v] of Object.entries(parsed)) if (allowed.has(k) && v != null) row[k] = v; // solo lo que el cliente aceptó

  if (Object.keys(row).length > 3) {
    const { error: e2 } = await sb.from('health_daily').upsert(row, { onConflict: 'client_id,day' });
    if (e2) return json({ ok: false, error: 'No se ha podido guardar' }, 500);
  }
  // Lo que llegó (sin el código), para revisar el atajo si algo no cuadra
  const raw: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) if (!['token', 'codigo'].includes(k)) raw[k] = typeof v === 'string' ? v.slice(0, k.startsWith('sueno_') ? 4000 : 400) : v;
  await sb.from('health_links').update({ last_sync_at: new Date().toISOString(), last_payload: raw, shortcut_v: body.sueno_ini != null ? 2 : 1 }).eq('client_id', link.client_id);
  // Historial de envíos (14 días) para poder revisar los datos si algo no cuadra
  await sb.from('health_raw').insert({ client_id: link.client_id, payload: raw, parsed }).then(() => sb.from('health_raw').delete().lt('at', new Date(Date.now() - 14 * 864e5).toISOString()));

  return json({ ok: true, guardado: Object.keys(row).filter(k => !['client_id', 'day', 'updated_at'].includes(k)) });
});
