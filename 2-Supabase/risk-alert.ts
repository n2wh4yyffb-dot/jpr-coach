// risk-alert (JPR Coach) — semáforo anti-abandono por Telegram.
//
// Dos modos:
// 1) Desde el panel del coach: POST {clients: [{name, level, reasons}]}
//    con la sesión del coach. Verifica que quien llama es el coach y manda
//    la lista a Telegram. Es el botón «Avisarme de esto por Telegram».
// 2) Cron diario: POST {cron: true} con la clave de servicio (lo que pone
//    Supabase Cron al invocar la función) o con la cabecera x-cron-key.
//    Calcula el semáforo desde la base de datos y solo avisa si hay alguien
//    en ámbar o rojo. Sin nadie en riesgo, no manda nada.
//
// Secretos (ya existen en el proyecto, no hay que crear ninguno nuevo):
// TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID (los de lead-notify) y,
// opcionalmente, CRON_KEY. SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los
// pone Supabase solo.
//
// Despliegue: Supabase > Edge Functions > Deploy a new function > Via editor,
// nombre «risk-alert», pegar este archivo y Deploy. Después, para el aviso
// diario automático: Integrations > Cron > Create job > Invoke Edge Function
// «risk-alert», cada día a las 08:00 UTC (09:00/10:00 en España según época),
// cuerpo {"cron": true}. Pasos detallados en RESUMEN-CORRECCIONES.md.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Client = { name: string; level: "red" | "amber"; reasons: string[] };

async function telegram(text: string) {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = Deno.env.get("TELEGRAM_CHAT_ID");
  if (!token || !chatId) throw new Error("Faltan secretos de Telegram");
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!r.ok) throw new Error(`Telegram ${r.status}`);
}

function message(clients: Client[]) {
  const line = (c: Client) =>
    `${c.level === "red" ? "🔴" : "🟠"} ${c.name}: ${c.reasons.join(" · ")}`;
  return [
    "🚦 Semáforo JPR Coach: necesitan un mensaje",
    "",
    ...clients.map(line),
    "",
    "Un mensaje corto hoy vale más que un plan perfecto mañana.",
  ].join("\n");
}

// --- Modo cron: mismas reglas que el panel, simplificadas ---
const dayMs = 864e5;
const daysAgo = (iso?: string | null) =>
  iso ? Math.floor((Date.now() - new Date(iso).getTime()) / dayMs) : null;

async function computeRisk(sb: ReturnType<typeof createClient>): Promise<Client[]> {
  const since = new Date(Date.now() - 21 * dayMs).toISOString().slice(0, 10);
  const [profiles, logs, mets, msgs, picks, billing] = await Promise.all([
    sb.from("profiles").select("id,full_name,email,status,created_at").eq("role", "client").eq("status", "active"),
    sb.from("workout_logs").select("client_id,date").order("date", { ascending: false }).limit(2000),
    sb.from("body_metrics").select("client_id,date,weight_kg,waist_cm,sleep,energy").order("date", { ascending: false }).limit(2000),
    sb.from("messages").select("client_id,sender_id,created_at").order("created_at", { ascending: false }).limit(3000),
    sb.from("meal_picks").select("client_id,day,picks").gte("day", since),
    sb.from("billing").select("client_id,status"),
  ]);
  for (const r of [profiles, logs, mets, msgs, picks, billing]) if (r.error) throw r.error;

  const last = (rows: any[], ok: (r: any) => boolean, dateOf: (r: any) => string) => {
    const m: Record<string, string> = {};
    for (const r of rows || []) if (ok(r) && (!m[r.client_id] || dateOf(r) > m[r.client_id])) m[r.client_id] = dateOf(r);
    return m;
  };
  const lastLog = last(logs.data, () => true, (r) => r.date);
  const isCk = (m: any) => (m.weight_kg != null || m.waist_cm != null) && (m.sleep != null || m.energy != null);
  const lastCk = last(mets.data, isCk, (r) => r.date);
  const lastMsg: Record<string, any> = {};
  for (const m of msgs.data || []) if (!lastMsg[m.client_id]) lastMsg[m.client_id] = m;
  const hab7: Record<string, number> = {}, habEver = new Set<string>(), lastPick: Record<string, string> = {};
  const weekAgo = new Date(Date.now() - 6 * dayMs).toISOString().slice(0, 10);
  for (const r of picks.data || []) {
    if (!lastPick[r.client_id] || r.day > lastPick[r.client_id]) lastPick[r.client_id] = r.day;
    const hb = r.picks?._habits;
    if (!hb) continue;
    habEver.add(r.client_id);
    if (r.day >= weekAgo) hab7[r.client_id] = (hab7[r.client_id] || 0) + Object.values(hb).filter((v) => v === 1).length;
  }
  const payLate = new Set((billing.data || []).filter((b: any) =>
    ["past_due", "unpaid", "incomplete"].includes(b.status)).map((b: any) => b.client_id));

  const out: (Client & { score: number })[] = [];
  for (const c of profiles.data || []) {
    const age = daysAgo(c.created_at) ?? 99, fresh = age < 7;
    const sig: [number, string, string][] = [];
    if (payLate.has(c.id)) sig.push([50, "red", "pago fallido"]);
    const ckD = daysAgo(lastCk[c.id]);
    if (ckD == null) { if (!fresh) sig.push([25, "amber", "aún sin primer check-in"]); }
    else if (ckD >= 16 && !fresh) sig.push([45, "red", `sin check-in hace ${ckD} días`]);
    else if (ckD >= 10) sig.push([25, "amber", `sin check-in hace ${ckD} días`]);
    const logD = daysAgo(lastLog[c.id]);
    if (logD != null && logD >= 10 && !fresh) sig.push([40, "red", `sin entrenar hace ${logD} días`]);
    else if (logD != null && logD >= 6) sig.push([20, "amber", `sin entrenar hace ${logD} días`]);
    const lm = lastMsg[c.id];
    if (lm && lm.sender_id === c.id) {
      const h = (Date.now() - new Date(lm.created_at).getTime()) / 36e5;
      if (h >= 96) sig.push([40, "red", `mensaje sin responder hace ${Math.floor(h / 24)} días`]);
      else if (h >= 48) sig.push([25, "amber", "mensaje sin responder hace más de 2 días"]);
    }
    if (habEver.has(c.id) && (hab7[c.id] || 0) <= 2)
      sig.push([15, "amber", `hábitos flojos esta semana (${hab7[c.id] || 0} marcas)`]);
    if (!sig.length) continue;
    const score = sig.reduce((a, s) => a + s[0], 0);
    out.push({
      name: c.full_name || c.email || "Cliente",
      level: sig.some((s) => s[1] === "red") || score >= 50 ? "red" : "amber",
      reasons: sig.sort((a, b) => b[0] - a[0]).map((s) => s[2]),
      score,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");

    if (body.cron) {
      const cronKey = Deno.env.get("CRON_KEY");
      const okCron = auth === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
        (cronKey && req.headers.get("x-cron-key") === cronKey);
      if (!okCron) return json({ error: "No autorizado" }, 401);
      const clients = await computeRisk(sb);
      if (!clients.length) return json({ ok: true, sent: false, clients: 0 });
      await telegram(message(clients));
      return json({ ok: true, sent: true, clients: clients.length });
    }

    // Desde el panel: solo el coach puede pedir el aviso
    const { data: userData, error: userErr } = await sb.auth.getUser(auth);
    if (userErr || !userData?.user) return json({ error: "Sin sesión" }, 401);
    const { data: prof } = await sb.from("profiles").select("role").eq("id", userData.user.id).single();
    if (prof?.role !== "coach") return json({ error: "Solo el coach" }, 403);

    const clients: Client[] = (Array.isArray(body.clients) ? body.clients : []).slice(0, 50)
      .map((c: any) => ({
        name: String(c?.name || "Cliente").slice(0, 80),
        level: c?.level === "red" ? "red" : "amber",
        reasons: (Array.isArray(c?.reasons) ? c.reasons : []).slice(0, 6).map((r: any) => String(r).slice(0, 120)),
      }))
      .filter((c: Client) => c.reasons.length);
    if (!clients.length) return json({ error: "Sin clientes en riesgo" }, 400);
    await telegram(message(clients));
    return json({ ok: true, sent: true, clients: clients.length });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
