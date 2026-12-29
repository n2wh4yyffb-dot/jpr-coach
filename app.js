/* JPR Coach · app de entrenamiento y alimentación (fase 1) */
(() => {
'use strict';

const CFG = window.JPR_CONFIG || {};
const DEMO = !(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);

/* =====================================================================
   Utilidades
   ===================================================================== */
const $ = s => document.querySelector(s);
// Datos extra de la báscula de bioimpedancia: [campo, nombre, unidad, sentido bueno]
const BIA_X = [['bmi','IMC','',-1],['subcut_fat','Grasa subcutánea','%',-1],['skeletal_pct','Músculo esquelético','%',1],['bone_kg','Masa ósea','kg',0],
  ['lean_kg','Peso sin grasa','kg',1],['metabolic_age','Edad metabólica','años',-1],['bmr_kcal','Metabolismo basal','kcal',0],['water_pct','Agua corporal','%',1],['protein_pct','Proteína','%',1]];
const BIA_K = BIA_X.map(x => x[0]);
const biaFields = f => `<div class="grid2">${BIA_X.map(([k, l, u]) => f(k, l, u)).join('')}</div>`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c === 'x' ? r : (r&3|8)).toString(16); }));
// Extensión según el tipo real del archivo: si se sube el original sin comprimir
// (PNG/WebP), el nombre en el servidor no debe decir .jpg con bytes de otro tipo.
const imgExtOf = blob => /png/.test((blob && blob.type) || '') ? 'png' : /webp/.test((blob && blob.type) || '') ? 'webp' : 'jpg';
const clone = o => JSON.parse(JSON.stringify(o));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0,10); };
const num = v => { if (v === '' || v == null) return null; const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; };
const fmtNum = (n, d=1) => n == null ? '-' : (Math.round(n * 10**d) / 10**d).toLocaleString('es-ES');
const parseDate = s => { const [y,m,d] = String(s).slice(0,10).split('-').map(Number); return new Date(y, m-1, d); };
const fmtDate = (s, opts={day:'numeric', month:'short'}) => s ? parseDate(s).toLocaleDateString('es-ES', opts).replace('.', '') : '-';
const daysAgo = s => { if (!s) return null; return Math.round((parseDate(today()) - parseDate(s)) / 864e5); };
const relDate = s => { const d = daysAgo(s); if (d == null) return 'nunca'; if (d <= 0) return 'hoy'; if (d === 1) return 'ayer'; if (d < 7) return `hace ${d} días`; if (d < 14) return 'hace 1 semana'; if (d < 60) return `hace ${Math.floor(d/7)} semanas`; return fmtDate(s, {day:'numeric', month:'short', year:'numeric'}); };
/* Check-in semanal: día por defecto en Perfil (checkin_day) y, si el coach lo fija en la Ficha,
   día propio de cada cliente (checkin_freq[clientId].day, 0-6). La "semana de check-in" de cada
   cliente empieza su día. OJO: el aviso push lo manda steps-reminder en Supabase; allí también
   hay que leer el día de cada cliente o el aviso seguirá saliendo el día general. */
const DOW = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const checkinDow = cid => {
  if (cid){ try { const d = parseInt(JSON.parse((S.settings || {}).checkin_freq || '{}')[cid]?.day, 10); if (d >= 0 && d <= 6) return d; } catch(e){} }
  const v = parseInt((S.settings || {}).checkin_day, 10); return v >= 0 && v <= 6 ? v : 1;
};
/* Reglas según el plan (el nombre que se pone en Pagos). every: semanas entre check-ins; photos: semanas entre fotos; training: si incluye entreno.
   Para añadir un plan, añade una línea aquí y la misma en la función steps-reminder de Supabase. */
const PLAN_RULES = [
  {re: /basic/, every: 2, photos: 4, training: false},
  {re: /premium/, every: 4, photos: 4},
];
const CK_ANCHOR = '2026-11-23'; // lunes de referencia para los check-ins cada 2 semanas que vienen del plan
/* Catálogo de programas: el coach lo edita en Perfil > Programas (ajuste program_catalog). Si un nombre está en el catálogo,
   mandan sus reglas; si no, las de PLAN_RULES por palabra clave. */
const PROG_DEFAULT = [
  {name: 'Program Basic Nutrición', training: false, every: 2, photos: 4},
  {name: 'Program Basic Nutrición Afiliados', training: false, every: 1, photos: 4},
  {name: 'Program Premium', training: true, every: 4, photos: 4},
  {name: 'Program Platinum', training: true, every: 1, photos: 2},
  {name: 'Program Partner', training: true, every: 1, photos: 2},
  {name: 'Program Pro', training: true, every: 1, photos: 2},
];
const progCatalog = () => { try { const v = JSON.parse((S.settings || {}).program_catalog || 'null'); if (Array.isArray(v) && v.length) return v; } catch(e){} return PROG_DEFAULT; };
const planRule = name => { if (!name) return null; const n = normEx(name), c = progCatalog().find(x => normEx(x.name) === n);
  if (c) return {every: +c.every || 1, photos: +c.photos || 2, training: c.training !== false && c.training !== 'false'};
  return PLAN_RULES.find(r => r.re.test(n)) || null; };
/* Programa de cada cliente (pestaña Programa de su ficha). Si no tiene, se usa el nombre de su plan de pago. */
const progNames = () => progCatalog().map(x => x.name);
const progAll = () => { try { return JSON.parse((S.settings || {}).client_program || '{}') || {}; } catch(e){ return {}; } };
const progOf = (cid, planName) => progAll()[cid] || planName || '';
const ruleText = name => { const r = planRule(name), every = r?.every || 1, ph = r?.photos || 2;
  return `${r?.training === false ? 'Solo nutrición' : 'Nutrición y entrenamiento'} · check-in ${every > 1 ? `cada ${every} semanas` : 'cada semana'} · fotos cada ${ph} semanas`; };
const ruleOf = cid => cid && cid === S.me?.id ? S.myRule || null : (S.rules || {})[cid] || null;
/* Servicio: 'nutri' (solo nutrición), 'full' (nutrición y entrenamiento), 'train' (solo entrenamiento,
   planes específicos tipo carrera) o 'pullups' (entrenamiento específico de dominadas: es el que
   enciende el cuaderno de dominadas). Lo que elija el coach en la Ficha manda; si no, el plan.
   Compatibilidad: quien tuviera el cuaderno marcado con el antiguo checkbox (client_start.pull)
   y ningún servicio asignado cuenta como 'pullups' hasta que el coach guarde su ficha, momento
   en el que queda guardado como servicio y la marca antigua se retira.
   De momento 'train'/'pullups' solo marcan el servicio: el cliente sigue viendo Dieta y el
   check-in de siempre; esconder la nutrición va en la siguiente tanda. */
const svcAll = () => { try { return JSON.parse((S.settings || {}).client_service || '{}') || {}; } catch(e){ return {}; } };
const svcOf = cid => svcAll()[cid] || ((blockAll()[cid] || {}).pull ? 'pullups' : ruleOf(cid)?.training === false ? 'nutri' : 'full');
const svcLabel = cid => ({nutri: 'Solo nutrición', train: 'Solo entrenamiento', pullups: 'Entrenamiento específico de dominadas', full: 'Nutrición y entrenamiento'})[svcOf(cid)] || 'Nutrición y entrenamiento';
const trainingFor = cid => svcOf(cid) !== 'nutri';
const trainingOn = () => trainingFor(S.me?.id);
/* ---------- Competiciones y tapering ----------
   El coach pone en la Ficha todas las competiciones: {clientId: [{name, date: 'AAAA-MM-DD', taper: 7 | 10 | 14, place}]}.
   Formato antiguo {clientId: {name, date, taper}} se sigue leyendo como lista de una. Las pasadas quedan guardadas.
   Los días previos la app baja sola las series del plan (menos volumen, mismo peso e intensidad, mismos días de entreno)
   y le muestra al cliente qué entrenar y qué comer cada día. Bosquet 2007: 2 semanas bajando el volumen un 41-60 %. */
const compAll = () => { try { return JSON.parse((S.settings || {}).competitions || '{}') || {}; } catch(e){ return {}; } };
const compList = cid => { const v = compAll()[cid]; const arr = Array.isArray(v) ? v : v && v.date ? [v] : [];
  return arr.filter(c => c && /^\d{4}-\d{2}-\d{2}$/.test(c.date || '')).map(c => ({name: c.name || '', date: c.date, taper: +c.taper || 10, place: c.place || ''})).sort((a, b) => a.date < b.date ? -1 : 1); };
const compOf = cid => { const l = compList(cid), t = today(); return l.find(c => dayDiff(t, c.date) >= -2) || l.at(-1) || null; };
const dayDiff = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 864e5);   // días de a hasta b
const addIso = (iso, n) => { const d = parseDate(iso); d.setDate(d.getDate() + n); return isoOf(d); };
function taperPhase(cid, on = today()){
  for (const c of compList(cid)){
    const d = dayDiff(on, c.date), len = +c.taper || 10;        // d = días que faltan desde "on"
    if (d > len || d < -2) continue;
    const k = d < 0 ? 'post' : d === 0 ? 'race' : d <= 3 ? 'final' : d <= 6 ? 'mid' : 'early';
    return {...c, d, len, k, f: {early: 0.7, mid: 0.55, final: 0.4}[k] || 0};
  }
  return null;
}
function compRowHTML(cp = {}, isNext = false){
  const left = cp.date ? dayDiff(today(), cp.date) : null, past = left != null && left < 0;
  const badge = past ? '<span class="badge bad">Realizada</span>' : left === 0 ? '<span class="badge gold">Hoy</span>'
    : left === 1 ? '<span class="badge ok">Mañana</span>' : left > 1 ? `<span class="badge ok">Faltan ${left} días</span>` : '';
  return `<div class="comp-row${past ? ' past' : ''}${isNext ? ' next' : ''}">
    <div class="row between" style="gap:8px"><b>🏁 ${esc(cp.name || 'Nueva competición')}</b><span class="row" style="gap:6px">${badge}
    <button type="button" class="mini bad" data-act="compDel" aria-label="Borrar competición">${icon('trash')}</button></span></div>
    <div class="grid2" style="margin-top:8px"><label class="f">Competición<input class="in" name="comp_name" placeholder="HYROX Madrid" value="${esc(cp.name || '')}"></label>
    <label class="f">Fecha<input class="in" name="comp_date" type="date" value="${esc(cp.date || '')}"></label></div>
    <div class="grid2"><label class="f">Lugar / notas<input class="in" name="comp_place" placeholder="Madrid" value="${esc(cp.place || '')}"></label>
    <label class="f">Tapering<select class="in" name="comp_taper">${[7, 10, 14].map(n => `<option value="${n}" ${(+cp.taper || 10) === n ? 'selected' : ''}>${n} días${n === 10 ? ' (recomendado)' : ''}</option>`).join('')}</select></label></div>
  </div>`;
}
function compSectionHTML(c){
  const l = compList(c.id), t = today(), next = l.filter(x => x.date >= t), past = l.filter(x => x.date < t).reverse();
  return `<details class="comp-sec" open><summary>Competiciones${l.length ? ` (${next.length} próxima${next.length === 1 ? '' : 's'}${past.length ? ` · ${past.length} realizada${past.length === 1 ? '' : 's'}` : ''})` : ''}</summary>
    <div class="stack" id="compRows" style="margin-top:10px">
    ${next.map((cp, i) => compRowHTML(cp, i === 0)).join('')}
    ${past.length ? `<div class="tiny muted" style="font-weight:700">YA REALIZADAS</div>${past.map(cp => compRowHTML(cp)).join('')}` : ''}
    ${!l.length ? '<p class="small muted" style="margin:0">Sin competiciones. Añade la primera y, si quieres, todas las que vienen.</p>' : ''}
    </div>
    <button type="button" class="btn light sm" data-act="compAdd" style="margin-top:10px">${icon('plus')} Añadir competición</button>
    <p class="tiny muted" style="margin:8px 0 0">La próxima manda en el tapering: esos días la app le baja sola las series del plan (un 30 % menos al principio y hasta un 60 % menos los 3 últimos días, con el mismo peso y la misma intensidad) y le dice qué comer. Las realizadas quedan guardadas sombreadas. Borra una con la papelera y guarda la ficha.</p>
  </details>`;
}
const taperSets = (n, ph) => ph && ph.f ? Math.max(1, Math.round(n * ph.f)) : n;
const compName = ph => ph.name ? esc(ph.name) : 'tu competición';
const taperLeft = ph => ph.d === 1 ? 'mañana' : `en ${ph.d} días`;
function taperTrainTxt(ph){
  const pct = Math.round((1 - ph.f) * 100);
  if (ph.k === 'race') return 'Hoy compites: no hagas el entreno del plan. Calienta 15-20 minutos antes de tu salida, con unos cambios de ritmo.';
  if (ph.k === 'post') return 'Recuperación: 1 o 2 días suaves (paseo, bici o movilidad). Vuelve al plan cuando te encuentres bien.';
  const base = `Tapering: haces un ${pct} % menos de series, con el mismo peso y la misma intensidad, y entrenas los mismos días. Carreras, remo, SkiErg y bici: más cortos, pero a tu ritmo de competición.`;
  if (ph.k === 'final') return `${base} ${ph.d === 1 ? 'Si mañana compites temprano, hoy mejor descanso o una activación suave de 20-30 minutos.' : 'Termina cada sesión con la sensación de que podrías hacer más.'}`;
  return `${base} Termina cada sesión con la sensación de que podrías hacer más.`;
}
// Hidratos en gramos al día según el peso (rango por kg)
const gkg = (kg, a, b) => kg ? ` (unos ${Math.round(kg * a / 10) * 10}-${Math.round(kg * b / 10) * 10} g para tus ${fmtNum(kg)} kg)` : '';
function taperFoodTxt(ph, kg){
  if (ph.k === 'race') return `<b>Comida previa, 2-3 h antes:</b> rica en hidrato, con poca grasa y poca fibra, y que ya hayas probado: 1-2 g de hidrato por kg${gkg(kg, 1, 2)}. Por ejemplo, pan blanco con miel o mermelada y un plátano, o arroz con un poco de pollo.
    <br><b>30-60 min antes:</b> un plátano o un gel si te apetece, y unos sorbos de agua.
    <br><b>Durante:</b> si vas a tardar más de una hora, toma 30-60 g de hidrato por hora (gel o bebida isotónica) y agua con electrolitos.
    <br><b>Después:</b> proteína e hidrato en la primera hora (un batido y un plátano, o una comida normal).`;
  if (ph.k === 'post') return 'Hidrato y proteína en todas las comidas para recargar, y bebe bien. Luego vuelves a tu dieta de siempre.';
  if (ph.k === 'final' && ph.d <= 2) return `<b>Carga de hidratos:</b> sube el hidrato a 6-8 g por kg al día${gkg(kg, 6, 8)}, repartido en todas las comidas: arroz, pasta, patata, pan, avena, fruta y zumo. Si vas a tardar más de 90 minutos, puedes llegar a 8-10 g por kg.
    <br>Menos fibra y menos grasa para que siente bien: pan blanco mejor que integral, poca legumbre y poca verdura cruda. Mantén la proteína. Bebe agua a lo largo del día con algo de sal en las comidas.
    <br>Nada nuevo: solo alimentos que ya tomas.`;
  return `Come como siempre y <b>no recortes calorías</b> aunque entrenes menos: el hidrato que no gastas se guarda en el músculo para el día de la prueba. No pruebes alimentos ni suplementos nuevos. Ensaya el desayuno que vas a tomar el día de la competición.${ph.d === 3 ? ' A partir de mañana toca cargar hidratos.' : ''}`;
}
function taperCardHTML(ph, kg, {train = true, food = true} = {}){
  if (!ph) return '';
  const title = ph.k === 'race' ? `Hoy compites: ${compName(ph)}` : ph.k === 'post' ? `Después de ${compName(ph)}` : `${cap(compName(ph))} ${taperLeft(ph)}`;
  return `<div class="card cream taper" style="margin-bottom:12px"><b style="font-size:16px">🏁 ${title}</b>
    ${train && trainingOn() ? `<div class="small" style="margin-top:6px"><b>Entreno.</b> ${taperTrainTxt(ph)}</div>` : ''}
    ${food ? `<div class="small" style="margin-top:6px"><b>Alimentación.</b> ${taperFoodTxt(ph, kg)}</div>` : ''}</div>`;
}
/* Calendario de competición en Progreso: cada día del tapering con su bajada de series y lo que toca comer.
   Tocando un día se ve el detalle de ese día (el mismo texto que le sale al cliente en Hoy). */
const TAPER_LBL = {early: ['−30 % series', 't1'], mid: ['−45 % series', 't2'], final: ['−60 % series', 't3'], race: ['Competición', 'tr'], post: ['Recuperación', 'tp']};
function compCalendarHTML(c, mets, asCoach){
  const cp = compOf(c.id), left = cp ? dayDiff(today(), cp.date) : null;
  if (!cp || left < -2) return asCoach ? `<div class="sec-title">Competición</div><div class="card row between" style="gap:10px"><div class="small muted">${cp ? `${esc(cp.name || 'La competición')} ya pasó. ` : ''}Pon la próxima competición en la Ficha y aquí verás el calendario del tapering.</div><button class="btn light sm" data-act="ctab" data-v="info">${cp ? 'Cambiar' : 'Añadir'}</button></div>` : '';
  const len = +cp.taper || 10, start = addIso(cp.date, -len), end = addIso(cp.date, 2);
  const g0 = addIso(start, -((parseDate(start).getDay() + 6) % 7)), g1 = addIso(end, (7 - parseDate(end).getDay()) % 7);
  const t = today(), sel = S.p.tday && S.p.tday >= start && S.p.tday <= end ? S.p.tday : (t >= start && t <= end ? t : start);
  const kg = (mets || []).filter(m => m.weight_kg != null).map(m => num(m.weight_kg)).at(-1) || null;
  const cells = []; for (let d = g0; d <= g1; d = addIso(d, 1)) cells.push(d);
  const lbl = ph => ph.k === 'final' && ph.d <= 2 ? ['−60 % · carga HC', 't3'] : TAPER_LBL[ph.k];
  const ph = taperPhase(c.id, sel), tr = trainingFor(c.id);
  const when = left > len ? `El tapering empieza el ${esc(fmtDate(start, {weekday:'long', day:'numeric', month:'long'}))}` : left > 0 ? `Tapering en marcha` : left === 0 ? 'Hoy es el día' : 'Recuperación';
  return `<div class="sec-title">Competición${asCoach ? `<span class="r"><button class="btn light sm" data-act="ctab" data-v="info">${icon('edit')} Cambiar</button></span>` : ''}</div>
  <div class="card stack">
    <div><b style="font-size:17px">🏁 ${esc(cp.name || 'Competición')}</b>
      <div class="small">${esc(cap(fmtDate(cp.date, {weekday:'long', day:'numeric', month:'long'})))} · ${left > 1 ? `faltan ${left} días` : left === 1 ? 'mañana' : left === 0 ? 'hoy' : `hace ${-left} día${left === -1 ? '' : 's'}`}</div>
      <div class="small muted">${when} · ${len} días de tapering</div></div>
    <div class="tcal">${['L','M','X','J','V','S','D'].map(d => `<div class="th">${d}</div>`).join('')}
      ${cells.map(d => { const p = taperPhase(c.id, d), l = p ? lbl(p) : null;
        return `<button class="td ${l ? l[1] : 'off'} ${d === sel ? 'sel' : ''} ${d === t ? 'today' : ''}" ${p ? `data-act="tday" data-v="${d}"` : 'disabled'}><b>${parseDate(d).getDate()}</b>${l ? `<span>${p.k === 'race' ? '🏁' : p.k === 'post' ? 'Rec.' : esc(l[0].split(' ')[0])}</span>` : ''}</button>`; }).join('')}</div>
    <div class="tleg tiny">${[['t1','−30 %'],['t2','−45 %'],['t3','−60 %'],['tr','Competición'],['tp','Recuperación']].map(([k, l]) => `<span><i class="${k}"></i>${l}</span>`).join('')}</div>
    ${ph ? `<div class="tdet"><b>${esc(cap(fmtDate(sel, {weekday:'long', day:'numeric', month:'long'})))}${sel === t ? ' · hoy' : ''} · ${esc(lbl(ph)[0])}</b>
      ${tr ? `<div class="small" style="margin-top:6px"><b>Entreno.</b> ${taperTrainTxt(ph)}</div>` : ''}
      <div class="small" style="margin-top:6px"><b>Alimentación.</b> ${taperFoodTxt(ph, kg)}</div></div>` : ''}
  </div>`;
}
/* Frecuencia y día: lo que el coach elija en la Ficha manda; si no eligió frecuencia, la del plan;
   si tampoco, cada semana. Ficha guarda {clientId: {every: 1}}, {clientId: {every: 2 o 4, from: 'AAAA-MM-DD'}}
   y/o {clientId: {day: 0-6}}. Una entrada solo con day NO fuerza frecuencia manual: sigue mandando el plan. */
const ckFreqAll = () => { try { return JSON.parse((S.settings || {}).checkin_freq || '{}') || {}; } catch(e){ return {}; } };
const ckFreq = cid => {
  const f = ckFreqAll()[cid];
  if (f && f.every != null) return +f.every > 1 && f.from ? {every: +f.every, from: f.from, manual: true} : {every: 1, manual: true};
  const r = ruleOf(cid); return r?.every > 1 ? {every: r.every, from: CK_ANCHOR} : {every: 1};
};
const isoOf = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
/* Fecha (AAAA-MM-DD) de la última vez que cayó el día dow, contando hoy. */
const ckLastDow = (dow, on = today()) => { const d = parseDate(on); d.setDate(d.getDate() - ((d.getDay() - dow + 7) % 7)); return isoOf(d); };
/* Entrada de checkin_freq que resulta de guardar la Ficha: ck = 'auto'|'1'|'2'|'4', ckDay = 'auto'|'0'..'6'.
   Conserva lo que no se toca; si cambia el día con frecuencia cada 2/4 semanas, desplaza el from
   hacia adelante hasta el nuevo día para que la ventana siga cayendo en ese día sin perder el ciclo. */
function ckEntry(prev, ck, ckDay, on = today()){
  const entry = {...(prev || {})};
  if (ckDay == null || ckDay === 'auto') delete entry.day; else entry.day = +ckDay;
  const eff = entry.day != null ? entry.day : checkinDow();
  if (ck === 'auto'){ delete entry.every; delete entry.from; }
  else if (+ck > 1){
    if (+prev?.every === +ck && prev.from) entry.from = addIso(prev.from, (eff - parseDate(prev.from).getDay() + 7) % 7);
    else entry.from = ckLastDow(eff, on);
    entry.every = +ck;
  } else { entry.every = 1; delete entry.from; }
  return Object.keys(entry).length ? entry : null;
}
function checkinWindow(cid, on = today()){
  const d = parseDate(on), f = cid ? ckFreq(cid) : {every: 1}, dow = checkinDow(cid);
  let back = (d.getDay() - dow + 7) % 7;
  if (f.every > 1){
    const last = new Date(d); last.setDate(d.getDate() - back);
    const wk = Math.round((last - parseDate(f.from)) / 864e5 / 7);
    back += 7 * (((wk % f.every) + f.every) % f.every);
  }
  const st = new Date(d); st.setDate(d.getDate() - back);
  const nx = new Date(st); nx.setDate(st.getDate() + 7 * f.every);
  return {start: isoOf(st), back, dueToday: back === 0, dow, day: DOW[dow], every: f.every, next: isoOf(nx)};
}
const isCheckin = m => m && (m.weight_kg != null || m.waist_cm != null) && (m.sleep != null || m.energy != null);
/* Escala del check-in (dieta/sueño/estrés/energía): hasta el 21-12-2026 era 1-5 y desde
   entonces 1-10. Los registros antiguos se muestran tal cual con su /5, sin reinterpretar:
   un valor >5 o la nota «Dieta x/10» marca el registro nuevo, y la fecha cubre el resto. */
const ckScaleMax = m => !m ? 10 : ([m.sleep, m.stress, m.energy].some(v => num(v) > 5) || /Dieta \d+\/10/.test(m.notes || '') || String(m.date || '') >= '2026-12-22' ? 10 : 5);
const checkinOf = (mets, w = checkinWindow(S.me?.id)) => [...mets].reverse().find(m => m.date >= w.start && isCheckin(m)) || null;
/* Bloque del cliente: el coach pone en la Ficha la fecha de inicio y la duración
   (client_start {clientId: {start, weeks: 4 | 12 | 24 | 0, monthly?, since?}};
   0 = sin duración; monthly = cuota mes a mes, sin fin de bloque ni aviso de
   renovación). La fecha de inicio es la semana 0 (medidas iniciales): semana =
   días desde el inicio ÷ 7 hacia abajo, sin +1 (días 0-6 semana 0, 7-13 semana 1,
   14-20 semana 2…). El bloque de Y semanas termina al cumplirse la semana Y:
   fin = inicio + Y*7 días. «since» guarda cuándo empezó el cliente con Julián y
   se conserva aunque renueve el bloque (cambie start), para contar el tiempo
   total que lleva con él. Sin fecha no se inventa nada. */
const blockAll = () => { try { return JSON.parse((S.settings || {}).client_start || '{}') || {}; } catch(e){ return {}; } };
const blockOf = cid => { const b = blockAll()[cid];
  if (!b || !/^\d{4}-\d{2}-\d{2}$/.test(b.start || '')) return null;
  const monthly = !!b.monthly;
  return {start: b.start, monthly,
    since: /^\d{4}-\d{2}-\d{2}$/.test(b.since || '') && b.since <= b.start ? b.since : b.start,
    weeks: monthly ? 0 : [4, 12, 24].includes(+b.weeks) ? +b.weeks : 0}; };
function blockState(cid, on = today()){
  const b = blockOf(cid); if (!b) return null;
  const days = Math.round((parseDate(on) - parseDate(b.start)) / 864e5);
  const totalDays = Math.round((parseDate(on) - parseDate(b.since)) / 864e5);
  const totalWeek = totalDays < 0 ? 0 : Math.floor(totalDays / 7);
  if (days < 0) return {...b, days, week: 0, totalDays, totalWeek, state: 'future', end: null, pct: 0};
  const week = Math.floor(days / 7), done = !!b.weeks && days > b.weeks * 7;
  return {...b, days, week, totalDays, totalWeek, state: done ? 'done' : 'active',
    end: b.weeks ? addIso(b.start, b.weeks * 7) : null,
    pct: b.weeks ? Math.min(100, Math.round(days / (b.weeks * 7) * 100)) : null};
}
/* Título del mensaje de check-in con la semana del bloque («Check-in de semana 3 de 12»),
   para que el coach la vea sin mirar la ficha. La semana 0 no cuenta como check-in: en los
   primeros 7 días es «Check-in inicial». Sin fecha de inicio (o si el bloque aún no ha
   empezado) se queda «Check-in» a secas, como hasta ahora. Pasado el bloque, semana sin
   «de Y» («Check-in de semana 13»), que «13 de 12» despista. */
function checkinTitle(cid, on = today()){
  const st = blockState(cid, on);
  if (!st || st.state === 'future') return 'Check-in';
  if (st.week === 0) return 'Check-in inicial';
  return `Check-in de semana ${st.week}${st.weeks && st.state !== 'done' ? ` de ${st.weeks}` : ''}`;
}
/* ---------- Cuaderno de dominadas ----------
   Registro específico de dominadas por día/semana del bloque (p. ej. Francisco,
   tercer bloque). Sin tabla nueva: cada apunte es una fila de workout_logs con
   day_name «Cuaderno de dominadas» y entries [{exercise, notebook:true, sets:
   [{reps, kg (lastre), assist (asistencia), rir}]}]; el cliente ya puede
   escribir sus filas y el coach leerlas (pausado no escribe, por RLS).
   Se aparta de los entrenos normales (historial, contadores, volumen) con
   isPullLog. Es un programa específico: sale SOLO a quien tenga asignado en
   su Ficha el servicio «Entrenamiento específico de dominadas»
   (client_service[clientId] = 'pullups', que viaja al cliente por
   my_settings; compatibilidad con la marca antigua client_start.pull en
   svcOf). Ni el plan con dominadas ni los apuntes ya guardados lo muestran
   por su cuenta; si se le cambia el servicio, los apuntes quedan guardados
   y vuelven a salir al volver a asignárselo. */
const PULL_DAY = 'Cuaderno de dominadas';
const isPullLog = l => !!l && l.day_name === PULL_DAY;
const pullVisible = cid => svcOf(cid) === 'pullups';
const pullEntry = l => ((l && l.entries) || []).find(e => e.notebook) || ((l && l.entries) || [])[0] || {exercise: 'Dominadas', sets: []};
const pullSets = l => pullEntry(l).sets || [];
/* Semana tipo del bloque de dominadas (Francisco): 7 sesiones, cada una con
   sus casillas. kind se guarda en la entrada; sets lleva las filas y extra
   los datos de sesión (tiempo, rondas, descanso hecho…). */
const PULL_KINDS = [
  {k: 'escalera',   l: 'Densidad escalera',            hint: 'Escalones de dominadas: apunta las reps de cada escalón y el tiempo total.'},
  {k: 'horizontal', l: 'Tirón horizontal y core',      hint: 'Remo y core: ejercicio, series x reps o segundos, kilos y RIR.'},
  {k: 'descanso',   l: 'Descanso',                     hint: 'Día de descanso: solo marca que lo has hecho y, si quieres, una nota.'},
  {k: 'aislamiento',l: 'Aislamiento y técnica',        hint: 'Trabajo accesorio y técnica: ejercicio, series x reps, kilos y RIR.'},
  {k: 'emom',       l: 'EMOM de 10 minutos',           hint: 'Reps de dominadas en cada minuto. El total sale solo.'},
  {k: 'fuerza',     l: 'Pruebas de fuerza máxima con lastre', hint: 'Cada intento: lastre, reps y si ha salido.'},
  {k: 'negativas',  l: 'Negativas parciales',          hint: 'Series de negativas: reps, segundos de bajada, lastre o ayuda y RIR.'},
  {k: 'libre',      l: 'Dominadas (libre)',            hint: 'Series sueltas de dominadas: reps, lastre o ayuda y RIR.'},
];
const pullKindOf = l => { const e = pullEntry(l); return PULL_KINDS.find(x => x.k === e.kind) || PULL_KINDS.at(-1); };
const pullReps = l => ['descanso', 'horizontal', 'aislamiento'].includes(pullEntry(l).kind) ? 0 : pullSets(l).reduce((a, x) => a + (num(x.series) || 1) * (num(x.reps) || 0), 0);
// Mejor serie: manda más lastre y más reps; la asistencia resta
const pullBest = logs => { let b = null;
  (logs || []).forEach(l => { if (['horizontal', 'aislamiento', 'descanso', 'emom'].includes(pullEntry(l).kind)) return;
    pullSets(l).forEach(x => { const r = num(x.reps); if (r == null || x.ok === 'no') return;
    const kg = num(x.kg) || 0, as = num(x.assist) || 0, sc = (kg - as) * 100 + r;
    if (!b || sc > b.sc) b = {reps: r, kg, assist: as, date: l.date, sc}; }); });
  return b; };
const pullSetTxt = (x, kind) => {
  if (kind === 'horizontal' || kind === 'aislamiento')
    return `${esc(x.label || 'Ejercicio')}: ${esc(x.series || 1)} x ${x.secs ? esc(x.secs) + ' s' : esc(x.reps ?? '-') + ' reps'}${num(x.kg) ? ` · ${fmtNum(num(x.kg))} kg` : ''}${x.rir ? ` (RIR ${esc(x.rir)})` : ''}`;
  if (kind === 'fuerza')
    return `${num(x.kg) ? '+' + fmtNum(num(x.kg)) + ' kg' : 'Sin lastre'} x ${esc(x.reps ?? '-')} reps${x.ok === 'no' ? ' · no ha salido' : x.ok === 'si' ? ' · conseguido' : ''}${x.rir ? ` (RIR ${esc(x.rir)})` : ''}`;
  if (kind === 'negativas')
    return `${esc(x.reps ?? '-')} reps · bajada ${esc(x.secs ?? '-')} s${num(x.kg) ? ` +${fmtNum(num(x.kg))} kg` : ''}${num(x.assist) ? ` con ${fmtNum(num(x.assist))} kg de ayuda` : ''}${x.rir ? ` (RIR ${esc(x.rir)})` : ''}`;
  return `${esc(x.reps ?? '-')} reps${num(x.kg) ? ` +${fmtNum(num(x.kg))} kg` : ''}${num(x.assist) ? ` con ${fmtNum(num(x.assist))} kg de ayuda` : ''}${x.rir ? ` (RIR ${esc(x.rir)})` : ''}`;
};
const pullExtraTxt = l => { const e = pullEntry(l), x = e.extra || {}, out = [];
  if (e.kind === 'escalera'){ if (x.rondas) out.push(`${esc(x.rondas)} rondas`); if (x.tiempo) out.push(`${esc(x.tiempo)} min`); }
  if (e.kind === 'emom'){ const mins = pullSets(l).filter(s2 => num(s2.reps) != null).length; out.push(`${mins} de 10 minutos`);
    if (num(x.kg)) out.push(`+${fmtNum(num(x.kg))} kg`); if (num(x.assist)) out.push(`${fmtNum(num(x.assist))} kg de ayuda`); }
  if (e.kind === 'descanso') out.push(x.done ? 'Descanso hecho' : 'Descanso');
  return out.join(' · '); };
const pullBestTxt = b => !b ? '-' : `${b.reps} reps${b.kg ? ` +${fmtNum(b.kg)} kg` : ''}${b.assist ? ` con ${fmtNum(b.assist)} kg de ayuda` : ''}`;
function pullWeekKey(cid, date){
  const st = blockState(cid, date);
  if (st && st.state !== 'future') return {k: 'b' + st.week, label: `Semana ${st.week}${st.weeks && st.state !== 'done' ? ` de ${st.weeks}` : ''} del bloque`, sort: st.week};
  const d = parseDate(date); d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  const ws = d.toLocaleDateString('sv-SE');
  return {k: 'w' + ws, label: `Semana del ${fmtDate(ws, {day: 'numeric', month: 'long'})}`, sort: ws};
}
function pullNotebookHTML(cid, logs, asCoach){
  const rows = (logs || []).filter(isPullLog).slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  S.cache.pullLogs = {...(S.cache.pullLogs || {}), ...Object.fromEntries(rows.map(l => [l.id, l]))};
  const curKey = pullWeekKey(cid, today()).k;
  const thisWeek = rows.filter(l => pullWeekKey(cid, l.date).k === curKey);
  const totalReps = rows.reduce((a, l) => a + pullReps(l), 0);
  const best = pullBest(rows);
  const groups = [];
  rows.forEach(l => { const w = pullWeekKey(cid, l.date);
    let g = groups.find(x => x.k === w.k); if (!g){ g = {...w, rows: []}; groups.push(g); } g.rows.push(l); });
  return `<div class="sec-title">Cuaderno de dominadas<span class="r muted">${rows.length} ${rows.length === 1 ? 'día apuntado' : 'días apuntados'}</span></div>
  <div class="card stack" style="margin-bottom:14px">
    <div class="stats" style="grid-template-columns:1fr 1fr 1fr;margin:0">
      <div class="stat"><small>Esta semana</small><b>${thisWeek.reduce((a, l) => a + pullReps(l), 0)}</b><i class="muted">reps en ${thisWeek.length} ${thisWeek.length === 1 ? 'día' : 'días'}</i></div>
      <div class="stat"><small>Total bloque</small><b>${totalReps}</b><i class="muted">reps</i></div>
      <div class="stat"><small>Mejor serie</small><b style="font-size:15px">${esc(pullBestTxt(best))}</b><i class="muted">${best ? fmtDate(best.date) : 'sin apuntes'}</i></div>
    </div>
    <div>
      <b class="small">Sesiones de esta semana</b>
      <div class="row wrap" style="gap:6px;margin-top:6px">${PULL_KINDS.slice(0, 7).map(kd => {
        const done = thisWeek.some(l => pullEntry(l).kind === kd.k);
        return `<button class="chip" data-act="pullAdd" data-cid="${esc(cid)}" data-kind="${kd.k}" style="cursor:pointer;${done ? 'background:var(--ok,#e7f6ec);font-weight:700' : ''}">${done ? '✓ ' : '+ '}${esc(kd.l)}</button>`; }).join('')}</div>
      <p class="tiny muted" style="margin:6px 0 0">Toca una sesión para apuntarla. Con ✓ ya está hecha esta semana; puedes apuntarla otra vez si la repites.</p>
    </div>
    ${!rows.length ? `<p class="small muted" style="margin:0">${asCoach ? 'Todavía no ha apuntado ningún día. Le sale en su pestaña Entreno para que lo rellene cada día que toque dominadas.' : 'Apunta cada día que hagas dominadas: series, repeticiones, lastre o ayuda y cómo te ha salido. Así vemos la progresión semana a semana.'}</p>` : ''}
    ${groups.map(g => { const gr = g.rows.reduce((a, l) => a + pullReps(l), 0), gb = pullBest(g.rows);
      return `<div>
      <div class="row between" style="margin-top:6px"><b class="small">${esc(g.label)}</b><span class="tiny muted">${gr} reps · mejor ${esc(pullBestTxt(gb))}</span></div>
      ${g.rows.map(l => { const e = pullEntry(l); return `<div class="row between" style="gap:8px;align-items:flex-start;padding:7px 0;border-top:1px solid var(--line,#eee)">
        <div class="grow small"><b>${esc(cap(fmtDate(l.date, {weekday: 'long', day: 'numeric', month: 'short'})))}</b> · ${esc(pullKindOf(l).l)}${e.kind === 'descanso' ? '' : ['horizontal', 'aislamiento'].includes(e.kind) ? ` · ${pullSets(l).length} ejercicios` : ` · ${pullReps(l)} reps`}${pullExtraTxt(l) ? ` · ${esc(pullExtraTxt(l))}` : ''}
          <div class="muted">${e.kind === 'emom' ? pullSets(l).map((x, i) => `Min ${i + 1}: ${esc(x.reps ?? '-')}`).join(' · ')
            : pullSets(l).map((x, i) => `${e.kind === 'escalera' ? 'Escalón' : e.kind === 'fuerza' ? 'Intento' : 'S'}${i + 1}: ${pullSetTxt(x, e.kind)}`).join(' · ') || (e.kind === 'descanso' ? '' : 'Sin series')}</div>
          ${l.notes ? `<div class="muted">${esc(l.notes)}</div>` : ''}</div>
        <span class="row" style="gap:4px;flex-wrap:nowrap"><button class="mini" data-act="pullEdit" data-id="${esc(l.id)}" data-cid="${esc(cid)}" aria-label="Editar apunte">${icon('edit')}</button>
        <button class="mini bad" data-act="pullDel" data-id="${esc(l.id)}" data-cid="${esc(cid)}" aria-label="Borrar apunte">${icon('trash')}</button></span>
      </div>`; }).join('')}
    </div>`; }).join('')}
  </div>`;
}
function pullForm(cid, row, kind0){
  const e0 = row ? pullEntry(row) : {kind: kind0 || 'escalera', sets: [], extra: {}};
  let kind = PULL_KINDS.some(x => x.k === e0.kind) ? e0.kind : 'libre';
  const F = {
    reps:   x => `<label class="f">Reps<input class="in" name="p_reps" inputmode="numeric" value="${esc(x.reps ?? '')}" placeholder="8"></label>`,
    kg:     (x, l = 'Lastre kg') => `<label class="f">${l}<input class="in" name="p_kg" inputmode="decimal" value="${esc(x.kg ?? '')}" placeholder="0"></label>`,
    assist: x => `<label class="f">Ayuda kg<input class="in" name="p_assist" inputmode="decimal" value="${esc(x.assist ?? '')}" placeholder="0"></label>`,
    rir:    x => `<label class="f">RIR<input class="in" name="p_rir" inputmode="numeric" value="${esc(x.rir ?? '')}" placeholder="-"></label>`,
    secs:   (x, l = 'Segundos') => `<label class="f">${l}<input class="in" name="p_secs" inputmode="numeric" value="${esc(x.secs ?? '')}" placeholder="30"></label>`,
    series: x => `<label class="f">Series<input class="in" name="p_series" inputmode="numeric" value="${esc(x.series ?? '')}" placeholder="3"></label>`,
    label:  x => `<label class="f" style="grid-column:span 2">Ejercicio<input class="in" name="p_label" value="${esc(x.label ?? '')}" placeholder="Remo invertido, plancha…"></label>`,
    ok:     x => `<label class="f">¿Ha salido?<select class="in" name="p_ok"><option value="si" ${x.ok !== 'no' ? 'selected' : ''}>Sí</option><option value="no" ${x.ok === 'no' ? 'selected' : ''}>No</option></select></label>`,
  };
  const del = `<button type="button" class="mini bad" data-x="delSet" aria-label="Quitar fila">${icon('trash')}</button>`;
  const rowHTML = (x = {}) => {
    const grid = cols => `<div class="pull-set" style="display:grid;grid-template-columns:${cols};gap:6px;align-items:end">`;
    if (kind === 'horizontal' || kind === 'aislamiento')
      return grid('1fr 1fr 1fr 1fr 34px') + F.label(x) + F.series(x) + F.reps(x) + F.secs(x, 'o segundos') + F.kg(x, 'Kilos') + F.rir(x) + del + '</div>';
    if (kind === 'fuerza')
      return grid('1fr 1fr 1fr 64px 34px') + F.kg(x) + F.reps(x) + F.ok(x) + F.rir(x) + del + '</div>';
    if (kind === 'negativas')
      return grid('1fr 1fr 1fr 1fr 64px 34px') + F.reps(x) + F.secs(x, 'Bajada (s)') + F.kg(x) + F.assist(x) + F.rir(x) + del + '</div>';
    return grid('1fr 1fr 1fr 64px 34px') + F.reps(x) + F.kg(x) + F.assist(x) + F.rir(x) + del + '</div>';
  };
  const defaults = () => kind === 'emom' ? Array.from({length: 10}, () => ({}))
    : kind === 'horizontal' ? [{label: 'Remo invertido'}, {label: 'Plancha'}]
    : kind === 'aislamiento' ? [{label: 'Dominadas escapulares'}, {label: 'Curl de bíceps'}]
    : kind === 'fuerza' ? [{}, {}, {}] : [{}, {}, {}];
  const extraHTML = x => {
    if (kind === 'escalera') return `<div class="grid2">
      <label class="f">Rondas completadas<input class="in" name="x_rondas" inputmode="numeric" value="${esc(x.rondas ?? '')}" placeholder="5"></label>
      <label class="f">Tiempo total (min)<input class="in" name="x_tiempo" inputmode="decimal" value="${esc(x.tiempo ?? '')}" placeholder="20"></label></div>`;
    if (kind === 'emom') return `<div class="grid2">
      <label class="f">Lastre kg<input class="in" name="x_kg" inputmode="decimal" value="${esc(x.kg ?? '')}" placeholder="0"></label>
      <label class="f">Ayuda kg<input class="in" name="x_assist" inputmode="decimal" value="${esc(x.assist ?? '')}" placeholder="0"></label></div>
      <p class="tiny muted" style="margin:0">Una casilla por minuto: las reps que haces al empezar cada minuto durante 10 minutos.</p>`;
    if (kind === 'descanso') return `<label class="check"><input type="checkbox" name="x_done" ${x.done === false ? '' : 'checked'}><span>Descanso hecho</span></label>`;
    return '';
  };
  const bodyHTML = (sets, extra) => `
    <p class="small muted" style="margin:0">${esc(PULL_KINDS.find(x => x.k === kind).hint)}</p>
    ${extraHTML(extra || {})}
    ${kind === 'descanso' ? '' : kind === 'emom'
      ? `<div id="pullSets" style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px">${Array.from({length: 10}, (_, i) =>
          `<label class="f">Min ${i + 1}<input class="in" name="p_reps" inputmode="numeric" value="${esc(sets[i]?.reps ?? '')}" placeholder="-"></label>`).join('')}</div>`
      : `<div id="pullSets" class="stack">${(sets.length ? sets : defaults()).map(rowHTML).join('')}</div>
         <button type="button" class="btn light sm" data-x="addSet">${icon('plus')} Añadir ${kind === 'escalera' ? 'escalón' : kind === 'fuerza' ? 'intento' : 'fila'}</button>`}`;
  modal(`<h2>${row ? 'Editar apunte' : 'Apuntar sesión'}</h2>
    <form id="fPull" class="stack" style="margin-top:10px">
      <div class="grid2"><label class="f">Fecha<input class="in" name="date" type="date" value="${esc(row?.date || today())}" max="${today()}"></label>
      <label class="f">Sesión<select class="in" name="kind">${PULL_KINDS.map(x => `<option value="${x.k}" ${x.k === kind ? 'selected' : ''}>${esc(x.l)}</option>`).join('')}</select></label></div>
      <div id="pullBody" class="stack">${bodyHTML(e0.sets || [], e0.extra || {})}</div>
      <label class="f">Notas<input class="in" name="notes" value="${esc(row?.notes || '')}" placeholder="Cómo ha ido (opcional)"></label>
      <div class="grid2"><button type="button" class="btn light" data-x="cancel">Cancelar</button>
      <button type="submit" class="btn gold">${icon('check')} Guardar</button></div>
    </form>`, (m, close) => {
    m.querySelector('[data-x=cancel]').onclick = close;
    m.querySelector('[name=kind]').onchange = ev => { kind = ev.target.value;
      m.querySelector('#pullBody').innerHTML = bodyHTML(kind === (e0.kind || 'libre') ? (e0.sets || []) : [], kind === (e0.kind || 'libre') ? (e0.extra || {}) : {}); };
    m.addEventListener('click', ev => {
      if (ev.target.closest('[data-x=addSet]')){
        const box = m.querySelector('#pullSets'), last = box.lastElementChild;
        const carry = {};
        ['p_kg', 'p_assist', 'p_label'].forEach(n => { const i = last?.querySelector(`[name=${n}]`); if (i && n !== 'p_label') carry[n.slice(2)] = i.value; });
        box.insertAdjacentHTML('beforeend', rowHTML(carry));
        box.lastElementChild.querySelector('input')?.focus();
      }
      const b = ev.target.closest('[data-x=delSet]');
      if (b){ const box = m.querySelector('#pullSets'); if (box.children.length > 1) b.closest('.pull-set').remove(); }
    });
    m.querySelector('#fPull').onsubmit = async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target), get = n => fd.getAll(n).map(v => String(v).trim());
      const reps = get('p_reps'), kgs = get('p_kg'), as = get('p_assist'), rirs = get('p_rir'),
            secs = get('p_secs'), series = get('p_series'), labels = get('p_label'), oks = get('p_ok');
      let sets = reps.map((r, i) => ({reps: r, kg: kgs[i] || '', assist: as[i] || '', rir: rirs[i] || '',
        secs: secs[i] || '', series: series[i] || '', label: labels[i] || '', ok: oks[i] || ''}))
        .map(x => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== '')));
      if (kind === 'emom') sets = reps.map(r => r === '' ? {} : {reps: r});
      else sets = sets.filter(x => x.reps || x.secs || x.label);
      const extra = {};
      if (kind === 'escalera'){ if (fd.get('x_rondas')) extra.rondas = String(fd.get('x_rondas')).trim();
        if (fd.get('x_tiempo')) extra.tiempo = String(fd.get('x_tiempo')).trim(); }
      if (kind === 'emom'){ if (fd.get('x_kg')) extra.kg = String(fd.get('x_kg')).trim();
        if (fd.get('x_assist')) extra.assist = String(fd.get('x_assist')).trim(); }
      if (kind === 'descanso') extra.done = !!fd.get('x_done');
      if (!fd.get('date')) return toast('Pon la fecha del apunte');
      if (kind !== 'descanso' && !sets.some(x => x.reps || x.secs))
        return toast(kind === 'emom' ? 'Apunta las reps de al menos un minuto' : 'Apunta al menos una fila con repeticiones o segundos');
      const out = {id: row?.id || uid(), client_id: cid, plan_id: row?.plan_id || null, day_name: PULL_DAY,
        date: fd.get('date'), notes: String(fd.get('notes') || '').trim() || null,
        entries: [{exercise: PULL_KINDS.find(x => x.k === kind).l, notebook: true, kind, sets, extra}]};
      try { await api.saveLog(out); close(); toast('Sesión guardada en el cuaderno'); render(); }
      catch(err){ toast(err.message || 'No se ha podido guardar. Revisa la conexión.', 4000); }
    };
  });
}
/* Cola de revisiones pendientes (solo coach): check-ins enviados y aún sin revisar,
   en orden de envío, el más antiguo primero, para que Julián no busque entre clientes.
   Marca de envío: la hora del mensaje de check-in (messages.created_at), que es la fiable;
   si ese mensaje no existe (falló o es antiguo), la fecha de la métrica.
   Revisada cuando Julián pulsa «Marcar revisada» (ck_reviewed {clientId: marca del
   check-in revisado} en app_settings) o cuando ya le envió un mensaje después del
   check-in. Un check-in nuevo posterior a la marca vuelve a entrar en la cola.
   «Dejar pendiente» (ck_pending {clientId: marca} en app_settings) la mantiene en
   la cola aunque ya le haya contestado un mensaje, hasta que pulse «Marcar
   revisada» o quite el pendiente; un check-in más nuevo deja la marca atrás. */
const ckReviewedAll = () => { try { return JSON.parse((S.settings || {}).ck_reviewed || '{}') || {}; } catch(e){ return {}; } };
const ckPendingAll = () => { try { return JSON.parse((S.settings || {}).ck_pending || '{}') || {}; } catch(e){ return {}; } };
// La marca puede ser la fecha de la métrica o la hora del mensaje: vale por día.
const ckPinned = (pin, baseDay) => !!pin && String(pin).slice(0, 10) >= baseDay;
const ckMsgTitle = body => { const first = String(body || '').split('\n')[0].trim();
  return /^Check-in( inicial| de semana \d+( de \d+)?)?$/.test(first) ? first : null; };
function reviewQueue(clients, mets, msgs, ckMsgs, reviewed, autoIds, pending){
  const lastMet = {}, lastCkMsg = {}, lastCoachMsg = {};
  (mets || []).forEach(m => { if (isCheckin(m) && (!lastMet[m.client_id] || m.date > lastMet[m.client_id].date)) lastMet[m.client_id] = m; });
  (ckMsgs || []).forEach(m => { if (m.sender_id === m.client_id && ckMsgTitle(m.body) &&
    (!lastCkMsg[m.client_id] || m.created_at > lastCkMsg[m.client_id].created_at)) lastCkMsg[m.client_id] = m; });
  (msgs || []).forEach(m => { if (m.sender_id !== m.client_id && !(autoIds && m.id && autoIds.has(m.id)) &&
    (!lastCoachMsg[m.client_id] || m.created_at > lastCoachMsg[m.client_id])) lastCoachMsg[m.client_id] = m.created_at; });
  const out = [];
  (clients || []).forEach(c => {
    if (c.status !== 'active') return;
    const met = lastMet[c.id], msg = lastCkMsg[c.id];
    if (!met && !msg) return;
    // El mensaje manda si es del mismo check-in o posterior a la última métrica;
    // una métrica más nueva sin mensaje usa su fecha como marca.
    const useMsg = msg && (!met || msg.created_at.slice(0, 10) >= met.date);
    const sentAt = useMsg ? msg.created_at : met.date + 'T00:00:00';
    const mark = useMsg ? msg.created_at : met.date;
    const pinned = ckPinned(pending && pending[c.id], met ? met.date : mark.slice(0, 10));
    if (!pinned && reviewed && reviewed[c.id] && reviewed[c.id] >= mark) return;
    if (!pinned && lastCoachMsg[c.id] && lastCoachMsg[c.id] > sentAt) return;
    out.push({client: c, sentAt, mark, pinned, exact: !!useMsg, noMsg: !useMsg && !!met, met: useMsg ? null : met,
      title: useMsg ? ckMsgTitle(msg.body) : checkinTitle(c.id, met.date)});
  });
  return out.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.sentAt < b.sentAt ? -1 : a.sentAt > b.sentAt ? 1 : 0));
}
/* Mensajes sin responder (solo coach): por cliente, los mensajes suyos desde la
   última respuesta real de Julián. Los automáticos no cuentan como respuesta.
   «since» es el pendiente más antiguo: con eso se ordena «Tus clientes» para
   responder por orden de envío, igual que la cola de revisiones. Al responder
   Julián, el cliente deja de estar pendiente y vuelve a su orden normal. */
function pendingMessages(msgs, autoIds){
  const out = {};
  [...(msgs || [])].sort((a, b) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)
    .forEach(m => {
      if (!m.client_id) return;
      if (m.sender_id === m.client_id){
        const p = out[m.client_id] || (out[m.client_id] = {since: m.created_at, lastAt: m.created_at, count: 0});
        p.count++; p.lastAt = m.created_at;
      } else if (!(m.id && autoIds && autoIds.has(m.id))) delete out[m.client_id];
    });
  return out;
}
/* Aviso de renovación, solo para el coach: en los 7 días previos al fin del bloque
   (fin = start + weeks*7, el día del check-in de semana Y) o bloque ya terminado. Solo clientes
   activos con duración; pausados no avisan y nada se manda al cliente solo.
   «Ya le escribí» lo silencia 7 días (renewal_snooze {clientId: {until, end}}; el end
   ata el silencio a ese bloque: si pone un bloque nuevo, el aviso vuelve a contar). */
const renewalSnoozeAll = () => { try { return JSON.parse((S.settings || {}).renewal_snooze || '{}') || {}; } catch(e){ return {}; } };
function renewalOf(c, on = today()){
  if (!c || c.status !== 'active') return null;
  const b = blockOf(c.id); if (!b || !b.weeks) return null;
  const end = addIso(b.start, b.weeks * 7), left = dayDiff(on, end);
  if (left > 6) return null;
  const sn = renewalSnoozeAll()[c.id];
  if (sn && sn.end === end && /^\d{4}-\d{2}-\d{2}$/.test(sn.until || '') && on < sn.until) return null;
  return left >= 0
    ? {kind: 'soon', end, weeks: b.weeks, daysLeft: left, tag: '🔁 Renueva',
       reason: `🔁 Renueva esta semana (termina el ${fmtDate(end)})`}
    : {kind: 'done', end, weeks: b.weeks, daysOver: -left, tag: '🔁 Terminado',
       reason: `🔁 Bloque terminado hace ${-left} ${-left === 1 ? 'día' : 'días'}`};
}
/* Cumpleaños: la fecha ya se guarda en profiles.birth_date (la pide el formulario
   de inicio y se puede corregir en la Ficha y en el Perfil del cliente).
   El mensaje automático lo envía steps-reminder el día del cumpleaños a la hora
   elegida en el Perfil del coach (birthday / birthday_hour / birthday_text en
   app_settings; birthday_log {clientId: año} lo escribe la función para no
   repetir). Quien nació un 29 de febrero lo celebra el 28 en años no bisiestos. */
const BIRTHDAY_DEFAULT = '¡Feliz cumpleaños, {nombre}! 🎂 Que tengas un día genial, rodeado de los tuyos. Hoy se celebra sin culpa: disfruta, que mañana seguimos a por ello. Un abrazo fuerte 💪';
const birthdayCfg = () => { const st = S.settings || {}; return {on: st.birthday !== 'off', hour: String(st.birthday_hour || '9'),
  text: (st.birthday_text || '').trim() ? st.birthday_text : BIRTHDAY_DEFAULT}; };
function validBirthDate(v, on = today()){
  if (!v) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = parseDate(v);
  return isoOf(d) === v && v <= on && +v.slice(0, 4) >= +on.slice(0, 4) - 110;
}
function birthdayOf(c, on = today()){
  const b = String(c?.birth_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b) || !validBirthDate(b, on)) return null;
  const y = +on.slice(0, 4), leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const md = b.slice(5) === '02-29' && !leap ? '02-28' : b.slice(5);
  return {today: on.slice(5) === md, age: y - +b.slice(0, 4), md};
}
const birthdaysToday = (clients, on = today()) => (clients || []).filter(c => c.status === 'active' && birthdayOf(c, on)?.today);
function blockHTML(c, asCoach){
  const st = blockState(c.id), fD = s => fmtDate(s, {day:'numeric', month:'short', year:'numeric'});
  if (!st) return asCoach ? `<div class="card row between" style="gap:10px;margin-bottom:12px"><div class="grow"><b>Semana del bloque</b>
      <div class="small muted">Pon la fecha de inicio en su Ficha y aquí veréis en qué semana estáis.</div></div>
      <button class="btn light sm" data-act="ctab" data-v="info">Poner fecha</button></div>` : '';
  const title = st.state === 'future' ? `Empieza el ${fD(st.start)}`
    : st.monthly ? `Mes a mes · Semana ${st.week}`
    : st.state === 'done' ? `Semana ${st.week} · bloque de ${st.weeks} semanas completado`
    : `Semana ${st.week}${st.weeks ? ` de ${st.weeks}` : ''}`;
  const sub = st.state === 'future' ? (st.monthly ? 'Cuota mes a mes, sin fin de bloque' : st.weeks ? `Bloque de ${st.weeks} semanas` : 'Sin duración de bloque')
    : `${st.monthly ? 'Mes a mes' : 'Inicio del bloque'}: ${fD(st.start)}${st.end ? ` · ${st.state === 'done' ? 'terminó' : 'fin previsto'}: ${fD(st.end)}` : ''}`;
  const lleva = st.state === 'future' ? ''
    : st.totalWeek === 0 ? `Primera semana contigo (desde el ${fD(st.since)})`
    : `Lleva ${st.totalWeek} ${st.totalWeek === 1 ? 'semana' : 'semanas'} contigo (desde el ${fD(st.since)})`;
  const rn = asCoach ? renewalOf(c) : null;
  return `<div class="card" style="margin-bottom:12px"><div class="row between" style="gap:10px">
      <b>${esc(title)}</b>${st.weeks && st.state !== 'future' ? `<span class="small muted">${st.pct} %</span>` : ''}</div>
    ${st.weeks ? `<div class="bar"><i style="width:${st.pct}%"></i></div>` : ''}
    <div class="small muted">${esc(sub)}</div>
    ${lleva ? `<div class="small" style="margin-top:2px"><b>${esc(lleva)}</b></div>` : ''}
    ${rn ? `<div class="small" style="margin-top:8px"><b>${esc(rn.reason)}</b></div>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
      <button class="btn gold sm" data-act="renewMsg" data-id="${esc(c.id)}">${icon('chat')} Escribirle para renovar</button>
      <button class="btn light sm" data-act="renewSnooze" data-id="${esc(c.id)}">Ya le escribí</button></div>` : ''}</div>`;
}
/* Mensaje de invitación para nuevos clientes: el coach lo copia y lo pega donde
   quiera (WhatsApp, Instagram…). Texto dictado por Julián; puede retocarlo en su
   Perfil y se guarda en app_settings.invite_message. Solo lo ve el coach. */
const INVITE_DEFAULT = `¡Hola! Aquí tienes tu app de JPR Coach, donde vas a tener tu entreno, tu plan de alimentación y el chat conmigo 💪

👉 https://n2wh4yyffb-dot.github.io/jpr-coach/

Para tenerla en la pantalla de inicio como una app más:

📱 iPhone
1. Abre el enlace con Safari
2. Pulsa el botón de compartir (el cuadrado con la flecha hacia arriba)
3. Toca "Añadir a pantalla de inicio" y luego "Añadir"

🤖 Android
1. Abre el enlace con Chrome
2. Toca los tres puntos de arriba a la derecha
3. Toca "Instalar aplicación" o "Añadir a pantalla de inicio"

A partir de ahí entra siempre desde el icono de JPR Coach. Crea tu cuenta con tu email y ya me aparecerás a mí.

Cualquier duda me dices 🙌`;
const inviteMsg = () => { const v = (S.settings || {}).invite_message; return v && v.trim() ? v : INVITE_DEFAULT; };
/* Mensaje de formulario de inicio completado: botón en el chat (solo coach, junto
   a enviar) que lo deja como borrador editable, sin enviarlo. Editable en el
   Perfil del coach; se guarda en app_settings.intake_done_message y {nombre}
   se sustituye por el primer nombre del cliente. Vacío = este texto.
   Además (v137, pedido por Julián el 2026-12-21: «preparalo pero dejalo de
   forma editable para revisarlo primero antes de enviarlo»): cuando un cliente
   envía su formulario por primera vez, al abrir Julián su chat el mensaje ya
   viene PREPARADO como borrador editable en la caja de texto, con un aviso.
   Nunca se envía solo: lo revisa, lo ajusta si quiere y lo manda él con la
   flechita, o lo descarta con el botón del aviso. No hace falta SQL nuevo:
   el pendiente se deduce de datos que ya existen (el mensaje del cliente
   «Formulario de inicio completado» que manda iqSend al primer envío; las
   correcciones mandan otro texto y el formulario rellenado por el coach no
   manda ninguno) y solo se apunta la marca de enviado/descartado en
   app_settings.intake_done_draft {clientId: id de ese mensaje}, como ya se
   hace con ck_reviewed o renewal_snooze. Si Julián ya le escribió cualquier
   mensaje suyo después del formulario (los automáticos no cuentan), tampoco
   sale: ya le contestó. Solo cuentan envíos desde el 2026-12-20 (cuando lo
   pidió): a clientes antiguos no se les reabre un borrador caducado; para
   ellos sigue el botón manual de siempre. */
/* intake-draft-logic:start */
const INTAKE_DRAFT_SINCE = '2026-12-20';
const intakeFormMsg = m => !!m && m.sender_id === m.client_id &&
  /^Formulario de inicio completado\b/.test(String(m.body || ''));
/* Devuelve el id del mensaje de formulario cuyo borrador sigue pendiente, o
   null. marks = app_settings.intake_done_draft ya parseado; autoIds = ids de
   mensajes automáticos (plan, recordatorios) que no cuentan como respuesta. */
function intakeDraftMark(msgs, cid, marks, autoIds){
  const form = [...(msgs || [])]
    .filter(m => m && m.client_id === cid && intakeFormMsg(m) && String(m.created_at || '') >= INTAKE_DRAFT_SINCE)
    .sort((a, b) => String(a.created_at) < String(b.created_at) ? -1 : 1)
    .at(-1);
  if (!form) return null;
  if (marks && marks[cid] === form.id) return null;   // ya enviado o descartado
  const replied = (msgs || []).some(m => m && m.client_id === cid && m.sender_id !== cid &&
    String(m.created_at || '') > String(form.created_at || '') && !(m.id && autoIds && autoIds.has(m.id)));
  return replied ? null : form.id;
}
/* Poner el borrador sin pisar texto ya escrito: vacío → el borrador; si ya
   está → igual; si hay otro texto → se añade debajo, separado. */
const mergeIntakeDraft = (cur, txt) => !String(cur || '').trim() ? txt
  : String(cur).includes(txt) ? cur
  : String(cur).replace(/\s+$/, '') + '\n\n' + txt;
/* Al descartar se quita solo el borrador de la caja; el texto propio se queda. */
const removeIntakeDraft = (cur, txt) => String(cur || '') === txt ? ''
  : String(cur || '').replace('\n\n' + txt, '').replace(txt + '\n\n', '').replace(txt, '');
/* intake-draft-logic:end */
const INTAKE_DONE_DEFAULT = 'Hola {nombre}, gracias por rellenar el formulario. Ya lo tengo todo y estoy preparando tu plan. Aun así, si me hiciera falta cualquier otra cosa te lo pido antes de terminarlo. En cuanto lo tenga listo te llegará un aviso por aquí y empezamos.';
const intakeDoneMsg = () => { const v = (S.settings || {}).intake_done_message; return v && v.trim() ? v : INTAKE_DONE_DEFAULT; };
const intakeDoneText = name => intakeDoneMsg().replace(/\{nombre\}/gi, firstName(name) || '').replace(/Hola\s+,/, 'Hola,');
const intakeDraftAll = () => { try { return JSON.parse((S.settings || {}).intake_done_draft || '{}') || {}; } catch(e){ return {}; } };
/* Apunta enviado/descartado para que el borrador no vuelva a salir (ni en otro
   dispositivo). Se releen los ajustes antes de escribir para no pisar marcas
   de otros clientes. Si falla, no pasa nada grave: al enviar, el propio
   mensaje de Julián ya hace que no vuelva a salir. */
async function markIntakeDraft(cid, mark){
  await refreshSettings();
  const all = intakeDraftAll(); all[cid] = mark;
  await api.saveSetting('intake_done_draft', JSON.stringify(all));
  S.settings = {...(S.settings || {}), intake_done_draft: JSON.stringify(all)};
}
/* Mensaje personalizado tras la revisión (solo coach, botón junto a enviar, al
   lado del de formulario): se genera con datos reales ya cargados de ese
   cliente (semana del bloque, medidas/check-ins de body_metrics y entrenos de
   workout_logs) y queda como borrador EDITABLE en la caja de texto. Nunca se
   envía solo: Julián lo lee, lo ajusta y lo manda él. Si faltan datos no se
   inventa ninguna cifra, se dice solo lo que hay. La redacción cambia según la
   situación (primera revisión, bajando bien, semana parada, subida, mucho
   tiempo) y con una variante estable por cliente y semana, para que no sea el
   mismo texto cambiando solo el nombre. */
function reviewMsgText({name, block, mets, logs, svc}){
  const fn = firstName(name);
  const ms = [...(mets || [])].filter(m => m && m.date).sort((a, b) => a.date.localeCompare(b.date));
  const cks = ms.filter(isCheckin);
  const serie = k => ms.filter(m => num(m[k]) != null).map(m => ({date: m.date, v: num(m[k])}));
  const w = serie('weight_kg'), wa = serie('waist_cm');
  const dW = w.length > 1 ? w.at(-1).v - w[0].v : null;                 // desde el inicio
  const dWlast = w.length > 1 ? w.at(-1).v - w.at(-2).v : null;          // última revisión
  const dWa = wa.length > 1 ? wa.at(-1).v - wa[0].v : null;
  const dWaLast = wa.length > 1 ? wa.at(-1).v - wa.at(-2).v : null;
  const week = block && block.state !== 'future' ? (block.totalWeek ?? block.week) : null;
  const seed = [...`${fn}|${week ?? ''}|${cks.length}`].reduce((a, c) => a + c.charCodeAt(0), 0);
  const pick = arr => arr[seed % arr.length];
  const kg = v => `${fmtNum(Math.abs(v))} kg`, cm = v => `${fmtNum(Math.abs(v))} cm`;
  const entrenos7 = svc === 'nutri' ? null
    : new Set((logs || []).filter(l => l && l.date && !isPullLog(l) && l.date >= addIso(today(), -6)).map(l => l.date)).size;
  const primera = cks.length <= 1 && (week == null || week <= 1);
  const bajando = (dW != null && dW <= -1) || (dWa != null && dWa <= -2);
  const parada = dWlast != null && Math.abs(dWlast) < 0.2 && cks.length >= 3;
  const subida = dWlast != null && dWlast >= 0.4 && !(dWaLast != null && dWaLast <= -0.5);
  const mucho = week != null && week >= 12;

  const saludo = fn ? `Hola ${fn},` : 'Hola,';
  const apertura = pick([
    'acabo de revisar tu check-in de esta semana y quería que vieras el trabajo que llevas hecho.',
    'he estado mirando tu revisión de esta semana y me apetecía dejártelo por escrito.',
    'revisión vista. Te dejo un resumen rápido de cómo vas, que a veces uno no se da cuenta de lo que lleva avanzado.',
  ]);
  const tiempo = week == null ? ''
    : week === 0 ? 'Estamos en tu primera semana, así que esto acaba de empezar.'
    : mucho ? `Llevamos ya ${week} semanas trabajando juntos${block.weeks && block.state !== 'done' && week === block.week ? `, de un bloque de ${block.weeks}` : ''}, y eso ya dice mucho de ti.`
    : `Llevas ${week} ${week === 1 ? 'semana' : 'semanas'} conmigo${block.weeks && block.state !== 'done' && week === block.week ? ` de un bloque de ${block.weeks}` : ''}.`;
  const progreso = [];
  if (dW != null && Math.abs(dW) >= 0.2) progreso.push(dW < 0
    ? `desde que empezaste has bajado ${kg(dW)} (de ${fmtNum(w[0].v)} a ${fmtNum(w.at(-1).v)} kg)`
    : `desde que empezaste estás ${kg(dW)} por encima (de ${fmtNum(w[0].v)} a ${fmtNum(w.at(-1).v)} kg)`);
  if (dWa != null && Math.abs(dWa) >= 0.5) progreso.push(dWa < 0
    ? `la cintura te ha bajado ${cm(dWa)}`
    : `la cintura está ${cm(dWa)} por encima de cuando empezaste`);
  const progresoTxt = progreso.length
    ? `En números: ${progreso.join(' y ')}. Eso no sale solo, sale de las semanas que llevas cumpliendo.`
    : primera ? 'Todavía es pronto para hablar de números, lo importante ahora es coger el ritmo y que el plan te encaje en tu día a día.'
    : 'Esta semana no me centro en un número suelto, me centro en que sigues aquí haciendo el trabajo.';
  const semanaTxt = dWlast == null || primera ? ''
    : dWlast <= -0.3 ? pick([`Y esta semana en concreto has bajado ${kg(dWlast)} más.`, `Esta semana has recortado otros ${kg(dWlast)}.`])
    : parada ? 'Esta semana el peso se ha quedado prácticamente igual. Pasa, y no significa que no estés avanzando: el cuerpo no baja en línea recta.'
    : subida ? `Esta semana el peso ha subido ${kg(dWlast)}. Sin agobios: una semana no borra el trabajo de las anteriores, lo miramos y ajustamos lo que haga falta.`
    : '';
  const constancia = [
    cks.length >= 3 ? `Llevas ${cks.length} check-ins enviados, y eso me permite ajustarte bien el plan.` : '',
    entrenos7 ? `Esta última semana tienes ${entrenos7} ${entrenos7 === 1 ? 'entreno registrado' : 'entrenos registrados'}.` : '',
  ].filter(Boolean).join(' ');
  const cierre = primera
    ? pick(['Quédate con eso: ya has dado el paso más difícil, que es empezar. Seguimos esta semana igual, sin prisa y sin pausa.',
            'Lo único que te pido ahora es constancia. Del resto me encargo yo.'])
    : parada ? pick(['Seguimos igual esta semana y lo volvemos a mirar en la próxima revisión. Confía en el proceso, que vas bien.',
                     'No cambies nada por tu cuenta, que para eso estoy yo. Seguimos y en la próxima revisión lo valoramos.'])
    : subida ? 'Esta semana volvemos a lo básico, sin castigos ni recortes raros. Me cuentas cualquier cosa que te haya costado y lo adaptamos.'
    : bajando ? pick(['Sigue así, que este ritmo es el que se mantiene. Cualquier semana que se te complique me lo dices y lo adaptamos, pero no pares.',
                      'Este es el camino. No hace falta hacerlo perfecto, hace falta seguir haciéndolo como hasta ahora.'])
    : mucho ? 'Después de todo este tiempo sigues aquí, y eso es lo que marca la diferencia. A por otra semana.'
    : 'Seguimos esta semana igual. Cualquier duda o semana complicada, me lo dices por aquí y lo vemos.';
  return [`${saludo} ${apertura}`, [tiempo, progresoTxt, semanaTxt, constancia].filter(Boolean).join(' '), cierre]
    .filter(Boolean).join('\n\n');
}
/* Mensaje universal al actualizar un plan o subir un archivo: el mismo texto
   para entreno, alimentación y archivo, enviado AUTOMÁTICAMENTE al chat del
   cliente (ver planNotice). Editable en el Perfil del coach
   (app_settings.plan_notice_message, vacío = este texto, {nombre} = primer
   nombre del cliente). */
const PLAN_NOTICE_DEFAULT = 'Hola {nombre}, te he actualizado tu plan. Échale un ojo en la app y cualquier duda me dices por aquí.';
const planNoticeMsg = () => { const v = (S.settings || {}).plan_notice_message; return v && v.trim() ? v : PLAN_NOTICE_DEFAULT; };
const planNoticeText = name => planNoticeMsg().replace(/\{nombre\}/gi, firstName(name) || '').replace(/Hola\s+,/, 'Hola,');
/* Recordatorio automático de check-in pendiente (lo manda steps-reminder): aviso al móvil
   el día que toca; si al día siguiente no lo ha enviado, mensaje en su chat + aviso; y a los
   3 días, otro mensaje + aviso. Textos editables en Perfil del coach
   (checkin_reminder_message / checkin_reminder_message2, vacío = original, {nombre}).
   La función apunta los ids de esos mensajes en checkin_reminder_log para no repetir y para
   que aquí no cuenten como respuesta del coach (cola de revisiones y semáforo). */
const CK_REMINDER_DEFAULT = 'Hola {nombre}, te falta el check-in de esta semana. Cuando puedas mándamelo por la app y te reviso cómo vas. Si esta semana no puedes hacerlo, dímelo y lo dejamos para la siguiente.';
const CK_REMINDER2_DEFAULT = 'Hola {nombre}, todavía me falta tu check-in de esta semana. Cuando puedas mándamelo por la app y te reviso cómo vas. Si esta semana no puedes hacerlo, dímelo y lo dejamos para la siguiente.';
const ckReminderMsg = () => { const v = (S.settings || {}).checkin_reminder_message; return v && v.trim() ? v : CK_REMINDER_DEFAULT; };
const ckReminder2Msg = () => { const v = (S.settings || {}).checkin_reminder_message2; return v && v.trim() ? v : CK_REMINDER2_DEFAULT; };
const autoCkMsgIds = () => { const ids = new Set();
  try { const log = JSON.parse((S.settings || {}).checkin_reminder_log || '{}') || {};
    Object.values(log).forEach(wins => Object.values(wins || {}).forEach(tr => { if (tr?.d1) ids.add(tr.d1); if (tr?.d3) ids.add(tr.d3); })); } catch(e){}
  return ids; };
/* Avisos automáticos de plan/archivo (ver planNotice): sus ids se apuntan en
   plan_notice_log para que no cuenten como respuesta del coach en la cola de
   revisiones, el semáforo ni la revisión de onboarding. */
const autoMsgIds = () => { const ids = autoCkMsgIds();
  try { (JSON.parse((S.settings || {}).plan_notice_log || '[]') || []).forEach(id => ids.add(id)); } catch(e){}
  try { Object.values(JSON.parse((S.settings || {}).ck_notice_log || '{}') || {}).forEach(wins => Object.values(wins || {}).forEach(id => ids.add(id))); } catch(e){}
  return ids; };
/* Aviso de revisiones a TODOS los clientes activos (botón del coach en
   Clientes): lista previa con casillas y confirmación; nunca sale solo.
   Destinatarios (Julián, 2026-12-21): todos los activos, dé igual el día
   de revisión que tengan y hayan enviado o no la de esta semana, porque
   jueves 24, viernes 25 Navidad y sábado/domingo no trabaja revisiones.
   Fuera solo pausados/pendientes y bloque aún sin empezar. El envío va al
   chat de cada uno con su aviso al móvil, y cada mensaje se apunta en
   app_settings.ck_notice_log {clientId: {lunesDeLaSemana: idMensaje}}
   para no repetir el aviso la misma semana y para que no cuente como
   respuesta del coach. */
const CK_NOTICE_DEFAULT = 'El miércoles por la mañana es el último momento para las revisiones de esta semana. Quien no la mande antes, pasará al siguiente lunes.';
const ckNoticeLogAll = () => { try { return JSON.parse((S.settings || {}).ck_notice_log || '{}') || {}; } catch(e){ return {}; } };
const ckNoticeWeek = () => ckLastDow(1); // lunes de esta semana: clave anti-duplicados común
function ckNoticeTargets(clients){
  const log = ckNoticeLogAll(), week = ckNoticeWeek();
  return (clients || []).filter(c => c.status === 'active')
    .map(c => ({client: c, win: checkinWindow(c.id), block: blockState(c.id)}))
    .filter(x => x.block?.state !== 'future')
    .map(x => ({id: x.client.id, name: x.client.full_name || x.client.email || 'Cliente',
      start: week, day: x.win.day, every: x.win.every,
      notified: !!(log[x.client.id] && log[x.client.id][week])}))
    .sort((a, b) => a.name.localeCompare(b.name));
}
async function doCopyInvite(){
  // En el Perfil copia lo que se ve en el cuadro (aunque aún no lo haya guardado);
  // en la lista de clientes, el texto guardado o el de por defecto.
  const ta = document.querySelector('#fInvite textarea[name=text]');
  const txt = ta && ta.value.trim() ? ta.value : inviteMsg();
  try { await navigator.clipboard.writeText(txt); }
  catch(e){
    const t = document.createElement('textarea');
    t.value = txt; t.setAttribute('readonly', '');
    t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(t); t.focus(); t.select();
    try { t.setSelectionRange(0, txt.length); } catch(_){}
    let okCopy = false;
    try { okCopy = document.execCommand('copy'); } catch(_){}
    t.remove();
    if (!okCopy) return toast('No se ha podido copiar. Mantén pulsado el texto para copiarlo a mano.', 4000);
  }
  toast('Mensaje copiado. Pégalo donde quieras');
}
const initials = n => (n || '?').trim().split(/\s+/).slice(0,2).map(w => w[0]).join('').toUpperCase() || '?';
const firstName = n => (n || '').trim().split(/\s+/)[0] || '';
const getPath = (o, p) => p.split('.').reduce((a,k) => a?.[k], o);
const setPath = (o, p, v) => { const ks = p.split('.'); let t = o; for (let i = 0; i < ks.length - 1; i++){ if (t[ks[i]] == null) t[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; t = t[ks[i]]; } t[ks[ks.length-1]] = v; };

function toast(msg, ms = 2400){
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function modal(html, onMount, opts = {}){
  const m = document.createElement('div'); m.className = 'modal' + (opts.cls ? ' ' + opts.cls : '');
  m.innerHTML = `<div class="sheet">${html}</div>`;
  document.body.appendChild(m);
  let closed = false;
  const close = () => { if (closed) return; closed = true; document.removeEventListener('keydown', onKey); m.remove(); opts.onClose && opts.onClose(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  if (opts.esc) document.addEventListener('keydown', onKey);
  m.addEventListener('click', e => { if (e.target === m) close(); });
  onMount && onMount(m, close);
  return close;
}
function confirmBox(title, text, okLabel = 'Sí, continuar', danger = false, cancelLabel = 'Cancelar'){
  return new Promise(res => {
    let done = false; const fin = v => { if (!done){ done = true; res(v); } };
    modal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">${esc(cancelLabel)}</button>
      <button class="btn ${danger ? 'danger' : ''}" data-x="ok">${esc(okLabel)}</button></div>`, (m, close) => {
      m.querySelector('[data-x=no]').onclick = () => { fin(false); close(); };
      m.querySelector('[data-x=ok]').onclick = () => { fin(true); close(); };
    }, {esc: true, onClose: () => fin(false)});
  });
}

/* ---------- Iconos ---------- */
const I = {
  dumbbell:'<path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11"/>',
  food:'<path d="M7 3v8a2 2 0 0 0 2 2v8M11 3v8a2 2 0 0 1-2 2M9 3v6M17 21V3c-2 0-3 2-3 5v5h3"/>',
  chart:'<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  home:'<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  back:'<path d="m15 18-6-6 6-6"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  check:'<path d="m5 12 5 5 9-10"/>',
  edit:'<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  logout:'<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/>',
  up:'<path d="m6 15 6-6 6 6"/>', down:'<path d="m6 9 6 6 6-6"/>',
  x:'<path d="M6 6l12 12M18 6 6 18"/>',
  scale:'<path d="M5 21h14l-1-14H6z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
  play:'<path d="M7 4l13 8-13 8z"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  chat:'<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  camera:'<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  file:'<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>',
  clip:'<path d="m20 12.5-8.2 8.2a5 5 0 0 1-7-7L13 5.5a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4"/>',
  form:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4a3 3 0 0 1 6 0"/><path d="m9 14 2 2 4-4"/>',
  send:'<path d="M4 12 20 4l-6 16-3-7z"/>',
  mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  upload:'<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  card:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  ext:'<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  bell:'<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  swap:'<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  heart:'<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
};
/* ---------- Conectar mi salud: datos que se pueden compartir ---------- */
const HEALTH_CONSENT_V = '2026-12-12'; // iPhone (Atajos) y Android (Health Connect)
/* ---------- Avisos en el móvil (Web Push) ---------- */
const VAPID_PUBLIC = 'BBB7ImvcJcuCr0U3ETE3_9G6XQm1ojU-Xntoe8mfE7eUhYvpcfW-h8DiEXgsX0Sd7tJo6nGR8_wKcn2IprgfjTk';
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const isAndroid = /Android/.test(navigator.userAgent);
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const b64uBytes = s => { const p = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4); return Uint8Array.from(atob(p), c => c.charCodeAt(0)); };
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('La app aún se está instalando. Ciérrala, vuelve a abrirla y prueba otra vez.')), 6000))]);
async function pushState(){
  if (DEMO) return 'demo';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIOS && !isStandalone() ? 'install' : 'unsupported';
  if (isIOS && !isStandalone()) return 'install';
  if (Notification.permission === 'denied') return 'denied';
  try { const reg = await swReady(); return (await reg.pushManager.getSubscription()) ? 'on' : 'off'; } catch(e){ return 'off'; }
}
const HM = [
  {k:'steps', l:'Pasos', s:'Pasos', u:'', d:0, desc:'pasos del día'},
  {k:'sleep_h', l:'Sueño', s:'Sueño', u:'', d:1, desc:'lo que dormiste la noche anterior'},
  {k:'resting_hr', l:'FC en reposo', s:'FC', u:'lpm', d:0, desc:'pulsaciones en reposo'},
  {k:'hrv_ms', l:'VFC', s:'VFC', u:'ms', d:0, desc:'variabilidad cardiaca (recuperación)'},
  {k:'active_kcal', l:'Calorías activas', s:'kcal', u:'kcal', d:0, desc:'energía gastada al moverte'},
  {k:'weight_kg', l:'Peso', s:'Peso', u:'kg', d:1, desc:'si tienes báscula conectada a Salud'},
];
const hmOf = k => HM.find(m => m.k === k);
const fmtSleep = h => { if (h == null) return '-'; const m = Math.round(h * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const fmtH = (k, v) => v == null ? '-' : k === 'sleep_h' ? fmtSleep(v) : fmtNum(v, hmOf(k).d);
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');
const isoDaysAgo = n => { const x = new Date(); x.setDate(x.getDate() - n); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const ago = iso => { if (!iso) return 'todavía nada'; const s = (Date.now() - new Date(iso)) / 1000; if (s < 90) return 'hace un momento'; if (s < 3600) return `hace ${Math.round(s / 60)} min`; if (s < 86400) return `hace ${Math.round(s / 3600)} h`; return relDate(new Date(iso).toLocaleDateString('sv-SE')); };
function seedHealth(){
  const days = [];
  for (let k = 29; k >= 0; k--){
    const w = k % 7, r = Math.sin(k * 1.7);
    days.push({client_id:'demo-ana', day: isoDaysAgo(k), steps: k === 0 ? 6240 : Math.round(8200 + r * 2600 + (w === 0 ? -3000 : 0)), sleep_h: k === 0 ? 6.1 : +(7.2 + Math.sin(k * 2.3) * .8).toFixed(2),
      resting_hr: k === 0 ? 63 : Math.round(57 + Math.sin(k * .9) * 2), hrv_ms: k === 0 ? 38 : Math.round(52 + Math.sin(k * 1.3) * 7), active_kcal: k === 0 ? 310 : Math.round(480 + r * 140),
      weight_kg: k % 3 === 0 ? +(69.9 - (29 - k) * .03).toFixed(1) : null, updated_at: new Date(Date.now() - k * 864e5).toISOString()});
  }
  return {links: [{client_id:'demo-ana', token: 'demo' + '0'.repeat(28), metrics: HM.map(m => m.k), consent_version: HEALTH_CONSENT_V, consented_at: new Date(Date.now() - 30 * 864e5).toISOString(),
    last_sync_at: new Date(Date.now() - 40 * 60e3).toISOString(), last_payload: {steps: 6240, sueno: 366, fc_reposo: 63, vfc: 38, calorias: 310, peso: ''}}], days};
}

const icon = (n, fill) => `<svg viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${I[n]}</svg>`;

const EXERCISES = ['Sentadilla','Sentadilla frontal','Sentadilla búlgara','Prensa de piernas','Peso muerto','Peso muerto rumano','Hip thrust','Puente de glúteo','Zancadas','Step up','Extensión de cuádriceps','Curl femoral tumbado','Curl femoral sentado','Elevación de gemelos','Press banca','Press banca inclinado','Press con mancuernas','Fondos','Flexiones','Aperturas','Press militar','Press de hombro con mancuernas','Elevaciones laterales','Pájaros','Face pull','Dominadas','Jalón al pecho','Remo con barra','Remo con mancuerna','Remo en polea','Pullover','Curl de bíceps','Curl martillo','Extensión de tríceps en polea','Press francés','Plancha','Plancha lateral','Rueda abdominal','Crunch en polea','Pallof press','Kettlebell swing','Farmer walk','Remo ergómetro','Bici','Cinta'];

/* =====================================================================
   Capa de datos: Supabase o demo local
   ===================================================================== */
const TABLES = {
  workout_plans: ['id','client_id','name','notes','days','active'],
  nutrition_plans: ['id','client_id','name','kcal','protein_g','carbs_g','fat_g','water_l','meals','guidelines','active'],
  workout_logs: ['id','client_id','plan_id','day_name','date','entries','rpe','notes','duration_min'],
  body_metrics: ['id','client_id','date','weight_kg','height_cm','waist_cm','hip_cm','chest_cm','arm_cm','thigh_cm','body_fat','visceral_fat','muscle_kg','bmi','subcut_fat','skeletal_pct','bone_kg','lean_kg','metabolic_age','bmr_kcal','water_pct','protein_pct','sleep','stress','energy','notes'],
  messages: ['id','client_id','sender_id','body','image_path','audio_path','audio_secs','reply_to','reply_name','reply_text'],
  progress_photos: ['id','client_id','date','pose','path','notes','deleted_at'],
  documents: ['id','client_id','name','kind','path','size_bytes'],
  billing: ['client_id','plan_name','amount_cents','currency','period','manual_until'],
  payments: ['id','client_id','amount_cents','currency','status','description','paid_at'],
};
const PROFILE_FIELDS_CLIENT = ['full_name','phone','birth_date','height_cm','goal','welcomed_at','avatar_path','lang'];
const PROFILE_FIELDS_COACH = [...PROFILE_FIELDS_CLIENT, 'status', 'notes'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k] === '' ? null : o[k]]));
/* Archivo adjunto en el chat (PDF, documento, vídeo…): va al bucket privado y el mensaje
   lleva al final una referencia oculta con la ruta y el nombre; la burbuja la pinta como
   tarjeta descargable. Así no hace falta ninguna columna nueva en Supabase. */
const FILE_MARK = /\n?📎\[jpr-file:([^\]|]+)\|([^\]|]*)(?:\|(\d+))?\]\s*$/;
const fileMark = (path, name, size) => `📎[jpr-file:${path}|${String(name || 'archivo').replace(/[\]|]/g, '')}${size ? '|' + Math.round(size) : ''}]`;
const parseFileMark = body => { const m = String(body || '').match(FILE_MARK); return m ? {path: m[1], name: m[2] || 'archivo', size: m[3] ? +m[3] : 0, text: String(body).replace(FILE_MARK, '').trim()} : null; };
const isVideoName = name => /\.(mp4|mov|webm|m4v)$/i.test(String(name || ''));

/* Papelera de fotos de progreso (30 días). Con fase17 la fecha va en deleted_at
   y RLS oculta la fila al cliente. Antes de ejecutar ese SQL, la app guarda la
   misma fecha como marca al principio de notes, conservando la nota original
   detrás, para que la papelera funcione igual y nada se borre por error. */
const TRASH_DAYS = 30;
const TRASH_MARK = /^__jpr_papelera__:([^\n]+)\n?([\s\S]*)$/;
const trashMark = (iso, notes) => `__jpr_papelera__:${iso}\n${notes || ''}`;
const photoTrashAt = row => row?.deleted_at || (String(row?.notes || '').match(TRASH_MARK)?.[1] || null);
const photoNotes = row => { const m = String(row?.notes || '').match(TRASH_MARK); return m ? (m[2] || null) : (row?.notes ?? null); };
const photoInTrash = row => !!photoTrashAt(row);
const photoTrashDaysLeft = row => { const t = Date.parse(photoTrashAt(row) || ''); return Number.isNaN(t) ? TRASH_DAYS : Math.max(0, Math.ceil((t + TRASH_DAYS * 864e5 - Date.now()) / 864e5)); };
const photoTrashExpired = row => { const t = Date.parse(photoTrashAt(row) || ''); return !Number.isNaN(t) && Date.now() - t > TRASH_DAYS * 864e5; };

function SupabaseAPI(){
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  const ok = ({data, error}) => { if (error) throw error; return data; };
  const list = (t, cid, order = 'created_at', asc = false) => sb.from(t).select('*').eq('client_id', cid).order(order, {ascending: asc}).then(ok);
  const upsert = (t, row) => sb.from(t).upsert(pick(row, TABLES[t])).select().single().then(ok);
  const del = (t, id) => sb.from(t).delete().eq('id', id).then(ok);
  const setActive = async (t, row) => {
    const saved = await upsert(t, row);
    if (row.active) await sb.from(t).update({active:false}).eq('client_id', row.client_id).neq('id', saved.id).then(ok);
    return saved;
  };
  return {
    demo: false,
    onAuth(cb){ sb.auth.onAuthStateChange((ev, session) => cb(ev, session)); },
    async session(){ return ok(await sb.auth.getSession()).session; },
    async signIn(email, password){ return ok(await sb.auth.signInWithPassword({email, password})); },
    async signUp(email, password, full_name){
      return ok(await sb.auth.signUp({email, password, options:{ data:{ full_name, consent:'true' }, emailRedirectTo: location.origin + location.pathname }}));
    },
    async signOut(){ await sb.auth.signOut(); },
    async resetPassword(email){ return ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
    async updatePassword(password){ return ok(await sb.auth.updateUser({password})); },
    async me(){ const s = await this.session(); if (!s) return null; return ok(await sb.from('profiles').select('*').eq('id', s.user.id).single()); },
    async clients(){ return ok(await sb.from('profiles').select('*').eq('role','client').order('full_name')); },
    async activity(){
      const [logs, mets] = await Promise.all([
        sb.from('workout_logs').select('client_id,date').order('date', {ascending:false}).limit(2000).then(ok),
        sb.from('body_metrics').select('client_id,date,weight_kg,waist_cm,hip_cm,body_fat,visceral_fat,sleep,energy').order('date', {ascending:false}).limit(2000).then(ok),
      ]);
      return {logs, mets};
    },
    async profile(id){ return ok(await sb.from('profiles').select('*').eq('id', id).single()); },
    // Los clientes solo leen los ajustes generales; de los mapas por cliente (programa, servicio, plazos…) les llega su parte con my_settings()
    async settings(){
      const r = ok(await sb.from('app_settings').select('key,value')); const st = Object.fromEntries(r.map(x => [x.key, x.value]));
      if (S.me && S.me.role !== 'coach'){
        let mine = null; try { ({data: mine} = await sb.rpc('my_settings')); } catch(e){}
        if (mine && typeof mine === 'object') for (const [k, v] of Object.entries(mine)) if (v != null && st[k] == null) st[k] = JSON.stringify({[S.me.id]: v});
      }
      return st;
    },
    async saveSetting(key, value){ return ok(await sb.from('app_settings').upsert({key, value, updated_at: new Date().toISOString()})); },
    async updateProfile(id, patch, asCoach){ return ok(await sb.from('profiles').update(pick(patch, asCoach ? PROFILE_FIELDS_COACH : PROFILE_FIELDS_CLIENT)).eq('id', id).select().single()); },
    plans: cid => list('workout_plans', cid),
    savePlan: async row => { const r = await setActive('workout_plans', row); if (row.active) planNotice(row.client_id, 'plan', 'Tu plan de entreno está actualizado', 'Ábrelo para ver lo que toca.', 'train'); return r; },
    deletePlan: id => del('workout_plans', id),
    nutrition: cid => list('nutrition_plans', cid),
    saveNutrition: async row => { const r = await setActive('nutrition_plans', row); if (row.active) planNotice(row.client_id, 'nut', 'Tu plan de alimentación está actualizado', 'Ábrelo para ver tus comidas.', 'food'); return r; },
    deleteNutrition: id => del('nutrition_plans', id),
    logs: cid => sb.from('workout_logs').select('*').eq('client_id', cid).order('date', {ascending:false}).order('created_at', {ascending:false}).limit(300).then(ok),
    saveLog: row => upsert('workout_logs', row),
    deleteLog: id => del('workout_logs', id),
    metrics: cid => list('body_metrics', cid, 'date', true),
    saveMetric: row => upsert('body_metrics', row),
    deleteMetric: id => del('body_metrics', id),
    // Mensajes
    // Últimos 500 mensajes (antes se pedían los 500 más antiguos y los nuevos dejaban de cargar).
    // Con `before` se piden los 500 anteriores a esa fecha, para el botón «Ver mensajes anteriores».
    messages: async (cid, before) => { let q = sb.from('messages').select('*').eq('client_id', cid);
      if (before) q = q.lt('created_at', before);
      const rows = await q.order('created_at', {ascending:false}).limit(500).then(ok); return rows.reverse(); },
    sendMessage: async row => { let r;
      try { r = ok(await sb.from('messages').upsert(pick(row, TABLES.messages)).select().single()); }
      catch(e){ // Sin fase16 en Supabase la cita no cabe: se envía sin ella y se avisa, nunca se pierde el mensaje
        if (!row.reply_to || !/reply_|schema cache|column/i.test(String(e.message || e))) throw e;
        const plain = {...row}; delete plain.reply_to; delete plain.reply_name; delete plain.reply_text;
        r = {...ok(await sb.from('messages').upsert(pick(plain, TABLES.messages)).select().single()), _replyDropped: true}; }
      if (S.me?.role === 'coach' && row.sender_id === S.me.id && !row.edited_at && !row._noPush){
        const ck = /he revisado tu check-in/i.test(row.body || ''), fm = parseFileMark(row.body), txt = row.audio_path ? '🎤 Audio' : row.image_path && (!row.body || row.body === 'Foto') ? '📷 Foto' : fm ? (fm.text || (isVideoName(fm.name) ? '🎬 Vídeo' : `📎 ${fm.name}`)) : String(row.body || '');
        notifyClient(row.client_id, 'msg-' + row.id, ck ? `${firstName(CFG.COACH_NAME) || 'Tu coach'} ha revisado tu check-in` : `Mensaje de ${firstName(CFG.COACH_NAME) || 'tu coach'}`, txt.length > 150 ? txt.slice(0, 147) + '…' : txt, 'chat', true); }
      return r; },
    async markRead(cid, meId){ await sb.from('messages').update({read_at: new Date().toISOString()}).eq('client_id', cid).neq('sender_id', meId).is('read_at', null).then(ok); },
    async unread(meId){ const rows = await sb.from('messages').select('client_id').neq('sender_id', meId).is('read_at', null).limit(2000).then(ok); const m = {}; rows.forEach(r => { m[r.client_id] = (m[r.client_id] || 0) + 1; }); return m; },
    async editMessage(id, body){
      const {data, error} = await sb.from('messages').update({body, edited_at: new Date().toISOString()}).eq('id', id).eq('sender_id', S.me.id).select();
      if (error) throw error; if (!data?.length) throw new Error('No se ha podido editar. Falta ejecutar en Supabase el archivo 2-Supabase/fase8-editar-mensajes.sql');
      return data[0];
    },
    async reactMessage(m, emoji){
      const reactions = {...(m.reactions || {})};
      if (emoji) reactions[S.me.id] = emoji; else delete reactions[S.me.id];
      const {data, error} = await sb.from('messages').update({reactions}).eq('id', m.id).select();
      if (error || !data?.length) throw new Error('No se ha podido marcar. Falta ejecutar en Supabase el archivo 2-Supabase/fase15-reacciones-chat.sql');
      return data[0];
    },
    messagesLight: cid => sb.from('messages').select('sender_id,created_at').eq('client_id', cid).order('created_at', {ascending:false}).limit(60).then(ok),
    intake: cid => sb.from('intake_forms').select('*').eq('client_id', cid).maybeSingle().then(ok),
    intakeSave: row => sb.from('intake_forms').upsert({...pick(row, ['client_id','answers','step','status','submitted_at']), updated_at: new Date().toISOString()}).select().single().then(ok),
    // Eliminar un mensaje: cada uno los suyos; el coach, cualquiera del chat (para los del cliente hace falta 2-Supabase/fase14-coach-eliminar-mensajes.sql).
    // Si el mensaje llevaba una imagen o audio enviado por mí y el archivo no se usa en ningún otro sitio, se borra también del bucket.
    async deleteMessage(m){
      const msg = typeof m === 'object' ? m : {id: m};
      let q = sb.from('messages').delete().eq('id', msg.id);
      if (S.me.role !== 'coach') q = q.eq('sender_id', S.me.id);
      const {data, error} = await q.select('id');
      if (error) throw error;
      if (!data?.length) throw new Error(S.me.role === 'coach' && msg.sender_id && msg.sender_id !== S.me.id
        ? 'No se ha podido eliminar. Falta ejecutar en Supabase el archivo 2-Supabase/fase14-coach-eliminar-mensajes.sql'
        : 'No se ha podido eliminar. Falta ejecutar en Supabase el archivo 2-Supabase/fase9-eliminar-mensajes.sql');
      const path = msg.image_path || msg.audio_path || parseFileMark(msg.body)?.path;
      if (path && msg.sender_id === S.me.id){
        try {
          const [a, b, c, d] = await Promise.all([
            sb.from('messages').select('id').or(`image_path.eq.${path},audio_path.eq.${path}`).limit(1),
            sb.from('progress_photos').select('id').eq('path', path).limit(1),
            sb.from('documents').select('id').eq('path', path).limit(1),
            sb.from('profiles').select('id').eq('avatar_path', path).limit(1)]);
          if (!a.data?.length && !b.data?.length && !c.data?.length && !d.data?.length) await sb.storage.from('jpr').remove([path]);
        } catch(e){}
      }
    },
    subscribe(cb){ const ch = sb.channel('mensajes').on('postgres_changes', {event:'INSERT', schema:'public', table:'messages'}, p => cb(p.new))
      .on('postgres_changes', {event:'UPDATE', schema:'public', table:'messages'}, p => onMsgUpdate(p.new))
      .on('postgres_changes', {event:'DELETE', schema:'public', table:'messages'}, p => onMsgDelete(p.old)).subscribe(); return () => sb.removeChannel(ch); },
    // Fotos y documentos (almacenamiento privado)
    photos: async cid => (await list('progress_photos', cid, 'date', false)).filter(p => !photoInTrash(p)),
    async trashPhotos(){ const rows = ok(await sb.from('progress_photos').select('*').order('date', {ascending:false})); return rows.filter(photoInTrash); },
    async purgeExpiredTrash(){ const rows = await this.trashPhotos().catch(() => []); const old = rows.filter(photoTrashExpired);
      for (const r of old) await this.purgePhoto(r).catch(e => console.warn('papelera', e)); return old.length; },
    // Subida cruda al bucket: vive aquí dentro porque sb y ok solo existen en este ámbito.
    // storageUp (fuera) delega en esto; si usara sb/ok directamente daría «ok is not defined».
    async storageUpload(path, blob){ return ok(await sb.storage.from('jpr').upload(path, blob, {contentType: blob.type || 'application/octet-stream', upsert: true})); },
    async uploadPhoto(row, blob){ const path = `${row.client_id}/photos/${row.id}.${imgExtOf(blob)}`; await storageUp(path, blob); return upsert('progress_photos', {...row, path}); },
    // Borrar = a la papelera 30 días: el archivo y la fila se quedan intactos.
    async deletePhoto(row){
      const iso = new Date().toISOString();
      const upd = patch => sb.from('progress_photos').update(patch).eq('id', row.id).select().single().then(ok);
      try { return await upd({deleted_at: iso}); }
      catch(e){ if (!/deleted_at|schema cache|column/i.test(String(e.message || e))) throw e;
        return upd({notes: trashMark(iso, photoNotes(row))}); }
    },
    async restorePhoto(row){
      const upd = patch => sb.from('progress_photos').update(patch).eq('id', row.id).select().single().then(ok);
      try { return await upd({deleted_at: null, notes: photoNotes(row)}); }
      catch(e){ if (!/deleted_at|schema cache|column/i.test(String(e.message || e))) throw e;
        return upd({notes: photoNotes(row)}); }
    },
    // Borrar para siempre: solo desde la papelera o al pasar los 30 días.
    async purgePhoto(row){ await sb.storage.from('jpr').remove([row.path]); return del('progress_photos', row.id); },
    // Mover una foto de progreso al chat: el archivo se queda donde está (mismo bucket) y pasa a ser la imagen del mensaje; solo se quita la fila de progreso. Sin aviso push al cliente.
    async movePhotoToChat(row, senderId){
      const msg = ok(await sb.from('messages').insert(pick({id: uid(), client_id: row.client_id, sender_id: senderId, body: row.pose === 'bascula' ? 'Captura de la báscula' : 'Foto', image_path: row.path}, TABLES.messages)).select().single());
      try { await del('progress_photos', row.id); } catch(e){ await sb.from('messages').delete().eq('id', msg.id); throw e; }
      return msg;
    },
    // Captura de báscula directa al chat (nunca a Fotos de progreso): se sube el archivo y se crea el mensaje «Captura de la báscula», con su botón «Pasar a medidas» para el coach. Sin aviso push.
    async sendScaleCapture(cid, senderId, blob){
      const id = uid(), path = `${cid}/photos/chat-${id}.${imgExtOf(blob)}`;
      await storageUp(path, blob);
      try { return ok(await sb.from('messages').insert(pick({id, client_id: cid, sender_id: senderId, body: 'Captura de la báscula', image_path: path}, TABLES.messages)).select().single()); }
      catch(e){ await sb.storage.from('jpr').remove([path]).catch(() => {}); throw e; }
    },
    async uploadChatImg(path, blob){ await storageUp(path, blob); return path; },
    async uploadChatAudio(path, blob){ await storageUp(path, blob); return path; },
    async uploadChatFile(path, file){ await storageUp(path, file); return path; },
    // Foto de perfil: un archivo nuevo cada vez (sin sobrescribir) y se borra el anterior
    async setAvatar(blob){
      const old = S.me.avatar_path, path = blob ? `${S.me.id}/photos/avatar-${Date.now()}.${imgExtOf(blob)}` : null;
      if (blob) ok(await sb.storage.from('jpr').upload(path, blob, {contentType: blob.type || 'image/jpeg'}));
      const p = ok(await sb.from('profiles').update({avatar_path: path}).eq('id', S.me.id).select().single());
      if (old) sb.storage.from('jpr').remove([old]).catch(() => {});
      return p;
    },
    async fileUrls(paths){ if (!paths.length) return {}; const data = ok(await sb.storage.from('jpr').createSignedUrls(paths, 3600)); const m = {}; data.forEach(d => { if (d.signedUrl) m[d.path] = d.signedUrl; }); return m; },
    docs: cid => list('documents', cid),
    async uploadDoc(row, file){ const safe = (file.name || 'documento.pdf').normalize('NFD').replace(/[^\w.-]+/g, '_'); const path = `${row.client_id}/docs/${row.id}-${safe}`; ok(await sb.storage.from('jpr').upload(path, file, {contentType:'application/pdf', upsert:true})); return upsert('documents', {...row, path, size_bytes: file.size}); },
    async deleteDoc(row){ await sb.storage.from('jpr').remove([row.path]); return del('documents', row.id); },
    // Pagos
    billing: cid => sb.from('billing').select('*').eq('client_id', cid).maybeSingle().then(ok),
    allBilling: () => sb.from('billing').select('*').then(ok),
    saveBilling: row => sb.from('billing').upsert(pick(row, TABLES.billing)).select().single().then(ok),
    payments: cid => sb.from('payments').select('*').eq('client_id', cid).order('paid_at', {ascending:false}).limit(100).then(ok),
    addManualPayment: row => sb.from('payments').insert({...pick(row, TABLES.payments), method: 'manual'}).select().single().then(ok),
    deletePayment: id => del('payments', id),
    // Avisos en el móvil
    async pushSave(p){ return ok(await sb.from('push_subs').upsert({...p, user_id: S.me.id}, {onConflict: 'endpoint'})); },
    async pushDelete(endpoint){ return ok(await sb.from('push_subs').delete().eq('endpoint', endpoint)); },
    async pushCount(cid){ const {count, error} = await sb.from('push_subs').select('id', {count: 'exact', head: true}).eq('user_id', cid); if (error) throw error; return count || 0; },
    lastReminder: cid => sb.from('health_reminders').select('*').eq('client_id', cid).order('day', {ascending: false}).limit(1).maybeSingle().then(ok),
    async birthdayNow(){ const {data, error} = await sb.functions.invoke('steps-reminder', {body: {birthday_now: true}}); if (error) throw new Error('No se han podido enviar las felicitaciones'); return data; },
    async nudgeNow(){ const {data, error} = await sb.functions.invoke('steps-reminder', {body: {nudge_now: true}}); if (error) throw new Error('No se han podido enviar los avisos'); return data; },
    async notify(n){ const {data, error} = await sb.functions.invoke('steps-reminder', {body: {notify: n}}); if (error) throw error; return data; },
    async pushTest(){ const {data, error} = await sb.functions.invoke('steps-reminder', {body: {test: true}}); if (error) throw new Error('No se ha podido enviar el aviso de prueba'); return data; },
    // Traducción (DeepL desde la función translate; las traducciones quedan guardadas en la tabla translations)
    async translate(texts, lang, source = 'es', html = false){ const {data, error} = await sb.functions.invoke('translate', {body: {texts, lang, source, html}}); if (error) throw error; return data?.out || []; },
    // Conectar mi salud
    // Opción elegida en cada comida (una fila por cliente y día)
    mealPicks: (cid, n = 14) => sb.from('meal_picks').select('*').eq('client_id', cid).gte('day', isoDaysAgo(n)).order('day', {ascending: false}).then(ok),
    mealPickSave: (cid, day, picks, nutId) => sb.from('meal_picks').upsert({client_id: cid, day, picks, nutrition_id: nutId || null, updated_at: new Date().toISOString()}, {onConflict: 'client_id,day'}).then(ok),
    healthLink: cid => sb.from('health_links').select('*').eq('client_id', cid).maybeSingle().then(ok),
    async healthConnect(cid, metrics){ return ok(await sb.from('health_links').insert({client_id: cid, token: newToken(), metrics, consent_version: HEALTH_CONSENT_V}).select().single()); },
    healthSetMetrics: (cid, metrics) => sb.from('health_links').update({metrics}).eq('client_id', cid).select().single().then(ok),
    async healthDisconnect(cid, wipe){ ok(await sb.from('health_links').delete().eq('client_id', cid)); if (wipe) ok(await sb.from('health_daily').delete().eq('client_id', cid)); },
    async healthTest(token, platform){
      const r = await fetch(CFG.SUPABASE_URL + '/functions/v1/health-ingest', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({codigo: token, test: true, platform})});
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'La prueba no ha llegado. Revisa tu conexión y vuelve a intentarlo.');
      return j;
    },
    healthDays: (cid, n = 60) => sb.from('health_daily').select('*').eq('client_id', cid).gte('day', isoDaysAgo(n)).order('day', {ascending: true}).then(ok),
    async healthOverview(){
      const [links, days] = await Promise.all([sb.from('health_links').select('client_id,last_sync_at').then(ok), sb.from('health_daily').select('client_id,day,steps,sleep_h').gte('day', isoDaysAgo(1)).then(ok)]);
      return {links, days};
    },
    // Preparación de hoy (coach): solo lectura, últimos 17 días para media de 14 y repetición
    async readinessOverview(){
      const [links, days, logs, picks] = await Promise.all([
        sb.from('health_links').select('client_id,last_sync_at,metrics,consented_at').then(ok),
        sb.from('health_daily').select('client_id,day,sleep_h,resting_hr,hrv_ms,updated_at').gte('day', isoDaysAgo(17)).order('day', {ascending:true}).then(ok),
        sb.from('workout_logs').select('client_id,date,entries,rpe').gte('date', isoDaysAgo(17)).then(ok),
        sb.from('meal_picks').select('client_id,day,picks').gte('day', isoDaysAgo(3)).then(ok)]);
      return {links, days, logs, picks};
    },
    subscribeHealth(cid, cb){
      const ch = sb.channel('salud-' + cid + '-' + Date.now())
        .on('postgres_changes', {event: '*', schema: 'public', table: 'health_daily', filter: `client_id=eq.${cid}`}, () => cb())
        .on('postgres_changes', {event: '*', schema: 'public', table: 'health_links', filter: `client_id=eq.${cid}`}, () => cb()).subscribe();
      return () => sb.removeChannel(ch);
    },
    // Semáforo anti-abandono: últimos mensajes y marcas (comidas + hábitos) de todos los clientes
    async riskData(){
      const [msgs, picks, ckMsgs] = await Promise.all([
        sb.from('messages').select('id,client_id,sender_id,created_at').order('created_at', {ascending:false}).limit(3000).then(ok),
        sb.from('meal_picks').select('client_id,day,picks').gte('day', isoDaysAgo(21)).then(ok),
        // Mensajes de check-in con su hora: marca de envío para la cola de revisiones
        sb.from('messages').select('client_id,sender_id,body,created_at').ilike('body', 'Check-in%').order('created_at', {ascending:false}).limit(1000).then(ok).catch(() => []),
      ]);
      return {msgs, picks, ckMsgs};
    },
    // Aviso por Telegram al coach (función risk-alert; ver 2-Supabase/risk-alert.ts)
    async riskAlert(clients){ const {data, error} = await sb.functions.invoke('risk-alert', {body: {clients}}); if (error) throw error; return data; },
    // Informe de revisión del plan a Bombón por Telegram (función review-notify)
    async reviewNotify(report){ const {data, error} = await sb.functions.invoke('review-notify', {body: {report}}); if (error) throw await fnError(error); return data; },
    async checkout(){ const {data, error} = await sb.functions.invoke('create-checkout', {body: {}}); if (error) throw await fnError(error); return data; },
    async portal(){ const {data, error} = await sb.functions.invoke('customer-portal', {body: {}}); if (error) throw await fnError(error); return data; },
  };
}
async function fnError(error){
  try { const j = await error.context.json(); return new Error(j.error || error.message); }
  catch(e){ return new Error(/fetch|network/i.test(error.message) ? 'Sin conexión. Inténtalo de nuevo.' : 'El sistema de pagos todavía no está activado. Avisa a tu coach.'); }
}

function DemoAPI(){
  const KEY = 'jpr-demo-v1', SKEY = 'jpr-demo-session';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || seed(); } catch(e){ return mem || (mem = seed()); } };
  let mem = null;
  let db = load();
  ['messages','progress_photos','documents','billing','payments','intake_forms'].forEach(k => { if (!db[k]) db[k] = []; });
  if (!db.health_links){ const h = seedHealth(); db.health_links = h.links; db.health_daily = h.days; }
  let hlisteners = [];
  const hl = cid => setTimeout(() => hlisteners.forEach(f => f(cid)), 30);
  let listeners = [];
  const files = {};
  const putFile = async (path, blob) => {
    files[path] = URL.createObjectURL(blob);
    try { const d = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); }); localStorage.setItem('jpr-demo-file:' + path, d); } catch(e){}
  };
  const getFile = path => {
    if (files[path]) return files[path];
    try { const d = localStorage.getItem('jpr-demo-file:' + path); if (d){ files[path] = URL.createObjectURL(dataURLtoBlob(d)); return files[path]; } } catch(e){}
    return null;
  };
  const delFile = path => { delete files[path]; try { localStorage.removeItem('jpr-demo-file:' + path); } catch(e){} };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch(e){ mem = db; } };
  const now = () => new Date().toISOString();
  const wait = v => new Promise(r => setTimeout(() => r(clone(v)), 60));
  const upsert = (t, row) => {
    const r = pick(row, TABLES[t]); r.id = r.id || uid();
    const i = db[t].findIndex(x => x.id === r.id);
    if (i >= 0) db[t][i] = {...db[t][i], ...r, updated_at: now()}; else db[t].push({...r, created_at: now(), updated_at: now()});
    if (r.active && (t === 'workout_plans' || t === 'nutrition_plans')) db[t].forEach(x => { if (x.client_id === r.client_id && x.id !== r.id) x.active = false; });
    save(); return wait(db[t].find(x => x.id === r.id));
  };
  const del = (t, id) => { db[t] = db[t].filter(x => x.id !== id); save(); return wait(null); };
  const byClient = (t, cid) => db[t].filter(x => x.client_id === cid);
  let sess = (() => { try { return localStorage.getItem(SKEY); } catch(e){ return null; } })();
  const setSess = v => { sess = v; try { v ? localStorage.setItem(SKEY, v) : localStorage.removeItem(SKEY); } catch(e){} };
  return {
    demo: true,
    onAuth(){},
    async session(){ return sess ? {user:{id:sess}} : null; },
    async signIn(id){ setSess(id); },
    async signUp(){ throw new Error('En el modo demo no se pueden crear cuentas. Usa los botones de entrada rápida.'); },
    async signOut(){ setSess(null); },
    async resetPassword(){ throw new Error('No disponible en el modo demo.'); },
    async updatePassword(){},
    reset(){ db = seed(); save(); },
    async me(){ return sess ? wait(db.profiles.find(p => p.id === sess) || null) : null; },
    async clients(){ return wait(db.profiles.filter(p => p.role === 'client').sort((a,b) => a.full_name.localeCompare(b.full_name))); },
    async activity(){ return wait({logs: db.workout_logs, mets: db.body_metrics}); },
    async profile(id){ return wait(db.profiles.find(p => p.id === id)); },
    async settings(){ return wait(db.settings || {}); },
    async saveSetting(key, value){ db.settings = {...(db.settings || {}), [key]: value}; save(); return wait(null); },
    async updateProfile(id, patch, asCoach){ const p = db.profiles.find(x => x.id === id); Object.assign(p, pick(patch, asCoach ? PROFILE_FIELDS_COACH : PROFILE_FIELDS_CLIENT)); save(); return wait(p); },
    plans: cid => wait(byClient('workout_plans', cid).sort((a,b) => b.created_at.localeCompare(a.created_at))),
    savePlan: async row => { const r = await upsert('workout_plans', row); if (row.active) planNotice(row.client_id, 'plan', 'Tu plan de entreno está actualizado', 'Ábrelo para ver lo que toca.', 'train'); return r; },
    deletePlan: id => del('workout_plans', id),
    nutrition: cid => wait(byClient('nutrition_plans', cid).sort((a,b) => b.created_at.localeCompare(a.created_at))),
    saveNutrition: async row => { const r = await upsert('nutrition_plans', row); if (row.active) planNotice(row.client_id, 'nut', 'Tu plan de alimentación está actualizado', 'Ábrelo para ver tus comidas.', 'food'); return r; },
    deleteNutrition: id => del('nutrition_plans', id),
    logs: cid => wait(byClient('workout_logs', cid).sort((a,b) => (b.date + b.created_at).localeCompare(a.date + a.created_at))),
    saveLog: row => upsert('workout_logs', row),
    deleteLog: id => del('workout_logs', id),
    metrics: cid => wait(byClient('body_metrics', cid).sort((a,b) => a.date.localeCompare(b.date))),
    saveMetric: row => upsert('body_metrics', row),
    deleteMetric: id => del('body_metrics', id),
    messages: (cid, before) => wait(db.messages.filter(m => m.client_id === cid && (!before || m.created_at < before)).sort((a,b) => a.created_at.localeCompare(b.created_at)).slice(-500)),
    async sendMessage(row){ const r = {...pick(row, TABLES.messages), read_at: null, created_at: now()}; r.id = r.id || uid(); db.messages = db.messages.filter(m => m.id !== r.id); db.messages.push(r); save(); setTimeout(() => listeners.forEach(f => f(clone(r))), 30); return wait(r); },
    async markRead(cid, meId){ db.messages.forEach(m => { if (m.client_id === cid && m.sender_id !== meId && !m.read_at) m.read_at = now(); }); save(); },
    async unread(meId){ const m = {}; db.messages.forEach(r => { if (r.sender_id !== meId && !r.read_at && (sess === 'demo-coach' || r.client_id === sess)) m[r.client_id] = (m[r.client_id] || 0) + 1; }); return m; },
    async editMessage(id, body){ const m = db.messages.find(x => x.id === id && x.sender_id === sess); if (!m) throw new Error('Mensaje no encontrado'); m.body = body; m.edited_at = now(); save(); return wait({...m}); },
    async reactMessage(m, emoji){ const x = db.messages.find(y => y.id === m.id); if (!x) throw new Error('Mensaje no encontrado');
      x.reactions = {...(x.reactions || {})}; if (emoji) x.reactions[sess] = emoji; else delete x.reactions[sess]; save(); return wait({...x}); },
    messagesLight: cid => wait(db.messages.filter(m => m.client_id === cid).sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0, 60).map(m => ({sender_id: m.sender_id, created_at: m.created_at}))),
    intake: cid => wait(db.intake_forms.find(x => x.client_id === cid) || null),
    async intakeSave(row){ const i = db.intake_forms.findIndex(x => x.client_id === row.client_id); const r = {...(i >= 0 ? db.intake_forms[i] : {created_at: now()}), ...row, updated_at: now()}; if (i >= 0) db.intake_forms[i] = r; else db.intake_forms.push(r); save(); return wait(r); },
    async deleteMessage(m){ const msg = typeof m === 'object' ? m : db.messages.find(x => x.id === m); if (!msg) throw new Error('Mensaje no encontrado');
      const n = db.messages.length; db.messages = db.messages.filter(x => !(x.id === msg.id && (sess === 'demo-coach' || x.sender_id === sess)));
      if (db.messages.length === n) throw new Error('Mensaje no encontrado');
      const path = msg.image_path || msg.audio_path || parseFileMark(msg.body)?.path;
      if (path && msg.sender_id === sess && !db.messages.some(x => x.image_path === path || x.audio_path === path)
        && !db.progress_photos.some(x => x.path === path) && !db.documents.some(x => x.path === path)
        && !db.profiles.some(x => x.avatar_path === path)) delFile(path);
      save(); return wait(true); },
    subscribe(cb){ listeners.push(cb); return () => { listeners = listeners.filter(f => f !== cb); }; },
    photos: cid => wait(byClient('progress_photos', cid).filter(p => !photoInTrash(p)).sort((a,b) => b.date.localeCompare(a.date))),
    trashPhotos: () => wait(db.progress_photos.filter(photoInTrash).sort((a,b) => b.date.localeCompare(a.date))),
    async purgeExpiredTrash(){ const old = db.progress_photos.filter(p => photoInTrash(p) && photoTrashExpired(p));
      for (const r of old) await this.purgePhoto(r); return old.length; },
    async storageUpload(path, blob){ await putFile(path, blob); return {path}; },
    async uploadPhoto(row, blob){ const path = `${row.client_id}/photos/${row.id}.${imgExtOf(blob)}`; await putFile(path, blob); return upsert('progress_photos', {...row, path}); },
    async deletePhoto(row){ const p = db.progress_photos.find(x => x.id === row.id); if (p){ p.deleted_at = now(); save(); } return wait(p ? {...p} : null); },
    async restorePhoto(row){ const p = db.progress_photos.find(x => x.id === row.id); if (p){ p.deleted_at = null; p.notes = photoNotes(p); save(); } return wait(p ? {...p} : null); },
    async purgePhoto(row){ delFile(row.path); return del('progress_photos', row.id); },
    async movePhotoToChat(row, senderId){
      const msg = {id: uid(), client_id: row.client_id, sender_id: senderId, body: row.pose === 'bascula' ? 'Captura de la báscula' : 'Foto', image_path: row.path, read_at: null, created_at: now()};
      db.messages.push(msg); db.progress_photos = db.progress_photos.filter(x => x.id !== row.id); save();
      setTimeout(() => listeners.forEach(f => f(clone(msg))), 30); return wait(msg);
    },
    async sendScaleCapture(cid, senderId, blob){
      const id = uid(), path = `${cid}/photos/chat-${id}.${imgExtOf(blob)}`; await putFile(path, blob);
      const msg = {id, client_id: cid, sender_id: senderId, body: 'Captura de la báscula', image_path: path, read_at: null, created_at: now()};
      db.messages.push(msg); save(); setTimeout(() => listeners.forEach(f => f(clone(msg))), 30); return wait(msg);
    },
    async uploadChatImg(path, blob){ await putFile(path, blob); return path; },
    async uploadChatAudio(path, blob){ await putFile(path, blob); return path; },
    async uploadChatFile(path, file){ await putFile(path, file); return path; },
    async setAvatar(blob){ const p = db.profiles.find(x => x.id === sess), old = p.avatar_path, path = blob ? `${sess}/photos/avatar-${Date.now()}.${imgExtOf(blob)}` : null;
      if (blob) await putFile(path, blob); if (old) delFile(old); p.avatar_path = path; save(); return wait({...p}); },
    async fileUrls(paths){ const m = {}; paths.forEach(p => { const u = getFile(p); if (u) m[p] = u; }); return m; },
    docs: cid => wait(byClient('documents', cid).sort((a,b) => b.created_at.localeCompare(a.created_at))),
    async uploadDoc(row, file){ const path = `${row.client_id}/docs/${row.id}.pdf`; await putFile(path, file); return upsert('documents', {...row, path, size_bytes: file.size}); },
    async deleteDoc(row){ delFile(row.path); return del('documents', row.id); },
    billing: cid => wait(db.billing.find(b => b.client_id === cid) || null),
    allBilling: () => wait(db.billing),
    async saveBilling(row){
      const r = pick(row, TABLES.billing); let b = db.billing.find(x => x.client_id === r.client_id);
      if (!b){ b = {client_id: r.client_id, status: 'none', currency: 'eur'}; db.billing.push(b); }
      Object.assign(b, r, {updated_at: now()}); save(); return wait(b);
    },
    payments: cid => wait(db.payments.filter(x => x.client_id === cid).sort((a,b) => b.paid_at.localeCompare(a.paid_at))),
    async addManualPayment(row){ const r = {...pick(row, TABLES.payments), id: uid(), method: 'manual', status: 'paid', created_at: now()}; r.paid_at = r.paid_at || now(); db.payments.push(r); save(); return wait(r); },
    deletePayment: id => del('payments', id),
    async riskData(){ return wait({msgs: [...db.messages].sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0, 3000),
      picks: (db.meal_picks || []).filter(x => x.day >= isoDaysAgo(21)),
      ckMsgs: db.messages.filter(m => /^Check-in/.test(m.body || ''))}); },
    async riskAlert(){ return wait({ok: true, demo: true}); },
    async reviewNotify(){ return wait({ok: true, demo: true}); },
    async checkout(){
      const b = db.billing.find(x => x.client_id === sess);
      if (!b || !b.amount_cents) throw new Error('Tu coach todavía no ha configurado tu plan de pago.');
      const months = {month:1, quarter:3, semester:6, year:12}[b.period];
      const end = new Date(); if (months) end.setMonth(end.getMonth() + months);
      Object.assign(b, {status: months ? 'active' : 'paid_once', current_period_end: months ? end.toISOString() : null, stripe_customer_id: 'cus_demo', last_payment_at: now()});
      db.payments.push({id: uid(), client_id: sess, amount_cents: b.amount_cents, currency: 'eur', status: 'paid', method: 'stripe', description: 'Primer pago con tarjeta', paid_at: now(), created_at: now()});
      save(); return {demo: true};
    },
    async portal(){ return {demo: true}; },
    async pushSave(){ return wait(null); }, async pushDelete(){ return wait(null); },
    pushCount: cid => wait(cid === 'demo-ana' ? 1 : 0),
    lastReminder: cid => wait(cid === 'demo-ana' ? {day: isoDaysAgo(1), steps: 7420, goal: 10000, sent: 1} : null),
    async pushTest(){ return wait({ok: true}); },
    async translate(texts, lang, source = 'es', html = false){ return wait(texts.map(t => `[${lang}] ${t}`)); },
    async birthdayNow(){ return wait({ok: true, birthday: {results: []}}); },
    async nudgeNow(){ return wait({ok: true, nudge: {results: []}}); },
    mealPicks: (cid, n = 14) => wait((db.meal_picks || []).filter(x => x.client_id === cid && x.day >= isoDaysAgo(n)).sort((a, b) => b.day.localeCompare(a.day))),
    async mealPickSave(cid, day, picks, nutId){ db.meal_picks = (db.meal_picks || []).filter(x => !(x.client_id === cid && x.day === day)); db.meal_picks.push({client_id: cid, day, picks, nutrition_id: nutId || null, updated_at: now()}); save(); return wait(true); },
    healthLink: cid => wait(db.health_links.find(x => x.client_id === cid) || null),
    async healthConnect(cid, metrics){ db.health_links = db.health_links.filter(x => x.client_id !== cid); const r = {client_id: cid, token: newToken(), metrics, consent_version: HEALTH_CONSENT_V, consented_at: now(), last_sync_at: null, last_payload: null}; db.health_links.push(r); save(); hl(cid); return wait(r); },
    async healthSetMetrics(cid, metrics){ const r = db.health_links.find(x => x.client_id === cid); r.metrics = metrics; save(); hl(cid); return wait(r); },
    async healthDisconnect(cid, wipe){ db.health_links = db.health_links.filter(x => x.client_id !== cid); if (wipe) db.health_daily = db.health_daily.filter(x => x.client_id !== cid); save(); hl(cid); },
    healthTest: () => wait({ok: true, prueba: true}),
    healthDays: (cid, n = 60) => wait(db.health_daily.filter(x => x.client_id === cid && x.day >= isoDaysAgo(n)).sort((a, b) => a.day.localeCompare(b.day))),
    healthOverview: () => wait({links: db.health_links, days: db.health_daily.filter(x => x.day >= isoDaysAgo(1))}),
    readinessOverview: () => wait({links: db.health_links, days: db.health_daily.filter(x => x.day >= isoDaysAgo(17)), logs: db.workout_logs.filter(x => x.date >= isoDaysAgo(17)), picks: (db.meal_picks || []).filter(x => x.day >= isoDaysAgo(3))}),
    subscribeHealth(cid, cb){ const f = id => { if (id === cid) cb(); }; hlisteners.push(f); return () => { hlisteners = hlisteners.filter(x => x !== f); }; },
    async demoHealthSend(cid){
      const link = db.health_links.find(x => x.client_id === cid); if (!link) return;
      const h = new Date().getHours(), all = {steps: Math.round(600 * h + Math.random() * 900), sleep_h: +(6.3 + Math.random() * 1.8).toFixed(2), resting_hr: 55 + Math.round(Math.random() * 6), hrv_ms: 42 + Math.round(Math.random() * 18), active_kcal: Math.round(25 * h + Math.random() * 80), weight_kg: null};
      let r = db.health_daily.find(x => x.client_id === cid && x.day === today()); if (!r){ r = {client_id: cid, day: today()}; db.health_daily.push(r); }
      link.metrics.forEach(k => { if (all[k] != null) r[k] = all[k]; }); r.updated_at = now();
      link.last_sync_at = now(); link.last_payload = {pasos: all.steps, sueno: Math.round(all.sleep_h * 60) + ' min', fc_reposo: all.resting_hr, vfc: all.hrv_ms, calorias: all.active_kcal, peso: ''};
      save(); hl(cid);
    },
  };
}

function dataURLtoBlob(d){
  const [h, b64] = d.split(','); const mime = (h.match(/:(.*?);/) || [])[1] || 'application/octet-stream';
  const bin = atob(b64); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], {type: mime});
}

function seed(){
  const d = n => { const x = new Date(); x.setDate(x.getDate() - n); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0,10); };
  const ts = n => new Date(Date.now() - n*864e5).toISOString();
  const coach = {id:'demo-coach', email:'coach@demo', full_name: CFG.COACH_NAME || 'Coach', role:'coach', status:'active', created_at: ts(200)};
  const ana = {id:'demo-ana', email:'ana@demo', full_name:'Ana García', role:'client', status:'active', phone:'600 111 222', birth_date:'1990-04-12', height_cm:165, goal:'Perder grasa y ganar fuerza en tren inferior', notes:'Molestias leves en rodilla izquierda. Vigilar sentadilla profunda.', consent_at: ts(60), created_at: ts(60), welcomed_at: ts(60)};
  const luis = {id:'demo-luis', email:'luis@demo', full_name:'Luis Martín', role:'client', status:'active', height_cm:180, goal:'Ganar masa muscular', created_at: ts(2), consent_at: ts(2), welcomed_at: ts(2)};
  const marta = {id:'demo-marta', email:'marta@demo', full_name:'Marta Ruiz', role:'client', status:'pending', goal:'', created_at: ts(1), consent_at: ts(1)};
  const ex = (name, sets, reps, rest, load, notes='') => ({name, sets, reps, rest, load, notes});
  const plan = {id:'demo-plan-ana', client_id:'demo-ana', name:'Bloque 1: base de fuerza', notes:'3 días por semana. Deja 1-2 repeticiones en reserva en todas las series.', active:true, created_at: ts(50), updated_at: ts(50), days:[
    {name:'Día A: pierna', exercises:[ex('Sentadilla','4','8-10','2 min','50 kg','Bajar controlado, 3 s'), ex('Peso muerto rumano','3','10','90 s','40 kg'), ex('Zancadas','3','12 por pierna','60 s','2x8 kg'), ex('Plancha','3','40 s','45 s','')]},
    {name:'Día B: torso', exercises:[ex('Press banca','4','8','2 min','30 kg'), ex('Remo con mancuerna','4','10','90 s','14 kg'), ex('Press militar','3','10','90 s','20 kg'), ex('Face pull','3','15','60 s','')]},
    {name:'Día C: glúteo y core', exercises:[ex('Hip thrust','4','10','2 min','60 kg'), ex('Sentadilla búlgara','3','10','90 s','2x6 kg'), ex('Curl femoral tumbado','3','12','60 s','25 kg'), ex('Pallof press','3','12','45 s','')]},
  ]};
  const logs = [];
  let w = 0;
  for (let k = 42; k >= 2; k -= 2){
    const day = plan.days[w % 3]; w++;
    const prog = Math.floor((42 - k) / 6) * 2.5;
    logs.push({id: uid(), client_id:'demo-ana', plan_id: plan.id, day_name: day.name, date: d(k), rpe: 7 + (k % 3 === 0 ? 1 : 0), notes: k === 4 ? 'Muy bien, la rodilla sin molestias' : '', created_at: ts(k),
      entries: day.exercises.slice(0,3).map(e => { const base = parseFloat(e.load) || 10; return {exercise: e.name, sets: Array.from({length: +e.sets || 3}, () => ({reps: String(parseInt(e.reps) || 10), kg: String(base + prog)}))}; })});
  }
  const mets = [];
  for (let k = 56; k >= 0; k -= 7){ const i = (56 - k) / 7; mets.push({id: uid(), client_id:'demo-ana', date: d(k), weight_kg: +(72.4 - i*0.45 + (i%2 ? .2 : 0)).toFixed(1), waist_cm: +(84 - i*0.6).toFixed(1), hip_cm: +(102 - i*0.3).toFixed(1), body_fat: +(29 - i*0.35).toFixed(1), visceral_fat: +(7 - i*0.15).toFixed(1), muscle_kg: +(24.1 + i*0.12).toFixed(1), height_cm: i === 0 ? 165 : undefined, sleep: 6 + (i%2), stress: 5, energy: 6 + (i>4?1:0), created_at: ts(k)}); }
  for (let k = 21; k >= 0; k -= 7){ const i = (21-k)/7; mets.push({id: uid(), client_id:'demo-luis', date: d(k), weight_kg: +(74 + i*0.3).toFixed(1), created_at: ts(k)}); }
  logs.push({id: uid(), client_id:'demo-luis', plan_id:null, day_name:'Torso', date: d(9), entries:[{exercise:'Press banca', sets:[{reps:'8', kg:'60'},{reps:'8', kg:'60'}]}], created_at: ts(9)});
  const opt = (...o) => o;
  const nut = {id:'demo-nut-ana', client_id:'demo-ana', name:'Alimentación: bloque 1', kcal:1750, protein_g:130, carbs_g:170, fat_g:60, water_l:2.5, active:true, created_at: ts(50), updated_at: ts(50),
    guidelines:'Pésate en ayunas 2 días por semana, siempre el mismo día.\nBebe de 2,5 a 3 L de agua al día.\nSi un día te pasas, no pasa nada: sigue con la siguiente comida normal.\nVerdura libre en comida y cena.',
    meals:[
      {name:'Desayuno', time:'08:00', notes:'', options: opt('60 g de copos de avena + 250 ml de leche semidesnatada + 1 plátano','2 tostadas de pan integral (70 g) + 80 g de pavo + 1 tomate','200 g de yogur griego natural + 30 g de cereales sin azúcar + 100 g de frutos rojos','2 huevos revueltos + 1 tostada integral (35 g) + 1 kiwi','1 tortilla de avena: 40 g de avena + 2 claras + 1 huevo + canela','250 g de queso fresco batido + 30 g de nueces + 1 manzana','Café con leche + 1 bocadillo pequeño (60 g de pan) con 60 g de jamón serrano')},
      {name:'Media mañana', time:'11:30', notes:'', options: opt('1 pieza de fruta + 20 g de almendras','1 yogur proteico','1 lata de atún al natural + 2 tortitas de arroz','Batido de proteína (30 g) con agua','150 g de queso fresco batido + 1 pera','2 huevos cocidos','1 barrita de proteína (menos de 200 kcal)')},
      {name:'Comida', time:'14:30', notes:'Plato de casa: la mitad verdura, un cuarto proteína y un cuarto hidrato.', options: opt('150 g de pechuga de pollo + 70 g de arroz integral (en crudo) + ensalada','150 g de salmón + 250 g de patata cocida + verdura salteada','Lentejas con verduras: 70 g de lentejas (en crudo) + 100 g de pollo','150 g de ternera magra + 70 g de pasta integral + pisto','200 g de merluza + 200 g de boniato asado + judías verdes','Garbanzos: 70 g (en crudo) con espinacas + 2 huevos duros','150 g de pavo a la plancha + 70 g de quinoa + verduras al horno')},
      {name:'Merienda', time:'18:00', notes:'', options: opt('1 yogur griego natural + 1 fruta','Tostada integral (35 g) + 50 g de pavo','30 g de proteína + 1 plátano','Batido: 200 ml de leche + 1 fruta + 15 g de crema de cacahuete','150 g de requesón + canela + 10 g de nueces','2 tortitas de arroz + 40 g de hummus + 1 fruta','1 pieza de fruta + 1 vaso de kéfir')},
      {name:'Cena', time:'21:30', notes:'', options: opt('Tortilla de 2 huevos + 2 claras con verduras + 1 tostada','200 g de pescado blanco + ensalada grande + 1 cucharada de aceite','150 g de pollo + verduras al horno + 100 g de patata','Ensalada de atún: 2 latas + huevo + maíz (50 g) + verdura','150 g de gambas o sepia a la plancha + revuelto de setas','Crema de verduras + 150 g de pavo o pollo','2 hamburguesas de pollo caseras + ensalada + 1 yogur')},
    ]};
  const msg = (from, body, n, read = true) => ({id: uid(), client_id:'demo-ana', sender_id: from, body, created_at: ts(n), read_at: read ? ts(n) : null});
  const messages = [
    msg('demo-coach', '¡Bienvenida, Ana! Ya tienes tu plan en la app. Cualquier duda me escribes por aquí.', 50),
    msg('demo-ana', '¡Gracias! Una duda: en la sentadilla, ¿bajo hasta paralelo?', 49.9),
    msg('demo-coach', 'Sí, hasta paralelo y sin rebotar. Si notas la rodilla, te quedas un poco por encima.', 49.8),
    msg('demo-ana', 'Hoy he subido a 65 kg en sentadilla y la rodilla perfecta', 0.05, false),
  ];
  const nextMonth = new Date(); nextMonth.setDate(nextMonth.getDate() + 22);
  const billing = [
    {client_id:'demo-ana', plan_name:'Entreno + alimentación', amount_cents:7000, currency:'eur', period:'month', status:'active', current_period_end: nextMonth.toISOString(), stripe_customer_id:'cus_demo_ana', last_payment_at: ts(8)},
    {client_id:'demo-luis', plan_name:'Solo entreno', amount_cents:4500, currency:'eur', period:'month', status:'past_due', current_period_end: ts(2), stripe_customer_id:'cus_demo_luis', last_payment_at: ts(32)},
  ];
  const pay = (cid, c, st, n, desc, method = 'stripe') => ({id: uid(), client_id: cid, amount_cents: c, currency:'eur', status: st, method, description: desc, paid_at: ts(n), created_at: ts(n)});
  const payments = [pay('demo-ana', 7000, 'paid', 38, 'Primer pago con tarjeta'), pay('demo-ana', 7000, 'paid', 8, 'Cuota con tarjeta'),
    pay('demo-luis', 4500, 'paid', 32, 'Primer pago con tarjeta'), pay('demo-luis', 4500, 'failed', 2, 'Pago con tarjeta fallido')];
  const meal_picks = [6,5,4,2,1].map(k => ({client_id:'demo-ana', day: d(k), nutrition_id: nut.id, updated_at: ts(k),
    picks: {0:{o:1, meal:'Desayuno', opt:nut.meals[0].options[1]}, 2:{o:0, meal:'Comida', opt:nut.meals[2].options[0]},
      _habits:{move: k % 2 ? 1 : 0, steps:1, protein:1, sleep: k === 4 ? 0 : 1}}}));
  return { profiles:[coach, ana, luis, marta], workout_plans:[plan], nutrition_plans:[nut], workout_logs: logs, body_metrics: mets, messages, progress_photos: [], documents: [], billing, payments, meal_picks };
}

const api = DEMO ? DemoAPI() : SupabaseAPI();

/* ---------- Cola sin conexión (entrenos y medidas del cliente) ---------- */
const OUTBOX = 'jpr-outbox';
const outbox = { get(){ try { return JSON.parse(localStorage.getItem(OUTBOX)) || []; } catch(e){ return []; } }, set(v){ try { localStorage.setItem(OUTBOX, JSON.stringify(v)); } catch(e){} } };
const SAVE = { log: r => api.saveLog(r), metric: r => api.saveMetric(r), msg: r => api.sendMessage(r) };
const isNetErr = e => !navigator.onLine || /fetch|network|load failed|timeout/i.test(String(e && (e.message || e)));
async function saveOrQueue(kind, row){
  try { return await SAVE[kind](row); }
  catch(e){
    if (!isNetErr(e)) throw e;
    const q = outbox.get().filter(x => x.row.id !== row.id); q.push({kind, row}); outbox.set(q);
    return {...row, _pending: true};
  }
}
async function flushOutbox(){
  const q = outbox.get(); if (!q.length || !navigator.onLine || !S.me) return;
  const rest = [];
  for (const it of q){
    // Nunca enviar con otra sesión lo que encoló otra persona en este móvil
    if (it.row.client_id !== S.me.id && it.row.sender_id !== S.me.id){ rest.push(it); continue; }
    try { await SAVE[it.kind](it.row); } catch(e){ rest.push(it); } }
  outbox.set(rest);
  if (rest.length < q.length){ toast('Datos pendientes enviados'); if (['train','progress'].includes(S.view)) render(); }
}
/* Mensaje del check-in: nunca se pierde en silencio. Se reintenta una vez y, si
   sigue fallando (error no de red), queda en la cola sin conexión para reintentarlo
   al abrir la app o al volver internet, y checkinSave avisa al cliente. El id es
   siempre el mismo y el envío es upsert, así que reintentar no duplica el mensaje. */
async function sendCheckinMsg(row){
  for (let i = 0; i < 2; i++){
    try { const r = await saveOrQueue('msg', row); return r._pending ? 'pending' : 'ok'; }
    catch(e){ if (i === 0) await new Promise(r => setTimeout(r, 900)); }
  }
  const q = outbox.get().filter(x => x.row.id !== row.id); q.push({kind: 'msg', row}); outbox.set(q);
  return 'failed';
}
/* Al cerrar sesión se borra todo lo personal guardado en el móvil: cola sin conexión,
   borrador de entreno, formulario de inicio (datos de salud), caché de traducciones,
   comidas marcadas/cambiadas y marcas de aviso. Solo se conserva el idioma (y la demo). */
function clearLocalData(){
  try { const keep = new Set(['jpr-lang', 'jpr-demo-v1']);
    // Las marcas de intro/bienvenida se conservan (solo «visto» + fecha, por usuario):
    // borrarlas al cerrar sesión era una causa de que la intro se repitiera.
    Object.keys(localStorage).filter(k => k.startsWith('jpr-') && !keep.has(k) && !k.startsWith('jpr-welcomed-') && !k.startsWith('jpr-intro-vista-')).forEach(k => localStorage.removeItem(k)); } catch(e){}
  try { Object.keys(CHATIMG).forEach(k => delete CHATIMG[k]); Object.keys(AV).forEach(k => delete AV[k]); TR.mem = {}; } catch(e){}
}
const pendingFor = (kind, cid) => outbox.get().filter(x => x.kind === kind && x.row.client_id === cid).map(x => ({...x.row, _pending: true}));
const offBanner = () => { const b = $('#offl'); if (b) b.classList.toggle('hidden', navigator.onLine); };
window.addEventListener('online', () => { offBanner(); flushOutbox(); });
window.addEventListener('offline', offBanner);

/* =====================================================================
   Estado y navegación
   ===================================================================== */
const S = { me: null, view: 'loading', p: {}, stack: [], cache: {}, draft: null, unread: {}, unsub: null, msgById: {} };
function go(view, p = {}, push = true){
  if (push && S.view !== 'loading') { S.stack.push({view: S.view, p: S.p}); try { history.pushState({n: S.stack.length}, ''); } catch(e){} }
  S.view = view; S.p = p; S.draft = null; S.nav = true; window.scrollTo(0, 0); render();
}
function back(){
  const prev = S.stack.pop();
  if (prev){ S.view = prev.view; S.p = prev.p; S.draft = null; S.nav = true; render(); }
  else home();
}
function home(){ S.stack = []; go(S.me?.role === 'coach' ? 'clients' : 'today', {}, false); }
window.addEventListener('popstate', () => { if (S.stack.length) back(); });

/* ---------- Avisos al móvil del cliente cuando el coach le sube algo, le cambia el plan o le escribe ----------
   Se mandan con la función steps-reminder (modo notify). Los cambios de plan avisan como mucho una vez cada 15 min por cliente. */
function notifyClient(cid, kind, title, body, view, always = false, delay = 0){
  if (!cid || S.me?.role !== 'coach' || !api.notify) return;
  const k = 'jpr-ntf-' + cid + '-' + kind;
  if (!always){ try { const last = +localStorage.getItem(k) || 0; if (Date.now() - last < 15 * 60e3) return; localStorage.setItem(k, String(Date.now())); } catch(e){} }
  setTimeout(() => api.notify({client_id: cid, title, body, view, tag: always ? undefined : kind}).catch(e => console.warn('aviso', e)), delay);
}
/* Plan guardado/activado o archivo subido: aviso al móvil + mensaje AUTOMÁTICO
   en el chat del cliente con el texto universal (planNoticeMsg, editable en
   Perfil), con freno de 15 min por tipo y cliente para que guardar varias
   veces seguidas no llene el chat. El mensaje va sin push propio (ya va el
   del plan) y su id se apunta antes de enviarlo en plan_notice_log para que
   no cuente como respuesta del coach (cola de revisiones y semáforo). Si algo
   falla, el guardado del plan no se entera: esto va en segundo plano. */
async function planNotice(cid, kind, title, body, view){
  try {
    if (!cid || S.me?.role !== 'coach') return;
    const k = 'jpr-ntf-' + cid + '-' + kind;
    try { const last = +localStorage.getItem(k) || 0; if (Date.now() - last < 15 * 60e3) return; localStorage.setItem(k, String(Date.now())); } catch(e){}
    if (api.notify) api.notify({client_id: cid, title, body, view, tag: kind}).catch(e => console.warn('aviso', e));
    const id = uid();
    let st = {};
    try {
      st = await api.settings().catch(() => ({}));
      let log = []; try { log = JSON.parse(st.plan_notice_log || '[]') || []; } catch(e){}
      log = [...log.filter(x => x !== id), id].slice(-800);
      await api.saveSetting('plan_notice_log', JSON.stringify(log));
      S.settings = {...(S.settings || {}), plan_notice_log: JSON.stringify(log)};
    } catch(e){ console.warn('aviso plan: no se ha podido apuntar el mensaje', e); }
    let name = '';
    try { name = (await api.profile(cid))?.full_name || ''; } catch(e){}
    const tpl = st.plan_notice_message && st.plan_notice_message.trim() ? st.plan_notice_message : planNoticeMsg();
    const txt = tpl.replace(/\{nombre\}/gi, firstName(name) || '').replace(/Hola\s+,/, 'Hola,');
    await api.sendMessage({id, client_id: cid, sender_id: S.me.id, body: txt, _noPush: true});
  } catch(e){ console.warn('aviso plan', e); }
}
/* Abrir la pantalla del aviso al tocarlo */
const goFromPush = v => { if (S.me && S.me.role !== 'coach' && ['today', 'train', 'food', 'progress', 'chat', 'profile'].includes(v) && !S.intakeReq) go(v); };
navigator.serviceWorker?.addEventListener('message', e => { if (e.data && e.data.go) goFromPush(e.data.go); });

/* ---------- Render ---------- */
let renderSeq = 0;
async function render(){
  const seq = ++renderSeq;
  if (S.cleanup){ try { S.cleanup(); } catch(e){} S.cleanup = null; }
  if (S.intakeReq && S.me?.role === 'client' && !['intake', 'login', 'pending', 'resetPw'].includes(S.view)) S.view = 'intake';
  const V = VIEWS[S.view] || VIEWS.loading;
  /* Si se repinta la misma pantalla (añadir serie, ejercicio, comida...), se conservan el desplazamiento,
     los desplegables abiertos y el campo en el que se estaba escribiendo. */
  const same = !S.nav && S.lastView === S.view; S.nav = false; S.lastView = S.view;
  const keep = same ? {y: window.scrollY, open: [...document.querySelectorAll('#app details')].map(d => d.open),
    path: document.activeElement?.dataset?.path, sel: document.activeElement?.selectionStart} : null;
  let html;
  try { html = await V(); }
  catch(e){ console.error(e); html = shell('Error', `<div class="card"><b>Algo ha fallado</b><p class="muted small">${esc(e.message || e)}</p><button class="btn" data-act="home">Volver al inicio</button></div>`); }
  if (seq !== renderSeq) return;
  document.body.classList.remove('ck-open');
  trSet(uiLang());
  $('#app').innerHTML = html;
  if (keep){
    const ds = [...document.querySelectorAll('#app details')]; if (ds.length === keep.open.length) ds.forEach((d, i) => { d.open = keep.open[i]; });
    window.scrollTo(0, keep.y);
    if (keep.path){ const el = document.querySelector(`#app [data-path="${CSS.escape(keep.path)}"]`); if (el){ el.focus({preventScroll: true}); try { if (keep.sel != null) el.setSelectionRange(keep.sel, keep.sel); } catch(e){} } }
  }
  document.body.classList.toggle('no-tabs', !$('#app .tabs'));
  const segOn = $('#app .seg button.on'); if (segOn && segOn.parentElement.scrollWidth > segOn.parentElement.clientWidth) segOn.parentElement.scrollLeft = segOn.offsetLeft - 40;
  V.mount && V.mount();
  chatTrCoach(document);
  updateBadges();
}


/* Aspecto: Oscuro permanente por defecto. El ajuste vive en este móvil
   (localStorage jpr-theme, lo aplica el script de index.html antes de
   pintar). Claro y Automático al atardecer quedan como opción manual. */
const themePref = () => (window.JPRTheme ? JPRTheme.get() : 'dark');
const themeCardHTML = () => `
    <div class="sec-title">Modo noche</div>
    <div class="card"><label class="f">Aspecto de la app<select class="in" name="jprtheme">
      <option value="dark" ${themePref() === 'dark' ? 'selected' : ''}>Oscuro (por defecto)</option>
      <option value="light" ${themePref() === 'light' ? 'selected' : ''}>Claro</option>
      <option value="auto" ${themePref() === 'auto' ? 'selected' : ''}>Automático al atardecer</option></select></label>
      <p class="tiny muted" style="margin:6px 0 0">El oscuro es el aspecto de la app. Si prefieres, ponlo en claro o en automático para que cambie al ponerse el sol. Se guarda en este móvil.</p></div>`;
const themeMount = () => { const t = document.querySelector('[name=jprtheme]');
  if (t) t.onchange = () => { if (window.JPRTheme) JPRTheme.set(t.value); toast(t.value === 'auto' ? 'Automático al atardecer' : t.value === 'dark' ? 'Modo oscuro' : 'Modo claro'); }; };

/* ---------- Idioma del cliente ----------
   El coach escribe en español. Si el cliente elige otro idioma, todo lo que sale en pantalla (menús, botones, planes,
   avisos y mensajes del coach) se traduce al vuelo con DeepL. Cada frase se traduce una sola vez: queda guardada
   en Supabase (tabla translations) y en el móvil (localStorage), así que la segunda vez sale al instante.
   No se traduce: lo que el cliente escribe (campos y textareas), lo marcado con class="notranslate" y el panel del coach. */
const LANGS = {es: 'Español', pt: 'Português', en: 'English', fr: 'Français', it: 'Italiano', de: 'Deutsch'};
const uiLang = () => S.me && S.me.role !== 'coach' && LANGS[S.me.lang] ? S.me.lang : 'es';
const TR = {lang: 'es', mem: {}, pend: new Set(), busy: false, timer: 0, fails: 0, obs: null};
const TR_SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT', 'SVG', 'svg', 'path', 'CODE']);
const trNorm = t => t.replace(/\s+/g, ' ').trim();
const trNeeds = t => t.length > 1 && t.length < 4500 && /\p{L}{2,}/u.test(t) && !/^\S+@\S+$/.test(t) && !/^[A-ZÁÉÍÓÚÑ]{1,3}$/.test(t) && t !== CFG.BRAND && t !== 'DEMO';
function trSet(l){
  l = LANGS[l] ? l : 'es'; try { localStorage.setItem('jpr-lang', l); } catch(e){}
  document.documentElement.lang = l;
  if (l === TR.lang) return;
  TR.lang = l; TR.pend.clear();
  try { TR.mem = l === 'es' ? {} : JSON.parse(localStorage.getItem('jpr-tr-' + l) || '{}') || {}; } catch(e){ TR.mem = {}; }
  if (!TR.obs){
    TR.obs = new MutationObserver(ms => { if (TR.lang === 'es') return;
      for (const m of ms){ if (m.type === 'characterData') trText(m.target); else if (m.type === 'attributes') trAttrs(m.target); else m.addedNodes.forEach(trWalk); }
      trKick(); });
    TR.obs.observe(document.body, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label']});
  }
  if (l !== 'es'){ trWalk(document.body); trKick(); }
}
const trOff = el => { for (let e = el; e && e !== document.body; e = e.parentElement){ if (TR_SKIP.has(e.tagName) || e.isContentEditable || e.getAttribute?.('translate') === 'no' || e.classList?.contains('notranslate')) return true; } return false; };
const TR_INL = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'SMALL', 'BR', 'SPAN', 'SUP', 'SUB']);
/* Frases con negritas u otras marcas en medio (p. ej. "Cada bloque: 8 rondas de <b>20 s</b>"): se traducen enteras
   con sus etiquetas, para que la traducción tenga sentido. Solo si dentro no hay botones ni nada con acciones. */
const trSimple = el => [...el.childNodes].every(c => c.nodeType === 3 || (c.nodeType === 1 && TR_INL.has(c.tagName) && [...c.attributes].every(a => a.name === 'class' || a.name === 'style') && trSimple(c)));
const trInB = n => { for (let e = n.parentElement; e && e !== document.body; e = e.parentElement) if (e._trB) return e; return null; };
function trBlock(el){
  if (el._trB && el._trDone === el.innerHTML) return true;
  if (![...el.childNodes].some(c => c.nodeType === 1 && c.tagName !== 'BR') || ![...el.childNodes].some(c => c.nodeType === 3 && c.nodeValue.trim()) || !trSimple(el) || trInB(el)) { el._trB = null; return false; }
  const key = trNorm(el.innerHTML); if (!trNeeds(el.textContent.trim()) || key.length > 4500) { el._trB = null; return false; }
  el._trB = key; const out = TR.mem['H:' + key];
  if (out != null){ el.innerHTML = out; el._trDone = el.innerHTML; } else TR.pend.add('H:' + key);
  return true;
}
function trText(n){
  if (!n || n.nodeType !== 3 || n._trOut === n.nodeValue || trOff(n.parentElement)) return;
  const be = trInB(n); if (be){ trBlock(be); return; }
  const pe = n.parentElement; if (pe && pe !== document.body && trBlock(pe)) return;
  const raw = n.nodeValue, key = trNorm(raw); if (!trNeeds(key)) return;
  const out = TR.mem[key];
  if (out != null){ const lead = raw.match(/^\s*/)[0], tail = raw.match(/\s*$/)[0]; n.nodeValue = lead + out + tail; n._trOut = n.nodeValue; }
  else TR.pend.add(key);
}
function trAttrs(el){
  if (!el || el.nodeType !== 1 || trOff(el)) return; el._trA = el._trA || {};
  for (const a of ['placeholder', 'title', 'aria-label']){
    const v = el.getAttribute(a); if (!v || el._trA[a] === v) continue;
    const key = trNorm(v); if (!trNeeds(key)) continue;
    if (TR.mem[key] != null){ el._trA[a] = TR.mem[key]; el.setAttribute(a, TR.mem[key]); } else TR.pend.add(key);
  }
}
function trWalk(root){
  if (!root || TR.lang === 'es') return;
  if (root.nodeType === 3) return trText(root);
  if (root.nodeType !== 1 || trOff(root)) return;
  trAttrs(root); root.querySelectorAll?.('[placeholder],[title],[aria-label]').forEach(trAttrs);
  const ns = []; const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) ns.push(n);
  ns.forEach(trText);
}
function trKick(){ if (TR.pend.size && !TR.busy){ clearTimeout(TR.timer); TR.timer = setTimeout(trFetch, 40); } }
async function trFetch(){
  if (TR.busy || !TR.pend.size || TR.lang === 'es' || !S.me) return;
  TR.busy = true; const l = TR.lang, batch = [...TR.pend].slice(0, 120); batch.forEach(k => TR.pend.delete(k));
  const plain = batch.filter(k => !k.startsWith('H:')), html = batch.filter(k => k.startsWith('H:'));
  try {
    const [o1, o2] = await Promise.all([plain.length ? api.translate(plain, l) : [], html.length ? api.translate(html.map(k => k.slice(2)), l, 'es', true) : []]);
    if (l === TR.lang){ plain.forEach((k, i) => { if (o1[i] != null) TR.mem[k] = o1[i]; }); html.forEach((k, i) => { if (o2[i] != null) TR.mem[k] = o2[i]; });
      try { localStorage.setItem('jpr-tr-' + l, JSON.stringify(TR.mem)); } catch(e){ try { localStorage.removeItem('jpr-tr-' + l); } catch(_){} }
      TR.fails = 0; trWalk(document.body); }
  } catch(e){ console.warn('Traducción', e); if (++TR.fails < 3) batch.forEach(k => TR.pend.add(k)); }
  TR.busy = false; if (TR.pend.size) TR.timer = setTimeout(trFetch, TR.fails ? 3000 * TR.fails : 40);
}
/* Texto del cliente en otro idioma (mensajes, notas de entreno y de check-in): al coach le sale en español,
   con el original al tocar. Automático solo si el cliente tiene idioma distinto del español, igual que el chat:
   se reutiliza la misma función translate (DeepL, origen automático, destino español) y su caché en Supabase,
   así cada texto se paga una sola vez. Si la traducción falla, se queda el original tal cual. */
const MSGTR = {};
const coachTrLang = lang => S.me?.role === 'coach' && LANGS[lang] && lang !== 'es';
/* Nota escrita por el cliente, lista para traducir si su idioma no es el español. El dato guardado no se toca. */
function clientNoteHTML(text, lang, cls = '', style = ''){
  const t = String(text ?? ''); if (!t.trim()) return '';
  return `<div class="${cls}"${style ? ` style="${style}"` : ''}${coachTrLang(lang) ? ` data-tr-note="${esc(t)}"` : ''}>${esc(t).replace(/\n/g, '<br>')}</div>`;
}
async function chatTrCoach(root = document){
  if (S.me?.role !== 'coach') return;
  const els = [...root.querySelectorAll('.bub:not(.me) .bt[data-tr], [data-tr-note]')].filter(e => !e._tr);
  const txtOf = e => e.dataset.tr ?? e.dataset.trNote;
  const todo = [...new Set(els.map(txtOf).filter(t => MSGTR[t] == null && trNeeds(trNorm(t))))];
  if (todo.length){ try { const out = await api.translate(todo, 'es', 'auto'); todo.forEach((t, i) => { MSGTR[t] = out[i] ?? t; }); } catch(e){ return; } }
  els.forEach(e => { const t = txtOf(e), tr = MSGTR[t]; if (tr == null || trNorm(tr) === trNorm(t)) return; e._tr = true;
    e.innerHTML = `${esc(tr).replace(/\n/g, '<br>')}<button class="lnk tiny trorig" data-act="msgOrig">Traducido. Ver original</button>`; e._orig = t; e._trd = tr; });
}
function langSelectHTML(cur, name = 'lang'){ return `<select class="in notranslate" name="${name}">${Object.entries(LANGS).map(([k, l]) => `<option value="${k}" ${(cur || 'es') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`; }

/* ---------- Plantillas comunes ---------- */
function topbar(title, sub, {backBtn = false, right = ''} = {}){
  return `<header class="top">
    ${backBtn ? `<button class="icon-btn" data-act="back" aria-label="Volver">${icon('back')}</button>` : `<img class="logo" src="assets/logo-light.png" alt="JPR Coach">`}
    <div class="title"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
    ${DEMO ? '<span class="demo-flag">DEMO</span>' : ''}${right}
  </header><div class="offline ${navigator.onLine ? 'hidden' : ''}" id="offl">Sin conexión. Lo que registres se enviará al volver la conexión.</div>`;
}
function clientTabs(active){
  const t = [['today','Hoy','home'],['train','Entreno','dumbbell'],['food','Dieta','food'],['progress','Progreso','chart'],['chat','Mensajes','chat'],['profile','Perfil','user']].filter(x => x[0] !== 'train' || trainingOn());
  return `<nav class="tabs n6">${t.map(([v,l,i]) => `<button class="${active === v ? 'on' : ''}" data-act="tab" data-v="${v}">${icon(i)}${l}${v === 'chat' ? `<span class="tb-badge hidden" data-badge="${esc(S.me.id)}"></span>` : ''}</button>`).join('')}</nav>`;
}
function coachTabs(active){
  const t = [['clients','Clientes','users'],['coachProfile','Perfil','user']];
  return `<nav class="tabs">${t.map(([v,l,i]) => `<button class="${active === v ? 'on' : ''}" data-act="tab" data-v="${v}">${icon(i)}${l}${v === 'clients' ? '<span class="tb-badge hidden" data-badge="all"></span>' : ''}</button>`).join('')}</nav>`;
}
const shell = (title, body, opts = {}) => topbar(title, opts.sub, opts) + `<main>${body}</main>` + (opts.tabs || '');
const empty = (t, s, btn = '') => `<div class="card empty"><b>${esc(t)}</b>${esc(s)}${btn ? `<div style="margin-top:12px">${btn}</div>` : ''}</div>`;
/* Carga que puede fallar sin tumbar la pantalla, pero sin disfrazar el fallo de «vacío»:
   apunta qué ha fallado en `miss` y la vista muestra missHTML() con botón de reintento. */
const softLoad = (p, what, dflt, miss) => p.catch(e => { console.warn(e); miss.push(what); return dflt; });
const missHTML = miss => miss && miss.length ? `<div class="card cream small" style="margin-bottom:10px" role="alert">No se ha podido cargar: ${esc([...new Set(miss)].join(', '))}. Puede que sí haya datos: revisa la conexión. <button class="btn sm light" data-act="rerender" style="margin-left:6px">Reintentar</button></div>` : '';
const statusBadge = s => s === 'active' ? '<span class="badge ok">Activo</span>' : s === 'paused' ? '<span class="badge warn">En pausa</span>' : '<span class="badge gold">Pendiente</span>';

/* ---------- Gráfica de línea ---------- */
/* Gráfica moderna: cifra actual y cambio arriba, curva suave con degradado, línea de inicio,
   máximo/mínimo, rangos (1M, 3M, 6M, Todo) y lectura de cada punto al tocar o arrastrar. */
let lcSeq = 0;
function lineChart(points, {unit = '', decimals = 1, good = 0, label = ''} = {}){
  const pts = points.filter(p => p.y != null).map(p => ({x: String(p.x).slice(0, 10), y: +p.y})).sort((a, b) => a.x.localeCompare(b.x));
  if (pts.length < 2) return `<p class="muted small center" style="margin:10px 0">Con 2 registros o más verás aquí la gráfica.</p>`;
  const cfg = {pts, unit, decimals, good, label};
  return `<div class="lc" data-lc="${esc(JSON.stringify(cfg))}">${lcInner(cfg, 'all')}</div>`;
}
function lcSlice(pts, r){
  if (r === 'all') return pts;
  const end = parseDate(pts.at(-1).x); end.setMonth(end.getMonth() - (+r));
  const cut = end.toISOString().slice(0, 10), out = pts.filter(p => p.x >= cut);
  return out.length >= 2 ? out : pts.slice(-2);
}
function lcSmooth(P){
  // Curva monótona (no se pasa por encima ni por debajo de los datos)
  const n = P.length; if (n < 3) return P.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const dx = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++){ dx[i] = P[i + 1][0] - P[i][0] || 1e-6; m[i] = (P[i + 1][1] - P[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  let d = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++){ const h = dx[i] / 3;
    d += `C${(P[i][0] + h).toFixed(1)},${(P[i][1] + t[i] * h).toFixed(1)} ${(P[i + 1][0] - h).toFixed(1)},${(P[i + 1][1] - t[i + 1] * h).toFixed(1)} ${P[i + 1][0].toFixed(1)},${P[i + 1][1].toFixed(1)}`; }
  return d;
}
function lcInner(cfg, r, anim = true){
  const {unit, decimals, good} = cfg, all = cfg.pts, pts = lcSlice(all, r), id = 'lc' + (++lcSeq);
  const W = 600, H = 230, L = 48, R = 16, T = 26, B = 32;
  const xs = pts.map(p => parseDate(p.x).getTime()), ys = pts.map(p => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs); if (x0 === x1) x1 = x0 + 1;
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * .22 || 1; y0 -= pad; y1 += pad * .8;
  const X = x => L + (x - x0) / (x1 - x0) * (W - L - R), Y = y => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const P = pts.map((p, i) => [X(xs[i]), Y(p.y)]);
  const d = lcSmooth(P), area = d + `L${P.at(-1)[0].toFixed(1)},${H - B}L${P[0][0].toFixed(1)},${H - B}Z`;
  const first = pts[0].y, last = pts.at(-1).y, ch = last - first;
  const tone = !good || Math.abs(ch) < 1e-9 ? 'neu' : Math.sign(ch) === good ? 'ok' : 'bad';
  const arrow = ch > 0 ? '▲' : ch < 0 ? '▼' : '•';
  const pct = first ? Math.abs(ch / first * 100) : null;
  const iMax = ys.indexOf(Math.max(...ys)), iMin = ys.indexOf(Math.min(...ys));
  const grid = [0, .25, .5, .75, 1].map(f => { const gy = T + f * (H - T - B), gv = y1 - f * (y1 - y0);
    return `<line class="gl" x1="${L}" x2="${W - R}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}"/><text class="ax yl" x="${L - 7}" y="${(gy + 5).toFixed(1)}" text-anchor="end">${fmtNum(gv, decimals)}</text>`; }).join('');
  // Color de cada punto según su avance: rojo al inicio → verde → dorado al final
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const dotCol = t => { const c = t < .5 ? mix([207, 58, 42], [46, 158, 91], t * 2) : mix([46, 158, 91], [201, 163, 92], (t - .5) * 2);
    return `rgb(${c.join(',')})`; };
  const ranges = [['1', '1M'], ['3', '3M'], ['6', '6M'], ['all', 'Todo']].filter(([k]) => k === 'all' || all.some(p => p.x < lcSlice(all, k)[0].x));
  const tag = (i, cls) => { const [x, y] = P[i], up = cls === 'mx'; return `<g class="lc-tag ${cls}"><text x="${Math.min(Math.max(x, 30), W - 30).toFixed(1)}" y="${(up ? y - 10 : y + 18).toFixed(1)}" text-anchor="middle">${fmtNum(pts[i].y, decimals)}</text></g>`; };
  return `
    <div class="lc-head">
      <div><div class="lc-v">${fmtNum(last, decimals)}<small>${esc(unit)}</small></div>
        <div class="lc-sub">${fmtDate(pts.at(-1).x, {day: 'numeric', month: 'short', year: 'numeric'})}</div></div>
      <div class="lc-ch ${tone}"><b>${arrow} ${fmtNum(Math.abs(ch), decimals)}${unit ? ' ' + esc(unit) : ''}</b>${pct != null && pct >= .05 ? `<span>${fmtNum(pct, 1)}%</span>` : ''}<i>desde ${fmtDate(pts[0].x)}</i></div>
    </div>
    ${ranges.length > 1 ? `<div class="lc-rng">${ranges.map(([k, l]) => `<button type="button" class="${k === r ? 'on' : ''}" data-lcr="${k}">${l}</button>`).join('')}</div>` : ''}
    <div class="lc-plot">
    <svg class="chart lc-svg ${tone}${anim ? ' anim' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfica">
      <defs>
        <linearGradient id="${id}l" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#cf3a2a"/><stop offset=".5" stop-color="#2e9e5b"/>
          <stop offset=".82" stop-color="#b08a45"/><stop offset="1" stop-color="#d9b264"/>
        </linearGradient>
        <linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#cf3a2a" stop-opacity=".34"/><stop offset=".5" stop-color="#2e9e5b" stop-opacity=".30"/>
          <stop offset="1" stop-color="#c9a35c" stop-opacity=".40"/>
        </linearGradient>
        <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#fff"/><stop offset=".7" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity=".08"/>
        </linearGradient>
        <mask id="${id}m"><rect x="${L}" y="${T - 14}" width="${W - L - R}" height="${H - T - B + 14}" fill="url(#${id}f)"/></mask>
      </defs>
      ${grid}
      <line class="base" x1="${L}" x2="${W - R}" y1="${Y(first).toFixed(1)}" y2="${Y(first).toFixed(1)}"/>
      <text class="base-t" x="${W - R}" y="${(Y(first) + (Y(first) > H - B - 14 ? -6 : 14)).toFixed(1)}" text-anchor="end">inicio ${fmtNum(first, decimals)}</text>
      <path class="lc-area" d="${area}" fill="url(#${id}a)" mask="url(#${id}m)"/>
      <path class="ln-glow" pathLength="1" d="${d}" style="stroke:url(#${id}l)"/>
      <path class="ln" pathLength="1" d="${d}" style="stroke:url(#${id}l)"/>
      ${P.length <= 40 ? P.slice(0, -1).map(([x, y], i) => `<circle class="dt" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" style="stroke:${dotCol(P.length > 2 ? i / (P.length - 1) : 0)};animation-delay:${Math.round(i / Math.max(P.length - 1, 1) * 1150)}ms"/>`).join('') : ''}
      ${pts.length > 2 && iMax > 0 && iMax !== pts.length - 1 ? tag(iMax, 'mx') : ''}${pts.length > 2 && iMin > 0 && iMin !== pts.length - 1 && iMin !== iMax ? tag(iMin, 'mn') : ''}
      <circle class="pulse" cx="${P.at(-1)[0].toFixed(1)}" cy="${P.at(-1)[1].toFixed(1)}" r="6"/>
      <circle class="dt last" cx="${P.at(-1)[0].toFixed(1)}" cy="${P.at(-1)[1].toFixed(1)}" r="5.5"/>
      <g class="lc-cur" style="display:none"><line class="cl" y1="${T - 10}" y2="${H - B}"/><circle class="cd" r="6"/></g>
      <text class="ax" x="${L}" y="${H - 6}">${fmtDate(pts[0].x)}</text><text class="ax" x="${W - R}" y="${H - 6}" text-anchor="end">${fmtDate(pts.at(-1).x)}</text>
    </svg>
    <div class="lc-tip" style="display:none"></div>
    </div>`;
}
function lcBind(){
  if (window._lcBound) return; window._lcBound = true;
  document.addEventListener('click', e => {
    const b = e.target.closest('.lc [data-lcr]'); if (!b) return;
    const box = b.closest('.lc'); box.innerHTML = lcInner(JSON.parse(box.dataset.lc), b.dataset.lcr, false);
  });
  const move = e => {
    const svg = e.target.closest?.('.lc-svg'); if (!svg) return;
    const box = svg.closest('.lc'), cfg = JSON.parse(box.dataset.lc), r = box.querySelector('[data-lcr].on')?.dataset.lcr || 'all';
    const pts = lcSlice(cfg.pts, r), rc = svg.getBoundingClientRect(), vx = (e.clientX - rc.left) / rc.width * 600;
    const W = 600, H = 230, L = 48, R = 16, T = 26, B = 32, xs = pts.map(p => parseDate(p.x).getTime()), ys = pts.map(p => p.y);
    let x0 = Math.min(...xs), x1 = Math.max(...xs); if (x0 === x1) x1 = x0 + 1;
    let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * .22 || 1; y0 -= pad; y1 += pad * .8;
    const X = x => L + (x - x0) / (x1 - x0) * (W - L - R), Y = y => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
    let k = 0; xs.forEach((x, i) => { if (Math.abs(X(x) - vx) < Math.abs(X(xs[k]) - vx)) k = i; });
    const cx = X(xs[k]), cy = Y(ys[k]), g = svg.querySelector('.lc-cur'), tip = box.querySelector('.lc-tip');
    g.style.display = ''; g.querySelector('.cl').setAttribute('x1', cx); g.querySelector('.cl').setAttribute('x2', cx);
    g.querySelector('.cd').setAttribute('cx', cx); g.querySelector('.cd').setAttribute('cy', cy);
    const dv = k ? ys[k] - ys[k - 1] : null;
    tip.innerHTML = `<b>${fmtNum(ys[k], cfg.decimals)}${cfg.unit ? ' ' + esc(cfg.unit) : ''}</b><span>${fmtDate(pts[k].x, {day: 'numeric', month: 'short', year: '2-digit'})}${dv != null && Math.abs(dv) > 1e-9 ? ` · ${dv > 0 ? '+' : '−'}${fmtNum(Math.abs(dv), cfg.decimals)}` : ''}</span>`;
    tip.style.display = ''; const px = cx / 600 * rc.width, tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(px - tw / 2, 0), rc.width - tw) + 'px'; tip.style.top = Math.max(cy / 230 * rc.height - 52, -6) + 'px';
  };
  const hide = e => { const svg = e.target.closest?.('.lc-svg'); if (!svg) return; const box = svg.closest('.lc');
    svg.querySelector('.lc-cur').style.display = 'none'; box.querySelector('.lc-tip').style.display = 'none'; };
  document.addEventListener('pointermove', move); document.addEventListener('pointerdown', move);
  document.addEventListener('pointerleave', hide, true); document.addEventListener('pointercancel', hide, true);
}
lcBind();

/* ---------- Cálculos ---------- */
const bestSet = sets => sets.reduce((b, s) => { const kg = num(s.kg), r = num(s.reps); if (kg == null) return b; if (!b || kg > b.kg || (kg === b.kg && (r || 0) > (b.reps || 0))) return {kg, reps: r}; return b; }, null);
const e1rm = s => s && s.kg ? s.kg * (1 + (s.reps || 1) / 30) : null;
const volume = log => (log.entries || []).reduce((a, e) => a + (e.sets || []).reduce((b, s) => b + (num(s.kg) || 0) * (num(s.reps) || 0) + (s.drops || []).reduce((c, d) => c + (num(d.kg) || 0) * (num(d.reps) || 0), 0), 0), 0);
// Repeticiones objetivo de la serie i: "15/12/10/8" da 15, 12, 10, 8
/* Biblioteca de vídeos: un vídeo por ejercicio que sale en todos los planes. El vídeo puesto en un plan concreto manda.
   Esta lista de partida (vídeos cortos de YouTube de otros canales, de 6 a 60 segundos) es la base;
   lo que el coach guarde en su biblioteca (ajuste ex_videos) manda encima. */
const VIDEO_SEED = {
  'Curl bayesian unilateral': 'https://youtube.com/shorts/XGGO0bUmttw',
  'Curl en polea unilateral': 'https://youtube.com/shorts/nYllyy5Np5A',
  'Curl martillo en polea con cuerda': 'https://youtube.com/shorts/Oy6M5aQPsko',
  'Extensión de cuádriceps': 'https://youtube.com/shorts/SguKyjZ6y9Q',
  'Katana en polea': 'https://youtube.com/shorts/ImsJtwR1FjU',
  'Laterales en polea unilateral': 'https://youtube.com/shorts/V98wql8IfVA',
  'Elevaciones laterales en polea': 'https://youtube.com/shorts/V98wql8IfVA',
  'Peso muerto a una pierna': 'https://youtube.com/shorts/Z3TRkamr5jA',
  'Prensa 45º': 'https://youtube.com/shorts/oFsPXMIbNR4',
  'Prensa de piernas': 'https://youtube.com/shorts/oFsPXMIbNR4',
  'Press inclinado en multipower': 'https://youtube.com/shorts/PYGyqrw6sTY',
  'Press plano con mancuernas': 'https://youtube.com/shorts/JcNt92ufIzM',
  'Press con mancuernas': 'https://youtube.com/shorts/JcNt92ufIzM',
  'Pullover': 'https://youtube.com/shorts/E7CiaycXvXU',
  'Pullover en polea': 'https://youtube.com/shorts/E7CiaycXvXU',
  'Sentadilla búlgara': 'https://youtube.com/shorts/t4-_udCqwqI',
  'Sentadilla Smith': 'https://youtube.com/shorts/1y3D2I1cquU',
  'Sentadilla': 'https://youtube.com/shorts/ZeOk4QLP0XQ',
  'Sentadilla frontal': 'https://youtube.com/shorts/nOilmCM2TPI',
  'Peso muerto': 'https://youtube.com/shorts/0XL4cZR2Ink',
  'Peso muerto rumano': 'https://youtube.com/shorts/QjP9g7M_Idg',
  'Hip thrust': 'https://youtube.com/shorts/zaSzxo6xleY',
  'Puente de glúteo': 'https://youtube.com/shorts/M-mnbbpJmXI',
  'Zancadas': 'https://youtube.com/shorts/PP8o3mliQMY',
  'Step up': 'https://youtube.com/shorts/yHyrYdgE36M',
  'Curl femoral tumbado': 'https://youtube.com/shorts/nmqG-tIr0hc',
  'Curl femoral sentado': 'https://youtube.com/shorts/-iHCTKdmmz8',
  'Elevación de gemelos': 'https://youtube.com/shorts/QEUZrRbX66E',
  'Press banca': 'https://youtube.com/shorts/g4Ah9uYn8pI',
  'Press banca inclinado': 'https://youtube.com/shorts/HboHdKXrYG8',
  'Fondos': 'https://youtube.com/shorts/LbsqDJe4EFc',
  'Flexiones': 'https://youtube.com/shorts/S44aVCTshH8',
  'Aperturas': 'https://youtube.com/shorts/C7Nq4DgV9Mg',
  'Press militar': 'https://youtube.com/shorts/VXkvPm-vIlQ',
  'Press de hombro con mancuernas': 'https://youtube.com/shorts/8yY0zXMjBd0',
  'Elevaciones laterales': 'https://youtube.com/shorts/Vh_Kjw3O-DQ',
  'Pájaros': 'https://youtube.com/shorts/AkNlVr1JqsI',
  'Face pull': 'https://youtube.com/shorts/CkIoZeOKfPw',
  'Dominadas': 'https://youtube.com/shorts/6E3tt4ajzSs',
  'Jalón al pecho': 'https://youtube.com/shorts/TcYwpzaRS1I',
  'Remo con barra': 'https://youtube.com/shorts/sr_U0jBE89A',
  'Remo con mancuerna': 'https://youtube.com/shorts/hOBTkGA4mHE',
  'Remo en polea': 'https://youtube.com/shorts/D_UXjlrZIBw',
  'Curl de bíceps': 'https://youtube.com/shorts/WrpQYs_n_Pw',
  'Curl martillo': 'https://youtube.com/shorts/07D2fR_0iro',
  'Extensión de tríceps en polea': 'https://youtube.com/shorts/FELcywKlkqE',
  'Press francés': 'https://youtube.com/shorts/CAUWI4sNPKk',
  'Plancha': 'https://youtube.com/shorts/3AM7L2k7BEw',
  'Plancha lateral': 'https://youtube.com/shorts/fNsxKTKfMNI',
  'Rueda abdominal': 'https://youtube.com/shorts/pTOsnzYMiXc',
  'Crunch en polea': 'https://youtube.com/shorts/xYIVO1nCm3E',
  'Pallof press': 'https://youtube.com/shorts/o_CxFP4FJhA',
  'Kettlebell swing': 'https://youtube.com/shorts/ao4TqSb0zxQ',
  'Farmer walk': 'https://youtube.com/shorts/_HF4zc5t6A8',
  'Press inclinado con mancuernas': 'https://youtube.com/shorts/DXnOLWb9TVA',
  'Sentadilla goblet': 'https://youtube.com/shorts/ABM0t-3u_Jk',
  'Sentadilla sumo': 'https://www.youtube.com/watch?v=bs6Rq9iAuWA',
  'Abductores en máquina': 'https://youtube.com/shorts/Uxp91fmv3So',
  'Aductores en máquina': 'https://youtube.com/shorts/fFrFuMN2q2Y',
  'Patada de glúteo en polea': 'https://youtube.com/shorts/e_OFEuyT2hU',
  'Remo en máquina': 'https://youtube.com/shorts/E14uyYANRxs',
  'Press de pecho en máquina': 'https://youtube.com/shorts/Qu7-ceCvq7w',
  'Elevaciones frontales': 'https://youtube.com/shorts/HciAFZSN2Qo',
  'Cruces en polea': 'https://youtube.com/shorts/VEtdUq8VxMM',
  'Pec deck': 'https://youtube.com/shorts/-9JbjkG5f0Q',
  'Curl predicador': 'https://youtube.com/shorts/WyAVZn6_PIY',
  'Fondos en banco': 'https://youtube.com/shorts/cI6HMipOva4',
  'Hiperextensiones': 'https://youtube.com/shorts/KbHoC--dDwA',
  'Buenos días': 'https://youtube.com/shorts/DgNoyWp8tGA',
  'Press Arnold': 'https://youtube.com/shorts/tiIyJybvKvs',
  'Crunch abdominal': 'https://youtube.com/shorts/WW-6gphc6s0',
  'Elevación de piernas': 'https://www.youtube.com/watch?v=jrSWj0huh5o',
  'Sentadilla hack': 'https://youtube.com/shorts/z3Z0Tk4xGNs',
  'Prensa horizontal': 'https://youtube.com/shorts/WxTQxtEp0Uk',
  'Peso muerto sumo': 'https://youtube.com/shorts/nJLd0Ji5aqw',
  'Press cerrado': 'https://youtube.com/shorts/8SqUGQOS_T8',
  'Burpees': 'https://youtube.com/shorts/55llUAaeFoI',
  'Mountain climbers': 'https://youtube.com/shorts/p8mjMJXrMg8',
  'Sentadilla isométrica': 'https://www.youtube.com/watch?v=z31qQViz2Pc',
  'Curl nórdico': 'https://www.youtube.com/watch?v=2DIg7IfiLQA',
  'Curl femoral unilateral': 'https://youtube.com/shorts/zfdS28KqU-U',
  'Remo ergómetro': 'https://youtube.com/shorts/nn6e5Iz0El4',
  'Bici': 'https://www.youtube.com/watch?v=zaUWNvgelAU',
  'Cinta': 'https://youtube.com/shorts/tg8GeU9pVQI',
  'Elíptica': 'https://www.youtube.com/watch?v=I2Cl_neTIfM',
  // Alias: el mismo ejercicio escrito como lo ponen los planes; reutilizan el vídeo de su ejercicio
  'Press inclinado con barra': 'https://youtube.com/shorts/HboHdKXrYG8',
  'Press en multipower': 'https://youtube.com/shorts/g4Ah9uYn8pI',
  'Press plano en multipower': 'https://youtube.com/shorts/g4Ah9uYn8pI',
  'Extensión de tríceps con cuerda': 'https://youtube.com/shorts/FELcywKlkqE',
  'Curl bayesian en polea': 'https://youtube.com/shorts/XGGO0bUmttw',
  'Curl con mancuernas': 'https://youtube.com/shorts/WrpQYs_n_Pw',
  'Curl martillo en polea': 'https://youtube.com/shorts/Oy6M5aQPsko',
  'Aperturas en polea': 'https://youtube.com/shorts/VEtdUq8VxMM',
  'Gemelos en máquina': 'https://youtube.com/shorts/QEUZrRbX66E',
  'Gemelos sentado': 'https://youtube.com/shorts/QEUZrRbX66E'
};
/* La lista de partida es la base: lo que el coach guarde en su biblioteca manda encima
   (un enlace vacío '' en lo guardado = ejercicio borrado a propósito, no vuelve a salir). */
const vidAll = () => { const v = (S.settings || {}).ex_videos; if (v == null || v === '') return {...VIDEO_SEED};
  try { const o = JSON.parse(v); return o && typeof o === 'object' ? {...VIDEO_SEED, ...o} : {...VIDEO_SEED}; } catch(e){ return {...VIDEO_SEED}; } };
const VSTOP = new Set(['en','con','de','del','a','al','la','el','y','x','kg','un','una','uno']);
/* Sinónimos: el mismo ejercicio escrito de otra forma encuentra el mismo vídeo
   (multipower = Smith, Bulgarian split squat = sentadilla búlgara, talones = gemelos...). */
const VSYN = {multipower: 'smith', bayesiano: 'bayesian', bayesiana: 'bayesian', bulgarian: 'bulgara', squat: 'sentadilla',
  gironda: 'polea', talon: 'gemelo', pantorrilla: 'gemelo', granjero: 'farmer', paseo: 'walk', caminata: 'walk', facepull: 'face pull'};
const vWords = s => normEx(s).replace(/\bpull\s*over\b/g, 'pullover').replace(/\bzancada bulgara\b/g, 'sentadilla bulgara')
  .replace(/\bbulgarian split squat\b/g, 'sentadilla bulgara').replace(/\bsplit squat\b/g, 'zancada')
  .replace(/\bgemelos? de pie\b/g, 'elevacion de gemelos').replace(/\bremo unilateral\b/g, 'remo con mancuerna')
  .replace(/\bextension de piernas\b/g, 'extension de cuadriceps').replace(/\bsubida al cajon\b/g, 'step up')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w && !VSTOP.has(w))
  .map(w => w.length > 5 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
  .flatMap(w => (VSYN[w] || w).split(' '));
/* Palabras que cambian el ejercicio: si el nombre las lleva y el vídeo no, no vale ese vídeo
   (una sentadilla hack o sumo no es la sentadilla normal; fondos en banco no son en paralelas). */
const VDIFF = ['hack', 'sumo', 'goblet', 'isometrica', 'isometrico', 'inclinado', 'declinado'];
function vidFor(name){
  const lib = vidAll(), nw = vWords(name); if (!nw.length) return '';
  const key = nw.join(' '); let best = null, near = '', nearN = 0;
  for (const [k, url] of Object.entries(lib)){ const kw = vWords(k); if (!kw.length) continue;
    /* Coincidencia exacta: manda ese enlace, y si el coach lo borró (''), no sale otro parecido. */
    if (kw.join(' ') === key) return url && /^https?:\/\//i.test(url) ? url : '';
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (VDIFF.some(w => nw.includes(w) && !kw.includes(w))) continue;
    if (nw.includes('fondo') && nw.includes('banco') && !kw.includes('banco')) continue;
    /* El nombre lleva el ejercicio y algo más ("Hip thrust con pausa"): gana el que más palabras comparte
       y, en empate, el que las lleva antes ("Press militar con mancuernas" es press militar, no press con mancuernas). */
    if (kw.every(w => nw.includes(w))){ const span = Math.max(...kw.map(w => nw.indexOf(w)));
      if (!best || kw.length > best.n || (kw.length === best.n && span < best.span)) best = {n: kw.length, span, url}; }
    /* Nombre más corto que el de la biblioteca ("Curl femoral", "Katana", "Extensión de tríceps"):
       vale el vídeo que solo añade una palabra, salvo que esa palabra cambie el ejercicio
       ("Press en multipower" no es el press inclinado en multipower). */
    else if (kw.length === nw.length + 1 && nw.every(w => kw.includes(w)) && !kw.some(w => VDIFF.includes(w) && !nw.includes(w))){ nearN++; if (!near) near = url; } }
  /* Una sola palabra genérica con varios vídeos posibles ("Elevaciones", "Press") no adivina: mejor sin vídeo que otro ejercicio. */
  return best ? best.url : nw.length === 1 && nearN > 1 ? '' : near;
}
/* El enlace puesto en el plan manda, pero solo si es un enlace de verdad:
   un texto suelto en ese campo no debe tapar el vídeo de la biblioteca. */
const exVideo = x => { const v = String(x?.video || '').trim();
  return v.split(/\s+/).some(w => /^https?:\/\//i.test(w)) ? v : vidFor(x?.name || x?.exercise || ''); };
/* Plantillas de entreno del coach (planes o días ya montados para reutilizar) */
const tplAll = () => { try { return JSON.parse((S.settings || {}).plan_templates || '[]') || []; } catch(e){ return []; } };
async function tplSaveAll(list){ await api.saveSetting('plan_templates', JSON.stringify(list)); await refreshSettings(); }
/* Los enlaces de vídeo que traen los planes (por ejemplo, leídos del PDF) se guardan en la biblioteca de vídeos
   para los ejercicios que todavía no tienen uno. Así salen solos en las próximas plantillas y planes. */
async function learnVideos(days){
  await refreshSettings(); const lib = vidAll(); let n = 0;
  days.forEach(d => d.exercises.forEach(x => { const name = (x.name || '').trim(), url = String(x.video || '').split(/\s+/).find(u => /^https?:\/\//i.test(u));
    if (!name || !url) return; const key = vWords(name).join(' ');
    if (key && !Object.keys(lib).some(k => vWords(k).join(' ') === key)){ lib[name] = url; n++; } }));
  if (n){ const out = {}; Object.entries(lib).forEach(([k, u]) => { if (VIDEO_SEED[k] !== u) out[k] = u; });
    await api.saveSetting('ex_videos', JSON.stringify(out)); await refreshSettings(); }
  return n;
}
const draftFromImport = im => im.days.map(d => ({name: d.name, notes: (d.notes || []).join('\n'), exercises: d.exercises.length ? d.exercises : [blankEx()]}));
/* ---------- Tabata: días de bloques (un ejercicio por bloque) con rondas de trabajo y descanso que cambian cada semana ----------
   Se guarda en el día: d.tabata = {rounds, between (s entre bloques), prep (s), start (fecha de la semana 1), weeks: [{work, rest}]}.
   El botón del temporizador abre la app Tabata con los tiempos de la semana que toca. */
const TABATA_URL = 'https://n2wh4yyffb-dot.github.io/Tabata/';
const TB_DEFAULT = () => ({rounds: '8', between: '120', prep: '10', start: '', weeks: [{work: '20', rest: '10'}]});
const isTb = d => !!(d && d.tabata);
const planIsTb = p => !!p?.days?.length && p.days.every(isTb);
const tbInt = (v, d) => { const n = parseInt(v, 10); return n >= 0 ? n : d; };
const tbBlocks = d => (d.exercises || []).filter(x => (x.name || '').trim()).length;
function tbWeek(d, created){
  const tb = d.tabata || {}, ws = (tb.weeks || []).filter(w => tbInt(w.work, 0) > 0);
  if (!ws.length) ws.push({work: 20, rest: 10});
  const st = String(tb.start || created || '').slice(0, 10);
  let i = st ? Math.floor(dayDiff(st, today()) / 7) : 0; const before = i < 0;
  i = Math.max(0, Math.min(ws.length - 1, i));
  return {i, n: ws.length, work: tbInt(ws[i].work, 20), rest: tbInt(ws[i].rest, 10), before, start: st, all: ws};
}
const tbSecs = (d, w) => { const b = tbBlocks(d); return b * tbInt(d.tabata.rounds, 8) * (w.work + w.rest) + Math.max(0, b - 1) * tbInt(d.tabata.between, 120); };
function tbUrl(d, w){
  const tb = d.tabata || {};
  const q = new URLSearchParams({prep: tbInt(tb.prep, 10), work: w.work, rest: w.rest, rounds: tbInt(tb.rounds, 8), sets: Math.max(1, tbBlocks(d)), setRest: tbInt(tb.between, 120), from: 'jpr'});
  return `${TABATA_URL}?${q}`;
}
function tbSummaryHTML(d, created, {btn = true, weeks = false, gold = true} = {}){
  const w = tbWeek(d, created), r = tbInt(d.tabata.rounds, 8);
  return `<div class="card cream small tbbox" style="margin:8px 0">
    <b>Tabata · semana ${w.i + 1}${w.n > 1 ? ` de ${w.n}` : ''}</b>${w.before && w.start ? ` <span class="muted">(empiezas el ${esc(fmtDate(w.start, {weekday: 'long', day: 'numeric', month: 'long'}))})</span>` : ''}
    <div style="margin-top:4px">Cada bloque: ${r} rondas de <b>${w.work} s de trabajo</b> y <b>${w.rest} s de descanso</b>. ${tbBlocks(d)} bloques, ${mmss(tbInt(d.tabata.between, 120))} de descanso entre bloques. Unos ${Math.round(tbSecs(d, w) / 60)} min.</div>
    ${weeks && w.n > 1 ? `<div class="tiny muted" style="margin-top:4px">${w.all.map((x, k) => `Semana ${k + 1}: ${tbInt(x.work, 0)} s / ${tbInt(x.rest, 0)} s`).join(' · ')}</div>` : ''}
    ${btn ? `<a class="btn ${gold ? 'gold' : 'light'} block" style="margin-top:10px" href="${esc(tbUrl(d, w))}" target="_blank" rel="noopener">${icon('clock')} Abrir el temporizador con estos tiempos</a>` : ''}</div>`;
}
const cleanTb = tb => { const weeks = (tb.weeks || []).map(w => ({work: String(tbInt(w.work, 0)), rest: String(tbInt(w.rest, 0))})).filter(w => +w.work > 0);
  return {rounds: String(tbInt(tb.rounds, 8) || 8), between: String(tbInt(tb.between, 120)), prep: String(tbInt(tb.prep, 10)), start: String(tb.start || '').slice(0, 10), weeks: weeks.length ? weeks : [{work: '20', rest: '10'}]}; };
const cleanDays = days => days.map(d => d.tabata ? {name: (d.name || '').trim() || 'Tabata', notes: (d.notes || '').trim(), tabata: cleanTb(d.tabata),
    exercises: d.exercises.filter(x => (x.name || '').trim()).map(x => ({name: x.name.trim(), notes: (x.notes || '').trim(), video: (x.video || '').trim()}))}
  : ({name: (d.name || '').trim() || 'Día', notes: (d.notes || '').trim(), exercises: d.exercises.filter(x => (x.name || '').trim()).map(x => {
      const o = {...x, name: x.name.trim(), video: (x.video || '').trim()};
      if (o.detail?.length){ o.detail = o.detail.map(z => { const ty = z.type || (/back\s*-?\s*off|backoff|drop\s*set|\bbajadas\b|bajada\s+(de\s+peso|al\s+fallo)/i.test(`${z.reps || ''} ${z.note || ''}`) ? 'backoff' : '');
          const dr = (Array.isArray(z.drops) ? z.drops : []).map(d => ({reps: String(d?.reps || '').trim(), kg: String(d?.kg || '').trim().replace('.', ','), rir: String(d?.rir ?? '').trim()}));
          while (ty === 'backoff' && dr.length < 2) dr.push({reps: '', kg: '', rir: '0'});
          return {reps: ty === 'backoff' && /back\s*-?\s*off|backoff/i.test(String(z.reps || '')) && !/\d/.test(String(z.reps || '')) ? '6-10' : String(z.reps || '').trim(), kg: String(z.kg || '').trim().replace('.', ','), rir: String(z.rir || '').trim(), type: ty, note: String(z.note || '').trim(), ...(ty === 'backoff' ? {drops: dr} : {})}; });
        o.sets = String(o.detail.length); const rs = o.detail.map(z => z.reps || '-'); o.reps = rs.every(r => r === rs[0]) ? rs[0] : rs.join('/'); o.load = ''; o.rir = ''; }
      else delete o.detail;
      return o; })}));
/* Series distintas: si el coach las detalla, cada serie tiene sus reps, kg, RIR y nota */
const detOf = (t, i) => Array.isArray(t?.detail) && t.detail.length ? t.detail[Math.min(i, t.detail.length - 1)] || {} : null;
const detReps = t => Array.isArray(t?.detail) && t.detail.length ? t.detail.map(d => d.reps || '-').join('/') : '';
/* Lo que se propone en cada casilla: con series detalladas manda lo que pone el coach; si no, lo de la última vez */
const phOf = (t, st, i) => { const d = detOf(t, i), lk = t?.load ? String(parseFloat(String(t.load).replace(',', '.')) || '') : '';
  return d ? {kg: String(d.kg || st._ph.kg || lk || ''), reps: String(repsFor(t, i) || st._ph.reps || ''), rir: String(d.rir || '')}
           : {kg: String(st._ph.kg || lk || ''), reps: String(st._ph.reps || repsFor(t, i) || ''), rir: String(t?.rir || st._ph.rir || '')}; };
/* Serie de back-off: la nota de la serie dice "back off" (o "drop"). Se apunta la serie inicial y hasta 3 bajadas de peso. */
const BO_DROPS = 3;
const BO_RE = /back\s*-?\s*off|backoff|drop\s*set|\bbajadas\b|bajada\s+(de\s+peso|al\s+fallo)/i;
const isBackoff = d => BO_RE.test(`${d?.reps || ''} ${d?.note || ''}`);
/* «2 bajadas de peso al fallo» / «tres bajadas»: cuántas casillas salen en la sesión */
const boCount = txt => { const m = String(txt || '').toLowerCase().match(/(\d+|una|dos|tres|cuatro)\s+bajadas?\b/);
  return m ? ({una: 1, dos: 2, tres: 3, cuatro: 4}[m[1]] || parseInt(m[1]) || 0) : 0; };
/* Tipo de cada serie: normal, superserie (sin descanso, enlazada con el siguiente ejercicio) o back off (serie inicial + bajadas).
   Por defecto todas son series normales: el coach añade una superserie o un back off con sus botones cuando quiere. */
const SET_TYPES = [['', 'Serie'], ['super', 'Superserie'], ['backoff', 'Back off']];
const setTypeOf = (t, i) => {
  const d = detOf(t, i);
  /* «Back off» escrito en la nota de la serie (o en las reps del plan) también cuenta:
     muchos planes lo traen así y antes no salían las casillas de las bajadas. */
  if (d){ if (d.type) return d.type; if (isBackoff(d)) return 'backoff'; return t?.kind === 'super' ? 'super' : ''; }
  const n = Math.max(1, parseInt(t?.sets) || 1);
  const boTxt = BO_RE.test(`${t?.reps || ''} ${t?.notes || ''}`);
  return t?.kind === 'super' ? 'super' : (t?.kind === 'backoff' || boTxt) && i === n - 1 ? 'backoff' : '';
};
/* Cuántas bajadas se enseñan: las que el cliente añadió ese día (_dropsN), o por defecto
   las de la vez anterior / las ya apuntadas, con un mínimo de 2 y sin tope de 3. */
const dropsN = (st, t, i) => { const d = detOf(t, i); const plan = d ? boCount(`${d.reps || ''} ${d.note || ''}`) : boCount(`${t?.reps || ''} ${t?.notes || ''}`);
  return Math.max(0, st._dropsN ?? Math.max(plan || 2, (st.drops || []).length, (st._prev?.drops || []).length, (d?.drops || []).length)); };
const hasType = (t, ty) => (t?.detail?.length ? t.detail.map((_, i) => setTypeOf(t, i)) : [setTypeOf(t, Math.max(0, (parseInt(t?.sets) || 1) - 1))]).includes(ty);
const dropsOf = st => (st.drops || []).filter(d => d && (String(d.kg || '').trim() || String(d.reps || '').trim()))
  .map(d => ({kg: String(d.kg || '').trim().replace(',', '.'), reps: String(d.reps || '').trim(), rir: String(d.rir ?? '').trim() || '0'}));
const repsFor = (t, i) => { const d = detOf(t, i); if (d && d.reps) return parseInt(d.reps) || (BO_RE.test(d.reps) ? '' : d.reps); const rs = String(t?.reps || '').split('/'); return parseInt(rs[Math.min(i, rs.length - 1)]) || ''; };
/* Explicación corta de cada ejercicio. Se busca por palabras del nombre (de más concreto a más general).
   Si el coach escribe sus notas de técnica, salen además como "Nota del coach". */
const EX_TIPS = [
  [/bulgara/, 'Pie de atrás apoyado en un banco. Baja en vertical hasta que la rodilla de atrás casi toque el suelo y sube empujando con el talón de la pierna de delante.'],
  [/sentadilla frontal|front squat/, 'Barra apoyada delante, sobre los hombros, con los codos altos. Baja con el tronco lo más vertical posible y sube sin dejar caer los codos.'],
  [/sumo/, 'Pies más abiertos que los hombros y puntas hacia fuera. Baja con la espalda recta empujando las rodillas hacia fuera y sube apretando el glúteo.'],
  [/sentadilla|squat|goblet/, 'Pies a la anchura de los hombros. Baja con el pecho alto y las rodillas en la línea de los pies, hasta donde mantengas la espalda recta, y sube empujando el suelo.'],
  [/prensa/, 'Pies a media altura de la plataforma. Baja controlando sin que la cadera se despegue del respaldo y empuja sin bloquear del todo las rodillas.'],
  [/rumano|piernas rigidas/, 'Rodillas un poco flexionadas y fijas. Lleva la cadera atrás bajando el peso pegado a las piernas hasta notar el femoral estirado y sube apretando el glúteo.'],
  [/peso muerto/, 'Barra pegada a las espinillas, espalda recta y pecho fuera. Empuja el suelo con las piernas y estira la cadera al final sin echar el tronco hacia atrás.'],
  [/good morning|buenos dias/, 'Barra en la espalda y rodillas un poco flexionadas. Lleva la cadera atrás con la espalda recta hasta notar el femoral y sube apretando el glúteo.'],
  [/hip thrust/, 'Espalda alta apoyada en el banco y peso sobre la cadera. Sube hasta dejar el cuerpo recto de rodillas a hombros, aprieta el glúteo 1 segundo arriba y baja controlando.'],
  [/puente|elevacion(es)? de cadera/, 'Tumbado boca arriba con los pies cerca del culo. Sube la cadera apretando el glúteo, aguanta 1 segundo arriba y baja despacio.'],
  [/zancada|lunge|split/, 'Paso largo y baja en vertical hasta que la rodilla de atrás casi toque el suelo. La rodilla de delante va en la línea del pie. Sube empujando con el talón.'],
  [/step/, 'Sube al banco apoyando el pie entero y empuja con esa pierna, sin impulsarte con la de abajo. Baja controlando.'],
  [/hiperextension|lumbar/, 'Cadera apoyada en el borde. Baja con la espalda recta y sube hasta dejar el cuerpo en línea apretando el glúteo, sin pasarte arriba.'],
  [/extension de (cuadriceps|pierna)|cuadriceps/, 'Espalda pegada al respaldo. Estira las rodillas hasta arriba, aguanta 1 segundo y baja lento sin dejar caer el peso.'],
  [/femoral|isquio/, 'Piernas bien sujetas en la máquina. Lleva los talones hacia el culo doblando las rodillas, aguanta 1 segundo y vuelve lento.'],
  [/patada|kickback/, 'Tronco quieto y abdomen firme. Lleva la pierna hacia atrás y arriba apretando el glúteo, sin arquear la zona lumbar, y vuelve controlando.'],
  [/abduc|abiertas/, 'Espalda apoyada y movimiento controlado. Abre las piernas empujando con la parte de fuera del glúteo, aguanta 1 segundo fuera y cierra despacio.'],
  [/aduc|cerradas/, 'Cierra las piernas apretando la cara interna del muslo, aguanta 1 segundo y abre despacio sin dejar que el peso tire de ti.'],
  [/gemelo|pantorrilla|talones/, 'Sube de puntillas todo lo que puedas, aguanta 1 segundo arriba y baja hasta notar el gemelo estirado.'],
  [/cinta|bici|eliptica|ergometro|caminar|andar|cardio|carrera|correr/, 'Ritmo constante que te deje hablar con frases cortas, salvo que el plan diga otra cosa.'],
  [/inclinad/, 'Banco a unos 30 grados. Escápulas juntas y hacia abajo. Baja hasta la parte alta del pecho y empuja sin despegar los glúteos del banco.'],
  [/press (de )?banca|press de pecho|press plano|press con mancuernas|chest press/, 'Escápulas juntas y hacia abajo, pies firmes en el suelo. Baja controlando hasta el pecho y empuja sin rebotar.'],
  [/fondos|dips/, 'Tronco un poco inclinado hacia delante. Baja hasta que los codos lleguen a unos 90 grados y empuja hasta estirar los brazos.'],
  [/flexion/, 'Cuerpo recto de cabeza a talones y manos algo más abiertas que los hombros. Baja el pecho cerca del suelo y empuja sin hundir la cadera.'],
  [/apertura|cruce|pec ?deck|contractor/, 'Codos un poco doblados y fijos. Abre hasta notar el pecho estirado y cierra como si abrazaras un árbol.'],
  [/plancha lateral|side plank/, 'Apoyado en el antebrazo, cuerpo recto de cabeza a pies y cadera alta. Aguanta sin dejar que la cadera caiga.'],
  [/plancha|plank/, 'Antebrazos bajo los hombros, cuerpo recto y glúteo apretado. Aguanta sin hundir ni subir la cadera.'],
  [/face pull/, 'Cuerda a la altura de la cara. Tira hacia la frente separando las manos y abriendo los codos, aprieta la espalda alta y vuelve controlando.'],
  [/pajaro|posterior|reverse fly/, 'Tronco inclinado y espalda recta. Abre los brazos hacia los lados juntando las escápulas, sin subir los hombros, y baja controlando.'],
  [/lateral/, 'Codos un poco doblados. Sube los brazos hacia los lados hasta la altura de los hombros sin balancear el cuerpo y baja despacio.'],
  [/frontal/, 'Sube el peso por delante hasta la altura de los hombros sin balancearte y baja despacio.'],
  [/press militar|press de hombro|press hombro|arnold|shoulder press/, 'Abdomen y glúteo apretados para no arquear la espalda. Empuja por encima de la cabeza hasta estirar los brazos y baja hasta la altura de la barbilla.'],
  [/dominada|pull ?up|chin/, 'Agarre algo más abierto que los hombros. Tira llevando el pecho hacia la barra y los codos hacia abajo, y baja hasta casi estirar los brazos.'],
  [/jalon|pulldown/, 'Pecho fuera y algo inclinado hacia atrás. Lleva la barra a la parte alta del pecho tirando con los codos hacia abajo y sube controlando hasta estirar los brazos.'],
  [/remo|row/, 'Espalda recta y abdomen firme. Tira llevando los codos hacia atrás pegados al cuerpo, junta las escápulas al final y vuelve controlando.'],
  [/pullover/, 'Brazos casi estirados. Lleva el peso hacia atrás por encima de la cabeza hasta notar el dorsal estirado y vuelve tirando con la espalda.'],
  [/martillo|hammer/, 'Palmas mirándose entre sí y codos pegados al cuerpo. Sube sin balancearte y baja despacio.'],
  [/curl|biceps/, 'Codos pegados al cuerpo y quietos. Sube sin balancear el tronco, aprieta arriba y baja lento hasta estirar el brazo.'],
  [/frances/, 'Codos fijos apuntando al techo. Baja el peso hacia la frente doblando solo los codos y vuelve a estirar.'],
  [/triceps|extension/, 'Codos pegados y quietos. Estira los brazos del todo apretando el tríceps y vuelve controlando sin mover los hombros.'],
  [/rueda/, 'Desde rodillas y con el abdomen apretado, rueda hacia delante sin arquear la zona lumbar y vuelve tirando con el abdomen.'],
  [/pallof/, 'De lado a la polea y con los brazos al pecho. Estira los brazos al frente sin dejar que el cable te gire el tronco, aguanta y vuelve.'],
  [/crunch|encogimiento|abdominal|elevacion(es)? de piernas/, 'Enrolla el tronco llevando las costillas hacia la cadera, sin tirar del cuello, y vuelve despacio.'],
  [/swing|kettlebell/, 'El movimiento sale de la cadera, no de los brazos. Lleva la pesa entre las piernas con la espalda recta y empuja la cadera adelante apretando el glúteo.'],
  [/farmer|granjero|paseo/, 'Peso en cada mano, hombros atrás y abdomen firme. Camina con pasos cortos sin inclinarte hacia ningún lado.'],
];
const normEx = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const exTip = name => { const n = normEx(name); return (EX_TIPS.find(([re]) => re.test(n)) || [])[1] || ''; };
const coachNote = t => { const n = String(t?.notes || '').trim(); return n && !/^ver( el)?( video)?\.?$/i.test(normEx(n)) ? n : ''; };

/* Vídeos de ejercicios: YouTube y archivos de vídeo se ven dentro de la app; el resto se abre fuera */
const ytId = u => { const m = String(u).match(/(?:youtube(?:-nocookie)?\.com\/(?:shorts\/|embed\/|live\/|watch\?(?:.*&)?v=)|youtu\.be\/)([\w-]{11})/i); return m ? m[1] : null; };
const isVidFile = u => /\.(mp4|mov|m4v|webm)(\?|#|$)/i.test(u);
const videoLinks = (v, title = '') => String(v || '').split(/\s+/).filter(u => /^https?:\/\//i.test(u)).map((u, i, a) => {
  const label = `${icon('play', true)} ${a.length > 1 ? `Vídeo ${i + 1}` : 'Ver vídeo'}`;
  return ytId(u) || isVidFile(u) ? `<button type="button" class="vid" data-act="playVid" data-url="${esc(u)}" data-title="${esc(title)}">${label}</button>` : `<a class="vid" href="${esc(u)}" target="_blank" rel="noopener">${label}</a>`;
}).join('');
/* Botón de vídeo o, si no hay, un aviso claro en vez de un hueco (el cliente no sabe si falta o si falló algo). */
const vidHTML = (v, title = '') => { const links = videoLinks(v, title);
  return links ? `<div class="vids">${links}</div>`
    : '<div class="small muted" style="margin-top:6px">Sin vídeo de este ejercicio todavía. Si tienes dudas con la técnica, pregunta a tu coach.</div>'; };
function playVideo(u, title = ''){
  const id = ytId(u), vertical = /\/shorts\//i.test(u);
  if (!id && !isVidFile(u)){ window.open(u, '_blank', 'noopener'); return; }
  const player = id
    ? `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1&loop=1&playlist=${id}" title="${esc(title || 'Vídeo del ejercicio')}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`
    : `<video src="${esc(u)}" controls autoplay loop playsinline muted></video>`;
  modal(`${title ? `<h2 style="margin-bottom:10px">${esc(title)}</h2>` : ''}<div class="vplayer ${vertical ? 'v' : ''}">${player}</div>
    <div class="row between" style="margin-top:12px;gap:10px">${id ? `<a class="small muted" href="${esc(u)}" target="_blank" rel="noopener">¿No carga? Ábrelo en YouTube</a>` : '<span></span>'}<button class="btn" data-x="ok">Cerrar</button></div>`,
    (m, close) => { m.classList.add('vmodal'); m.querySelector('[data-x=ok]').onclick = close; });
}
/* Descanso: lee "90 s", "2 min", "1'30\"", "1:30"... del ejercicio o, si no tiene, del nombre del día "(descansos 1'30")" */
function restSecs(txt){
  const t = String(txt || '').toLowerCase().replace(/[’´]/g, "'").replace(/[”″]/g, '"').replace(',', '.');
  let m = t.match(/(\d+)\s*[:']\s*(\d{1,2})/); if (m) return +m[1] * 60 + +m[2];
  m = t.match(/(\d+(?:\.\d+)?)\s*(min|m\b|')/); if (m) return Math.round(parseFloat(m[1]) * 60);
  m = t.match(/(\d+)\s*(s|seg|")/); if (m) return +m[1];
  m = t.match(/^\s*(\d+)\s*$/); if (m) return +m[1] <= 10 ? +m[1] * 60 : +m[1];
  return 0;
}
/* Descanso: el del ejercicio, si no el del nombre del día y, si no hay ninguno, 90 s por defecto */
const REST_DEFAULT = 90;
const restOf = (t, dayName) => { const own = restSecs(t?.rest); if (own) return own; const m = String(dayName || '').match(/descansos?\s*:?\s*([^)]+)/i); return (m && restSecs(m[1])) || REST_DEFAULT; };
const mmss = n => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
let restT = null;
/* Tiempo total de la sesión: empieza al abrir el entreno y se guarda en minutos al terminar.
   La hora de inicio se guarda en el móvil para que no se pierda si la app se recarga a mitad. */
let sessT = null;
const hms = n => { const h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), x = n % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const t0Key = (cid, plan, day) => `jpr-t0-${cid}-${plan}-${normEx(day || '')}`;
function sessT0(cid, plan, day){
  const k = t0Key(cid, plan, day); let v = 0; try { v = +localStorage.getItem(k) || 0; } catch(e){}
  if (!v || Date.now() - v > 5 * 3600e3){ v = Date.now(); try { localStorage.setItem(k, String(v)); } catch(e){} }
  return v;
}
/* Entreno a medias: se guarda en el móvil con cada dato que se apunta, para no perderlo si la app se cierra o se sale de la pantalla.
   Se recupera al volver a ese día y se borra al guardar el entreno o al descartarlo. Dura 12 horas. */
const sessKey = cid => `jpr-sess-${cid}`;
function sessPersist(){
  const d = S.draft; if (S.view !== 'session' || !d?.entries || d._edit) return;
  try { localStorage.setItem(sessKey(d.client_id), JSON.stringify({...d, _dayIdx: S.p.dayIdx, _saved: Date.now()})); } catch(e){}
}
function sessStored(cid){
  try { const d = JSON.parse(localStorage.getItem(sessKey(cid)) || 'null'); if (!d) return null;
    if (Date.now() - (d._saved || 0) > 12 * 3600e3){ localStorage.removeItem(sessKey(cid)); return null; }
    return d.entries.some(e => e.sets.some(st => st._done || st.kg || st.reps || st.rir)) ? d : null; } catch(e){ return null; }
}
const sessDrop = cid => { try { localStorage.removeItem(sessKey(cid)); } catch(e){} };
const sessResumeHTML = cid => { const d = sessStored(cid); if (!d) return '';
  const n = d.entries.reduce((a, e) => a + e.sets.filter(st => st._done).length, 0);
  return `<div class="card ck due" style="margin-bottom:12px"><b>Tienes un entreno sin terminar</b>
    <div class="small muted">${esc(d.day_name)} · ${n} serie${n === 1 ? '' : 's'} marcada${n === 1 ? '' : 's'}. Está guardado en tu móvil.</div>
    <div class="grid2" style="margin-top:10px"><button class="btn light" data-act="sessDiscard">Descartar</button><button class="btn gold" data-act="startDay" data-d="${d._dayIdx ?? 0}">Continuar</button></div></div>`; };
const durTxt = m => m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`;
/* Alarma del descanso. En iPhone el sonido solo se puede preparar en un toque del usuario:
   se desbloquea al marcar la serie y suena al acabar (3 pitidos cortos y uno largo). */
let audioCtx = null, wakeLock = null;
function audioUnlock(){
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const b = audioCtx.createBuffer(1, 1, 22050), src = audioCtx.createBufferSource(); src.buffer = b; src.connect(audioCtx.destination); src.start(0);
  } catch(e){}
}
function beep(freq, at, dur, vol = .5){
  const a = audioCtx, o = a.createOscillator(), g = a.createGain();
  o.type = 'square'; o.frequency.value = freq; o.connect(g); g.connect(a.destination);
  g.gain.setValueAtTime(0, a.currentTime + at); g.gain.linearRampToValueAtTime(vol, a.currentTime + at + .01);
  g.gain.setValueAtTime(vol, a.currentTime + at + dur - .05); g.gain.linearRampToValueAtTime(0, a.currentTime + at + dur);
  o.start(a.currentTime + at); o.stop(a.currentTime + at + dur + .02);
}
function restAlarm(){
  try { navigator.audioSession && (navigator.audioSession.type = 'transient'); } catch(e){}
  try { if (audioCtx){ audioCtx.state === 'suspended' && audioCtx.resume(); [0, .35, .7].forEach(t => beep(988, t, .18)); beep(1319, 1.05, .9, .6); } } catch(e){}
  try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 700]); } catch(e){}
  setTimeout(() => { try { navigator.audioSession && (navigator.audioSession.type = 'auto'); } catch(e){} }, 2500);
}
async function keepAwake(on){
  try {
    if (on && !wakeLock && navigator.wakeLock){ wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    else if (!on && wakeLock){ await wakeLock.release(); wakeLock = null; }
  } catch(e){ wakeLock = null; }
}
function restTimer(secs, label = ''){
  clearInterval(restT); let bar = document.getElementById('restbar');
  if (!secs){ bar && bar.remove(); keepAwake(false); return; }
  audioUnlock(); keepAwake(true);
  if (!bar){ bar = document.createElement('div'); bar.id = 'restbar'; document.body.appendChild(bar); }
  bar._st = '';
  const end = Date.now() + secs * 1000; let fired = false;
  const draw = () => {
    if (S.view !== 'session'){ clearInterval(restT); bar.remove(); keepAwake(false); return; }
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    if (left && bar._st === 'run'){ const n = bar.querySelector('.rb-n'), t = mmss(left); if (n && n.textContent !== t) n.textContent = t; return; }
    bar._st = left ? 'run' : 'go';
    bar.className = left ? '' : 'go';
    bar.innerHTML = left ? `<div class="rb-l"><span>Descanso</span>${label ? `<small>${esc(label)}</small>` : ''}</div><b class="rb-n">${mmss(left)}</b><div class="rb-btns"><button data-r="15">+15 s</button><button data-r="x">Saltar</button></div>`
      : `<div class="rb-l"><span>¡Ya!</span><small>Descanso terminado</small></div><b class="rb-n">Siguiente serie</b><div class="rb-btns"><button data-r="x">OK</button></div>`;
    bar.querySelectorAll('button').forEach(b => b.onclick = () => { if (b.dataset.r === 'x'){ clearInterval(restT); bar.remove(); keepAwake(false); } else { bar._st = ''; restTimer(Math.max(0, Math.round((end - Date.now()) / 1000)) + 15, label); } });
    if (!left && !fired){ fired = true; clearInterval(restT); restAlarm(); keepAwake(false); }
  };
  draw(); restT = setInterval(draw, 500);
}
function lastFor(logs, exercise){
  for (const l of logs){ const e = (l.entries || []).find(x => x.exercise === exercise); if (e && e.sets?.some(s => s.kg || s.reps)) return {date: l.date, sets: e.sets}; }
  return null;
}

/* =====================================================================
   VISTAS
   ===================================================================== */
const VIEWS = {};
VIEWS.loading = async () => `<div class="spinner"></div>`;

/* ---------- Acceso ---------- */
function authWrap(inner){
  return `<div class="auth"><img class="logo" src="assets/logo-light.png" alt="JPR Coach"><div class="box">${inner}</div>
    <p class="alt">${DEMO ? 'Modo demo: los datos se guardan solo en este dispositivo.' : '&nbsp;'}</p></div>`;
}
VIEWS.login = async () => {
  if (DEMO) return authWrap(`<h1>Bienvenido</h1><p class="muted small">Esta es la versión de prueba. Entra como coach o como cliente para ver cómo funciona cada parte.</p>
    <div class="stack" style="margin-top:14px">
      <button class="btn block" data-act="demoLogin" data-id="demo-coach">${icon('users')} Entrar como coach</button>
      <button class="btn gold block" data-act="demoLogin" data-id="demo-ana">${icon('user')} Entrar como cliente (Ana)</button>
      <button class="btn light block" data-act="demoLogin" data-id="demo-luis">Entrar como cliente nuevo (Luis, día 3)</button>
      <button class="btn light block" data-act="demoLogin" data-id="demo-marta">Cliente pendiente de activar (Marta)</button>
    </div>`);
  return authWrap(`<h1>Entrar</h1><p class="muted small">Accede con tu email y tu contraseña.</p>
    <form class="stack" id="fLogin" style="margin-top:14px">
      <div class="err hidden" id="err"></div>
      <label class="f">Email<input class="in" type="email" name="email" autocomplete="email" required></label>
      <label class="f">Contraseña<input class="in" type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn block" type="submit">Entrar</button>
      <button class="btn ghost" type="button" data-act="nav" data-v="forgot">He olvidado mi contraseña</button>
    </form>
    <p class="center small" style="margin:12px 0 0">¿Primera vez? <a href="#" data-act="nav" data-v="register">Crea tu cuenta</a></p>`);
};
VIEWS.login.mount = () => {
  const f = $('#fLogin'); if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
    try { await api.signIn(f.email.value.trim(), f.password.value); await boot(); }
    catch(err){ showErr(err.message.includes('Invalid login') ? 'Email o contraseña incorrectos.' : err.message.includes('Email not confirmed') ? 'Todavía no has confirmado tu email. Revisa tu bandeja de entrada.' : err.message); b.disabled = false; }
  };
};
const showErr = m => { const e = $('#err'); if (e){ e.textContent = m; e.classList.remove('hidden'); } else toast(m); };

VIEWS.register = async () => authWrap(`<h1>Crear cuenta</h1><p class="muted small">Regístrate y ${esc(firstName(CFG.COACH_NAME) || 'tu coach')} activará tu cuenta.</p>
  <form class="stack" id="fReg" style="margin-top:14px">
    <div class="err hidden" id="err"></div>
    <label class="f">Nombre y apellidos<input class="in" name="name" autocomplete="name" required></label>
    <label class="f">Email<input class="in" type="email" name="email" autocomplete="email" required></label>
    <label class="f">Contraseña (mínimo 8 caracteres)<input class="in" type="password" name="password" minlength="8" autocomplete="new-password" required></label>
    <label class="check"><input type="checkbox" name="consent" required><span>Acepto la <a href="#" data-act="privacy">política de privacidad</a> y doy mi consentimiento para que se traten mis datos de salud y entrenamiento.</span></label>
    <button class="btn block" type="submit">Crear cuenta</button>
  </form>
  <p class="center small" style="margin:12px 0 0">¿Ya tienes cuenta? <a href="#" data-act="nav" data-v="login">Entra</a></p>`);
VIEWS.register.mount = () => {
  const f = $('#fReg');
  f.onsubmit = async e => {
    e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
    try {
      const r = await api.signUp(f.email.value.trim(), f.password.value, f.name.value.trim());
      if (r && r.session) await boot();
      else $('#app').innerHTML = authWrap(`<h1>Revisa tu email</h1><p>Te hemos enviado un enlace a <b>${esc(f.email.value)}</b> para confirmar tu cuenta. Ábrelo desde este móvil y después entra con tu contraseña.</p><button class="btn block" data-act="nav" data-v="login">Ir a entrar</button>`);
    } catch(err){ showErr(/registered/i.test(err.message) ? 'Ya existe una cuenta con ese email.' : err.message); b.disabled = false; }
  };
};
VIEWS.forgot = async () => authWrap(`<h1>Recuperar contraseña</h1><p class="muted small">Te mandamos un enlace para poner una nueva.</p>
  <form class="stack" id="fForgot" style="margin-top:14px"><div class="err hidden" id="err"></div>
  <label class="f">Email<input class="in" type="email" name="email" required></label>
  <button class="btn block" type="submit">Enviar enlace</button>
  <button class="btn ghost" type="button" data-act="nav" data-v="login">Volver</button></form>`);
VIEWS.forgot.mount = () => {
  const f = $('#fForgot');
  f.onsubmit = async e => { e.preventDefault(); try { await api.resetPassword(f.email.value.trim()); $('#app').innerHTML = authWrap(`<h1>Enlace enviado</h1><p>Si el email está registrado, te llegará un enlace en unos minutos.</p><button class="btn block" data-act="nav" data-v="login">Volver</button>`); } catch(err){ showErr(err.message); } };
};
VIEWS.resetPw = async () => authWrap(`<h1>Nueva contraseña</h1><form class="stack" id="fReset" style="margin-top:14px"><div class="err hidden" id="err"></div>
  <label class="f">Nueva contraseña<input class="in" type="password" name="password" minlength="8" required autocomplete="new-password"></label>
  <button class="btn block" type="submit">Guardar</button></form>`);
VIEWS.resetPw.mount = () => {
  const f = $('#fReset');
  f.onsubmit = async e => { e.preventDefault(); try { await api.updatePassword(f.password.value); S.recovery = false; try { history.replaceState(null, '', location.pathname); } catch(_){} toast('Contraseña cambiada'); await boot(); } catch(err){ showErr(err.message); } };
};
VIEWS.pending = async () => authWrap(`<h1>Hola, ${esc(firstName(S.me?.full_name))}</h1>
  <p>Tu cuenta está creada. Falta que ${esc(firstName(CFG.COACH_NAME) || 'tu coach')} la active y te prepare el plan.</p>
  <p class="muted small">Te avisará cuando esté lista. Mientras tanto, puedes cerrar la app.</p>
  <div class="stack" style="margin-top:12px"><button class="btn block" data-act="reload">Comprobar de nuevo</button><button class="btn light block" data-act="logout">Salir</button></div>`);

/* =====================================================================
   COACH
   ===================================================================== */
/* Semáforo anti-abandono: reglas simples sobre datos que ya existen.
   Rojo = escríbele hoy; ámbar = vigílalo esta semana; verde = va bien.
   Cada señal suma puntos y deja su motivo en claro. Cliente nuevo (<7 días):
   la inactividad no le pone en rojo, todavía está aterrizando. */
function riskOf(c, x){
  const sig = []; // [puntos, nivel, motivo]
  const age = c.created_at ? daysAgo(c.created_at.slice(0,10)) : 99;
  const fresh = age < 7;
  if (x.pay === 'late') sig.push([50, 'red', 'pago fallido']);
  // Renovación del bloque: terminado (rojo) más urgente que por terminar (ámbar)
  if (x.renewal) sig.push(x.renewal.kind === 'done' ? [45, 'red', x.renewal.reason] : [30, 'amber', x.renewal.reason]);
  if (c.status === 'active' && !x.ckDone && x.ckOverdue >= 3)
    sig.push(x.ckOverdue >= 8 && !fresh ? [45, 'red', x.lastCk ? `sin check-in hace ${daysAgo(x.lastCk)} días` : 'nunca ha hecho check-in']
                                         : [25, 'amber', x.lastCk ? `check-in pendiente desde hace ${x.ckOverdue} días` : 'aún sin primer check-in']);
  if (x.training && c.status === 'active'){
    const d = x.lastLog ? daysAgo(x.lastLog) : age;
    if (d >= 10 && !fresh) sig.push([40, 'red', x.lastLog ? `sin entrenar hace ${d} días` : 'nunca ha registrado un entreno']);
    else if (d >= 6) sig.push([20, 'amber', x.lastLog ? `sin entrenar hace ${d} días` : 'aún sin primer entreno']);
  }
  if (x.unansweredH != null && !x.ckPending){
    if (x.unansweredH >= 96) sig.push([40, 'red', `mensaje sin responder hace ${Math.floor(x.unansweredH / 24)} días`]);
    else if (x.unansweredH >= 48) sig.push([25, 'amber', 'mensaje sin responder hace más de 2 días']);
  }
  if (x.habEver && x.hab7 <= 2) sig.push([15, 'amber', `hábitos flojos esta semana (${x.hab7} marcas)`]);
  // «Sin actividad» solo si no hay ya otra señal que lo explique (evita motivos duplicados)
  if (!sig.some(s => /check-in|entrenar|responder/.test(s[2]))){
    if (x.lastAct && daysAgo(x.lastAct) >= 14 && !fresh) sig.push([35, 'red', `sin actividad hace ${daysAgo(x.lastAct)} días`]);
    else if (x.lastAct && daysAgo(x.lastAct) >= 8) sig.push([15, 'amber', `sin actividad hace ${daysAgo(x.lastAct)} días`]);
  }
  const score = sig.reduce((a, s) => a + s[0], 0);
  const level = sig.some(s => s[1] === 'red') || score >= 50 ? 'red' : sig.length || score >= 20 ? 'amber' : 'green';
  return {level, score, reasons: sig.sort((a, b) => b[0] - a[0]).map(s => s[2])};
}
VIEWS.clients = async () => {
  await api.purgeExpiredTrash().catch(e => console.warn('papelera', e));
  const [clients, act, bills, hov, risk, rdOv] = await Promise.all([api.clients(), api.activity(), api.allBilling().catch(() => []), api.healthOverview().catch(() => ({links: [], days: []})), api.riskData().catch(() => ({msgs: [], picks: []})), api.readinessOverview().catch(() => null), refreshSettings()]);
  await avLoad(clients);
  const bp = Object.fromEntries(bills.map(b => [b.client_id, b.plan_name])), progName = id => progOf(id, bp[id]);
  S.rules = Object.fromEntries(clients.map(c => [c.id, planRule(progName(c.id))]));
  const cws = {}, cwOf = id => cws[id] || (cws[id] = checkinWindow(id)), ckDone = {}; act.mets.forEach(m => { if (m.date >= cwOf(m.client_id).start && isCheckin(m)) ckDone[m.client_id] = true; });
  const hToday = {}; hov.days.filter(d => d.day === today()).forEach(d => { hToday[d.client_id] = d; });
  const billOf = {}; bills.forEach(b => { billOf[b.client_id] = b; });
  const lastLog = {}, lastW = {};
  act.logs.forEach(l => { if (!lastLog[l.client_id] || l.date > lastLog[l.client_id]) lastLog[l.client_id] = l.date; });
  act.mets.forEach(m => { if (m.weight_kg != null && (!lastW[m.client_id] || m.date > lastW[m.client_id].date)) lastW[m.client_id] = m; });
  // Semáforo: último check-in, mensaje sin responder, hábitos y última actividad por cliente
  const lastCk = {}; act.mets.forEach(m => { if (isCheckin(m) && (!lastCk[m.client_id] || m.date > lastCk[m.client_id])) lastCk[m.client_id] = m.date; });
  const lastMsg = {}, lastClientMsg = {}, autoIds = autoMsgIds();
  risk.msgs.forEach(m => { if (!lastMsg[m.client_id] && !(m.id && autoIds.has(m.id))) lastMsg[m.client_id] = m;
    if (m.sender_id === m.client_id && !lastClientMsg[m.client_id]) lastClientMsg[m.client_id] = m; });
  const hab7 = {}, habEver = {}, lastPick = {};
  risk.picks.forEach(r => { if (!lastPick[r.client_id] || r.day > lastPick[r.client_id]) lastPick[r.client_id] = r.day;
    const hb = r.picks?._habits; if (!hb) return; habEver[r.client_id] = true;
    if (r.day >= isoDaysAgo(6)) hab7[r.client_id] = (hab7[r.client_id] || 0) + Object.values(hb).filter(v => v === 1).length; });
  const queue = reviewQueue(clients, act.mets, risk.msgs, risk.ckMsgs, ckReviewedAll(), autoIds, ckPendingAll());
  const ckNotice = ckNoticeTargets(clients);
  S.cache.ckNotice = ckNotice;
  const ckNoticeNew = ckNotice.filter(x => !x.notified).length;
  const bdays = birthdaysToday(clients);
  const inQueue = {}; queue.forEach(q => { inQueue[q.client.id] = true; });
  const risks = {};
  clients.forEach(c => {
    const lm = lastMsg[c.id], unansweredH = lm && lm.sender_id === c.id ? (Date.now() - new Date(lm.created_at)) / 36e5 : null;
    const acts = [lastLog[c.id], lastCk[c.id], lastPick[c.id], lastClientMsg[c.id]?.created_at?.slice(0,10)].filter(Boolean).sort();
    risks[c.id] = riskOf(c, {pay: payState(billOf[c.id]).k, renewal: renewalOf(c), ckDone: !!ckDone[c.id], ckOverdue: cwOf(c.id).back, ckPending: !!inQueue[c.id],
      lastCk: lastCk[c.id], training: trainingFor(c.id), lastLog: lastLog[c.id], unansweredH,
      habEver: !!habEver[c.id], hab7: hab7[c.id] || 0, lastAct: acts.at(-1) || null});
  });
  const needMsg = clients.filter(c => c.status === 'active' && risks[c.id].level !== 'green')
    .sort((a, b) => risks[b.id].score - risks[a.id].score);
  S.cache.riskList = needMsg.map(c => ({name: c.full_name || c.email, level: risks[c.id].level, reasons: risks[c.id].reasons}));
  const rdEx = readinessExceptions(clients, rdOv);
  S.cache.rdDrafts = Object.fromEntries(rdEx.map(x => [x.client.id, x.draft]));
  const q = (S.p.q || '').toLowerCase();
  const shown = clients.filter(c => !q || (c.full_name + ' ' + (c.email || '')).toLowerCase().includes(q));
  const pend = shown.filter(c => c.status === 'pending');
  // En «Tus clientes»: primero quien tenga mensaje sin responder, por el
  // pendiente más antiguo; el resto conserva su orden normal.
  const pendMsg = pendingMessages(risk.msgs, autoIds);
  const rest = shown.filter(c => c.status !== 'pending')
    .sort((a, b) => (pendMsg[a.id] ? 0 : 1) - (pendMsg[b.id] ? 0 : 1)
      || (pendMsg[a.id] && pendMsg[b.id] ? (pendMsg[a.id].since < pendMsg[b.id].since ? -1 : 1) : 0));
  const msgOrder = {}; rest.filter(c => pendMsg[c.id]).forEach((c, i) => { msgOrder[c.id] = i + 1; });
  const msgPendingN = Object.keys(msgOrder).length;
  const active = clients.filter(c => c.status === 'active').length;
  const trCl = clients.filter(c => c.status === 'active' && trainingFor(c.id));
  const trained7 = trCl.filter(c => lastLog[c.id] && daysAgo(lastLog[c.id]) <= 7).length;
  const row = (c, msgN) => {
    const tr = trainingFor(c.id), d = lastLog[c.id], since = d || (c.created_at || '').slice(0,10), late = tr && c.status === 'active' && !!since && daysAgo(since) > 7;
    const bs = c.status === 'active' ? blockState(c.id) : null, rn = renewalOf(c);
    const ps = payState(billOf[c.id]), pm = msgN ? pendMsg[c.id] : null;
    return `<div class="card tap item ${c.status === 'pending' ? 'pend' : (late || ps.k === 'late') ? 'late' : ''}" data-act="openClient" data-id="${esc(c.id)}">
      ${msgN ? `<span class="badge gold" style="flex:0 0 auto" title="Orden para responder">${msgN}º</span>` : ''}
      ${avatarHTML(c)}
      <div class="grow"><b>${c.status === 'active' ? `<span class="sema-dot ${risks[c.id].level}" title="Semáforo anti-abandono"></span> ` : ''}${esc(c.full_name || c.email)}</b>${progName(c.id) ? `<span class="ptag">${esc(progName(c.id).replace(/^program\s+/i, ''))}</span>` : ''}
        ${c.status === 'active' && risks[c.id].reasons.length ? `<div class="sema-why">${esc(risks[c.id].reasons.join(' · '))}</div>` : ''}
        <div class="small muted">${pm ? `<span class="ck-tag msg" style="margin:0 6px 0 0">💬 Sin responder${pm.count > 1 ? ` (${pm.count})` : ''} · ${esc(ago(pm.since))}</span>` : ''}${tr ? `Último entreno: <span class="${late ? 'up' : ''}">${relDate(d)}</span>${late ? '<span class="late-tag">+7 días</span>' : ''}${['train', 'pullups'].includes(svcOf(c.id)) ? ' · ' + svcLabel(c.id) : ''}` : 'Solo nutrición'}${lastW[c.id] ? `, ${fmtNum(lastW[c.id].weight_kg)} kg` : ''}${c.status === 'active' ? (ckDone[c.id] ? '<span class="ck-tag ok">Check-in ✓</span>' : cwOf(c.id).back >= 1 ? '<span class="ck-tag">Check-in pendiente</span>' : '') : ''}${bs && bs.state !== 'future' ? `<span class="ptag">${bs.monthly ? 'Mes a mes · ' : ''}Semana ${bs.week}${bs.weeks ? ` de ${bs.weeks}` : ''}</span>` : ''}${rn ? `<span class="ck-tag">${esc(rn.tag)}</span>` : ''}${c.status === 'active' && birthdayOf(c)?.today ? '<span class="ck-tag">🎂 Hoy cumple años</span>' : ''}${hToday[c.id]?.steps != null ? `<span class="hmini">${icon('heart')} ${fmtNum(hToday[c.id].steps, 0)} pasos hoy</span>` : ''}</div></div>
      <span class="cnt hidden" data-badge="${esc(c.id)}" title="Mensajes sin leer"></span>
      ${c.status === 'pending' ? `<button class="btn sm gold" data-act="activate" data-id="${esc(c.id)}">Activar</button>` : c.status === 'active' && ps.k !== 'none' ? `<span class="badge ${ps.cls}">${esc(ps.short)}</span>` : statusBadge(c.status)}
      <span class="chev">›</span></div>`;
  };
  return shell('Clientes', `
    ${pend.length ? `<div class="sec-title">Pendientes de activar</div><div class="list">${pend.map(row).join('')}</div>` : ''}
    ${queue.length ? `<div class="sec-title">Revisiones pendientes<span class="r muted">${queue.length} · por orden de envío</span></div>
    <div class="list">${queue.map((q, i) => `<div class="card tap item" data-act="openReview" data-id="${esc(q.client.id)}">
      <span class="badge gold" style="flex:0 0 auto">${i + 1}º</span>
      ${avatarHTML(q.client)}
      <div class="grow"><b>${esc(q.client.full_name || q.client.email)}</b>
        <div class="small muted">${esc(q.title)} · enviado ${esc(q.exact ? ago(q.sentAt) : relDate(q.mark))}${q.pinned ? '<span class="ck-tag">📌 Te falta terminarla</span>' : ''}</div>
        ${q.noMsg ? `<div class="small">⚠️ Sin mensaje en el chat${q.met ? `: ${esc([['Peso', q.met.weight_kg, 'kg'], ['Cintura', q.met.waist_cm, 'cm'], ['Cadera', q.met.hip_cm, 'cm'], ['Grasa', q.met.body_fat, '%']].filter(([, v]) => v != null).map(([l, v, u]) => `${l} ${fmtNum(v)} ${u}`).join(' · '))}` : ''}</div>` : ''}</div>
      <span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
        <button class="btn gold sm" data-act="openReview" data-id="${esc(q.client.id)}">Revisar</button>
        <button class="btn light sm" data-act="ckPendingToggle" data-id="${esc(q.client.id)}" data-mark="${esc(q.mark)}" data-on="${q.pinned ? 1 : 0}">${q.pinned ? 'Quitar pendiente' : '📌 Dejar pendiente'}</button>
        <button class="btn light sm" data-act="ckReviewed" data-id="${esc(q.client.id)}" data-mark="${esc(q.mark)}">Marcar revisada</button></span>
      </div>`).join('')}</div>`
    : active ? `<div class="card small" style="margin-top:12px"><b>Sin revisiones pendientes ✓</b> <span class="muted">Cuando un cliente mande su check-in, saldrá aquí por orden de envío.</span></div>` : ''}
    ${active ? `<button class="btn light block" style="margin-top:10px" data-act="ckNoticeOpen" ${ckNoticeNew ? '' : 'disabled'}>${icon('send')} Avisar a todos los clientes activos${ckNoticeNew ? ` (${ckNoticeNew})` : ' ✓'}</button>
    <p class="tiny muted" style="margin:6px 2px 0">${ckNoticeNew ? 'Verás la lista y el mensaje antes de enviar nada. A quien ya avisaste esta semana no se le repite.' : 'Todos los clientes activos ya han recibido el aviso de esta semana.'}</p>` : ''}
    <div style="position:relative;margin-top:12px"><input class="in" id="q" placeholder="Buscar cliente" value="${esc(S.p.q || '')}" style="padding-left:38px"><span style="position:absolute;left:12px;top:12px;width:18px;color:#a39a8c">${icon('search')}</span></div>
    <div class="sec-title">Tus clientes <span class="r muted">${msgPendingN ? `${msgPendingN} sin responder · por orden de envío` : rest.length}</span></div>
    <div class="list">${rest.map(c => row(c, msgOrder[c.id])).join('') || empty('Aún no hay clientes', DEMO ? '' : 'Pásales el enlace de la app para que se registren. Aparecerán aquí para que los actives.')}</div>
    <div class="stats" style="grid-template-columns:repeat(3,1fr);margin-top:14px">
      <div class="stat"><small>Activos</small><b>${active}</b></div>
      <div class="stat"><small>Entrenaron 7 días</small><b>${trained7}</b><i class="muted">de ${trCl.length}</i></div>
      <div class="stat"><small>Pagos fallidos</small><b class="${bills.some(b => payState(b).k === 'late') ? 'up' : ''}">${bills.filter(b => payState(b).k === 'late').length}</b></div>
    </div>
    ${bdays.length ? `<div class="sec-title">🎂 Cumpleaños hoy<span class="r muted">${bdays.length}</span></div>
    <div class="list">${bdays.map(c => `<div class="card tap item" data-act="openClient" data-id="${esc(c.id)}">
      ${avatarHTML(c)}
      <div class="grow"><b>${esc(c.full_name || c.email)}</b>
        <div class="small muted">Cumple ${birthdayOf(c).age} años hoy${birthdayCfg().on ? ` · la felicitación automática sale a las ${esc(birthdayCfg().hour)}:00` : ' · felicitación automática desactivada'}</div></div>
      <button class="btn gold sm" data-act="birthdayMsg" data-id="${esc(c.id)}" data-name="${esc(firstName(c.full_name))}">${icon('chat')} Escribirle</button>
      </div>`).join('')}</div>` : ''}
    ${DEMO ? '' : `<div class="card cream" style="margin-top:14px"><b>Invitar clientes</b><p class="small muted" style="margin:4px 0 10px">Comparte este enlace. Se registran y te aparecen aquí como pendientes.</p><div class="row"><input class="in grow" readonly value="${esc(location.origin + location.pathname)}"><button class="btn sm" data-act="copyLink">${icon('copy')}</button></div>
      <button class="btn gold block" style="margin-top:10px" data-act="copyInvite">${icon('copy')} Copiar mensaje para nuevo cliente</button>
      <p class="tiny muted" style="margin:8px 0 0">El mensaje lleva el enlace y cómo poner la app en la pantalla de inicio en iPhone y Android. Lo puedes retocar en tu Perfil.</p></div>`}
    ${rdEx.length ? `<div class="sec-title">Preparación de hoy<span class="r muted">solo excepciones · ${rdEx.length}</span></div>
    <div class="list">${rdEx.map(x => `<div class="card item">
      <span class="sema-dot ${x.kind === 'red' ? 'red' : 'amber'}"></span>
      <div class="grow"><b>${esc(x.client.full_name || x.client.email)}</b> <span class="badge ${x.kind === 'red' ? 'bad' : 'warn'}">${esc(x.label)}</span>
      <div class="sema-why">${esc(x.r.reason)}</div></div>
      <button class="btn gold sm" data-act="readinessMsg" data-id="${esc(x.client.id)}">${icon('chat')} Escribirle</button>
    </div>`).join('')}</div>
    <p class="tiny muted" style="margin:6px 2px 0">Escribirle abre un borrador editable en su chat. Nunca se envía solo.</p>` : ''}
    ${needMsg.length ? `<div class="sec-title">Necesitan un mensaje hoy<span class="r muted">${needMsg.length}</span></div>
    <div class="list">${needMsg.map(c => `<div class="card tap item" data-act="openClient" data-id="${esc(c.id)}">
      <span class="sema-dot ${risks[c.id].level}"></span>
      <div class="grow"><b>${esc(c.full_name || c.email)}</b><div class="sema-why">${esc(risks[c.id].reasons.join(' · '))}</div></div>
      <span class="badge ${risks[c.id].level === 'red' ? 'bad' : 'warn'}">${risks[c.id].level === 'red' ? 'Hoy' : 'Esta semana'}</span><span class="chev">›</span></div>`).join('')}</div>
    <button class="btn light block" style="margin-top:10px" data-act="riskTelegram">${icon('send')} Avisarme de esto por Telegram</button>`
    : active ? `<div class="card small" style="margin-top:12px"><span class="sema-dot green"></span> <b>Semáforo en verde.</b> <span class="muted">Ningún cliente activo muestra señales de abandono ahora mismo.</span></div>` : ''}
  `, {sub: 'Panel del coach', tabs: coachTabs('clients')});
};
VIEWS.clients.mount = () => {
  const q = $('#q'); if (!q) return;
  q.oninput = () => { S.p.q = q.value; clearTimeout(q._t); q._t = setTimeout(async () => { const pos = q.selectionStart; await render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); }, 250); };
};

/* ---------- Bienvenida (primera vez que entra un cliente) ---------- */
const WELCOME_DEFAULT = {
  title: '¡Hola, {nombre}!',
  body: 'Te doy la bienvenida a JPR Coach. Desde hoy tienes aquí todo lo que vamos a trabajar juntos.\n\nEn Entreno está tu plan. Cuando acabes cada sesión, apunta los kilos y las repeticiones de cada serie. Así vemos semana a semana cómo vas mejorando.\n\nEn Dieta tienes tu plan, con varias opciones en cada comida para que puedas ir cambiando.\n\nEn Hoy tienes el entreno que te toca y, una vez por semana, tu check-in: peso, medidas, cómo ha ido la semana y fotos cuando te toquen.\n\nSi tienes cualquier duda, escríbeme por Mensajes. Te contesto yo personalmente.\n\n¡Vamos a por ello!\nJulián',
};
const WELCOME_NUTRI_DEFAULT = {
  title: '¡Hola, {nombre}!',
  body: 'Te doy la bienvenida a JPR Coach. Desde hoy tienes aquí todo lo que vamos a trabajar juntos.\n\nEn Dieta tienes tu plan, con varias opciones en cada comida para que puedas ir cambiando.\n\nEn Hoy ves cuándo te toca el check-in: peso, medidas, cómo ha ido la semana y fotos cuando te toquen. Me llega todo a mí y con eso ajusto tu plan.\n\nSi tienes cualquier duda, escríbeme por Mensajes. Te contesto yo personalmente.\n\n¡Vamos a por ello!\nJulián',
};
async function welcomeText(nutri = false){
  const st = await api.settings().catch(() => ({}));
  const mode = 'first';   // legado: aunque welcome_mode diga 'always', ya solo sale la primera vez
  if (nutri) return {title: st.welcome_n_title ?? WELCOME_NUTRI_DEFAULT.title, body: st.welcome_n_body ?? WELCOME_NUTRI_DEFAULT.body, mode};
  return {title: st.welcome_title ?? WELCOME_DEFAULT.title, body: st.welcome_body ?? WELCOME_DEFAULT.body, mode};
}
const fillName = (t, name) => String(t || '').replace(/\{nombre\}/gi, firstName(name) || '');
function showWelcome({title, body}, name, onDone, {intro = null, form = false} = {}){
  const paras = String(body || '').split(/\n\s*\n/).map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
  const w = document.createElement('div'); w.className = 'welcome' + (intro ? ' on-video' : ''); w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true');
  const inner = `<h1>${esc(fillName(title, name))}</h1><div class="welcome-txt">${paras}
    ${form ? `<p class="welcome-form"><b>Antes de nada, rellena tu formulario de inicio.</b> Son unos 10 minutos y con tus respuestas preparo tu plan a tu medida.</p>` : ''}</div>
    <button class="btn gold block" data-x="go">${form ? `${icon('edit')} Rellenar el formulario` : 'Empezar'}</button>`;
  w.innerHTML = `<div class="welcome-in"><img class="welcome-logo" src="assets/logo-light.png" alt="JPR Coach">${intro ? `<div class="welcome-card">${inner}</div>` : inner}</div>`;
  document.body.appendChild(w);
  const b = w.querySelector('[data-x=go]'); b.focus({preventScroll: true});
  b.onclick = () => {
    w.classList.add('out'); intro?.classList.add('out');
    // La música de la intro sigue hasta este Empezar; aquí se desvanece.
    const wait = intro?._stopMusic ? intro._stopMusic() : 250;
    setTimeout(() => w.remove(), 250);
    if (intro) setTimeout(() => intro.remove(), wait);
    onDone && onDone();
  };
}
/* Final del vídeo del logo: el logo del fondo se desplaza hacia arriba y se abre
   expandiéndose suave (clase opening sobre el vídeo), el texto queda centrado
   y sus letras entran poco a poco, letra a letra, con la tipografía del
   propio logo. Botón justo debajo del texto; al
   final; al tocar Empezar sigue la tarjeta larga si toca verla. */
/* Interruptor de la animación final, a elegir por Julián tras ver las previas:
   'a' = el logo se despliega hacia fuera como abriéndose, texto abajo.
   'b' = el logo sube expandiéndose suave, texto centrado y botón debajo. */
const INTRO_OPENING = 'b';
function showIntroFinal(name, female, onDone, intro = null){
  const first = firstName(name);
  const lines = [
    `${female ? 'Bienvenida' : 'Bienvenido'}`,
    `a tu plan${first ? `, ${first}` : ''}.`,
    'Tú pones las ganas,',
    'yo pongo el camino.',
    'Empezamos.',
  ];
  // Cada letra con su retardo; las palabras van en bloque para que no se partan.
  let t = 0.25;
  const html = lines.map((l, i) => {
    const words = l.split(' ').map(word => {
      const ltrs = [...word].map(ch => `<span class="intro-final-ltr" style="--d:${(t += 0.02).toFixed(2)}s">${esc(ch)}</span>`).join('');
      t += 0.02;
      return `<span class="intro-final-wrd">${ltrs}</span>`;
    }).join(' ');
    const rule = i === 1 ? `<span class="intro-final-rule" style="--d:${(t + 0.1).toFixed(2)}s"></span>` : '';
    if (i === 1) t += 0.2;
    return `<p class="intro-final-line${i < 2 ? ' big' : ''}" aria-label="${esc(l)}"><span aria-hidden="true">${words}</span></p>${rule}`;
  }).join('');
  const w = document.createElement('div'); w.className = 'welcome intro-final intro-final-' + INTRO_OPENING; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true');
  w.innerHTML = `<div class="intro-final-in">${html}
    <button class="intro-final-btn" data-x="go" style="--d:${(t + 0.2).toFixed(2)}s">Empezar</button></div>`;
  intro?.classList.add('opening', 'opening-' + INTRO_OPENING);
  document.body.appendChild(w);
  const b = w.querySelector('[data-x=go]'); b.focus({preventScroll: true});
  // La música no se toca aquí: sigue entera y seguida durante la tarjeta de
  // bienvenida y solo se desvanece en el Empezar final (o en este si no hay tarjeta).
  b.onclick = () => { w.classList.add('out'); setTimeout(() => w.remove(), 250); onDone && onDone(); };
}
/* Vídeo de entrada con el logo y música: lo ve cada cliente activo una vez en su
   próxima apertura, sea nuevo o veterano, y también el coach una vez para comprobarlo.
   Si el móvil no deja ponerlo con sonido solo, sale "Toca para empezar". Si el vídeo no carga, se salta.
   La música va en un elemento de audio aparte, con la misma pista completa: nunca se
   rebobina, no baja de volumen ni se corta al pasar al mensaje de bienvenida; suena
   seguida (y si el cliente tarda, la canción entera vuelve a empezar) hasta el Empezar
   final, donde se desvanece. El vídeo es solo imagen (mudo): cuando el logo ya está
   montado se resuelve la promesa y entra el mensaje con la apertura B, sin esperar a
   que acabe la canción. Si el navegador no dejó sonar, no se fuerza. */
const INTRO_OPEN_AT = 7;   // segundo en el que el logo ya está montado en el vídeo
/* El vídeo viaja en base64 dentro de assets/intro.js (la publicación no acepta binarios);
   se carga solo cuando toca mostrarlo, no en cada visita. De los mismos bytes salen
   dos URL: una para la imagen y otra para la música, para que mover o parar la imagen
   nunca corte la canción. */
function introSrc(){
  return new Promise(res => {
    const make = () => {
      try {
        const bin = atob(window.JPR_INTRO_B64 || ''), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        res({
          video: URL.createObjectURL(new Blob([bytes], {type: 'video/mp4'})),
          audio: URL.createObjectURL(new Blob([bytes], {type: 'audio/mp4'})),
        });
      } catch(e){ res(null); }
    };
    if (window.JPR_INTRO_B64) return make();
    const s = document.createElement('script');
    s.src = 'assets/intro.js'; s.onload = make; s.onerror = () => res(null);
    document.head.appendChild(s);
  });
}
async function playIntro(){
  const src = await introSrc();
  if (!src) return null;
  return new Promise(res => {
    const w = document.createElement('div'); w.className = 'intro';
    w.innerHTML = `<video playsinline webkit-playsinline muted preload="auto" src="${src.video}"></video>
      <audio preload="auto" loop src="${src.audio}"></audio>
      <button class="intro-skip" data-x="skip">Saltar</button>
      <button class="intro-tap hidden" data-x="tap">${icon('play')}<span>Toca para empezar</span></button>`;
    document.body.appendChild(w);
    const v = w.querySelector('video'), a = w.querySelector('audio'), tap = w.querySelector('[data-x=tap]');
    let done = false, stopping = false, heard = false;
    // Apertura B: el logo ya está montado y entra el mensaje encima. La música
    // no se toca en este paso: sigue donde iba, entera y seguida.
    const toOpening = () => {
      if (done) return; done = true; w.classList.add('bg');
      tap.classList.add('hidden');
      res(w);
    };
    // Cierre al pulsar el Empezar final: la música se desvanece y todo se para.
    // En iPhone el volumen no se puede bajar por código; con este toque se pasa
    // el sonido por una ganancia y ahí sí baja suave. Si eso falla, se para seco.
    w._stopMusic = () => {
      if (stopping) return 650;
      stopping = true;
      const stopAll = () => { try { a.pause(); } catch(e){} try { v.pause(); } catch(e){} };
      if (!heard){ stopAll(); return 250; }
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw 0;
        const actx = new AC(), gain = actx.createGain();
        gain.gain.value = 1;
        actx.createMediaElementSource(a).connect(gain);
        gain.connect(actx.destination);
        if (actx.state === 'suspended') actx.resume().catch(() => {});
        gain.gain.linearRampToValueAtTime(0, actx.currentTime + 0.6);
        setTimeout(stopAll, 650);
      } catch(e){
        // Sin ganancia (o si el navegador la rechaza): bajada por volumen y paro.
        const t0 = Date.now();
        const fade = setInterval(() => {
          const p = Math.min(1, (Date.now() - t0) / 600);
          try { a.volume = 1 - p; } catch(e2){}
          if (p >= 1){ clearInterval(fade); stopAll(); }
        }, 40);
      }
      return 650;
    };
    v.addEventListener('timeupdate', () => { if (v.currentTime >= INTRO_OPEN_AT) toOpening(); });
    // Al acabar la imagen se queda el último fotograma (el logo montado) de fondo;
    // la música sigue por su lado sin enterarse.
    v.addEventListener('ended', () => { try { v.pause(); } catch(e){} toOpening(); });
    v.addEventListener('error', () => {
      if (done) return; done = true;
      try { a.pause(); } catch(e){}
      w.remove(); res(null);
    });
    // Saltar solo adelanta la imagen hasta el logo montado; la canción sigue
    // donde iba, sin saltar ni cortarse.
    w.querySelector('[data-x=skip]').onclick = () => {
      tap.classList.add('hidden');
      if (v.currentTime < INTRO_OPEN_AT){ try { v.currentTime = INTRO_OPEN_AT + 0.05; } catch(e){} }
      v.play().catch(() => {});
      toOpening();
    };
    const start = () => {
      // Primero la música y enseguida la imagen, para que vayan a la par.
      return a.play().then(() => { heard = true; return v.play(); });
    };
    tap.onclick = () => {
      tap.classList.add('hidden');
      start().catch(() => {
        // Ni con toque suena: imagen en silencio, sin forzar la música.
        heard = false; v.play().catch(() => {});
      });
    };
    start().catch(() => { if (!done) tap.classList.remove('hidden'); });
  });
}
const WKEY = id => 'jpr-welcomed-' + id;
const INTRO_KEY = id => 'jpr-intro-vista-v4-' + id;
/* Intro + bienvenida: SOLO cliente nuevo en su primera entrada activa.
   La marca que manda es welcomed_at en el servidor (sobrevive a cerrar sesión,
   cambiar de móvil y borrar datos locales); las claves locales son solo respaldo
   en este dispositivo. El coach nunca la ve automática: solo con «Ver cómo queda».
   Los clientes que ya existían cuando Julián pidió esto (2026-12-21 10:16 CET)
   quedan marcados como vistos en el dispositivo sin tocar welcomed_at, porque esa
   fecha también marca su inicio/semana 0 y no hay que moverla ni borrar datos.
   Excepción: una cuenta antigua aún en onboarding (formulario de inicio pendiente)
   sí la ve al entrar activa por primera vez, porque todavía es cliente nuevo. */
const WELCOME_EXISTING_BEFORE = '2026-12-21T09:16:34.000Z';
const welcomeShownSession = new Set();   // reclamo en memoria: dos llamadas a la vez no la duplican
const welcomeSeenLocal = id => {
  if (welcomeShownSession.has(id)) return true;
  try { return !!(localStorage.getItem(WKEY(id)) || localStorage.getItem(INTRO_KEY(id))); } catch(e){ return false; }
};
const welcomeMarkSeenLocal = (id, at = '1') => {
  welcomeShownSession.add(id);
  try { localStorage.setItem(WKEY(id), at); localStorage.setItem(INTRO_KEY(id), at); } catch(e){}
};
const welcomeLocalAt = id => {
  try { const v = localStorage.getItem(WKEY(id)); return /^\d{4}-\d{2}-\d{2}T/.test(v || '') ? v : null; } catch(e){ return null; }
};
async function maybeWelcome(){
  const me = S.me;
  if (!me || document.querySelector('.welcome, .intro')) return;
  if (me.role === 'coach'){ welcomeMarkSeenLocal(me.id); return; }
  if (me.role !== 'client' || me.status !== 'active') return;
  const existing = !S.intakeReq && me.created_at && me.created_at <= WELCOME_EXISTING_BEFORE;
  if (me.welcomed_at || welcomeSeenLocal(me.id) || existing){
    // Si la marca local lleva fecha pero el servidor aún no la tiene (falló sin
    // conexión la primera vez), se reintenta guardar sin volver a mostrar nada.
    const at = !existing && !me.welcomed_at ? welcomeLocalAt(me.id) : null;
    welcomeMarkSeenLocal(me.id, at || '1');
    if (at) api.updateProfile(me.id, {welcomed_at: at}, false).catch(() => {});
    return;
  }
  // Reclamar y marcar ANTES de reproducir: si cierra la app a mitad, no se repite.
  const welcomedAt = new Date().toISOString();
  welcomeMarkSeenLocal(me.id, welcomedAt);
  me.welcomed_at = welcomedAt;
  api.updateProfile(me.id, {welcomed_at: welcomedAt}, false)
    .then(p => { if (p && S.me?.id === me.id) S.me = {...S.me, ...p, welcomed_at: p.welcomed_at || welcomedAt}; })
    .catch(() => {});   // sin conexión queda la marca local con fecha y se reintenta en la próxima entrada, sin mostrarla
  const txt = await welcomeText(!trainingOn());
  if (!S.intake?.answers?.sex){ try { S.intake = await api.intake(me.id) || S.intake; } catch(e){} }
  if (S.me?.id !== me.id || document.querySelector('.welcome, .intro')) return;
  const female = S.intake?.answers?.sex === 'Mujer';
  const intro = await playIntro();
  const card = () => showWelcome(txt, me.full_name, null, {intro, form: !!S.intakeReq});
  if (!intro) return card();   // si el vídeo falla, la tarjeta sale una vez y queda marcada igual
  showIntroFinal(me.full_name, female, card, intro);
}

/* ---------- Aviso automático para conectar Salud ----------
   Ajustes: health_nudge (on/off), health_nudge_every (días), health_nudge_hour, health_nudge_text, health_nudge_skip {cid: true}.
   health_nudge_log {cid: {last, n}} lo escribe la función steps-reminder, que es la que envía el mensaje y el aviso al móvil. */
const NUDGE_TEXT = 'Hola {nombre}, para ajustar mejor tu plan me ayuda mucho ver tus pasos, tu sueño y tus pulsaciones. Puedes compartirlos conmigo desde la app: entra en Perfil › Conectar mi salud y sigue los pasos. Son 2 minutos. Vale igual para iPhone y Android. Si te atascas, escríbeme por aquí y lo vemos.';
const NUDGE_MAX = 3;
function setMapRead(key){ try { return JSON.parse((S.settings || {})[key] || '{}') || {}; } catch(e){ return {}; } }
const nudgeCfg = () => { const st = S.settings || {}; return {on: st.health_nudge === 'on', every: +(st.health_nudge_every || 7), hour: String(st.health_nudge_hour || '12'), text: st.health_nudge_text || NUDGE_TEXT,
  skip: setMapRead('health_nudge_skip'), log: setMapRead('health_nudge_log')}; };
function nudgeHTML(cl, links){
  const nc = nudgeCfg(), linked = new Set(links.map(l => l.client_id));
  const pend = cl.filter(c => c.status === 'active' && !linked.has(c.id));
  const done = pend.filter(c => !nc.skip[c.id] && (nc.log[c.id]?.n || 0) >= NUDGE_MAX).length;
  return `<div class="sec-title">Aviso para conectar Salud</div>
  <form class="card stack" id="fNudge">
    <p class="small muted" style="margin:0">A los clientes activos que no tienen Salud conectada les llega este mensaje en Mensajes, como si lo escribieras tú, y un aviso al móvil. Se repite cada pocos días, como mucho ${NUDGE_MAX} veces, y deja de enviarse en cuanto lo conectan.</p>
    <div class="grid2"><label class="f">Aviso automático<select class="in" name="on"><option value="on" ${nc.on ? 'selected' : ''}>Activado</option><option value="off" ${nc.on ? '' : 'selected'}>Desactivado</option></select></label>
      <label class="f">Cada cuánto<select class="in" name="every">${[3, 7, 14].map(d => `<option value="${d}" ${nc.every === d ? 'selected' : ''}>Cada ${d} días</option>`).join('')}</select></label></div>
    <label class="f">Hora del envío<select class="in" name="hour">${[9,10,11,12,13,17,18,19,20].map(h => `<option value="${h}" ${nc.hour === String(h) ? 'selected' : ''}>${h}:00</option>`).join('')}</select></label>
    <label class="f">Mensaje<textarea class="in" name="text" rows="6" maxlength="1000">${esc(nc.text)}</textarea></label>
    <p class="tiny muted" style="margin:-4px 0 0">{nombre} se cambia por el nombre de cada cliente.</p>
    <div class="small" style="font-weight:700">Sin Salud conectada (${pend.length})</div>
    ${pend.length ? `<div class="list">${pend.map(c => { const lg = nc.log[c.id];
      return `<label class="row between nudge-r"><span><b>${esc(c.full_name || c.email)}</b><br><span class="tiny muted">${lg ? `Avisado ${lg.n === 1 ? '1 vez' : `${lg.n} veces`}, el último el ${esc(fmtDate(lg.last, {day: 'numeric', month: 'short'}))}${lg.n >= NUDGE_MAX ? '. Ya no se le envía más' : ''}` : 'Todavía no se le ha avisado'}</span></span>
        <span class="row" style="gap:6px"><input type="checkbox" name="sk_${esc(c.id)}" ${nc.skip[c.id] ? 'checked' : ''}><span class="tiny">No enviarle</span></span></label>`; }).join('')}</div>` : '<p class="small muted" style="margin:0">Todos tus clientes activos tienen Salud conectada.</p>'}
    <p class="tiny muted" style="margin:-4px 0 0">Marca "No enviarle" solo a quien no quiera compartir sus datos: sirve igual en iPhone y en Android.${done ? ` ${done === 1 ? '1 cliente ya ha recibido' : `${done} clientes ya han recibido`} los ${NUDGE_MAX} avisos.` : ''}</p>
    <div class="grid2"><button class="btn light" type="button" data-act="nudgeNow">Enviar ahora</button><button class="btn" type="submit">${icon('check')} Guardar</button></div>
  </form>`;
}
async function nudgeSave(fn){
  const skip = {}; fn.querySelectorAll('input[name^=sk_]').forEach(x => { if (x.checked) skip[x.name.slice(3)] = true; });
  await api.saveSetting('health_nudge', fn.on.value); await api.saveSetting('health_nudge_every', fn.every.value); await api.saveSetting('health_nudge_hour', fn.hour.value);
  await api.saveSetting('health_nudge_text', fn.text.value.trim() || NUDGE_TEXT); await api.saveSetting('health_nudge_skip', JSON.stringify(skip));
  await refreshSettings();
}
function birthdayHTML(cl){
  const bc = birthdayCfg(), act = cl.filter(c => c.status === 'active');
  const hoy = birthdaysToday(cl), sin = act.filter(c => !birthdayOf(c));
  const prox = act.map(c => ({c, b: birthdayOf(c)})).filter(x => x.b && !x.b.today)
    .map(x => ({...x, d: dayDiff(today(), `${today().slice(0, 4)}-${x.b.md}`)})).filter(x => x.d > 0 && x.d <= 30)
    .sort((a, b) => a.d - b.d);
  return `<div class="sec-title">Cumpleaños</div>
  <form class="card stack" id="fBirthday">
    <p class="small muted" style="margin:0">El día del cumpleaños de cada cliente activo le llega este mensaje en Mensajes, como si lo escribieras tú, y un aviso al móvil. Una vez al año por cliente. La fecha sale de su Ficha (la pide el formulario de inicio al entrar).</p>
    <div class="grid2"><label class="f">Felicitación automática<select class="in" name="on"><option value="on" ${bc.on ? 'selected' : ''}>Activada</option><option value="off" ${bc.on ? '' : 'selected'}>Desactivada</option></select></label>
      <label class="f">Hora del envío<select class="in" name="hour">${[8,9,10,11,12,13].map(h => `<option value="${h}" ${bc.hour === String(h) ? 'selected' : ''}>${h}:00</option>`).join('')}</select></label></div>
    <label class="f">Mensaje<textarea class="in" name="text" rows="5" maxlength="1000">${esc(bc.text)}</textarea></label>
    <p class="tiny muted" style="margin:-4px 0 0">{nombre} se cambia por el nombre de cada cliente y {edad} por los años que cumple. Si lo dejas vacío y guardas, vuelve el mensaje original. A un cliente en otro idioma el mensaje se le traduce solo en el chat; el aviso al móvil le llega en español.</p>
    ${hoy.length ? `<p class="small" style="margin:0">🎂 <b>Hoy cumplen años:</b> ${hoy.map(c => esc(c.full_name || c.email)).join(', ')}.</p>` : ''}
    ${prox.length ? `<p class="small muted" style="margin:0">Próximos 30 días: ${prox.map(x => `${esc(firstName(x.c.full_name) || x.c.email)} (${fmtDate(`${today().slice(0, 4)}-${x.b.md}`)})`).join(' · ')}.</p>` : ''}
    ${sin.length ? `<p class="small muted" style="margin:0">Sin fecha de nacimiento (${sin.length}): ${sin.map(c => esc(c.full_name || c.email)).join(', ')}. Sin fecha no les llega la felicitación: pónsela en su Ficha.</p>` : '<p class="small muted" style="margin:0">Todos tus clientes activos tienen fecha de nacimiento.</p>'}
    <div class="grid2"><button class="btn light" type="button" data-act="birthdayNow">Enviar ahora a quien cumpla hoy</button><button class="btn" type="submit">${icon('check')} Guardar</button></div>
  </form>`;
}
function holidayHTML(){
  return `<div class="sec-title">Navidad y Año Nuevo</div>
  <div class="card stack">
    <p class="small muted" style="margin:0">A todos tus clientes activos les llega en Mensajes, como si lo escribieras tú, y con aviso al móvil. Una vez por cliente y año, aunque no abras la app.</p>
    <p class="small" style="margin:0"><b>24 de diciembre, 18:00</b><br>Desde JPR Coach te deseo una feliz Nochebuena y una feliz Navidad. Hoy a disfrutar con la familia, sin culpa. El lunes seguimos trabajando.</p>
    <p class="small" style="margin:0"><b>31 de diciembre, 18:00</b><br>Se acaba el año y quería darte las gracias. Gracias por confiar en mi trabajo y por dar el paso de cuidarte, que no todo el mundo lo da. Quiero que sepas que valoro mucho el esfuerzo que haces por llevar unos hábitos de vida saludables, porque sé que con familia, trabajo y poco tiempo cuesta mucho. Y eso es de admirar. Has puesto tu salud en mis manos y eso no me lo tomo a la ligera. Recuerda el día que empezamos y mírate ahora, lo que has progresado. El año que viene seguimos, paso a paso, hasta conseguir lo que buscas. JPR Coach te desea un feliz año 2027.</p>
  </div>`;
}
VIEWS.coachProfile = async () => { const wt = await welcomeText(), wn = await welcomeText(true); await refreshSettings();
  const [ncl, nhov, trashN] = await Promise.all([api.clients().catch(() => []), api.healthOverview().catch(() => ({links: []})), api.trashPhotos().then(r => r.length).catch(() => 0)]);
  return shell('Perfil', `
  <div class="card item"><div class="avatar lg">${esc(initials(S.me.full_name))}</div><div><h2>${esc(S.me.full_name)}</h2><div class="muted small">${esc(S.me.email || '')}</div><span class="badge navy">Coach</span></div></div>
  ${themeCardHTML()}
  <div class="sec-title">Tu biblioteca</div>
  <div class="card stack">
    <button class="btn light block" data-act="openTpl">${icon('copy')} Plantillas de entreno (${tplAll().length})</button>
    <button class="btn light block" data-act="openNutTpl">${icon('food')} Plantillas de alimentación (${nutTplAll().length})</button>
    <button class="btn light block" data-act="openFoodLib">${icon('scale')} Tabla de alimentos (${FOODS_BASE.length + foodsMine().length})</button>
    <button class="btn light block" data-act="openVidLib">${icon('play', true)} Vídeos de ejercicios (${Object.keys(vidAll()).length})</button>
    <button class="btn light block" data-act="progEdit">${icon('edit')} Programas (${progCatalog().length})</button>
    <button class="btn light block" data-act="openPhotoTrash">${icon('trash')} Papelera de fotos${trashN ? ` (${trashN})` : ''}</button>
  </div>
  <div class="sec-title">Mensajes a todos</div>
  <div class="card stack">
    <p class="small muted" style="margin:0">Manda una foto (una felicitación, un aviso…) al chat de todos tus clientes activos. Antes de enviar ves la foto y la lista, y puedes desmarcar a quien no quieras.</p>
    <button class="btn gold block" data-act="photoAllOpen">${icon('send')} Enviar foto a todos</button>
  </div>
  <div class="sec-title">Cómo te pagan</div>
  <form class="card stack" id="fPayCfg">
    <label class="f">Forma de pago<select class="in" name="mode">
      <option value="transfer" ${payCfg().mode === 'transfer' ? 'selected' : ''}>Transferencia bancaria</option>
      <option value="card" ${payCfg().mode === 'card' ? 'selected' : ''}>Tarjeta (Stripe)</option></select></label>
    <label class="f">Titular de la cuenta<input class="in" name="holder" value="${esc(payCfg().holder)}" placeholder="${esc(CFG.COACH_NAME)}" maxlength="80"></label>
    <label class="f">IBAN<input class="in" name="iban" value="${esc(payCfg().iban ? ibanFmt(payCfg().iban) : '')}" placeholder="ES00 0000 0000 0000 0000 0000" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
    <label class="f">Concepto que deben poner<input class="in" name="concept" value="${esc(payCfg().concept)}" maxlength="60"></label>
    <p class="tiny muted" style="margin:-4px 0 0">{nombre} se cambia por el nombre y apellidos de cada cliente. Con transferencia, tus clientes ven estos datos en lugar del botón de pagar con tarjeta, y tú apuntas cada pago en Pagos, en Pago a mano.</p>
    <button class="btn" type="submit">${icon('check')} Guardar</button>
  </form>
  <div class="sec-title">Check-in semanal</div>
  <form class="card stack" id="fCheckin">
    <label class="f">Día de revisión por defecto<select class="in" name="day">${[1,2,3,4,5,6,0].map(d => `<option value="${d}" ${checkinDow() === d ? 'selected' : ''}>${cap(DOW[d])}</option>`).join('')}</select></label>
    <div class="grid2"><label class="f">Recordatorios automáticos<select class="in" name="on"><option value="on" ${(S.settings || {}).checkin_reminder !== 'off' ? 'selected' : ''}>Activado</option><option value="off" ${(S.settings || {}).checkin_reminder === 'off' ? 'selected' : ''}>Desactivado</option></select></label>
      <label class="f">Hora del aviso<select class="in" name="hour">${[8,9,10,11,12,13,17,18,19,20,21].map(h => `<option value="${h}" ${String((S.settings || {}).checkin_hour || '10') === String(h) ? 'selected' : ''}>${h}:00</option>`).join('')}</select></label></div>
    <p class="tiny muted" style="margin:-4px 0 0">Este es el día general. En la Ficha de cada cliente puedes fijarle otro día de revisión (martes, miércoles, jueves…) y ese manda para él, igual que si su check-in es cada 2 o 4 semanas. El día que le toca ve en Hoy que tiene check-in y le llega un aviso al móvil a esa hora. Si al día siguiente sigue sin enviarlo, le llega este mensaje en su chat, como si se lo escribieras tú, más un aviso al móvil. Y si a los 3 días sigue pendiente, el segundo mensaje. Después ya no se le recuerda más esa semana. En cuanto lo envía, dejan de salir. Solo a clientes activos; a los pausados no les llega nada.</p>
    <label class="f">Mensaje al día siguiente<textarea class="in" name="msg1" rows="4" maxlength="2000">${esc(ckReminderMsg())}</textarea></label>
    <label class="f">Mensaje a los 3 días<textarea class="in" name="msg2" rows="4" maxlength="2000">${esc(ckReminder2Msg())}</textarea></label>
    <p class="tiny muted" style="margin:-4px 0 0">Escribe {nombre} y saldrá el nombre de cada cliente. Si dejas un mensaje vacío y guardas, vuelve el original. Si esa semana le tocan fotos, al final se añade solo: «Esta vez también tocan fotos: de frente, de perfil y de espalda.»</p>
    <button class="btn" type="submit">${icon('check')} Guardar</button>
  </form>
  <div class="sec-title">Conectar mi salud</div>
  <form class="card stack" id="fHealthUrl">
    <label class="f">Enlace de iCloud del atajo JPR Salud<input class="in" name="url" type="url" value="${esc((S.settings || {}).health_shortcut_url || '')}" placeholder="https://www.icloud.com/shortcuts/..." autocomplete="off" spellcheck="false"></label>
    <p class="tiny muted" style="margin:-4px 0 0">Tus clientes con iPhone lo instalan desde Perfil › Conectar mi salud, después de dar su permiso. Los de Android siguen en esa misma pantalla los pasos de Health Connect y no necesitan este enlace. Tú ves los datos de todos en la pestaña Salud de cada ficha.</p>
    <button class="btn" type="submit">${icon('check')} Guardar</button>
  </form>
  <div class="sec-title">Aviso de pasos</div>
  <form class="card stack" id="fSteps">
    <label class="f">Aviso diario<select class="in" name="on"><option value="on" ${(S.settings || {}).steps_reminder !== 'off' ? 'selected' : ''}>Activado</option><option value="off" ${(S.settings || {}).steps_reminder === 'off' ? 'selected' : ''}>Desactivado</option></select></label>
    <div class="grid2"><label class="f">Meta de pasos<input class="in" name="goal" type="number" inputmode="numeric" min="1000" max="50000" step="500" value="${esc((S.settings || {}).steps_goal || '10000')}"></label>
      <label class="f">Hora del aviso<select class="in" name="hour">${[17,18,19,20,21,22,23].map(h => `<option value="${h}" ${String((S.settings || {}).steps_hour || '21') === String(h) ? 'selected' : ''}>${h}:00</option>`).join('')}</select></label></div>
    <p class="tiny muted" style="margin:-4px 0 0">Cada día a esa hora (hora de España), los clientes con Salud conectada que no lleguen a la meta reciben un aviso en el móvil, si han activado los avisos en su Perfil. Se cuenta con los pasos del último envío recibido.</p>
    <button class="btn" type="submit">${icon('check')} Guardar</button>
  </form>
  ${birthdayHTML(ncl)}
  ${holidayHTML()}
  ${nudgeHTML(ncl, nhov.links || [])}
  <div class="sec-title">Formulario de inicio</div>
  <div class="card row between" style="gap:12px"><div class="grow"><b>Preguntas para clientes nuevos</b><div class="small muted">${(S.settings || {}).intake_form ? 'Tu versión personalizada' : 'Versión original'} · ${IFS().length} apartados. Cambia, añade o quita apartados, preguntas y opciones.</div></div>
    <button class="btn gold" data-act="openFormEdit">${icon('edit')} Editar</button></div>
  <div class="sec-title">Mensaje de bienvenida</div>
  <form class="card stack" id="fWelcome">
    <label class="f">Cuándo sale<select class="in" name="mode">
      <option value="first" selected>Solo clientes nuevos, la primera vez que entran</option></select></label>
    <p class="small muted" style="margin:0">Sale una sola vez, con el vídeo del logo, cuando un cliente nuevo entra con la cuenta activada. Después no vuelve a salir. Escribe {nombre} y saldrá el nombre de cada uno.</p>
    <label class="f">Título<input class="in" name="title" maxlength="80" value="${esc(wt.title)}"></label>
    <label class="f">Texto (nutrición y entrenamiento)<textarea class="in" name="body" rows="12" maxlength="3000">${esc(wt.body)}</textarea></label>
    <label class="f">Texto para clientes solo de nutrición<textarea class="in" name="nbody" rows="9" maxlength="3000">${esc(wn.body)}</textarea></label>
    <p class="tiny muted" style="margin:-4px 0 0">A los clientes solo de nutrición les sale este segundo texto, para que no lean nada de entrenamiento.</p>
    <p class="tiny muted" style="margin:-4px 0 0">Deja una línea en blanco para separar párrafos.</p>
    <div class="grid2"><button class="btn light" type="button" data-act="welcomePreview">Ver cómo queda</button><button class="btn" type="submit">${icon('check')} Guardar</button></div>
  </form>
  <div class="sec-title">Mensaje para nuevos clientes</div>
  <form class="card stack" id="fInvite">
    <p class="small muted" style="margin:0">Este es el mensaje que copias para enviar a un cliente nuevo: lleva el enlace de la app y cómo ponerla en la pantalla de inicio. Retócalo si quieres y guarda; el botón de copiar usará tu versión.</p>
    <label class="f">Mensaje<textarea class="in" name="text" rows="16" maxlength="3000">${esc(inviteMsg())}</textarea></label>
    <button class="btn gold block" type="button" data-act="copyInvite">${icon('copy')} Copiar mensaje para nuevo cliente</button>
    <button class="btn block" type="submit">${icon('check')} Guardar</button>
    <p class="tiny muted" style="margin:-4px 0 0">Si lo dejas vacío y guardas, vuelve el mensaje original.</p>
  </form>
  <div class="sec-title">Mensaje formulario completado</div>
  <form class="card stack" id="fIntakeDone">
    <p class="small muted" style="margin:0">En el chat con un cliente tienes un botón junto a la flechita de enviar que pone este mensaje en el cuadro de escribir, como borrador para retocarlo antes de enviarlo. Escribe {nombre} y saldrá el nombre de cada cliente.</p>
    <label class="f">Mensaje<textarea class="in" name="text" rows="6" maxlength="2000">${esc(intakeDoneMsg())}</textarea></label>
    <button class="btn block" type="submit">${icon('check')} Guardar</button>
    <p class="tiny muted" style="margin:-4px 0 0">Si lo dejas vacío y guardas, vuelve el mensaje original.</p>
  </form>
  <div class="sec-title">Mensaje al actualizar el plan</div>
  <form class="card stack" id="fPlanNotice">
    <p class="small muted" style="margin:0">Un único mensaje para todo: al guardar o activar un plan de entreno o de alimentación, o al subirle un archivo, este texto se le envía solo a su chat, además del aviso al móvil. Escribe {nombre} y saldrá el nombre de cada cliente.</p>
    <label class="f">Mensaje<textarea class="in" name="text" rows="4" maxlength="2000">${esc(planNoticeMsg())}</textarea></label>
    <button class="btn block" type="submit">${icon('check')} Guardar</button>
    <p class="tiny muted" style="margin:-4px 0 0">Si lo dejas vacío y guardas, vuelve el mensaje original.</p>
  </form>
  <div class="stack" style="margin-top:14px">
    <button class="btn light block" data-act="privacy">Ver política de privacidad (borrador)</button>
    ${DEMO ? '<button class="btn light block" data-act="resetDemo">Reiniciar datos de la demo</button>' : ''}
    <button class="btn danger block" data-act="logout">${icon('logout')} Cerrar sesión</button>
    <p class="tiny muted center" style="margin-top:10px">Versión ${APP_VERSION}</p>
  </div>`, {sub: CFG.BRAND, tabs: coachTabs('coachProfile')}); };
VIEWS.coachProfile.mount = () => {
  themeMount();
  const fp = $('#fPayCfg');
  if (fp) fp.onsubmit = async e => {
    e.preventDefault();
    const iban = ibanClean(fp.iban.value);
    if (iban && !ibanOk(iban)) return toast('Ese IBAN no es correcto. Revisa que no falte ni sobre ningún número.', 4000);
    if (fp.mode.value === 'transfer' && !iban) return toast('Para cobrar por transferencia, escribe tu IBAN', 3500);
    const b = fp.querySelector('[type=submit]'); b.disabled = true;
    try {
      await api.saveSetting('pay_mode', fp.mode.value); await api.saveSetting('pay_holder', fp.holder.value.trim());
      await api.saveSetting('pay_iban', iban); await api.saveSetting('pay_concept', fp.concept.value.trim() || '{nombre} - cuota');
      await refreshSettings(); fp.iban.value = iban ? ibanFmt(iban) : ''; toast('Forma de pago guardada');
    } catch(err){ toast(err.message); }
    b.disabled = false;
  };
  const fc = $('#fCheckin');
  if (fc) fc.onsubmit = async e => { e.preventDefault(); const b = fc.querySelector('[type=submit]'); b.disabled = true;
    try { await api.saveSetting('checkin_day', fc.day.value); await api.saveSetting('checkin_reminder', fc.on.value); await api.saveSetting('checkin_hour', fc.hour.value);
      await api.saveSetting('checkin_reminder_message', fc.msg1.value.trim()); await api.saveSetting('checkin_reminder_message2', fc.msg2.value.trim());
      await refreshSettings(); fc.msg1.value = ckReminderMsg(); fc.msg2.value = ckReminder2Msg();
      toast(fc.on.value === 'on' ? 'Check-in guardado. Recordatorios automáticos activados.' : 'Check-in guardado (recordatorios desactivados)', 3500);
    } catch(err){ toast(err.message); } b.disabled = false; };
  const fh = $('#fHealthUrl');
  if (fh) fh.onsubmit = async e => {
    e.preventDefault(); const u = fh.url.value.trim();
    if (u && !/^https:\/\/(www\.)?icloud\.com\/shortcuts\//i.test(u)) return toast('Pega el enlace que da Atajos al compartir: empieza por https://www.icloud.com/shortcuts/', 4500);
    try { await api.saveSetting('health_shortcut_url', u); await refreshSettings(); toast('Enlace del atajo guardado'); } catch(err){ toast(err.message); }
  };
  const fs = $('#fSteps');
  if (fs) fs.onsubmit = async e => {
    e.preventDefault(); const g = parseInt(fs.goal.value, 10);
    if (!(g >= 1000 && g <= 50000)) return toast('Pon una meta entre 1.000 y 50.000 pasos');
    try { await api.saveSetting('steps_reminder', fs.on.value); await api.saveSetting('steps_goal', String(g)); await api.saveSetting('steps_hour', fs.hour.value); await refreshSettings(); toast('Aviso de pasos guardado'); } catch(err){ toast(err.message); }
  };
  const fb = $('#fBirthday');
  if (fb) fb.onsubmit = async e => { e.preventDefault(); const b = fb.querySelector('[type=submit]'); b.disabled = true;
    try {
      await api.saveSetting('birthday', fb.on.value); await api.saveSetting('birthday_hour', fb.hour.value);
      await api.saveSetting('birthday_text', fb.text.value.trim()); await refreshSettings(); fb.text.value = birthdayCfg().text;
      toast(fb.on.value === 'on' ? `Cumpleaños guardado. La felicitación sale a las ${fb.hour.value}:00.` : 'Cumpleaños guardado (desactivado)', 3500);
    } catch(err){ toast(err.message); }
    b.disabled = false; };
  const fn = $('#fNudge');
  if (fn) fn.onsubmit = async e => { e.preventDefault(); const b = fn.querySelector('[type=submit]'); b.disabled = true;
    try { await nudgeSave(fn); toast(fn.on.value === 'on' ? `Aviso guardado. Se envía a las ${fn.hour.value}:00 a quien le toque.` : 'Aviso guardado (desactivado)', 3500); } catch(err){ toast(err.message); }
    b.disabled = false; };
  const fi = $('#fInvite');
  if (fi) fi.onsubmit = async e => {
    e.preventDefault(); const b = fi.querySelector('[type=submit]'); b.disabled = true;
    try {
      await api.saveSetting('invite_message', fi.text.value.trim());
      await refreshSettings(); fi.text.value = inviteMsg();
      toast('Mensaje para nuevos clientes guardado');
    } catch(err){ toast(err.message); }
    b.disabled = false;
  };
  const fd = $('#fIntakeDone');
  if (fd) fd.onsubmit = async e => {
    e.preventDefault(); const b = fd.querySelector('[type=submit]'); b.disabled = true;
    try {
      await api.saveSetting('intake_done_message', fd.text.value.trim());
      await refreshSettings(); fd.text.value = intakeDoneMsg();
      toast('Mensaje formulario completado guardado');
    } catch(err){ toast(err.message); }
    b.disabled = false;
  };
  const fpn = $('#fPlanNotice');
  if (fpn) fpn.onsubmit = async e => {
    e.preventDefault(); const b = fpn.querySelector('[type=submit]'); b.disabled = true;
    try {
      await api.saveSetting('plan_notice_message', fpn.text.value.trim());
      await refreshSettings(); fpn.text.value = planNoticeMsg();
      toast('Mensaje al actualizar el plan guardado');
    } catch(err){ toast(err.message); }
    b.disabled = false;
  };
  const f = $('#fWelcome'); if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true;
    try {
      const title = f.title.value.trim() || WELCOME_DEFAULT.title, body = f.body.value.trim() || WELCOME_DEFAULT.body;
      await api.saveSetting('welcome_title', title); await api.saveSetting('welcome_body', body); await api.saveSetting('welcome_mode', f.mode.value);
      await api.saveSetting('welcome_n_title', title); await api.saveSetting('welcome_n_body', f.nbody.value.trim() || WELCOME_NUTRI_DEFAULT.body);
      toast('Mensaje de bienvenida guardado');
    } catch(err){ toast(err.message); }
    b.disabled = false;
  };
};

/* ---------- Ficha de cliente (coach) ---------- */
async function loadClient(id){
  const [c, plans, nuts, logs, mets] = await Promise.all([api.profile(id), api.plans(id), api.nutrition(id), api.logs(id), api.metrics(id)]);
  return {c, plans, nuts, logs, mets};
}
VIEWS.client = async () => {
  const tab = S.p.tab || 'summary';
  const {c, plans, nuts, logs: allLogs, mets} = await loadClient(S.p.id);
  const logs = allLogs.filter(l => !isPullLog(l)), pullLogs = allLogs.filter(isPullLog);
  S.cache.client = c; await avLoad([c]);
  await refreshSettings(); const bl = await api.billing(c.id).catch(() => null); S.rules = S.rules || {}; S.rules[c.id] = planRule(progOf(c.id, bl?.plan_name));
  const tr = trainingFor(c.id);
  const tabs = [['summary','Resumen'],['program','Programa'],['health','Salud'],['train','Entreno'],['food','Alimentación'],['progress','Progreso'],['chat','Mensajes'],['pay','Pagos'],['info','Ficha']].filter(t => tr || t[0] !== 'train');
  let body = '', miss = [];
  const soft = (p, what, dflt) => p.catch(e => { console.warn(e); miss.push(what); return dflt; });
  if (tab === 'summary'){ const [h, itk] = await Promise.all([soft(healthData(c.id), 'salud', {}), soft(api.intake(c.id), 'formulario', null)]);
    const itkCard = itk?.status === 'submitted' ? (intakeFlags(itk.answers || {}).length || !plans.some(p => p.active) && !nuts.some(n => n.active) ? intakeCoachCardHTML(c, itk) : '') : intakeCoachCardHTML(c, itk);
    const obD = await onboardingData(c, {intake: itk, logs, mets});
    body = itkCard + (obD ? onboardingHTML(c, obD, true) : '') + summaryHTML(c, plans, nuts, logs, mets) + healthSummaryHTML(h.link, h.days); }
  if (tab === 'health'){ const h = await soft(healthData(c.id), 'salud', {}); body = healthCoachHTML(c, h.link, h.days); }
  if (tab === 'train' || tab === 'food'){
    const picks = tab === 'food' ? await soft(api.mealPicks(c.id, 14), 'comidas marcadas', []) : [];
    const docs = await soft(api.docs(c.id), 'documentos', []); const urls = await soft(api.fileUrls(docs.map(d => d.path)), 'enlaces de documentos', {});
    S.cache.docs = docs;
    body = tab === 'train' ? plansListHTML(c, plans, 'plan') + (pullVisible(c.id) ? pullNotebookHTML(c.id, pullLogs, true) : '') + docsHTML(docs, urls, 'entreno', true) + docsHTML(docs, urls, 'tapering', true) : mealPicksCoachHTML(c, picks) + plansListHTML(c, nuts, 'nut') + docsHTML(docs, urls, 'alimentacion', true) + docsHTML(docs, urls, 'tapering', true);
  }
  if (tab === 'progress'){
    const photos = await soft(api.photos(c.id), 'fotos', []);
    const urls = await soft(api.fileUrls(photos.map(p => p.path)), 'fotos', {});
    S.cache.photos = photos; S.cache.urls = urls;
    body = lastCheckinHTML(c, mets) + progressHTML(c, logs, mets, true, photos, urls) + ckChatShellHTML(c);
  }
  if (tab === 'chat'){
    const msgs = await api.messages(c.id);
    api.markRead(c.id, S.me.id).then(() => { S.unread[c.id] = 0; updateBadges(); }).catch(() => {});
    body = chatHTML(msgs, c.id);
  }
  if (tab === 'pay'){
    const [b, pays] = await Promise.all([soft(api.billing(c.id), 'estado de pago', null), soft(api.payments(c.id), 'historial de pagos', [])]);
    S.cache.billing = b; body = coachPayHTML(c, b, pays);
  }
  if (tab === 'info') body = intakeCoachCardHTML(c, await soft(api.intake(c.id), 'formulario', null)) + clientInfoHTML(c, (await welcomeText()).mode);
  if (tab === 'program') body = programHTML(c, bl);
  return shell(c.full_name || c.email, `
    ${missHTML(miss)}
    <div class="seg" style="margin-bottom:12px">${tabs.map(([k,l]) => `<button class="${tab === k ? 'on' : ''}" data-act="ctab" data-v="${k}">${l}${k === 'chat' ? ` <span class="cnt hidden" data-badge="${esc(c.id)}"></span>` : ''}</button>`).join('')}</div>
    ${body}`, {backBtn: true, sub: c.status === 'pending' ? 'Pendiente de activar' : (svcOf(c.id) === 'full' ? '' : svcLabel(c.id) + ' · ') + (c.goal || 'Cliente')});
};
/* Lo que el cliente ha marcado que come cada día (últimos 7 días con datos) */
function mealPicksCoachHTML(c, rows){
  const n = firstName(c.full_name) || 'El cliente';
  const mealKeys = r => Object.keys(r.picks || {}).filter(k => !k.startsWith('_') || k === '_skipped' || k === '_extras');
  const days = rows.filter(r => mealKeys(r).length);
  const last7 = days.filter(r => r.day >= isoDaysAgo(6)).length;
  // Hábitos de los últimos 7 días (meta flexible: 5 de 7 por hábito)
  const habRows = rows.filter(r => r.day >= isoDaysAgo(6) && r.picks?._habits);
  const habHTML = `<div class="sec-title">Hábitos<span class="r muted">últimos 7 días · meta ${HAB_GOAL} de 7</span></div>
    <div class="card stack" style="margin-bottom:14px">${habRows.length ? HABITS.map(hb => {
      const cnt = habRows.filter(r => r.picks._habits[hb.k] === 1).length;
      return `<div class="row between small"><span>${esc(hb.l)}</span><b class="${cnt >= HAB_GOAL ? 'down' : ''}">${cnt} de 7${cnt >= HAB_GOAL ? ' ✓' : ''}</b></div>`;
    }).join('') : `<div class="small muted">${esc(n)} todavía no ha marcado hábitos. Los tiene en su pantalla Hoy, en un toque.</div>`}</div>`;
  if (!days.length) return habHTML + `<div class="sec-title">Lo que ha comido</div><div class="card small muted" style="margin-bottom:14px">${esc(n)} todavía no ha marcado ninguna comida. En su pantalla de Dieta puede tocar la opción que come cada día.</div>`;
  return habHTML + `<div class="sec-title">Lo que ha comido<span class="r muted">${last7} de 7 días marcados</span></div>
    <div class="card stack" style="margin-bottom:14px">${days.slice(0, 7).map(r => `<div>
      <b class="small">${esc(cap(fmtDate(r.day, {weekday:'long', day:'numeric', month:'short'})))}</b>
      ${Object.entries(r.picks).filter(([mi]) => !mi.startsWith('_')).sort((a, b) => +a[0] - +b[0]).map(([mi, v]) => `<div class="small"><span class="muted">${esc(v.meal || 'Comida ' + (+mi + 1))}:</span> ${esc(v.opt || 'Opción ' + ((v.o ?? v) + 1))}${v.sw ? ' <span class="badge gold">cambió un alimento</span>' : ''}</div>`).join('')}
      ${Object.values(r.picks._skipped || {}).map(v => `<div class="small"><span class="badge warn">se saltó ${esc(v.meal || 'una comida')}</span> <span class="muted">repartió ${esc(v.k)} kcal · P ${esc(v.p)} g entre las demás</span></div>`).join('')}
      ${Object.entries(r.picks._extras || {}).flatMap(([mi, items]) => (items || []).map(x => `<div class="small"><span class="badge gold">extra</span> ${esc(x.g)} g de ${esc(x.name)} · ${esc(x.k)} kcal</div>`)).join('')}
    </div>`).join('')}</div>`;
}
function programHTML(c, bill){
  const cur = progAll()[c.id] || '', other = cur && !progNames().includes(cur);
  return `<div class="card stack" id="progBox">
    <p class="small muted" style="margin:0">Elige el programa de ${esc(firstName(c.full_name) || 'este cliente')}. De él dependen el check-in, las fotos y si ve o no la parte de entrenamiento.</p>
    ${progNames().map(p => `<label class="prog"><input type="radio" name="prog" value="${esc(p)}" ${cur === p ? 'checked' : ''}><div><b>${esc(p)}</b><div class="tiny muted">${esc(ruleText(p))}</div></div></label>`).join('')}
    <label class="prog"><input type="radio" name="prog" value="__other" ${other ? 'checked' : ''}><div class="grow"><b>Otro</b><input class="in" name="other" placeholder="Nombre del programa" value="${esc(other ? cur : '')}" style="margin-top:6px"></div></label>
    ${!cur && bill?.plan_name ? `<p class="tiny muted" style="margin:0">Sin programa elegido, ahora se usa el nombre de su plan de pago: <b>${esc(bill.plan_name)}</b> (${esc(ruleText(bill.plan_name))}).</p>` : ''}
    <div class="grid2"><button class="btn light" data-act="progClear" ${cur ? '' : 'disabled'}>Quitar</button><button class="btn" data-act="progSave">${icon('check')} Guardar programa</button></div>
  </div>
  <button class="btn ghost block" data-act="progEdit" style="margin-top:8px">${icon('edit')} Editar o añadir programas</button>
  <p class="tiny muted" style="margin:8px 2px 0">Si con este cliente quieres otra frecuencia de check-in o cambiar lo de solo nutrición, hazlo en su Ficha: lo que pongas allí manda sobre el programa.</p>`;
}
/* Editor del catálogo de programas (coach) */
VIEWS.programs = async () => {
  await refreshSettings();
  if (!S.draft?._progs) S.draft = {_progs: true, list: progCatalog().map(x => ({name: x.name, training: x.training !== false && x.training !== 'false', every: String(x.every || 1), photos: String(x.photos || 2), _old: x.name}))};
  const used = progAll(), count = n => n ? Object.values(used).filter(v => v === n).length : 0;
  const sel = (path, val, opts) => `<select class="in" data-path="${path}">${opts.map(([v, l]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const wk = n => n === 1 ? 'Cada semana' : `Cada ${n} semanas`;
  return shell('Programas', `
    <p class="small muted" style="margin:0 2px 12px">De cada programa dependen el check-in, las fotos y si el cliente ve la parte de entrenamiento. Los cambios se aplican a todos los clientes que lo tengan.</p>
    <div class="stack">${S.draft.list.map((x, i) => `<div class="card stack">
      <label class="f">Nombre<input class="in" data-path="list.${i}.name" value="${esc(x.name)}" placeholder="Program ..." maxlength="60"></label>
      <label class="f">Incluye${sel(`list.${i}.training`, x.training, [[false, 'Solo nutrición'], [true, 'Nutrición y entrenamiento']])}</label>
      <div class="grid2">
        <label class="f">Check-in${sel(`list.${i}.every`, x.every, [1, 2, 3, 4].map(n => [n, wk(n)]))}</label>
        <label class="f">Fotos${sel(`list.${i}.photos`, x.photos, [1, 2, 3, 4, 6, 8].map(n => [n, wk(n)]))}</label>
      </div>
      <div class="row between"><span class="tiny muted">${count(x._old) ? `${count(x._old)} cliente${count(x._old) === 1 ? '' : 's'} con este programa` : 'Ningún cliente lo tiene'}</span>
        <button class="btn ghost sm" data-act="progDel" data-i="${i}">${icon('trash')} Quitar</button></div>
    </div>`).join('')}</div>
    <button class="btn light block" data-act="progAdd" style="margin-top:12px">${icon('plus')} Añadir programa</button>
    <button class="btn gold block" data-act="progCatSave" style="margin-top:10px">${icon('check')} Guardar programas</button>
  `, {backBtn: true, sub: 'Tus programas'});
};
VIEWS.programs.mount = () => bindDraft();
/* Papelera de fotos: solo coach. Restaurar devuelve la foto a su sitio exacto
   (misma fila, fecha, pose, notas y archivo); borrar para siempre sí elimina. */
VIEWS.photoTrash = async () => {
  if (S.me.role !== 'coach') return shell('Papelera', empty('Solo para el coach', ''), {backBtn: true});
  await api.purgeExpiredTrash().catch(e => console.warn('papelera', e));
  const [rows, clients] = await Promise.all([api.trashPhotos().catch(() => []), api.clients().catch(() => [])]);
  const nameOf = id => clients.find(c => c.id === id)?.full_name || 'Cliente';
  const urls = await api.fileUrls(rows.map(r => r.path)).catch(() => ({}));
  S.cache.trash = rows;
  return shell('Papelera de fotos', `
    <p class="small muted" style="margin:0 2px 12px">Las fotos borradas se quedan aquí 30 días. Tu cliente no las ve. Pasado ese plazo se borran para siempre.</p>
    ${rows.length ? `<div class="list">${rows.map(r => { const left = photoTrashDaysLeft(r); return `<div class="card item">
      ${urls[r.path] ? `<img src="${esc(urls[r.path])}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:10px;flex:none">` : '<span class="mini">' + icon('camera') + '</span>'}
      <div class="grow"><b>${esc(nameOf(r.client_id))}</b>
        <div class="small muted">${esc(cap(r.pose))} · foto del ${esc(fmtDate(r.date, {day:'numeric', month:'short', year:'numeric'}))}</div>
        <div class="small ${left <= 3 ? 'bad' : 'muted'}">${left === 0 ? 'Se borra hoy' : `Quedan ${left} día${left === 1 ? '' : 's'}`}</div></div>
      <div class="stack" style="gap:6px;flex:none">
        <button class="btn sm gold" data-act="trashRestore" data-id="${esc(r.id)}">Restaurar</button>
        <button class="btn sm danger" data-act="trashPurge" data-id="${esc(r.id)}">Borrar para siempre</button>
      </div></div>`; }).join('')}</div>`
    : empty('Papelera vacía', 'Cuando borres una foto de progreso, se quedará aquí 30 días por si fue un error.')}`,
    {backBtn: true, sub: 'Fotos borradas', tabs: coachTabs('coachProfile')});
};
function lastCheckinHTML(c, mets){
  const ck = [...mets].reverse().find(isCheckin); if (!ck) return '';
  const prev = [...mets].reverse().find(m => m.date < ck.date && m.weight_kg != null);
  const dw = ck.weight_kg != null && prev ? num(ck.weight_kg) - num(prev.weight_kg) : null;
  const sc = [['Sueño', ck.sleep], ['Estrés', ck.stress], ['Energía', ck.energy]].filter(x => x[1] != null).map(([l, v]) => `${l} ${v}/${ckScaleMax(ck)}`).join(' · ');
  const w = checkinWindow(c.id), due = ck.date < w.start, pinned = ckPinned(ckPendingAll()[c.id], ck.date);
  return `<div class="sec-title">Última revisión</div><div class="card stack">
    <div class="row between"><b>${esc(cap(fmtDate(ck.date, {weekday:'long', day:'numeric', month:'long'})))}</b><span>${pinned ? '<span class="ck-tag">📌 Te falta terminarla</span>' : ''}<span class="ck-tag ${due ? '' : 'ok'}">${due ? 'Toca nueva' : 'Al día'}</span></span></div>
    <div class="small">${[ck.weight_kg != null && `Peso ${fmtNum(num(ck.weight_kg))} kg${dw != null ? ` (${dw === 0 ? '±0' : sign(dw)})` : ''}`, ck.waist_cm != null && `Cintura ${fmtNum(num(ck.waist_cm))} cm`, ck.hip_cm != null && `Cadera ${fmtNum(num(ck.hip_cm))} cm`].filter(Boolean).join(' · ')}</div>
    ${sc ? `<div class="small muted">${esc(sc)}</div>` : ''}
    ${clientNoteHTML(ck.notes, c.lang, 'exnote')}
    <div class="row wrap" style="gap:8px"><button class="btn gold grow" data-act="replyCheckin">${icon('chat')} Responder con el ajuste</button>
    <button class="btn light" data-act="ckPendingToggle" data-id="${esc(c.id)}" data-mark="${esc(ck.date)}" data-on="${pinned ? 1 : 0}">${pinned ? 'Quitar pendiente' : '📌 Dejar pendiente'}</button></div>
    <p class="tiny muted" style="margin:0">Si la miras y le contestas pero te falta algo para terminarla, déjala pendiente: seguirá en «Revisiones pendientes» aunque ya le hayas escrito.</p>
  </div>`;
}
function summaryHTML(c, plans, nuts, logs, mets){
  const ws = mets.filter(m => m.weight_kg != null);
  const cur = ws.at(-1), first = ws[0];
  const diff = cur && first && cur !== first ? cur.weight_kg - first.weight_kg : null;
  const n28 = logs.filter(l => daysAgo(l.date) <= 28).length;
  const activePlan = plans.find(p => p.active), activeNut = nuts.find(n => n.active), tr = trainingFor(c.id);
  return `${c.avatar_path && AV[c.avatar_path] ? `<div class="card item" style="margin-bottom:12px">${avatarHTML(c, 'xl')}<div><h2 style="margin:0">${esc(c.full_name)}</h2>${c.goal ? `<div class="small muted">${esc(c.goal)}</div>` : ''}</div></div>` : ''}
    ${lastCheckinHTML(c, mets)}
    ${c.status === 'pending' ? `<div class="card cream row between"><div><b>Cuenta pendiente</b><div class="small muted">Actívala para que pueda usar la app.</div></div><button class="btn gold sm" data-act="activate" data-id="${esc(c.id)}">Activar</button></div>` : ''}
    <div class="stats" style="margin-top:${c.status === 'pending' ? 12 : 0}px">
      <div class="stat"><small>Peso actual</small><b>${cur ? fmtNum(cur.weight_kg) : '-'}</b>${cur ? '<i>kg</i>' : ''}${diff != null ? `<i class="${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff === 0 ? '±0' : sign(diff)} kg</i>` : ''}</div>
      ${tr ? `<div class="stat"><small>Entrenos 4 sem.</small><b>${n28}</b></div>
      ${['train', 'pullups'].includes(svcOf(c.id)) ? `<div class="stat"><small>Servicio</small><b style="font-size:16px">${svcLabel(c.id)}</b></div>` : `<div class="stat"><small>Último entreno</small><b style="font-size:16px">${relDate(logs[0]?.date)}</b></div>`}` : `<div class="stat"><small>Último check-in</small><b style="font-size:16px">${relDate([...mets].reverse().find(isCheckin)?.date)}</b></div>
      <div class="stat"><small>Servicio</small><b style="font-size:16px">Solo nutrición</b></div>`}
    </div>
    <div class="sec-title">Peso</div>
    <div class="card">${lineChart(ws.map(m => ({x: m.date, y: num(m.weight_kg)})), {unit: 'kg'})}</div>
    <div class="sec-title">Planes activos</div>
    <div class="list">
      ${tr ? `<div class="card tap item" data-act="ctab" data-v="train"><span class="mini ic-train">${icon('dumbbell')}</span><div class="grow"><b>${activePlan ? esc(activePlan.name) : 'Sin plan de entreno'}</b><div class="small muted">${activePlan ? `${activePlan.days.length} días, actualizado ${relDate((activePlan.updated_at || activePlan.created_at || '').slice(0,10))}` : 'Toca para crear uno'}</div></div><span class="chev">›</span></div>` : ''}
      <div class="card tap item" data-act="ctab" data-v="food"><span class="mini ic-food">${icon('food')}</span><div class="grow"><b>${activeNut ? esc(activeNut.name) : 'Sin plan de alimentación'}</b><div class="small muted">${activeNut ? `${activeNut.kcal || '-'} kcal, ${activeNut.meals.length} comidas` : 'Toca para crear uno'}</div></div><span class="chev">›</span></div>
    </div>
    ${tr ? `<div class="sec-title">Últimos entrenos</div>
    ${logsListHTML(logs.slice(0, 5), false, c.lang)}` : ''}
    ${c.notes ? `<div class="sec-title">Tus notas</div><div class="card cream prose">${esc(c.notes)}</div>` : ''}`;
}
function plansListHTML(c, plans, kind){
  const isPlan = kind === 'plan';
  const label = isPlan ? 'plan de entreno' : 'plan de alimentación';
  const newBtn = `<button class="btn gold" data-act="${isPlan ? 'newPlan' : 'newNut'}">${icon('plus')} Nuevo ${label}</button>`;
  if (!plans.length) return empty(`Sin ${label}`, `Crea el primero para ${firstName(c.full_name)}.`, newBtn);
  return `<div class="list">${plans.map(p => `
    <div class="card">
      <div class="row between"><div class="grow"><h3>${esc(p.name)}</h3>
        <div class="small muted">${isPlan ? `${p.days.some(isTb) ? 'Tabata, ' : ''}${p.days.length} ${p.days.length === 1 ? 'día' : 'días'}, ${p.days.reduce((a,d) => a + d.exercises.length, 0)} ${planIsTb(p) ? 'bloques' : 'ejercicios'}` : `${p.kcal || '-'} kcal, ${p.meals.length} comidas`}. Actualizado ${relDate((p.updated_at || p.created_at || '').slice(0,10))}</div></div>
        ${p.active ? '<span class="badge ok">Activo</span>' : '<span class="badge">Archivado</span>'}</div>
      <div class="row wrap" style="margin-top:10px">
        <button class="btn sm" data-act="${isPlan ? 'editPlan' : 'editNut'}" data-id="${esc(p.id)}">${icon('edit')} Editar</button>
        <button class="btn sm light" data-act="${isPlan ? 'reviewPlan' : 'reviewNut'}" data-id="${esc(p.id)}">${icon('check')} Revisar</button>
        <button class="btn sm light" data-act="dupPlan" data-kind="${kind}" data-id="${esc(p.id)}">${icon('copy')} Duplicar</button>
        ${p.active ? '' : `<button class="btn sm light" data-act="activatePlan" data-kind="${kind}" data-id="${esc(p.id)}">Activar</button>`}
        <button class="mini bad" data-act="delPlan" data-kind="${kind}" data-id="${esc(p.id)}" aria-label="Borrar">${icon('trash')}</button>
      </div>
    </div>`).join('')}</div><div style="margin-top:12px">${newBtn}</div>
    <p class="small muted" style="margin-top:8px">El cliente solo ve el plan activo. Al activar uno, el anterior pasa a archivado.</p>`;
}
function clientInfoHTML(c, wmode = 'always'){
  return `<form class="stack" id="fInfo">
    <label class="f">Nombre y apellidos<input class="in" name="full_name" value="${esc(c.full_name)}"></label>
    <div class="grid2"><label class="f">Teléfono<input class="in" name="phone" type="tel" value="${esc(c.phone)}"></label>
    <label class="f">Estado<select class="in" name="status">${[['pending','Pendiente'],['active','Activo'],['paused','En pausa']].map(([v,l]) => `<option value="${v}" ${c.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="grid2"><label class="f">Fecha de nacimiento<input class="in" name="birth_date" type="date" value="${esc(c.birth_date)}"></label>
    <label class="f">Altura (cm)<input class="in" name="height_cm" inputmode="decimal" value="${esc(c.height_cm)}"></label></div>
    <p class="tiny muted" style="margin:-4px 0 0">${c.birth_date ? 'Con esta fecha le llega la felicitación automática de cumpleaños (se configura en tu Perfil).' : 'Sin fecha de nacimiento no le llega la felicitación automática de cumpleaños.'}</p>
    <label class="f">Objetivo<input class="in" name="goal" value="${esc(c.goal)}"></label>
    <label class="f">Idioma de su app${langSelectHTML(c.lang)}</label>
    <p class="tiny muted" style="margin:-4px 0 0">Tú lo sigues viendo todo en español. Él ve la app, sus planes y tus mensajes en su idioma, y sus mensajes te llegan traducidos al español.</p>
    <label class="f">Servicio<select class="in" name="svc">${(() => { const cur = svcAll()[c.id] || ((blockAll()[c.id] || {}).pull ? 'pullups' : 'auto'), auto = ruleOf(c.id)?.training === false ? 'solo nutrición' : 'nutrición y entrenamiento';
      return [['auto', `Según su plan (${auto})`], ['nutri', 'Solo nutrición'], ['full', 'Nutrición y entrenamiento'], ['train', 'Solo entrenamiento'], ['pullups', 'Entrenamiento específico de dominadas']].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join(''); })()}</select></label>
    <p class="tiny muted" style="margin:-4px 0 0">Con "Solo nutrición" el cliente no ve nada de entrenamiento: ni la pestaña Entreno, ni entrenos en Hoy, Progreso o el check-in. Con "Solo entrenamiento" queda marcado como cliente de entreno (carrera y planes específicos); de momento sigue viendo Dieta y el check-in de siempre, eso se ajusta en el siguiente paso. Con "Entrenamiento específico de dominadas" le sale el cuaderno de dominadas en su Entreno para apuntar series, repeticiones, lastre o ayuda y RIR cada día; solo le sale a quien tenga este servicio asignado, y tú lo ves en su pestaña Entreno semana a semana del bloque. Si le cambias el servicio, sus apuntes quedan guardados y vuelven al asignárselo otra vez.</p>
    <label class="f">Check-in<select class="in" name="ck_every">${(() => { const f = ckFreqAll()[c.id], cur = f?.every != null ? String(+f.every > 1 ? +f.every : 1) : 'auto', r = ruleOf(c.id), dn = DOW[checkinDow(c.id)];
      return [['auto', `Según su plan (${r?.every > 1 ? `cada ${r.every} semanas` : 'cada semana'}${r?.photos ? `, fotos cada ${r.photos} semanas` : ''})`], ['1', `Cada semana (los ${dn})`], ['2', `Cada 2 semanas (los ${dn})`], ['4', `Cada 4 semanas (los ${dn})`]].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join(''); })()}</select></label>
    <label class="f">Día de revisión<select class="in" name="ck_day">${(() => { const f = ckFreqAll()[c.id], cur = f?.day != null ? String(f.day) : 'auto';
      return [['auto', `El general (los ${DOW[checkinDow()]})`], ...[1,2,3,4,5,6,0].map(d => [String(d), cap(DOW[d])])].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join(''); })()}</select></label>
    <p class="tiny muted" style="margin:-4px 0 0">Ese día, al abrir la app, verá en Hoy que le toca hacer el check-in. Si lo dejas en «El general», usa el día de tu Perfil.</p>
    <div class="grid2"><label class="f">Fecha de inicio<input class="in" name="block_start" type="date" value="${esc(blockOf(c.id)?.start || '')}"></label>
    <label class="f">Duración del bloque<select class="in" name="block_weeks">${(() => { const b0 = blockOf(c.id), cur = b0?.monthly ? 'monthly' : (b0?.weeks || 0);
      return [[0, 'Sin bloque'], ['monthly', 'Mes a mes (cuota mensual)'], [4, '4 semanas (1 mes)'], [12, '12 semanas (3 meses)'], [24, '24 semanas (6 meses)']].map(([v, l]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`).join(''); })()}</select></label></div>
    <p class="tiny muted" style="margin:-4px 0 0">Esa fecha es la semana 0, la de las medidas iniciales: el check-in de semana 1 llega a los 7 días. Con «Mes a mes» no hay fin de bloque ni aviso de renovación: solo cuenta las semanas que lleva contigo. Si renueva y cambias la fecha, el tiempo total desde que empezó contigo se conserva. Borra la fecha para quitarlo.</p>
    <div class="f"><span>Intolerancias</span><div class="row wrap" style="gap:14px;margin-top:4px">${Object.entries(RESTR).map(([k, R]) => `<label class="row" style="gap:6px;font-weight:600"><input type="checkbox" name="rs_${k}" ${(restrAll()[c.id] || {})[k] ? 'checked' : ''}> ${esc(R.l)}</label>`).join('')}</div>
      <p class="tiny muted" style="margin:4px 0 0">Al cambiar alimentos (tú en el editor o el cliente en su dieta) solo salen opciones aptas, y en su plan se avisa de lo que lleva gluten o lactosa.</p></div>
    ${compSectionHTML(c)}
    <label class="f">Notas privadas (el cliente no las ve)<textarea class="in" name="notes">${esc(c.notes)}</textarea></label>
    <div class="small muted">Email: ${esc(c.email || '-')}. ${c.consent_at ? `Consentimiento aceptado el ${fmtDate(c.consent_at.slice(0,10), {day:'numeric', month:'long', year:'numeric'})}.` : 'Sin consentimiento registrado.'}</div>
    <button class="btn block" type="submit">Guardar ficha</button></form>
    <div class="card row between" style="margin-top:14px;gap:12px"><div class="grow"><b>Mensaje de bienvenida</b><div class="small muted">${c.welcomed_at ? `Lo vio el ${esc(fmtDate(c.welcomed_at.slice(0,10), {day:'numeric', month:'long', year:'numeric'}))}. No vuelve a salir.` : c.created_at && c.created_at <= WELCOME_EXISTING_BEFORE ? 'Cliente existente: no se le mostrará la intro ni la bienvenida.' : 'Lo verá una sola vez, la primera vez que entre con la cuenta activada.'}</div></div></div>`;
}
VIEWS.client.mount = () => {
  const f = $('#fInfo');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f)); fd.height_cm = num(fd.height_cm);
    if (!validBirthDate(fd.birth_date)) return toast('Revisa la fecha de nacimiento: no puede ser futura ni de hace más de 110 años.', 4000);
    const ck = fd.ck_every, ckDay = fd.ck_day, svc = fd.svc; delete fd.ck_every; delete fd.ck_day; delete fd.svc;
    const prevBlock = blockOf(S.p.id);
    const block = /^\d{4}-\d{2}-\d{2}$/.test(fd.block_start || '')
      ? {start: fd.block_start,
         ...(fd.block_weeks === 'monthly' ? {monthly: true, weeks: 0} : {weeks: [4, 12, 24].includes(+fd.block_weeks) ? +fd.block_weeks : 0}),
         since: prevBlock && prevBlock.since < fd.block_start ? prevBlock.since : fd.block_start}
      : null;
    delete fd.block_start; delete fd.block_weeks;
    const rsNew = {}; Object.keys(RESTR).forEach(k => { if (fd['rs_' + k]) rsNew[k] = true; delete fd['rs_' + k]; });
    const fdAll = new FormData(f), cNames = fdAll.getAll('comp_name'), cDates = fdAll.getAll('comp_date'),
      cPlaces = fdAll.getAll('comp_place'), cTapers = fdAll.getAll('comp_taper');
    const comps = cDates.map((date, i) => ({name: (cNames[i] || '').trim(), date: date || '', taper: +cTapers[i] || 10, place: (cPlaces[i] || '').trim()}))
      .filter(x => x.date).sort((a, b) => a.date < b.date ? -1 : 1);
    delete fd.comp_name; delete fd.comp_date; delete fd.comp_taper; delete fd.comp_place;
    try {
      await api.updateProfile(S.p.id, fd, true);
      if (svc !== (svcAll()[S.p.id] || 'auto')){
        await refreshSettings(); const sa = svcAll();
        if (svc === 'auto') delete sa[S.p.id]; else sa[S.p.id] = svc;
        await api.saveSetting('client_service', JSON.stringify(sa)); await refreshSettings();
      }
      const f0 = ckFreqAll()[S.p.id], cur = f0?.every != null ? String(+f0.every > 1 ? +f0.every : 1) : 'auto',
        curDay = f0?.day != null ? String(f0.day) : 'auto';
      if (ck !== cur || ckDay !== curDay){
        await refreshSettings(); const all = ckFreqAll(), entry = ckEntry(all[S.p.id], ck, ckDay);
        if (entry) all[S.p.id] = entry; else delete all[S.p.id];
        await api.saveSetting('checkin_freq', JSON.stringify(all)); await refreshSettings();
      }
      if (JSON.stringify(rsNew) !== JSON.stringify(restrAll()[S.p.id] || {})){
        await refreshSettings(); const all = restrAll();
        if (Object.keys(rsNew).length) all[S.p.id] = rsNew; else delete all[S.p.id];
        await api.saveSetting('diet_restrict', JSON.stringify(all)); await refreshSettings();
      }
      if (JSON.stringify(block) !== JSON.stringify(blockAll()[S.p.id] || null)){
        await refreshSettings(); const all = blockAll();
        if (block) all[S.p.id] = block; else delete all[S.p.id];
        await api.saveSetting('client_start', JSON.stringify(all)); await refreshSettings();
      }
      if (JSON.stringify(comps) !== JSON.stringify(compList(S.p.id))){
        await refreshSettings(); const all = compAll();
        if (comps.length) all[S.p.id] = comps; else delete all[S.p.id];
        await api.saveSetting('competitions', JSON.stringify(all)); await refreshSettings();
      }
      toast('Ficha guardada'); render();
    } catch(err){ toast(err.message); }
  };
  mountProgress();
  if (S.p.tab === 'chat') mountChat(S.p.id);
  if (S.p.tab === 'progress' && S.p.chat) openCkChat(S.p.id);
  if (S.p.tab === 'pay') mountCoachPay(S.p.id);
  if (S.p.tab === 'health') mountHealthLive(S.p.id, true);
};

/* ---------- Importar plan desde PDF: reglas de lectura ---------- */
function parsePlanLines(lines, fileName = ''){
  const SPEC = /(\d{1,2})\s*[x×]\s*(\d{1,3}(?:\s*-\s*\d{1,3}|\+\d{1,3})?)(\s*(?:s|seg|segundos)\b|\s*["”″]|\s*min\b)?(\s+por\s+(?:pierna|brazo|lado))?/gi;
  const URL_RE = /https?:\/\/\S+/gi;
  const cap1 = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const sentence = s => cap1(String(s).toLowerCase()).replace(/\s([a-e])$/, m => m.toUpperCase());
  const clean = s => String(s || '').replace(/\bV[ií]deo(\s*\d)?\b/gi, '').replace(URL_RE, '').replace(/\s*\|\s*/g, ' ').replace(/^[\s:,.+·|-]+|[\s:,+·|-]+$/g, '').replace(/\s{2,}/g, ' ').trim();
  const out = {name: '', notes: [], days: [], skipped: []};
  let day = null, mode = 'intro', section = '', pending = null, rest = '', lastEx = null;
  // Apartados que no son el entreno (progresión, pautas, objetivos…): se guardan como indicaciones con sus tablas
  const extra = []; let ext = null, cols = null, cols0names = [];
  // Tablas: cada fila es {cells}; una línea cuya primera columna va vacía es la continuación de la fila anterior (celdas de varias líneas)
  const extLine = (t, xs) => { if (!ext || /^jpr coach\b/i.test(t) || /^(p[aá]g(ina)?\.?\s*)?\d+(\s*(de|\/)\s*\d+)?$/i.test(t)) return;
    if (/^([●•▪]|\d{1,2}[.)])\s*\|/.test(t)){ t = t.replace(/^[●•▪]\s*\|\s*/, '- ').replace(/^(\d{1,2}[.)])\s*\|\s*/, '$1 ').replace(/\s*\|\s*/g, ' '); xs = null; }
    const cells = t.split(/\s*\|\s*/).map(cellTxt), prev = ext.rows.at(-1);
    if (prev && prev.cells && ext.cols && xs && xs.length === cells.length && !(cells.length === 1 && cells[0].length > 60 && xs[0] <= ext.cols[0] + 6)){
      const row = Array(ext.cols.length).fill('');
      cells.forEach((c, i) => { let j = 0; ext.cols.forEach((cx, k) => { if (xs[i] >= cx - 8) j = k; }); row[j] = (row[j] ? row[j] + ' ' : '') + c; });
      if (!row[0]) row.forEach((c, j) => { if (c) prev.cells[j] = (prev.cells[j] ? prev.cells[j] + ' ' : '') + c; });
      else ext.rows.push({cells: row});
      return;
    }
    if (cells.length > 1){ ext.cols = xs && xs.length === cells.length ? xs : null; ext.rows.push({cells}); return; }
    ext.cols = null;
    if (/^[●•▪-]\s*/.test(t)) ext.rows.push('- ' + t.replace(/^[●•▪-]\s*/, ''));
    else if (/^\d{1,2}[.)]\s/.test(t)) ext.rows.push(t);
    else if (ext.rows.length && typeof ext.rows.at(-1) === 'string' && (/^[a-záéíóúñ(]/.test(t) || (!/^- /.test(ext.rows.at(-1)) && !/[.:!?]$/.test(ext.rows.at(-1)) && ext.lastLen >= 85))) ext.rows[ext.rows.length - 1] += ' ' + t;
    else ext.rows.push(t);
    ext.lastLen = t.length; };
  const dayNote = t => { if (day && t && !day.notes.includes(t)) day.notes.push(t); };
  // Superseries: "Superserie de A + B" (el nombre puede seguir en la línea de abajo) y debajo una línea por ejercicio
  // ("A: vídeo | 1x12-12 1x10-10 | notas"). "1x12-12" es 1 serie de 12 del primero seguida de 12 del segundo; "4x12-Fallo", 12 y al fallo.
  let sup = null, blockRir = '';
  const SS_SPEC = /^\d{1,2}\s*[x×]\s*(\d{1,3}|fallo)\b/i;
  const colX = re => { if (!cols || !cols.names) return 9999; const j = cols.names.findIndex(h => re.test(h)); return j >= 0 ? cols.xs[j] - 8 : 9999; };
  const supTake = (cells, xs, first) => {
    const noteX = colX(/^notas?|observ/i);
    for (let i = 0; i < cells.length; i++){
      const c = cells[i], x = xs[i] ?? 0; if (!c) continue;
      if (SS_SPEC.test(c)) { sup.spec += ' ' + c; continue; }
      if (x >= noteX) { sup.notes.push(c); continue; }
      const lb = c.match(/^([^:]{2,40}):\s*(https?:\/\/\S+)?\s*$/);
      if (lb && !first){ sup.links[sup.labels++] = lb[2] || ''; continue; }
      if (first || (!sup.labels && !sup.spec && /^[a-záéíóúñ(]/.test(c))){ sup.head += ' ' + c; continue; }
      if (i === 0) return false;           // otro ejercicio: se cierra la superserie
      sup.notes.push(c);
    }
    return true;
  };
  const flushSup = () => { if (!sup) return; const sp = sup; sup = null; if (!day) return;
    const names = sp.head.split(/\s+\+\s+/).map(n => cap1(clean(n))).filter(Boolean); if (!names.length) return;
    const per = names.map(() => []);
    for (const m of sp.spec.matchAll(/(\d{1,2})\s*[x×]\s*(\d{1,3}|fallo)(?:\s*-\s*(\d{1,3}|fallo))?(?:\s*-\s*(\d{1,3}|fallo))?/gi)){
      const rs = [m[2], m[3], m[4]].filter(Boolean).map(r => /fallo/i.test(r) ? 'Fallo' : r);
      for (let k = 0; k < +m[1]; k++) names.forEach((_, i) => per[i].push(rs[Math.min(i, rs.length - 1)]));
    }
    const note = cap1(sp.notes.join(' ').replace(/\s{2,}/g, ' ').trim());
    names.forEach((n, i) => { const pr = per[i];
      const ex = {name: n, sets: pr.length ? String(pr.length) : '', reps: pr.length ? (pr.every(r => r === pr[0]) ? pr[0] : pr.join('/')) : '', rest: i === names.length - 1 ? rest : '',
        load: '', rir: blockRir, notes: i === 0 ? note : '', video: sp.links[i] ? [sp.links[i]] : []};
      if (i < names.length - 1) ex.kind = 'super';
      day.exercises.push(ex); lastEx = ex; });
  };
  for (const L of lines){
    const raw = (L.t || '').trim(); if (!raw) continue;
    const links = L.links || [];
    // Título del plan
    if (!out.name && !day && /semanas|bloque/i.test(raw) && raw.length < 90 && !/^[●•\d]/.test(raw)) out.name = clean(raw.replace(/^.*?·\s*/, '')) || '';
    // Encabezado de día
    const dm = raw.replace(/^[◆♦]\s*/, '').match(/^D[IÍ]A\s*(\d+)\s*[·.:\-]*\s*[·.:\-]*\s*(.*)$/i);
    const wd = /^[◆♦]/.test(raw) && raw.replace(/^[◆♦]\s*/, '').match(/^(LUNES|MARTES|MI[EÉ]RCOLES|JUEVES|VIERNES|S[AÁ]BADO|DOMINGO)\b\s*[·.:\-]*\s*(.*)$/i);
    if (dm || wd){
      flushSup(); blockRir = '';
      const rest0 = (dm ? dm[2] : wd[2]).replace(/^[·.:\-\s]+/, '').trim();
      day = {name: dm ? `Día ${dm[1]}${rest0 ? ': ' + sentence(rest0) : ''}` : `${cap1(wd[1].toLowerCase())}${rest0 ? ': ' + sentence(rest0) : ''}`, exercises: [], notes: []};
      out.days.push(day); mode = 'main'; section = ''; pending = null; rest = ''; lastEx = null; cols = null; continue;
    }
    if (/^◆|^♦/.test(raw)){
      flushSup(); if (day) cols = null;
      const h = raw.replace(/^[◆♦]\s*/, '');
      // Dentro de un día solo siguen los apartados del entreno; cualquier otro título cierra los días y va a indicaciones
      if (day && !/CALENTAMIENTO|ACTIVACI|MOVILIDAD|CARDIO|CORE|ABDOMEN|BLOQUE|PRINCIPAL|ACCESORIO|CIRCUITO|FINISHER|SUPERSERIE|BISERIE|^RIR|FUERZA|HIPERTROFIA|EJERCICIOS/i.test(h)){ day = null; mode = 'end'; }
      if (!day){
        mode = /C[OÓ]MO ENTRENAR/i.test(h) ? 'howto' : mode === 'end' ? 'end' : 'intro';
        // El registro semanal para rellenar no sirve en la app (allí lo apuntan en cada entreno)
        ext = {title: sentence(h.replace(/\s*\(.*?\)\s*$/, '')).replace(/^([^:]{1,25}):/, (m0, w) => w.replace(/(^|\s)\S/g, c => c.toUpperCase()) + ':'), rows: [], skip: /SEGUIMIENTO|REGISTRO/i.test(h)};
        if (ext && mode !== 'howto') extra.push(ext); else if (mode === 'howto') ext = null;
        continue;
      }
      if (/CALENTAMIENTO|ACTIVACI|MOVILIDAD/i.test(h)){ mode = 'warm'; continue; }
      section = /CARDIO/i.test(h) ? 'Cardio' : /CORE|ABDOMEN/i.test(h) ? 'Core' : '';
      mode = 'main';
      const rir = h.match(/RIR\s*(\d)\s*(EN TODAS LAS SERIES)?/i); blockRir = rir ? rir[1] : '';
      if (rir){ const t = `RIR ${rir[1]}${rir[2] ? ' en todas las series' : ''}`; dayNote(t); }
      pending = null; continue;
    }
    if (!day){
      if (ext){ extLine((L.tt || raw).trim(), L.ttx); continue; }
      if (mode === 'howto' && /^[●•]/.test(raw)) out.notes.push(raw.replace(/^[●•]\s*/, ''));
      else if (mode === 'howto' && out.notes.length) out.notes[out.notes.length - 1] += ' ' + raw;
      else if (mode === 'intro' && /RIR\s*\d/i.test(raw) && /semana/i.test(raw) && raw.length < 120) out.notes.push(raw);
      continue;
    }
    const dr = raw.match(/^DESCANSOS?[^:]*:\s*(.+)$/i);
    if (dr){ rest = dr[1].replace(/aprox\.?/i, '').replace(/[’]/g, "'").trim(); continue; }
    if (mode === 'warm') continue;
    const shm = raw.match(/^(?:super\s*-?\s*serie|biserie|triserie)s?\b\s*(?:de\s+)?(.+\+.+)$/i);
    if (shm){
      flushSup(); sup = {head: '', spec: '', notes: [], links: [], labels: 0};
      const cells = (L.tt || raw).split(/\s*\|\s*/); cells[0] = cells[0].replace(/^(?:super\s*-?\s*serie|biserie|triserie)s?\b\s*(?:de\s+)?/i, '');
      supTake(cells.slice(0, 1), [0], true); supTake(cells.slice(1), (L.ttx || []).slice(1), false); continue;
    }
    if (sup){ if (supTake((L.tt || raw).split(/\s*\|\s*/), L.ttx || [], false)) continue; flushSup(); }
    // Tabla de ejercicios por columnas ("Ejercicio | Series x reps | Desc. | Notas…"): cada celda va a su sitio y las líneas siguientes completan el ejercicio
    if (L.ttx && /^(ejercicio|orden)\b/i.test(raw)){
      const hc = (L.tt || '').split(/\s*\|\s*/);
      if (hc.length >= 3 && L.ttx.length === hc.length && hc.some(c => /series|reps/i.test(c))){ cols0names = hc; cols = {xs: L.ttx, names: hc, spec: hc.findIndex(c => /series|reps/i.test(c)), rest: hc.findIndex(c => /^desc|descanso|pausa|rest/i.test(c))}; continue; }
    }
    if (cols && L.ttx){
      const cells = (L.tt || '').split(/\s*\|\s*/), row = Array(cols.xs.length).fill('');
      if (cells.length === L.ttx.length) cells.forEach((c, i) => { let j = 0; cols.xs.forEach((cx, k) => { if (L.ttx[i] >= cx - 8) j = k; }); row[j] = (row[j] ? row[j] + ' ' : '') + c; });
      else row[0] = raw;
      SPEC.lastIndex = 0; const sm = cols.spec >= 0 ? [...row[cols.spec].matchAll(SPEC)] : [];
      if (/^(calent|activaci|movilidad)/i.test(row[0])){ cols.skip = true; continue; }
      if (!sm.length && row[0] && !links.length && !/^v[ií]deo\b|:\s*(https?:|$)/i.test(row[0]) && (!lastEx || !lastEx._who)){ cols.pend = {name: row[0], notes: row.slice(1).filter(Boolean)}; continue; }
      if (sm.length){
        cols.skip = false;
        const pn = !clean(row[0]) && cols.pend ? cols.pend : null; cols.pend = null;
        if (pn){ row[0] = pn.name; if (pn.notes.length) row[cols.names.length - 1] = [pn.notes.join(' '), row[cols.names.length - 1]].filter(Boolean).join(' '); }
        const m = sm[0], per = []; sm.forEach(g => { for (let k = 0; k < +g[1]; k++) per.push(g[2].replace(/\s+/g, '')); });
        const tailSpec = row[cols.spec].slice(m.index + m[0].length).replace(/^\s*\+.*$/, '').trim();
        const reps = (per.every(r => r === per[0]) ? per[0] : per.join('/')) + ((m[3] || '').trim() ? ' ' + m[3].trim().replace(/["”″]/, 's').replace(/^seg(undos)?$/, 's') : '') + ((m[4] || '').trim() ? ' ' + m[4].trim() : '') + (tailSpec ? ' ' + tailSpec : '');
        const ex = {_plus: /\+\s*$/.test(row[0]), name: cap1(clean(row[0]).replace(/\s*:$/, '')) || 'Ejercicio', sets: String(per.length), reps: reps.trim(), rest: cols.rest >= 0 ? row[cols.rest] : rest, load: '', rir: blockRir, notes: '', video: [...links], _desc: [], _who: {}, _named: true};
        cols.names.forEach((h, j) => { if (j && j !== cols.spec && j !== cols.rest && row[j]) ex._who[j] = row[j]; });
        day.exercises.push(ex); lastEx = ex; continue;
      }
      if (cols.skip || !lastEx || !lastEx._who) continue;
      if (row[cols.spec]) lastEx.reps = (lastEx.reps + ' ' + row[cols.spec]).trim();
      if (cols.rest >= 0 && row[cols.rest]) lastEx.rest = (lastEx.rest + ' ' + row[cols.rest]).trim();
      if (/^v[ií]deo\b/i.test(row[0]) || links.length){ lastEx.video.push(...links); lastEx._named = false; }
      else if (row[0]){ if (lastEx._named && /^[a-záéíóúñ(]/.test(row[0])){ lastEx.name += (lastEx._plus ? ' + ' : ' ') + row[0].replace(/\s*\+\s*$/, ''); lastEx._plus = /\+\s*$/.test(row[0]); } else { lastEx._named = false; lastEx._desc.push(row[0]); } }
      cols.names.forEach((h, j) => { if (j && j !== cols.spec && j !== cols.rest && row[j]) lastEx._who[j] = ((lastEx._who[j] || '') + ' ' + row[j]).trim(); });
      continue;
    }
    // Solo un enlace: es el vídeo del ejercicio anterior
    if (/^https?:\/\/\S+$/i.test(raw)){ if (lastEx) lastEx.video.push(raw); continue; }
    let cells = raw.split(/\s*\|\s*/);
    if (/^(calent|activaci|movilidad|fase\b)/i.test(cells[0])) continue;
    if (/^(ejercicio|orden)\b/i.test(cells[0]) || (/protocolo|series\/reps|series y repeticiones/i.test(raw) && !SPEC.test(raw))){ SPEC.lastIndex = 0; continue; }
    SPEC.lastIndex = 0;
    let ss = false;
    const om = cells[0].match(/^(\d{1,2})\s*(\(SS\))?$/i);
    if (om){ ss = !!om[2]; cells = cells.slice(1); }
    if (/^opcional$/i.test(cells[0])){ dayNote('Opcional: ' + clean(cells.slice(1).join(' '))); continue; }
    const text = cells.join(' | ');
    const matches = [...text.matchAll(SPEC)];
    const urls = [...links, ...(text.match(URL_RE) || [])].filter((u, i, a) => a.indexOf(u) === i);
    if (!matches.length){
      const t = clean(text);
      if (!t) continue;
      if (lastEx && /^[^:|]{2,40}:\s*https?:\/\//i.test(raw)){ lastEx.video.push(...(raw.match(URL_RE) || [])); continue; }
      if (section && /^\d/.test(t) && t.length <= 90) dayNote(`${section}: ${text.split(/\s*\|\s*/).map(clean).filter(Boolean).join('. ')}`);
      else pending = t;
      continue;
    }
    // Agrupa las series: "2x12 2x10" es un ejercicio; "A 3x12 + B 3x15" son dos
    const exs = []; let pos = 0;
    for (const m of matches){
      let name = clean(text.slice(pos, m.index));
      if (!name && !exs.length && pending){ name = pending; }
      const g = {n: +m[1], r: m[2].replace(/\s+/g, ''), u: (m[3] || '').trim().replace(/["”″]/, 's').replace(/^seg(undos)?$/, 's'), por: (m[4] || '').trim()};
      if (!name && exs.length) exs.at(-1).groups.push(g);
      else exs.push({name, groups: [g], tail: ''});
      pos = m.index + m[0].length;
    }
    pending = null;
    exs.at(-1).tail = text.slice(pos);
    const rir = (text.match(/RIR\s*(\d\+?)/i) || [])[1];
    const kg = (text.match(/(\d+(?:[.,]\d+)?)\s*kg\b/i) || [])[1];
    const made = exs.map((e, i) => {
      let name = e.name || 'Ejercicio';
      let note = '';
      const cm = name.match(/^(.{3,}?),\s+((?:con|sin|en|a|al)\s.+)$/i);
      if (cm){ name = cm[1]; note = cap1(cm[2]); }
      const per = []; e.groups.forEach(g => { for (let k = 0; k < g.n; k++) per.push(g.r); });
      const u = e.groups[0].u, por = e.groups[0].por;
      const same = per.every(r => r === per[0]);
      const reps = (same ? per[0] : per.join('/')) + (u ? ' ' + u : '') + (por ? ' ' + por : '');
      const tail = e.tail.replace(/RIR\s*\d\+?/gi, '').replace(/(\d+(?:[.,]\d+)?)\s*kg\b/i, '').split(/\s*\|\s*/).map(clean).filter(Boolean).map(cap1).join('. ');
      const notes = [note, rir ? `RIR ${rir}` : '', tail, ss ? `Superserie con ${exs.filter((_, j) => j !== i).map(x => x.name.toLowerCase()).join(' y ')}` : ''].filter(Boolean).join('. ');
      return {name: cap1(name.replace(/\s*:$/, '')), sets: String(per.length), reps, rest, load: kg ? kg.replace('.', ',') + ' kg' : '', rir: blockRir, notes, video: []};
    });
    // Enlaces: uno por ejercicio si cuadran; si no, todos al primero
    if (urls.length){ if (urls.length === made.length) made.forEach((x, i) => x.video.push(urls[i])); else made[0].video.push(...urls); }
    day.exercises.push(...made); lastEx = made.at(-1);
  }
  // Ejercicios leídos por columnas: técnica + una nota por columna ("Manuel: …", "Mª Carmen: …")
  out.days.forEach(d => d.exercises.forEach(x => { if (!x._who) return;
    const who = Object.entries(x._who).map(([j, t]) => { const h = cols0names[j] || ''; return /^notas?$|^observaci/i.test(h) || !h ? t : `${h}: ${t}`; });
    x.notes = [x._desc.join(' '), ...who].map(t => t.trim().replace(/[.\s]+$/, '')).filter(Boolean).join('. ');
    delete x._who; delete x._desc; delete x._named; delete x._plus; }));
  flushSup();
  if (!out.days.some(d => d.exercises.length)){
    // Formato libre (p. ej. PDF hecho fuera de la plantilla JPR): días por nombre y ejercicios "Nombre 3x10"
    let fd = null;
    for (const L of lines){
      const raw = (L.t || '').trim(); if (!raw) continue;
      const hd = raw.replace(/^[◆♦#*\s]+/, '').match(/^(?:D[IÍ]A\s*\d+|LUNES|MARTES|MI[EÉ]RCOLES|JUEVES|VIERNES|S[AÁ]BADO|DOMINGO)\b\s*[·.:\-]*\s*(.*)$/i);
      if (hd && raw.length < 80){ fd = {name: cap1(raw.replace(/^[◆♦#*\s]+/, '').toLowerCase()), exercises: [], notes: []}; out.days.push(fd); continue; }
      const m = raw.match(/^(.{3,70}?)\s*[|:\-–]?\s*(\d{1,2})\s*[x×]\s*(\d{1,3}(?:\s*-\s*\d{1,3})?|fallo)\b(.*)$/i);
      if (!m) continue;
      const name = clean(m[1].replace(/^[-•●*\d.)\s]+/, ''));
      if (!name || /^(series|reps|ejercicio|descanso)$/i.test(name)) continue;
      if (!fd){ fd = {name: 'Día 1', exercises: [], notes: []}; out.days.push(fd); }
      const rir = (m[4].match(/RIR\s*(\d)/i) || [])[1] || '';
      fd.exercises.push({name: cap1(name), sets: m[2], reps: /fallo/i.test(m[3]) ? 'Fallo' : m[3].replace(/\s+/g, ''), rest: '', load: '', rir, notes: clean(m[4].replace(/RIR\s*\d/i, '')), video: (L.links || []).join(' ')});
    }
  }
  out.days = out.days.filter(d => d.exercises.length || d.notes.length);
  out.days.forEach(d => d.exercises.forEach(x => { x.video = [...new Set(x.video)].join(' '); }));
  extra.forEach(x => { x.rows = x.rows.map(r => r.cells ? `| ${r.cells.join(' | ')} |` : r); });
  const ex2 = extra.filter(x => x.rows.length && !(x.skip && x.rows.every(r => /^\|/.test(r) || r.length <= 3))).map(x => `## ${x.title}\n${x.rows.map((r, i) => /^\|/.test(r) && i > 0 && !/^\|/.test(x.rows[i - 1]) ? '\n' + r : !/^\|/.test(r) && i > 0 && /^\|/.test(x.rows[i - 1]) ? '\n' + r : r).join('\n')}`);
  out.notes = [out.notes.length ? (ex2.length ? '## Cómo entrenar\n' : '') + out.notes.map(n => ex2.length ? '- ' + n : n).join('\n') : '', ...ex2].filter(Boolean).join('\n\n');
  if (!out.name) out.name = clean(fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')) || 'Plan de entrenamiento';
  return out;
}

function pdfErrMsg(err){
  const m = String((err && (err.name + ' ' + err.message)) || err || '');
  if (/password/i.test(m)) return 'El PDF está protegido con contraseña. Quítasela y vuelve a subirlo.';
  if (/invalidpdf|invalid pdf|missingpdf|no pdf|header/i.test(m)) return 'El archivo no es un PDF válido o está dañado. Vuelve a exportarlo y súbelo otra vez.';
  if (/sin texto|no text/i.test(m)) return 'Este PDF no tiene texto que se pueda leer (parece una foto o escaneo). Súbelo exportado como PDF de texto, no como imagen.';
  if (/worker|import|fetch|network|load/i.test(m)) return 'No se ha podido cargar el lector de PDF. Revisa la conexión y vuelve a intentarlo.';
  return 'No he podido leer este PDF. ' + ((err && err.message) || 'Error desconocido.');
}
async function openPdf(data){
  if (!data || !data.length) throw new Error('El PDF está vacío.');
  const pdfjs = await loadPdfjs();
  return pdfjs.getDocument({data, isEvalSupported: false}).promise;
}
let _pdfjs = null;
async function loadPdfjs(){
  if (!_pdfjs){
    _pdfjs = await import(new URL('vendor/pdf.min.mjs', location.href).href);
    _pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', location.href).href;
  }
  return _pdfjs;
}
// Saca las líneas del PDF (con " | " entre columnas) y los enlaces de cada línea
async function pdfLines(data){
  const doc = await openPdf(data);
  const out = [];
  for (let pn = 1; pn <= doc.numPages; pn++){
    const pg = await doc.getPage(pn);
    const tc = await pg.getTextContent();
    const items = tc.items.filter(it => it.str && it.str.trim()).map(it => ({s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 10}));
    const anns = (await pg.getAnnotations().catch(() => [])).filter(a => a.subtype === 'Link' && a.url).map(a => ({url: a.url, x: a.rect[0], y1: Math.min(a.rect[1], a.rect[3]), y2: Math.max(a.rect[1], a.rect[3])}));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const it of items){
      const r = rows.find(r => Math.abs(r.y - it.y) < Math.max(2.5, it.h * 0.35));
      if (r) r.items.push(it); else rows.push({y: it.y, h: it.h, items: [it]});
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows){
      r.items.sort((a, b) => a.x - b.x);
      // t: columnas separadas solo con huecos grandes (ejercicios); tt: también con huecos medianos (tablas de indicaciones)
      const xs = [];
      const join = (min, keepX) => { let txt = '', end = null;
        for (const it of r.items){
          if (end != null){ const gap = it.x - end; const cut = gap > Math.max(min, it.h * min / 10); txt += cut ? ' | ' : (gap > 0.5 && !/\s$/.test(txt) && !/^\s/.test(it.s) ? ' ' : ''); if (cut && keepX) xs.push(it.x); }
          else if (keepX) xs.push(it.x);
          txt += it.s; end = it.x + it.w;
        }
        return txt.replace(/\s+/g, ' ').trim(); };
      const links = anns.filter(a => r.y >= a.y1 - 3 && r.y <= a.y2 + 3).sort((a, b) => a.x - b.x).map(a => a.url);
      out.push({t: join(14), tt: join(7, true), ttx: xs, links});
    }
  }
  if (!out.length) throw new Error('PDF sin texto');
  return out;
}
async function planFromPdf(data, fileName){
  const imp = parsePlanLines(await pdfLines(data), fileName);
  imp.nDays = imp.days.filter(d => d.exercises.length).length;
  imp.nEx = imp.days.reduce((a, d) => a + d.exercises.length, 0);
  return imp;
}
async function offerImport(imp, cid, src){
  if (!imp.nEx){ toast('No he encontrado ejercicios con series en este PDF. Puedes crear el plan a mano.', 5000); return false; }
  const ok = await confirmBox('He leído el plan del PDF', `Tiene ${imp.nDays} ${imp.nDays === 1 ? 'día' : 'días'} y ${imp.nEx} ejercicios. ¿Quieres revisarlo y crear con él el plan de entreno de la app?`, 'Revisar plan');
  if (ok) go('planEdit', {clientId: cid, imported: imp, src});
  return ok;
}

/* ---------- Importar dieta desde PDF (formato JPR: "◆ COMIDA (ELIGE UNA OPCIÓN)" + tabla Opción | Detalle) ---------- */
// Filas del PDF con la posición de cada trozo de texto (para saber en qué columna cae)
async function pdfRows(data){
  const doc = await openPdf(data);
  const out = [];
  for (let pn = 1; pn <= doc.numPages; pn++){
    const pg = await doc.getPage(pn);
    const tc = await pg.getTextContent();
    const items = tc.items.filter(it => it.str && it.str.trim()).map(it => ({s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: Math.abs(it.transform[3]) || 10}));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const it of items){
      const r = rows.find(r => Math.abs(r.y - it.y) < Math.max(2.5, it.h * 0.35));
      if (r) r.items.push(it); else rows.push({pg: pn, y: it.y, h: it.h, items: [it]});
    }
    rows.sort((a, b) => b.y - a.y).forEach(r => { r.items.sort((a, b) => a.x - b.x); out.push(r); });
  }
  if (!out.length) throw new Error('PDF sin texto');
  return out;
}
// Une trozos de texto de una misma línea (separa con " | " si hay un hueco grande, como pdfLines)
function joinItems(items, cols = false){
  let txt = '', end = null;
  for (const it of items){
    if (end != null){ const gap = it.x - end; txt += cols && gap > Math.max(14, it.h * 1.4) ? ' | ' : (gap > 0.5 && !/\s$/.test(txt) && !/^\s/.test(it.s) ? ' ' : ''); }
    txt += it.s; end = it.x + it.w;
  }
  return txt.replace(/\s+/g, ' ').trim();
}
const rowText = (r, cols = false) => joinItems(r.items, cols);
// Agrupa líneas en bloques: dentro de un bloque las líneas van seguidas; un hueco mayor o un cambio de página empieza otro
function blocksOf(lines){
  const out = [];
  for (const l of lines){
    const last = out.at(-1), prev = last && last.lines.at(-1);
    if (prev && prev.pg === l.pg && prev.y - l.y <= Math.max(l.h, prev.h) * 1.42) last.lines.push(l);
    else out.push({lines: [l]});
  }
  return out;
}
const capFirst = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const NOTE_LABELS = /^(nota|notas|ojo|clave|opcional|suplem\.?|suplementos?|pre|post|intra|libre|importante|consejo|truco|extra)$/i;
const DAY_LABEL = /^(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)$/i;
function dietMealHead(t){
  let s = t.replace(/^◆\s*/, '').replace(/\(\s*elige una opci[oó]n\s*\)/i, '').trim();
  // "(DE 9:30 A 10:00)", "9:30-10:00" o "14:00"
  const tm = s.match(/\(?\s*(?:de\s+)?(\d{1,2}[:.]\d{2})(?:\s*(?:[-–]|\ba\b)\s*(\d{1,2}[:.]\d{2}))?\s*\)?/i);
  const time = tm ? tm[1] + (tm[2] ? '-' + tm[2] : '') : '';
  if (tm) s = s.replace(tm[0], ' ');
  s = s.replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').replace(/[\s,:]+$/, '').trim().toLowerCase();
  return {name: capFirst(s), time};
}
function parseDietRows(rows, fileName = ''){
  const out = {name: '', meals: [], guide: [], nOpt: 0};
  // 1) Partir en secciones por los títulos "◆ ..."
  const secs = []; let cur = {title: '', rows: []};
  for (const r of rows){
    const t = rowText(r);
    if (/^◆/.test(t)){ secs.push(cur); cur = {title: t.replace(/^◆\s*/, '').trim(), raw: t, rows: []}; }
    else cur.rows.push(r);
  }
  secs.push(cur);
  // 2) Cabecera: "JPR Coach · PLAN ..." + subtítulo (nombre) + introducción
  const head = secs.shift();
  const hl = head.rows.filter(r => !/^jpr coach\b/i.test(rowText(r)));
  if (hl.length){
    // "Elena Barbosa · Recomposición corporal · Inicio: ..." o "Ángel Rivera. Menú familiar, ...": sin el nombre del cliente ni la fecha de inicio
    const PERSON = /^[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+){1,3}$/;
    const segs = rowText(hl[0]).split(/\s+·\s+/).map(x => x.trim()).filter(x => x && !/^inicio\b/i.test(x) && !PERSON.test(x))
      .map(x => x.replace(/^[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+){1,3}\.\s+/, ''));
    out.name = capFirst(segs.join(' · ')).slice(0, 90);
    // Si la primera línea es solo el nombre del cliente ("Mariam Mohammedi Acal."), el nombre del plan es la siguiente
    if (hl[1] && PERSON.test(rowText(hl[0]).replace(/\.$/, ''))){ out.name = capFirst(rowText(hl[1]).split(/\.\s/)[0]).slice(0, 90); hl.splice(0, 1); }
  }
  const intro = blocksOf(hl.slice(1)).map(b => b.lines.map(l => rowText(l)).join(' ')).filter(Boolean);
  if (intro.length) out.guide.push(...intro, '');
  // 3) Cada sección: comida (tabla con cabecera "Opción") o pautas
  for (const sec of secs){
    let hi = sec.rows.findIndex(r => /^opci[oó]n$/i.test((r.items[0]?.s || '').trim()));
    if (hi < 0){ const di = sec.rows.findIndex(r => /^d[ií]a$/i.test((r.items[0]?.s || '').trim()));
      if (di >= 0 && sec.rows.slice(di + 1).some(r => DAY_LABEL.test((r.items[0]?.s || '').trim()))) hi = di; }
    if (hi >= 0){ out.meals.push(dietMeal(sec, hi)); continue; }
    if (/progresi[oó]n semanal|per[ií]metros secundarios|registro semanal/i.test(sec.title)) continue;
    const g = dietGuide(sec);
    if (g.length) out.guide.push(...g, '');
  }
  if (!out.meals.some(m => m.options.length)){
    // Formato libre: comidas por nombre (Desayuno, Comida…) y opciones en líneas siguientes
    const MEAL = /^(desayuno|media ma[nñ]ana|almuerzo|comida|merienda|cena|recena|pre[- ]?entreno|post[- ]?entreno|snack)\b\s*[·.:\-]*\s*(.*)$/i;
    let fm = null;
    for (const r of rows){
      const t = rowText(r).replace(/^[◆♦#*\s]+/, '').trim(); if (!t || /^jpr coach\b/i.test(t)) continue;
      const hd = t.match(MEAL);
      if (hd && t.length < 70){ fm = {name: capFirst(hd[1].toLowerCase()), time: '', notes: [], options: []}; out.meals.push(fm); if (hd[2] && hd[2].length > 12) fm.options.push(hd[2]); continue; }
      if (!fm) continue;
      if (/^opci[oó]n\b/i.test(t) && t.length < 30) continue;
      const opt = t.replace(/^(?:[-•●*]|\d{1,2}[.)]|opci[oó]n\s*\d+\s*[:.\-]?)\s*/i, '').trim();
      if (opt.length >= 12) fm.options.push(opt);
    }
    out.meals = out.meals.filter(m => m.options.length);
  }
  out.meals.forEach(m => { out.nOpt += m.options.length; });
  while (out.guide.length && !out.guide.at(-1)) out.guide.pop();
  if (!out.name) out.name = (fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim()) || 'Plan de alimentación';
  return out;
}
function dietMeal(sec, hi){
  const {name, time} = dietMealHead(sec.title);
  const m = {name: name || 'Comida', time, notes: [], options: []};
  const hdr = sec.rows[hi], labX = hdr.items[0].x;
  const det = hdr.items.find(it => /^detalle|^qu[eé] comes/i.test(it.s.trim())) || hdr.items[1];
  const detX = det ? det.x : labX + 60;
  const extra = joinItems(hdr.items.filter(it => it.x >= detX - 3)).replace(/^(detalle|qu[eé] comes)\s*:?\s*/i, '').trim();
  if (extra) m.notes.push(extra);
  // Líneas de la columna Detalle y etiquetas de la columna Opción, por separado
  const lines = [], labels = [];
  for (const r of sec.rows.slice(hi + 1)){
    const L = r.items.filter(it => it.x < detX - 3), D = r.items.filter(it => it.x >= detX - 3);
    if (D.length) lines.push({pg: r.pg, y: r.y, h: r.h, items: D});
    if (L.length) labels.push({pg: r.pg, y: r.y, h: r.h, s: joinItems(L)});
  }
  const blocks = blocksOf(lines);
  for (const lb of labels){
    // La etiqueta va al bloque que la contiene (o al más cercano en su página); si no hay ninguno, crea uno vacío
    let best = null, bd = Infinity;
    blocks.forEach(b => { if (b.lines[0].pg !== lb.pg) return; const top = b.lines[0].y, bot = b.lines.at(-1).y;
      const d = lb.y > top ? lb.y - top : lb.y < bot ? bot - lb.y : 0; if (d < bd){ bd = d; best = b; } });
    if (best && bd <= lb.h * 1.2) best.label = ((best.label || '') + ' ' + lb.s).trim();
    else blocks.push({lines: [], label: lb.s, y: lb.y});
  }
  for (const b of blocks){
    const txt = b.lines.map(l => joinItems(l.items)).join(' ').replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
    const lab = (b.label || '').trim();
    if (!txt && !lab) continue;
    if (/^\d{1,2}$/.test(lab) || (!lab && txt)) m.options.push(txt);
    else if (DAY_LABEL.test(lab)) m.options.push(capFirst(lab.toLowerCase()) + ': ' + txt);
    else if (NOTE_LABELS.test(lab) || lab) m.notes.push(capFirst(lab.replace(/\.$/, '')) + ': ' + txt);
  }
  // Una comida sin opciones numeradas (p. ej. "Postre (opcional)") usa sus filas como opciones
  if (!m.options.length && m.notes.length){ m.options = m.notes.map(n => n.replace(/^[^:]{1,12}:\s*/, '')); m.notes = []; }
  return m;
}
function dietGuide(sec){
  const out = ['## ' + capFirst(sec.title.toLowerCase().replace(/:\s*$/, ''))];
  const rows = sec.rows;
  // ¿Tabla? Una fila con 3 o más columnas cortas hace de cabecera
  const hi = rows.findIndex(r => { const c = rowText(r, true).split(' | '); return c.length >= 3 && c.every(x => x.length <= 32); });
  const pre = hi >= 0 ? rows.slice(0, hi) : rows;
  out.push(...guideText(pre));
  if (hi >= 0){
    const hdr = rows[hi];
    // Columnas: el inicio de cada trozo separado por un hueco grande
    const cols = []; let end = null;
    for (const it of hdr.items){ if (end == null || it.x - end > Math.max(14, it.h * 1.4)) cols.push({x: it.x, t: ''}); end = it.x + it.w; }
    const colOf = x => { let k = 0; cols.forEach((c, i) => { if (x >= c.x - 6) k = i; }); return k; };
    // Texto de cada columna en un bloque: cada línea por separado y luego unidas con espacio
    const cellsOf = b => { const c = cols.map(() => []); b.lines.forEach(l => { const per = cols.map(() => []); l.items.forEach(it => per[colOf(it.x)].push(it)); per.forEach((p, i) => { const t = joinItems(p); if (t) c[i].push(t); }); }); return c.map(x => x.join(' ').replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim()); };
    // La cabecera puede ocupar varias líneas ("Post-entreno /" + "merienda")
    const bl = blocksOf(rows.slice(hi)), tail = [];
    cellsOf(bl.shift()).forEach((t, i) => { cols[i].t = t; });
    for (const b of bl){
      const txt = cellsOf(b);
      // Una línea larga que solo ocupa la primera columna es un párrafo (leyenda) y no una fila
      if (txt.slice(1).every(t => !t) && txt[0].length > 40){ tail.push(...b.lines); continue; }
      if (!txt.some(Boolean) || (txt.slice(1).every(t => !t) && txt[0].length <= 8)) continue;
      const parts = txt.slice(1).map((t, i) => t ? `${cols[i + 1].t}: ${t}` : '').filter(Boolean);
      out.push('- ' + (txt[0] ? txt[0] + (parts.length ? ' · ' : '') : '') + parts.join(' · '));
    }
    if (tail.length) out.push(...guideText(tail));
  }
  return out.length > 1 ? out : [];
}
// Texto de pautas: viñetas "●"/"•"/"1." y párrafos; las líneas que siguen a una viñeta se unen a ella
function guideText(rows){
  const out = [];
  for (const b of blocksOf(rows)){
    let curr = null;
    for (const l of b.lines){
      const t = joinItems(l.items);
      const bm = t.match(/^(?:[●•▪◦\-–]\s*|(\d{1,2})[.)]\s+)(.*)$/);
      if (bm){ if (curr) out.push(curr); curr = '- ' + bm[2]; }
      else if (curr) curr += ' ' + t;
      else curr = t;
    }
    if (curr) out.push(curr.replace(/\s+/g, ' ').trim());
  }
  return out;
}
async function dietFromPdf(data, fileName){
  const d = parseDietRows(await pdfRows(data), fileName);
  return {name: d.name, kcal: '', protein_g: '', carbs_g: '', fat_g: '', water_l: '',
    meals: d.meals.map(m => ({name: m.name, time: m.time, notes: m.notes.join('\n'), options: m.options})),
    guidelines: d.guide.join('\n'), nMeals: d.meals.length, nOpt: d.nOpt};
}
async function offerDietImport(d, cid, src){
  if (!d.nOpt){ toast('No he encontrado comidas con opciones en este PDF. Puedes crear el plan a mano.', 5000); return false; }
  const ok = await confirmBox('He leído la dieta del PDF', `Tiene ${d.nMeals} ${d.nMeals === 1 ? 'comida' : 'comidas'} y ${d.nOpt} opciones. ¿Quieres revisarla y crear con ella el plan de alimentación de la app?`, 'Revisar dieta');
  if (ok) go('nutEdit', {clientId: cid, imported: d, src});
  return ok;
}
/* Plantillas de alimentación del coach (dietas ya montadas para reutilizar) */
const nutTplAll = () => { try { return JSON.parse((S.settings || {}).nut_templates || '[]') || []; } catch(e){ return []; } };
async function nutTplSaveAll(list){ await api.saveSetting('nut_templates', JSON.stringify(list)); await refreshSettings(); }
const nutFields = p => ({name: p.name, kcal: p.kcal ?? '', protein_g: p.protein_g ?? '', carbs_g: p.carbs_g ?? '', fat_g: p.fat_g ?? '', water_l: p.water_l ?? '', guidelines: p.guidelines || '', meals: clone(p.meals || [])});

/* ---------- Editor de plan de entreno ---------- */
const blankEx = () => ({name:'', sets:'3', reps:'10', rir:'', rest:'90 s', load:'', notes:''});
/* Editor de un día Tabata: tiempos por semana y bloques (nombre, cómo se hace y vídeo) */
function tbCfgHTML(d, di){
  const tb = d.tabata, f = (k, l, extra = '') => `<div><div class="lbl">${l}</div><input class="in" inputmode="numeric" data-path="days.${di}.tabata.${k}" value="${esc(tb[k] ?? '')}" ${extra}></div>`;
  const w = tbWeek(cleanDays([d])[0], tb.start || (S.draft?.created_at || today()));
  return `<div class="card cream small tbcfg" style="margin:8px 0">
    <b>Tabata</b>: cada ejercicio es un bloque de rondas de trabajo y descanso. Los tiempos cambian cada semana.
    <div class="grid4" style="grid-template-columns:1fr 1fr 1fr;margin-top:8px">${f('rounds', 'Rondas por bloque')}${f('between', 'Entre bloques (s)')}${f('prep', 'Preparación (s)')}</div>
    ${S.p.tpl ? '' : `<label class="f" style="margin-top:8px">Empieza la semana 1 el<input class="in" type="date" data-path="days.${di}.tabata.start" value="${esc(tb.start || '')}"></label>`}
    <div class="lbl" style="margin-top:10px">Tiempos de cada semana (segundos)</div>
    ${(tb.weeks || []).map((x, k) => `<div class="row" style="gap:6px;align-items:center;margin-top:6px"><span class="small" style="width:72px"><b>Semana ${k + 1}</b></span>
      <input class="in" inputmode="numeric" data-path="days.${di}.tabata.weeks.${k}.work" value="${esc(x.work ?? '')}" placeholder="Trabajo" aria-label="Trabajo">
      <input class="in" inputmode="numeric" data-path="days.${di}.tabata.weeks.${k}.rest" value="${esc(x.rest ?? '')}" placeholder="Descanso" aria-label="Descanso">
      <button class="mini bad" data-act="tbWeekDel" data-d="${di}" data-k="${k}" aria-label="Quitar semana">${icon('x')}</button></div>`).join('')}
    <div class="tiny muted" style="margin-top:4px">Primero el trabajo y después el descanso de cada ronda. La última semana se repite si el plan dura más.</div>
    <div class="row between wrap" style="margin-top:8px;gap:6px"><button class="btn ghost sm" data-act="tbWeekAdd" data-d="${di}">${icon('plus')} Semana</button><button class="btn ghost sm" data-act="tbOff" data-d="${di}">Volver a series y repeticiones</button></div>
    ${S.p.tpl ? '' : `<div class="tiny" style="margin-top:6px">Ahora le toca la semana ${w.i + 1}${w.before ? ' (todavía no ha empezado)' : ''}: ${w.work} s / ${w.rest} s.</div>`}
  </div>`;
}
const tbExHTML = (x, di, xi) => `
          <div class="ex">
            <div class="ex-top"><span class="ex-num">${xi + 1}</span>
              <input class="in grow" list="exlist" data-path="days.${di}.exercises.${xi}.name" value="${esc(x.name)}" placeholder="Ejercicio del bloque ${xi + 1}">
              <button class="mini" data-act="exSwapPlan" data-d="${di}" data-x="${xi}" aria-label="Cambiar ejercicio" title="Cambiar ejercicio" style="width:auto;padding:0 8px;gap:4px;font-weight:700">${icon('swap')} Cambiar</button>
              <button class="mini" data-act="exMove" data-d="${di}" data-x="${xi}" data-dir="-1" aria-label="Subir">${icon('up')}</button>
              <button class="mini bad" data-act="exDel" data-d="${di}" data-x="${xi}" aria-label="Quitar">${icon('x')}</button></div>
            <textarea class="in" rows="2" data-path="days.${di}.exercises.${xi}.notes" placeholder="Cómo se hace (opcional)" style="font-size:14px;padding:9px 10px">${esc(x.notes || '')}</textarea>
            <input class="in" type="url" data-path="days.${di}.exercises.${xi}.video" value="${esc(x.video || '')}" placeholder="${esc((x.name || '').trim() && vidFor(x.name) ? 'Sale el vídeo de tu biblioteca (pega otro enlace para cambiarlo)' : 'Enlace del vídeo (opcional)')}" style="font-size:14px;padding:9px 10px;margin-top:6px">
            ${(x.name || '').trim() && !exVideo(x) ? `<div class="small" style="margin:4px 2px 0;color:#b4532a">Sin vídeo</div>` : ''}
          </div>`;
VIEWS.planEdit = async () => {
  await refreshSettings();
  if (!S.draft){
    if (S.p.tpl && S.p.imported){ const im = S.p.imported; S.draft = {id: null, name: im.name, notes: im.notes || '', days: draftFromImport(im)}; }
    else if (S.p.tpl){ const t = tplAll().find(x => x.id === S.p.tplId); S.draft = t ? clone(t) : S.p.tabata ? {id: null, name: 'Nueva plantilla Tabata', notes: '', days: [{name: 'Tabata', notes: '', tabata: TB_DEFAULT(), exercises: [blankEx()]}]} : {id: null, name: 'Nueva plantilla', notes: '', days: [{name: 'Día A', exercises: [blankEx()]}]}; }
    else if (S.p.fromTpl){ const t = tplAll().find(x => x.id === S.p.fromTpl); S.draft = {id: null, client_id: S.p.clientId, name: t ? t.name : 'Plan de entrenamiento', notes: t?.notes || '', active: true, days: t ? clone(t.days) : [{name: 'Día A', exercises: [blankEx()]}]};
      S.draft.days.forEach(d => { if (d.tabata && !d.tabata.start) d.tabata.start = today(); }); }
    else if (S.p.planId){ const plans = await api.plans(S.p.clientId); S.draft = clone(plans.find(p => p.id === S.p.planId)); }
    else if (S.p.imported){ const im = S.p.imported; S.draft = {id: null, client_id: S.p.clientId, name: im.name, notes: im.notes || '', active: true,
      days: draftFromImport(im)}; }
    else S.draft = {id: null, client_id: S.p.clientId, name: 'Bloque 1', notes: '', active: true, days: [{name: 'Día A', exercises: [blankEx()]}]};
  }
  const p = S.draft;
  const tpls = tplAll();
  return shell(S.p.tpl ? (S.p.tplId ? 'Editar plantilla' : 'Nueva plantilla') : S.p.planId ? 'Editar plan' : 'Nuevo plan', `
    ${S.p.imported ? `<div class="card cream small" style="margin-bottom:14px"><b>Plan leído del PDF${S.p.src ? ` «${esc(S.p.src.replace(/\.pdf$/i, ''))}»` : ''}</b><br>Revisa los ejercicios, las series y las repeticiones antes de guardar. Los calentamientos y la movilidad no se pasan al plan, y el cardio y el core sin series quedan como notas del día. ${S.p.tpl ? 'Al guardar, queda como plantilla en tu biblioteca y puedes asignarla a los clientes que quieras.' : 'Al guardar, este pasa a ser el plan activo de tu cliente.'} Los enlaces de vídeo del PDF se guardan también en tu biblioteca de vídeos.</div>` : ''}
    ${S.p.fromTpl ? `<div class="card cream small" style="margin-bottom:14px"><b>Plan creado desde una plantilla</b><br>Ajústalo para este cliente si hace falta. Lo que cambies aquí no toca la plantilla.</div>` : ''}
    ${(() => { const xs = p.days.flatMap(d => d.exercises).filter(x => (x.name || '').trim()); if (!xs.length) return ''; const ok = xs.filter(x => exVideo(x)).length;
      return `<div class="small ${ok === xs.length ? 'muted' : ''}" style="margin:0 2px 12px">${ok} de ${xs.length} ejercicios con vídeo${ok < xs.length ? '. Los que no tienen vídeo están marcados: pega el enlace y se guardará en tu biblioteca.' : '.'}</div>`; })()}
    <div class="stack">
      <label class="f">${S.p.tpl ? 'Nombre de la plantilla' : 'Nombre del plan'}<input class="in" data-path="name" value="${esc(p.name)}"></label>
      ${richNotesField(p)}
      ${S.p.tpl ? '' : `<label class="check"><input type="checkbox" data-path="active" ${p.active ? 'checked' : ''}><span>Plan activo (es el que verá el cliente)</span></label>`}
    </div>
    <button class="btn light block" data-act="reviewDraftTrain" style="margin-top:12px">${icon('check')} Revisar entreno (vídeos, series y descansos)</button>
    ${tpls.length ? `<div class="card stack" style="margin-top:12px"><b class="small">Añadir desde tus plantillas</b>
      <select class="in" id="tplPick">${tpls.map(t => `<option value="${esc(t.id)}">${esc(t.name)}: todos los días (${t.days.length})</option>${t.days.length > 1 ? t.days.map((d, i) => `<option value="${esc(t.id)}:${i}">${esc(t.name)} › ${esc(d.name)}</option>`).join('') : ''}`).join('')}</select>
      <button class="btn light" data-act="tplAddDays">${icon('plus')} Añadir al plan</button></div>` : ''}
    <datalist id="exlist">${EXERCISES.map(e => `<option value="${esc(e)}">`).join('')}</datalist>
    ${p.days.map((d, di) => `
      <div class="sec-title">Día ${di + 1}</div>
      <div class="day">
        <div class="day-head"><input class="in grow" data-path="days.${di}.name" value="${esc(d.name)}" placeholder="Nombre del día">
          <button class="mini" data-act="dayMove" data-d="${di}" data-dir="-1" aria-label="Subir">${icon('up')}</button>
          <button class="mini" data-act="dayMove" data-d="${di}" data-dir="1" aria-label="Bajar">${icon('down')}</button>
          <button class="mini" data-act="dayDel" data-d="${di}" aria-label="Borrar día">${icon('trash')}</button></div>
        ${isTb(d) ? tbCfgHTML(d, di) : ''}
        ${d.exercises.map((x, xi) => isTb(d) ? tbExHTML(x, di, xi) : `
          <div class="ex">
            <div class="ex-top"><span class="ex-num">${xi + 1}</span>
              <input class="in grow" list="exlist" data-path="days.${di}.exercises.${xi}.name" value="${esc(x.name)}" placeholder="Ejercicio">
              <button class="mini" data-act="exSwapPlan" data-d="${di}" data-x="${xi}" aria-label="Cambiar ejercicio" title="Cambiar ejercicio" style="width:auto;padding:0 8px;gap:4px;font-weight:700">${icon('swap')} Cambiar</button>
              <button class="mini" data-act="exMove" data-d="${di}" data-x="${xi}" data-dir="-1" aria-label="Subir">${icon('up')}</button>
              <button class="mini bad" data-act="exDel" data-d="${di}" data-x="${xi}" aria-label="Quitar">${icon('x')}</button></div>
            ${x.detail?.length ? `<div class="det">
              <div class="det-row det-h"><span>Serie</span><span>Reps</span><span>Kg</span><span>RIR</span><span></span></div>
              ${x.detail.map((d, k) => { const ty = setTypeOf(x, k); const drs = ty === 'backoff' ? (d.drops?.length ? d.drops : [{rir: '0'}, {rir: '0'}]) : [];
                return `<div class="det-row ty-${ty || 'n'}"><span class="n">${k + 1}</span>
                ${['reps','kg','rir'].map(f => `<input class="in" data-path="days.${di}.exercises.${xi}.detail.${k}.${f}" value="${esc(d[f] || '')}" placeholder="${ty === 'backoff' && f === 'reps' ? '6-10' : ''}" ${f !== 'reps' ? 'inputmode="decimal"' : ''}>`).join('')}
                <button class="mini bad" data-act="detDel" data-d="${di}" data-x="${xi}" data-k="${k}" aria-label="Quitar serie">${icon('x')}</button>
                ${ty ? `<span class="ty-pill ty-${ty}">${ty === 'super' ? 'Superserie con el siguiente ejercicio' : 'Back off · serie principal: 6-10 reps con el máximo peso'}<button data-act="detTypeClear" data-d="${di}" data-x="${xi}" data-k="${k}" aria-label="Quitar">${icon('x')}</button></span>` : ''}
                <input class="in nt" data-path="days.${di}.exercises.${xi}.detail.${k}.note" value="${esc(d.note || '')}" placeholder="Nota de la serie (opcional)"></div>
                ${drs.map((dr, j) => `<div class="det-row det-drop"><span class="n">↓${j + 1}</span>
                  ${['reps','kg','rir'].map(f => `<input class="in" data-path="days.${di}.exercises.${xi}.detail.${k}.drops.${j}.${f}" value="${esc(dr[f] ?? (f === 'rir' ? '0' : ''))}" placeholder="${f === 'reps' ? 'al fallo' : f === 'kg' ? '-20/30 %' : 'RIR'}" ${f !== 'reps' ? 'inputmode="decimal"' : ''}>`).join('')}
                  <button class="mini bad" data-act="detDropDel" data-d="${di}" data-x="${xi}" data-k="${k}" data-j="${j}" aria-label="Quitar bajada">${icon('x')}</button>
                  <span class="tiny muted" style="grid-column:2/-1">Bajada ${j + 1}: baja la carga un 20-30 % y repeticiones al fallo</span></div>`).join('')}
                ${ty === 'backoff' ? `<div class="row" style="margin:4px 0 2px 31px"><button class="btn ghost sm ty-bo" data-act="detDropAdd" data-d="${di}" data-x="${xi}" data-k="${k}">${icon('plus')} Añadir bajada</button></div>` : ''}`; }).join('')}
              <div class="row between" style="margin-top:6px"><span class="row wrap" style="gap:4px"><button class="btn ghost sm" data-act="detAdd" data-d="${di}" data-x="${xi}">${icon('plus')} Serie</button><button class="btn ghost sm ty-super" data-act="detAdd" data-ty="super" data-d="${di}" data-x="${xi}">${icon('plus')} Superserie</button><button class="btn ghost sm ty-bo" data-act="detAdd" data-ty="backoff" data-d="${di}" data-x="${xi}">${icon('plus')} Back off</button></span><button class="btn ghost sm" data-act="detOff" data-d="${di}" data-x="${xi}">Todas iguales</button></div>
              <div class="grid4" style="grid-template-columns:1fr 2fr;margin-top:6px"><div><div class="lbl">Descanso</div><input class="in" data-path="days.${di}.exercises.${xi}.rest" value="${esc(x.rest || '')}"></div><div></div></div>
            </div>` : `<div class="grid4" style="grid-template-columns:.7fr 1.5fr .7fr 1fr 1fr">
              ${[['sets','Series'],['reps','Reps'],['rir','RIR'],['rest','Descanso'],['load','Carga']].map(([k,l]) => `<div><div class="lbl">${l}</div><input class="in" data-path="days.${di}.exercises.${xi}.${k}" value="${esc(x[k])}"></div>`).join('')}
            </div>
            ${x.kind === 'super' ? `<div class="tyrow"><span class="ty-pill ty-super">Superserie con el siguiente ejercicio<button data-act="kindClear" data-d="${di}" data-x="${xi}" aria-label="Quitar">${icon('x')}</button></span></div>`
              : `<div class="tyrow"><button class="btn ghost sm ty-super" data-act="kindSuper" data-d="${di}" data-x="${xi}">${icon('plus')} Superserie</button><button class="btn ghost sm ty-bo" data-act="boAdd" data-d="${di}" data-x="${xi}">${icon('plus')} Back off</button></div>`}
            <button class="btn ghost sm" style="margin:4px 0 2px" data-act="detOn" data-d="${di}" data-x="${xi}">${icon('edit')} Series distintas (reps, kg o nota por serie)</button>`}
            <input class="in" data-path="days.${di}.exercises.${xi}.notes" value="${esc(x.notes)}" placeholder="${esc(exTip(x.name) ? 'Explicación automática: ' + exTip(x.name) : 'Notas de técnica (opcional)')}" style="font-size:14px;padding:9px 10px">
            <input class="in" type="url" data-path="days.${di}.exercises.${xi}.video" value="${esc(x.video || '')}" placeholder="${esc((x.name || '').trim() && vidFor(x.name) ? 'Sale el vídeo de tu biblioteca (pega otro enlace para cambiarlo)' : 'Enlace del vídeo (opcional)')}" style="font-size:14px;padding:9px 10px;margin-top:6px">
            ${(x.name || '').trim() && !exVideo(x) ? `<div class="small" style="margin:4px 2px 0;color:#b4532a">Sin vídeo</div>` : ''}
          </div>`).join('')}
        <textarea class="in" data-path="days.${di}.notes" rows="2" placeholder="Notas del día: cardio, core, avisos (opcional)" style="font-size:14px;margin:8px 0 0">${esc(d.notes || '')}</textarea>
        <div class="day-foot"><button class="btn sm light" data-act="exAdd" data-d="${di}">${icon('plus')} ${isTb(d) ? 'Añadir bloque' : 'Añadir ejercicio'}</button>${isTb(d) ? '' : `<button class="btn sm ghost" data-act="tbOn" data-d="${di}">${icon('clock')} Convertir en Tabata</button>`}</div>
      </div>`).join('')}
    <div class="stack" style="margin-top:14px">
      <button class="btn light block" data-act="dayAdd">${icon('plus')} Añadir día</button>
      <button class="btn gold block" data-act="planSave">${icon('check')} ${S.p.tpl ? 'Guardar plantilla' : 'Guardar plan'}</button>
      ${S.p.tpl ? '' : `<button class="btn ghost block" data-act="tplFromDraft">${icon('copy')} Guardar también como plantilla</button>`}
    </div>`, {backBtn: true, sub: S.p.tpl ? 'Plantilla de entreno' : 'Plan de entrenamiento'});
};
VIEWS.planEdit.mount = bindDraft;
/* ---------- Indicaciones generales con tablas ----------
   Se guardan como texto: "## Título", "- punto", filas de tabla "| a | b |" (la primera es la cabecera) y párrafos.
   Al pegar desde Word o Pages las tablas se convierten solas; el cliente las ve como tablas. */
const cellTxt = s => String(s || '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
function notesHTML(text){
  const lines = String(text || '').replace(/\r/g, '').split('\n'), out = []; let tbl = null, ul = null, para = [];
  const flushP = () => { if (para.length){ out.push(`<p>${para.map(esc).join('<br>')}</p>`); para = []; } };
  const flushT = () => { if (tbl){ const w = Math.max(...tbl.map(r => r.length));
      out.push(`<div class="ntbl-wrap"><table class="ntbl">${tbl.map((r, i) => `<tr>${Array.from({length: w}, (_, j) => { const c = esc(r[j] || ''); return i === 0 && tbl.length > 1 ? `<th>${c}</th>` : `<td>${c}</td>`; }).join('')}</tr>`).join('')}</table></div>`); tbl = null; } };
  const flushU = () => { if (ul){ out.push(`<ul>${ul.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`); ul = null; } };
  const flush = () => { flushP(); flushT(); flushU(); };
  for (const raw of lines){
    const l = raw.trim();
    if (!l){ flush(); continue; }
    if (/^\|/.test(l)){ flushP(); flushU(); if (/^\|[\s:|-]+\|?$/.test(l)) continue;
      (tbl = tbl || []).push(l.replace(/^\||\|$/g, '').split('|').map(c => c.trim())); continue; }
    flushT();
    const h = l.match(/^#{1,3}\s+(.+)$/); if (h){ flush(); out.push(`<h4>${esc(h[1])}</h4>`); continue; }
    const b = l.match(/^(?:[-•●]|(\d{1,2})[.)])\s+(.+)$/); if (b){ flushP(); (ul = ul || []).push(b[1] ? `${b[1]}. ${b[2]}` : b[2]); continue; }
    flushU(); para.push(l);
  }
  flush();
  return `<div class="rnotes">${out.join('')}</div>`;
}
// HTML pegado (Word, Pages, Google Docs, una web) -> texto de indicaciones
function htmlToNotes(html){
  const doc = new DOMParser().parseFromString(html, 'text/html'), out = [];
  const BLOCK = /^(P|DIV|H[1-6]|LI|UL|OL|TABLE|TR|TD|TH|BLOCKQUOTE|SECTION|ARTICLE)$/;
  const walk = node => {
    for (const el of node.children){
      const tg = el.tagName;
      if (tg === 'STYLE' || tg === 'SCRIPT' || tg === 'META' || tg === 'TITLE') continue;
      if (tg === 'TABLE'){
        const rows = [...el.rows].map(r => [...r.cells].map(c => cellTxt(c.innerText || c.textContent))).filter(r => r.some(Boolean));
        if (rows.length){ if (out.length && out.at(-1) !== '') out.push(''); rows.forEach(r => out.push(`| ${r.join(' | ')} |`)); out.push(''); }
        continue;
      }
      if (/^H[1-6]$/.test(tg)){ const t = cellTxt(el.textContent); if (t){ if (out.length && out.at(-1) !== '') out.push(''); out.push('## ' + t); } continue; }
      if (tg === 'LI'){ const t = cellTxt(el.textContent); if (t) out.push('- ' + t); continue; }
      // Párrafo corto todo en negrita (como un título de Word): pasa a título
      const bt = cellTxt(el.textContent), bold = [...el.querySelectorAll('b,strong')].map(x => x.textContent).join('');
      if (bt && bt.length <= 60 && cellTxt(bold) === bt && !/[.:]$/.test(bt)){ if (out.length && out.at(-1) !== '') out.push(''); out.push('## ' + bt); continue; }
      if ([...el.children].some(c => BLOCK.test(c.tagName))){ walk(el); continue; }
      const t = (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
      if (t) out.push(...t.split(/\n+/).map(x => x.trim()).filter(Boolean).map(x => /^[•●▪◦·]\s*/.test(x) ? '- ' + x.replace(/^[•●▪◦·]\s*/, '') : x));
    }
  };
  walk(doc.body);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Texto plano con tabuladores (tablas copiadas de Pages o Excel) -> filas de tabla
const tabsToNotes = t => String(t || '').replace(/\r/g, '').split('\n').map(l => l.includes('\t') ? `| ${l.split('\t').map(cellTxt).join(' | ')} |` : l).join('\n');
document.addEventListener('paste', e => {
  const ta = e.target; if (!ta || !ta.matches || !ta.matches('textarea[data-rich]')) return;
  const html = e.clipboardData && e.clipboardData.getData('text/html'), plain = e.clipboardData && e.clipboardData.getData('text/plain');
  let txt = '';
  if (html && /<table|<h[1-6]|<li/i.test(html)) txt = htmlToNotes(html);
  else if (plain && /\t/.test(plain)) txt = tabsToNotes(plain);
  if (!txt) return;
  e.preventDefault();
  const pre = ta.value.slice(0, ta.selectionStart), sep = !pre.trim() || /\n[ \t]*\n[ \t]*$/.test(pre) ? '' : /\n[ \t]*$/.test(pre) ? '\n' : '\n\n';
  ta.setRangeText(sep + txt + '\n', ta.selectionStart, ta.selectionEnd, 'end');
  ta.dispatchEvent(new Event('input', {bubbles: true}));
  toast(/\|/.test(txt) ? 'Tabla pegada. Abajo ves cómo la verá el cliente.' : 'Texto pegado');
});
document.addEventListener('input', e => {
  const ta = e.target; if (!ta || !ta.matches || !ta.matches('textarea[data-rich]')) return;
  const pv = ta.parentElement.parentElement.querySelector('[data-notesprev]'); if (pv) pv.innerHTML = ta.value.trim() ? notesHTML(ta.value) : '';
});
// Indicaciones guardadas para reutilizar (ajuste train_notes_lib, solo el coach)
const notesLib = () => { try { return JSON.parse((S.settings || {}).train_notes_lib || '[]') || []; } catch(e){ return []; } };
function richNotesField(p){
  return `<div class="stack" style="gap:6px">
    <label class="f">Indicaciones generales<textarea class="in" data-path="notes" data-rich rows="6" placeholder="Por ejemplo: 3 días por semana, deja 1-2 repeticiones en reserva. Puedes pegar tablas de Word o Pages.">${esc(p.notes)}</textarea></label>
    <p class="tiny muted" style="margin:0">Pega tablas copiadas de Word o Pages y se convierten solas. Escribe ## delante de un título y - delante de cada punto.</p>
    <div class="row" style="gap:14px;flex-wrap:wrap"><button class="lnk" type="button" data-act="notesLibPick">Insertar indicaciones guardadas${notesLib().length ? ` (${notesLib().length})` : ''}</button><button class="lnk" type="button" data-act="notesLibSave">Guardar para reutilizar</button></div>
    <div class="notes-prev" data-notesprev>${(p.notes || '').trim() ? notesHTML(p.notes) : ''}</div>
  </div>`;
}
function bindDraft(){
  document.querySelectorAll('[data-path]').forEach(el => {
    const ev = el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(ev, () => setPath(S.draft, el.dataset.path, el.type === 'checkbox' ? el.checked : el.value));
  });
}

/* ---------- Tabla de alimentos (valores medios por 100 g de parte comestible; en crudo salvo que diga cocido) ----------
   [nombre, kcal, proteína, hidratos, grasa, peso de 1 unidad en g (0 si no aplica), otros nombres separados por |, libre (1 = no cuenta si no lleva cantidad)] */
const FOODS_BASE = [
  // Cereales, pan y tubérculos
  ['Copos de avena', 372, 13.5, 59, 7, 0, 'avena|copos avena|harina de avena'],
  ['Copos de avena sin gluten', 372, 13.5, 59, 7, 0, 'avena sin gluten|harina de avena sin gluten'],
  ['Crema de arroz', 370, 7, 81, 1, 0, 'crema arroz|cream of rice|harina de arroz precocida'],
  ['Muesli sin azúcar', 360, 10, 62, 6, 0, 'muesli'],
  ['Cereales corn flakes', 378, 7, 84, 0.9, 0, 'corn flakes|copos de maiz|cereales|cereales sin azucar'],
  ['Arroz', 354, 7, 78, 0.6, 0, 'arroz blanco|arroz basmati|arroz redondo|basmati|arroz vaporizado'],
  ['Arroz integral', 350, 7.5, 74, 2.7, 0, ''],
  ['Arroz cocido', 130, 2.7, 28, 0.3, 125, 'vasito de arroz|arroz hecho'],
  ['Pasta', 355, 12.5, 71, 1.5, 0, 'macarrones|espaguetis|espagueti|tallarines|fideos|pasta blanca'],
  ['Pasta sin gluten', 350, 6, 76, 1.5, 0, 'macarrones sin gluten|espaguetis sin gluten|pasta de maiz|pasta de arroz'],
  ['Pasta integral', 340, 13, 64, 2.5, 0, 'macarrones integrales'],
  ['Pasta cocida', 150, 5.5, 30, 0.9, 0, ''],
  ['Quinoa', 368, 14, 64, 6, 0, 'quinua'],
  ['Quinoa cocida', 129, 4.5, 22, 2, 0, 'quinua cocida|quinoa hecha'],
  ['Cuscús', 360, 12.8, 72, 0.6, 0, 'cuscus'],
  ['Cuscús cocido', 126, 4, 25, 0.5, 0, 'cuscus cocido|cuscus hecho'],
  ['Pan integral', 247, 10, 41, 3.4, 30, 'pan integral tostado|tostada integral|tostadas integrales|pan de molde integral|rebanada de pan integral'],
  ['Pan', 265, 9, 49, 3.2, 30, 'pan blanco|barra de pan|pan tostado|tostada'],
  ['Pan sin gluten', 260, 4, 45, 6, 30, 'pan de molde sin gluten|panecillo sin gluten|tostada sin gluten'],
  ['Pan de hamburguesa integral', 255, 9.5, 45, 4, 60, 'pan de hamburguesa|pan hamburguesa'],
  ['Pan de pita integral', 266, 9.8, 52, 1.7, 60, 'pan de pita|pita integral|pita'],
  ['Tortilla de trigo integral', 300, 8.5, 48, 7.5, 40, 'tortillas de trigo|tortilla de trigo|tortilla integral|tortillas integrales|wrap integral|tortilla mexicana'],
  ['Pan rallado', 395, 13, 72, 5, 0, ''],
  ['Tortitas de arroz', 387, 8, 81, 2.8, 8, 'tortita de arroz|tortitas arroz'],
  ['Tortitas de maíz', 380, 8, 79, 3, 8, 'tortita de maiz|tortitas maiz'],
  ['Biscotes integrales', 400, 12, 68, 6, 8, 'biscotes|biscote'],
  ['Base de pizza fina', 280, 8, 52, 4, 160, 'base de pizza|masa de pizza|base fina'],
  ['Patata', 77, 2, 17, 0.1, 150, 'patatas|patata asada|patata al horno|patata cocida|patata al micro'],
  ['Boniato', 86, 1.6, 20, 0.1, 200, 'boniato asado|batata'],
  ['Maíz dulce', 86, 3.2, 17, 1.2, 0, 'maiz'],
  // Legumbres
  ['Lentejas', 330, 24, 50, 1.1, 0, 'lentejas pardinas|lentejas en crudo|lentejas crudas'],
  ['Lentejas cocidas', 116, 9, 20, 0.4, 0, 'lentejas de bote|lentejas en conserva'],
  ['Garbanzos', 364, 19, 50, 6, 0, 'garbanzos crudos|garbanzos en crudo'],
  ['Garbanzos cocidos', 130, 7.5, 18, 2.4, 0, 'garbanzos de bote|garbanzos en conserva'],
  ['Alubias cocidas', 100, 7, 15, 0.5, 0, 'alubias de bote|judias blancas cocidas|alubias'],
  ['Hummus', 170, 7, 14, 10, 0, 'humus'],
  ['Edamame', 120, 11, 9, 5, 0, ''],
  // Carne
  ['Pechuga de pollo', 110, 23, 0, 1.5, 125, 'pollo|pechuga|pollo a la plancha|filete de pollo|pollo desmenuzado|pollo en tiras'],
  ['Contramuslo de pollo', 120, 20, 0, 4.5, 0, 'contramuslo|muslo de pollo'],
  ['Pechuga de pavo', 105, 24, 0, 1, 0, 'pavo|filete de pavo|pavo a la plancha'],
  ['Fiambre de pavo', 95, 19, 2.5, 1.2, 15, 'fiambre de pechuga de pavo|pavo en lonchas|loncha de pavo'],
  ['Carne picada de pollo o pavo', 140, 20, 0, 7, 0, 'carne picada de pollo|carne picada de pavo|pavo picado|pollo picado|carne picada|albondigas de pollo'],
  ['Carne picada de ternera', 150, 20, 0, 8, 0, 'ternera picada'],
  ['Ternera magra', 120, 21.5, 0, 3.5, 0, 'ternera|filete de ternera|ternera en taquitos|solomillo de ternera'],
  ['Lomo de cerdo', 140, 21, 0, 6, 0, 'lomo|cinta de lomo|solomillo de cerdo'],
  ['Lomo embuchado', 225, 38, 1, 7.5, 0, 'lomo curado|caña de lomo|lomo iberico'],
  ['Conejo', 133, 23, 0, 4.6, 0, 'carne de conejo'],
  ['Jamón serrano', 200, 30, 0, 8.5, 15, 'jamon|jamon serrano sin tocino|jamon magro|jamon iberico|jamon curado'],
  ['Jamón cocido extra', 105, 19, 1.5, 2.5, 15, 'jamon cocido|jamon york|loncha de jamon cocido'],
  ['Hamburguesa de pollo', 150, 18, 3, 7, 100, 'burger de pollo'],
  // Pescado y marisco
  ['Merluza', 78, 17, 0, 1, 0, 'abadejo|bacalao fresco|pescado blanco|lenguado|gallo|rape|pescadilla|panga|lubina'],
  ['Bacalao desalado', 74, 17.5, 0, 0.5, 0, 'bacalao|migas de bacalao|lomo de bacalao'],
  ['Dorada', 100, 20, 0, 2.5, 0, ''],
  ['Salmón', 200, 20, 0, 13, 0, 'salmon fresco'],
  ['Salmón ahumado', 170, 22, 0, 9, 0, ''],
  ['Atún al natural', 105, 24, 0, 1, 56, 'atun|lata de atun|atun en lata|atun al natural escurrido'],
  ['Atún en aceite escurrido', 190, 26, 0, 9.5, 56, 'atun en aceite'],
  ['Caballa', 190, 19, 0, 12, 85, 'caballa en lata|caballa escurrida|caballa en aceite'],
  ['Sardinas', 165, 20, 0, 9, 60, 'sardinas en lata|sardinas en aceite|boquerones'],
  ['Mojama de atún', 200, 42, 0.5, 3, 0, 'mojama'],
  ['Pez espada', 120, 20, 0, 4.4, 0, 'emperador'],
  ['Sepia', 75, 16, 0.7, 0.9, 0, 'choco|chocos|sepia limpia'],
  ['Calamar', 80, 16, 1, 1.3, 0, 'calamares|chipirones|potón'],
  ['Pulpo cocido', 85, 18, 1, 1, 0, 'pulpo'],
  ['Gambas', 80, 18, 0, 1, 0, 'langostinos|gambas peladas|langostinos pelados|marisco'],
  ['Mejillones', 85, 12, 3.5, 2, 0, 'mejillones al vapor'],
  ['Surimi', 95, 8, 14, 0.5, 15, 'palitos de cangrejo'],
  // Huevos
  ['Huevo', 143, 12.6, 0.7, 9.5, 55, 'huevos|huevo cocido|huevos cocidos|huevo entero'],
  ['Claras de huevo', 50, 11, 0.7, 0.2, 33, 'claras|clara|clara de huevo'],
  // Lácteos
  ['Leche semidesnatada', 46, 3.2, 4.7, 1.6, 0, 'leche'],
  ['Leche desnatada', 34, 3.4, 4.8, 0.1, 0, ''],
  ['Leche entera', 63, 3.1, 4.7, 3.6, 0, ''],
  ['Bebida de soja', 40, 3.3, 2.5, 1.8, 0, 'leche de soja'],
  ['Skyr natural', 63, 11, 4, 0.2, 150, 'skyr'],
  ['Queso fresco batido 0 %', 47, 8, 3.6, 0.2, 0, 'queso batido|queso fresco batido|queso batido 0'],
  ['Queso fresco batido sin lactosa', 47, 8, 3.6, 0.2, 0, 'queso batido sin lactosa'],
  ['Yogur natural entero', 61, 3.5, 4.7, 3.3, 125, 'yogur entero|yogur natural entero'],
  ['Yogur natural sin lactosa', 61, 3.5, 4.7, 3.3, 125, 'yogur sin lactosa'],
  ['Leche sin lactosa', 45, 3.2, 4.7, 1.5, 0, 'leche semidesnatada sin lactosa|leche desnatada sin lactosa'],
  ['Yogur griego natural 0 %', 57, 10, 4, 0.2, 125, 'yogur griego 0|yogur griego natural|yogur natural|yogur|yogures naturales'],
  ['Yogur griego', 120, 4, 4, 10, 125, 'yogur griego entero'],
  ['Yogur alto en proteína', 56, 9, 4, 0.3, 120, 'yogur proteina|yogures de proteinas|yogur proteinas|yogures proteinas|yogur proteico|yogures proteicos'],
  ['Flan alto en proteína', 75, 8, 8, 1.3, 125, 'flan proteinas|flanes proteinas|flan proteico|flanes proteicos'],
  ['Natillas altas en proteína', 75, 8, 8, 1.3, 125, 'natillas proteinas'],
  ['Batido de proteínas listo para beber', 60, 10, 4.5, 0.5, 250, 'batido de proteinas|batido proteinas|batido proteico|batido high protein|batido proteina'],
  ['Queso high protein', 60, 10, 4, 0.2, 200, 'queso proteinas|queso alto en proteinas'],
  ['Quesito fresco 0 %', 70, 12, 4, 0.3, 60, 'quesito fresco|quesitos frescos'],
  ['Kéfir natural', 60, 3.4, 4.3, 3.2, 0, 'kefir'],
  ['Queso fresco', 200, 12.5, 3, 15, 0, 'queso fresco normal|queso de burgos'],
  ['Queso fresco light', 110, 13, 3.5, 5, 0, 'queso fresco desnatado'],
  ['Queso fresco Burgos 0 %', 70, 12, 4, 0.3, 0, 'queso burgos 0|queso de burgos 0|queso fresco 0 %|queso fresco desnatado 0 %|queso de burgos 0 %'],
  ['Queso cottage', 98, 11, 3.4, 4.3, 0, 'cottage'],
  ['Requesón', 100, 11, 3.5, 4, 0, ''],
  ['Mozzarella light', 160, 20, 2, 8, 0, 'mozzarella ligera'],
  ['Mozzarella', 250, 18, 2, 19, 0, ''],
  ['Parmesano', 390, 33, 0, 28, 0, 'queso parmesano|queso rallado'],
  ['Queso curado', 400, 26, 0, 33, 0, 'queso semicurado|queso manchego'],
  ['Queso tierno', 370, 21, 1, 31, 0, 'queso|queso en lonchas|queso de lonchas|loncha de queso|queso edam|queso gouda'],
  ['Proteína en polvo', 380, 78, 8, 5, 30, 'proteina|proteina whey|whey|proteinas en polvo|proteina de suero|scoop de proteina|cacito de proteina'],
  ['Proteína whey isolate', 370, 88, 2, 1, 30, 'isolate|whey isolate|proteina isolate|proteina whey isolate|isolate de proteina|proteina aislada|whey sin lactosa|proteina sin lactosa'],
  // Grasas, frutos secos y semillas
  ['Aceite de oliva', 899, 0, 0, 99.9, 0, 'aove|aceite|aceite de oliva virgen extra|aceite de oliva virgen'],
  ['Aguacate', 160, 2, 1.8, 15, 150, ''],
  ['Nueces', 654, 15, 7, 65, 5, 'nuez'],
  ['Frutos secos', 600, 18, 13, 52, 0, 'frutos secos naturales|mix de frutos secos|frutos secos variados'],
  ['Almendras', 600, 21, 7, 52, 1.2, 'almendra'],
  ['Anacardos', 580, 18, 27, 46, 1.5, 'anacardo'],
  ['Avellanas', 630, 15, 7, 61, 1.5, 'avellana'],
  ['Nueces de Brasil', 660, 14, 4, 67, 5, 'nuez de brasil'],
  ['Cacahuetes', 590, 26, 12, 49, 1, 'cacahuete'],
  ['Crema de cacahuete', 600, 25, 14, 50, 0, 'mantequilla de cacahuete'],
  ['Semillas de chía', 490, 17, 8, 31, 0, 'chia'],
  ['Semillas de calabaza', 560, 30, 10, 46, 0, 'pipas de calabaza'],
  ['Aceitunas', 145, 1, 1, 15, 4, 'aceituna'],
  ['Chocolate negro 85 %', 600, 11, 20, 50, 10, 'chocolate negro|chocolate 85|onza de chocolate'],
  ['Mantequilla', 740, 0.6, 0.6, 82, 0, ''],
  // Fruta
  ['Plátano', 94, 1.2, 20, 0.3, 120, 'platano|banana'],
  ['Manzana', 53, 0.3, 12, 0.2, 150, ''],
  ['Pera', 55, 0.4, 12, 0.1, 150, ''],
  ['Naranja', 45, 0.9, 9, 0.2, 150, ''],
  ['Mandarina', 45, 0.8, 9.5, 0.2, 70, ''],
  ['Kiwi', 60, 1.1, 12, 0.5, 75, ''],
  ['Fresas', 33, 0.7, 6, 0.3, 15, 'fresa|fresones'],
  ['Frutos rojos', 45, 0.8, 9, 0.3, 0, 'arandanos|frambuesas|moras|frutos del bosque'],
  ['Uvas', 70, 0.7, 16, 0.2, 5, 'uva'],
  ['Melocotón', 40, 0.9, 9, 0.2, 150, 'melocotones|paraguaya|nectarina'],
  ['Piña', 50, 0.5, 11, 0.1, 0, ''],
  ['Piña en su jugo', 60, 0.4, 14, 0.1, 40, 'piña en lata|rodaja de piña en su jugo'],
  ['Sandía', 30, 0.6, 7, 0.2, 0, ''],
  ['Melón', 34, 0.8, 7.5, 0.2, 0, ''],
  ['Mango', 60, 0.8, 14, 0.4, 0, ''],
  ['Cerezas', 63, 1, 14, 0.2, 8, 'cereza'],
  ['Fruta', 55, 0.7, 12, 0.2, 150, 'pieza de fruta|fruta de temporada|fruta entera'],
  ['Fruta pequeña', 55, 0.7, 12, 0.2, 100, 'pieza de fruta pequena'],
  ['Dátiles', 280, 2.5, 70, 0.4, 8, 'datil'],
  ['Pasas', 300, 3, 70, 0.5, 0, ''],
  // Dulces, salsas y otros
  ['Mermelada light', 150, 0.5, 35, 0, 15, 'mermelada sin azucar|mermelada'],
  ['Miel', 304, 0.3, 82, 0, 15, ''],
  ['Azúcar', 400, 0, 100, 0, 5, ''],
  ['Kétchup', 110, 1.2, 25, 0.2, 15, 'ketchup'],
  ['Mayonesa', 680, 1, 1, 75, 15, ''],
  ['Salsa de tomate', 60, 1.5, 9, 2, 0, 'tomate frito'],
  ['Tomate triturado', 30, 1.3, 4, 0.2, 0, 'tomate natural triturado|tomate rallado'],
  ['Crema de verduras', 45, 1.2, 6, 1.8, 300, 'crema de calabacin|pure de verduras|crema'],
  ['Barrita de proteínas', 330, 33, 30, 11, 60, 'barrita proteica|barrita de proteina|barritas de proteinas'],
  ['Gazpacho', 45, 0.8, 4, 2.8, 250, 'salmorejo'],
  ['Cacao puro en polvo', 350, 22, 15, 20, 0, 'cacao puro|cacao en polvo'],
  // Verdura (libre si no lleva cantidad)
  ['Verduras', 30, 1.8, 4, 0.3, 0, 'verdura|verduras salteadas|verduras al vapor|verduras a la plancha|verduras al horno|verdura libre|menestra|parrillada de verduras', 1],
  ['Ensalada', 18, 1.2, 2.5, 0.2, 0, 'ensalada verde|ensalada mixta|lechuga|canonigos|rucula|brotes', 1],
  ['Pisto', 60, 1.5, 6, 3.5, 0, 'pisto casero|samfaina'],
  ['Tomate', 20, 0.9, 3.5, 0.2, 120, 'tomates|tomate cherry|tomate en rodajas', 1],
  ['Espinacas', 23, 2.9, 1.4, 0.4, 0, 'espinaca', 1],
  ['Champiñones', 22, 3, 0.5, 0.3, 0, 'champinon|setas', 1],
  ['Pimiento', 25, 1, 4.5, 0.2, 150, 'pimientos|pimiento rojo|pimiento verde', 1],
  ['Cebolla', 40, 1.1, 8, 0.1, 100, 'cebollas', 1],
  ['Zanahoria', 40, 0.9, 8, 0.2, 80, 'zanahorias', 1],
  ['Calabacín', 17, 1.2, 2.5, 0.3, 200, 'calabacin', 1],
  ['Brócoli', 34, 2.8, 4, 0.4, 0, 'brocoli|coliflor', 1],
  ['Judías verdes', 31, 1.8, 4.5, 0.2, 0, 'judias verdes', 1],
  ['Pepino', 12, 0.6, 2, 0.1, 150, '', 1],
  ['Calabaza', 26, 1, 5.5, 0.1, 0, '', 1],
  ['Puerro', 30, 1.5, 5, 0.3, 0, 'puerros', 1],
  ['Espárragos', 20, 2.2, 2, 0.1, 0, 'esparragos trigueros', 1],
  // Sin kcal que cuenten
  ['Canela', 0, 0, 0, 0, 0, 'especias|oregano|pimenton|comino|curcuma|pimienta|hierbas', 1],
  ['Café', 0, 0, 0, 0, 0, 'cafe solo|te|infusion|cafe', 1],
  ['Creatina', 0, 0, 0, 0, 0, 'creatina monohidrato', 1],
  ['Cafeína', 0, 0, 0, 0, 0, 'cafeina', 1],
  ['Taurina', 0, 0, 0, 0, 0, '', 1],
  ['L-carnitina', 0, 0, 0, 0, 0, 'carnitina', 1],
  ['Caldo desgrasado', 8, 1, 0.3, 0.3, 0, 'caldo|caldo de puchero|caldo de pollo|caldo de verduras', 1],
  ['Edulcorante', 0, 0, 0, 0, 0, 'sacarina|stevia', 1],
  ['Limón', 0, 0, 0, 0, 0, 'zumo de limon|limon|vinagre|ajo|sal|agua', 1],
  ['Refresco cero', 0, 0, 0, 0, 330, 'refresco sin azucar|coca cola zero|refresco zero', 1],
];

/* ---------- Cálculo de kcal y macros de las opciones de una dieta (el coach lo ve en el editor y el cliente en su dieta) ---------- */
// Tabla en uso: la base + los alimentos del coach (los suyos mandan si se llaman igual)
const foodsMine = () => { try { return JSON.parse((S.settings || {}).foods_custom || '[]') || []; } catch(e){ return []; } };
let _foodIdx = null, _foodKey = '';
function foodIndex(){
  const mine = foodsMine(), key = JSON.stringify(mine);
  if (_foodIdx && _foodKey === key) return _foodIdx;
  const byName = new Map();
  FOODS_BASE.forEach(([n, k, p, c, f, u, al, free]) => byName.set(normEx(n), {n, k, p, c, f, u: u || 0, al: al || '', free: !!free, base: true}));
  mine.forEach(x => byName.set(normEx(x.n), {n: x.n, k: +x.k || 0, p: +x.p || 0, c: +x.c || 0, f: +x.f || 0, u: +x.u || 0, al: x.al || '', cat: x.cat || '', free: false, base: false, mine: true}));
  const idx = [];
  byName.forEach(fd => [fd.n, ...String(fd.al).split('|')].map(s => s.trim()).filter(Boolean).forEach((name, ai) => { const w = fWords(name); if (w.length) idx.push({w, key: w.join(' '), fd, own: ai === 0}); }));
  _foodIdx = idx; _foodKey = key; return idx;
}
// Ojo: "natural" y "hecho" NO son palabras vacías: distinguen "yogur griego" (entero) de "yogur griego natural" (0 %)
// y "arroz" (en crudo) de "arroz hecho" (cocido). El "0" suelto también cuenta como "cero" ("queso burgos 0").
const FSTOP = new Set(['de','del','con','en','al','a','la','el','los','las','y','o','u','un','una','unos','unas','sin','para','tu','su','mi','muy','poco','bien','casero','casera','caseros','caseras','plancha','horno','crudo','cruda','peso','tipo','marca','extra']);
const fWords = s => normEx(s).replace(/(^|[^0-9.,])0(?:[.,]0+)?(?![0-9.,])\s*%?/g, '$1 cero ').replace(/\bcocid[oa]s?\b/g, 'cocido').replace(/\bcrud[oa]s?\b/g, 'crudo').replace(/%/g, ' ').replace(/[^a-z0-9ñ]+/g, ' ').trim().split(' ').filter(w => w && !FSTOP.has(w) && !/^\d+$/.test(w))
  .map(w => w.length > 4 && /[^aeiou]es$/.test(w) && !/(ces|ses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
// Busca el alimento: el nombre con más palabras que aparecen todas en el texto. A igualdad manda, por este orden:
// que sea el cocido si el texto dice cocido ("arroz basmati cocido" no es arroz en crudo), que sea un alimento
// del coach, que sea el nombre propio y no un alias, y el que empieza antes.
function findFood(text){
  const tw = fWords(text); if (!tw.length) return null;
  let best = null;
  for (const e of foodIndex()){
    if (!e.w.every(w => tw.includes(w))) continue;
    const cand = {n: e.w.length, coc: tw.includes('cocido') && e.w.includes('cocido') ? 1 : 0, mine: e.fd.mine ? 1 : 0, own: e.own ? 1 : 0,
      pos: Math.min(...e.w.map(w => tw.indexOf(w))), fd: e.fd};
    if (!best || cand.n > best.n || (cand.n === best.n && (cand.coc > best.coc || (cand.coc === best.coc && (cand.mine > best.mine ||
      (cand.mine === best.mine && (cand.pos < best.pos || (cand.pos === best.pos && cand.own > best.own)))))))) best = cand;
  }
  return best ? best.fd : null;
}
// Alimento por su nombre exacto de la tabla (para no re-identificar por alias un alimento ya reconocido)
const foodByName = name => { const e = foodIndex().find(x => x.fd.n === name); return e ? e.fd : null; };
const UNIT_G = {g: 1, gr: 1, gramos: 1, gramo: 1, kg: 1000, ml: 1, l: 1000, cl: 10};
const MEASURE_G = {cucharadita: 5, cucharaditas: 5, cucharada: 10, cucharadas: 10, onza: 10, onzas: 10, loncha: 15, lonchas: 15, rebanada: 30, rebanadas: 30, puñado: 25, puñados: 25, vaso: 200, vasos: 200, taza: 200, tazas: 200, bol: 250, cacito: 30, cacitos: 30, scoop: 30, scoops: 30, plato: 300, platos: 300};
const NUM_WORD = {un: 1, una: 1, uno: 1, medio: 0.5, media: 0.5, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6};
// Una parte de una opción ("50 g de copos de avena", "2 huevos", "1 lata de atún", "tomate")
function calcPart(raw){
  let t = raw.replace(/\([^)]*\)/g, ' ').replace(/^\s*opci[oó]n\s*\d+\s*:?\s*/i, '').replace(/^\s*([^:\d]{3,40}):\s*(\d+(?:[.,]\d+)?\s*(?:g|gr|ml|kg))\s*$/i, '$2 de $1').replace(/^\s*(la\s+)?mitad\s+de\s+(una?|un)?\s*/i, '½ ').replace(/^\s*[^:]{0,30}:\s*/, m => /\d/.test(m) || findFood(m.replace(/:\s*$/, '')) ? m : ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  // "1 bocadillo de jamón" sin desglose: no se puede calcular y avisa, no marca 0 en silencio
  // (con desglose, calcOption quita la etiqueta o el tramo antes de llegar aquí)
  if (/\bbocadillo\b/i.test(t)) return {txt: raw.trim(), food: '', g: null, k: 0, p: 0, c: 0, f: 0, miss: 'sin desglose del bocadillo', free: false};
  // "Skyr o queso batido 200 g": la cantidad del final es de la primera opción, no de la segunda
  { const aq = t.match(/^([^\d]+?)\s+[ou]\s+([^\d]+?)\s+(\d+(?:[.,]\d+)?)\s*(g|gr|ml|kg)\.?$/i);
    if (aq) t = `${aq[3]} ${aq[4]} de ${aq[1]}${/\bcocid/i.test(aq[2]) && !/\bcocid/i.test(aq[1]) ? ' cocido' : ''}`; }
  // Cantidad: el primer número de la parte (con fracciones) y su unidad
  const re = /(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|½|¼)(?!\s*%)\s*(kg|gr|gramos?|g|ml|cl|l)?\b\.?\s*/i;   // el "0 %" de un alimento no es una cantidad
  let m = t.match(re), qty = null, unit = '', rest = t;
  if (m){
    const s = m[1].replace(',', '.');
    qty = s === '½' ? 0.5 : s === '¼' ? 0.25 : s.includes('/') ? (+s.split('/')[0] / +s.split('/')[1]) : +s;
    if (!isFinite(qty)) qty = null;   // "1/0 aguacate" no es una cantidad: sin esto salían kcal infinitas
    unit = (m[2] || '').toLowerCase(); rest = t.slice(m.index + m[0].length);
  } else {
    const w = t.match(/^(un|una|uno|medio|media|dos|tres|cuatro|cinco|seis)\s+(.*)$/i);
    if (w){ qty = NUM_WORD[w[1].toLowerCase()]; rest = w[2]; }
  }
  { const alt = rest.replace(/^de\s+/i, '').split(/\s+[ou]\s+/i), st = alt.length > 1 && alt[alt.length - 1].match(/\b(cocid[oa]s?|crud[oa]s?|en crudo|en seco)$/i);
    rest = alt[0] + (st && !/cocid|crud|en crudo|en seco/i.test(alt[0]) ? ' ' + st[1] : ''); }   // "lentejas o garbanzos cocidos": la primera, también cocida            // "skyr o queso batido": cuenta el primero
  // Medida casera delante del alimento ("1 cucharadita de aceite", "2 lonchas de jamón")
  let measure = 0; const mm = rest.match(/^([a-zñ]+)\s+(?:de\s+)?(.*)$/i);
  if (!unit && mm && MEASURE_G[mm[1].toLowerCase()]){ measure = MEASURE_G[mm[1].toLowerCase()]; rest = mm[2]; }
  let lata = ''; const lm = rest.match(/^(latas?|botes?|piezas?|unidades?|vasitos?|tarrinas?|envases?)\s+(?:de\s+)?(.*)$/i);
  if (!unit && !measure && lm){ lata = lm[1].toLowerCase(); rest = lm[2]; }
  // Los gramos escritos mandan sobre la medida casera o la unidad:
  // "1 bol de avena 50 g" son 50 g, no un bol de 250; "1 yogur griego 200 g" son 200 g
  if (!unit){ const gm = rest.match(/(\d+(?:[.,]\d+)?)\s*(g|gr|ml)\b/i);
    if (gm){ qty = parseFloat(gm[1].replace(',', '.')); unit = gm[2].toLowerCase(); measure = 0;
      rest = (rest.slice(0, gm.index) + ' ' + rest.slice(gm.index + gm[0].length)).replace(/\s+/g, ' ').trim(); } }
  let fd = findFood(/[a-zñ]/i.test(rest) ? rest : t);   // "queso fresco batido 0 %": tras el 0 solo queda "%"
  const colon = t.match(/^([^:\d]{2,40}):\s*(.+)$/);
  if (colon && qty != null && (!fd || fd.free || fd.k <= 60)){
    const words = colon[1].split(/\s+/);
    const head = words.map((_, i) => findFood(words.slice(i).join(' '))).filter(f => f && !f.free && f.k > 60)
      .sort((x, y) => y.k - x.k)[0];
    if (head) fd = head;
  }
  const out = {txt: raw.trim(), food: fd ? fd.n : '', g: null, k: 0, p: 0, c: 0, f: 0, miss: '', free: false};
  if (!fd){ if (qty == null) return null; out.miss = 'no está en la tabla'; return out; }   // sin número ni alimento: no es un ingrediente
  if (qty == null){
    if (fd.free){ out.free = true; out.g = 0; return out; }
    if (measure || lata){ qty = 1; }            // "vaso de leche", "cucharada de aceite", "tarrina de queso batido": una medida
    else if (fd.u){ qty = 1; }                  // "crema de verduras", "huevo": una ración/unidad
    // La leche y el queso batido sin cantidad no son "libres": avisan ("avena con leche" no suma 0 en silencio)
    else if (/^(leche|bebida de soja|kéfir|queso fresco batido)/i.test(fd.n)){ out.miss = 'sin cantidad'; return out; }
    else if (fd.k <= 60){ out.free = true; out.g = 0; return out; }
    else { out.miss = 'sin cantidad'; return out; }
  }
  let g;
  if (unit) g = qty * UNIT_G[unit.replace(/s$/, '')] || qty * (UNIT_G[unit] || 1);
  else if (measure) g = qty * (/^cucharadas?$/i.test(mm[1]) && fd.f < 90 ? 15 : measure);   // cucharada: 10 g de aceite, 15 g de lo demás
  else if (/^tarrinas?$/.test(lata) && /^queso fresco batido/i.test(fd.n)) g = qty * 500;   // la tarrina de queso fresco batido 0 % es de 500 g
  else if (fd.u) g = qty * fd.u;
  else if (fd.k === 0){ out.free = true; out.g = 0; return out; }
  else { out.miss = lata ? 'falta el peso de 1 unidad' : 'falta el peso de 1 unidad'; return out; }
  if (fd.n === 'Batido de proteínas listo para beber' && g <= 60) fd = foodByName('Proteína en polvo') || fd;
  out.food = fd.n; out.g = Math.round(g);
  ['k','p','c','f'].forEach(x => { out[x] = fd[x] * g / 100; });
  return out;
}
// ¿El texto es justo el nombre (o un alias) de un alimento de la tabla? ("tostada integral" sí, "pizza de pita" no)
function exactFood(text){
  const w = fWords(text); if (!w.length) return false;
  const key = [...w].sort().join(' ');
  return foodIndex().some(e => [...e.w].sort().join(' ') === key);
}
// Reparte una parte por "con" e "y": cada tramo es un ingrediente
// ("Tostada integral con 1/2 aguacate y 1 huevo" son tres; "50 g de avena con leche", dos).
// Lo de delante de "con" solo se descarta si es el nombre del plato y detrás viene su desglose
// ("Pizza de pita con 1 pan de pita…", "Wrap con 2 tortillas…"); si es un alimento, cuenta.
function splitConY(p){
  let label = '';
  const ci = p.indexOf(':');
  if (ci > 0 && ci < 45){ label = p.slice(0, ci + 1) + ' '; p = p.slice(ci + 1).trim(); }   // la etiqueta no se reparte: "Lentejas con verduras: 70 g…"
  const raw = p.split(/\s+(con|y)\s+|\s+(en)\s+(?=\d+(?:[.,]\d+)?\s*(?:g|gr|ml|cl)\b)/i);
  const segs = [], seps = [];
  for (let i = 0; i < raw.length; i += 3){ segs.push(raw[i]); if (i + 2 < raw.length) seps.push((raw[i + 1] || raw[i + 2] || '').toLowerCase()); }
  if (segs.length > 1 && seps[0] === 'con'){
    const head = segs[0].trim();
    const headQty = /\d|½|¼|^(un|una|uno|medio|media|dos|tres|cuatro|cinco|seis)\b/i.test(head);
    const nextQty = /^(\d|½|¼|(un|una|uno|medio|media|dos|tres|cuatro|cinco|seis)\b)/i.test(segs[1].trim());
    if (!headQty && nextQty){
      if (/^(pizza|wrap)\b/i.test(head) && !exactFood(head)){ segs.shift(); seps.shift(); }
      else if (/^batido\s+de\s+/i.test(head) || (!exactFood(head) && /^(revuelto|tortilla|ensalada|sopa|plato)\s+de\s+/i.test(head)))
        segs[0] = head.replace(/^\S+\s+de\s+/i, '');   // "Revuelto de huevos con 30 g de jamón": los huevos cuentan
    }
  }
  if (label && segs.length) segs[0] = label + segs[0];
  return segs;
}
// Opción completa: en un menú familiar solo cuenta "Tu plato"; las frases de consejo no cuentan
function calcOption(o){
  let t = String(o || '');
  const tp = t.match(/tu plato:\s*(.+)$/i); if (tp) t = tp[1];
  // Rangos: "150-180 g de pollo" cuenta el punto medio (165 g), nunca explota ni se cae
  t = t.replace(/(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)(\s*(?:kg|gr|gramos?|g|ml|cl|l)\b)?/gi,
    (m, a, b, u) => String((parseFloat(a.replace(',', '.')) + parseFloat(b.replace(',', '.'))) / 2).replace('.', ',') + (u || ''));
  // "arroz (70 g en crudo)", "quinoa (100 g cocida)": la cantidad y el estado entre paréntesis cuentan
  t = t.replace(/(^|\+\s*|,\s*)(?!(?:un|una|uno|medio|media|dos|tres|cuatro)\s)([^\s\d+(,½¼][^\d+(,½¼]{2,59}?)\s*\((?:unos\s+|aprox\.?\s+)?(\d+(?:[.,]\d+)?)\s*(g|ml)(?:\s+(?:en\s+)?(crudo|seco|cocido|cocida))?\)/gi,
    (m, pre, food, qty, unit, state) => `${pre}${qty} ${unit} de ${food}${state && /cocid/i.test(state) ? ' cocido' : ''}`);
  // "pan de hamburguesa integral (60 g)": la cantidad entre paréntesis cuenta si no hay otra
  t = t.replace(/\((\d+(?:[.,]\d+)?)\s*(g|ml)\s+de\s+([^)]+)\)/gi, '+ $1 $2 de $3');
  t = t.replace(/\s*\((?:en\s+)?(cocid[oa]s?)\)/gi, ' cocido').replace(/\s*\(en\s+(?:crudo|seco)\)/gi, ' crudo');
  // "Bocadillo para el barco: 90 g de pan + …": se quita solo la etiqueta y el pan cuenta.
  // Sin desglose ("1 bocadillo de jamón") el tramo queda y calcPart avisa, no marca 0 en silencio.
  t = t.replace(/(^|\+)\s*\d*\s*bocadillo[^+:]*:\s*(?=\d)/gi, '$1');
  t = t.replace(/caf[eé] con leche/i, 'café + 150 ml de leche').replace(/\+\s*\+/g, '+');
  t = t.replace(/^[^:+]{2,40}:\s*(?=\d)/, m => /\d/.test(m) ? '' : m);
  t = t.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ');
  const sentences = t.split(/\.\s+(?=[A-ZÁÉÍÓÚÑ¿])/).filter(s => !/^\s*(puedes|si |lo puedes|para |te |vale |solo |sin |edulcorante|salm[oó]n \d|como mucho|ensalada al lado|cada uno|ideal|mejor|recuerda|ojo)/i.test(s));
  let parts = sentences.join(' + ').split(/\s+\+\s+|\s*;\s*|,\s+(?=\d)/).flatMap(splitConY)
    .map(s => s.replace(/^\s*y\s+/i, '').replace(/\.$/, '').trim()).filter(Boolean)
    .map(s => s.split(/\s+o\s+(?=\d)/i)[0]);               // "200 g de skyr o 250 g de queso batido": cuenta la primera
  // "1 bocadillo pequeño (60 g de pan) con 60 g de jamón": el desglose ya viene en los otros tramos,
  // el tramo "bocadillo" es solo el nombre y se descarta; sin desglose queda y avisa
  parts = parts.filter(p => !(/\bbocadillo\b/i.test(p)
    && parts.some(q => q !== p && /\d/.test(q) && /\bpan\b/i.test(q))
    && parts.some(q => q !== p && !/\bbocadillo\b/i.test(q) && /\d/.test(q) && !/\bpan\b/i.test(q) && findFood(q))));
  const items = parts.map(calcPart).filter(Boolean);
  const tot = {k: 0, p: 0, c: 0, f: 0};
  items.forEach(it => ['k','p','c','f'].forEach(x => { tot[x] += it[x]; }));
  return {...tot, items, miss: items.filter(i => i.miss)};
}
// Comida: cada opción, la media y las que se alejan mucho de la media
function calcMeal(options){
  const ops = (options || []).map(calcOption);
  const okAll = ops.filter(o => o.k > 0);
  let ok = okAll.filter(o => !o.miss.length).length ? okAll.filter(o => !o.miss.length) : okAll;
  // Opción parcial reconocida ("150 g de pollo" a secas junto a opciones completas de 413 kcal):
  // un solo ingrediente y menos de la mitad que la media de las demás: se marca como incompleta.
  // Si además la diferencia es grande (200 kcal o más), como las no reconocidas queda fuera de
  // la media en vez de bajarla en silencio; una opción ligera de snack solo avisa, no se excluye.
  if (ok.length > 1){
    ok.forEach(o => { const rest = ok.filter(x => x !== o);
      const restAvg = rest.length ? rest.reduce((a, x) => a + x.k, 0) / rest.length : 0;
      o.partial = o.items.filter(i => i.k > 0).length === 1 && restAvg > 0 && o.k <= 0.5 * restAvg;
      o.partialOut = o.partial && restAvg - o.k >= 200; });
    if (ok.some(o => o.partialOut) && ok.some(o => !o.partialOut)) ok = ok.filter(o => !o.partialOut);
  }
  const avg = {k: 0, p: 0, c: 0, f: 0};
  if (ok.length) ['k','p','c','f'].forEach(x => { avg[x] = ok.reduce((a, o) => a + o[x], 0) / ok.length; });
  ops.forEach(o => { o.off = ok.length > 2 && o.k > 0 && !o.partial && Math.abs(o.k - avg.k) / avg.k > 0.25; });
  return {ops, avg, n: ok.length};
}
// Comidas que no suman al día: opcionales y las alternativas de "días sin…"
const mealSkips = m => /opcional|d[ií]as sin|si no entrenas/i.test(m.name || '');
const macroTxt = o => `${Math.round(o.k)} kcal · P ${Math.round(o.p)} · H ${Math.round(o.c)} · G ${Math.round(o.f)}`;
// Opciones de una comida en el borrador del editor (una casilla por opción)
const mealOpts = m => Array.isArray(m._opts) ? m._opts : (m.options || []);
const mealOptsClean = m => mealOpts(m).map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
// Kcal de una opción y de la media de la comida en el editor del coach
function optCalcHTML(o){
  if (!o || !o.items.length) return '';
  const missTxt = it => esc(it.txt.replace(/\([^)]*\)/g, '').trim());
  return `${o.k ? `<span class="${o.off || o.partial ? 'warn' : ''}">${macroTxt(o)}${o.partialOut ? ' · parece incompleta, fuera de la media' : o.partial ? ' · parece incompleta' : o.off ? ' · lejos de la media' : ''}</span>` : '<span class="muted">sin calcular</span>'}
    ${o.miss.map(it => it.miss === 'sin desglose del bocadillo'
      ? `<span class="miss">«${missTxt(it)}»: falta el desglose (pan y relleno con cantidades)</span>`
      : it.miss === 'sin cantidad'
        ? `<span class="miss">Falta la cantidad de «${missTxt(it)}»</span>`
        : `<span class="miss">No encuentro «${missTxt(it)}»${it.miss === 'no está en la tabla' ? '' : ` (${esc(it.miss)})`} <button class="lnk" data-act="foodAdd" data-name="${esc(it.food || it.txt)}">Añadir</button></span>`).join('')}`;
}
const mealCalc = m => calcMeal(mealOpts(m).map(x => String(x || '').trim()));
const mealAvgHTML = (m, r) => r.n ? `<b>Media de la comida: ${macroTxt(r.avg)}</b>${mealSkips(m) ? ' <span class="muted">(no suma al día)</span>' : ''}` : '';
// Total del día: la media de cada comida que suma
function calcDay(meals){
  const t = {k: 0, p: 0, c: 0, f: 0, miss: 0};
  meals.forEach(m => { const ops = mealOptsClean(m); if (!ops.length) return;
    const r = calcMeal(ops); r.ops.forEach(o => { t.miss += o.miss.length; }); if (mealSkips(m)) return; ['k','p','c','f'].forEach(x => { t[x] += r.avg[x]; }); });
  return t;
}
function calcDayHTML(p){
  const t = calcDay(p.meals);
  if (!t.k) return '<span class="muted">Escribe las opciones con cantidades ("150 g de pollo + 70 g de arroz") y aquí verás las kcal y los macros.</span>';
  return `<div class="row between" style="gap:8px;align-items:flex-start"><div><b>Día (media de cada comida): ${macroTxt(t)}</b>
    <div class="muted" style="margin-top:2px">Calculado con tu tabla de alimentos. No suman las comidas opcionales ni las de "días sin…".${t.miss ? ` ${t.miss === 1 ? 'Falta 1 ingrediente' : `Faltan ${t.miss} ingredientes`} por reconocer.` : ''}</div></div>
    <button class="btn sm" data-act="nutUseCalc">Usar en el plan</button></div>`;
}

/* ---------- Cambiar un alimento por otro de su misma categoría con las mismas kcal ---------- */
const FCATS = [
  {k: 'prot', l: 'Proteínas', m: 'p', ml: 'Proteína'},
  {k: 'hc', l: 'Hidratos', m: 'c', ml: 'Hidratos'},
  {k: 'gras', l: 'Grasas', m: 'f', ml: 'Grasa'},
  {k: 'fruta', l: 'Fruta', m: '', ml: ''},
  {k: 'lact', l: 'Lácteos', m: '', ml: ''},
];
const fcatOf = k => FCATS.find(c => c.k === k);
// Categoría de cada alimento de la tabla base (los que no salen aquí no se cambian: verduras, salsas, dulces, especias…)
const FOOD_CAT_BASE = {
  hc: ['Copos de avena','Copos de avena sin gluten','Crema de arroz','Pasta sin gluten','Pan sin gluten','Muesli sin azúcar','Cereales corn flakes','Arroz','Arroz integral','Arroz cocido','Pasta','Pasta integral','Pasta cocida','Quinoa','Quinoa cocida','Cuscús','Cuscús cocido','Pan integral','Pan',
    'Pan de hamburguesa integral','Pan de pita integral','Tortilla de trigo integral','Tortitas de arroz','Tortitas de maíz','Biscotes integrales','Base de pizza fina','Patata','Boniato','Maíz dulce',
    'Lentejas','Lentejas cocidas','Garbanzos','Garbanzos cocidos','Alubias cocidas'],
  prot: ['Pechuga de pollo','Contramuslo de pollo','Pechuga de pavo','Fiambre de pavo','Carne picada de pollo o pavo','Carne picada de ternera','Ternera magra','Lomo de cerdo','Lomo embuchado','Conejo','Jamón serrano',
    'Jamón cocido extra','Hamburguesa de pollo','Merluza','Bacalao desalado','Dorada','Salmón','Salmón ahumado','Atún al natural','Atún en aceite escurrido','Caballa','Sardinas','Gambas','Sepia','Calamar','Pulpo cocido','Pez espada','Mojama de atún','Mejillones','Surimi',
    'Huevo','Claras de huevo','Skyr natural','Queso fresco batido 0 %','Queso fresco batido sin lactosa','Proteína whey isolate','Yogur griego natural 0 %','Yogur alto en proteína','Flan alto en proteína','Natillas altas en proteína',
    'Batido de proteínas listo para beber','Queso fresco light','Queso fresco Burgos 0 %','Quesito fresco 0 %','Queso high protein','Queso cottage','Requesón','Mozzarella light','Proteína en polvo','Barrita de proteínas','Edamame'],
  gras: ['Aceite de oliva','Aguacate','Nueces','Frutos secos','Almendras','Anacardos','Avellanas','Nueces de Brasil','Cacahuetes','Crema de cacahuete','Semillas de chía','Semillas de calabaza','Aceitunas',
    'Chocolate negro 85 %','Mantequilla','Hummus','Queso fresco','Mozzarella','Parmesano','Queso curado'],
  fruta: ['Plátano','Manzana','Pera','Naranja','Mandarina','Kiwi','Fresas','Frutos rojos','Uvas','Melocotón','Piña','Piña en su jugo','Sandía','Melón','Mango','Cerezas','Fruta','Fruta pequeña','Dátiles','Pasas'],
  lact: ['Leche sin lactosa','Yogur natural sin lactosa','Leche semidesnatada','Leche desnatada','Leche entera','Bebida de soja','Yogur natural','Yogur griego'],
};
const _catBase = new Map(); Object.entries(FOOD_CAT_BASE).forEach(([k, ns]) => ns.forEach(n => _catBase.set(normEx(n), k)));
// Categoría automática por el macro que más kcal aporta (para tus productos sin categoría puesta)
function foodCatAuto(fd){
  const k = +fd.k || 0; if (k < 25) return '';
  const p = 4 * (+fd.p || 0) / k, c = 4 * (+fd.c || 0) / k, f = 9 * (+fd.f || 0) / k;
  if (p >= 0.4) return 'prot';
  if (f >= 0.55) return 'gras';
  if (c >= 0.6) return 'hc';
  return '';
}
// Categoría de un alimento: la que le pusiste tú, la de la tabla base o la automática
function foodCat(fd){
  if (!fd) return '';
  if (fd.cat === 'none') return '';
  if (fd.cat && fcatOf(fd.cat)) return fd.cat;
  return _catBase.get(normEx(fd.n)) ?? (fd.mine ? foodCatAuto(fd) : '');
}
/* ---------- Celiaquía e intolerancia a la lactosa ----------
   El coach lo marca en la Ficha del cliente: {clientId: {gluten: true, lactosa: true}}.
   Nivel de cada alimento: 2 = lo lleva (no se propone en los cambios), 1 = depende de la marca (se avisa de mirar la etiqueta), 0 = apto. */
const RESTR = {
  gluten: {l: 'Celiaquía (sin gluten)', s: 'sin gluten', w: 'gluten',
    y: ['Copos de avena','Muesli sin azúcar','Cereales corn flakes','Pasta','Pasta integral','Pasta cocida','Cuscús','Pan integral','Pan','Pan de hamburguesa integral','Pan de pita integral',
      'Tortilla de trigo integral','Pan rallado','Biscotes integrales','Base de pizza fina','Barrita de proteínas'],
    m: ['Crema de arroz','Fiambre de pavo','Jamón cocido extra','Hamburguesa de pollo','Lomo embuchado','Surimi','Proteína en polvo','Batido de proteínas listo para beber','Flan alto en proteína',
      'Natillas altas en proteína','Yogur alto en proteína','Chocolate negro 85 %','Kétchup','Mayonesa','Salsa de tomate','Crema de verduras','Gazpacho','Edamame','Hummus'],
    rx: /\b(pan|pasta|macarr|espagu|tallarin|fideo|trigo|cuscus|seitan|cebada|centeno|espelta|avena|muesli|cereal|biscote|pizza|galleta|bollo|croissant|harina|rebozad|empanad|pita|wrap)/},
  lactosa: {l: 'Intolerancia a la lactosa', s: 'sin lactosa', w: 'lactosa',
    y: ['Leche semidesnatada','Leche desnatada','Leche entera','Skyr natural','Queso fresco batido 0 %','Yogur natural','Yogur griego natural 0 %','Yogur griego','Yogur alto en proteína',
      'Flan alto en proteína','Natillas altas en proteína','Queso fresco','Queso fresco light','Queso fresco Burgos 0 %','Queso cottage','Requesón','Mozzarella light','Mozzarella','Queso tierno'],
    m: ['Proteína en polvo','Batido de proteínas listo para beber','Barrita de proteínas','Mantequilla','Crema de verduras','Fiambre de pavo','Jamón cocido extra'],
    rx: /\b(leche|yogur|skyr|queso|mozzarella|requeson|cottage|natilla|flan|nata|mantequilla|kefir|helado|batido|whey|proteina en polvo)/},
};
const restrAll = () => { try { return JSON.parse((S.settings || {}).diet_restrict || '{}') || {}; } catch(e){ return {}; } };
const restrOf = cid => Object.keys(RESTR).filter(k => (restrAll()[cid] || {})[k]);
function foodRisk(fd, r){
  const R = RESTR[r], n = normEx(fd.n);
  if (n.includes(normEx(R.s)) || (r === 'lactosa' && /bebida de|parmesano|queso curado|isolate/.test(n))) return 0;
  if (fd.mine) return R.rx.test(n) ? 1 : 0;                      // tus productos: por el nombre, y que lo confirmes en la etiqueta
  if (R.y.some(x => normEx(x) === n)) return 2;
  return R.m.some(x => normEx(x) === n) ? 1 : 0;
}
// Ingredientes de una opción que no van con sus restricciones: [{r, food, lvl}]
function optRisks(optText, rs){
  if (!rs || !rs.length) return [];
  const out = [];
  calcOption(optText).items.forEach(it => { const fd = it.food ? foodByName(it.food) : null; if (!fd) return;
    rs.forEach(r => { const lvl = foodRisk(fd, r); if (lvl) out.push({r, food: fd.n, lvl}); }); });
  return out;
}
// Sustituto directo de cada alimento que no pueden tomar (pasta -> pasta sin gluten, cuscús -> quinoa…)
const SUB_DIRECT = {
  gluten: {'Copos de avena': 'Copos de avena sin gluten', 'Muesli sin azúcar': 'Copos de avena sin gluten', 'Cereales corn flakes': 'Copos de avena sin gluten',
    'Pasta': 'Pasta sin gluten', 'Pasta integral': 'Pasta sin gluten', 'Pasta cocida': 'Pasta sin gluten', 'Cuscús': 'Quinoa',
    'Pan': 'Pan sin gluten', 'Pan integral': 'Pan sin gluten', 'Pan de hamburguesa integral': 'Pan sin gluten', 'Pan de pita integral': 'Pan sin gluten',
    'Tortilla de trigo integral': 'Pan sin gluten', 'Base de pizza fina': 'Pan sin gluten', 'Biscotes integrales': 'Tortitas de arroz'},
  lactosa: {'Leche semidesnatada': 'Leche sin lactosa', 'Leche desnatada': 'Leche sin lactosa', 'Leche entera': 'Leche sin lactosa',
    'Yogur natural': 'Yogur natural sin lactosa', 'Yogur griego': 'Yogur natural sin lactosa',
    'Skyr natural': 'Queso fresco batido sin lactosa', 'Queso fresco batido 0 %': 'Queso fresco batido sin lactosa', 'Yogur griego natural 0 %': 'Queso fresco batido sin lactosa',
    'Yogur alto en proteína': 'Queso fresco batido sin lactosa'},
};
const subDirect = (name, r) => { const t = (SUB_DIRECT[r] || {})[name]; return t ? foodByName(t) : null; };
// Etiqueta de cada alternativa apta en "Cambiar alimento": Certificado SG / Sin gluten / Sin lactosa / Mirar etiqueta
function restrTags(fd, rs){
  const out = new Set();
  rs.forEach(r => { const l = foodRisk(fd, r), cert = normEx(fd.n).includes(normEx(RESTR[r].s));
    out.add(l === 1 ? '<span class="rtag w">⚠ Mirar etiqueta</span>' : cert ? `<span class="rtag c">${r === 'gluten' ? 'Certificado SG' : 'Sin lactosa'}</span>` : `<span class="rtag">${r === 'gluten' ? 'Sin gluten' : 'Sin lactosa'}</span>`); });
  return [...out].join('');
}
// Aviso al elegir un alimento que necesita etiqueta (certificado sin gluten o que depende de la marca)
function restrLabelWarn(fd, rs){
  const out = [];
  if (rs.includes('gluten') && (foodRisk(fd, 'gluten') === 1 || normEx(fd.n).includes('sin gluten')))
    out.push('Verifica que la etiqueta diga "sin gluten" (o lleve la espiga barrada): puede tener trazas por contaminación cruzada.');
  if (rs.includes('lactosa') && foodRisk(fd, 'lactosa') === 1) out.push('Verifica que la etiqueta diga "sin lactosa".');
  return out;
}
// Adapta una opción: cada alimento que no puede tomar pasa a su sustituto directo con las MISMAS kcal.
// Devuelve {txt, changes: [{from, to, k0, k1, p0, p1}], left: [alimentos que siguen sin sustituto]}
function adaptOption(optText, rs){
  let txt = String(optText || ''); const changes = [], left = [];
  for (let guard = 0; guard < 8; guard++){
    const it = swapItems(txt).find(x => rs.some(r => foodRisk(x.fd, r) === 2 && subDirect(x.fd.n, r)));
    if (!it) break;
    const r = rs.find(r => foodRisk(it.fd, r) === 2 && subDirect(it.fd.n, r));
    let to = subDirect(it.fd.n, r);
    if (rs.some(x => foodRisk(to, x) === 2)){ const r2 = rs.find(x => x !== r && foodRisk(to, x) === 2); to = (r2 && subDirect(to.n, r2)) || null; }
    const eq = to && swapEquiv(it, to, 'k'); if (!eq) break;
    const nt = swapApply(txt, it, eq.txt); if (nt === txt) break;
    changes.push({from: it.txt, to: eq.txt, k0: it.k, k1: eq.k, p0: it.p, p1: eq.p}); txt = nt;
  }
  optRisks(txt, rs).filter(x => x.lvl === 2).forEach(x => { if (!left.includes(x.food)) left.push(x.food); });
  return {txt, changes, left};
}
const risksHTML = (risks, forClient) => risks.length ? `<div class="risk">${risks.map(x => {
  const R = RESTR[x.r], alt = subDirect(x.food, x.r) || [`${x.food} ${R.s}`, `${x.food.split(' ')[0]} ${R.s}`].map(findFood).find(f => f && normEx(f.n).includes(normEx(R.s)));
  return x.lvl === 2
    ? `<span class="rk2">Lleva ${R.w}: ${esc(x.food.toLowerCase())}${alt ? `. ${forClient ? 'Tómalo' : 'Usa'} ${esc(alt.n.toLowerCase())}` : forClient ? `. Cámbialo con "Cambiar alimento"` : ''}</span>`
    : `<span class="rk1">${esc(x.food)}: mira que la etiqueta diga "${R.s}"</span>`; }).join('')}</div>` : '';
// Lista de alimentos (sin repetir) de una categoría
function foodsInCat(cat){
  const seen = new Map();
  foodIndex().forEach(e => { if (!seen.has(e.fd.n) && foodCat(e.fd) === cat) seen.set(e.fd.n, e.fd); });
  return [...seen.values()].sort((a, b) => a.n.localeCompare(b.n, 'es'));
}
// Gramos redondeados: de 5 en 5 a partir de 30 g, de 1 en 1 por debajo (aceite, frutos secos…); si redondear desvía las kcal más de un 5 %, de 1 en 1
const roundG = g => { const r = g >= 30 ? Math.max(5, Math.round(g / 5) * 5) : Math.max(1, Math.round(g)); return Math.abs(r - g) / g > 0.05 ? Math.max(1, Math.round(g)) : r; };
// Nombre que escribe la app para el alimento nuevo, comprobando que luego se reconoce como ese mismo alimento
function swapName(fd){
  const cands = [fd.n, ...String(fd.al || '').split('|')].map(s => s.trim()).filter(Boolean);
  for (const c of cands){ const back = findFood(c); if (back && back.n === fd.n) return c.toLowerCase().replace(/\s+%/g, '%'); }
  return fd.n.toLowerCase();
}
// Alimentos que se cuentan por piezas: [singular, plural]. Se usan unidades enteras solo si no desvían las kcal más de un 5 %
const SWAP_UNITS = {
  'huevo': ['huevo', 'huevos'], 'claras de huevo': ['clara de huevo', 'claras de huevo'],
  'atun al natural': ['lata de atún al natural', 'latas de atún al natural'], 'atun en aceite escurrido': ['lata de atún en aceite', 'latas de atún en aceite'],
  'yogur alto en proteina': ['yogur alto en proteína', 'unidades de yogur alto en proteína'], 'yogur griego natural 0 %': ['yogur griego 0%', 'unidades de yogur griego 0%'],
  'skyr natural': ['tarrina de skyr', 'tarrinas de skyr'], 'flan alto en proteina': ['flan proteico', 'flanes proteicos'],
  'natillas altas en proteina': ['natillas altas en proteína', 'unidades de natillas altas en proteína'],
  'tortitas de arroz': ['tortita de arroz', 'tortitas de arroz'], 'tortitas de maiz': ['tortita de maíz', 'tortitas de maíz'],
  'barrita de proteinas': ['barrita de proteínas', 'barritas de proteínas'], 'hamburguesa de pollo': ['hamburguesa de pollo', 'hamburguesas de pollo'],
};
// Crudo o cocido, para avisar si se cambia uno por otro (arroz en crudo por arroz cocido)
const swapState = fd => { const n = normEx(fd.n); return /cocid|de bote|conserva/.test(n) ? 'cocido' : /^(arroz|pasta|quinoa|cuscus|copos|lentejas$|garbanzos$)/.test(n) ? 'crudo' : ''; };
// Parecido de macros (reparto de kcal entre P, H y G): cuanto menor, más se parecen
const macroShape = fd => { const k = 4 * fd.p + 4 * fd.c + 9 * fd.f || 1; return [4 * fd.p / k, 4 * fd.c / k, 9 * fd.f / k]; };
const shapeDist = (a, b) => { const x = macroShape(a), y = macroShape(b); return x.reduce((s, v, i) => s + Math.abs(v - y[i]), 0); };
// Cantidad equivalente de "fd" para un ingrediente (por kcal o por el macro principal de la categoría)
function swapEquiv(item, fd, by = 'k'){
  const ref = by === 'k' ? item.k : item[by];
  const per = +fd[by] || 0;
  if (!(ref > 0) || !(per > 0) || !isFinite(ref) || !isFinite(per)) return null;
  const exact = ref / per * 100;
  if (!isFinite(exact) || exact <= 0) return null;
  const mk = g => ({fd, g, k: fd.k * g / 100, p: fd.p * g / 100, c: fd.c * g / 100, f: fd.f * g / 100});
  const nm = SWAP_UNITS[normEx(fd.n)];
  if (nm && fd.u){                              // piezas enteras si cuadran las kcal
    const n = Math.max(1, Math.round(exact / fd.u)), r = mk(n * fd.u);
    if (Math.abs(r.k - fd.k * exact / 100) / (fd.k * exact / 100) <= 0.05){
      r.pieces = n; r.unitsTxt = `${n} ${n === 1 ? nm[0] : nm[1]}`; r.txt = r.unitsTxt; r.label = `${n} ${n === 1 ? 'unidad' : 'unidades'}`; return r;
    }
  }
  const r = mk(roundG(exact));
  const units = fd.u ? Math.round(r.g / fd.u * 2) / 2 : 0;
  // La pista de unidades solo si cuadra con los gramos al 5 % (como las piezas enteras): si no, "(1 unidad)" engaña
  r.units = units >= 0.5 && units <= 12 && fd.u >= 8 && !/arroz/.test(normEx(fd.n)) && Math.abs(units * fd.u - r.g) / r.g <= 0.05 ? units : 0;
  r.unitsTxt = !r.units ? '' : r.units === 0.5 ? 'media unidad' : r.units === 1 ? '1 unidad' : `unas ${fmtNum(r.units)} unidades`;
  r.txt = `${r.g} g de ${swapName(fd)}${r.units ? ` (${r.unitsTxt})` : swapState(fd) === 'crudo' ? ' (en crudo)' : ''}`;
  r.label = `${r.g} g`;
  return r;
}
// Avisos al cambiar: macro principal que baja, otro macro que cambia mucho, crudo/cocido, ración muy distinta, etiqueta rara
function swapWarns(it, r, by = 'k'){
  const out = [], cat = fcatOf(it.cat), M = {p: 'proteína', c: 'hidratos', f: 'grasa'};
  const frase = (m, up) => m === 'c' ? `${up ? 'Suben' : 'Bajan'} los hidratos` : `${up ? 'Sube' : 'Baja'} la ${M[m]}`;
  ['p', 'c', 'f'].forEach(m => {
    const a = it[m], d = r[m], dl = d - a;
    if (m === cat.m){ if (by === 'k' && a > 0 && -dl / a > 0.15) out.push(`${frase(m, false)}: de ${Math.round(a)} a ${Math.round(d)} g.`); }
    else if (Math.abs(dl) >= 5 && Math.abs(dl) / Math.max(a, 1) >= 0.5) out.push(`${frase(m, dl > 0)}: de ${Math.round(a)} a ${Math.round(d)} g.`);
  });
  if (by !== 'k' && Math.abs(r.k - it.k) / it.k > 0.15) out.push(`Al igualar ${cat.m === 'c' ? 'los hidratos' : 'la ' + M[cat.m]}, cambian las kcal: ${Math.round(r.k - it.k) > 0 ? '+' : ''}${Math.round(r.k - it.k)} kcal.`);
  const s1 = swapState(it.fd), s2 = swapState(r.fd);
  if (s1 && s2 && s1 !== s2) out.push(`El original se pesa en ${s1} y este en ${s2}: pésalo así.`);
  const ratio = it.g ? r.g / it.g : 1;
  if (ratio >= 2) out.push(`La ración es ${fmtNum(Math.round(ratio * 10) / 10)} veces más grande: abulta más con las mismas kcal.`);
  if (ratio <= 0.5) out.push('La ración es mucho más pequeña: sacia menos.');
  const kk = 4 * r.fd.p + 4 * r.fd.c + 9 * r.fd.f;
  // Solo si los macros suman MÁS que las kcal: si suman menos puede ser fibra no contada en los hidratos (chía)
  if (r.fd.k >= 30 && (kk - r.fd.k) / r.fd.k > 0.2) out.push(`Las kcal de «${r.fd.n}» no cuadran con sus macros: revisa la etiqueta.`);
  return out;
}
// Ingredientes de una opción que se pueden cambiar (con cantidad, reconocidos y con categoría)
function swapItems(optText){
  const o = calcOption(optText);
  return o.items.map(it => { const fd = it.food ? foodByName(it.food) : null; return {...it, fd, cat: foodCat(fd)}; })
    .filter(it => it.fd && it.cat && !it.miss && !it.free && it.k > 0);
}
// Cambia en el texto de la opción el ingrediente por el nuevo
function swapApply(optText, item, newTxt){
  const s = String(optText || '');
  // Lo que va delante de la cantidad se queda ("Ensalada con 1/2 aguacate" -> "Ensalada con 75 g de …")
  const pre = (item.txt.match(/^([^\d½¼]*?\b(?:con|de|y|:)\s+)(?=\d|½|¼)/i) || [])[1];
  if (pre && !/^\s*$/.test(pre)) newTxt = pre + newTxt;
  // El paréntesis que iba justo detrás del alimento viejo ("(en crudo)", "(35 g)") era suyo: se quita
  const tail = r => r.replace(/^\s*\([^)]*\)/, '');
  // La aparición buena es la que no va pegada a otro número ni seguida de más palabras del alimento:
  // en "70 g de arroz integral + 70 g de arroz", cambiar el arroz no debe tocar el integral.
  let i = -1;
  for (let from = 0; ;){
    const j = s.indexOf(item.txt, from); if (j < 0) break;
    const before = j ? s[j - 1] : '', after = s.slice(j + item.txt.length);
    if (!/[0-9a-záéíóúñ]/i.test(before) && !/^[0-9a-záéíóúñ]/i.test(after) && !/^\s+(?!(?:con|o|y|en)\s+\d)[a-záéíóúñ]/i.test(after)){ i = j; break; }
    from = j + 1;
  }
  if (i < 0) i = s.indexOf(item.txt);
  if (i >= 0) return s.slice(0, i) + newTxt + tail(s.slice(i + item.txt.length));
  // Cantidad entre paréntesis tras el alimento: "Tostada integral (35 g)" se calcula como "35 g de Tostada integral",
  // así que ese texto no aparece tal cual en la opción y hay que buscar la forma con paréntesis.
  const m = item.txt.match(/^(\d+(?:[.,]\d+)?)\s*(g|ml)\s+de\s+(.+)$/i);
  if (m){
    const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const qty = escRe(m[1]) + '\\s*' + m[2];
    const rx = new RegExp(escRe(m[3].trim()) + '\\s*\\(\\s*(?:unos\\s+|aprox\\.?\\s+)?' + qty + '\\s*\\)', 'i');
    const hit = s.match(rx);
    if (hit) return s.slice(0, hit.index) + newTxt + s.slice(hit.index + hit[0].length);
    // El alimento va con otro nombre ("Maíz (50 g)"): se busca el paréntesis con su cantidad y se comprueba el alimento
    const rx2 = new RegExp('(^|[+;,]\\s*)([^+,;()]+?)\\s*\\(\\s*(?:unos\\s+|aprox\\.?\\s+)?' + qty + '\\s*\\)', 'gi');
    let h;
    while ((h = rx2.exec(s))){
      const fd = findFood(h[2]);
      if (fd && item.fd && fd.n === item.fd.n) return s.slice(0, h.index) + h[1] + newTxt + s.slice(h.index + h[0].length);
    }
  }
  const plain = s.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ');
  const j = plain.indexOf(item.txt);
  return j >= 0 ? plain.slice(0, j) + newTxt + plain.slice(j + item.txt.length) : s;
}
// Texto de la opción con los cambios aplicados, calculados SIEMPRE desde el ingrediente original del coach
// ch = {índice del ingrediente: {n: nombre del alimento nuevo, by: 'k' | 'p' | 'c' | 'f'}}
function swapBuild(orig, ch){
  const items = swapItems(orig); let t = orig;
  Object.entries(ch || {}).forEach(([i, x]) => { const it = items[+i], fd = it && foodsInCat(it.cat).find(f => f.n === x.n);
    const r = fd && fd.n !== it.fd.n && swapEquiv(it, fd, x.by || 'k'); if (r) t = swapApply(t, it, r.txt); });
  return t;
}
// Ventana de cambio.
//  - Cliente: opts.ch con los cambios de hoy; cada cambio se calcula desde la opción original. onDone(texto, 'use', ch)
//  - Coach: parte del texto actual de la casilla. onDone(texto, 'replace' | 'add')
function swapModal(optText, opts = {}){
  const items = swapItems(optText);
  if (!items.length) return toast('En esta opción no hay alimentos que se puedan cambiar (necesitan cantidad y estar en la tabla).', 3500);
  const ch = {...(opts.ch || {})}, rs = restrOf(opts.cid);
  const curOf = i => { const x = ch[i], it = items[i]; if (!x) return null; const fd = foodsInCat(it.cat).find(f => f.n === x.n); return fd ? swapEquiv(it, fd, x.by || 'k') : null; };
  let st = {it: items.length === 1 ? 0 : -1, by: 'k', q: '', pick: null};
  modal('<div id="swBox"></div>', (m, close) => {
    const box = m.querySelector('#swBox');
    const draw = () => {
      if (st.it < 0){
        box.innerHTML = `<h2>Cambiar un alimento</h2><p class="small muted">Elige el alimento que quieres cambiar. Te calculo la cantidad de otro de su mismo grupo con las mismas kcal.</p>
          <div class="list" style="margin-top:10px">${items.map((it, i) => { const cur = curOf(i); return `<button class="card swrow" data-swit="${i}"><b>${esc(cur ? cur.txt : it.txt)}</b>
            <div class="small muted">${cur ? `En el plan: ${esc(it.txt)} · ` : ''}${esc(fcatOf(it.cat).l)} · ${Math.round(it.k)} kcal · P ${Math.round(it.p)} · H ${Math.round(it.c)} · G ${Math.round(it.f)}</div></button>`; }).join('')}</div>
          <button class="btn light block" style="margin-top:12px" data-swx>Cerrar</button>`;
      } else if (!st.pick){
        const it = items[st.it], cat = fcatOf(it.cat), cur = curOf(st.it);
        // Ordenadas por parecido de macros con el original (para el pollo, primero pavo, merluza…)
        const rows = foodsInCat(it.cat).filter(fd => fd.n !== it.fd.n && !rs.some(r => foodRisk(fd, r) === 2)).sort((a, b) => shapeDist(a, it.fd) - shapeDist(b, it.fd))
          .map(fd => swapEquiv(it, fd, st.by)).filter(Boolean)
          .filter(r => !st.q || normEx(r.fd.n + ' ' + r.fd.al).includes(normEx(st.q)));
        const dif = (a, b) => { const d = Math.round(a - b); return d ? ` <span class="${Math.abs(d) >= 5 ? 'swd' : 'muted'}">(${d > 0 ? '+' : ''}${d})</span>` : ''; };
        box.innerHTML = `<h2>Cambiar ${esc(it.fd.n.toLowerCase())}</h2>
          <div class="card cream small" style="margin:6px 0 10px"><b>En el plan:</b> ${esc(it.txt)}<br>${Math.round(it.k)} kcal · P ${Math.round(it.p)} · H ${Math.round(it.c)} · G ${Math.round(it.f)}
            ${cur ? `<div style="margin-top:6px"><b>Hoy:</b> ${esc(cur.txt)} <button class="lnk" data-sworig>Volver al del plan</button></div>` : ''}</div>
          ${cat.m ? `<div class="seg" style="margin-bottom:8px"><button class="${st.by === 'k' ? 'on' : ''}" data-swby="k">Mismas kcal</button><button class="${st.by === cat.m ? 'on' : ''}" data-swby="${cat.m}">Misma ${esc(cat.ml.toLowerCase())}</button></div>` : ''}
          ${rs.length ? `<p class="tiny" style="margin:0 0 8px"><b>${rs.map(r => RESTR[r].s).join(' y ')}:</b> solo salen alimentos ${rs.map(r => RESTR[r].s).join(' y ')}. Los de "Mirar etiqueta" dependen de la marca.</p>` : ''}
          <input class="in" id="swQ" placeholder="Buscar en ${esc(cat.l.toLowerCase())}" value="${esc(st.q)}" style="margin-bottom:8px">
          <div class="list" id="swList">${rows.map(r => `<button class="card swrow" data-swpick="${esc(r.fd.n)}"><div class="row between" style="gap:8px">
            <span><b>${esc(r.fd.n)}</b>${rs.length ? ` ${restrTags(r.fd, rs)}` : ''}</span><b class="swg">${esc(r.pieces ? r.unitsTxt : r.label)}</b></div>
            <div class="small muted">${r.pieces ? `${r.g} g · ` : r.units ? `≈ ${r.unitsTxt} · ` : ''}${Math.round(r.k)} kcal${dif(r.k, it.k)} · P ${Math.round(r.p)}${cat.m === 'p' ? dif(r.p, it.p) : ''} · H ${Math.round(r.c)}${cat.m === 'c' ? dif(r.c, it.c) : ''} · G ${Math.round(r.f)}${cat.m === 'f' ? dif(r.f, it.f) : ''}${swapWarns(it, r, st.by).length ? ' · <span class="swd">ver aviso</span>' : ''}</div></button>`).join('') || '<p class="muted small center">No hay alimentos con ese nombre.</p>'}</div>
          <div class="grid2" style="margin-top:12px">${items.length > 1 ? '<button class="btn light" data-swback>Otro alimento</button>' : '<span></span>'}<button class="btn light" data-swx>Cerrar</button></div>`;
        const q = box.querySelector('#swQ');
        q.oninput = () => { st.q = q.value; const pos = q.selectionStart; draw(); const q2 = box.querySelector('#swQ'); q2.focus(); q2.setSelectionRange(pos, pos); };
      } else {
        const it = items[st.it], r = st.pick, ch2 = {...ch, [st.it]: {n: r.fd.n, by: st.by}};
        const before = opts.coach ? optText : swapBuild(optText, ch), txt = opts.coach ? swapApply(optText, it, r.txt) : swapBuild(optText, ch2);
        const a = calcOption(before), b = calcOption(txt), warns = [...restrLabelWarn(r.fd, rs), ...swapWarns(it, r, st.by)];
        box.innerHTML = `<h2>Así queda la opción</h2>
          <div class="card small" style="margin:8px 0"><div class="muted" style="text-decoration:line-through">${esc(it.txt)}</div><b>${esc(r.txt)}</b>${r.pieces ? ` <span class="muted">(${r.g} g)</span>` : ''}</div>
          ${warns.length ? `<div class="card small swwarn" style="margin-bottom:8px">${warns.map(w => `<div>${esc(w)}</div>`).join('')}</div>` : ''}
          <div class="card cream small" style="margin-bottom:8px">${esc(txt)}</div>
          <div class="small"><span class="muted">Antes:</span> ${macroTxt(a)}<br><b>Ahora: ${macroTxt(b)}</b></div>
          <div class="stack" style="margin-top:14px">
            ${opts.coach ? `<button class="btn gold block" data-swdo="replace">${icon('check')} Cambiar en esta opción</button><button class="btn block" data-swdo="add">${icon('plus')} Añadir como opción nueva</button>`
              : `<button class="btn gold block" data-swdo="use">${icon('check')} Comer esto hoy</button>`}
            <div class="grid2"><button class="btn light" data-swredo>Elegir otro</button><button class="btn light" data-swx>Cerrar</button></div></div>`;
      }
    };
    box.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.swx !== undefined) return close();
      if (t.dataset.swit !== undefined){ st.it = +t.dataset.swit; st.q = ''; st.by = (ch[st.it] && ch[st.it].by) || 'k'; return draw(); }
      if (t.dataset.swback !== undefined){ st.it = -1; return draw(); }
      if (t.dataset.swby){ st.by = t.dataset.swby; return draw(); }
      if (t.dataset.swpick){ const it = items[st.it], fd = foodsInCat(it.cat).find(x => x.n === t.dataset.swpick); st.pick = fd && swapEquiv(it, fd, st.by); return draw(); }
      if (t.dataset.swredo !== undefined){ st.pick = null; return draw(); }
      if (t.dataset.sworig !== undefined){ delete ch[st.it]; close(); opts.onDone && opts.onDone(swapBuild(optText, ch), 'use', {...ch}); return; }
      if (t.dataset.swdo){
        if (opts.coach){ close(); opts.onDone && opts.onDone(swapApply(optText, items[st.it], st.pick.txt), t.dataset.swdo); return; }
        ch[st.it] = {n: st.pick.fd.n, by: st.by}; close(); opts.onDone && opts.onDone(swapBuild(optText, ch), 'use', {...ch});
      }
    });
    draw();
  });
}
// Cambios del cliente: por día, en el móvil y dentro de lo que marca (meal_picks) para que lo vea el coach
const swapKey = () => `jpr-swaps-${S.me?.id}-${today()}`;
const swapsGet = () => { try { return JSON.parse(localStorage.getItem(swapKey()) || '{}'); } catch(e){ return {}; } };
const swapsSet = s => { try { localStorage.setItem(swapKey(), JSON.stringify(s)); } catch(e){} };
/* Comida saltada hoy y alimentos extra por código de barras: solo del día, en el móvil y en
   meal_picks (_skipped/_extras) para que lo vea el coach. Nunca tocan el plan guardado. */
const skipKey = () => `jpr-skip-${S.me?.id}-${today()}`;
const skipGet = () => { try { return JSON.parse(localStorage.getItem(skipKey()) || '{}'); } catch(e){ return {}; } };
const skipSet = v => { try { localStorage.setItem(skipKey(), JSON.stringify(v)); } catch(e){} };
const extraKey = () => `jpr-extras-${S.me?.id}-${today()}`;
const extraGet = () => { try { return JSON.parse(localStorage.getItem(extraKey()) || '{}'); } catch(e){ return {}; } };
const extraSet = v => { try { localStorage.setItem(extraKey(), JSON.stringify(v)); } catch(e){} };
// Reparto proporcional a las kcal de cada comida restante (editable en % antes de aplicar)
function skipShares(src, rest){
  const tot = rest.reduce((a, r) => a + (r.avg.k || 0), 0);
  return rest.map(r => { const pc = tot > 0 ? (r.avg.k || 0) / tot * 100 : 100 / rest.length;
    return {mi: r.mi, pc, k: src.k * pc / 100, p: src.p * pc / 100}; });
}
function skipModal(mi){
  const nut = S.cache.nut, meal = nut?.meals?.[mi]; if (!meal) return;
  const calcs = nut.meals.map(m => calcMeal(m.options || []));
  const pick = picksGet()[mi];
  const src = pick != null && calcs[mi].ops[pick]?.k > 0 ? calcs[mi].ops[pick] : calcs[mi].avg;
  if (!src.k) return toast('Esta comida no tiene kcal calculadas, no puedo repartirla.', 4000);
  const sk = skipGet();
  const rest = nut.meals.map((m, i) => ({m, i, avg: calcs[i].avg}))
    .filter(r => r.i > mi && !mealSkips(r.m) && !sk[r.i] && (r.m.options || []).length)
    .map(r => ({mi: r.i, name: r.m.name, avg: r.avg}));
  if (!rest.length) return toast('No quedan comidas hoy para repartir. Si la saltas, no pasa nada: sigue mañana con tu plan.', 5000);
  const def = skipShares(src, rest);
  modal(`<h2>Me he saltado esta comida</h2>
    <p class="small muted">${esc(meal.name)}: <b>${Math.round(src.k)} kcal · P ${Math.round(src.p)} g</b>${pick != null ? ' (la opción que tenías marcada)' : ' (media de las opciones)'}. Te lo reparto entre las comidas que quedan hoy. Tu plan no cambia y puedes deshacerlo cuando quieras.</p>
    <div class="stack" style="margin:12px 0">${rest.map((r, i) => `<label class="f">${esc(r.name)} <span class="muted">(media ${Math.round(r.avg.k)} kcal)</span>
      <span class="row" style="gap:8px"><input class="in" style="max-width:90px" inputmode="numeric" data-pc="${i}" value="${Math.round(def[i].pc)}"><span class="small muted">% · <b data-out="${i}"></b></span></span></label>`).join('')}</div>
    <p class="small" data-msg></p>
    <div class="grid2" style="margin-top:10px"><button class="btn light" data-x="no">Cancelar</button><button class="btn gold" data-x="ok">Repartir así</button></div>`,
  (m, close) => {
    const upd = () => { let sum = 0; rest.forEach((r, i) => { const pc = num(m.querySelector(`[data-pc="${i}"]`).value) || 0; sum += pc;
      m.querySelector(`[data-out="${i}"]`).textContent = `+${Math.round(src.k * pc / 100)} kcal · +${Math.round(src.p * pc / 100)} g proteína`; });
      m.querySelector('[data-msg]').innerHTML = Math.abs(sum - 100) < 1 ? '<span class="muted">Suma 100 %. Perfecto.</span>' : `<span class="swd">Los porcentajes suman ${Math.round(sum)} %: tienen que sumar 100 %.</span>`;
      return sum; };
    m.querySelectorAll('[data-pc]').forEach(x => x.oninput = upd); upd();
    m.querySelector('[data-x=no]').onclick = close;
    m.querySelector('[data-x=ok]').onclick = () => { if (Math.abs(upd() - 100) >= 1) return;
      const shares = {}; rest.forEach((r, i) => { const pc = num(m.querySelector(`[data-pc="${i}"]`).value) || 0;
        if (pc > 0) shares[r.mi] = {pc: Math.round(pc), k: Math.round(src.k * pc / 100), p: Math.round(src.p * pc / 100)}; });
      const all = skipGet(); all[mi] = {meal: meal.name, k: Math.round(src.k), p: Math.round(src.p), shares}; skipSet(all);
      const p = picksGet(); delete p[mi]; try { localStorage.setItem(pickKey(), JSON.stringify(p)); } catch(e){}
      picksSend(0); close(); render(); toast('Repartido entre las comidas que quedan hoy'); };
  }, {esc: true});
}
/* Código de barras gratis con Open Food Facts (sin clave ni pago). Cámara con BarcodeDetector
   donde el navegador lo trae; en iPhone Safari puede no estar, por eso siempre hay código manual. */
async function offProduct(code){
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_es,brands,nutriments,serving_quantity`);
  if (!r.ok) throw new Error('No he podido consultar el producto. Revisa la conexión.');
  const j = await r.json();
  if (j.status !== 1 || !j.product) throw new Error('Ese código no está en Open Food Facts. Puedes escribir los datos a mano abajo.');
  const n = j.product.nutriments || {};
  return {name: [j.product.product_name_es || j.product.product_name, j.product.brands].filter(Boolean).join(' · ') || 'Producto',
    k: num(n['energy-kcal_100g']), p: num(n.proteins_100g), c: num(n.carbohydrates_100g), f: num(n.fat_100g),
    serving: num(j.product.serving_quantity)};
}
function barcodeModal(){
  const nut = S.cache.nut; if (!nut?.meals?.length) return toast('Todavía no tienes plan de alimentación.');
  let stream = null, stop = false;
  modal(`<h2>Escanear código de barras</h2>
    <p class="small"><b>En iPhone:</b> escribe el código a mano.<br><b>En Android:</b> puedes escanearlo con la cámara.</p>
    <p class="small muted">Los datos salen de Open Food Facts y los revisas antes de añadirlos a tu comida de hoy. Tu plan no cambia.</p>
    <video data-vid playsinline muted style="width:100%;border-radius:14px;display:none;background:#000;aspect-ratio:4/3;object-fit:cover"></video>
    <p class="small muted" data-cam></p>
    <div class="row" style="gap:8px;margin:10px 0"><input class="in grow" data-code inputmode="numeric" placeholder="Código de barras (ej. 8410…)">
    <button class="btn" data-x="look">Buscar</button></div>
    <div data-form></div>`, (m, close) => {
    const vid = m.querySelector('[data-vid]'), camMsg = m.querySelector('[data-cam]'), form = m.querySelector('[data-form]');
    const endCam = () => { stop = true; stream?.getTracks().forEach(t => t.stop()); };
    const origClose = close; // cerrar también para la cámara
    m.addEventListener('click', e => { if (e.target === m) endCam(); });
    const showForm = (prod, code) => {
      endCam(); vid.style.display = 'none';
      const grams = prod.serving > 0 ? Math.round(prod.serving) : 100;
      form.innerHTML = `<div class="stack">
        <label class="f">Producto<input class="in" data-f="name" value="${esc(prod.name)}"></label>
        <div class="grid2"><label class="f">Cantidad que comes (g)<input class="in" data-f="g" inputmode="decimal" value="${grams}"></label>
        <label class="f">Añadir a<select class="in" data-f="mi">${nut.meals.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('')}</select></label></div>
        <p class="small muted" style="margin:0">Por 100 g (revisa la etiqueta, a veces falta algún dato):</p>
        <div class="grid4">${[['k','Kcal'],['p','Proteína'],['c','Hidratos'],['f','Grasa']].map(([k, l]) =>
          `<label class="f">${l}<input class="in" data-f="${k}" inputmode="decimal" value="${prod[k] ?? ''}" placeholder="—"></label>`).join('')}</div>
        <p class="small" data-total></p>
        <div class="grid2"><button class="btn light" data-x="cancel">Cancelar</button><button class="btn gold" data-x="add">Añadir a mi comida</button></div></div>`;
      const val = k => num(form.querySelector(`[data-f="${k}"]`).value);
      const upd = () => { const g = val('g') || 0, t = x => val(x) == null ? '—' : Math.round(val(x) * g / 100);
        form.querySelector('[data-total]').innerHTML = `<b>Te suma hoy: ${t('k')} kcal · P ${t('p')} · H ${t('c')} · G ${t('f')}</b>`; };
      form.querySelectorAll('[data-f]').forEach(x => x.oninput = upd); upd();
      form.querySelector('[data-x=cancel]').onclick = () => { endCam(); origClose(); };
      form.querySelector('[data-x=add]').onclick = () => {
        const g = val('g'); if (!g || g <= 0) return toast('Pon la cantidad en gramos.');
        if (val('k') == null) return toast('Faltan las kcal por 100 g: cópialas de la etiqueta.');
        const mi = form.querySelector('[data-f="mi"]').value;
        const item = {name: form.querySelector('[data-f="name"]').value.trim() || 'Producto', code: code || '', g: Math.round(g),
          k: Math.round(val('k') * g / 100), p: val('p') == null ? null : Math.round(val('p') * g / 100),
          c: val('c') == null ? null : Math.round(val('c') * g / 100), f: val('f') == null ? null : Math.round(val('f') * g / 100)};
        const all = extraGet(); (all[mi] = all[mi] || []).push(item); extraSet(all);
        picksSend(0); endCam(); origClose(); render(); toast('Añadido a tu comida de hoy'); };
    };
    const look = async code => { code = String(code || '').replace(/\D/g, '');
      if (code.length < 8) return toast('Escribe el código completo del producto.');
      form.innerHTML = '<p class="small muted">Buscando el producto…</p>';
      try { showForm(await offProduct(code), code); }
      catch(e){ form.innerHTML = `<p class="small swd">${esc(e.message)}</p>`; showForm({name: '', k: null, p: null, c: null, f: null, serving: null}, code); } };
    m.querySelector('[data-x=look]').onclick = () => look(m.querySelector('[data-code]').value);
    (async () => {
      if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia){
        camMsg.textContent = 'En iPhone escribe el código a mano. En Android puedes escanearlo con la cámara.'; return; }
      try {
        const det = new BarcodeDetector({formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128']});
        stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}});
        vid.srcObject = stream; vid.style.display = 'block'; await vid.play();
        camMsg.textContent = 'Apunta al código de barras…';
        while (!stop){ const codes = await det.detect(vid).catch(() => []);
          if (codes.length){ m.querySelector('[data-code]').value = codes[0].rawValue; endCam(); look(codes[0].rawValue); break; }
          await new Promise(r => setTimeout(r, 350)); }
      } catch(e){ camMsg.textContent = 'No he podido abrir la cámara. Escribe el código a mano.'; }
    })();
  }, {esc: true, onClose: () => { stop = true; stream?.getTracks().forEach(t => t.stop()); }});
}

/* ---------- Revisión del plan (coach): botón en Entreno y en Alimentación ----------
   Alimentación: cada opción reconocida entera por la calculadora, kcal/macros por comida y día,
   y que cada alimento cambiable tenga equivalentes de su grupo que cuadren en kcal.
   Entreno: cada ejercicio con vídeo enlazado y enlace que responde, series/reps/descanso puestos. */
function reviewFoodPlan(p){
  const errs = [], warns = [], lines = [];
  const meals = (p.meals || []).filter(m => mealOptsClean(m).length);
  if (!meals.length) errs.push('El plan no tiene comidas con opciones.');
  let nOpt = 0, nSwap = 0;
  (p.meals || []).forEach(m => {
    const opts = mealOptsClean(m);
    if (!opts.length){ if ((m.name || '').trim()) warns.push(`«${m.name}» no tiene opciones.`); return; }
    const r = calcMeal(opts);
    opts.forEach((o, i) => {
      nOpt++;
      const c = r.ops[i];
      if (!c.items.length || !c.k) errs.push(`${m.name}, opción ${i + 1}: no se puede calcular. «${o}»`);
      c.miss.forEach(it => errs.push(`${m.name}, opción ${i + 1}: no reconozco «${it.txt}» (${it.miss}). Opción: «${o}»`));
      if (c.partial) warns.push(`${m.name}, opción ${i + 1}: ${Math.round(c.k)} kcal, parece incompleta (un solo ingrediente y menos de la mitad que las demás)${c.partialOut ? `; queda fuera de la media de la comida (${Math.round(r.avg.k)} kcal)` : ''}. «${o}»`);
      else if (c.off) warns.push(`${m.name}, opción ${i + 1}: ${Math.round(c.k)} kcal, lejos de la media de la comida (${Math.round(r.avg.k)} kcal). «${o}»`);
      // Equivalencias: cada alimento cambiable debe tener alternativas de su grupo que cuadren en kcal (±6 %)
      swapItems(o).forEach(it => {
        nSwap++;
        const alts = foodsInCat(it.cat).filter(fd => fd.n !== it.fd.n);
        const ok = alts.filter(fd => { const e = swapEquiv(it, fd, 'k'); return e && Math.abs(e.k - it.k) / it.k <= 0.06; });
        if (!alts.length) errs.push(`${m.name}, opción ${i + 1}: «${it.fd.n}» no tiene alimentos de su grupo para cambiarlo.`);
        else if (!ok.length) errs.push(`${m.name}, opción ${i + 1}: ningún equivalente de «${it.fd.n}» cuadra en kcal (${Math.round(it.k)} kcal).`);
        const kk = 4 * it.fd.p + 4 * it.fd.c + 9 * it.fd.f;
        if (it.fd.k >= 30 && (kk - it.fd.k) / it.fd.k > 0.2) warns.push(`Las kcal de «${it.fd.n}» no cuadran con sus macros en la tabla: revisa la etiqueta.`);
      });
    });
    lines.push(`${m.name}: ${opts.length} ${opts.length === 1 ? 'opción' : 'opciones'}, media ${macroTxt(r.avg)}${mealSkips(m) ? ' (no suma al día)' : ''}`);
  });
  const day = calcDay(p.meals || []);
  // El total del día tiene que ser la suma de la media de cada comida que suma
  const sum = {k: 0, p: 0, c: 0, f: 0};
  (p.meals || []).forEach(m => { const opts = mealOptsClean(m); if (!opts.length || mealSkips(m)) return;
    const r = calcMeal(opts); ['k','p','c','f'].forEach(x => { sum[x] += r.avg[x]; }); });
  if (day.k && ['k','p','c','f'].some(x => Math.abs(day[x] - sum[x]) > 1))
    errs.push(`El total del día (${macroTxt(day)}) no es la suma de las comidas (${macroTxt(sum)}).`);
  if (day.k) lines.push(`Día (suma de la media de cada comida): ${macroTxt(day)}`);
  const pk = num(p.kcal);
  if (pk && day.k && Math.abs(day.k - pk) / pk > 0.05)
    warns.push(`El día calculado (${Math.round(day.k)} kcal) no cuadra con las kcal del plan (${pk} kcal). Pulsa «Usar en el plan» o ajusta las opciones.`);
  [['protein_g','p','proteína'],['carbs_g','c','hidratos'],['fat_g','f','grasa']].forEach(([f, x, l]) => { const v = num(p[f]);
    if (v && day.k && Math.abs(day[x] - v) / v > 0.1) warns.push(`La ${l} calculada (${Math.round(day[x])} g) no cuadra con la del plan (${v} g).`); });
  if (!pk && day.k) warns.push('El plan no tiene kcal puestas: el cliente verá las calculadas. Si quieres otras, ponlas o pulsa «Usar en el plan».');
  return {errs, warns, lines, summary: `${meals.length} ${meals.length === 1 ? 'comida' : 'comidas'}, ${nOpt} opciones, ${nSwap} alimentos con equivalencias comprobadas.`};
}
const reviewYtId = u => { const m = String(u || '').match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/); return m ? m[1] : ''; };
async function videoLinkOk(url){
  const u = String(url || '').split(/\s+/).find(w => /^https?:\/\//i.test(w)) || '';
  if (!u) return false;
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 7000);
  try {
    if (reviewYtId(u)){ const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(u)}&format=json`, {signal: ctl.signal}); return r.ok; }
    await fetch(u, {method: 'HEAD', mode: 'no-cors', signal: ctl.signal}); return true;
  } catch(e){ return false; } finally { clearTimeout(tm); }
}
async function reviewTrainPlan(p){
  const errs = [], warns = [], lines = [];
  const days = p.days || [];
  if (!days.length) errs.push('El plan no tiene días.');
  let nEx = 0, nVid = 0;
  const checks = [];
  days.forEach(d => {
    const xs = (d.exercises || []).filter(x => (x.name || '').trim());
    if (!xs.length){ warns.push(`«${d.name || 'Día'}» no tiene ejercicios.`); return; }
    let conVid = 0;
    xs.forEach(x => {
      nEx++;
      const donde = `${d.name || 'Día'} · ${x.name.trim()}`;
      if (isTb(d)){
        const tb = d.tabata || {};
        if (!(tbInt(tb.rounds, 0) > 0)) errs.push(`${donde}: faltan las rondas del Tabata.`);
        if (!(tb.weeks || []).some(w => tbInt(w.work, 0) > 0)) errs.push(`${donde}: faltan los tiempos de trabajo del Tabata.`);
      } else if (x.detail?.length){
        x.detail.forEach((z, k) => { const ty = setTypeOf(x, k);
          if (ty === 'backoff'){
            if (!String(z.reps || '').trim() || (BO_RE.test(z.reps) && !/\d/.test(z.reps))) warns.push(`${donde}, serie ${k + 1}: back off sin reps de la serie principal en el plan (en la sesión saldrá 6-10 y las bajadas con kg, reps y RIR).`);
            const dr = Array.isArray(z.drops) ? z.drops : [];
            if (dr.length > 3) warns.push(`${donde}, serie ${k + 1}: back off con ${dr.length} bajadas; lo habitual son 2-3.`);
            dr.forEach((d, j) => { if (!String(d?.reps || '').trim() && !String(d?.kg || '').trim())
              warns.push(`${donde}, serie ${k + 1}, bajada ${j + 1}: casillas sin rellenar en el plan (el cliente apuntará kg, reps y RIR al entrenar).`); });
          } else if (!String(z.reps || '').trim()) warns.push(`${donde}, serie ${k + 1}: sin repeticiones.`); });
        if (!String(x.rest || '').trim()) warns.push(`${donde}: sin descanso.`);
      } else {
        if (!String(x.sets || '').trim()) errs.push(`${donde}: sin series.`);
        if (!String(x.reps || '').trim()) errs.push(`${donde}: sin repeticiones.`);
        if (!String(x.rest || '').trim()) warns.push(`${donde}: sin descanso.`);
        if (x.kind === 'backoff' || BO_RE.test(`${x.reps || ''} ${x.notes || ''}`))
          warns.push(`${donde}: back off en la última serie; en la sesión saldrán la principal y las bajadas con kg, reps y RIR sin remontar el plan.`);
      }
      const raw = String(x.video || '').trim();
      if (raw && !/^https?:\/\//i.test(raw)) errs.push(`${donde}: el campo de vídeo no es un enlace («${raw}»).`);
      const v = exVideo(x);
      if (!v) errs.push(`${donde}: sin vídeo. Pega el enlace y se guardará en tu biblioteca.`);
      else { conVid++; nVid++; checks.push(videoLinkOk(v).then(ok => { if (!ok) errs.push(`${donde}: el enlace del vídeo no responde (${v.split(/\s+/)[0]}).`); })); }
    });
    lines.push(`${d.name || 'Día'}: ${xs.length} ejercicios, ${conVid} con vídeo`);
  });
  await Promise.all(checks);
  return {errs, warns, lines, summary: `${days.length} ${days.length === 1 ? 'día' : 'días'}, ${nEx} ejercicios, ${nVid} vídeos enlazados y comprobados.`};
}
function reviewModal(titulo, r, meta = {}){
  const li = (arr, color) => arr.map(x => `<li style="margin:4px 0;color:${color}">${esc(x)}</li>`).join('');
  modal(`<h2>${esc(titulo)}</h2>
    ${r.errs.length ? `<p style="color:#b3261e"><b>${r.errs.length} ${r.errs.length === 1 ? 'error' : 'errores'} a corregir:</b></p><ul style="padding-left:18px;margin:6px 0">${li(r.errs, '#b3261e')}</ul>`
      : `<p style="color:#1c7c3c"><b>Sin errores.</b> Todo cuadra.</p>`}
    ${r.warns.length ? `<p style="color:#9a6a00;margin-top:10px"><b>Avisos:</b></p><ul style="padding-left:18px;margin:6px 0">${li([...new Set(r.warns)], '#9a6a00')}</ul>` : ''}
    <div class="card cream small" style="margin-top:12px"><b>Resumen</b><br>${esc(r.summary)}${r.lines.length ? '<br>' + r.lines.map(esc).join('<br>') : ''}</div>
    <button class="btn block" data-x="tg" style="margin-top:14px">${icon('send')} Enviar a Bombón por Telegram</button>
    <button class="btn light block" data-x="ok" style="margin-top:8px">Cerrar</button>`,
    (m, close) => { m.querySelector('[data-x=ok]').onclick = close;
      m.querySelector('[data-x=tg]').onclick = async e => {
        const b = e.target; b.disabled = true; b.textContent = 'Enviando…';
        try {
          const res = await api.reviewNotify({cliente: meta.cliente || 'Sin cliente', tipo: meta.tipo || titulo, plan: meta.plan || '',
            errores: r.errs, avisos: [...new Set(r.warns)], resumen: r.summary, lineas: r.lines});
          b.textContent = res?.demo ? 'En la demo no se envía de verdad' : 'Enviado a Bombón ✓';
          toast(res?.demo ? 'En la demo no se envía de verdad. Con la función desplegada le llegaría a Bombón.' : 'Informe enviado a Bombón por Telegram', 4000);
        } catch(err){ console.warn(err); b.disabled = false; b.innerHTML = icon('send') + ' Enviar a Bombón por Telegram';
          toast('No se ha podido enviar. Si es la primera vez, falta desplegar la función review-notify en Supabase.', 5000); }
      }; }, {esc: true});
}
async function runReview(kind, plan){
  if (!plan) return toast('No hay plan que revisar');
  toast('Revisando…', 15000);
  try {
    const r = kind === 'food' ? reviewFoodPlan(plan) : await reviewTrainPlan(plan);
    $('#toast')?.classList.remove('show');
    reviewModal(kind === 'food' ? 'Revisión de alimentación' : 'Revisión de entreno', r,
      {cliente: S.cache.client?.full_name || S.cache.client?.email || 'Plantilla', tipo: kind === 'food' ? 'Alimentación' : 'Entreno', plan: plan.name || ''});
  } catch(e){ toast('No he podido revisar: ' + (e.message || e)); }
}

/* ---------- Editor de plan de alimentación ---------- */
const MEAL_NAMES = ['Desayuno','Media mañana','Comida','Merienda','Cena'];
function nutClean(d){
  const p = clone(d);
  p.meals = p.meals.map(m => ({name: (m.name || '').trim() || 'Comida', time: m.time || '', notes: String(m.notes || '').split('\n').map(s => s.trim()).filter(Boolean).join('\n'),
    options: mealOptsClean(m)}));
  ['kcal','protein_g','carbs_g','fat_g'].forEach(k => { const v = num(p[k]); p[k] = v == null ? null : Math.round(v); });
  p.water_l = num(p.water_l); p.name = (p.name || '').trim() || 'Plan de alimentación'; p.guidelines = String(p.guidelines || '').replace(/\n{3,}/g, '\n\n').trim();
  return p;
}
VIEWS.nutEdit = async () => {
  await refreshSettings();
  if (!S.draft){
    const im = S.p.imported;
    if (S.p.tpl && im) S.draft = {id: null, ...nutFields(im)};
    else if (S.p.tpl){ const t = nutTplAll().find(x => x.id === S.p.tplId); S.draft = t ? clone(t) : {id: null, name: 'Nueva plantilla de alimentación', kcal:'', protein_g:'', carbs_g:'', fat_g:'', water_l:'2,5', guidelines:'',
      meals: MEAL_NAMES.map((n, i) => ({name:n, time:['08:00','11:30','14:30','18:00','21:30'][i], notes:'', options:[]}))}; }
    else if (S.p.fromTpl){ const t = nutTplAll().find(x => x.id === S.p.fromTpl); S.draft = {id: null, client_id: S.p.clientId, active: true, ...nutFields(t || {name: 'Plan de alimentación', meals: []})}; }
    else if (im) S.draft = {id: null, client_id: S.p.clientId, active: true, ...nutFields(im)};
    else if (S.p.planId){ const ns = await api.nutrition(S.p.clientId); S.draft = clone(ns.find(p => p.id === S.p.planId)); }
    else S.draft = {id:null, client_id:S.p.clientId, name:'Plan de alimentación', kcal:'', protein_g:'', carbs_g:'', fat_g:'', water_l:'2,5', guidelines:'', active:true,
      meals: MEAL_NAMES.map((n, i) => ({name:n, time:['08:00','11:30','14:30','18:00','21:30'][i], notes:'', options:[]}))};
    S.draft.meals.forEach(m => { m._opts = (m.options || []).slice(); if (!m._opts.length) m._opts.push(''); });
  }
  const p = S.draft;
  const isTpl = !!S.p.tpl;
  return shell(isTpl ? (S.p.tplId ? 'Editar plantilla' : 'Nueva plantilla') : S.p.planId ? 'Editar alimentación' : 'Nueva alimentación', `
    ${restrOf(S.draft.client_id).length ? `<div class="card cream small" style="margin-bottom:14px"><b>Este cliente: ${restrOf(S.draft.client_id).map(r => RESTR[r].l.toLowerCase()).join(' e ')}.</b> En cada opción te aviso de lo que lleva ${restrOf(S.draft.client_id).map(r => RESTR[r].w).join(' o ')}, y al cambiar alimentos solo te propongo los que puede tomar.${S.draft.meals.some(m => mealOpts(m).some(o => adaptOption(o, restrOf(S.draft.client_id)).changes.length)) ? `<button class="btn sm gold" style="margin-top:8px" data-act="nutAdapt">Adaptar la dieta ${restrOf(S.draft.client_id).map(r => RESTR[r].s).join(' y ')}</button>` : ''}</div>` : ''}
    ${S.p.imported ? `<div class="card cream small" style="margin-bottom:14px"><b>Dieta leída del PDF${S.p.src ? ` «${esc(S.p.src.replace(/\.pdf$/i, ''))}»` : ''}</b><br>Revisa las comidas, las opciones y las notas antes de guardar. Las filas como Nota, Ojo, Clave u Opcional quedan como notas de su comida, y el resto de apartados (pautas, comer fuera, seguimiento…) van a Pautas y notas generales. Las kcal y los macros no vienen en el PDF: ponlos si quieres que el cliente los vea. ${isTpl ? 'Al guardar, queda como plantilla en tu biblioteca y puedes asignarla a los clientes que quieras.' : 'Al guardar, este pasa a ser el plan activo de tu cliente.'}</div>` : ''}
    ${S.p.fromTpl ? `<div class="card cream small" style="margin-bottom:14px"><b>Plan creado desde una plantilla</b><br>Ajústalo para este cliente si hace falta. Lo que cambies aquí no toca la plantilla.</div>` : ''}
    <div class="stack">
      <label class="f">${isTpl ? 'Nombre de la plantilla' : 'Nombre del plan'}<input class="in" data-path="name" value="${esc(p.name)}"></label>
      <div class="grid4">
        ${[['kcal','Kcal'],['protein_g','Proteína g'],['carbs_g','Hidratos g'],['fat_g','Grasa g']].map(([k,l]) => `<label class="f">${l}<input class="in" inputmode="numeric" data-path="${k}" value="${esc(p[k])}"></label>`).join('')}
      </div>
      <div class="card cream small" data-calcday>${calcDayHTML(p)}</div>
      <button class="btn light block" data-act="reviewDraftFood">${icon('check')} Revisar alimentación (calculadora y equivalencias)</button>
      <label class="f">Agua (litros al día)<input class="in" inputmode="decimal" data-path="water_l" value="${esc(p.water_l)}"></label>
      ${isTpl ? '' : `<label class="check"><input type="checkbox" data-path="active" ${p.active ? 'checked' : ''}><span>Plan activo (es el que verá el cliente)</span></label>`}
    </div>
    ${p.meals.map((m, mi) => {
      const n = mealOptsClean(m).length, opts = mealOpts(m), r = mealCalc(m);
      return `<div class="sec-title">Comida ${mi + 1}</div>
      <div class="meal">
        <div class="meal-head"><input class="in grow" data-path="meals.${mi}.name" value="${esc(m.name)}" style="background:rgba(255,255,255,.1);border-color:transparent;color:#fff;font-weight:700">
          <input class="in" data-path="meals.${mi}.time" value="${esc(m.time)}" style="width:84px;background:rgba(255,255,255,.1);border-color:transparent;color:#fff;text-align:center">
          <button class="mini" style="background:rgba(255,255,255,.12);color:#fff" data-act="mealDel" data-m="${mi}" aria-label="Quitar comida">${icon('trash')}</button></div>
        <div style="padding:12px" class="stack">
          <div class="row between small"><b>Opciones</b><span class="${n >= 7 ? 'gold' : 'up'}" data-count="${mi}">${n} de 7</span></div>
          <div class="opts">${opts.map((o, i) => `<div class="obox">
            <div class="obox-top"><span class="n">${i + 1}</span>
              <textarea class="in grow" rows="2" data-grow data-opt="${mi}" data-oi="${i}" data-path="meals.${mi}._opts.${i}" placeholder="150 g de pechuga de pollo + 70 g de arroz integral + ensalada">${esc(o)}</textarea>
              <button class="mini" data-act="optSwap" data-m="${mi}" data-o="${i}" aria-label="Cambiar un alimento por otro equivalente" title="Cambiar un alimento por otro equivalente">${icon('swap')}</button>
              <button class="mini bad" data-act="optDel" data-m="${mi}" data-o="${i}" aria-label="Quitar opción">${icon('x')}</button></div>
            <div class="ocalc" data-ocalc="${mi}.${i}">${optCalcHTML(r.ops[i])}${risksHTML(optRisks(o, restrOf(S.draft.client_id)), false)}</div></div>`).join('')}</div>
          <button class="btn ghost sm" data-act="optAdd" data-m="${mi}">${icon('plus')} Añadir opción</button>
          <div class="small" data-mavg="${mi}">${mealAvgHTML(m, r)}</div>
          <textarea class="in" rows="${Math.max(2, String(m.notes || '').split('\n').length + 1)}" data-path="meals.${mi}.notes" placeholder="Notas de esta comida, una por línea (opcional). Por ejemplo: Ojo: si entrenas en las 2 horas siguientes, añade 1 fruta" style="font-size:14px">${esc(m.notes || '')}</textarea>
        </div>
      </div>`; }).join('')}
    <div class="stack" style="margin-top:14px">
      <button class="btn light block" data-act="mealAdd">${icon('plus')} Añadir comida</button>
      <label class="f">Pautas y notas generales<textarea class="in" rows="${Math.min(24, Math.max(6, String(p.guidelines || '').split('\n').length + 1))}" data-path="guidelines" placeholder="Una pauta por línea. Para separar por apartados: ## Título del apartado, y - delante de cada punto">${esc(p.guidelines)}</textarea></label>
      <button class="btn gold block" data-act="nutSave">${icon('check')} ${isTpl ? 'Guardar plantilla' : 'Guardar plan'}</button>
      ${isTpl ? '' : `<button class="btn ghost block" data-act="nutTplFromDraft">${icon('copy')} Guardar también como plantilla</button>`}
    </div>`, {backBtn: true, sub: isTpl ? 'Plantilla de alimentación' : 'Plan de alimentación'});
};
VIEWS.nutEdit.mount = () => {
  bindDraft();
  // Cada casilla crece con su texto, para ver la opción entera
  const grow = t => { t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; };
  document.querySelectorAll('[data-grow]').forEach(grow);
  let tm = null;
  const recalc = mi => { const m = S.draft.meals[mi]; if (!m) return; const r = mealCalc(m);
    r.ops.forEach((o, i) => { const el = document.querySelector(`[data-ocalc="${mi}.${i}"]`); if (el) el.innerHTML = optCalcHTML(o) + risksHTML(optRisks(mealOpts(m)[i] || '', restrOf(S.draft.client_id)), false); });
    const a = document.querySelector(`[data-mavg="${mi}"]`); if (a) a.innerHTML = mealAvgHTML(m, r);
    const d = document.querySelector('[data-calcday]'); if (d) d.innerHTML = calcDayHTML(S.draft); };
  document.querySelectorAll('[data-opt]').forEach(t => {
    const mi = +t.dataset.opt, oi = +t.dataset.oi;
    t.addEventListener('input', () => { grow(t);
      const n = mealOptsClean(S.draft.meals[mi]).length, el = document.querySelector(`[data-count="${mi}"]`); if (el){ el.textContent = `${n} de 7`; el.className = n >= 7 ? 'gold' : 'up'; }
      clearTimeout(tm); tm = setTimeout(() => recalc(mi), 400); });
    // Intro: opción nueva debajo. Pegar varias líneas: una opción por línea
    t.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault();
      S.draft.meals[mi]._opts.splice(oi + 1, 0, ''); S.p._focus = `${mi}.${oi + 1}`; render(); } });
    t.addEventListener('paste', e => { const txt = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      const lines = txt.split(/\r?\n/).map(x => x.trim()).filter(Boolean); if (lines.length < 2) return; e.preventDefault();
      const ops = S.draft.meals[mi]._opts, before = t.value.slice(0, t.selectionStart), after = t.value.slice(t.selectionEnd);
      lines[0] = before + lines[0]; lines[lines.length - 1] += after; ops.splice(oi, 1, ...lines); S.p._focus = `${mi}.${oi + lines.length - 1}`; render(); });
  });
  if (S.p._focus){ const [fm, fo] = S.p._focus.split('.'); delete S.p._focus; const f = document.querySelector(`[data-opt="${fm}"][data-oi="${fo}"]`); if (f){ f.focus(); f.setSelectionRange(f.value.length, f.value.length); f.scrollIntoView({block: 'center'}); } }
};

/* =====================================================================
   CLIENTE
   ===================================================================== */
async function myData(){
  const id = S.me.id, miss = [];
  const [plans, nuts, logs, mets] = await Promise.all([api.plans(id), api.nutrition(id), softLoad(api.logs(id), 'tus entrenos', [], miss), softLoad(api.metrics(id), 'tus medidas', [], miss)]);
  const pl = [...pendingFor('log', id), ...logs.filter(l => !outbox.get().some(o => o.row.id === l.id))].sort((a,b) => b.date.localeCompare(a.date));
  const pm = [...mets.filter(m => !outbox.get().some(o => o.row.id === m.id)), ...pendingFor('metric', id)].sort((a,b) => a.date.localeCompare(b.date));
  return {plan: plans.find(p => p.active), nut: nuts.find(n => n.active), logs: pl.filter(l => !isPullLog(l)), pull: pl.filter(isPullLog), mets: pm, miss};
}
VIEWS.train = async () => {
  const miss = [];
  const [{plan, logs, pull, miss: m0}, docs, bill] = await Promise.all([myData(), softLoad(api.docs(S.me.id), 'tus documentos', [], miss), softLoad(api.billing(S.me.id), 'tu estado de pago', null, miss)]);
  miss.push(...(m0 || []));
  const durls = await softLoad(api.fileUrls(docs.map(d => d.path)), 'los enlaces de tus documentos', {}, miss);
  const tapBlock = docsHTML(docs, durls, 'tapering', false), docBlock = docsHTML(docs, durls, 'entreno', false);
  await refreshSettings();
  const hello = missHTML(miss) + `<div style="margin-bottom:6px"><h1>Hola, ${esc(firstName(S.me.full_name))}</h1><p class="muted small" style="margin:2px 0 0">${logs[0] ? `Tu último entreno fue ${relDate(logs[0].date)}.` : '¡A por el primer entreno!'}</p></div>` + payBanner(bill);
  const pullBlock = pullVisible(S.me.id) ? pullNotebookHTML(S.me.id, pull, false) : '';
  if (payOverdue(bill)) return shell('Entreno', hello + payLockHTML(bill, 'entreno'), {tabs: clientTabs('train'), sub: CFG.BRAND});
  if (!plan) return shell('Entreno', hello + tapBlock + pullBlock + (docBlock || empty('Todavía no tienes plan', `${firstName(CFG.COACH_NAME) || 'Tu coach'} te lo preparará pronto.`)), {tabs: clientTabs('train'), sub: CFG.BRAND});
  const lastDay = logs.find(l => l.plan_id === plan.id)?.day_name;
  const nextIdx = lastDay ? (plan.days.findIndex(d => d.name === lastDay) + 1) % plan.days.length : 0;
  const n7 = logs.filter(l => daysAgo(l.date) < 7).length;
  return shell('Entreno', `${hello}${sessResumeHTML(S.me.id)}${tapBlock}
    <div class="stats" style="grid-template-columns:1fr 1fr;margin-top:10px">
      <div class="stat"><small>Esta semana</small><b>${n7}</b><i class="muted">entrenos</i></div>
      <div class="stat"><small>Total</small><b>${logs.length}</b><i class="muted">entrenos</i></div>
    </div>
    <div class="sec-title">${esc(plan.name)}</div>
    ${plan.notes ? `<div class="card cream small" style="margin-bottom:10px">${notesHTML(plan.notes)}</div>` : ''}
    <div class="list">${plan.days.map((d, i) => {
      const last = logs.find(l => l.plan_id === plan.id && l.day_name === d.name);
      return `<div class="card dcard ${i === nextIdx ? 'next' : ''}">
        <div class="dhead"><h3>${esc(d.name)}</h3>${i === nextIdx ? '<span class="badge tt">Te toca</span>' : ''}</div><div class="dbody">
        <div class="small muted">${d.exercises.length} ${isTb(d) ? 'bloques' : 'ejercicios'}. ${last ? `Último: ${relDate(last.date)}` : 'Sin hacer todavía'}</div>
        ${isTb(d) ? tbSummaryHTML(d, plan.created_at, {weeks: true, gold: false}) : ''}
        <div class="target">${d.exercises.slice(0, 4).map(x => `<span class="chip">${esc(x.name || 'Ejercicio')}</span>`).join('')}${d.exercises.length > 4 ? `<span class="chip">+${d.exercises.length - 4}</span>` : ''}</div>
        <details class="exlist"><summary>Ver ejercicios, vídeos y cómo se hacen</summary>${d.exercises.map(x => `<div class="exrow">
          <div class="row between" style="gap:8px;align-items:flex-start"><b>${esc(x.name || 'Ejercicio')}</b><span class="tiny muted" style="white-space:nowrap">${isTb(d) ? `${tbInt(d.tabata.rounds, 8)} rondas` : [x.detail?.length ? `${x.detail.length} series: ${esc(detReps(x))}` : x.sets && `${esc(x.sets)} x ${esc(x.reps || '-')}`, hasType(x, 'super') && 'superserie', hasType(x, 'backoff') && 'back off', x.rir && `RIR ${esc(x.rir)}`, restOf(x, d.name) && `desc. ${mmss(restOf(x, d.name))}`].filter(Boolean).join(' · ')}</span></div>
          ${exTip(x.name) ? `<div class="extip">${esc(exTip(x.name))}</div>` : ''}
          ${coachNote(x) ? `<div class="exnote"><b>Nota del coach:</b> ${esc(coachNote(x))}</div>` : ''}
          ${vidHTML(exVideo(x), x.name)}</div>`).join('')}</details>
        <button class="btn block ${i === nextIdx ? 'gold' : 'light'}" style="margin-top:10px" data-act="startDay" data-d="${i}">${icon('play', true)} Empezar</button>
      </div></div>`; }).join('')}</div>
    ${pullBlock}
    ${docBlock}
    <div class="sec-title">Historial</div>${logsListHTML(logs.slice(0, 6))}
  `, {tabs: clientTabs('train'), sub: CFG.BRAND});
};

/* ---------- Hoy (pantalla de inicio del cliente) ---------- */
/* ---------- Hábitos diarios con racha flexible ----------
   Cuatro hábitos simples, marcables en un toque desde Hoy. La meta es 5 de 7 días,
   no la perfección diaria: un día malo no rompe nada.
   Se guardan sin tabla nueva: dentro de la fila del día en meal_picks, en la clave
   _habits (el cliente ya puede escribir esa fila y el coach ya puede leerla).
   En el móvil hay una copia local (jpr-habits-<id>) para que marcar sea instantáneo
   y funcione sin conexión; al cerrar sesión se borra con el resto de claves jpr-*. */
const HABITS = [
  {k:'move',    l:'Entreno o paseo',          d:'Sesión, paseo largo o moverte un rato', icon:'dumbbell'},
  {k:'steps',   l:'Pasos del día',            d:'Llegar a tu meta de pasos',             icon:'heart'},
  {k:'protein', l:'Proteína en cada comida',  d:'Un puñado de proteína en cada plato',   icon:'food'},
  {k:'sleep',   l:'A dormir a mi hora',       d:'Acostarte a la hora que te has puesto', icon:'clock'},
];
const HAB_GOAL = 5; // días de cada 7: racha flexible, sin castigar
const habKey = () => `jpr-habits-${S.me?.id}`;
const habLocal = () => { try { return JSON.parse(localStorage.getItem(habKey()) || '{}'); } catch(e){ return {}; } };
const habLocalSet = v => { try { localStorage.setItem(habKey(), JSON.stringify(v)); } catch(e){} };
// Historial {día: {hábito: 1|0}} mezclando servidor (meal_picks) y copia local; lo local manda en hoy
function habHistory(rows){
  const h = {};
  (rows || []).forEach(r => { if (r.picks && r.picks._habits) h[r.day] = {...r.picks._habits}; });
  Object.entries(habLocal()).forEach(([day, v]) => { h[day] = {...(h[day] || {}), ...v}; });
  return h;
}
// Sube las marcas de hoy sin pisar las comidas marcadas: lee la fila, mezcla y guarda
let habSyncT = 0;
function habSync(){
  clearTimeout(habSyncT);
  habSyncT = setTimeout(async () => {
    try {
      const row = (await api.mealPicks(S.me.id, 0)).find(x => x.day === today());
      const picks = {...(row?.picks || {}), _habits: (habLocal()[today()] || {})};
      await api.mealPickSave(S.me.id, today(), picks, row?.nutrition_id || S.cache.nut?.id || null);
    } catch(e){ console.warn(e); toast('Marcado en tu móvil, pero no se ha podido enviar a tu coach. Revisa la conexión.'); }
  }, 500);
}
// Marcas automáticas de hoy según datos que la app ya tiene (entreno, pasos, sueño)
function habAuto(logs, hd, goal){
  return {
    move: (logs || []).some(l => l.date === today()),
    steps: hd?.steps != null && hd.steps >= goal,
    sleep: hd?.sleep_h != null && hd.sleep_h >= 7,
  };
}
// Hábitos plegados en Hoy (petición de Julián 2026-12-14): cerrados al entrar en la app
// para que check-in y entreno se vean primero. El estado vive en memoria de sesión:
// al marcar un hábito la tarjeta se re-renderiza y debe seguir abierta.
let habOpen = false;
function habitsCardHTML(hist, auto){
  const t = today(), mine = {...(hist[t] || {})};
  // Lo automático cuenta como hecho salvo que el cliente lo haya desmarcado a mano (0)
  HABITS.forEach(hb => { if (mine[hb.k] == null && auto[hb.k]) mine[hb.k] = 1; });
  const doneToday = HABITS.filter(hb => mine[hb.k] === 1).length;
  const days7 = Array.from({length: 7}, (_, i) => isoDaysAgo(6 - i));
  const row = hb => {
    const on = mine[hb.k] === 1, isAuto = on && auto[hb.k] && (hist[t] || {})[hb.k] == null;
    const marks = days7.map(d => d === t ? on : (hist[d] || {})[hb.k] === 1);
    const n = marks.filter(Boolean).length;
    return `<button class="hab-row ${on ? 'on' : ''}" data-act="habitToggle" data-k="${hb.k}" aria-pressed="${on}">
      <span class="hab-tick">${icon('check')}</span>
      <span class="grow"><b>${esc(hb.l)}</b>${isAuto ? '<span class="hab-auto">automático</span>' : ''}
        <span class="small muted" style="display:block">${esc(hb.d)}</span></span>
      <span style="text-align:right"><span class="hab-dots">${marks.map((m, i) => `<i class="${m ? 'on' : ''} ${i === 6 ? 'today' : ''}"></i>`).join('')}</span>
        <span class="tiny muted" style="display:block;margin-top:3px">${n} de 7${n >= HAB_GOAL ? ' · meta ✓' : ''}</span></span>
    </button>`;
  };
  return `<div id="habCard" style="margin-top:26px">
  <button class="card tap item hab-head" data-act="habOpen" aria-expanded="${habOpen}" aria-controls="habBody">
    <span class="mini ic-health">${icon('check')}</span>
    <span class="grow"><b>Hábitos de hoy · ${doneToday} de ${HABITS.length}</b>
      <span class="small muted" style="display:block">${doneToday === HABITS.length ? 'Todos marcados, buen trabajo' : 'Entreno o paseo, pasos, proteína y dormir'}</span></span>
    <span class="hab-chev ${habOpen ? 'open' : ''}" aria-hidden="true">›</span>
  </button>
  ${habOpen ? `<div class="card" id="habBody" style="padding-top:4px;padding-bottom:4px;margin-top:10px">
    ${HABITS.map(row).join('')}
    <p class="tiny muted" style="margin:8px 2px 6px">Toca para marcar. La meta es ${HAB_GOAL} de cada 7 días: un día malo no rompe nada, mañana se sigue.</p>
  </div>` : ''}
  </div>`;
}


/* ---------- Preparación de hoy ----------
   Guía de esfuerzo, no diagnóstico y nunca cambia el plan ni las series.
   Media personal: mediana de los 14 días previos. Pesos sueño 30, VFC 25,
   FC reposo 15, carga de ayer 15 y energía/agujetas 15. Si falta un factor
   secundario se redistribuye su peso; sin sueño o VFC de hoy no hay número.
   Energía/agujetas viven en meal_picks.picks._readiness (misma ruta segura
   que _habits: el cliente escribe su fila y el coach la lee, sin SQL nuevo). */
const RD_W = {sleep:30, hrv:25, hr:15, load:15, feel:15};
const rdClamp = (v, a=0, b=100) => Math.max(a, Math.min(b, v));
const rdMedian = a => { const x = a.filter(v => v != null && isFinite(v)).sort((p,q)=>p-q); if (!x.length) return null;
  const m = Math.floor(x.length/2); return x.length % 2 ? x[m] : (x[m-1]+x[m])/2; };
const rdKey = () => `jpr-readiness-${S.me?.id}`;
const rdLocal = () => { try { return JSON.parse(localStorage.getItem(rdKey()) || '{}'); } catch(e){ return {}; } };
const rdLocalSet = v => { try { localStorage.setItem(rdKey(), JSON.stringify(v)); } catch(e){} };
function rdFeelOf(rows, day){
  const row = (rows || []).find(r => r.day === day);
  const server = row?.picks?._readiness || {};
  const local = (S.me && rows && S.cache.rdMine) ? (rdLocal()[day] || {}) : {};
  return {...server, ...local};
}
let rdSyncT = 0;
function rdSync(){
  clearTimeout(rdSyncT);
  rdSyncT = setTimeout(async () => {
    try {
      const row = (await api.mealPicks(S.me.id, 0)).find(x => x.day === today());
      const picks = {...(row?.picks || {}), _readiness: (rdLocal()[today()] || {})};
      await api.mealPickSave(S.me.id, today(), picks, row?.nutrition_id || S.cache.nut?.id || null);
    } catch(e){ console.warn(e); toast('Guardado en tu móvil, pero no se ha podido enviar a tu coach. Revisa la conexión.'); }
  }, 400);
}
// Carga de un día: series con trabajo apuntado (las bajadas cuentan media) y RPE de sesión si existe
function rdLoadDay(logs, day){
  const ls = (logs || []).filter(l => l.date === day);
  if (!ls.length) return {sets:0, load:0, trained:false};
  let sets = 0, load = 0;
  ls.forEach(l => {
    let n = 0;
    (l.entries || []).forEach(e => (e.sets || []).forEach(st => {
      if (st && (String(st.reps ?? '').trim() || String(st.kg ?? '').trim() || st.note || st.drops?.length)) n += 1 + (st.drops?.length || 0) * .5;
    }));
    sets += n;
    load += n * (l.rpe ? .7 + (+l.rpe) / 20 : 1);
  });
  return {sets: Math.round(sets * 10) / 10, load, trained:true, rpe: ls.find(l => l.rpe)?.rpe || null};
}
const RD_FEEL = {energy:{low:['Baja',35], normal:['Normal',75], high:['Alta',100]},
                 soreness:{none:['Nada',100], some:['Algo',65], much:['Muchas',30]}};
function readinessCompute({link, days, logs, picks, day = today(), feel = null} = {}){
  days = days || []; logs = logs || []; picks = picks || [];
  const cur = days.find(d => d.day === day) || null;
  const prior = days.filter(d => d.day < day && d.day >= addIso(day, -14));
  const baseDays = prior.filter(d => d.sleep_h != null && d.hrv_ms != null).length;
  const feelToday = feel || rdFeelOf(picks, day);
  const syncH = link?.last_sync_at ? (Date.now() - new Date(link.last_sync_at)) / 36e5 : null;
  const out = {day, score:null, state:'nodata', title:'Sin datos de hoy', reason:'', factors:[], confidence:null,
    baseDays, feel:feelToday, syncH, link:!!link, cur};
  if (!link){ out.reason = 'Conecta tu salud para ver tu preparación con tu sueño y tu VFC.'; return out; }
  if ((!cur || cur.sleep_h == null || cur.hrv_ms == null) && syncH != null && syncH >= 48){
    out.title = 'Sin datos desde hace más de 48 h';
    out.reason = 'Tu reloj no ha enviado sueño y VFC de hoy, así que no inventamos una puntuación. Revisa la conexión.';
    return out;
  }
  if (baseDays < 7){ out.state = 'learning'; out.title = 'Aprendiendo tu media';
    out.reason = `Llevas ${baseDays} de 14 días con sueño y VFC. Con unos 14 conoceremos tu media y te daremos una preparación fiable.`;
    return out; }
  if (!cur || cur.sleep_h == null || cur.hrv_ms == null){
    out.title = syncH != null && syncH >= 48 ? 'Sin datos desde hace más de 48 h' : 'Sin datos de esta mañana';
    out.reason = 'Tu reloj no ha enviado sueño y VFC de hoy, así que no inventamos una puntuación. Revisa la conexión.';
    return out;
  }
  const med = k => rdMedian(prior.map(d => d[k]));
  const F = [];
  const add = (k, label, value, base, score, detail) => { if (score != null && isFinite(score)) F.push({k, label, value, base, score:Math.round(rdClamp(score)), w:RD_W[k], detail}); };
  const sleepBase = med('sleep_h'), hrvBase = med('hrv_ms'), hrBase = med('resting_hr');
  let sleepScore = 100 - Math.max(0, 1 - cur.sleep_h / sleepBase) * 220;
  if (cur.sleep_h < 5.5) sleepScore = Math.min(sleepScore, 45); else if (cur.sleep_h < 6) sleepScore = Math.min(sleepScore, 65);
  add('sleep', 'Sueño', fmtSleep(cur.sleep_h), fmtSleep(sleepBase), sleepScore,
    cur.sleep_h >= sleepBase ? 'En tu media o por encima.' : `${fmtSleep(sleepBase - cur.sleep_h)} menos que tu media.`);
  add('hrv', 'VFC', `${fmtNum(cur.hrv_ms,0)} ms`, `${fmtNum(hrvBase,0)} ms`,
    100 - Math.max(0, 1 - cur.hrv_ms / hrvBase) * 250,
    cur.hrv_ms >= hrvBase ? 'En tu media o por encima.' : `${Math.round((1 - cur.hrv_ms/hrvBase)*100)} % por debajo de tu media.`);
  if (cur.resting_hr != null && hrBase != null)
    add('hr', 'FC en reposo', `${fmtNum(cur.resting_hr,0)} ppm`, `${fmtNum(hrBase,0)} ppm`,
      100 - Math.max(0, cur.resting_hr - hrBase) * 12,
      cur.resting_hr <= hrBase ? 'En tu media o por debajo.' : `${fmtNum(cur.resting_hr - hrBase,0)} ppm por encima de tu media.`);
  const yDay = addIso(day, -1), yLoad = rdLoadDay(logs, yDay);
  const priorLoads = [];
  for (let i = 2; i <= 15; i++){ const ld = rdLoadDay(logs, addIso(day, -i)); if (ld.trained) priorLoads.push(ld.load); }
  const loadBase = rdMedian(priorLoads);
  if (!yLoad.trained)
    add('load', 'Carga de ayer', 'Sin entreno registrado', loadBase ? `${fmtNum(loadBase,0)} series duras` : '—', 95, 'Ayer no consta entreno registrado.');
  else if (loadBase)
    add('load', 'Carga de ayer', `${fmtNum(yLoad.sets,0)} series${yLoad.rpe ? ` · RPE ${yLoad.rpe}` : ''}`, `${fmtNum(loadBase,0)} series duras`,
      100 - Math.max(0, yLoad.load / loadBase - .8) * 110,
      yLoad.load <= loadBase ? 'En tu media o por debajo.' : 'Por encima de tu media de entreno.');
  const feelScores = [];
  if (RD_FEEL.energy[feelToday.energy]) feelScores.push(RD_FEEL.energy[feelToday.energy][1]);
  if (RD_FEEL.soreness[feelToday.soreness]) feelScores.push(RD_FEEL.soreness[feelToday.soreness][1]);
  if (feelScores.length)
    add('feel', 'Cómo te notas',
      [feelToday.energy && `Energía ${RD_FEEL.energy[feelToday.energy][0].toLowerCase()}`,
       feelToday.soreness && `agujetas ${RD_FEEL.soreness[feelToday.soreness][0].toLowerCase()}`].filter(Boolean).join(' · '),
      'Tu marca de hoy', feelScores.reduce((a,b)=>a+b,0)/feelScores.length, 'Lo que has marcado esta mañana también cuenta.');
  const wSum = F.reduce((a,f)=>a+f.w,0);
  F.forEach(f => f.effW = Math.round(f.w / wSum * 100));
  out.factors = F;
  out.score = Math.round(F.reduce((a,f)=>a+f.score*f.w,0) / wSum);
  out.state = out.score >= 75 ? 'green' : out.score >= 50 ? 'amber' : 'red';
  out.title = out.state === 'green' ? 'A por ello' : out.state === 'amber' ? 'Hoy baja un punto' : 'Hoy entrena suave';
  const worst = [...F].sort((a,b)=>a.score-b.score).filter(f=>f.score < 75).slice(0,2);
  out.reason = worst.length ? worst.map(f => `${f.label}: ${f.detail}`).join(' ')
    : 'Sueño y VFC en tu media. Buen día para entrenar como marca el plan.';
  out.confidence = baseDays >= 12 && F.length >= 5 && (syncH == null || syncH <= 24) ? 'alta'
    : baseDays >= 7 && F.length >= 4 ? 'media' : 'baja';
  return out;
}
const rdAdvice = (r, training = true) => !training
  ? 'Sigue tu plan de hoy y cuida el descanso esta noche.'
  : r.state === 'green' ? 'Entrena como marca el plan y busca tu RPE objetivo.'
  : r.state === 'amber' ? 'Haz el entreno completo, con las mismas series. Ajusta kilos o reps para quedarte 1-2 puntos por debajo de tu RPE objetivo, más lejos del fallo según te notes.'
  : r.state === 'red' ? 'Haz el entreno completo, con las mismas series, pero suave: RIR 2-3, lejos del fallo, técnica y moverte. Ajusta kilos o reps según te notes.'
  : 'Entrena como marca tu plan. Cuando lleguen tus datos, aquí verás cómo ajustar el esfuerzo.';
function readinessCardHTML(r, training = true){
  const feel = r.feel || {};
  const btns = (k, label) => `<div class="rd-feel"><span>${label}</span><div class="rd-opts">${Object.entries(RD_FEEL[k]).map(([v,[l]]) =>
    `<button type="button" class="${feel[k] === v ? 'on' : ''}" data-act="readinessFeel" data-k="${k}" data-v="${v}" aria-pressed="${feel[k] === v}" ${S.me?.status !== 'active' ? 'disabled' : ''}>${l}</button>`).join('')}</div></div>`;
  return `<div class="sec-title">Preparación de hoy</div>
  <div class="card rd-card ${r.state}" id="rdCard">
    <button type="button" class="rd-main" data-act="readinessOpen" aria-label="Ver detalle de preparación de hoy">
      <span class="rd-score">${r.score == null ? '—' : r.score}<small>${r.score == null ? '' : '/100'}</small></span>
      <span class="grow"><b>${esc(r.title)}</b><span class="small muted" style="display:block">${esc(r.reason)}</span>
      <span class="rd-advice">${esc(rdAdvice(r, training))}</span></span><span class="chev">›</span>
    </button>
    <div class="rd-how"><b>¿Cómo te notas?</b><span class="small muted"> Dos toques y listo. Cuenta para tu preparación.</span></div>
    ${btns('energy','Energía')}${btns('soreness','Agujetas')}
    ${S.me?.status !== 'active' ? '<p class="tiny muted">Tu cuenta está pausada: puedes verlo, pero no guardar marcas.</p>' : ''}
  </div>`;
}
VIEWS.readiness = async () => {
  const [{logs}, h, picks] = await Promise.all([myData(), healthData(S.me.id).catch(() => ({})), api.mealPicks(S.me.id, 3).catch(() => [])]);
  S.cache.rdMine = true;
  const r = readinessCompute({link:h.link, days:h.days || [], logs, picks});
  S.cache.readiness = r;
  const training = trainingOn();
  const factor = f => `<div class="card rd-factor"><div class="row between" style="gap:10px"><b>${esc(f.label)}</b><span class="badge ${f.score >= 75 ? 'ok' : f.score >= 50 ? 'warn' : 'bad'}">${f.score}/100 · ${f.effW} %</span></div>
    <div class="small" style="margin-top:4px">${esc(f.value)} <span class="muted">· tu media: ${esc(f.base)}</span></div>
    <div class="bar" style="margin:8px 0"><i style="width:${f.score}%"></i></div>
    <div class="small muted">${esc(f.detail)}</div></div>`;
  return shell('Preparación de hoy', `
    <div class="card rd-card ${r.state}"><div class="rd-main" style="cursor:default">
      <span class="rd-score">${r.score == null ? '—' : r.score}<small>${r.score == null ? '' : '/100'}</small></span>
      <span class="grow"><b>${esc(r.title)}</b><span class="small muted" style="display:block">${esc(r.reason)}</span></span></div>
      <p style="margin:10px 2px 0"><b>Hoy haz esto:</b> ${esc(rdAdvice(r, training))}</p>
      <p class="small muted" style="margin:8px 2px 0">Esto no cambia tus series ni tu plan solo. Solo orienta el esfuerzo de hoy.</p>
    </div>
    ${r.factors.length ? `<div class="sec-title">Por qué<span class="r muted">tu media de 14 días</span></div><div class="stack">${r.factors.map(factor).join('')}</div>` : ''}
    <div class="card" style="margin-top:14px"><b>Cómo se calcula</b>
      <p class="small muted" style="margin:6px 0 0">Comparado con tu media personal de los últimos 14 días: sueño 30 %, VFC 25 %, FC en reposo 15 %, carga de ayer 15 % y energía/agujetas 15 %. Si falta un dato secundario, su peso se reparte entre los demás. Sin sueño o VFC de hoy no hay puntuación.</p>
      <p class="small muted" style="margin:6px 0 0">${r.confidence ? `Confianza <b>${esc(r.confidence)}</b>: ${r.baseDays} días de media y datos de hoy.` : `Días con sueño y VFC para tu media: ${r.baseDays} de 14.`} No es un diagnóstico médico.</p>
      ${r.state === 'nodata' || r.state === 'learning' ? `<button class="btn gold block" style="margin-top:12px" data-act="openHealth">Revisar conexión</button>` : ''}
    </div>`, {tabs: clientTabs('today'), sub: CFG.BRAND, backBtn:true});
};
function readinessExceptions(clients, ov){
  if (!ov) return [];
  const by = (rows, cid) => (rows || []).filter(x => x.client_id === cid);
  const out = [];
  (clients || []).filter(c => c.status === 'active').forEach(c => {
    const link = (ov.links || []).find(x => x.client_id === c.id) || null;
    if (!link) return;
    const days = by(ov.days, c.id), logs = by(ov.logs, c.id), picks = by(ov.picks, c.id);
    const r = readinessCompute({link, days, logs, picks, feel: rdFeelOf(picks, today())});
    const y = readinessCompute({link, days, logs, picks, day: addIso(today(), -1), feel: rdFeelOf(picks, addIso(today(), -1))});
    let kind = null, label = '';
    if (r.state === 'red'){ kind = 'red'; label = `${r.score} · rojo${y.state === 'red' ? ' · 2 días en rojo' : ''}`; }
    else if (r.state === 'amber' && ['amber','red'].includes(y.state)){ kind = 'amber'; label = `${r.score} · ámbar repetido`; }
    else if (r.state === 'nodata' && r.syncH != null && r.syncH >= 48){ kind = 'nodata'; label = `Sin datos · ${Math.floor(r.syncH)} h`; }
    if (!kind) return;
    const name = firstName(c.full_name) || 'Hola';
    const draft = kind === 'nodata'
      ? `Hola ${name}, llevas más de 48 horas sin sincronizar tu salud y no me llega tu sueño ni tu VFC. Revisa cuando puedas Perfil › Conectar mi salud. El entreno sigue como marca tu plan; si te notas flojo, ajusta el esfuerzo con el RPE y me cuentas.`
      : `Hola ${name}, hoy tu preparación sale en ${r.score} (${r.title.toLowerCase()}). ${r.reason} Haz el entreno completo, con las mismas series${r.state === 'red' ? ', pero suave a RIR 2-3, lejos del fallo' : ', quedándote 1-2 puntos por debajo de tu RPE objetivo'}. ¿Cómo te notas tú?`;
    out.push({client:c, r, kind, label, draft});
  });
  return out.sort((a,b) => ({red:0,nodata:1,amber:2}[a.kind] - {red:0,nodata:1,amber:2}[b.kind]) || ((a.r.score ?? 999) - (b.r.score ?? 999)));
}


/* ---------- Onboarding primeros 14 días (cliente nuevo) ----------
   Sin tabla nueva: el inicio es welcomed_at (primera entrada ya activo) o, si
   aún no existe, created_at. Solo se enseña a cuentas activas creadas hace
   ≤30 días y dentro de los 14 días desde el inicio: un cliente veterano
   (cuenta antigua o bienvenida antigua) nunca ve la tarjeta. Si Julián tarda
   >30 días en activar una cuenta registrada, ese cliente no entra: es el
   precio de no molestar a los antiguos sin una fecha de activación guardada.
   Cada paso se detecta con datos que ya existen (intake, push_subs, entrenos,
   hábitos de meal_picks, check-ins/fotos y mensajes del coach).
   Avisos: de momento el «mensaje programado» es la tarjeta de Hoy con el texto
   del día (1/3/7/14). Push real a una hora, aunque no abra la app, necesita
   una Edge Function con cron que lea profiles/push_subs y envíe con VAPID
   (la infraestructura de steps-reminder ya manda push; faltaría el modo
   onboarding + registro de envíos para no repetir). No se finge que envía. */
function obStart(c){
  if (!c || c.role === 'coach' || c.status !== 'active' || !c.created_at) return null;
  const created = c.created_at.slice(0, 10);
  if (daysAgo(created) > 30) return null;              // veterano: fuera
  const start = (c.welcomed_at || c.created_at).slice(0, 10);
  const age = daysAgo(start);
  if (age < 0 || age > 14) return null;                 // aún no / ya pasó
  return {start, age, day: Math.min(14, age + 1)};
}
function onboardingState(c, d = {}){
  const ob = obStart(c); if (!ob) return null;
  const {start, age} = ob, tr = trainingFor(c.id);
  const since = iso => iso && iso.slice(0, 10) >= start;
  const logs = (d.logs || []).filter(l => l.date >= start);
  const mets = (d.mets || []).filter(m => m.date >= start);
  const habDays = new Set((d.picks || []).filter(r => r.day >= start && r.picks?._habits &&
    Object.values(r.picks._habits).some(v => v === 1)).map(r => r.day));
  const mealDays = new Set((d.picks || []).filter(r => r.day >= start &&
    Object.keys(r.picks || {}).some(k => k !== '_habits')).map(r => r.day));
  const ck1 = mets.find(m => isCheckin(m) && dayDiff(start, m.date) >= 3);
  const photo = (d.photos || []).some(p => p.date >= start);
  const autoIds = autoMsgIds();
  const coachMsg = (d.msgs || []).some(m => m.sender_id !== c.id && !(m.id && autoIds.has(m.id)) && since(m.created_at) &&
    dayDiff(start, m.created_at.slice(0, 10)) >= 11);
  const ck2 = mets.find(m => isCheckin(m) && dayDiff(start, m.date) >= 11);
  const intakeDone = d.intake?.status === 'submitted' || intakeModeAll()[c.id] === 'skip';
  const steps = [
    {k:'intake', due:0, done:intakeDone, act:'iqEdit', btn:'Completar mi ficha',
     l:'Completa tu ficha de inicio', d:'Tu salud, tus horarios y cómo comes. Con eso ajusto tu plan a tu vida real, no al revés.'},
    {k:'push', due:0, done:(d.pushN || 0) > 0, act:'tab', v:'profile', btn:'Activar avisos',
     l:'Activa los avisos en el móvil', d:'Para que te lleguen los recordatorios sin tener que estar pendiente de la app.'},
    tr
      ? {k:'first', due:1, done:logs.length > 0, act:'tab', v:'train', btn:'Ver mi entreno',
         l:'Primera sesión en 48 horas', d:'Sin buscar el día perfecto: una sesión fácil, con tiempo de sobra, y a casa. Lo importante es arrancar.'}
      : {k:'first', due:1, done:mealDays.size > 0, act:'tab', v:'food', btn:'Ver mi alimentación',
         l:'Primer día con tu plan de comidas', d:'Elige tus opciones en cada comida y márcalas. Sin hacerlo perfecto: empezar ya cuenta.'},
    {k:'habits', due:2, done:habDays.size >= 3, act:'obHabits', btn:'Marcar hábitos de hoy',
     l:'Marca tus hábitos 3 días', d:'Entreno o paseo, pasos, proteína y hora de dormir. Un toque al día, pensado para quien trabaja y tiene familia.'},
    {k:'ck1', due:6, done:!!ck1, act:'checkinNew', btn:'Hacer mi check-in',
     l:'Check-in de la primera semana', d:`Peso, medidas y cómo ha ido la semana${photo ? '' : ' (y fotos si te tocan)'}. Con eso veo si el plan encaja contigo.`},
    {k:'review', due:13, done:!!(coachMsg || ck2), act:'tab', v:'chat', btn:'Escribir a mi coach',
     l:'Revisión del día 14', d:'Vemos juntos cómo han ido estas dos semanas y ajustamos lo que haga falta para las siguientes.'},
  ];
  const done = steps.filter(x => x.done).length;
  const next = steps.find(x => !x.done && x.due <= age) || steps.find(x => !x.done) || null;
  const msg = age >= 13 ? 'Dos semanas ya. Toca revisar cómo ha ido y ajustar: escríbeme y lo vemos.'
    : age >= 6 ? 'Primera semana casi cerrada. Tu check-in me dice más que la báscula sola: hazlo cuando te toque.'
    : age >= 2 ? '¿Cómo va la cosa? Si algo no encaja con tu trabajo o tu familia, dímelo y lo adaptamos. Para eso estoy.'
    : 'Bienvenido. Estos primeros días van de arrancar sin agobios: un paso cada vez, a tu ritmo.';
  return {...ob, steps, done, total: steps.length, next, msg, tr};
}
function onboardingHTML(c, d, asCoach){
  const ob = onboardingState(c, d); if (!ob) return '';
  const pct = Math.round(ob.done / ob.total * 100);
  const row = x => `<div class="ob-row ${x.done ? 'on' : ''} ${ob.next === x ? 'next' : ''}">
      <span class="ob-tick">${x.done ? icon('check') : ''}</span>
      <span class="grow"><b>${esc(x.l)}</b>
        <span class="small muted" style="display:block">${esc(x.d)}</span></span>
      <span class="tiny muted">${x.done ? 'Hecho' : x.due <= ob.age ? 'Ahora' : `Día ${x.due + 1}`}</span>
    </div>`;
  const btn = !asCoach && ob.next
    ? `<button class="btn gold block" style="margin-top:10px" data-act="${ob.next.act}"${ob.next.v ? ` data-v="${ob.next.v}"` : ''}>${esc(ob.next.btn)}</button>` : '';
  const coachBtn = asCoach && ob.next
    ? `<button class="btn light block" style="margin-top:10px" data-act="ctab" data-v="chat">${icon('chat')} Escribirle</button>` : '';
  return `<div class="sec-title">${asCoach ? 'Onboarding · primeros 14 días' : 'Tus primeros 14 días'}<span class="r muted">día ${ob.day} de 14</span></div>
  <div class="card ob-card">
    <div class="row between"><b>${ob.done === ob.total ? '¡Arranque completado! 🎉' : `${ob.done} de ${ob.total} pasos`}</b>
      <span class="tiny muted">${pct} %</span></div>
    <div class="bar" style="margin:8px 0 4px"><i style="width:${pct}%"></i></div>
    ${asCoach ? '' : `<p class="small" style="margin:8px 2px 2px">${esc(ob.msg)}</p>`}
    ${ob.steps.map(row).join('')}
    ${btn}${coachBtn}
  </div>`;
}
async function onboardingData(c, base = {}){
  if (!obStart(c)) return null;
  const [intake, pushN, photos, picks, msgs] = await Promise.all([
    base.intake !== undefined ? base.intake : api.intake(c.id).catch(() => null),
    api.pushCount(c.id).catch(() => 0),
    api.photos(c.id).catch(() => []),
    base.picks || api.mealPicks(c.id, 30).catch(() => []),
    api.messagesLight(c.id).catch(() => []),
  ]);
  return {intake, pushN, photos, picks, msgs, logs: base.logs || [], mets: base.mets || []};
}

VIEWS.today = async () => {
  const miss = [];
  const [{plan, logs, mets, miss: m0}, bill, h, habRows] = await Promise.all([myData(), softLoad(api.billing(S.me.id), 'tu estado de pago', null, miss), healthData(S.me.id).catch(() => ({})), softLoad(api.mealPicks(S.me.id, 60), 'tus hábitos', [], miss), refreshSettings()]);
  miss.push(...(m0 || []));
  S.myRule = planRule(progOf(S.me.id, bill?.plan_name));
  const tr = trainingOn();
  const ws = mets.filter(m => m.weight_kg != null), cur = ws.at(-1), first = ws[0];
  const diff = cur && first && ws.length > 1 ? num(cur.weight_kg) - num(first.weight_kg) : null;
  const n7 = logs.filter(l => daysAgo(l.date) < 7).length;
  const w = checkinWindow(S.me.id), ck = checkinOf(mets, w);
  const ckCard = ck
    ? `<div class="card ck ok"><span class="mini">${icon('check')}</span><div class="grow"><b>Check-in enviado</b><div class="small muted">${esc(cap(fmtDate(ck.date, {weekday:'long', day:'numeric', month:'long'})))}. El siguiente es el ${esc(fmtDate(w.next, {weekday:'long', day:'numeric', month:'long'}))}.</div></div></div>`
    : `<div class="card ck due"><div class="row between" style="gap:10px"><div><b>${w.dueToday ? 'Hoy toca tu check-in' : `Check-in pendiente desde el ${esc(w.day)}`}</b>
        <div class="small muted">Peso, medidas, cómo ha ido la semana y fotos si te tocan. 3 minutos.</div></div><span class="mini">${icon('scale')}</span></div>
        <button class="btn gold block" style="margin-top:12px" data-act="checkinNew">Hacer check-in</button></div>`;
  const locked = payOverdue(bill);
  let trainCard;
  if (locked) trainCard = payLockHTML(bill, 'plan');
  else if (!plan) trainCard = empty('Todavía no tienes plan', `${firstName(CFG.COACH_NAME) || 'Tu coach'} te lo preparará pronto.`);
  else {
    const lastDay = logs.find(l => l.plan_id === plan.id)?.day_name;
    const i = lastDay ? (plan.days.findIndex(d => d.name === lastDay) + 1) % plan.days.length : 0, d = plan.days[i];
    const doneToday = logs.some(l => l.date === today());
    trainCard = `<div class="card dcard next"><div class="dhead"><h3>${esc(d.name)}</h3><span class="badge tt">${doneToday ? 'El siguiente' : 'Te toca'}</span></div><div class="dbody">
      <div class="small muted">${d.exercises.length} ${isTb(d) ? 'bloques' : 'ejercicios'}${doneToday ? '. Hoy ya has entrenado: ¡bien hecho!' : ''}</div>
      ${isTb(d) && !doneToday ? tbSummaryHTML(d, plan.created_at, {gold: false}) : ''}
      <div class="target">${d.exercises.slice(0, 4).map(x => `<span class="chip">${esc(x.name || 'Ejercicio')}</span>`).join('')}${d.exercises.length > 4 ? `<span class="chip">+${d.exercises.length - 4}</span>` : ''}</div>
      <button class="btn block gold" style="margin-top:10px" data-act="startDay" data-d="${i}">${icon('play', true)} Empezar entreno</button></div></div>`;
  }
  const hd = (h.days || []).find(x => x.day === today());
  const goal = parseInt((S.settings || {}).steps_goal, 10) || 10000;
  const hLast = k => { const ds = h.days || []; for (let i = ds.length - 1; i >= 0; i--) if (ds[i][k] != null) return ds[i]; return null; };
  const hSt = healthStatus(h.link, h.days || []);
  const hBits = h.link ? [['steps', v => `${fmtNum(v, 0)} pasos`], ['sleep_h', v => `${fmtSleep(v)} de sueño`], ['resting_hr', v => `FC reposo ${fmtNum(v, 0)}`]]
    .filter(([k]) => (h.link.metrics || []).includes(k)).map(([k, f]) => { const L = hLast(k); return L ? f(L[k]) + (L.day === today() ? '' : ` (${relDate(L.day)})`) : null; }).filter(Boolean) : [];
  const steps = h.link ? `<div class="card tap item" data-act="openHealth"><span class="mini ic-health">${icon('heart')}</span><div class="grow"><b>${hBits.join(' · ') || 'Salud conectada, esperando datos'}</b>
      ${hd?.steps != null ? `<div class="bar"><i style="width:${Math.min(100, Math.round(hd.steps / goal * 100))}%"></i></div>` : ''}
      <div class="tiny muted">${hSt.k === 'ok' ? `Meta de pasos: ${fmtNum(goal, 0)} · último envío ${esc(ago(h.link.last_sync_at))}` : '⚠️ Sin datos recientes: toca para revisar la conexión'}</div></div><span class="chev">›</span></div>`
    : `<div class="card tap item" data-act="openHealth"><span class="mini ic-health">${icon('heart')}</span><div class="grow"><b>Conecta tu salud</b><div class="small muted">Pasos, sueño y pulsaciones sin apuntar nada. iPhone y Android, 2 minutos.</div></div><span class="chev">›</span></div>`;
  // Hábitos: historial + marcas automáticas de hoy (se guardan para que las vea el coach)
  const habHist = habHistory(habRows), habA = habAuto(logs, hd, goal);
  const habToday = {...(habHist[today()] || {})}; let habNew = false;
  HABITS.forEach(hb => { if (habToday[hb.k] == null && habA[hb.k]){ habToday[hb.k] = 1; habNew = true; } });
  if (habNew){ const loc = habLocal(); loc[today()] = {...(loc[today()] || {}), ...habToday}; habLocalSet(loc); habSync(); }
  S.cache.hab = {hist: habHist, auto: habA};
  S.cache.rdMine = true;
  const rd = readinessCompute({link:h.link, days:h.days || [], logs, picks:habRows});
  S.cache.readiness = rd;
  const obD = await onboardingData(S.me, {logs, mets, picks: habRows});
  return shell('Hoy', `
    <div class="row between" style="margin-bottom:10px;gap:10px;align-items:flex-start"><div><h1>Hola, ${esc(firstName(S.me.full_name))}</h1>
      ${S.me.goal ? `<p class="small" style="margin:4px 0 0"><span class="muted">Tu objetivo:</span> <b>${esc(S.me.goal)}</b></p>` : ''}</div>${payDuePill(bill)}</div>
    ${missHTML(miss)}${payBanner(bill)}
    ${readinessCardHTML(rd, tr)}
    <div class="sec-title" style="margin-top:10px">${w.every > 1 ? `Check-in cada ${w.every} semanas` : 'Check-in semanal'}</div>${ckCard}
    ${tr ? `<div class="sec-title">Entreno de hoy</div>${locked ? '' : sessResumeHTML(S.me.id)}${trainCard}` : ''}
    ${tr && plan && !locked ? `<button class="btn light block" style="margin-top:10px" data-act="tab" data-v="train">Ver todo el plan</button>` : ''}
    ${obD ? onboardingHTML(S.me, obD, false) : ''}
    ${locked ? '' : taperCardHTML(taperPhase(S.me.id), cur ? num(cur.weight_kg) : null)}
    ${habitsCardHTML(habHist, habA)}
    <div class="sec-title">Tu salud</div>${steps}
    <div class="sec-title">Tu progreso</div>
    <div class="stats" ${tr ? '' : 'style="grid-template-columns:1fr 1fr"'}>
      <div class="stat"><small>Peso actual</small><b>${cur ? fmtNum(num(cur.weight_kg)) : '-'}</b>${cur ? '<i>kg</i>' : ''}</div>
      <div class="stat"><small>Desde el inicio</small><b class="${diff ? (diff > 0 ? 'up' : 'down') : ''}" style="font-size:30px">${diff == null ? '-' : diff === 0 ? '±0' : sign(diff)}</b>${diff == null ? '' : '<i>kg</i>'}</div>
      ${tr ? `<div class="stat"><small>Entrenos esta semana</small><b>${n7}</b></div>` : ''}
    </div>
  `, {tabs: clientTabs('today'), sub: CFG.BRAND});
};

/* ---------- Check-in semanal (cliente) ---------- */
VIEWS.checkin = async () => {
  if (!S.draft){
    const {mets, logs} = await myData();
    const prev = [...mets].reverse().find(m => m.weight_kg != null) || null;
    S.draft = {id: uid(), client_id: S.me.id, date: today(), weight_kg:'', waist_cm:'', hip_cm:'', body_fat:'', visceral_fat:'', muscle_kg:'', chest_cm:'', arm_cm:'', thigh_cm:'',
      sleep:null, stress:null, energy:null, diet:null, comment:'', _prev: prev, _n7: logs.filter(l => daysAgo(l.date) < 7).length};
    S.ckPhotos = {}; S.ckBia = null;
  }
  const m = S.draft, prev = m._prev;
  const lastPhoto = (await api.photos(S.me.id).catch(() => []))[0]?.date;
  const pw = ruleOf(S.me.id)?.photos || 2, photosDue = !lastPhoto || daysAgo(lastPhoto) >= pw * 7 - 3;
  const scale = (k, l) => `<div><div class="small muted" style="margin-bottom:6px">${l}</div><div class="scale s10">${[1,2,3,4,5,6,7,8,9,10].map(v => `<button class="${m[k] === v ? 'on' : ''}" data-act="mscale" data-k="${k}" data-v="${v}">${v}</button>`).join('')}</div></div>`;
  const f = (k, l, u, ph = '') => `<label class="f">${l}${u ? ` (${u})` : ''}<input class="in" inputmode="decimal" data-path="${k}" value="${esc(m[k])}" placeholder="${esc(ph)}"></label>`;
  const step = (n, t) => `<div class="ck-step"><span>${n}</span>${t}</div>`;
  return shell('Check-in semanal', `
    <p class="small" style="margin:0 2px 12px">Pésate en ayunas, después de ir al baño. Mide la cintura a la altura del ombligo.</p>
    ${step(1, 'Peso y medidas')}
    <div class="card stack">
      <div class="grid2">${f('weight_kg', 'Peso', 'kg', prev ? fmtNum(num(prev.weight_kg)) : '')}${f('waist_cm', 'Cintura', 'cm', prev?.waist_cm != null ? fmtNum(num(prev.waist_cm)) : '')}</div>
      ${f('hip_cm', 'Cadera', 'cm', prev?.hip_cm != null ? fmtNum(num(prev.hip_cm)) : '')}
      ${prev ? `<p class="tiny muted" style="margin:-4px 0 0">En gris, lo que apuntaste la última vez (${esc(relDate(prev.date))}).</p>` : ''}
      <label class="upl bia-up"><input type="file" accept="image/*,.heic,.heif" data-bia hidden><span class="upl-box ${S.ckBia ? 'has' : ''}" data-prev="bia" ${S.ckBia ? `style="background-image:url('${URL.createObjectURL(S.ckBia)}')"` : ''}>${icon('camera')}<b>📷 Captura de tu báscula</b><small>${S.ckBia ? 'Captura lista ✓ Toca para cambiarla' : 'Bioimpedancia: sube la captura de la app y relleno tus datos'}</small></span></label>
      <p class="tiny muted" style="margin:0">La captura se adjunta aquí y ${esc(firstName(CFG.COACH_NAME) || 'tu coach')} la ve en Progreso › Fotos. Si no se leen los datos, escríbelos a mano en «Más medidas».</p>
      <details${BIA_K.some(k => m[k] !== '' && m[k] != null) ? ' open' : ''}><summary class="small">Más medidas (báscula de bioimpedancia, perímetros)</summary>
        <div class="stack" style="margin-top:10px">
        <div class="grid3">${f('body_fat','Grasa','%')}${f('visceral_fat','Visceral','nivel')}${f('muscle_kg','Músculo','kg')}</div>
        ${biaFields(f)}
        <p class="tiny muted" style="margin:-4px 0 0">Apunta solo los datos que te dé tu báscula.</p>
        <div class="grid3">${f('chest_cm','Pecho','cm')}${f('arm_cm','Brazo','cm')}${f('thigh_cm','Muslo','cm')}</div></div></details>
    </div>
    ${step(2, 'Cómo ha ido la semana')}
    <div class="card stack">
      ${trainingOn() ? `<p class="small" style="margin:0">Entrenos en los últimos 7 días: <b>${m._n7}</b></p>` : ''}
      ${scale('diet', 'Dieta: 1 casi nada, 10 la he clavado')}
      ${scale('sleep', 'Sueño: 1 fatal, 10 genial')}
      ${scale('stress', 'Estrés: 1 nada, 10 mucho')}
      ${scale('energy', 'Energía: 1 sin fuerzas, 10 a tope')}
    </div>
    ${step(3, `Fotos ${photosDue ? '<em class="badge gold" style="font-style:normal">Te tocan</em>' : '<small class="muted">(opcional esta semana)</small>'}`)}
    <div class="card"><p class="small muted" style="margin:0 0 10px">${photosDue ? 'Frente, espalda y perfil. Misma luz, misma ropa y a la misma hora que las anteriores.' : `Tus últimas fotos son de ${esc(relDate(lastPhoto))}. Las siguientes, cuando pasen ${pw} semanas.`}</p>
      <div class="grid3">${['frente','espalda','perfil'].map(p => `<label class="upl"><input type="file" accept="image/*,.heic,.heif" data-pose="${p}" hidden><span class="upl-box ${S.ckPhotos[p] ? 'has' : ''}" data-prev="${p}" ${S.ckPhotos[p] ? `style="background-image:url('${URL.createObjectURL(S.ckPhotos[p])}')"` : ''}>${icon('camera')}<b>${cap(p)}</b><small>Toca aquí</small></span></label>`).join('')}</div></div>
    ${step(4, 'Para tu coach')}
    <label class="f"><textarea class="in" rows="4" data-path="comment" placeholder="Qué tal la semana, dudas, molestias, comidas fuera...">${esc(m.comment)}</textarea></label>
    <button class="btn gold block" style="margin-top:14px" data-act="checkinSave">${icon('send')} Enviar check-in</button>
    <p class="tiny muted center">${esc(firstName(CFG.COACH_NAME) || 'Tu coach')} lo recibe en Mensajes con un resumen.</p>
  `, {backBtn: true, sub: 'Seguimiento'});
};
VIEWS.checkin.mount = () => {
  bindDraft();
  const bi = document.querySelector('input[data-bia]'); if (bi) bi.onchange = async () => {
    const blob = await pickPhoto(bi, document.querySelector('[data-prev="bia"]'), 2000); if (!blob) return;
    S.ckBia = blob; toast('Leyendo la captura… (la primera vez tarda unos segundos)', 15000);
    try { const v = await biaFromImage(blob); const n = Object.keys(v).length;
      Object.entries(v).forEach(([k, x]) => { S.draft[k] = String(x).replace('.', ','); });
      toast(n ? `He leído ${n} datos de la captura. Revísalos antes de enviar.` : 'No he podido leer los datos, pero la captura se enviará a tu coach. Si quieres, escríbelos a mano.', 5000);
      render();
    } catch(e){ toast((e && e.message) || 'No he podido leer la captura; se enviará igualmente a tu coach.', 5000); render(); }
  };
  document.querySelectorAll('.upl input[type=file][data-pose]').forEach(inp => inp.onchange = async () => {
    const blob = await pickPhoto(inp, document.querySelector(`[data-prev="${inp.dataset.pose}"]`));
    if (blob) S.ckPhotos[inp.dataset.pose] = blob;
  });
};

/* ---------- Sesión de entreno (cliente) ---------- */
/* Cambiar un ejercicio en la sesión (máquina ocupada, molestia...): se elige de la biblioteca
   (ejercicios conocidos + los que tienen vídeo) o se escribe uno nuevo. Se conservan series,
   reps, descanso y lo ya apuntado; el vídeo pasa a ser el del ejercicio nuevo si lo hay,
   y queda constancia de cuál era el del plan (swapped_from) para que el coach lo vea. */
const exSwapNames = () => [...new Map([...EXERCISES, ...Object.keys(vidAll())].map(n => [normEx(n), n])).values()]
  .sort((a, b) => a.localeCompare(b, 'es'));
function exSwapModal(current, onPick){
  const names = exSwapNames();
  modal(`<h2>Cambiar ejercicio</h2>
    <p class="muted small">Ahora: <b>${esc(current)}</b>. Se conservan las series, las repeticiones y el descanso, y lo que ya hayas apuntado.</p>
    <input class="in" id="exSwapQ" placeholder="Buscar en la biblioteca" style="margin-top:10px">
    <div class="exswap-list" id="exSwapList"></div>
    <div class="lbl" style="margin-top:12px">O escribe uno nuevo</div>
    <div class="row" style="gap:6px"><input class="in grow" id="exSwapNew" placeholder="Nombre del ejercicio">
      <button class="btn gold" data-x="new">${icon('check')} Usar este</button></div>
    <button class="btn light block" data-x="no" style="margin-top:12px">Cancelar</button>`, (m, close) => {
    const list = m.querySelector('#exSwapList'), q = m.querySelector('#exSwapQ');
    const draw = () => { const f = normEx(q.value.trim());
      const hits = names.filter(n => normEx(n) !== normEx(current) && (!f || normEx(n).includes(f))).slice(0, 60);
      list.innerHTML = hits.length ? hits.map(n => `<button class="exswap-it" data-n="${esc(n)}"><span class="grow">${esc(n)}</span>${vidFor(n) ? '<span class="badge ok">con vídeo</span>' : ''}</button>`).join('')
        : '<p class="muted small center" style="margin:10px 0">Ninguno con ese nombre. Escríbelo abajo.</p>';
      list.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { close(); onPick(b.dataset.n); }); };
    q.oninput = draw; draw();
    m.querySelector('[data-x=no]').onclick = close;
    m.querySelector('[data-x=new]').onclick = () => { const v = m.querySelector('#exSwapNew').value.replace(/\s+/g, ' ').trim();
      if (!v) return toast('Escribe el nombre del ejercicio');
      if (normEx(v) === normEx(current)) return toast('Ese ya es el ejercicio de ahora');
      close(); onPick(v.charAt(0).toUpperCase() + v.slice(1)); };
    setTimeout(() => q.focus(), 50);
  });
}
/* Aplica el cambio a una entrada de la sesión sin tocar sus series ya apuntadas.
   Los valores en gris de la vez anterior eran del ejercicio viejo: se quitan para no
   rellenar kilos de otro ejercicio al marcar el check (las reps del plan se quedan). */
function applyExSwap(e, name){
  if (!e._swapFrom) e._swapFrom = e.exercise;
  if (normEx(name) === normEx(e._swapFrom)) delete e._swapFrom;
  e.exercise = name;
  e._target = {...(e._target || {}), name, video: '', notes: ''};
  e._last = null;
  e.sets.forEach(st => { st._prev = null; st._ph = {}; });
}
const exSwapBtn = ei => `<button class="btn ghost sm exswap-btn" data-act="exSwap" data-e="${ei}">${icon('swap')} Cambiar ejercicio</button>`;
const exSwappedNote = e => e._swapFrom && normEx(e._swapFrom) !== normEx(e.exercise)
  ? `<div class="exswap-note">${icon('swap')} Cambiado: en el plan era <b>${esc(e._swapFrom)}</b></div>` : '';
function tbSessionHTML(s){
  const d = s._tbd, w = tbWeek(d, s._tbc), r = tbInt(d.tabata.rounds, 8);
  return `${tbSummaryHTML(d, s._tbc)}<div class="stack">${s.entries.map((e, ei) => { const t = e._target || {}, st = e.sets[0] || {}, v = exVideo({...t, name: e.exercise});
    return `<div class="exs">
      <div class="exs-head"><div class="row between" style="gap:8px;align-items:flex-start"><b>Bloque ${ei + 1} · ${esc(e.exercise)}</b>${exSwapBtn(ei)}</div>
        ${exSwappedNote(e)}
        <div class="target"><span class="chip">${r} rondas</span><span class="chip rest">${icon('clock')} ${w.work} s / ${w.rest} s</span></div>
        ${exTip(e.exercise) ? `<div class="extip">${esc(exTip(e.exercise))}</div>` : ''}
        ${coachNote(t) ? `<div class="exnote"><b>Nota del coach:</b> ${esc(coachNote(t))}</div>` : ''}
        ${vidHTML(v, e.exercise)}</div>
      <div class="set-head tb"><span>Bloque</span><span>Anterior</span><span>Ronda más floja</span><span></span></div>
      <div class="set tb ${st._done ? 'done' : ''}" data-set="${ei}.0"><span class="n">${ei + 1}</span>
        <span class="prev">${st._prev?.reps ? esc(st._prev.reps) : '-'}</span>
        <input class="in" inputmode="numeric" data-path="entries.${ei}.sets.0.reps" value="${esc(st.reps || '')}" placeholder="${esc(st._ph?.reps || 'reps')}">
        <button class="tick" data-act="tbDone" data-e="${ei}" aria-label="Hecho">${icon('check')}</button></div>
      <div class="set-note ${st._done || st.note ? '' : 'hidden'}" data-note="${ei}.0"><input class="in" data-path="entries.${ei}.sets.0.note" value="${esc(st.note || '')}" placeholder="¿Cómo ha ido el bloque? (opcional)"></div>
    </div>`; }).join('')}</div>`;
}
VIEWS.session = async () => {
  if (S.me.role !== 'coach' && !S.p.edit){ // corregir un entreno ya registrado sí puede
    const bill = await api.billing(S.me.id).catch(() => null);
    if (payOverdue(bill)) return shell('Entreno', payLockHTML(bill, 'entreno'), {tabs: clientTabs('train'), sub: CFG.BRAND});
  }
  if (!S.draft && S.p.edit){
    // Corregir un entreno ya guardado: mismas filas, con lo que se apuntó
    const l = S.cache.logsById?.[S.p.edit]; if (!l){ back(); return ''; }
    let days = []; try { if (S.me.role !== 'coach') days = (await myData()).plan?.days || []; } catch(e){}
    const day = days.find(d => d.name === l.day_name) || {};
    S.draft = {_edit: true, _dur: l.duration_min ?? null, id: l.id, client_id: l.client_id, plan_id: l.plan_id, day_name: l.day_name, _dayNotes: '', _t0: null, date: l.date, rpe: l.rpe ?? null, notes: l.notes || '',
      entries: (l.entries || []).map(e => ({exercise: e.exercise, _swapFrom: e.swapped_from || '', _target: (day.exercises || []).find(x => x.name === (e.swapped_from || e.exercise)) || {}, _last: null,
        sets: (e.sets || []).map((st, i) => ({reps: st.reps ?? '', kg: String(st.kg ?? '').replace('.', ','), rir: st.rir ?? '', note: st.note || '', drops: st.drops, _ph: {}, _prev: null, _i: i, _done: true}))}))};
  }
  if (!S.draft){
    const saved = sessStored(S.me.id);
    if (saved && saved._dayIdx === S.p.dayIdx){ S.draft = saved; toast('Has vuelto a tu entreno: está todo lo que apuntaste', 3000); }
  }
  if (!S.draft){
    await refreshSettings();
    const {plan, logs} = await myData();
    const day = plan.days[S.p.dayIdx], ph = taperPhase(S.me.id);
    if (isTb(day)) S.draft = {_tbd: {tabata: day.tabata, exercises: day.exercises.map(x => ({name: x.name}))}, _tbc: plan.created_at, id: uid(), client_id: S.me.id, plan_id: plan.id, day_name: day.name, _dayNotes: day.notes || '', _t0: sessT0(S.me.id, plan.id, day.name), date: today(), rpe: null, notes: '',
      entries: day.exercises.map(x => { const last = lastFor(logs, x.name), p0 = last?.sets[0] || {};
        return {exercise: x.name, _target: x, _last: last, sets: [{reps: '', kg: '', rir: '', _ph: {reps: p0.reps || ''}, _prev: last ? p0 : null, _i: 0, _done: false}]}; })};
    else S.draft = {_taper: ph, id: uid(), client_id: S.me.id, plan_id: plan.id, day_name: day.name, _dayNotes: day.notes || '', _t0: sessT0(S.me.id, plan.id, day.name), date: today(), rpe: null, notes: '',
      entries: day.exercises.map(x => {
        const last = lastFor(logs, x.name);
        const n = taperSets(Math.max(1, x.detail?.length || parseInt(x.sets) || (last ? last.sets.length : 3)), ph);
        return {exercise: x.name, _target: x, _last: last, sets: Array.from({length: n}, (_, i) => ({reps: '', kg: '', rir: '', _ph: last?.sets[i] || last?.sets.at(-1) || {}, _prev: last?.sets[i] || null, _i: i, _done: false}))};
      })};
  }
  const s = S.draft;
  const dayNotes = s._dayNotes || '';
  /* Superseries enteras (todas las series enlazadas con el siguiente ejercicio): una sola tarjeta por rondas,
     A y B una debajo de otra, cada una con su kg, reps y RIR; el descanso empieza al marcar el último ejercicio de la ronda. */
  const isSS = e => e?._target?.kind === 'super' && !(e._target.detail || []).some(z => z.type && z.type !== 'super');
  const groups = []; for (let i = 0; i < s.entries.length; i++){ const g = [i]; while (isSS(s.entries[g.at(-1)]) && g.at(-1) + 1 < s.entries.length) g.push(g.at(-1) + 1); groups.push(g); i = g.at(-1); }
  const LT = 'ABCDEF';
  const setRow = (e, ei, st, si, lab) => { const t = e._target || {}; return `<div class="set ${st._done ? 'done' : ''}" data-set="${ei}.${si}">
          <span class="n ${lab.length > 2 ? 'sm' : ''}">${lab}</span>
          <span class="prev">${st._prev && (st._prev.kg || st._prev.reps) ? `${esc(st._prev.kg || '-')}<i>×</i>${esc(st._prev.reps || '-')}${st._prev.rir !== undefined && st._prev.rir !== '' ? `<em>RIR ${esc(st._prev.rir)}</em>` : ''}` : '-'}</span>
          <input class="in" inputmode="decimal" data-path="entries.${ei}.sets.${si}.kg" value="${esc(st.kg)}" placeholder="${esc(phOf(t, st, si).kg)}">
          <input class="in" inputmode="numeric" data-path="entries.${ei}.sets.${si}.reps" value="${esc(st.reps)}" placeholder="${esc(phOf(t, st, si).reps)}">
          <input class="in rir" inputmode="numeric" data-path="entries.${ei}.sets.${si}.rir" value="${esc(st.rir ?? '')}" placeholder="${esc(phOf(t, st, si).rir)}">
          <button class="tick" data-act="setDone" data-e="${ei}" data-s="${si}" aria-label="Hecha">${icon('check')}</button>
        </div>
        <div class="set-note ${st._done || st.note ? '' : 'hidden'}" data-note="${ei}.${si}"><input class="in" data-path="entries.${ei}.sets.${si}.note" value="${esc(st.note || '')}" placeholder="¿Cómo ha ido? (opcional)"></div>`; };
  const ssCard = g => { const es = g.map(i => s.entries[i]), rounds = Math.max(...es.map(e => e.sets.length)), rl = restOf(es.at(-1)._target || {}, s.day_name);
    return `<div class="exs ss">
      <div class="exs-head"><div class="ss-title">${g.length === 2 ? 'Superserie' : g.length === 3 ? 'Triserie' : 'Circuito'}${rl ? `<span class="chip rest">${icon('clock')} Descanso ${mmss(rl)} al acabar la ronda</span>` : ''}</div>
        ${es.map((e, k) => { const t = e._target || {}, v = exVideo({...t, name: e.exercise});
          return `<div class="ss-ex"><span class="ss-l">${LT[k]}</span><div class="grow"><div class="row between" style="gap:8px;align-items:flex-start"><b>${esc(e.exercise)}</b>${exSwapBtn(g[k])}</div>
            ${exSwappedNote(e)}
            <div class="target">${t.detail?.length ? `<span class="chip">${esc(detReps(t))} reps</span>` : t.reps ? `<span class="chip">${esc(t.reps)}${/^\d+(\s*[-/]\s*\d+)*$/.test(String(t.reps).trim()) ? ' reps' : ''}</span>` : ''}${t.rir ? `<span class="chip">RIR ${esc(t.rir)}</span>` : ''}${t.load ? `<span class="chip gold">${esc(t.load)}</span>` : ''}</div>
            ${coachNote(t) ? `<div class="exnote"><b>Nota del coach:</b> ${esc(coachNote(t))}</div>` : ''}
            ${vidHTML(v, e.exercise)}</div></div>`; }).join('')}
        <div class="tiny muted" style="margin-top:6px">Haz ${g.map((_, k) => LT[k]).join(', ').replace(/, ([^,]*)$/, ' y $1')} seguidos, sin descanso entre ellos. Apunta kg, repeticiones y RIR de cada uno.</div>
      </div>
      <div class="set-head"><span>Serie</span><span>Anterior</span><span>Kg</span><span>Reps</span><span>RIR</span><span></span></div>
      ${Array.from({length: rounds}, (_, si) => `<div class="ss-round">Ronda ${si + 1}${s._taper?.f ? '' : ` de ${rounds}`}</div>${g.map((ei, k) => { const e = s.entries[ei], st = e.sets[si];
        return st ? `<div class="ss-who">${LT[k]} · ${esc(e.exercise)}</div>` + setRow(e, ei, st, si, `${si + 1}${LT[k]}`) : ''; }).join('')}`).join('')}
      <div class="exs-foot row between"><button class="btn ghost sm" data-act="ssAdd" data-es="${g.join(',')}">${icon('plus')} Ronda</button>${rounds > 1 ? `<button class="btn ghost sm" data-act="ssDel" data-es="${g.join(',')}">Quitar ronda</button>` : ''}</div>
    </div>`; };
  return shell(s.day_name, `
    ${s._edit ? `<div class="card cream small" style="margin-bottom:10px"><b>Corrigiendo un entreno guardado.</b> Cambia los kg, repeticiones o RIR que estén mal y pulsa <b>Guardar cambios</b>.</div>` : ''}
    ${s._taper ? taperCardHTML(s._taper, null, {food: false}) : ''}
    ${dayNotes ? `<div class="card cream small" style="margin-bottom:10px">${esc(dayNotes).replace(/\n/g, '<br>')}</div>` : ''}
    <label class="f" style="margin-bottom:10px">Fecha<input class="in" type="date" data-path="date" value="${esc(s.date)}"></label>
    ${s._tbd ? tbSessionHTML(s) : ''}
    <div class="stack">${s._tbd ? '' : groups.map(g => g.length > 1 ? ssCard(g) : (ei => { const e = s.entries[ei];
      const t = e._target || {};
      return `<div class="exs">
        <div class="exs-head"><div class="row between" style="gap:8px;align-items:flex-start"><b>${esc(e.exercise)}</b>${exSwapBtn(ei)}</div>
          ${exSwappedNote(e)}
          <div class="target">${t.sets ? `<span class="chip">${esc(t.sets)} series${s._taper?.f && e.sets.length < (parseInt(t.sets) || 0) ? ` · hoy ${e.sets.length} por el tapering` : ''}</span>` : ''}${t.reps && !t.detail?.length ? `<span class="chip">${esc(t.reps)}${/^\d+(\s*[-/]\s*\d+)*$/.test(String(t.reps).trim()) ? ' reps' : ''}</span>` : ''}${t.detail?.length ? `<span class="chip">${esc(detReps(t))} reps</span>` : ''}${hasType(t, 'super') ? `<span class="chip ty-super">Superserie${s.entries[ei + 1] ? ` + ${esc(s.entries[ei + 1].exercise)}` : ''}</span>` : ''}${hasType(t, 'backoff') ? '<span class="chip ty-bo">Back off</span>' : ''}${t.rir ? `<span class="chip">RIR ${esc(t.rir)}</span>` : ''}${restOf(t, s.day_name) ? `<span class="chip rest">${icon('clock')} Descanso ${mmss(restOf(t, s.day_name))}</span>` : t.rest ? `<span class="chip">${esc(t.rest)}</span>` : ''}${t.load ? `<span class="chip gold">${esc(t.load)}</span>` : ''}</div>
          ${exTip(e.exercise) ? `<div class="extip">${esc(exTip(e.exercise))}</div>` : ''}
          ${coachNote(t) ? `<div class="exnote"><b>Nota del coach:</b> ${esc(coachNote(t))}</div>` : ''}
          ${vidHTML(exVideo({...t, name: e.exercise}), e.exercise)}
          ${e._last ? `<div class="tiny muted" style="margin-top:4px">"Anterior" es lo que hiciste ${esc(relDate(e._last.date))}.</div>` : ''}
        </div>
        <div class="set-head"><span>Serie</span><span>Anterior</span><span>Kg</span><span>Reps</span><span>RIR</span><span></span></div>
        ${e.sets.map((st, si) => { const dt = detOf(t, si) || {}, ty = setTypeOf(t, si) || (st.drops?.length ? 'backoff' : ''); return `${ty === 'super' ? `<div class="set-tag ty-super">Superserie${s.entries[ei + 1] ? ` con ${esc(s.entries[ei + 1].exercise)}` : ''}: sin descanso, haz a continuación la serie del siguiente ejercicio</div>` : ty === 'backoff' ? '<div class="set-tag ty-bo">Back off · serie principal: 6-10 reps con el máximo peso. Después baja la carga un 20-30 % en cada bajada, al fallo</div>' : ''}<div class="set ${st._done ? 'done' : ''} ${ty ? 'ty-' + ty : ''}" data-set="${ei}.${si}">
          <span class="n">${si + 1}</span>
          <span class="prev">${st._prev && (st._prev.kg || st._prev.reps) ? `${esc(st._prev.kg || '-')}<i>×</i>${esc(st._prev.reps || '-')}${st._prev.rir !== undefined && st._prev.rir !== '' ? `<em>RIR ${esc(st._prev.rir)}</em>` : ''}` : '-'}</span>
          <input class="in" inputmode="decimal" data-path="entries.${ei}.sets.${si}.kg" value="${esc(st.kg)}" placeholder="${esc(phOf(t, st, si).kg)}">
          <input class="in" inputmode="numeric" data-path="entries.${ei}.sets.${si}.reps" value="${esc(st.reps)}" placeholder="${esc(phOf(t, st, si).reps || (ty === 'backoff' ? '6-10' : ''))}">
          <input class="in rir" inputmode="numeric" data-path="entries.${ei}.sets.${si}.rir" value="${esc(st.rir ?? '')}" placeholder="${esc(phOf(t, st, si).rir)}">
          <button class="tick" data-act="setDone" data-e="${ei}" data-s="${si}" aria-label="Hecha">${icon('check')}</button>
        </div>
        ${ty === 'backoff' ? Array.from({length: dropsN(st, t, si)}, (_, k) => { const d = (st.drops || [])[k] || {}, pd = (st._ph.drops || [])[k] || {}, pv = (st._prev?.drops || [])[k], plan = (dt.drops || [])[k] || {};
          return `<div class="set drop ${st._done ? 'done' : ''}"><span class="n">↓${k + 1}</span>
            <span class="prev">${pv && (pv.kg || pv.reps) ? `${esc(pv.kg || '-')}<i>×</i>${esc(pv.reps || '-')}${pv.rir !== undefined && pv.rir !== '' ? `<em>RIR ${esc(pv.rir)}</em>` : ''}` : '<span class="muted">Bajada</span>'}</span>
            <input class="in" inputmode="decimal" data-path="entries.${ei}.sets.${si}.drops.${k}.kg" value="${esc(d.kg || '')}" placeholder="${esc(plan.kg || pd.kg || pv?.kg || 'kg')}">
            <input class="in" inputmode="numeric" data-path="entries.${ei}.sets.${si}.drops.${k}.reps" value="${esc(d.reps || '')}" placeholder="${esc(plan.reps || pd.reps || pv?.reps || 'al fallo')}">
            <input class="in rir" inputmode="numeric" data-path="entries.${ei}.sets.${si}.drops.${k}.rir" value="${esc(d.rir ?? '')}" placeholder="${esc(plan.rir ?? pv?.rir ?? '0')}">
            <button class="tick" data-act="dropDel" data-e="${ei}" data-s="${si}" data-k="${k}" aria-label="Quitar bajada">${icon('x')}</button></div>`; }).join('')
          + `<div class="row" style="margin:2px 0 6px"><button class="btn ghost sm ty-bo" data-act="dropAdd" data-e="${ei}" data-s="${si}">${icon('plus')} Añadir bajada</button></div>` : ''}
        ${dt.note ? `<div class="set-cn">Serie ${si + 1}: ${esc(dt.note)}${ty === 'backoff' ? '. Apunta la serie principal arriba y kg, repeticiones y RIR de cada bajada (↓1, ↓2…). Puedes añadir o quitar bajadas según el día.' : ''}</div>` : ''}
        <div class="set-note ${st._done || st.note ? '' : 'hidden'}" data-note="${ei}.${si}"><input class="in" data-path="entries.${ei}.sets.${si}.note" value="${esc(st.note || '')}" placeholder="¿Cómo ha ido la serie ${si + 1}? (opcional)"></div>`; }).join('')}
        <div class="exs-foot row between"><button class="btn ghost sm" data-act="setAdd" data-e="${ei}">${icon('plus')} Serie</button>${e.sets.length > 1 ? `<button class="btn ghost sm" data-act="setDel" data-e="${ei}">Quitar serie</button>` : ''}</div>
      </div>`; })(g[0])).join('')}</div>
    <div class="sec-title">¿Cómo ha ido?</div>
    <div class="card stack">
      <div><div class="small muted" style="margin-bottom:6px">Esfuerzo (RPE): 1 muy fácil, 10 al límite</div>
        <div class="scale">${[5,6,7,8,9,10].map(v => `<button class="${s.rpe === v ? 'on' : ''}" data-act="rpe" data-v="${v}">${v}</button>`).join('')}</div></div>
      <label class="f">Notas o molestias<textarea class="in" data-path="notes" placeholder="Cómo te has sentido, alguna molestia...">${esc(s.notes)}</textarea></label>
    </div>
    <button class="btn gold block" style="margin-top:14px" data-act="sessionSave">${icon('check')} ${s._edit ? 'Guardar cambios' : 'Guardar entreno'}</button>
    <p class="tiny muted center">${s._tbd ? 'Usa el temporizador para los tiempos. Al acabar cada bloque márcalo con el check y apunta las repeticiones de la ronda más floja (en la plancha y el oso, los segundos que aguantaste si quieres).' : 'Marca cada serie con el check al terminarla: se rellena con lo que aparece en gris si no lo has cambiado y empieza a contar el descanso. RIR: repeticiones que te quedaban en reserva.'}</p>`, {backBtn: true, sub: s._edit ? 'Corregir entreno' : 'Entreno de hoy', right: s._t0 ? `<div class="sesst" title="Tiempo de sesión"><small>Sesión</small><b id="sessClock">${hms(Math.floor((Date.now() - s._t0) / 1000))}</b></div>` : ''});
};
/* En el iPhone, al abrir el teclado la pantalla se movía y el campo quedaba tapado por la cabecera o el teclado.
   Al enfocar un dato del entreno lo dejamos centrado en la parte visible y lo mantenemos ahí mientras el teclado cambia de tamaño. */
function sessKeepVisible(){
  const app = document.getElementById('app'); if (!app || app._kv) return; app._kv = true;
  const fit = () => {
    const el = document.activeElement; if (S.view !== 'session' || !el || !el.matches || !el.matches('#app input.in, #app textarea')) return;
    const vv = window.visualViewport, top = (document.querySelector('#app .top')?.getBoundingClientRect().bottom || 0) + 8;
    const bar = document.getElementById('restbar'), vh = vv ? vv.height + vv.offsetTop : window.innerHeight;
    const bottom = Math.min(vh, bar ? bar.getBoundingClientRect().top : vh) - 8, r = el.getBoundingClientRect();
    if (r.top < top || r.bottom > bottom) window.scrollBy(0, (r.top + r.bottom) / 2 - (top + bottom) / 2);
  };
  let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(fit, 120); };
  app.addEventListener('focusin', () => { later(); setTimeout(fit, 450); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', later);
}
VIEWS.session.mount = () => {
  bindDraft(); sessPersist();
  document.querySelectorAll('[data-path]').forEach(el => el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', sessPersist));
  clearInterval(sessT);
  sessT = setInterval(() => { const el = document.getElementById('sessClock');
    if (S.view !== 'session' || !el || !S.draft?._t0){ if (S.view !== 'session') clearInterval(sessT); return; }
    const t = hms(Math.floor((Date.now() - S.draft._t0) / 1000)); if (el.textContent !== t) el.textContent = t; }, 1000);
  sessKeepVisible();
};


/* ---------- Biblioteca de vídeos y plantillas (coach) ---------- */
VIEWS.videoLib = async () => {
  if (!S.draft){ await refreshSettings(); S.draft = Object.entries(vidAll()).filter(([, url]) => url).map(([name, url]) => ({name, url})).sort((a, b) => a.name.localeCompare(b.name, 'es')); }
  const rows = S.draft;
  return shell('Vídeos de ejercicios', `
    <p class="small" style="margin:0 2px 10px">Un vídeo por ejercicio. Sale automáticamente en todos los planes que tengan ese ejercicio (también si el nombre lleva más palabras, por ejemplo "Hip thrust con pausa"). Si en un plan pones otro enlace, manda ese. Cuando subas tus vídeos a YouTube, cambia aquí el enlace y se actualiza en todos.</p>
    <input class="in" id="vlFilter" placeholder="Buscar ejercicio" style="margin-bottom:10px">
    <div class="list" id="vlist">${rows.map((r, i) => `<div class="card vrow" data-n="${esc(normEx(r.name))}">
      <div class="row" style="gap:6px"><input class="in grow" data-path="${i}.name" value="${esc(r.name)}" placeholder="Ejercicio">
        <button class="mini" data-act="vlPlay" data-i="${i}" aria-label="Ver vídeo">${icon('play', true)}</button>
        <button class="mini bad" data-act="vlDel" data-i="${i}" aria-label="Quitar">${icon('x')}</button></div>
      <input class="in" type="url" data-path="${i}.url" value="${esc(r.url)}" placeholder="Enlace de YouTube" style="font-size:14px;padding:9px 10px;margin-top:6px">
    </div>`).join('')}</div>
    <div class="stack" style="margin-top:12px">
      <button class="btn light block" data-act="vlAdd">${icon('plus')} Añadir ejercicio</button>
      <button class="btn gold block" data-act="vlSave">${icon('check')} Guardar biblioteca</button>
    </div>`, {backBtn: true, sub: `${rows.length} ejercicios`});
};
VIEWS.videoLib.mount = () => {
  bindDraft();
  const f = $('#vlFilter'); if (f) f.addEventListener('input', () => { const q = normEx(f.value.trim()); document.querySelectorAll('#vlist .vrow').forEach(r => r.classList.toggle('hidden', !!q && !r.dataset.n.includes(q))); });
};
VIEWS.foodLib = async () => {
  await refreshSettings();
  const mine = foodsMine().slice().sort((a, b) => a.n.localeCompare(b.n, 'es'));
  const mineN = new Set(mine.map(x => normEx(x.n)));
  const base = FOODS_BASE.filter(f => !mineN.has(normEx(f[0]))).map(([n, k, p, c, f, u, al]) => ({n, k, p, c, f, u, al}));
  const catL = (x, isMine) => { const c = fcatOf(foodCat({...x, mine: isMine})); return c ? ` <span class="badge">${esc(c.l)}</span>` : ''; };
  const row = (x, isMine) => `<div class="card frow" data-q="${esc(normEx(x.n + ' ' + (x.al || '').replace(/\|/g, ' ')))}">
    <div class="row between" style="gap:8px"><div class="grow"><b>${esc(x.n)}</b>${catL(x, isMine)}${isMine ? ' <span class="badge gold">Tuyo</span>' : ''}
      <div class="small muted">${Math.round(x.k)} kcal · P ${fmtNum(+x.p)} · H ${fmtNum(+x.c)} · G ${fmtNum(+x.f)} por 100 g${+x.u ? ` · 1 unidad = ${fmtNum(+x.u)} g` : ''}</div></div>
      <button class="mini" data-act="foodEdit" data-name="${esc(x.n)}" aria-label="Editar">${icon('edit')}</button>
      ${isMine ? `<button class="mini bad" data-act="foodDel" data-name="${esc(x.n)}" aria-label="Borrar">${icon('trash')}</button>` : ''}</div></div>`;
  return shell('Tabla de alimentos', `
    <p class="small" style="margin:0 2px 10px">La app calcula las kcal y los macros de tus dietas con esta tabla (por 100 g, en crudo salvo que diga cocido). Lo ves en el editor de alimentación y tus clientes ven las kcal y los macros de cada opción en su dieta. Añade tus productos de marca copiando la etiqueta, y si cambias un alimento de la tabla base se guarda como tuyo.</p>
    <button class="btn gold block" data-act="foodAdd" data-name="">${icon('plus')} Añadir alimento</button>
    <input class="in" id="flFilter" placeholder="Buscar alimento" style="margin:12px 0 10px">
    ${mine.length ? `<div class="sec-title">Tus alimentos</div><div class="list" id="flMine">${mine.map(x => row(x, true)).join('')}</div>` : ''}
    <div class="sec-title">Tabla base</div><div class="list" id="flBase">${base.map(x => row(x, false)).join('')}</div>`, {backBtn: true, sub: `${base.length + mine.length} alimentos`});
};
VIEWS.foodLib.mount = () => {
  const f = $('#flFilter'); if (f) f.addEventListener('input', () => { const q = normEx(f.value.trim()); document.querySelectorAll('.frow').forEach(r => r.classList.toggle('hidden', !!q && !r.dataset.q.includes(q))); });
};
// Formulario de alimento (nuevo, desde un ingrediente no reconocido o editar uno existente)
function foodForm(name){
  const all = foodsMine(), cur = all.find(x => normEx(x.n) === normEx(name)) || (() => { const b = FOODS_BASE.find(f => normEx(f[0]) === normEx(name)); return b ? {n: b[0], k: b[1], p: b[2], c: b[3], f: b[4], u: b[5], al: b[6]} : null; })();
  const guess = cur ? cur.n : String(name || '').replace(/^\s*\d+(?:[.,]\d+)?\s*(g|gr|ml|kg)?\s*(de\s+)?/i, '').replace(/\([^)]*\)/g, '').trim();
  const v = cur || {n: capFirst(guess), k: '', p: '', c: '', f: '', u: '', al: ''};
  const catNow = cur ? (cur.cat || (_catBase.has(normEx(cur.n)) ? _catBase.get(normEx(cur.n)) : '')) : '';
  return new Promise(res => modal(`<h2>${cur ? 'Editar alimento' : 'Añadir alimento'}</h2>
    <p class="small muted">Valores por 100 g (o 100 ml), como en la etiqueta.</p>
    <form id="fdForm" class="stack" style="margin-top:8px">
      <label class="f">Nombre<input class="in" name="n" value="${esc(v.n)}" required></label>
      <div class="grid4">${[['k','Kcal'],['p','Proteína'],['c','Hidratos'],['f','Grasa']].map(([k, l]) => `<label class="f">${l}<input class="in" name="${k}" inputmode="decimal" value="${esc(v[k] ?? '')}" ${k === 'k' ? 'required' : ''}></label>`).join('')}</div>
      <label class="f">Peso de 1 unidad en g (opcional)<input class="in" name="u" inputmode="decimal" value="${esc(+v.u ? v.u : '')}" placeholder="Ej.: 1 yogur = 120"></label>
      <label class="f">Grupo para cambiar alimentos<select class="in" name="cat">
        <option value="" ${!catNow ? 'selected' : ''}>Automático (según sus macros)</option>${FCATS.map(c => `<option value="${c.k}" ${catNow === c.k ? 'selected' : ''}>${esc(c.l)}</option>`).join('')}<option value="none" ${catNow === 'none' ? 'selected' : ''}>No se cambia</option></select></label>
      <label class="f">Otros nombres, separados por comas (opcional)<input class="in" name="al" value="${esc(String(v.al || '').split('|').filter(Boolean).join(', '))}" placeholder="Ej.: queso high protein, high protein milbona"></label>
      <div class="grid2"><button type="button" class="btn light" data-x="no">Cancelar</button><button class="btn">Guardar</button></div>
    </form>`, (m, close) => {
    m.querySelector('[data-x=no]').onclick = () => { close(); res(false); };
    m.querySelector('#fdForm').onsubmit = async e => { e.preventDefault(); const fm = e.target;
      const x = {n: fm.n.value.trim(), k: num(fm.k.value) ?? 0, p: num(fm.p.value) ?? 0, c: num(fm.c.value) ?? 0, f: num(fm.f.value) ?? 0, u: num(fm.u.value) ?? 0,
        al: fm.al.value.split(',').map(z => z.trim()).filter(Boolean).join('|')};
      if (fm.cat.value) x.cat = fm.cat.value;
      if (!x.n) return toast('Pon un nombre');
      const list = foodsMine().filter(y => normEx(y.n) !== normEx(x.n) && (!cur || normEx(y.n) !== normEx(cur.n))); list.push(x);
      try { await api.saveSetting('foods_custom', JSON.stringify(list)); await refreshSettings(); toast('Alimento guardado'); close(); res(true); } catch(err){ toast(err.message); }
    };
  }));
}

VIEWS.nutTplList = async () => {
  await refreshSettings(); const all = nutTplAll();
  return shell('Plantillas de alimentación', `
    <p class="small" style="margin:0 2px 10px">Dietas ya montadas para reutilizar. Sube el PDF de una dieta y queda guardada como plantilla, con sus comidas, opciones, notas y pautas. Después toca "Asignar" para dársela a un cliente y ajustarla. Lo que cambies luego en el plan del cliente no toca la plantilla.</p>
    <label class="btn light block" style="margin-bottom:12px">${icon('upload')} Crear plantilla desde PDF<input type="file" accept="application/pdf,.pdf" hidden data-nuttplpdf></label>
    ${all.length ? `<div class="list">${all.map(t => `<div class="card">
      <div class="row between"><div class="grow"><h3>${esc(t.name)}</h3>
        <div class="small muted">${t.meals.length} ${t.meals.length === 1 ? 'comida' : 'comidas'}, ${t.meals.reduce((a, m) => a + (m.options || []).length, 0)} opciones${t.kcal ? `, ${esc(t.kcal)} kcal` : ''}: ${esc(t.meals.map(m => m.name).join(', '))}</div></div></div>
      <div class="row wrap" style="margin-top:10px"><button class="btn sm gold" data-act="nutTplAssign" data-id="${esc(t.id)}">${icon('user')} Asignar</button><button class="btn sm" data-act="nutTplEdit" data-id="${esc(t.id)}">${icon('edit')} Editar</button>
        <button class="mini bad" data-act="nutTplDel" data-id="${esc(t.id)}" aria-label="Borrar">${icon('trash')}</button></div></div>`).join('')}</div>`
      : empty('Aún no tienes plantillas de alimentación', 'Sube el PDF de una dieta o abre el plan de un cliente y toca "Guardar también como plantilla".')}
    <button class="btn gold block" style="margin-top:12px" data-act="nutTplNew">${icon('plus')} Nueva plantilla</button>`, {backBtn: true, sub: 'Tu biblioteca'});
};
VIEWS.tplList = async () => {
  await refreshSettings(); const all = tplAll();
  return shell('Plantillas de entreno', `
    <p class="small" style="margin:0 2px 10px">Entrenamientos ya montados para reutilizar. Sube el PDF de un entreno y queda guardado como plantilla, con sus vídeos. Después toca "Asignar" para dárselo a un cliente, o en el plan de un cliente elige "Añadir desde tus plantillas" para añadir la plantilla entera o solo uno de sus días. Lo que cambies luego en el plan del cliente no toca la plantilla.</p>
    <label class="btn light block" style="margin-bottom:12px">${icon('upload')} Crear plantilla desde PDF<input type="file" accept="application/pdf,.pdf" hidden data-tplpdf></label>
    ${all.length ? `<div class="list">${all.map(t => `<div class="card">
      <div class="row between"><div class="grow"><h3>${esc(t.name)}</h3>
        <div class="small muted">${t.days.some(isTb) ? '<span class="badge gold">Tabata</span> ' : ''}${t.days.length} ${t.days.length === 1 ? 'día' : 'días'}, ${t.days.reduce((a, d) => a + d.exercises.length, 0)} ${planIsTb(t) ? 'bloques' : 'ejercicios'}: ${esc(t.days.map(d => d.name).join(', '))}</div>
        ${(() => { const xs = t.days.flatMap(d => d.exercises), ok = xs.filter(x => exVideo(x)).length; return xs.length ? `<div class="small ${ok === xs.length ? 'muted' : ''}">${ok} de ${xs.length} con vídeo</div>` : ''; })()}</div></div>
      <div class="row wrap" style="margin-top:10px"><button class="btn sm gold" data-act="tplAssign" data-id="${esc(t.id)}">${icon('user')} Asignar</button><button class="btn sm" data-act="tplEdit" data-id="${esc(t.id)}">${icon('edit')} Editar</button>
        <button class="mini bad" data-act="tplDel" data-id="${esc(t.id)}" aria-label="Borrar">${icon('trash')}</button></div></div>`).join('')}</div>`
      : empty('Aún no tienes plantillas', 'Crea una aquí o abre cualquier plan de un cliente y toca "Guardar también como plantilla".')}
    <button class="btn gold block" style="margin-top:12px" data-act="tplNew">${icon('plus')} Nueva plantilla</button>
    <button class="btn light block" style="margin-top:8px" data-act="tplNewTb">${icon('clock')} Nueva plantilla Tabata</button>`, {backBtn: true, sub: 'Tu biblioteca'});
};

/* ---------- Alimentación (cliente) ---------- */
VIEWS.food = async () => {
  const miss = [];
  const [{nut, mets: fmets, miss: m0}, docs, bill] = await Promise.all([myData(), softLoad(api.docs(S.me.id), 'tus documentos', [], miss), softLoad(api.billing(S.me.id), 'tu estado de pago', null, miss), refreshSettings().catch(() => {})]);
  if (payOverdue(bill)) return shell('Alimentación', missHTML(miss) + payBanner(bill) + payLockHTML(bill, 'dieta'), {tabs: clientTabs('food'), sub: CFG.BRAND});
  miss.push(...(m0 || []));
  const durls = await softLoad(api.fileUrls(docs.map(d => d.path)), 'los enlaces de tus documentos', {}, miss);
  const docBlock = docsHTML(docs, durls, 'alimentacion', false), tapBlock = docsHTML(docs, durls, 'tapering', false);
  S.cache.nut = nut;
  if (nut){ const r = (await api.mealPicks(S.me.id, 0).catch(() => [])).find(x => x.day === today());
    if (r?.picks){ const p = {}, sw = swapsGet(); if (r.picks._skipped) skipSet(r.picks._skipped); if (r.picks._extras) extraSet(r.picks._extras);
      Object.entries(r.picks).forEach(([m, v]) => { if (m.startsWith('_')) return; p[m] = typeof v === 'object' ? v.o : v; if (v && v.sw && v.opt) sw[m] = {o: v.o, t: v.opt, ch: v.ch || {}}; }); try { localStorage.setItem(pickKey(), JSON.stringify(p)); } catch(e){} swapsSet(sw);
      if (r.picks._habits){ const loc = habLocal(); loc[today()] = {...r.picks._habits, ...(loc[today()] || {})}; habLocalSet(loc); } } }
  const tph = taperPhase(S.me.id), tkg = tph ? (fmets || []).filter(m => m.weight_kg != null).map(m => num(m.weight_kg)).at(-1) || null : null;
  return shell('Alimentación', missHTML(miss) + taperCardHTML(tph, tkg, {train: false}) + tapBlock + (nut || !docBlock ? nutritionViewHTML(nut, true) : '') + docBlock, {tabs: clientTabs('food'), sub: CFG.BRAND});
};
/* Opción elegida en cada comida, por día. Se guarda en el móvil y en el servidor para que la vea el coach. */
const pickKey = () => `jpr-picks-${S.me?.id}-${today()}`;
const picksGet = () => { try { return JSON.parse(localStorage.getItem(pickKey()) || '{}'); } catch(e){ return {}; } };
// Manda al servidor lo marcado hoy; si la opción marcada lleva un cambio de alimento, va con su texto nuevo
function picksSend(delay = 600){
  clearTimeout(S.pickT);
  S.pickT = setTimeout(() => {
    const nut = S.cache.nut, out = {}, p = picksGet(), sw = swapsGet();
    Object.entries(p).forEach(([mi, oi]) => { const meal = nut?.meals?.[mi], s = sw[mi] && sw[mi].o === oi && sw[mi].t ? sw[mi].t : '';
      out[mi] = {o: oi, meal: meal?.name || '', opt: s || meal?.options?.[oi] || ''}; if (s){ out[mi].sw = 1; out[mi].ch = sw[mi].ch || {}; } });
    const hab = habLocal()[today()]; if (hab && Object.keys(hab).length) out._habits = hab; // no pisar los hábitos de hoy
    const rd = rdLocal()[today()]; if (rd && Object.keys(rd).length) out._readiness = rd; // no pisar energía/agujetas
    const sk = skipGet(); if (Object.keys(sk).length) out._skipped = sk;
    const ex = extraGet(); if (Object.keys(ex).length) out._extras = ex;
    api.mealPickSave(S.me.id, today(), out, nut?.id).catch(e => { console.warn(e); toast('Marcado en tu móvil, pero no se ha podido enviar a tu coach. Revisa la conexión.'); });
  }, delay);
}
// Opción de un menú familiar: "Plato de la familia. Tu plato: lo que te sirves tú"
function optHTML(o){
  const m = String(o).match(/^(.*?)\s*Tu plato:\s*(.+)$/i);
  return m && m[1] ? `<span class="small muted" style="display:block;margin-bottom:3px">${esc(m[1])}</span><b class="small">Tu plato:</b> ${esc(m[2])}` : esc(o);
}
// Pautas: con "## Apartado" y "- punto" se muestran por apartados; si no, una lista como antes
function guideHTML(text){
  const lines = String(text || '').split('\n');
  if (!lines.some(l => l.trim())) return '';
  if (!lines.some(l => /^##\s|^-\s/.test(l.trim()))) return `<div class="sec-title">Pautas y notas generales</div><div class="card"><ul style="margin:0;padding-left:18px">${lines.filter(s => s.trim()).map(x => `<li style="margin:4px 0">${esc(x.replace(/^[-•●]\s*/, ''))}</li>`).join('')}</ul></div>`;
  const secs = [{t: '', items: []}];
  lines.forEach(l => { const s = l.trim(); if (!s) return; if (/^##\s/.test(s)) secs.push({t: s.replace(/^##\s*/, ''), items: []}); else secs.at(-1).items.push(s); });
  const body = items => { let h = '', ul = false; items.forEach(s => { if (/^-\s/.test(s)){ if (!ul){ h += '<ul style="margin:6px 0 0;padding-left:18px">'; ul = true; } h += `<li style="margin:4px 0">${esc(s.replace(/^-\s*/, ''))}</li>`; } else { if (ul){ h += '</ul>'; ul = false; } h += `<p style="margin:6px 0 0">${esc(s)}</p>`; } }); return h + (ul ? '</ul>' : ''); };
  return secs.filter(x => x.items.length).map((x, i) => `<div class="sec-title">${esc(x.t || (i === 0 ? 'Antes de empezar' : 'Pautas'))}</div><div class="card small" style="line-height:1.5">${body(x.items)}</div>`).join('');
}
function nutritionViewHTML(nut, canPick = false){
  const picks = canPick ? picksGet() : {};
  if (!nut) return empty('Todavía no tienes plan de alimentación', `${firstName(CFG.COACH_NAME) || 'Tu coach'} te lo preparará pronto.`);
  const g = (nut.guidelines || '').split('\n').filter(s => s.trim());
  // Kcal calculadas con la tabla de alimentos del coach
  const calcs = nut.meals.map(m => calcMeal(m.options || []));
  const day = calcDay(nut.meals), useDay = !(nut.kcal || nut.protein_g) && day.k > 0 && !day.miss;
  const mac = useDay ? {kcal: Math.round(day.k), protein_g: Math.round(day.p), carbs_g: Math.round(day.c), fat_g: Math.round(day.f)} : nut;
  const optK = o => o && o.k > 0 && !o.miss.length ? `<span class="okcal">${Math.round(o.k)} kcal · P ${Math.round(o.p)} · H ${Math.round(o.c)} · G ${Math.round(o.f)}</span>` : '';
  // Cambios de alimento de hoy (solo el cliente): la opción cambiada se ve con su texto nuevo
  const swaps = canPick ? swapsGet() : {}, rs = canPick ? restrOf(S.me.id) : [];
  const skipped = canPick ? skipGet() : {}, extras = canPick ? extraGet() : {};
  const addMap = {}; Object.values(skipped).forEach(v => Object.entries(v.shares || {}).forEach(([rj, sh]) => {
    addMap[rj] = addMap[rj] || {k: 0, p: 0}; addMap[rj].k += sh.k || 0; addMap[rj].p += sh.p || 0; }));
  const optTxt = (mi, i, o) => swaps[mi] && swaps[mi].o === i && swaps[mi].t ? swaps[mi].t : o;
  nut.meals.forEach((m, mi) => { const s = swaps[mi]; if (s && s.t && calcs[mi].ops[s.o]){ const c = calcOption(s.t); c.off = false; calcs[mi].ops[s.o] = c; } });
  const swapBtns = (mi, i, o) => { if (!canPick) return ''; const on = swaps[mi] && swaps[mi].o === i && swaps[mi].t;
    const can = swapItems(optTxt(mi, i, o)).length;
    return can || on ? `<span class="swbar">${on ? '<span class="badge gold">Cambiada hoy</span>' : ''}${can ? `<button class="lnk swbtn" data-act="swapOpen" data-m="${mi}" data-o="${i}">${icon('swap')} Cambiar alimento</button>` : ''}${on ? `<button class="lnk swbtn" data-act="swapUndo" data-m="${mi}">Deshacer</button>` : ''}</span>` : ''; };
  return `<h2 style="margin-bottom:10px">${esc(nut.name)}</h2>
    ${mac.kcal || mac.protein_g ? `<div class="macros">
      <div class="macro"><b>${esc(mac.kcal || '-')}</b><small>kcal${useDay ? ' aprox.' : ''}</small></div>
      <div class="macro"><b>${mac.protein_g ? esc(mac.protein_g) + '<i>g</i>' : '-'}</b><small>proteína</small></div>
      <div class="macro"><b>${mac.carbs_g ? esc(mac.carbs_g) + '<i>g</i>' : '-'}</b><small>hidratos</small></div>
      <div class="macro"><b>${mac.fat_g ? esc(mac.fat_g) + '<i>g</i>' : '-'}</b><small>grasa</small></div></div>` : ''}
    ${nut.water_l ? `<p class="small muted" style="margin:8px 2px 0">Agua: ${fmtNum(num(nut.water_l))} L al día.</p>` : ''}
    ${canPick ? `<button class="btn light block" style="margin-top:12px" data-act="barcodeOpen">${icon('camera')} Escanear código de barras</button><p class="small muted" style="margin:6px 2px 0">En iPhone escribe el código a mano. En Android puedes escanearlo con la cámara.</p>` : ''}
    <p class="small" style="margin:12px 2px 0">Elige <b>una opción</b> en cada comida. Puedes cambiarlas entre sí cuando quieras.${canPick ? ' Toca la que vas a comer hoy y te la marco. Con "Cambiar alimento" puedes poner otro alimento del mismo grupo (por ejemplo, pescado en vez de pollo) y te calculo la cantidad para que tenga las mismas kcal.' : ''}</p>
    ${nut.meals.map((m, mi) => `<div class="sec-title">${esc(m.name)}${skipped[mi] ? ' <span class="badge warn">saltada hoy</span>' : ''}${addMap[mi] ? ` <span class="badge gold">+${Math.round(addMap[mi].k)} kcal · +${Math.round(addMap[mi].p)} g proteína</span>` : ''}${m.time ? `<span class="r muted">${esc(m.time)}</span>` : ''}</div>
      <div class="meal" ${skipped[mi] ? 'style="opacity:.55"' : ''}>${(m.options || []).map((o, i) => `<div class="opt ${canPick ? 'pick' : ''} ${picks[mi] === i ? 'on' : ''}" ${canPick ? `data-act="mealPick" data-m="${mi}" data-o="${i}"` : ''}><div class="k">${picks[mi] === i ? icon('check') : i + 1}</div><div class="v">${optHTML(optTxt(mi, i, o))}${optK(calcs[mi].ops[i])}${risksHTML(optRisks(optTxt(mi, i, o), rs), true)}${swapBtns(mi, i, o)}</div></div>`).join('') || '<div class="opt"><div class="k"></div><div class="v muted">Sin opciones todavía</div></div>'}
      ${String(m.notes || '').split('\n').filter(s => s.trim()).map(n => { const lm = n.match(/^([^:]{1,14}):\s*(.+)$/); return `<div class="opt special"><div class="k">!</div><div class="v">${lm ? `<b>${esc(lm[1])}:</b> ${esc(lm[2])}` : `<b>${esc(n)}</b>`}</div></div>`; }).join('')}
      ${(extras[mi] || []).map((x, xi) => `<div class="opt special"><div class="k">+</div><div class="v"><b>Extra hoy:</b> ${esc(x.g)} g de ${esc(x.name)}<span class="okcal">${esc(x.k)} kcal${x.p != null ? ` · P ${esc(x.p)}` : ''}${x.c != null ? ` · H ${esc(x.c)}` : ''}${x.f != null ? ` · G ${esc(x.f)}` : ''}</span><span class="swbar"><button class="lnk swbtn" data-act="extraDel" data-m="${mi}" data-i="${xi}">Quitar</button></span></div></div>`).join('')}</div>
      ${canPick && !mealSkips(m) ? (skipped[mi]
        ? `<p class="small muted" style="margin:8px 2px 0">Te has saltado esta comida y he repartido ${esc(skipped[mi].k)} kcal · P ${esc(skipped[mi].p)} g entre las que quedan. <button class="lnk" data-act="skipUndo" data-m="${mi}">Deshacer</button></p>`
        : `<button class="btn light block" style="margin-top:8px" data-act="skipOpen" data-m="${mi}">Me he saltado esta comida</button>`) : ''}`).join('')}
    ${guideHTML(nut.guidelines)}`;
}

/* ---------- Progreso (cliente y coach) ---------- */
VIEWS.progress = async () => {
  const miss = [];
  const [{logs, mets, miss: m0}, photos, h] = await Promise.all([myData(), softLoad(api.photos(S.me.id), 'tus fotos de progreso', [], miss), healthData(S.me.id).catch(() => ({})), refreshSettings()]);
  miss.push(...(m0 || []));
  const urls = await softLoad(api.fileUrls(photos.map(p => p.path)), 'tus fotos de progreso', {}, miss);
  S.cache.photos = photos; S.cache.urls = urls;
  const hCard = h.link && (h.days || []).length ? `<div class="sec-title">Tu salud</div><div id="healthBox">${healthBoxHTML(h.link, h.days, false)}</div>`
    : `<div class="sec-title">Tu salud</div><div class="card tap item" data-act="openHealth"><span class="mini ic-health">${icon('heart')}</span><div class="grow"><b>Conecta tu salud</b><div class="small muted">Verás aquí tus pasos, tu sueño y tus pulsaciones. iPhone y Android.</div></div><span class="chev">›</span></div>`;
  return shell('Progreso', missHTML(miss) + progressHTML(S.me, logs, mets, false, photos, urls) + hCard, {tabs: clientTabs('progress'), sub: CFG.BRAND});
};
VIEWS.progress.mount = () => mountProgress();
function progressHTML(c, logs, mets, asCoach, photos = [], urls = {}){
  const ws = mets.filter(m => m.weight_kg != null);
  const exNames = [...new Set(logs.flatMap(l => (l.entries || []).map(e => e.exercise)).filter(Boolean))];
  const ex = S.p.ex && exNames.includes(S.p.ex) ? S.p.ex : exNames[0];
  const exPts = ex ? logs.slice().reverse().map(l => { const e = (l.entries || []).find(x => x.exercise === ex); const b = e && bestSet(e.sets || []); return b ? {x: l.date, y: b.kg, r: b.reps} : null; }).filter(Boolean) : [];
  const metric = S.p.metric || 'weight_kg';
  const MET = [['weight_kg','Peso','kg',0],['waist_cm','Cintura','cm',-1],['hip_cm','Cadera','cm',-1],['body_fat','% grasa','%',-1],['visceral_fat','Visceral','',-1],['muscle_kg','Músculo','kg',1]];
  const MD = MET.find(m => m[0] === metric) || MET[0];
  const mPts = mets.filter(m => m[metric] != null).map(m => ({x: m.date, y: num(m[metric])}));
  return `
    ${blockHTML(c, asCoach)}
    ${asCoach ? '' : `<button class="btn gold block" data-act="metricNew">${icon('scale')} Registrar medidas de hoy</button>`}
    ${compCalendarHTML(c, mets, asCoach)}
    <div class="sec-title">Medidas</div>
    ${asCoach ? (() => { const st = startMetric(mets); return `<div class="row" style="gap:8px;margin-bottom:10px">
      <button class="btn gold grow" data-act="metricAdd" data-id="${esc(c.id)}">${icon('plus')} Añadir revisión</button>
      <button class="btn light grow" data-act="startMetric" data-id="${esc(c.id)}">${icon('edit')} ${st ? `Inicio · ${fmtDate(st.date, {day: 'numeric', month: 'short', year: '2-digit'})}` : 'Medidas de inicio'}</button></div>`; })() : ''}
    <div class="card">
      <div class="seg" style="margin-bottom:8px">${MET.map(([k,l]) => `<button class="${metric === k ? 'on' : ''}" data-act="pmetric" data-v="${k}">${l}</button>`).join('')}</div>
      ${lineChart(mPts, {unit: MD[2], good: MD[3]})}
      ${mPts.length === 1 ? `<div class="small center">Ahora: <b>${fmtNum(mPts[0].y)} ${MD[2]}</b></div>` : ''}
    </div>
    ${mets.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th>Fecha</th><th>Peso</th><th>Cint.</th><th>Cad.</th><th>Grasa</th><th>Visc.</th><th>Músc.</th><th>S/E/E</th><th></th></tr></thead><tbody>
      ${mets.slice().reverse().slice(0, 12).map(m => `<tr><td>${fmtDate(m.date)}${m._pending ? ' <span class="badge warn">pendiente</span>' : ''}</td><td>${fmtNum(m.weight_kg)}</td><td>${fmtNum(m.waist_cm)}</td><td>${fmtNum(m.hip_cm)}</td><td>${fmtNum(m.body_fat)}</td><td>${fmtNum(m.visceral_fat)}</td><td>${fmtNum(m.muscle_kg)}</td><td>${[m.sleep, m.stress, m.energy].map(v => v ?? '-').join('/')}</td>
      <td>${m._pending ? '' : `<span class="row" style="gap:4px;flex-wrap:nowrap"><button class="mini" data-act="editMetric" data-id="${esc(m.id)}" aria-label="Editar">${icon('edit')}</button><button class="mini bad" data-act="delMetric" data-id="${esc(m.id)}" aria-label="Borrar">${icon('trash')}</button></span>`}</td></tr>`).join('')}</tbody></table></div>
      <p class="tiny muted">S/E/E: sueño, estrés y energía. Los registros antiguos van del 1 al 5 y los nuevos del 1 al 10.</p>` : ''}
    ${mets.length ? `<div class="sec-title">${asCoach ? 'Su cuerpo' : 'Tu cuerpo'}: inicio y ahora</div>${bodyTableHTML(mets, c)}` : ''}
    ${trainingFor(c.id) ? weeklyHTML(logs, mets) : ''}
    ${asCoach ? `<button class="btn light block" data-act="openPhotoTrash" style="margin-top:14px">${icon('trash')} Papelera de fotos</button>` : ''}
    ${photosHTML(photos, urls)}
    ${trainingFor(c.id) ? `<div class="sec-title">Fuerza</div>
    <div class="card">
      ${exNames.length ? `<select class="in" id="exSel" style="margin-bottom:8px">${exNames.map(n => `<option ${n === ex ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        ${lineChart(exPts, {unit: 'kg', good: 1})}
        ${exPts.length ? `<div class="row between small"><span class="muted">Mejor serie de cada día (kg)</span><b>Récord: ${fmtNum(Math.max(...exPts.map(p => p.y)))} kg</b></div>` : ''}` : '<p class="muted small center">Cuando registres entrenos verás aquí tu evolución en cada ejercicio.</p>'}
    </div>
    <div class="sec-title">Entrenos</div>${logsListHTML(logs.slice(0, 20), true, asCoach ? c.lang : null)}` : ''}`;
}
function mountProgress(){
  document.querySelectorAll('.tbl.prog').forEach(t => { t.parentElement.scrollLeft = t.parentElement.scrollWidth; });
  const s = $('#exSel'); if (s) s.onchange = () => { S.p.ex = s.value; render(); };
}
function logsListHTML(logs, canDelete = false, lang = null){
  if (!logs.length) return empty('Sin entrenos registrados', 'Aparecerán aquí en cuanto se guarde el primero.');
  S.cache.logsById = {...(S.cache.logsById || {}), ...Object.fromEntries(logs.map(l => [l.id, l]))};
  return `<div class="list">${logs.map(l => `
    <details class="card"><summary class="row between" style="cursor:pointer;list-style:none">
      <div class="grow"><b>${esc(l.day_name || 'Entreno')}</b>${l._pending ? ' <span class="badge warn">pendiente</span>' : ''}<div class="small muted">${fmtDate(l.date, {weekday:'short', day:'numeric', month:'short'})}${l.rpe ? `, RPE ${esc(l.rpe)}` : ''}${l.duration_min ? `, ${durTxt(l.duration_min)}` : ''}, ${fmtNum(volume(l) / 1000, 1)} t</div></div><span class="chev">›</span></summary>
      <div style="margin-top:10px" class="small">${(l.entries || []).map(e => `<div style="margin:6px 0"><b>${esc(e.exercise)}</b>${e.swapped_from ? ` <span class="badge warn">${icon('swap')} cambió ${esc(e.swapped_from)}</span>` : ''}: ${(e.sets || []).map(s => `${esc(s.kg || '-')} kg x ${esc(s.reps || '-')}${s.rir !== undefined && s.rir !== '' ? ` (RIR ${esc(s.rir)})` : ''}${s.drops?.length ? ' → ' + s.drops.map(d => `${esc(d.kg || '-')} kg x ${esc(d.reps || '-')}${d.rir !== undefined && d.rir !== '' ? ` (RIR ${esc(d.rir)})` : ''}`).join(' → ') : ''}`).join(', ')}
        ${(e.sets || []).some(x => x.note) ? `<div class="setnotes">${(e.sets || []).map((x, k) => x.note ? `<div class="tiny"><b>Serie ${k + 1}:</b> ${clientNoteHTML(x.note, lang)}</div>` : '').join('')}</div>` : ''}</div>`).join('')}
      ${clientNoteHTML(l.notes, lang, 'card cream', 'margin-top:8px;padding:10px')}
      <div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="logSummary" data-id="${esc(l.id)}" data-cid="${esc(curCid())}">${icon('chart')} Ver resumen</button>
 ${!l._pending ? `<button class="btn sm light" data-act="logEdit" data-id="${esc(l.id)}">${icon('edit')} Corregir</button>` : ''}
      ${canDelete && !l._pending ? `<button class="btn sm danger" data-act="delLog" data-id="${esc(l.id)}">${icon('trash')} Borrar entreno</button>` : ''}</div></div>
    </details>`).join('')}</div>`;
}

/* ---------- Resúmenes: entreno, semana y cuerpo ---------- */
// [campo, nombre, unidad, sentido bueno: -1 bajar, 1 subir, 0 depende del objetivo]
const BODY = [['weight_kg','Peso','kg',0],['height_cm','Altura','cm',0],['waist_cm','Cintura','cm',-1],['hip_cm','Cadera','cm',0],
  ['body_fat','Grasa','%',-1],['visceral_fat','Grasa visceral','',-1],['muscle_kg','Masa muscular','kg',1], ...BIA_X];
const weekStart = s => { const d = parseDate(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.toLocaleDateString('sv-SE'); };
const weekLabel = ws => { const a = parseDate(ws), b = parseDate(ws); b.setDate(b.getDate() + 6);
  return a.getMonth() === b.getMonth() ? `${a.getDate()}-${fmtDate(b.toLocaleDateString('sv-SE'))}` : `${fmtDate(ws)} - ${fmtDate(b.toLocaleDateString('sv-SE'))}`; };
const nSets = l => (l.entries || []).reduce((a, e) => a + (e.sets || []).length, 0);
// Mejor serie: con peso manda el 1RM estimado; sin peso, las repeticiones
const topSet = sets => { let b = null; for (const x of sets || []){ const kg = num(x.kg), r = num(x.reps); if (kg == null && r == null) continue;
  const sc = kg ? kg * (1 + (r || 1) / 30) : (r || 0); if (!b || sc > b.sc) b = {kg, reps: r, sc}; } return b; };
const fmtSet = t => !t ? '-' : t.kg ? `${fmtNum(t.kg, 2)} x ${t.reps ?? '-'}` : `${t.reps}`;
const sign = (v, d = 1) => (v > 0 ? '+' : '') + fmtNum(v, d);
const cmpCls = (a, b) => a == null || b == null || Math.abs(a - b) < 1e-9 ? '' : a > b ? 'better' : 'worse';
function bodySeries(mets, c, k){
  const pts = mets.filter(m => m[k] != null && m[k] !== '').map(m => ({date: m.date, v: num(m[k])}));
  if (!pts.length && k === 'height_cm' && c?.height_cm) pts.push({date: null, v: num(c.height_cm)});
  return pts;
}
function bodyTableHTML(mets, c){
  const rows = BODY.map(([k, l, u, dir]) => ({k, l, u, dir, pts: bodySeries(mets, c, k)})).filter(r => r.pts.length);
  if (!rows.length) return '';
  const firstD = mets[0]?.date, lastD = mets.at(-1)?.date;
  return `<div class="tbl-wrap"><table class="tbl bodyt"><thead><tr><th>Medida</th><th>Inicio</th><th>Anterior</th><th>Ahora</th><th>Cambio</th></tr></thead><tbody>
    ${rows.map(r => { const a = r.pts[0].v, z = r.pts.at(-1).v, p = r.pts.length > 1 ? r.pts.at(-2).v : null, d = r.pts.length > 1 ? z - a : null;
      const cls = d == null || Math.abs(d) < 1e-9 || !r.dir ? '' : (d * r.dir > 0 ? 'better' : 'worse');
      return `<tr><td><b>${r.l}</b>${r.u ? ` <span class="muted tiny">${r.u}</span>` : ''}</td><td>${fmtNum(a)}</td><td>${fmtNum(p)}</td><td><b>${fmtNum(z)}</b></td><td class="${cls}">${d == null ? '-' : sign(d)}</td></tr>`; }).join('')}
  </tbody></table></div>
  <p class="tiny muted">${firstD && lastD && firstD !== lastD ? `Inicio: ${fmtDate(firstD, {day:'numeric', month:'short', year:'numeric'})}. Última medición: ${fmtDate(lastD, {day:'numeric', month:'short', year:'numeric'})}. ` : ''}En verde lo que va en buena dirección. Peso, altura y cadera van sin color porque depende del objetivo.</p>`;
}
function weeklyHTML(logs, mets){
  if (!logs.length) return '';
  const by = {};
  logs.forEach(l => { const w = weekStart(l.date); (by[w] = by[w] || []).push(l); });
  const weeks = Object.keys(by).sort().reverse().slice(0, 8);
  const wOf = w => { const ls = by[w] || []; return {n: ls.length, sets: ls.reduce((a, l) => a + nSets(l), 0), vol: ls.reduce((a, l) => a + volume(l), 0)}; };
  const weightIn = w => { const e = new Date(parseDate(w)); e.setDate(e.getDate() + 6); const ee = e.toLocaleDateString('sv-SE');
    return [...mets].reverse().find(m => m.date >= w && m.date <= ee && m.weight_kg != null)?.weight_kg; };
  const rows = weeks.map((w, i) => { const cur = wOf(w), prevKey = Object.keys(by).sort().reverse()[Object.keys(by).sort().reverse().indexOf(w) + 1];
    const prev = prevKey ? wOf(prevKey) : null; const dv = prev && prev.vol ? (cur.vol - prev.vol) / prev.vol * 100 : null;
    const live = w === weekStart(today());
    return `<tr><td class="wk"><b>${weekLabel(w)}</b></td><td>${cur.n}</td><td>${cur.sets}</td><td>${fmtNum(cur.vol / 1000, 1)} t</td>
      <td class="${live || dv == null ? '' : dv > 0.5 ? 'better' : dv < -0.5 ? 'worse' : ''}">${live ? '<span class="muted">en curso</span>' : dv == null ? '-' : sign(dv, 0) + ' %'}</td><td>${fmtNum(num(weightIn(w)))}</td></tr>`; }).join('');
  // Progresión por ejercicio: mejor serie de cada semana (las 6 últimas semanas con entrenos)
  const cols = Object.keys(by).sort().slice(-6);
  const exs = [...new Set(cols.flatMap(w => by[w].flatMap(l => (l.entries || []).map(e => e.exercise))).filter(Boolean))];
  const cell = (w, ex) => topSet(by[w].flatMap(l => (l.entries || []).filter(e => e.exercise === ex).flatMap(e => e.sets || [])));
  const grid = exs.map(ex => { let prev = null;
    return `<tr><td class="ex"><b>${esc(ex)}</b></td>${cols.map(w => { const t = cell(w, ex); const cls = t && prev ? cmpCls(t.sc, prev.sc) : ''; if (t) prev = t;
      return `<td class="${cls}">${t ? fmtSet(t) : '<span class="muted">-</span>'}</td>`; }).join('')}</tr>`; }).join('');
  return `<div class="sec-title">Resumen semanal</div>
    <div class="tbl-wrap"><table class="tbl wkt"><thead><tr><th>Semana</th><th>Entrenos</th><th>Series</th><th>Volumen</th><th>Vs. anterior</th><th>Peso</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="tiny muted">Volumen: kilos totales levantados (kg x repeticiones de todas las series). La semana actual se compara cuando termina.</p>
    <div class="sec-title">Progresión por ejercicio</div>
    <div class="tbl-wrap"><table class="tbl prog"><thead><tr><th>Ejercicio</th>${cols.map(w => `<th>${fmtDate(w)}</th>`).join('')}</tr></thead><tbody>${grid}</tbody></table></div>
    <p class="tiny muted">Mejor serie de cada semana (kg x repeticiones). En verde si mejora a la semana anterior, en rojo si baja.</p>`;
}

VIEWS.logSummary = async () => {
  const coach = S.me.role === 'coach', cid = S.p.cid || S.me.id;
  const d = coach ? await loadClient(cid) : {...await myData(), c: S.me};
  const {logs, mets, c} = d;
  const i = logs.findIndex(l => l.id === S.p.id), log = logs[i];
  if (log) S.cache.logsById = {...(S.cache.logsById || {}), [log.id]: log};
  if (!log) return shell('Resumen', empty('No encuentro este entreno', 'Puede que se haya borrado.'), {backBtn: true});
  const older = logs.slice(i + 1);
  const prevSame = older.find(l => l.day_name === log.day_name);
  const vol = volume(log), pvol = prevSame ? volume(prevSame) : null, dvol = pvol ? (vol - pvol) / pvol * 100 : null;
  let better = 0, records = 0;
  const exRows = (log.entries || []).map(e => {
    const t = topSet(e.sets);
    const prevE = older.find(l => (l.entries || []).some(x => x.exercise === e.exercise && topSet(x.sets)));
    const p = prevE ? topSet(prevE.entries.find(x => x.exercise === e.exercise).sets) : null;
    const best = older.reduce((m, l) => { (l.entries || []).filter(x => x.exercise === e.exercise).forEach(x => { const s = topSet(x.sets); if (s && (!m || s.sc > m.sc)) m = s; }); return m; }, null);
    const isPR = t && best && t.sc > best.sc + 1e-9;
    const cls = t && p ? cmpCls(t.sc, p.sc) : '';
    if (cls === 'better') better++; if (isPR) records++;
    const txt = !p ? 'Primera vez' : cls === 'better' ? 'Mejor que la última vez' : cls === 'worse' ? 'Por debajo de la última vez' : 'Igual que la última vez';
    return `<div class="exr"><div class="grow"><b>${esc(e.exercise)}</b>${isPR ? ' <span class="badge gold">Récord</span>' : ''}${e.swapped_from ? ` <span class="badge warn">${icon('swap')} cambió ${esc(e.swapped_from)}</span>` : ''}
        <div class="small muted">${(e.sets || []).map(x => (x.kg ? `${esc(x.kg)} x ${esc(x.reps || '-')}` : esc(x.reps || '-')) + (x.drops?.length ? ' → ' + x.drops.map(d => (d.kg ? `${esc(d.kg)} x ${esc(d.reps || '-')}` : esc(d.reps || '-')) + (d.rir !== undefined && d.rir !== '' ? ` RIR ${esc(d.rir)}` : '')).join(' → ') : '')).join(', ')}</div>
        ${(e.sets || []).some(x => x.note) ? `<div class="setnotes">${(e.sets || []).map((x, k) => x.note ? `<div class="tiny"><b>Serie ${k + 1}:</b> ${clientNoteHTML(x.note, coach ? c.lang : null)}</div>` : '').join('')}</div>` : ''}
        <div class="small"><span class="${cls}">${txt}</span>${p ? `<span class="muted">. Antes: ${fmtSet(p)} (${relDate(prevE.date)})</span>` : ''}</div></div>
      <div class="exr-top"><small>Mejor serie</small><b>${fmtSet(t)}</b></div></div>`;
  }).join('');
  const wk = weekStart(log.date), wLogs = logs.filter(l => weekStart(l.date) === wk);
  const metsThisWeek = mets.some(m => weekStart(m.date) === weekStart(today()));
  const who = coach ? firstName(c.full_name) : '';
  return shell('Resumen del entreno', `
    <div class="sum-head"><b>${esc(log.day_name || 'Entreno')}</b><span>${esc(cap(fmtDate(log.date, {weekday:'long', day:'numeric', month:'long'})))}${log.rpe ? `. Esfuerzo ${esc(log.rpe)} de 10` : ''}</span>${log.duration_min ? `<div class="sum-dur">${icon('clock')} Tiempo total de la sesión: <b>${durTxt(log.duration_min)}</b></div>` : ''}</div>
    <div class="stats">
      <div class="stat"><small>Series hechas</small><b>${nSets(log)}</b></div>
      <div class="stat"><small>Volumen</small><b>${fmtNum(vol / 1000, 1)}</b><i>t</i>${dvol != null ? `<i class="${dvol >= 0 ? 'down' : 'up'}">${sign(dvol, 0)} %</i>` : ''}</div>
      <div class="stat"><small>Ejercicios que mejoran</small><b>${better}</b><i>de ${(log.entries || []).length}</i></div>
    </div>
    <p class="small" style="margin:12px 2px 0">${records ? `${coach ? `${esc(who)} ha batido` : 'Has batido'} ${records === 1 ? 'un récord' : `${records} récords`} hoy. ` : ''}${dvol == null ? (prevSame ? '' : 'Es la primera vez que se registra este día, así que hoy marca el punto de partida.') : `${coach ? 'Ha' : 'Has'} movido un ${fmtNum(Math.abs(dvol), 0)} % ${dvol >= 0 ? 'más' : 'menos'} de kilos que la última vez que ${coach ? 'hizo' : 'hiciste'} este día.`} Esta semana ${coach ? 'lleva' : 'llevas'} ${wLogs.length} ${wLogs.length === 1 ? 'entreno' : 'entrenos'}.</p>
    ${clientNoteHTML(log.notes, coach ? c.lang : null, 'card cream', 'margin-top:10px;padding:10px 12px')}
    <div class="sec-title">Ejercicio a ejercicio</div>
    <div class="card flush">${exRows}</div>
    ${log._pending ? '' : `<button class="btn light sm" style="margin-top:8px" data-act="logEdit" data-id="${esc(log.id)}">${icon('edit')} ¿Algún dato mal? Corregir entreno</button>`}
    <div class="sec-title">${coach ? 'Su cuerpo' : 'Tu cuerpo'}: inicio y ahora</div>
    ${bodyTableHTML(mets, c) || `<div class="card"><p class="muted small center" style="margin:0">Todavía no hay medidas registradas.</p></div>`}
    ${!coach && !metsThisWeek ? `<button class="btn gold block" style="margin-top:12px" data-act="metricNew">${icon('scale')} Registrar medidas de esta semana</button>` : ''}
    <button class="btn light block" style="margin-top:12px" data-act="${coach ? 'back' : 'home'}">${coach ? 'Volver' : 'Terminar'}</button>`, {backBtn: true, sub: coach ? c.full_name : CFG.BRAND});
};

/* ---------- Registrar medidas (cliente) ---------- */
VIEWS.metricNew = async () => {
  if (!S.draft){
    const {mets} = await myData();
    const lastH = [...mets].reverse().find(x => x.height_cm != null)?.height_cm ?? S.me.height_cm ?? '';
    S.draft = {id: uid(), client_id: S.me.id, date: today(), weight_kg:'', height_cm: lastH == null ? '' : String(lastH), waist_cm:'', hip_cm:'', chest_cm:'', arm_cm:'', thigh_cm:'', body_fat:'', visceral_fat:'', muscle_kg:'', sleep:null, stress:null, energy:null, notes:''};
  }
  const m = S.draft;
  const scale = (k, l) => `<div><div class="small muted" style="margin-bottom:6px">${l}</div><div class="scale s10">${[1,2,3,4,5,6,7,8,9,10].map(v => `<button class="${m[k] === v ? 'on' : ''}" data-act="mscale" data-k="${k}" data-v="${v}">${v}</button>`).join('')}</div></div>`;
  const f = (k, l, u) => `<label class="f">${l}${u ? ` (${u})` : ''}<input class="in" inputmode="decimal" data-path="${k}" value="${esc(m[k])}"></label>`;
  return shell('Medidas', `
    <div class="stack">
      <label class="f">Fecha<input class="in" type="date" data-path="date" value="${esc(m.date)}"></label>
      <div class="grid2">${f('weight_kg','Peso','kg')}${f('height_cm','Altura','cm')}</div>
      <div class="grid2">${f('waist_cm','Cintura','cm')}${f('hip_cm','Cadera','cm')}</div>
      <div class="form-h">Báscula de bioimpedancia</div>
      <div class="grid3">${f('body_fat','Grasa','%')}${f('visceral_fat','Visceral','nivel')}${f('muscle_kg','Músculo','kg')}</div>
      ${biaFields(f)}
      <p class="tiny muted" style="margin:-4px 0 0">Si tu báscula no da alguno de estos datos, déjalo en blanco.</p>
      <div class="form-h">Otros perímetros</div>
      <div class="grid3">${f('chest_cm','Pecho','cm')}${f('arm_cm','Brazo','cm')}${f('thigh_cm','Muslo','cm')}</div>
      <div class="card stack">${scale('sleep','Sueño: 1 fatal, 10 genial')}${scale('stress','Estrés: 1 nada, 10 mucho')}${scale('energy','Energía: 1 sin fuerzas, 10 a tope')}</div>
      <label class="f">Notas<textarea class="in" data-path="notes" placeholder="Cómo te has visto esta semana">${esc(m.notes)}</textarea></label>
      <p class="small muted">Pésate en ayunas, después de ir al baño. Mide la cintura a la altura del ombligo.</p>
      <button class="btn gold block" data-act="metricSave">${icon('check')} Guardar medidas</button>
    </div>`, {backBtn: true, sub: 'Seguimiento'});
};
VIEWS.metricNew.mount = bindDraft;

/* ---------- Perfil (cliente) ---------- */
VIEWS.profile = async () => {
  const c = S.me;
  const miss = [];
  const [bill, pays, hlink, pst, , itk] = await Promise.all([softLoad(api.billing(c.id), 'tu estado de pago', null, miss), softLoad(api.payments(c.id), 'tu historial de pagos', [], miss), api.healthLink(c.id).catch(() => null), pushState(), avLoad([c]), api.intake(c.id).catch(() => undefined)]);
  return shell('Perfil', missHTML(miss) + `
    <div class="card item"><label class="avpick" title="Cambiar foto de perfil">${avatarHTML(c, 'lg')}<span class="avcam">${icon('camera')}</span><input type="file" accept="image/*,.heic,.heif" hidden data-avatar></label>
      <div class="grow"><div class="row between" style="gap:10px;align-items:flex-start"><h2>${esc(c.full_name)}</h2>${payDuePill(bill, payCfg().mode === 'transfer' ? 'payTransfer' : 'payNow')}</div><div class="muted small">${esc(c.email || '')}</div>
        <div class="row" style="gap:12px;margin-top:4px"><button class="lnk" data-act="avatarPick">${c.avatar_path ? 'Cambiar foto' : 'Poner foto de perfil'}</button>${c.avatar_path ? '<button class="lnk" data-act="avatarDel">Quitar</button>' : ''}</div></div></div>
    ${progOf(c.id, bill?.plan_name) ? `<div class="card cream" style="margin-top:10px"><div class="small muted">Tu programa</div><b>${esc(progOf(c.id, bill?.plan_name))}</b></div>` : ''}
    ${c.goal ? `<div class="card cream" style="margin-top:10px"><div class="small muted">Tu objetivo</div><b>${esc(c.goal)}</b></div>` : ''}
    ${clientPayHTML(bill, pays)}
    ${healthCardHTML(hlink)}
    ${pushCardHTML(pst)}
    ${itk !== undefined ? `<div class="card tap item" data-act="iqEdit" style="margin-top:10px"><span class="mini">${icon('edit')}</span><div class="grow"><b>${itk?.status === 'submitted' ? 'Mis datos de inicio' : 'Rellenar mis datos de inicio'}</b>
      <div class="small muted">${itk?.status === 'submitted' ? 'Lo que contestaste al empezar, para consultarlo' : itk ? 'Lo tienes a medias: sigue donde lo dejaste' : 'Tu salud, tus horarios y cómo comes, para ajustar tu plan'}</div></div><span class="chev">›</span></div>` : ''}
    <div class="sec-title">Idioma</div>
    <div class="card"><label class="f">Idioma de la app y de tus planes${langSelectHTML(c.lang, 'mylang')}</label>
      <p class="tiny muted" style="margin:6px 0 0">Tu coach escribe en español: los planes y sus mensajes se traducen solos. La primera vez puede tardar unos segundos.</p></div>
    ${themeCardHTML()}
    <div class="sec-title">Tus datos</div>
    <form class="stack" id="fMe">
      <label class="f">Nombre y apellidos<input class="in" name="full_name" value="${esc(c.full_name)}"></label>
      <div class="grid2"><label class="f">Teléfono<input class="in" name="phone" type="tel" value="${esc(c.phone)}"></label>
      <label class="f">Altura (cm)<input class="in" name="height_cm" inputmode="decimal" value="${esc(c.height_cm)}" ${itk?.status === 'submitted' ? 'disabled' : ''}></label></div>
      <label class="f">Fecha de nacimiento<input class="in" name="birth_date" type="date" value="${esc(c.birth_date)}" ${itk?.status === 'submitted' ? 'disabled' : ''}></label>
      ${itk?.status === 'submitted' ? '<p class="tiny muted" style="margin:-4px 0 0">Tu altura y tu fecha de nacimiento son datos de inicio: si algo está mal, dímelo por el chat y lo actualizo yo.</p>' : ''}
      <button class="btn block" type="submit">Guardar</button>
    </form>
    <div class="stack" style="margin-top:14px">
      <button class="btn light block" data-act="privacy">Política de privacidad</button>
      ${DEMO ? '<button class="btn light block" data-act="resetDemo">Reiniciar datos de la demo</button>' : ''}
      <button class="btn danger block" data-act="logout">${icon('logout')} Cerrar sesión</button>
    <p class="tiny muted center" style="margin-top:10px">Versión ${APP_VERSION}</p>
    </div>`, {tabs: clientTabs('profile'), sub: CFG.BRAND});
};
VIEWS.profile.mount = () => {
  themeMount();
  const av = document.querySelector('[data-avatar]');
  if (av) av.onchange = async () => {
    const file = av.files && av.files[0]; if (!file) return;
    toast('Subiendo foto…', 6000);
    try { const blob = await compressImage(file, 600, .85); S.me = await api.setAvatar(blob) || S.me; await avLoad([S.me]); toast('Foto de perfil guardada'); render(); }
    catch(err){ toast(err.message || 'No se ha podido subir la foto'); }
  };
  const ls = document.querySelector('[name=mylang]');
  if (ls) ls.onchange = async () => { const v = ls.value; ls.disabled = true;
    try { S.me = await api.updateProfile(S.me.id, {lang: v}, false) || {...S.me, lang: v}; S.me.lang = v; render(); }
    catch(err){ toast(err.message); ls.disabled = false; } };
  const f = $('#fMe');
  f.onsubmit = async e => {
    e.preventDefault(); const fd = Object.fromEntries(new FormData(f));
    // Altura y nacimiento deshabilitados (datos de inicio enviados) no viajan en el FormData: no se tocan
    if ('height_cm' in fd) fd.height_cm = num(fd.height_cm);
    if ('birth_date' in fd && !validBirthDate(fd.birth_date)) return toast('Revisa tu fecha de nacimiento.', 4000);
    try { S.me = await api.updateProfile(S.me.id, fd, false); toast('Datos guardados'); render(); } catch(err){ toast(err.message); }
  };
};

/* =====================================================================
   Mensajes
   ===================================================================== */
const localDay = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('sv-SE'); };
const hhmm = iso => new Date(iso).toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'});
const daySep = d => `<div class="daysep">${d === today() ? 'Hoy' : esc(fmtDate(d, {weekday:'long', day:'numeric', month:'long'}))}</div>`;
/* Responder a un mensaje concreto (estilo WhatsApp): la cita guarda id del
   original (salto al tocarla) y copia de nombre+extracto, para que se entienda
   aunque el original quede lejos o se elimine. Columnas reply_* (fase16). */
function msgExcerpt(m){
  const fm = parseFileMark(m.body);
  let t = fm ? (fm.text || (isVideoName(fm.name) ? '🎬 Vídeo' : `📎 ${fm.name}`))
    : m.audio_path ? '🎤 Audio'
    : m.image_path ? (m.body && m.body !== 'Foto' ? `📷 ${m.body}` : '📷 Foto')
    : String(m.body || '');
  t = t.replace(/\s+/g, ' ').trim();
  return t.length > 140 ? t.slice(0, 137) + '…' : t;
}
function msgSenderName(m){
  if (m.sender_id === S.me.id) return firstName(S.me.full_name) || 'Tú';
  if (S.me.role === 'coach') return firstName(S.cache.client?.id === m.client_id ? S.cache.client.full_name : '') || 'Cliente';
  return firstName(CFG.COACH_NAME) || 'Tu coach';
}
function quoteHTML(m){
  if (!m.reply_text) return '';
  const orig = m.reply_to ? S.msgById[m.reply_to] : null;
  const name = orig && orig.sender_id === S.me.id ? 'Tú' : (m.reply_name || 'Mensaje');
  return `<button type="button" class="bquote" data-act="msgJump" data-id="${esc(m.reply_to || '')}" aria-label="Ir al mensaje citado"><b>${esc(name)}</b><span>${esc(m.reply_text)}</span></button>`;
}
function paintReplyBar(){
  const bar = document.querySelector('#chatReply'); if (!bar) return;
  const r = S.replyTo;
  bar.classList.toggle('hidden', !r);
  bar.innerHTML = r ? `<div class="grow"><b>Respondiendo a ${esc(r.name)}</b><span>${esc(r.text)}</span></div><button type="button" class="attx" data-replyx aria-label="Cancelar respuesta">${icon('x')}</button>` : '';
  const x = bar.querySelector('[data-replyx]');
  if (x) x.onclick = () => { S.replyTo = null; paintReplyBar(); document.querySelector('#fChat textarea')?.focus(); };
}
const replyFields = cid => S.replyTo && S.replyTo.client_id === cid
  ? {reply_to: S.replyTo.id, reply_name: S.replyTo.name, reply_text: S.replyTo.text} : {};
function bubble(m){
  const mine = m.sender_id === S.me.id;
  S.msgById[m.id] = m;
  const canEdit = mine && !m._pending;
  const img = m.image_path || m._localImg ? `<img class="bimg" alt="Foto" data-act="imgView" data-img="${esc(m.image_path || '')}" ${m._localImg || CHATIMG[m.image_path] ? `src="${esc(m._localImg || CHATIMG[m.image_path])}"` : ''}>` : '';
  const aud = m.audio_path || m._localAud ? `<div class="baud">${icon('mic')}<audio controls preload="metadata" data-aud="${esc(m.audio_path || '')}" ${m._localAud || CHATIMG[m.audio_path] ? `src="${esc(m._localAud || CHATIMG[m.audio_path])}"` : ''}></audio>${m.audio_secs ? `<span>${Math.floor(m.audio_secs / 60)}:${String(m.audio_secs % 60).padStart(2, '0')}</span>` : ''}</div>` : '';
  const fm = parseFileMark(m.body);
  const isVid = isVideoName(fm?.name) || !!m._localVid;
  const vid = isVid ? `<div class="bvidwrap"><video class="bvid" controls playsinline preload="metadata" data-vid="${esc(fm?.path || '')}" ${m._localVid || CHATIMG[fm?.path] ? `src="${esc(m._localVid || CHATIMG[fm.path])}"` : ''}></video><div class="bvidmeta"><span>${esc(fm?.name || m._localFile || 'Vídeo')}${fm?.size ? ` · ${fmtSize(fm.size)}` : ''}</span>${m._pending ? '<span>Enviando…</span>' : `<button type="button" class="lnk" data-act="chatFile" data-path="${esc(fm?.path || '')}" data-name="${esc(fm?.name || 'video')}">Abrir / descargar</button>`}</div></div>` : '';
  const fileCard = !isVid && (fm || m._localFile) ? `<button type="button" class="bfile" data-act="chatFile" data-path="${esc(fm?.path || '')}" data-name="${esc(fm?.name || m._localFile || 'archivo')}">${icon('file')}<span><b>${esc(fm?.name || m._localFile || 'archivo')}</b><small>${m._pending ? 'Enviando…' : `${fm?.size ? fmtSize(fm.size) + ' · ' : ''}Toca para abrirlo o descargarlo`}</small></span></button>` : '';
  const bodyTxt = fm ? fm.text : m.body;
  const trc = !mine && S.me.role === 'coach' && LANGS[S.cache.client?.lang] && S.cache.client.lang !== 'es';
  const txt = !bodyTxt || (m.image_path && bodyTxt === 'Foto') || (aud && bodyTxt === 'Audio') ? '' : `<div class="bt ${mine ? 'notranslate' : ''}" ${trc ? `data-tr="${esc(bodyTxt)}"` : ''}>${esc(bodyTxt)}</div>`;
  const reacts = Object.values(m.reactions || {}).filter(Boolean);
  const reactPill = reacts.length ? `<div class="reactpill">${reacts.map(esc).join(' ')}</div>` : '';
  const reactBtn = !m._pending ? `<button type="button" class="msgreact" data-act="msgReact" data-id="${esc(m.id)}" aria-label="Reaccionar al mensaje">☺</button>` : '';
  const replyBtn = !m._pending ? `<button type="button" class="msgreact" data-act="msgReply" data-id="${esc(m.id)}" aria-label="Responder a este mensaje">↩</button>` : '';
  const del = S.me.role === 'coach' && !m._pending ? `<button type="button" class="msgdel" data-act="msgDel" data-id="${esc(m.id)}" aria-label="Eliminar mensaje">${icon('trash')}</button>` : '';
  const bia = img && S.me.role === 'coach' && m.image_path && (!mine || m.body === 'Captura de la báscula') ? `<button class="btn light sm bia-btn" data-act="biaFromMsg" data-id="${esc(m.id)}">${icon('scale')} Pasar a medidas</button>` : '';
  return `<div class="bub ${m.body === 'Captura de la báscula' ? 'scalebub ' : ''}${mine ? 'me' : ''} ${m._pending ? 'pend' : ''} ${!m._pending ? 'tap' : ''}" data-mid="${esc(m.id)}" ${!m._pending ? `data-act="msgMenu" data-id="${esc(m.id)}"` : ''}>${quoteHTML(m)}${img}${aud}${vid}${fileCard}${txt}${bia}${reactPill}
    <div class="bm">${replyBtn}${reactBtn}${del}${m.edited_at ? 'Editado · ' : ''}${m._pending ? 'Pendiente de enviar' : hhmm(m.created_at)}${mine && !m._pending ? (m.read_at ? ' <b class="rd">✓✓</b>' : ' ✓') : ''}</div></div>`;
}
/* Fotos del chat: enlaces firmados en caché (duran 1 h) */
const CHATIMG = {};
async function chatImgs(root = document){
  chatTrCoach(root);
  const els = [...root.querySelectorAll('img.bimg[data-img]')].filter(e => e.dataset.img && !e.getAttribute('src'));
  const auds = [...root.querySelectorAll('audio[data-aud]')].filter(e => e.dataset.aud && !e.getAttribute('src'));
  const vids = [...root.querySelectorAll('video.bvid[data-vid]')].filter(e => e.dataset.vid && !e.getAttribute('src'));
  const need = [...new Set([...els.map(e => e.dataset.img), ...auds.map(e => e.dataset.aud), ...vids.map(e => e.dataset.vid)])]; if (!need.length) return;
  const m = await api.fileUrls(need).catch(() => ({})); Object.assign(CHATIMG, m);
  auds.forEach(e => { if (m[e.dataset.aud]) e.src = m[e.dataset.aud]; });
  vids.forEach(e => { if (m[e.dataset.vid]) e.src = m[e.dataset.vid]; });
  const last = els.at(-1); if (last) last.addEventListener('load', chatScroll, {once: true});
  els.forEach(e => { if (m[e.dataset.img]) e.src = m[e.dataset.img]; });
}
function chatInner(msgs){
  let last = '';
  const inner = msgs.map(m => { const d = m.created_at ? localDay(m.created_at) : ''; const sep = d && d !== last ? daySep(d) : ''; if (d) last = d; return sep + bubble(m); }).join('');
  return {inner, last};
}
/* ---------- Volcar datos en progreso (coach): pega el mensaje de seguimiento semanal
   y se guarda en body_metrics semana a semana. Formato de Julián: cabecera con la fecha
   de la última semana y bloques por métrica (Peso / P Cintura / P Cadera / %Grasa /
   Grasa visceral) con «inicial» y «Nª semana valor» (el segundo número es la diferencia).
   Línea con ❌ = esa semana no le enviaron revisión; si lleva número, el dato se guarda igual
   (decisión de Julián 2026-12-14). Sin número = sin dato. ---------- */
const DUMP_FIELDS = [['weight_kg', 'Peso', 'kg'], ['waist_cm', 'Cintura', 'cm'], ['hip_cm', 'Cadera', 'cm'], ['body_fat', '% grasa', '%'], ['visceral_fat', 'Visceral', '']];
function parseSeguimiento(text, fechaManual, refSemana){
  const MESES = {enero:0, febrero:1, marzo:2, abril:3, mayo:4, junio:5, julio:6, agosto:7, septiembre:8, setiembre:8, octubre:9, noviembre:10, diciembre:11};
  const iso = (y, m, d) => { const x = new Date(Date.UTC(y, m, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === m && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : null; };
  let fecha = null;
  const mFecha = String(text || '').match(/(\d{1,2})\s+(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de\s+)?(\d{4})/i)
    || String(text || '').match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/);
  if (mFecha) fecha = MESES[mFecha[2].toLowerCase()] != null ? iso(+mFecha[3], MESES[mFecha[2].toLowerCase()], +mFecha[1])
    : iso(+mFecha[3] < 100 ? 2000 + +mFecha[3] : +mFecha[3], +mFecha[2] - 1, +mFecha[1]);
  const fechaCabecera = fecha; // fecha de la última semana si viene en el mensaje
  fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaManual || '') ? fechaManual : null; // fecha de la semana de referencia elegida
  const RANGO = {weight_kg:[30, 300], waist_cm:[40, 250], hip_cm:[40, 250], body_fat:[2, 70], visceral_fat:[1, 60]};
  const METRICA = [
    [/grasa\s+visceral|visceral/i, 'visceral_fat'],
    [/cintura/i, 'waist_cm'],
    [/cadera/i, 'hip_cm'],
    [/peso/i, 'weight_kg'],
    [/grasa/i, 'body_fat'],
  ];
  const porSemana = {}, avisos = [], sinDato = [], conCruz = [];
  let metrica = null, ultima = 0;
  const numDe = s => { const m = String(s).match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(',', '.')) : null; };
  const guarda = (semana, campo, valor, linea) => {
    const [lo, hi] = RANGO[campo];
    if (valor == null || valor < lo || valor > hi){ avisos.push(`Valor raro, no lo guardo: «${linea.trim()}»`); return; }
    porSemana[semana] = porSemana[semana] || {};
    if (porSemana[semana][campo] != null) avisos.push(`Repetido, me quedo con el último: «${linea.trim()}»`);
    porSemana[semana][campo] = valor;
  };
  for (const linea of String(text || '').split(/\r?\n/)){
    const l = linea.trim(); if (!l) continue;
    // Cabecera de bloque (puede traer el «inicial» en la misma línea)
    const cab = METRICA.find(([re]) => re.test(l) && !/semana/i.test(l.replace(/inicial/i, '')));
    if (cab && (/inicial/i.test(l) || l.replace(/[%:]/g, '').split(/\s+/).length <= 3)){
      metrica = cab[1];
      if (/inicial/i.test(l)){ const v = numDe(l.slice(l.toLowerCase().indexOf('inicial') + 7)); if (v != null) guarda(0, metrica, v, l); else avisos.push(`Sin valor inicial: «${l}»`); }
      continue;
    }
    if (/inicial/i.test(l) && metrica){ const v = numDe(l.slice(l.toLowerCase().indexOf('inicial') + 7)); if (v != null) guarda(0, metrica, v, l); else avisos.push(`Sin valor inicial: «${l}»`); continue; }
    const sem = l.match(/^(\d{1,2})\s*[ªº°]?\s*semana\b(.*)$/i) || l.match(/^semana\s*(\d{1,2})\b[ªº°]?\s*:?(.*)$/i);
    if (sem){
      const n = +sem[1], resto = sem[2] || '';
      if (n > ultima) ultima = n;
      if (/^\s*:/.test(resto) && /\d{1,2}\s+(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/i.test(resto)) continue; // cabecera con la fecha
      if (!metrica){ avisos.push(`Semana sin bloque de métrica antes: «${l}»`); continue; }
      const mNum = resto.match(/\d+(?:[.,]\d+)?/);
      if (!mNum){ sinDato.push({semana: n, campo: metrica}); continue; } // sin número = sin dato (p. ej. «8ª semana ❌»)
      if (resto.includes('❌')) conCruz.push({semana: n, campo: metrica}); // sin revisión, pero el dato se guarda igual
      guarda(n, metrica, parseFloat(mNum[0].replace(',', '.')), l);
      continue;
    }
    if (/semana/i.test(l) && !/^\d{1,2}\s*[ªº°]?\s*semana\s*:/i.test(l)) avisos.push(`No he entendido esta línea: «${l}»`);
  }
  // Semana de referencia: aquella cuya fecha se conoce (por defecto la última, como antes).
  // Todas las demás se colocan de 7 en 7 días desde ella, antes y después; la inicial (0)
  // queda una semana antes de la 1. Así se pueden meter revisiones antiguas poniendo la
  // fecha de cualquier semana que se sepa, sin calcular la de la última.
  const ref = refSemana == null || isNaN(+refSemana) ? ultima : Math.max(0, Math.min(ultima, +refSemana));
  if (!fecha && ref === ultima) fecha = fechaCabecera;
  const fechaDe = n => { if (!fecha) return null; const d = new Date(fecha + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + (n - ref) * 7); return d.toISOString().slice(0, 10); };
  const rows = Object.keys(porSemana).map(Number).sort((a, b) => a - b)
    .filter(n => Object.keys(porSemana[n]).length)
    .map(n => ({semana: n, date: fechaDe(n), ...porSemana[n]}));
  return {fecha, fechaCabecera, ref, ultima, rows, avisos, sinDato, conCruz};
}
/* Al volcar sobre una fecha que ya existe NO se pisa ningún valor guardado:
   solo se completan los campos vacíos. Los valores distintos se devuelven como
   conflicto para avisar en la vista previa y se conserva lo guardado. */
function dumpMerge(x, old){
  const campos = {}, conflictos = [];
  for (const [k, nombre] of DUMP_FIELDS){
    if (x[k] == null) continue;
    if (!old || old[k] == null) campos[k] = x[k];
    else if (+old[k] !== +x[k]) conflictos.push({campo: k, nombre, nuevo: x[k], guardado: old[k]});
  }
  return {campos, conflictos};
}
function dumpProgressModal(cid){
  modal(`<h2>Volcar datos en progreso</h2>
    <p class="small muted" style="margin:4px 0 8px">Pega tu mensaje de seguimiento semanal tal cual lo envías. Leo peso, cintura, cadera, % de grasa y grasa visceral, semana a semana, y te enseño lo entendido antes de guardar. No se envía nada al cliente.</p>
    <textarea class="in" id="dumpTxt" rows="10" placeholder="Pega aquí tu mensaje de seguimiento"></textarea>
    <div class="grid2" style="margin-top:8px">
      <label class="f">Esta fecha es de…<select class="in" id="dumpRef"><option value="">La última semana del mensaje</option></select></label>
      <label class="f">Fecha<input class="in" type="date" id="dumpFecha"></label>
    </div>
    <p class="tiny muted" style="margin:6px 0 0">Pon la fecha de la semana que sepas (la inicial, la 1ª, la última…): las demás se colocan solas de 7 en 7 días. Lo que ya tengas guardado no se pisa: solo se completan los huecos.</p>
    <div id="dumpPrev"></div>
    <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn gold" data-x="leer">Leer datos</button></div>`, (md, close) => {
    md.querySelector('[data-x=no]').onclick = close;
    const prev = md.querySelector('#dumpPrev'), leer = md.querySelector('[data-x=leer]');
    const selRef = md.querySelector('#dumpRef'), inFecha = md.querySelector('#dumpFecha');
    let ultimaConocida = -1, refAnterior = null, previa = false;
    const nombreSemana = n => n === 0 ? 'la semana inicial' : `la semana ${n}ª`;
    // Al cambiar la semana de referencia, la fecha se desplaza lo mismo para que
    // las semanas no se muevan: solo cambia de cuál de ellas es la fecha puesta.
    selRef.onchange = () => {
      const nueva = selRef.value === '' ? ultimaConocida : +selRef.value;
      if (inFecha.value && refAnterior != null && nueva >= 0){
        const d = new Date(inFecha.value + 'T12:00:00Z');
        d.setUTCDate(d.getUTCDate() + (nueva - refAnterior) * 7);
        inFecha.value = d.toISOString().slice(0, 10);
      }
      refAnterior = nueva;
      if (previa) leer.onclick();
    };
    inFecha.onchange = () => { if (previa) leer.onclick(); };
    leer.onclick = async () => {
      const txt = md.querySelector('#dumpTxt').value;
      if (!txt.trim()) return toast('Pega primero el mensaje de seguimiento');
      const base = parseSeguimiento(txt, null, null);
      if (!base.rows.length){ previa = false; prev.innerHTML = `<p class="small" style="margin-top:10px">No he encontrado datos con ese formato. Revisa que vengan los bloques (Peso, Cintura…) y las líneas «1ª semana …».</p>`; return; }
      // Selector con todas las semanas del mensaje (inicial + 1ª…última)
      if (base.ultima !== ultimaConocida){
        const elegida = selRef.value;
        selRef.innerHTML = `<option value="">La última semana del mensaje (${base.ultima}ª)</option>`
          + Array.from({length: base.ultima + 1}, (_, n) => `<option value="${n}">${n === 0 ? 'Inicial' : 'Semana ' + n + 'ª'}</option>`).join('');
        if (elegida !== '' && +elegida <= base.ultima) selRef.value = elegida;
        ultimaConocida = base.ultima;
      }
      const ref = selRef.value === '' ? base.ultima : +selRef.value;
      refAnterior = ref;
      if (!inFecha.value && ref === base.ultima && base.fechaCabecera) inFecha.value = base.fechaCabecera;
      const r = parseSeguimiento(txt, inFecha.value, ref);
      if (!r.fecha){
        previa = false;
        prev.innerHTML = `<p class="small" style="margin-top:10px"><b>Falta la fecha de ${esc(nombreSemana(ref))}.</b> Ponla arriba (o elige otra semana de la que sí sepas la fecha) y pulsa «Leer datos» otra vez: las demás se calculan de 7 en 7 días.</p>`;
        inFecha.focus(); return;
      }
      leer.disabled = true; leer.textContent = 'Leyendo…';
      const mets = await api.metrics(cid).catch(() => []);
      leer.disabled = false; leer.textContent = 'Leer datos';
      const existe = new Map(mets.map(m => [m.date, m]));
      const cel = v => v == null ? '<span class="muted">—</span>' : fmtNum(v);
      const sin = r.sinDato.map(s => `${DUMP_FIELDS.find(f => f[0] === s.campo)[1].toLowerCase()} semana ${s.semana}`);
      const cruz = (r.conCruz || []).map(s => `${DUMP_FIELDS.find(f => f[0] === s.campo)[1].toLowerCase()} semana ${s.semana}`);
      const estado = x => {
        const old = existe.get(x.date);
        if (!old) return 'nueva';
        const m = dumpMerge(x, old);
        if (m.conflictos.length) return 'ya existe con datos distintos, se conserva lo guardado';
        return Object.keys(m.campos).length ? 'ya existe, se completa' : 'ya existe, sin cambios';
      };
      const conflictos = r.rows.flatMap(x => dumpMerge(x, existe.get(x.date)).conflictos
        .map(c => `${x.semana === 0 ? 'inicial' : 'semana ' + x.semana + 'ª'} ${c.nombre.toLowerCase()}: en el mensaje ${fmtNum(c.nuevo)}, guardado ${fmtNum(c.guardado)}`));
      previa = true;
      prev.innerHTML = `
        <p class="small" style="margin:12px 0 6px"><b>${r.rows.length} ${r.rows.length === 1 ? 'semana' : 'semanas'}</b> · ${esc(nombreSemana(r.ref))} el ${esc(fmtDate(r.fecha, {day:'numeric', month:'long', year:'numeric'}))}. Revisa y guarda:</p>
        <div class="tbl-wrap"><table class="tbl bodyt"><thead><tr><th>Semana</th><th>Fecha</th>${DUMP_FIELDS.map(f => `<th>${f[1]}</th>`).join('')}<th></th></tr></thead>
        <tbody>${r.rows.map(x => `<tr><td>${x.semana === 0 ? 'Inicial' : x.semana + 'ª'}</td><td>${esc(fmtDate(x.date))}</td>${DUMP_FIELDS.map(f => `<td>${cel(x[f[0]])}</td>`).join('')}<td class="tiny muted">${esc(estado(x))}</td></tr>`).join('')}</tbody></table></div>
        ${conflictos.length ? `<p class="tiny" style="margin:8px 0 0">⚠️ No piso lo que ya tienes guardado, se queda como está: ${esc(conflictos.join(' · '))}.</p>` : ''}
        ${cruz.length ? `<p class="tiny muted" style="margin:8px 0 0">Con ❌ (sin revisión esa semana), el dato se guarda igual: ${esc(cruz.join(' · '))}.</p>` : ''}
        ${sin.length ? `<p class="tiny muted" style="margin:8px 0 0">Sin dato: ${esc(sin.join(' · '))}.</p>` : ''}
        ${r.avisos.length ? `<p class="tiny" style="margin:8px 0 0">⚠️ ${r.avisos.map(esc).join('<br>⚠️ ')}</p>` : ''}
        <button class="btn gold block" data-x="guardar" style="margin-top:12px">Guardar en progreso</button>`;
      const guardar = prev.querySelector('[data-x=guardar]');
      guardar.onclick = async () => {
        guardar.disabled = true; guardar.textContent = 'Guardando…';
        let ok = 0, sinCambio = 0;
        try {
          for (const x of r.rows){
            const old = existe.get(x.date);
            const {campos} = dumpMerge(x, old); // nunca pisa valores ya guardados
            if (old && !Object.keys(campos).length){ sinCambio++; continue; }
            const row = old ? {...old, ...campos} : {id: uid(), client_id: cid, date: x.date, ...campos,
              ...(x.semana === 0 ? {notes: 'Medidas de inicio (volcado del seguimiento)'} : {})};
            delete row._pending;
            await api.saveMetric(row); ok++;
          }
          close();
          toast(ok ? `${ok} ${ok === 1 ? 'semana guardada' : 'semanas guardadas'} en progreso${sinCambio ? ` · ${sinCambio} ya estaba${sinCambio === 1 ? '' : 'n'} igual` : ''}`
                   : 'Nada nuevo que guardar: ya estaba todo', 5000);
          render();
        } catch(e){
          guardar.disabled = false; guardar.textContent = 'Guardar en progreso';
          toast(`Guardadas ${ok} de ${r.rows.length}. Error: ${e.message || 'sin conexión'}`, 6000);
        }
      };
    };
  });
}
function chatHTML(msgs, cid){
  const {inner, last} = chatInner(msgs);
  const who = S.me.role === 'coach' ? 'tu cliente' : (firstName(CFG.COACH_NAME) || 'tu coach');
  const older = cid && msgs.length >= 500 && msgs[0]?.created_at ? `<div class="center" style="margin:4px 0 10px"><button class="btn sm light" data-act="chatOlder" data-id="${esc(cid)}" data-before="${esc(msgs[0].created_at)}">Ver mensajes anteriores</button></div>` : '';
  const intakeBtn = S.me.role === 'coach' && cid && cid !== S.me.id
    ? `<button type="button" class="btn light att" id="chatIntakeDone" data-name="${esc(S.cache.client && S.cache.client.id === cid ? (S.cache.client.full_name || '') : '')}" aria-label="Poner el mensaje de formulario completado" title="Mensaje de formulario completado (se pone como borrador, no se envía)">${icon('form')}</button>` : '';
  const reviewBtn = S.me.role === 'coach' && cid && cid !== S.me.id
    ? `<button type="button" class="btn light att" id="chatReviewMsg" aria-label="Poner el mensaje personalizado de la revisión" title="Mensaje personalizado tras la revisión, con sus datos (se pone como borrador editable, no se envía)">${icon('heart')}</button>` : '';
  const volcar = S.me.role === 'coach' && cid && cid !== S.me.id ? `<div class="row" style="justify-content:flex-end;margin-bottom:8px"><button class="btn light sm" data-act="dumpProgress" data-id="${esc(cid)}">${icon('chart')} Volcar datos en progreso</button></div>` : '';
  /* Borrador de formulario completado pendiente (solo coach): aviso sobre la
     caja de texto; mountChat deja el mensaje puesto editable (o el botón
     «Poner mensaje» si ya había texto escrito, para no pisarlo). */
  const draftMark = S.me.role === 'coach' && cid && cid !== S.me.id && !(S.intakeDraftHidden || []).includes(cid)
    ? intakeDraftMark(msgs, cid, intakeDraftAll(), autoMsgIds()) : null;
  const draftBar = draftMark ? `<div class="intake-draft" id="intakeDraft" data-mark="${esc(draftMark)}" data-name="${esc(S.cache.client && S.cache.client.id === cid ? (S.cache.client.full_name || '') : '')}">
      <div class="grow"><b>${icon('form')} Formulario de inicio recibido</b>
      <div class="small muted" data-draft-note>Te dejo el mensaje preparado en la caja de texto, editable. Revísalo y envíalo tú con la flechita: no se ha enviado nada.</div></div>
      <button type="button" class="btn gold sm hidden" data-draft-put>Poner mensaje</button>
      <button type="button" class="btn light sm" data-draft-drop>Descartar</button></div>` : '';
  return `${volcar}<div class="chat" id="chat" data-last="${last}">${older}${inner || `<div class="empty" id="chatEmpty"><b>Sin mensajes todavía</b>Escribe a ${esc(who)} cuando quieras.</div>`}</div>
    <form class="composer" id="fChat">${draftBar}<div class="replybar hidden" id="chatReply"></div><div class="attbar hidden" id="chatAtt"></div><label class="btn light att" aria-label="Adjuntar un archivo o vídeo" title="Adjuntar un archivo o vídeo (también puedes arrastrarlo al chat o pegarlo)">${icon('clip')}<input type="file" multiple accept="image/*,.heic,.heif,audio/*,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip" hidden id="chatImg"></label><button type="button" class="btn light att" id="chatMic" aria-label="Grabar un audio">${icon('mic')}</button>
    <div class="rec"><span class="rdot"></span><b class="rt">0:00</b><span class="small muted grow">Grabando…</span><button type="button" class="btn light" data-rec="x" aria-label="Cancelar">${icon('x')}</button><button type="button" class="btn gold" data-rec="ok" aria-label="Enviar audio">${icon('send')}</button></div><textarea class="in" rows="1" placeholder="Escribe un mensaje" maxlength="4000"></textarea>${reviewBtn}${intakeBtn}
    <button class="btn gold" type="submit" aria-label="Enviar">${icon('send')}</button></form>`;
}
function appendMsg(m){
  const chat = $('#chat'); if (!chat) return;
  const ex = [...chat.querySelectorAll('[data-mid]')].find(x => x.dataset.mid === m.id);
  if (ex){ ex.outerHTML = bubble(m); return; }
  $('#chatEmpty')?.remove();
  const d = m.created_at ? localDay(m.created_at) : '';
  if (d && d !== chat.dataset.last){ chat.insertAdjacentHTML('beforeend', daySep(d)); chat.dataset.last = d; }
  chat.insertAdjacentHTML('beforeend', bubble(m));
  chat.lastElementChild?.querySelector('img.bimg')?.addEventListener('load', chatScroll, {once: true});
  chatImgs(chat); chatScroll();
}
const chatScroll = () => { const box = $('#ckBody'); if (box) box.scrollTop = box.scrollHeight; else window.scrollTo(0, document.body.scrollHeight); };
function mountChat(cid){
  const f = $('#fChat'); if (!f) return;
  if (S.replyTo && S.replyTo.client_id !== cid) S.replyTo = null;
  paintReplyBar();
  const ta = f.querySelector('textarea');
  let draftDone = null;   // borrador de formulario pendiente: se arma más abajo
  if (S.chatPrefill){ ta.value = S.chatPrefill; S.chatPrefill = null; setTimeout(() => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; ta.focus(); ta.setSelectionRange(ta.value.indexOf('Lo que veo: ') + 12, ta.value.indexOf('Lo que veo: ') + 12); }, 50); }
  chatImgs(document); chatScroll();
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
  /* Adjuntos: arrastrar y soltar sobre el chat, pegar (Ctrl+V) o el botón de la cámara.
     Quedan en el cuadro de mensaje con vista previa y se envían al darle a enviar;
     el texto escrito acompaña al primer adjunto. */
  const attBar = f.querySelector('#chatAtt');
  let atts = [];
  const ATT_MAX = 15 * 1024 * 1024;   // archivos y documentos: mismo límite que los PDF
  const VID_MAX = 50 * 1024 * 1024;   // vídeo de técnica corto; sin compresión inventada
  const attKind = file => (/^image\//.test(file.type || '') || /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name || '')) ? 'img' : (/^audio\//.test(file.type || '') || /\.(mp3|m4a|aac|ogg|opus|wav)$/i.test(file.name || '')) ? 'aud' : (/^video\//.test(file.type || '') || isVideoName(file.name)) ? 'vid' : 'file';
  const paintAtts = () => {
    S.chatAtts = atts.length; attBar.classList.toggle('hidden', !atts.length);
    attBar.innerHTML = atts.map((a, i) => a.kind === 'vid'
      ? `<span class="attchip attvid"><video src="${a.url}" controls playsinline preload="metadata"></video><span class="attvidmeta"><b>Vídeo listo</b><small>${fmtSize(a.file.size)} · revísalo y toca enviar</small></span><button type="button" class="attx" data-attx="${i}" aria-label="Descartar vídeo">${icon('x')}</button></span>`
      : `<span class="attchip">${a.kind === 'img' ? `<img src="${a.url}" alt="">` : icon(a.kind === 'aud' ? 'mic' : 'file')}<span class="attname">${esc(a.file.name || 'archivo')}</span><small>${fmtSize(a.file.size)}</small><button type="button" class="attx" data-attx="${i}" aria-label="Quitar adjunto">${icon('x')}</button></span>`).join('');
    attBar.querySelectorAll('[data-attx]').forEach(b => b.onclick = () => { const [gone] = atts.splice(+b.dataset.attx, 1); if (gone?.url) URL.revokeObjectURL(gone.url); paintAtts(); ta.focus(); });
  };
  const addFiles = async list => { S._attBusy = true; try { return await addFilesInner(list); } finally { S._attBusy = false; } };
  const addFilesInner = async list => {
    const files = [...(list || [])].filter(x => x && x.size >= 0);
    if (!files.length) return false;
    let added = 0;
    for (const file of files){
      if (/\.(html?|js|exe|bat|sh|com|msi)$/i.test(file.name || '')){ toast(`«${file.name}» no se puede adjuntar por seguridad.`, 5000); continue; }
      const kind0 = attKind(file);
      if (kind0 === 'vid' && file.size > VID_MAX){ toast(`«${file.name || 'El vídeo'}» pesa más de 50 MB. Recórtalo a la serie que quieres que revise y vuelve a intentarlo.`, 7000); continue; }
      if (kind0 !== 'vid' && kind0 !== 'img' && file.size > ATT_MAX){ toast(`«${file.name || 'El archivo'}» pesa más de 15 MB y no se puede enviar.`, 5000); continue; }
      if (!file.size){ toast(`«${file.name || 'El archivo'}» está vacío.`, 4000); continue; }
      const kind = kind0;
      let ready = file;
      if (kind === 'img'){
        // Preparar la foto nada más elegirla: en Android/Xiaomi el archivo elegido
        // puede dejar de poder leerse si se espera a darle a enviar.
        try {
          const blob = await preparePhoto(file, 2000, .85);
          const nm = (file.name || 'foto').replace(/\.[^.]+$/, '') + '.' + imgExtOf(blob);
          ready = typeof File !== 'undefined' ? new File([blob], nm, {type: blob.type || 'image/jpeg'}) : blob; ready._ready = true;
          if (!ready.name) ready.name = nm;
        } catch(e){
          upDiag(e._stage || 'preparando la foto', file, e);
          continue;
        }
      }
      atts.push({file: ready, kind, url: kind === 'img' || kind === 'vid' ? URL.createObjectURL(ready) : null}); added++;
    }
    if (added){ paintAtts(); ta.focus(); }
    return added > 0;
  };
  const fi = f.querySelector('#chatImg');
  if (fi) fi.onchange = () => { addFiles(fi.files); fi.value = ''; };
  ta.addEventListener('paste', e => { if (e.clipboardData?.files?.length){ e.preventDefault(); addFiles(e.clipboardData.files); } });
  // Soltar sobre cualquier parte de la ventana mientras el chat está abierto (ordenador)
  window._chatDrop = {f, addFiles};
  if (!window._chatDropBound){
    window._chatDropBound = true;
    let depth = 0;
    const cur = () => { const d = window._chatDrop; return d && d.f.isConnected ? d : null; };
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    window.addEventListener('dragenter', e => { if (!cur() || !hasFiles(e)) return; e.preventDefault(); depth++; document.body.classList.add('chat-drag'); });
    window.addEventListener('dragover', e => { if (!cur() || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', e => { if (!cur() || !hasFiles(e)) return; if (--depth <= 0){ depth = 0; document.body.classList.remove('chat-drag'); } });
    window.addEventListener('drop', e => { const d = cur(); depth = 0; document.body.classList.remove('chat-drag'); if (!d || !hasFiles(e)) return; e.preventDefault(); d.addFiles(e.dataTransfer.files); });
  }
  const sendAtt = async (a, text, rf = {}) => {
    const id = uid();
    if (a.kind === 'img'){
      const blob = await preparePhoto(a.file, 2000, .85);
      const path = `${cid}/photos/chat-${id}.${imgExtOf(blob)}`, body = text || 'Foto', local = URL.createObjectURL(blob);
      appendMsg({id, client_id: cid, sender_id: S.me.id, body, ...rf, image_path: path, _localImg: local, created_at: new Date().toISOString(), _pending: true});
      try { await api.uploadChatImg(path, blob); const r = await api.sendMessage({id, client_id: cid, sender_id: S.me.id, body, ...rf, image_path: path}); CHATIMG[path] = local; appendMsg({id, client_id: cid, sender_id: S.me.id, body, ...rf, image_path: path, ...r}); if (r._replyDropped) toast('Enviado sin la cita: falta ejecutar en Supabase fase16-responder-mensajes.sql', 6000); }
      catch(err){ $(`[data-mid="${id}"]`)?.remove(); throw err; }
    } else if (a.kind === 'aud'){
      const ext = (a.file.name.split('.').pop() || 'm4a').toLowerCase().replace(/[^a-z0-9]/g, '') || 'm4a';
      const path = `${cid}/audio/chat-${id}.${ext}`, body = text || 'Audio', local = URL.createObjectURL(a.file);
      appendMsg({id, client_id: cid, sender_id: S.me.id, body, ...rf, audio_path: path, _localAud: local, created_at: new Date().toISOString(), _pending: true});
      try { await api.uploadChatAudio(path, a.file); const r = await api.sendMessage({id, client_id: cid, sender_id: S.me.id, body, ...rf, audio_path: path}); CHATIMG[path] = local; appendMsg({id, client_id: cid, sender_id: S.me.id, body, ...rf, audio_path: path, ...r}); if (r._replyDropped) toast('Enviado sin la cita: falta ejecutar en Supabase fase16-responder-mensajes.sql', 6000); }
      catch(err){ $(`[data-mid="${id}"]`)?.remove(); throw err; }
    } else {
      const name = a.file.name || (a.kind === 'vid' ? 'video.mp4' : 'archivo');
      const safe = name.normalize('NFD').replace(/[^\w.-]+/g, '_');
      const path = `${cid}/${a.kind === 'vid' ? 'videos' : 'docs'}/chat-${id}-${safe}`;
      const body = (text ? text + '\n' : '') + fileMark(path, name, a.file.size);
      appendMsg({id, client_id: cid, sender_id: S.me.id, body, ...rf, _localFile: name, ...(a.kind === 'vid' ? {_localVid: URL.createObjectURL(a.file)} : {}), created_at: new Date().toISOString(), _pending: true});
      try { await api.uploadChatFile(path, a.file); const r = await api.sendMessage({id, client_id: cid, sender_id: S.me.id, body, ...rf}); appendMsg({id, client_id: cid, sender_id: S.me.id, body, ...rf, ...r}); if (r._replyDropped) toast('Enviado sin la cita: falta ejecutar en Supabase fase16-responder-mensajes.sql', 6000); }
      catch(err){ $(`[data-mid="${id}"]`)?.remove(); throw err; }
    }
  };
  ta.addEventListener('input', grow);
  // Mensaje de formulario completado (solo coach): lo deja como borrador editable
  const intakeBtnEl = f.querySelector('#chatIntakeDone');
  if (intakeBtnEl) intakeBtnEl.onclick = async () => {
    let name = intakeBtnEl.dataset.name || (S.cache.client && S.cache.client.id === cid ? S.cache.client.full_name : '');
    if (!name){ try { name = (await api.profile(cid))?.full_name || ''; } catch(e){} }
    const txt = intakeDoneText(name);
    ta.value = mergeIntakeDraft(ta.value, txt);   // sin pisar ni duplicar si ya está puesto
    grow(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.scrollTop = ta.scrollHeight;
  };
  // Mensaje personalizado tras la revisión (solo coach): se genera con los datos
  // reales de ese cliente y queda como borrador editable, sin enviarlo nunca.
  const reviewBtnEl = f.querySelector('#chatReviewMsg');
  if (reviewBtnEl) reviewBtnEl.onclick = async () => {
    reviewBtnEl.disabled = true;
    try {
      const [profile, mets, logs] = await Promise.all([
        S.cache.client && S.cache.client.id === cid ? Promise.resolve(S.cache.client) : api.profile(cid).catch(() => null),
        api.metrics(cid).catch(() => []),
        api.logs(cid).catch(() => []),
      ]);
      const txt = reviewMsgText({name: profile?.full_name || '', block: blockState(cid), mets, logs, svc: svcOf(cid)});
      const cur = ta.value;
      ta.value = cur.trim() ? cur.replace(/\s+$/, '') + '\n\n' + txt : txt;
      grow(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
      ta.scrollTop = ta.scrollHeight;
      toast('Mensaje personalizado puesto como borrador. Léelo, ajústalo y envíalo tú.', 4000);
    } catch(e){ toast('No he podido preparar el mensaje. Inténtalo otra vez.', 4000); }
    finally { reviewBtnEl.disabled = false; }
  };
  // Audios: se graban con el micrófono del móvil (máx. 5 min) y se mandan como un mensaje
  const mic = f.querySelector('#chatMic');
  if (mic) mic.onclick = async () => {
    if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return toast('Este navegador no permite grabar audios. Actualiza el móvil o usa Safari/Chrome.', 5000);
    if (!navigator.onLine) return toast('Sin conexión. Los audios necesitan internet.');
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({audio: true}); }
    catch(e){ return toast('No tengo permiso para usar el micrófono. Actívalo en los ajustes del móvil para esta app.', 6000); }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
    const rec = new MediaRecorder(stream, type ? {mimeType: type} : undefined), chunks = [], t0 = Date.now();
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const tEl = f.querySelector('.rt'); f.classList.add('recording'); tEl.textContent = '0:00';
    const tick = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); tEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (s >= 300) finish(true); }, 250);
    let done = false;
    const finish = async send => {
      if (done) return; done = true; clearInterval(tick);
      const stopped = new Promise(r => { rec.onstop = r; }); try { rec.stop(); } catch(e){} await stopped;
      stream.getTracks().forEach(t => t.stop()); f.classList.remove('recording');
      const secs = Math.round((Date.now() - t0) / 1000);
      if (!send) return;
      if (secs < 1 || !chunks.length) return toast('El audio es demasiado corto');
      const mime = (rec.mimeType || type || 'audio/mp4').split(';')[0], ext = /mp4|aac/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : 'webm';
      const blob = new Blob(chunks, {type: mime}), id = uid(), path = `${cid}/audio/chat-${id}.${ext}`, local = URL.createObjectURL(blob);
      const rf = replyFields(cid);
      appendMsg({id, client_id: cid, sender_id: S.me.id, body: 'Audio', ...rf, audio_path: path, audio_secs: secs, _localAud: local, created_at: new Date().toISOString(), _pending: true});
      try { await api.uploadChatAudio(path, blob); const r = await api.sendMessage({id, client_id: cid, sender_id: S.me.id, body: 'Audio', ...rf, audio_path: path, audio_secs: secs}); CHATIMG[path] = local;
        appendMsg({id, client_id: cid, sender_id: S.me.id, body: 'Audio', ...rf, audio_path: path, audio_secs: secs, ...r}); S.replyTo = null; paintReplyBar(); if (r._replyDropped) toast('Enviado sin la cita: falta ejecutar en Supabase fase16-responder-mensajes.sql', 6000); if (draftDone) draftDone(); }
      catch(err){ toast(isNetErr(err) ? 'Sin conexión. Vuelve a grabar el audio.' : `No se ha podido enviar el audio: ${err.message || 'error'}`, 6000); $(`[data-mid="${id}"]`)?.remove(); }
    };
    f.querySelector('[data-rec=x]').onclick = () => finish(false);
    f.querySelector('[data-rec=ok]').onclick = () => finish(true);
    rec.start(1000);
  };
  if (S.p.prefill){ const txt = S.p.prefill, append = S.p.prefillAppend; S.p.prefill = null; S.p.prefillAppend = null;
    ta.value = append && ta.value.trim() ? ta.value.replace(/\s+$/, '') + '\n\n' + txt : txt;
    grow(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.scrollTop = ta.scrollHeight; }
  /* Borrador de formulario completado (ver intakeDraftMark): se deja puesto
     editable si la caja está libre; si ya había texto escrito no se pisa y el
     aviso ofrece ponerlo debajo con un toque. Al enviar Julián cualquier
     mensaje (texto, adjunto o audio) o al descartarlo, se apunta la marca
     para que no vuelva a salir. Nunca se envía solo. */
  const draftBar = f.querySelector('#intakeDraft');
  if (draftBar){
    const mark = draftBar.dataset.mark;
    const txt = intakeDoneText(draftBar.dataset.name || '');
    const putBtn = draftBar.querySelector('[data-draft-put]');
    const note = draftBar.querySelector('[data-draft-note]');
    if (!ta.value.trim()){ ta.value = txt; grow(); ta.scrollTop = ta.scrollHeight; }
    else if (!ta.value.includes(txt)){
      putBtn.classList.remove('hidden');
      note.textContent = 'Ya tienes texto escrito y no te lo piso. Toca «Poner mensaje» para añadirlo debajo, editable, y envíalo tú con la flechita.';
    }
    putBtn.onclick = () => { ta.value = mergeIntakeDraft(ta.value, txt); grow(); putBtn.classList.add('hidden');
      note.textContent = 'Mensaje puesto debajo de tu texto, editable. Revísalo y envíalo tú con la flechita.';
      ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.scrollTop = ta.scrollHeight; };
    draftDone = async () => { draftBar.remove();
      try { await markIntakeDraft(cid, mark); return true; }
      catch(e){ S.intakeDraftHidden = [...(S.intakeDraftHidden || []), cid]; console.warn('borrador formulario', e); return false; } };
    draftBar.querySelector('[data-draft-drop]').onclick = async () => {
      ta.value = removeIntakeDraft(ta.value, txt); grow();
      const saved = await draftDone();
      toast(saved ? 'Mensaje descartado. No volverá a salir para este formulario.'
        : 'Mensaje descartado aquí, pero sin conexión no se ha podido apuntar: puede volver a salir al reabrir la app.', 4500);
    };
  }
  f.onsubmit = async e => {
    e.preventDefault();
    const body = ta.value.trim();
    if (!body && !atts.length) return;
    if (atts.length){
      if (!navigator.onLine) return toast('Sin conexión. Los adjuntos necesitan internet.');
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      let text = body, rf = replyFields(cid);
      try {
        while (atts.length){
          await sendAtt(atts[0], text, rf); text = ''; rf = {};
          const [gone] = atts.splice(0, 1); if (gone?.url) URL.revokeObjectURL(gone.url); paintAtts();
        }
        ta.value = ''; grow(); S.replyTo = null; paintReplyBar(); if (draftDone) draftDone();
      } catch(err){
        upDiag('subiendo el adjunto al servidor', atts[0] && atts[0].file, err);
      } finally { btn.disabled = false; }
      return;
    }
    const row = {id: uid(), client_id: cid, sender_id: S.me.id, body, ...replyFields(cid)};
    ta.value = ''; grow(); S.replyTo = null; paintReplyBar();
    appendMsg({...row, created_at: new Date().toISOString(), _pending: true});
    try { const r = await saveOrQueue('msg', row); if (!r._pending) appendMsg({...row, ...r}); else toast('Sin conexión. Se enviará al volver la conexión.'); if (r._replyDropped) toast('Enviado sin la cita: falta ejecutar en Supabase fase16-responder-mensajes.sql', 6000); if (draftDone) draftDone(); }
    catch(err){ toast(err.message); }
  };
}
/* Chat del check-in dentro de Progreso (coach): ves gráficas y fotos y contestas sin cambiar de pestaña */
function ckChatShellHTML(c){
  return `<button class="ckfab" data-act="ckChat" aria-label="Abrir chat">${icon('chat')} Chat<span class="cnt hidden" data-badge="${esc(c.id)}"></span></button>
    <div class="ckdrawer hidden" id="ckDrawer"><div class="ckhead"><b>Mensajes con ${esc(firstName(c.full_name) || 'tu cliente')}</b>
    <button class="btn light sm" data-act="ckChatClose" aria-label="Cerrar">${icon('x')}</button></div>
    <div class="ckbody" id="ckBody"><div class="small muted" style="padding:16px">Cargando…</div></div></div>`;
}
async function openCkChat(cid){
  const dr = $('#ckDrawer'); if (!dr) return;
  dr.classList.remove('hidden'); document.body.classList.add('ck-open');
  try {
    const [msgs] = await Promise.all([api.messages(cid), refreshSettings().catch(() => {})]);
    if (!S.p.chat || S.p.id !== cid) return;
    $('#ckBody').innerHTML = chatHTML(msgs, cid); mountChat(cid);
    api.markRead(cid, S.me.id).then(() => { S.unread[cid] = 0; updateBadges(); }).catch(() => {});
  } catch(e){ $('#ckBody').innerHTML = `<div class="small muted" style="padding:16px">No se han podido cargar los mensajes: ${esc(e.message)}</div>`; }
}
function closeCkChat(){ S.p.chat = 0; $('#ckDrawer')?.classList.add('hidden'); document.body.classList.remove('ck-open'); }
VIEWS.chat = async () => {
  const id = S.me.id, miss = [];
  const msgs = await softLoad(api.messages(id), 'tus mensajes', [], miss);
  const pend = pendingFor('msg', id);
  if (!miss.length) api.markRead(id, id).then(() => { S.unread[id] = 0; updateBadges(); }).catch(() => {});
  return shell('Mensajes', missHTML(miss) + chatHTML([...msgs.filter(m => !pend.some(p => p.id === m.id)), ...pend], id), {tabs: clientTabs('chat'), sub: 'Con ' + (CFG.COACH_NAME || 'tu coach')});
};
VIEWS.chat.mount = () => mountChat(S.me.id);

async function refreshUnread(){ if (!S.me) return; try { S.unread = await api.unread(S.me.id); } catch(e){} updateBadges(); }
function updateBadges(){
  document.querySelectorAll('[data-badge]').forEach(el => {
    const k = el.dataset.badge;
    const n = k === 'all' ? Object.values(S.unread || {}).reduce((a, b) => a + b, 0) : ((S.unread || {})[k] || 0);
    el.textContent = n > 99 ? '99+' : n; el.classList.toggle('hidden', !n);
  });
}
function onMsgUpdate(m){
  if (!S.me || !m?.id) return;
  const ex = [...document.querySelectorAll('#chat [data-mid]')].find(x => x.dataset.mid === m.id);
  if (ex) ex.outerHTML = bubble({...(S.msgById[m.id] || {}), ...m});
}
function onMsgDelete(m){
  if (!m?.id) return; delete S.msgById[m.id];
  [...document.querySelectorAll('#chat [data-mid]')].find(x => x.dataset.mid === m.id)?.remove();
}
function onNewMessage(m){
  if (!S.me || m.sender_id === S.me.id) return;
  const open = S.me.role === 'coach' ? (S.view === 'client' && (S.p.tab === 'chat' || (S.p.tab === 'progress' && S.p.chat)) && S.p.id === m.client_id) : S.view === 'chat';
  if (open){ appendMsg(m); api.markRead(m.client_id, S.me.id).catch(() => {}); return; }
  S.unread[m.client_id] = (S.unread[m.client_id] || 0) + 1; updateBadges();
  toast(S.me.role === 'coach' ? 'Nuevo mensaje de un cliente' : `Nuevo mensaje de ${firstName(CFG.COACH_NAME) || 'tu coach'}`);
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sessPersist(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden'){ hiddenAt = Date.now(); return; }
  // En el iPhone la app suele quedarse abierta en segundo plano: si vuelves tras 20 min, cuenta como abrirla
  if (S.me && hiddenAt && Date.now() - hiddenAt > 20 * 60 * 1000 && !document.querySelector('.welcome, .intro')) maybeWelcome();
  hiddenAt = 0;
  if (document.visibilityState !== 'visible' || !S.me) return;
  refreshUnread();
  if (S._attBusy || S.chatAtts) return;   // volviendo del selector de fotos: no reconstruir el chat o se pierde el adjunto
  if (S.view === 'chat' || (S.view === 'client' && (S.p.tab === 'chat' || (S.p.tab === 'progress' && S.p.chat)))) render();
});

/* =====================================================================
   Fotos de progreso y documentos
   ===================================================================== */
const cap = s => s === 'bascula' ? 'Báscula' : s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
const curCid = () => S.me.role === 'coach' ? S.p.id : S.me.id;
const fmtSize = b => !b ? '' : b >= 1e6 ? `${fmtNum(b / 1e6, 1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;

/* --- Subida de fotos robusta (Xiaomi/PWA): nada puede quedarse colgado en silencio.
   1) Los bytes se capturan en memoria nada más elegir la foto (en MIUI el archivo
      elegido puede dejar de poder leerse al volver del selector).
   2) Cada paso tiene tiempo límite; si la compresión falla o se cuelga, se sube
      la foto original tal cual (JPG/PNG/WebP hasta 10 MB).
   3) Si algo falla, se enseña el motivo exacto y el paso siguiente, con botón
      para copiar el diagnóstico y mandárselo al coach. */
const upTimeout = (pr, ms, label) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error(`Tiempo agotado ${label} (${Math.round(ms/1000)} s)`)), ms))]);
async function storageUp(path, blob){
  let last;
  for (let i = 0; i < 2; i++){
    try { return await upTimeout(api.storageUpload(path, blob), 60000, 'subiendo el archivo'); }
    catch(e){ last = e; if (!isNetErr(e) && !/Tiempo agotado/.test(e.message || '')) throw e; }
  }
  throw last;
}
function upDiag(stage, file, err){
  const detail = `Paso: ${stage}\nFoto: ${(file && file.name) || 'sin nombre'} · ${file ? fmtSize(file.size) : '?'} · ${(file && file.type) || 'tipo desconocido'}\nError: ${(err && (err.message || err.error || err.statusCode)) || err || 'desconocido'}\nConexión: ${navigator.onLine ? 'sí' : 'no'} · App: ${matchMedia('(display-mode: standalone)').matches ? 'icono pantalla inicio' : 'navegador'}`;
  modal(`<h2>No se ha podido subir la foto</h2>
    <p class="muted">No es culpa tuya. Esto es lo que ha pasado, tal cual:</p>
    <pre style="white-space:pre-wrap;background:rgba(255,255,255,.06);border:1px solid rgba(212,175,55,.5);border-radius:10px;padding:12px;font-size:13px">${esc(detail)}</pre>
    <p class="muted small">Prueba esto, en orden: 1) elige la foto otra vez; 2) si sigue igual, hazle una captura de pantalla y sube la captura; 3) si tampoco, copia el diagnóstico y mándaselo a tu coach por el chat.</p>
    <div class="grid2" style="margin-top:12px"><button class="btn light" data-x="copy">Copiar diagnóstico</button><button class="btn gold" data-x="ok">Entendido</button></div>`,
    (m, close) => { m.querySelector('[data-x=ok]').onclick = close;
      m.querySelector('[data-x=copy]').onclick = async () => { try { await navigator.clipboard.writeText(detail); toast('Diagnóstico copiado'); } catch(e){ toast('No se ha podido copiar'); } }; });
  return detail;
}
const imgTypeOf = f => /^image\//.test(f.type || '') ? f.type : /\.png$/i.test(f.name || '') ? 'image/png' : /\.webp$/i.test(f.name || '') ? 'image/webp' : /\.heic|heif$/i.test(f.name || '') ? 'image/heic' : 'image/jpeg';
async function preparePhoto(file, max = 1280, q = .8){
  if (file && file._ready) return file;
  let bytes;
  try { bytes = await upTimeout(file.arrayBuffer(), 15000, 'leyendo la foto elegida'); }
  catch(e){ e._stage = 'leyendo la foto elegida'; throw e; }
  if (!bytes || !bytes.byteLength){ const e = new Error('La foto elegida llegó vacía (0 bytes)'); e._stage = 'leyendo la foto elegida'; throw e; }
  const raw = new Blob([bytes], {type: imgTypeOf(file)}); raw.name = file.name || 'foto.jpg';
  try { return await upTimeout(compressImage(raw, max, q), 25000, 'preparando la foto'); }
  catch(e){
    // Ruta alternativa: original tal cual, sin comprimir. También cuando la
    // compresión salió negra en todas las vías: el original de la galería se ve.
    if (/image\/(jpeg|png|webp)/.test(raw.type) && raw.size <= 10 * 1024 * 1024){ raw._ready = true; raw._direct = true; return raw; }
    // Sin original aprovechable (HEIC o >10 MB): la versión negra es lo único
    // que hay; no se pierde el envío por esto.
    if (e && e._blackBlob) return e._blackBlob;
    e._stage = 'preparando la foto'; throw e;
  }
}
/* ¿El lienzo ha quedado negro entero? En algunos Xiaomi/Chrome, decodificar
   con createImageBitmap (sobre todo con imageOrientation) da un bitmap con
   tamaño correcto pero píxeles negros al dibujarlo: la foto «sube bien» y el
   coach la ve negra entera. Se muestrea una miniatura: negro puro en todo
   (<=2 en cada canal) = dibujo fallido. Una captura oscura con texto o una
   foto nocturna tienen píxeles por encima y no entran aquí; y si una foto
   fuese negra de verdad, preparePhoto sube el original, que también es negro. */
function canvasIsBlack(c){
  try {
    const t = document.createElement('canvas'); t.width = 32; t.height = 32;
    const x = t.getContext('2d'); x.drawImage(c, 0, 0, 32, 32);
    const d = x.getImageData(0, 0, 32, 32).data;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 2 || d[i+1] > 2 || d[i+2] > 2) return false;
    return true;
  } catch(e){ return false; }   // sin poder muestrear, no se bloquea la foto
}
async function compressImage(file, max = 1280, q = .8){
  if (file && file._ready) return file;   // ya preparada al elegirla (comprimida u original directo)
  // Fotos de cámara muy grandes (Xiaomi de 50-200 MP): decodificar ya reducidas
  // para no agotar la memoria del móvil al abrir la foto entera. Las capturas
  // PNG no entran aquí: se leen tal cual para que el texto siga nítido.
  const bigCam = file && file.size > 4 * 1024 * 1024 && (/^image\/(jpeg|heic|heif)$/i.test(file.type || '') || /\.(jpe?g|heic|heif)$/i.test(file.name || ''));
  // Vías de decodificación en orden. Antes se aceptaba la primera que no
  // lanzara error, aunque dibujara negro; ahora cada vía se comprueba y, si
  // sale negra, se prueba la siguiente (sin orientación EXIF y, al final,
  // con <img>, que en Chrome Android no pasa por el bitmap de la GPU).
  const tries = [
    ...(bigCam ? [{imageOrientation: 'from-image', resizeWidth: max, resizeQuality: 'high'}, {resizeWidth: max, resizeQuality: 'high'}] : []),
    {imageOrientation: 'from-image'}, undefined, 'img',
  ];
  let lastErr = null, blackBlob = null;
  for (const opt of tries){
    let src = null, url = null;
    try {
      if (opt === 'img'){
        url = URL.createObjectURL(file);
        src = await upTimeout(new Promise((res, rej) => { const img = new Image();
          img.onload = () => res(img);
          img.onerror = () => rej(new Error('No se ha podido leer la foto. Prueba con otra o hazla con la cámara.'));
          img.src = url; }), 10000, 'abriendo la foto');
      } else {
        if (typeof createImageBitmap !== 'function') continue;
        src = await upTimeout(opt ? createImageBitmap(file, opt) : createImageBitmap(file), 8000, 'abriendo la foto');
      }
      const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
      if (!W || !H) throw new Error('No se ha podido leer la foto. Prueba con otra o hazla con la cámara.');
      let k = Math.min(1, max / Math.max(W, H));
      // Capturas largas (apps de báscula): se mantiene el ancho para que el texto siga siendo legible
      if (H > 2 * W) k = Math.min(1, Math.max(k, Math.min(1170 / W, 9000 / H)));
      let blob = null, black = false;
      for (const kk of [k, k * .7, k * .45]){
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(W * kk)); c.height = Math.max(1, Math.round(H * kk));
        const ctx = c.getContext('2d');
        // Fondo blanco antes de dibujar: una imagen con transparencia (PNG)
        // pasada a JPEG sin fondo queda negra donde era transparente.
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        try { ctx.drawImage(src, 0, 0, c.width, c.height); } catch(e){ continue; }
        if (canvasIsBlack(c)){ black = true;
          blackBlob = await upTimeout(new Promise(res => c.toBlob(res, 'image/jpeg', q)), 10000, 'comprimiendo la foto').catch(() => null);
          if (blackBlob) blackBlob._ready = true;
          break; }
        blob = await upTimeout(new Promise(res => c.toBlob(res, 'image/jpeg', q)), 10000, 'comprimiendo la foto').catch(() => null);
        if (blob) break;
      }
      if (blob){ blob._ready = true; return blob; }
      lastErr = new Error(black ? 'La foto se ha preparado en negro' : 'No se ha podido preparar la foto');
    } catch(e){ lastErr = e; }
    finally {
      if (src && src.close) try { src.close(); } catch(e){}
      if (url) try { URL.revokeObjectURL(url); } catch(e){}
    }
  }
  if (blackBlob){ const e = new Error('La foto se ha preparado en negro'); e._black = true; e._blackBlob = blackBlob; throw e; }
  throw lastErr || new Error('No se ha podido leer la foto. Prueba con otra o hazla con la cámara.');
}
// Prepara la foto nada más elegirla: en Android la foto elegida puede dejar de poder leerse al cabo de unos minutos
async function pickPhoto(inp, box, max){
  const f = inp.files && inp.files[0]; if (!f) return null;
  box.classList.add('busy'); box.querySelector('small') && (box.querySelector('small').textContent = 'Preparando…');
  try {
    const blob = await preparePhoto(f, max);
    box.style.backgroundImage = `url("${URL.createObjectURL(blob)}")`; box.classList.add('has');
    return blob;
  } catch(e){
    box.classList.remove('has'); box.style.backgroundImage = '';
    upDiag(e._stage || 'preparando la foto', f, e);
    return null;
  } finally { box.classList.remove('busy'); box.querySelector('small') && (box.querySelector('small').textContent = 'Toca aquí'); inp.value = ''; }
}
/* Lee los datos de una captura de báscula de bioimpedancia a partir de las palabras del OCR (texto + caja). */
const BIA_RULES = [
  ['lean_kg', /sin\s*grasa|magra|lean|fat.?free/],
  ['subcut_fat', /subcut/],
  ['visceral_fat', /visceral/],
  ['skeletal_pct', /esque|skelet/],
  ['bone_kg', /[oóeé]sea|[oóeé]seo|bone/],
  ['metabolic_age', /edad|\bage\b/],
  ['bmr_kcal', /basal|bmr|tmb|metab[oó]lica\b(?!.*edad)/],
  ['water_pct', /agua|water|h[ií]drica/],
  ['protein_pct', /prote/],
  ['body_fat', /grasa|fat/],
  ['muscle_kg', /m[uú]sc|muscle/],
  ['bmi', /\bimc\b|\bbmi\b/],
  ['weight_kg', /\bp[eao]so\b|weight/],
];
const BIA_RANGE = {weight_kg:[25,300], bmi:[10,70], body_fat:[2,70], subcut_fat:[1,70], visceral_fat:[1,40], muscle_kg:[10,150], skeletal_pct:[15,80],
  bone_kg:[0.5,10], lean_kg:[15,200], metabolic_age:[10,110], bmr_kcal:[600,5000], water_pct:[20,85], protein_pct:[3,35]};
const BIA_PCT = ['body_fat','subcut_fat','skeletal_pct','water_pct','protein_pct'], BIA_KGU = ['weight_kg','muscle_kg','bone_kg','lean_kg'];
const BIA_BADGE = /^(promedio|excelente|bueno|buena|normal|alto|alta|bajo|baja|est[aá]ndar|por|encim\S*|debajo|del|ideal|insuficiente|excesivo|elevado|ok|genial|meta|alcanzada|saludable|[oó]ptimo|[oó]ptima)$/i;
function biaParse(words, W){
  const ws = words.map(w => ({...w, t: String(w.t || '').trim(), cx: (w.x0 + w.x1) / 2, cy: (w.y0 + w.y1) / 2, h: w.y1 - w.y0})).filter(w => w.t);
  W = W || Math.max(...ws.map(w => w.x1));
  const numRe = /^(\d{1,4}(?:[.,]\d{1,2})?)(%|kg|kcal)?$/i;
  let nums = ws.map((w, i) => { const m = w.t.replace(/[^\d.,%a-z]/gi, '').match(numRe); return m ? {...w, i, raw: m[1], v: parseFloat(m[1].replace(',', '.')), u: (m[2] || '').toLowerCase()} : null; }).filter(Boolean);
  nums.forEach(n => { const nx = ws[n.i + 1]; if (!n.u && nx && Math.abs(nx.cy - n.cy) < n.h * .6 && nx.x0 - n.x1 < 2 * n.h && /^(%|kg|1g|kcal|lb)$/i.test(nx.t)) n.u = nx.t.replace(/^1g$/i, 'kg').toLowerCase(); });
  // fuera números fantasma que se solapan con otro número más largo
  nums = nums.filter(n => !nums.some(o => o !== n && o.raw.length > n.raw.length && o.x0 < n.x1 && n.x0 < o.x1 && o.y0 < n.y1 && n.y0 < o.y1));
  const isLabel = w => /[a-záéíóúñ]{2,}/i.test(w.t) && !BIA_BADGE.test(w.t.replace(/[^\wáéíóúñ]/gi, '')) && !numRe.test(w.t);
  const labs = ws.filter(isLabel);
  const lines = arr => { const s = [...arr].sort((a, b) => a.cy - b.cy), L = [];
    s.forEach(w => { const l = L.at(-1); if (l && Math.abs(w.cy - l[0].cy) < .5 * Math.max(w.h, l[0].h)) l.push(w); else L.push([w]); });
    return L.flatMap(l => l.sort((a, b) => a.x0 - b.x0)); };
  const fix = (k, n) => {
    let v = n.v; const [lo, hi] = BIA_RANGE[k];
    if (k === 'weight_kg' && n.u === 'lb') v = Math.round(v * 0.4536 * 100) / 100;
    // decimal perdido por el OCR: 373% -> 37,3
    if ((v < lo || v > hi) && /^\d{3,4}$/.test(n.raw)) for (const d of [10, 100]) { const x = v / d; if (x >= lo && x <= hi){ v = Math.round(x * 100) / 100; break; } }
    return v >= lo && v <= hi ? v : null;
  };
  const out = {}, score = {};
  // si un número no da un dato válido (basura del OCR), se quita y sus etiquetas pasan al siguiente más cercano
  for (let pass = 0; pass < 3; pass++){
    const bad = [];
    // Cada palabra de etiqueta va al número más cercano: a su derecha en la misma fila (lista, etiquetas de 1-2 líneas)
    // o justo debajo en la misma columna (tarjetas)
    const lab4 = new Map(nums.map(n => [n, []]));
    labs.forEach(w => {
      let best = null, bd = Infinity;
      nums.forEach(n => {
        let d = Infinity;
        if (w.x1 < n.x0 && Math.abs(w.cy - n.cy) < 2.2 * n.h) d = Math.abs(w.cy - n.cy);
        if (w.y1 <= n.y0 + 4 && w.y0 >= n.y0 - 4.6 * n.h && Math.abs(w.cx - n.cx) < 0.16 * W) d = Math.min(d, n.cy - w.cy);
        if (d < bd){ bd = d; best = n; }
      });
      if (best) lab4.get(best).push(w);
    });
    for (const n of nums){
      const lab = lines(lab4.get(n)); if (!lab.length) continue;
      const text = lab.map(w => w.t).join(' ').toLowerCase().replace(/\.{2,}|…/g, ' ');
      const rule = BIA_RULES.find(([, re]) => re.test(text)); if (!rule){ bad.push(n); continue; }
      const k = rule[0];
      if (BIA_PCT.includes(k) && n.u === 'kg') continue;
      if (BIA_KGU.includes(k) && n.u === '%') continue;
      if (k === 'visceral_fat' && n.u) continue;
      const v = fix(k, n); if (v == null){ bad.push(n); continue; }
      // preferimos el dato con su unidad correcta y la etiqueta más cerca
      const want = BIA_PCT.includes(k) ? '%' : BIA_KGU.includes(k) ? 'kg' : k === 'bmr_kcal' ? 'kcal' : '';
      const sc = (want && n.u === want ? 100 : 0) - Math.min(...lab.map(w => Math.abs(w.cy - n.cy))) / n.h;
      if (out[k] == null || sc > score[k]){ out[k] = v; score[k] = sc; }
    }
    if (!bad.length) break;
    nums = nums.filter(n => !bad.includes(n));
  }
  return out;
}
// Etiquetas de todos los datos de la báscula (para enseñarlos al leer una captura)
const BIA_ALL = [['weight_kg','Peso','kg'],['body_fat','Grasa','%'],['visceral_fat','Grasa visceral',''],['muscle_kg','Masa muscular','kg'], ...BIA_X.map(([k, l, u]) => [k, l, u])];
let _tess = null;
function loadTesseract(){
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return _tess || (_tess = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    sc.onload = () => res(window.Tesseract); sc.onerror = () => { _tess = null; rej(new Error('No se ha podido cargar el lector de capturas. Revisa la conexión.')); }; document.head.appendChild(sc); }));
}
/* Lee una captura de la app de la báscula y devuelve los datos encontrados: {weight_kg: 83.55, body_fat: 15.8, ...} */
async function biaFromImage(blob){
  const T = await loadTesseract();
  const w = await T.createWorker('spa');
  try {
    // Las capturas pequeñas o muy largas se leen mal: se amplían hasta unos 1200 px de ancho antes de leerlas
    const bmp = await createImageBitmap(blob); let k = Math.min(3, Math.max(1, 1200 / bmp.width)); if (bmp.height * k > 16000) k = Math.max(1, 16000 / bmp.height);
    let img = blob, W = bmp.width;
    if (k > 1.05){ const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
      img = await new Promise(r => c.toBlob(r, 'image/png')) || blob; W = c.width; }
    bmp.close && bmp.close();
    const {data} = await w.recognize(img, {}, {blocks: true});
    const words = []; (data.blocks || []).forEach(b => b.paragraphs.forEach(p => p.lines.forEach(l => l.words.forEach(x => words.push({t: x.text, x0: x.bbox.x0, y0: x.bbox.y0, x1: x.bbox.x1, y1: x.bbox.y1})))));
    return biaParse(words, W);
  } finally { w.terminate(); }
}
const biaSummary = vals => BIA_ALL.filter(([k]) => vals[k] != null).map(([k, l, u]) => `${l} ${fmtNum(vals[k])}${u ? ' ' + u : ''}`).join(' · ');
/* Coach: añadir una captura de bioimpedancia al registro del cliente */
function biaModal(cid, preBlob = null, preDate = null){
  let blob = null, vals = {};
  // Panel lateral izquierdo en ordenador: el chat (a la derecha) y la captura del cliente quedan visibles mientras se escribe
  modal(`<div class="row between" style="align-items:flex-start"><h2 style="margin:0">Captura de bioimpedancia</h2><button class="mini" data-x="x" aria-label="Cerrar">${icon('x')}</button></div><p class="small muted">Sube la captura de la app de la báscula. Leo los datos y los añado a las medidas de ese día.</p>
    <label class="f" style="margin:10px 0">Fecha<input class="in" type="date" id="biaDate" value="${preDate || today()}"></label>
    <label class="upl" style="display:block${preBlob ? ';pointer-events:none' : ''}"><input type="file" accept="image/*,.heic,.heif" id="biaFile" hidden><span class="upl-box" data-prev="bia" style="aspect-ratio:auto;min-height:120px">${icon('camera')}<b>Elegir captura</b><small>Toca aquí</small></span></label>
    <div id="biaVals" class="stack" style="margin-top:12px"></div>
    <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn gold" data-x="ok" disabled>Guardar</button></div>`, (m, close) => {
    const box = m.querySelector('#biaVals'), ok = m.querySelector('[data-x=ok]');
    const draw = () => { box.innerHTML = `<div class="small muted">${Object.keys(vals).length ? `He leído ${Object.keys(vals).length} datos. Revísalos antes de guardar:` : 'No he encontrado datos. Escríbelos a mano:'}</div>
      <div class="grid2">${BIA_ALL.map(([k, l, u]) => `<label class="f">${l}${u ? ` (${u})` : ''}<input class="in" inputmode="decimal" data-bk="${k}" value="${vals[k] != null ? esc(String(vals[k]).replace('.', ',')) : ''}"></label>`).join('')}</div>`; ok.disabled = false; };
    m.querySelector('#biaFile').onchange = async e => {
      const inp = e.target, orig = inp.files && inp.files[0]; blob = await pickPhoto(inp, m.querySelector('[data-prev=bia]'), 2000); if (!blob) return;
      box.innerHTML = '<div class="small muted">Leyendo la captura… (la primera vez tarda unos segundos)</div>';
      try { vals = await biaFromImage(orig || blob).catch(() => biaFromImage(blob)); } catch(err){ vals = {}; toast(err.message || 'No he podido leer la captura', 5000); }
      draw();
    };
    m.querySelector('[data-x=no]').onclick = close;
    m.querySelector('[data-x=x]').onclick = close;
    if (preBlob){ const pb = m.querySelector('[data-prev=bia]'); pb.style.backgroundImage = `url("${URL.createObjectURL(preBlob)}")`; pb.classList.add('has');
      box.innerHTML = '<div class="small muted">Leyendo la captura… (la primera vez tarda unos segundos)</div>';
      biaFromImage(preBlob).then(v => { vals = v; }).catch(err => { vals = {}; toast(err.message || 'No he podido leer la captura', 5000); }).then(draw); }
    ok.onclick = async () => {
      m.querySelectorAll('[data-bk]').forEach(i => { const v = num(i.value); if (v == null) delete vals[i.dataset.bk]; else vals[i.dataset.bk] = v; });
      if (!Object.keys(vals).length) return toast('No hay datos que guardar');
      ok.disabled = true; ok.textContent = 'Guardando…'; const date = m.querySelector('#biaDate').value || today();
      try {
        const mets = await api.metrics(cid).catch(() => []), same = mets.find(x => x.date === date);
        await api.saveMetric({...(same || {id: uid(), client_id: cid, date}), ...vals});
        if (blob) await api.sendScaleCapture(cid, S.me.id, blob).catch(() => toast('Datos guardados, pero la captura no se ha podido subir al chat'));
        close(); toast(same ? 'Datos añadidos a las medidas de ese día' : 'Medidas guardadas'); render();
      } catch(err){ ok.disabled = false; ok.textContent = 'Guardar'; toast(isNetErr(err) ? 'Sin conexión. Inténtalo con internet.' : `No se ha podido guardar: ${err.message || 'error'}`, 6000); }
    };
  }, {cls: 'side', esc: true});
}
/* ---------- Foto de perfil ---------- */
const AV = {};                                   // ruta -> {u: enlace firmado, exp}
async function avLoad(list){
  const need = [...new Set((list || []).map(p => p && p.avatar_path).filter(x => x && !(AV[x] && AV[x].exp > Date.now())))];
  if (!need.length) return;
  const m = await api.fileUrls(need).catch(() => ({}));
  Object.entries(m).forEach(([k, u]) => { AV[k] = {u, exp: Date.now() + 50 * 60e3}; });
}
const avatarHTML = (p, cls = '') => { const u = p && p.avatar_path && AV[p.avatar_path]?.u;
  return u ? `<div class="avatar avph ${cls}"><img src="${esc(u)}" alt="" loading="lazy"></div>` : `<div class="avatar ${cls}">${esc(initials(p?.full_name))}</div>`; };
function photosHTML(photos, urls){
  const btn = `<button class="btn light block" data-act="photoNew">${icon('camera')} Subir fotos</button>`;
  if (!photos.length) return `<div class="sec-title">Fotos de progreso</div>${empty('Sin fotos todavía', 'Fotos de frente, espalda y perfil cada 2 a 4 semanas, con la misma luz y la misma ropa.', btn)}`;
  const dates = [...new Set(photos.map(p => p.date))].sort();
  const poses = ['frente','espalda','perfil','otra'].filter(p => new Set(photos.filter(x => x.pose === p).map(x => x.date)).size >= 2);
  const pose = poses.includes(S.p.cmpPose) ? S.p.cmpPose : poses[0];
  const pd = dates.filter(d => photos.some(x => x.pose === pose && x.date === d));
  const A = pd.includes(S.p.cmpA) ? S.p.cmpA : pd[0], B = pd.includes(S.p.cmpB) ? S.p.cmpB : pd[pd.length - 1];
  const long = d => fmtDate(d, {day:'numeric', month:'short', year:'numeric'});
  const fig = d => { const p = photos.find(x => x.pose === pose && x.date === d); return `<figure>${p && urls[p.path] ? `<img src="${esc(urls[p.path])}" alt="">` : '<div class="noimg"></div>'}<figcaption>${esc(long(d))}</figcaption></figure>`; };
  const sel = (k, v) => `<select class="in" data-cmp="${k}">${pd.map(d => `<option value="${d}" ${d === v ? 'selected' : ''}>${esc(long(d))}</option>`).join('')}</select>`;
  return `<div class="sec-title">Fotos de progreso</div>
    ${poses.length ? `<div class="card stack"><b>Antes y después</b>
      <div class="seg">${poses.map(p => `<button class="${p === pose ? 'on' : ''}" data-act="cmpPose" data-v="${p}">${cap(p)}</button>`).join('')}</div>
      <div class="grid2">${sel('cmpA', A)}${sel('cmpB', B)}</div><div class="cmp">${fig(A)}${fig(B)}</div></div>` : ''}
    ${dates.slice().reverse().map(d => `<div class="pdate">${esc(fmtDate(d, {weekday:'short', day:'numeric', month:'short', year:'numeric'}))}</div>
      <div class="pgrid">${photos.filter(p => p.date === d).map(p => `<button class="ph" data-act="photoView" data-id="${esc(p.id)}">${urls[p.path] ? `<img src="${esc(urls[p.path])}" loading="lazy" alt="">` : ''}<span>${esc(cap(p.pose))}</span></button>`).join('')}</div>`).join('')}
    <div style="margin-top:10px">${btn}</div>`;
}
function photoModal(cid){
  const POS = ['frente','espalda','perfil'], chosen = {};
  modal(`<h2>Fotos de progreso</h2><p class="small muted">Misma luz, misma ropa y a la misma hora. Mejor por la mañana y en ayunas.</p>
    <label class="f" style="margin:10px 0">Fecha<input class="in" type="date" id="phDate" value="${today()}"></label>
    <div class="grid3">${POS.map(p => `<label class="upl"><input type="file" accept="image/*,.heic,.heif" data-pose="${p}" hidden><span class="upl-box" data-prev="${p}">${icon('camera')}<b>${cap(p)}</b><small>Toca aquí</small></span></label>`).join('')}</div>
    <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn gold" data-x="ok">Guardar</button></div>`, (m, close) => {
    m.querySelectorAll('input[type=file]').forEach(inp => inp.onchange = async () => {
      const blob = await pickPhoto(inp, m.querySelector(`[data-prev="${inp.dataset.pose}"]`));
      if (blob) chosen[inp.dataset.pose] = blob;
    });
    m.querySelector('[data-x=no]').onclick = close;
    const ok = m.querySelector('[data-x=ok]');
    ok.onclick = async () => {
      const list = Object.entries(chosen); if (!list.length) return toast('Elige al menos una foto');
      ok.disabled = true; const date = m.querySelector('#phDate').value || today();
      try {
        let i = 0;
        for (const [pose, f] of list){ ok.textContent = `Subiendo ${++i} de ${list.length}`; const blob = await compressImage(f); await api.uploadPhoto({id: uid(), client_id: cid, date, pose}, blob); }
        close(); toast('Fotos guardadas'); render();
      } catch(e){ ok.disabled = false; ok.textContent = 'Guardar'; toast(isNetErr(e) ? 'Sin conexión. Las fotos necesitan internet.' : `No se han podido subir las fotos: ${e.message || 'error desconocido'}`, 6000); }
    };
  });
}
function docsHTML(docs, urls, kind, asCoach){
  const list = docs.filter(d => d.kind === kind);
  if (!asCoach && !list.length) return '';
  const tp = kind === 'tapering';
  return `<div class="sec-title">${tp ? '🏁 TAPERING' : kind === 'entreno' ? 'Documentos de entreno' : 'Documentos de alimentación'}</div>
    ${tp && asCoach ? '<p class="small muted" style="margin:-4px 2px 8px">Plan para la semana de tapering antes de la competición. Tu cliente lo ve en Entreno y en Alimentación.</p>' : ''}
    <div class="list">${list.map(d => `<div class="card item"><span class="mini">${icon('file')}</span>
      <div class="grow"><b>${esc(d.name)}</b><div class="small muted">PDF${d.size_bytes ? `, ${fmtSize(d.size_bytes)}` : ''}, ${relDate((d.created_at || '').slice(0,10))}</div></div>
      ${urls[d.path] ? `<a class="btn sm light" href="${esc(urls[d.path])}" target="_blank" rel="noopener">Abrir</a>` : ''}
      ${asCoach && !tp ? `<button class="btn sm" data-act="${kind === 'entreno' ? 'planFromDoc' : 'nutFromDoc'}" data-id="${esc(d.id)}">Crear plan</button>` : ''}
      ${asCoach ? `<button class="mini bad" data-act="docDel" data-id="${esc(d.id)}" aria-label="Borrar">${icon('trash')}</button>` : ''}</div>`).join('')
      || `<p class="small muted" style="margin:0 2px">Todavía no has subido ningún PDF${tp ? ' de TAPERING' : ''}. Tu cliente lo verá aquí y en su app.</p>`}</div>
    ${asCoach ? `<label class="btn light block" style="margin-top:8px">${icon('upload')} ${tp ? 'Subir PDF de TAPERING' : 'Subir PDF'}<input type="file" accept="application/pdf,.pdf" hidden data-docup="${kind}"></label>` : ''}`;
}
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.matches && t.matches('[data-cmp]')){ S.p[t.dataset.cmp] = t.value; render(); }
  if (t.matches && t.matches('[data-nuttplpdf]')){
    const f = t.files[0]; t.value = ''; if (!f) return;
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) return toast('Solo se pueden subir archivos PDF');
    if (f.size > 15 * 1024 * 1024) return toast('El PDF pesa más de 15 MB');
    toast('Leyendo el PDF', 15000);
    try { const d = await dietFromPdf(new Uint8Array(await f.arrayBuffer()), f.name);
      if (!d.nOpt) return toast('No he encontrado comidas con opciones en este PDF. Puedes crear la plantilla a mano.', 5000);
      toast(`He leído ${d.nMeals} ${d.nMeals === 1 ? 'comida' : 'comidas'} y ${d.nOpt} opciones. Revísalo y guarda la plantilla.`, 4000);
      go('nutEdit', {tpl: true, imported: d, src: f.name}); }
    catch(err){ toast(pdfErrMsg(err), 7000); }
    return;
  }
  if (t.matches && t.matches('[data-tplpdf]')){
    const f = t.files[0]; t.value = ''; if (!f) return;
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) return toast('Solo se pueden subir archivos PDF');
    if (f.size > 15 * 1024 * 1024) return toast('El PDF pesa más de 15 MB');
    toast('Leyendo el PDF', 15000);
    try { const imp = await planFromPdf(new Uint8Array(await f.arrayBuffer()), f.name);
      if (!imp.nEx) return toast('No he encontrado ejercicios con series en este PDF. Puedes crear la plantilla a mano.', 5000);
      toast(`He leído ${imp.nDays} ${imp.nDays === 1 ? 'día' : 'días'} y ${imp.nEx} ejercicios. Revísalo y guarda la plantilla.`, 4000);
      go('planEdit', {tpl: true, imported: imp, src: f.name}); }
    catch(err){ toast(pdfErrMsg(err), 7000); }
    return;
  }
  if (t.matches && t.matches('[data-docup]')){
    const f = t.files[0]; t.value = ''; if (!f) return;
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) return toast('Solo se pueden subir archivos PDF');
    if (f.size > 15 * 1024 * 1024) return toast('El PDF pesa más de 15 MB');
    toast('Subiendo PDF', 15000);
    const cid = S.p.id, kind = t.dataset.docup;
    const fromPdf = kind === 'entreno' || kind === 'alimentacion';
    try { const nm = f.name.replace(/\.pdf$/i, ''); await api.uploadDoc({id: uid(), client_id: cid, name: nm, kind}, f); toast('PDF subido. Tu cliente ya lo puede ver.'); render();
      planNotice(cid, 'doc', kind === 'tapering' ? 'Tienes tu plan de TAPERING' : 'Tienes un archivo nuevo', `${firstName(CFG.COACH_NAME) || 'Tu coach'} te ha subido "${nm}".`, kind === 'alimentacion' ? 'food' : 'train'); }
    catch(err){ return toast(isNetErr(err) ? 'Sin conexión. Inténtalo de nuevo.' : err.message); }
    if (fromPdf){
      toast('Leyendo el PDF para crear el plan', 15000);
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        if (kind === 'entreno') await offerImport(await planFromPdf(data, f.name), cid, f.name);
        else await offerDietImport(await dietFromPdf(data, f.name), cid, f.name);
      } catch(err){ console.warn('No se ha podido leer el PDF', err); toast('PDF subido, pero no he podido crear el plan desde él. ' + pdfErrMsg(err), 7000); }
    }
  }
});

/* =====================================================================
   Pagos
   ===================================================================== */
const PERIODS = [['month','Mensual','al mes',1],['quarter','Trimestral','cada 3 meses',3],['semester','Semestral','cada 6 meses',6],['year','Anual','al año',12],['once','Pago único','pago único',0]];
const periodOf = k => PERIODS.find(p => p[0] === k) || PERIODS[0];
const eur = c => c == null ? '-' : (c / 100).toLocaleString('es-ES', {style:'currency', currency:'EUR', minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2});
const euInput = c => c % 100 ? (c / 100).toFixed(2).replace('.', ',') : String(c / 100);
const priceBase = b => `${eur(b.amount_cents)}${b.period === 'once' ? '' : ' ' + periodOf(b.period)[2]}`;
/* ---------- Pago fraccionado en 2 o 3 plazos ----------
   Ajustes: pay_split = {clientId: {n: 2 | 3, start: 'AAAA-MM-DD'}}. El precio del plan es el total; cada plazo vence un mes después del anterior.
   Los plazos pagados son los pagos apuntados desde la fecha del primer plazo. */
const splitAll = () => { try { return JSON.parse((S.settings || {}).pay_split || '{}') || {}; } catch(e){ return {}; } };
const splitOf = cid => { const x = splitAll()[cid]; return x && [2, 3].includes(+x.n) && x.start ? {n: +x.n, start: x.start} : null; };
const addMonths = (d, m) => { const x = new Date(d + 'T12:00:00'); const day = x.getDate(); x.setDate(1); x.setMonth(x.getMonth() + m); x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return x.toLocaleDateString('sv-SE'); };
function planSplit(b, pays){
  const sp = b && splitOf(b.client_id); if (!sp || !b.amount_cents) return null;
  const base = Math.floor(b.amount_cents / sp.n / 100) * 100 || Math.floor(b.amount_cents / sp.n);
  const amounts = Array.from({length: sp.n}, (_, i) => i === sp.n - 1 ? b.amount_cents - base * (sp.n - 1) : base);
  const dues = amounts.map((_, i) => addMonths(sp.start, i));
  const paid = pays ? Math.min(sp.n, pays.filter(p => p.status === 'paid' && (p.paid_at || '').slice(0, 10) >= sp.start).length) : null;
  const months = Math.max(periodOf(b.period)[3] || 0, sp.n);
  return {n: sp.n, start: sp.start, amounts, dues, paid, next: paid == null || paid >= sp.n ? null : paid, end: addMonths(sp.start, months)};
}
const splitTxt = b => { const sp = planSplit(b); if (!sp) return ''; const eq = sp.amounts.every(a => a === sp.amounts[0]);
  return eq ? `en ${sp.n} plazos de ${eur(sp.amounts[0])}` : `en ${sp.n} plazos (${sp.amounts.map(eur).join(' + ')})`; };
const priceTxt = b => planSplit(b) ? `${priceBase(b)}, ${splitTxt(b)}` : priceBase(b);
// Lista de plazos con su estado
function splitListHTML(sp){
  return `<div class="plz">${sp.amounts.map((a, i) => { const ok = sp.paid != null && i < sp.paid, late = !ok && sp.dues[i] < today();
    return `<div class="row between plz-r"><span>Plazo ${i + 1} de ${sp.n} · ${esc(fmtDate(sp.dues[i], {day: 'numeric', month: 'short'}))}</span><span><b>${eur(a)}</b> <span class="badge ${ok ? 'ok' : late ? 'bad' : ''}">${ok ? 'Pagado' : late ? 'Pendiente' : sp.paid === i ? 'Siguiente' : 'Más adelante'}</span></span></div>`; }).join('')}</div>`;
}
/* ---------- Pago por transferencia ---------- */
const ibanClean = v => String(v || '').replace(/\s+/g, '').toUpperCase();
const ibanFmt = v => ibanClean(v).replace(/(.{4})/g, '$1 ').trim();
function ibanOk(v){
  const x = ibanClean(v); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(x)) return false;
  let m = 0; for (const ch of (x.slice(4) + x.slice(0, 4)).replace(/[A-Z]/g, c => c.charCodeAt(0) - 55)) m = (m * 10 + +ch) % 97;
  return m === 1;
}
const payCfg = () => { const st = S.settings || {}; return {mode: st.pay_mode === 'transfer' ? 'transfer' : 'card', holder: st.pay_holder || '', iban: st.pay_iban || '', concept: st.pay_concept || '{nombre} - cuota'}; };
async function refreshSettings(){ S.settings = await api.settings().catch(() => S.settings || {}); return S.settings; }
function transferHTML(b, name, sp){
  const pc = payCfg();
  if (!pc.iban) return `<p class="small" style="margin:0">Escribe a ${esc(firstName(CFG.COACH_NAME) || 'tu coach')} por Mensajes y te dirá cómo pagar.</p>`;
  return `<div class="xfer">
    <div><small>Titular</small><b>${esc(pc.holder || CFG.COACH_NAME)}</b></div>
    <div class="row between" style="gap:10px"><div class="grow"><small>IBAN</small><b class="iban">${esc(ibanFmt(pc.iban))}</b></div><button class="btn sm" data-act="copyIban">${icon('copy')} Copiar</button></div>
    <div class="grid2"><div><small>Importe${sp && sp.next != null ? ` (plazo ${sp.next + 1} de ${sp.n})` : ''}</small><b>${esc(eur(sp && sp.next != null ? sp.amounts[sp.next] : b.amount_cents))}</b></div><div><small>Concepto</small><b>${esc(String(pc.concept).replace(/\{nombre\}/gi, name || '') + (sp && sp.next != null ? ` - plazo ${sp.next + 1}/${sp.n}` : ''))}</b></div></div>
  </div>
  <p class="tiny muted" style="margin:8px 0 0">Cuando ${esc(firstName(CFG.COACH_NAME) || 'tu coach')} reciba la transferencia, la marcará como pagada y aquí saldrá al día.</p>`;
}
function payState(b){
  if (!b || !b.amount_cents) return {k:'none', short:'Sin plan', cls:'', label:'Sin plan de pago'};
  const end = b.current_period_end ? fmtDate(b.current_period_end.slice(0,10), {day:'numeric', month:'long'}) : '';
  if (b.manual_until && b.manual_until >= today()) return {k:'ok', short:'Al día', cls:'ok', label:`Pagado hasta el ${fmtDate(b.manual_until, {day:'numeric', month:'long'})}`};
  if (['active','trialing'].includes(b.status)) return {k:'ok', short:'Al día', cls:'ok', label: b.cancel_at_period_end ? `Al día. Se cancela el ${end}` : `Al día${end ? `. Próximo cobro el ${end}` : ''}`};
  if (b.status === 'paid_once') return {k:'ok', short:'Pagado', cls:'ok', label:'Pagado'};
  if (['past_due','unpaid','incomplete'].includes(b.status)) return {k:'late', short:'Pago fallido', cls:'bad', label:'El último cobro ha fallado'};
  if (b.status === 'canceled') return {k:'canceled', short:'Cancelado', cls:'warn', label:'Suscripción cancelada'};
  if (b.manual_until) return {k:'pending', short:'Toca pagar', cls:'gold', label:`Pagado hasta el ${fmtDate(b.manual_until, {day:'numeric', month:'long'})}. ${splitOf(b.client_id) ? 'Toca el siguiente plazo' : 'Toca renovar'}`};
  return {k:'pending', short:'Sin pagar', cls:'gold', label:'Pendiente del primer pago'};
}
/* Pastilla «Toca pagar» arriba del inicio/perfil del cliente, solo con plazo
   vencido de verdad: pagado hasta (manual_until) ya pasado o cobro fallido.
   Al día, sin plan o primer pago sin fecha: no sale. El fin de bloque solo
   no basta, porque puede estar pagado. Bombita animada suave, amable. */
/* Regla estricta de pago: vencido de verdad = pagado hasta (manual_until) ya
   pasado sin suscripción activa/pagada, o cobro fallido (past_due/unpaid).
   Sin plan de pago configurado, al día, primer pago sin fecha o fin de bloque
   solo: NO bloquea (sin falsos positivos). Mismo criterio que la pastilla. */
function payOverdue(b){
  if (!b || !b.amount_cents) return false;
  return !!((b.manual_until && b.manual_until < today() && !['active','trialing','paid_once'].includes(b.status))
    || ['past_due','unpaid'].includes(b.status));
}
/* Plan bloqueado por pago vencido: puede entrar en la app, pero no ver su
   entreno/dieta ni sus PDFs. Chat y cómo pagar quedan abiertos. */
function payLockHTML(b, what){
  const late = ['past_due','unpaid'].includes(b?.status);
  const payBtn = late && b.stripe_customer_id
    ? `<button class="btn gold block" data-act="payPortal">${icon('card')} Actualizar tarjeta y pagar</button>`
    : payCfg().mode === 'transfer'
      ? `<button class="btn gold block" data-act="payTransfer">${icon('card')} Cómo pagar</button>`
      : `<button class="btn gold block" data-act="payNow">${icon('card')} Pagar ahora</button>`;
  return `<div class="card paycard bad paylock" role="alert" style="margin-top:12px;text-align:center;padding:26px 20px">
    <div style="font-size:40px;line-height:1" aria-hidden="true">🔒</div>
    <h2 style="margin:12px 0 8px">Tu ${esc(what)} está bloqueado</h2>
    <p class="small" style="margin:0 0 6px;font-size:15px;line-height:1.5">Hasta que no te pongas al día con el pago no tendrás acceso a tu ${esc(what)}.</p>
    <p class="small muted" style="margin:0 0 16px">${late ? 'El último cobro ha fallado.' : `Tu pago venció el ${esc(fmtDate(b.manual_until, {day:'numeric', month:'long'}))}.`} En cuanto conste el pago, se desbloquea solo.</p>
    <div class="stack">${payBtn}
    <button class="btn light block" data-act="tab" data-v="chat">${icon('chat')} Escribir a ${esc(firstName(CFG.COACH_NAME) || 'tu coach')}</button></div>
  </div>`;
}
function payDuePill(b, act){
  if (!payOverdue(b)) return '';
  return `<button class="pay-pill" data-act="${act || 'tab'}" ${act ? '' : 'data-v="profile"'} aria-label="Toca pagar, ver cómo pagar"><span class="pay-bomb" aria-hidden="true">💣</span> Toca pagar</button>`;
}
function payBanner(b){
  const ps = payState(b);
  if ((ps.k === 'pending' || ps.k === 'canceled') && payCfg().mode === 'transfer') return `<div class="card paycard" style="margin:10px 0 4px"><div class="row between"><div><div class="small muted">Tu plan</div><b>${esc(b.plan_name)}</b><div class="small">${esc(priceTxt(b))}. Pago por transferencia</div></div>
    <button class="btn gold" data-act="payTransfer">${icon('card')} Cómo pagar</button></div></div>`;
  if (ps.k === 'pending' || ps.k === 'canceled') return `<div class="card paycard" style="margin:10px 0 4px"><div class="row between"><div><div class="small muted">Tu plan</div><b>${esc(b.plan_name)}</b><div class="small">${esc(priceTxt(b))}</div></div>
    <button class="btn gold" data-act="payNow">${icon('card')} Pagar</button></div></div>`;
  if (ps.k === 'late') return `<div class="card paycard bad" style="margin:10px 0 4px"><b>No se ha podido cobrar tu cuota</b><p class="small" style="margin:4px 0 10px">Revisa tu tarjeta para seguir con tu plan sin cortes.</p>
    <button class="btn block" data-act="payPortal">${icon('card')} Actualizar tarjeta</button></div>`;
  return '';
}
function paymentsTable(pays, asCoach){
  if (!pays.length) return '<p class="small muted" style="margin:4px 2px">Todavía no hay pagos registrados.</p>';
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Fecha</th><th>Concepto</th><th>Importe</th><th></th></tr></thead><tbody>
    ${pays.map(p => `<tr><td>${esc(fmtDate((p.paid_at || '').slice(0,10), {day:'numeric', month:'short', year:'2-digit'}))}</td>
      <td>${esc(p.description || (p.method === 'manual' ? 'Pago a mano' : 'Pago con tarjeta'))}${p.status === 'failed' ? ' <span class="badge bad">Fallido</span>' : ''}</td>
      <td><b>${eur(p.amount_cents)}</b></td>
      <td style="white-space:nowrap">${p.invoice_url ? `<a href="${esc(p.invoice_url)}" target="_blank" rel="noopener">Recibo</a>` : ''}${asCoach && p.method === 'manual' ? `<button class="mini bad" data-act="delPayment" data-id="${esc(p.id)}" aria-label="Borrar">${icon('trash')}</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
}
function clientPayHTML(b, pays){
  if (!b || !b.amount_cents) return '';
  const ps = payState(b), sp = planSplit(b, pays);
  return `<div class="sec-title">Mi plan</div>
    <div class="card paycard ${ps.k === 'late' ? 'bad' : ''}">
      <div class="row between"><div><b style="font-size:17px">${esc(b.plan_name)}</b><div class="small">${esc(priceTxt(b))}</div></div><span class="badge ${ps.cls}">${esc(ps.short)}</span></div>
      <p class="small muted" style="margin:8px 0 12px">${esc(ps.label)}.</p>
      ${sp ? splitListHTML(sp) : ''}
      ${payCfg().mode === 'transfer' ? (['pending','canceled'].includes(ps.k) ? `<div class="small" style="font-weight:700;margin:0 0 8px">Paga por transferencia con estos datos:</div>${transferHTML(b, S.me.full_name, sp)}` : `<button class="btn light block" data-act="payTransfer">Ver datos para la transferencia</button>`) : ''}
      <div class="stack">
        ${['pending','canceled'].includes(ps.k) && payCfg().mode !== 'transfer' ? `<button class="btn gold block" data-act="payNow">${icon('card')} Pagar ahora</button>` : ''}
        ${b.stripe_customer_id ? `<button class="btn light block" data-act="payPortal">${icon('card')} ${ps.k === 'late' ? 'Actualizar tarjeta' : 'Gestionar pago y recibos'}</button>` : ''}
      </div>
    </div>
    <div class="sec-title">Mis pagos</div>${paymentsTable(pays.slice(0, 12), false)}`;
}
function coachPayHTML(c, b, pays){
  const ps = payState(b), bb = b || {plan_name:'', amount_cents:null, period:'month'};
  const hasSub = !!(b && b.period !== 'once' && (b.stripe_subscription_id || b.stripe_customer_id) && ['active','trialing','past_due','unpaid'].includes(b.status));
  const stripeUrl = b && b.stripe_customer_id && !String(b.stripe_customer_id).startsWith('cus_demo') ? `https://dashboard.stripe.com/${CFG.STRIPE_MODE === 'live' ? '' : 'test/'}customers/${encodeURIComponent(b.stripe_customer_id)}` : '';
  const sp = planSplit(b, pays), spc = b && splitOf(c.id);
  const def = new Date(); def.setMonth(def.getMonth() + (periodOf(bb.period)[3] || 1)); let defUntil = def.toLocaleDateString('sv-SE');
  let defAmt = bb.amount_cents, defDesc = payCfg().mode === 'transfer' ? 'Transferencia' : 'Pago a mano';
  if (sp && sp.next != null){ defAmt = sp.amounts[sp.next]; defDesc = `Plazo ${sp.next + 1} de ${sp.n}`; defUntil = sp.next + 1 < sp.n ? sp.dues[sp.next + 1] : sp.end; }
  return `
    <div class="card paycard ${ps.k === 'late' ? 'bad' : ''}">
      <div class="row between"><div><div class="small muted">Estado del pago</div><b style="font-size:18px">${esc(ps.label)}</b></div><span class="badge ${ps.cls}">${esc(ps.short)}</span></div>
      ${b && b.last_payment_at ? `<div class="small muted" style="margin-top:6px">Último pago: ${relDate(b.last_payment_at.slice(0,10))}</div>` : ''}
      ${sp ? `<div style="margin-top:10px"><div class="small" style="font-weight:700;margin-bottom:4px">${sp.paid >= sp.n ? `Plazos pagados (${sp.n} de ${sp.n})` : `Pagados ${sp.paid} de ${sp.n} plazos`}</div>${splitListHTML(sp)}</div>` : ''}
      ${stripeUrl ? `<a class="btn sm light" style="margin-top:10px" href="${esc(stripeUrl)}" target="_blank" rel="noopener">${icon('ext')} Ver en Stripe</a>` : ''}
    </div>
    <div class="sec-title">Plan de pago</div>
    <form class="card stack" id="fBill">
      <label class="f">Nombre del plan (lo verá el cliente)<input class="in" name="plan_name" value="${esc(bb.plan_name)}" placeholder="Por ejemplo: Entreno + alimentación" required></label>
      <div class="grid2">
        <label class="f">Precio (€, IVA incluido)<input class="in" name="amount" inputmode="decimal" value="${bb.amount_cents != null ? esc(euInput(bb.amount_cents)) : ''}" placeholder="60" required></label>
        <label class="f">Cada cuánto<select class="in" name="period">${PERIODS.map(p => `<option value="${p[0]}" ${bb.period === p[0] ? 'selected' : ''}>${p[1]}</option>`).join('')}</select></label>
      </div>
      <div class="grid2">
        <label class="f">Cómo lo paga<select class="in" name="split">${[[1, 'Pago único'], [2, 'En 2 plazos'], [3, 'En 3 plazos']].map(([n, l]) => `<option value="${n}" ${(spc ? spc.n : 1) === n ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="f">Primer plazo<input class="in" name="split_start" type="date" value="${esc(spc ? spc.start : today())}"></label>
      </div>
      <p class="tiny muted" style="margin:-4px 0 0">El precio es el total del plan. En plazos, se divide en partes iguales y cada plazo vence un mes después del anterior.${payCfg().mode === 'card' ? ' Los plazos se pagan por transferencia o a mano: el botón de tarjeta cobra el total.' : ''}</p>
      ${hasSub ? '<p class="small info" style="margin:0">Este cliente ya tiene una suscripción en marcha. Si cambias el precio, se aplicará cuando vuelva a suscribirse. Para cambiarlo ya, cancélala desde Stripe y pídele que pague de nuevo.</p>' : ''}
      <button class="btn block" type="submit">${icon('check')} Guardar plan de pago</button>
      ${b && b.amount_cents ? `<button class="btn danger block" type="button" data-act="removePlan" data-sub="${hasSub ? 1 : 0}">${icon('trash')} Quitar plan</button>` : ''}
      ${!b || !b.amount_cents ? `<p class="small muted" style="margin:0">${payCfg().mode === 'transfer' ? `Al guardarlo, a ${esc(firstName(c.full_name))} le aparecerán en su app tus datos para la transferencia.` : `Al guardarlo, a ${esc(firstName(c.full_name))} le aparecerá el botón Pagar en su app.`}</p>` : ''}
    </form>
    <div class="sec-title">Pago a mano</div>
    <form class="card stack" id="fManual">
      <p class="small muted" style="margin:0">${payCfg().mode === 'transfer' ? 'Cuando te llegue la transferencia, apúntala aquí y el cliente saldrá al día hasta la fecha que pongas.' : 'Para quien te paga en efectivo, por Bizum o por transferencia.'}</p>
      <div class="grid2">
        <label class="f">Importe (€)<input class="in" name="amount" inputmode="decimal" value="${defAmt != null ? esc(euInput(defAmt)) : ''}" required></label>
        <label class="f">Al día hasta<input class="in" name="until" type="date" value="${defUntil}" required></label>
      </div>
      <label class="f">Concepto<input class="in" name="desc" value="${esc(defDesc)}" maxlength="80"></label>
      ${sp && sp.next != null ? `<p class="tiny muted" style="margin:-4px 0 0">Ya está puesto el plazo ${sp.next + 1} de ${sp.n}. "Al día hasta" es la fecha del siguiente plazo.</p>` : ''}
      <button class="btn light block" type="submit">${icon('plus')} Apuntar pago</button>
    </form>
    <div class="sec-title">Historial de pagos</div>${paymentsTable(pays, true)}`;
}
function mountCoachPay(cid){
  const fb = $('#fBill');
  if (fb) fb.onsubmit = async e => {
    e.preventDefault();
    const amount = num(fb.amount.value);
    if (amount == null || amount <= 0) return toast('Pon un precio válido');
    const n = +fb.split.value, start = fb.split_start.value || today();
    try {
      await api.saveBilling({client_id: cid, plan_name: fb.plan_name.value.trim(), amount_cents: Math.round(amount * 100), currency: 'eur', period: fb.period.value});
      await refreshSettings(); const all = splitAll(), was = all[cid];
      if (n > 1) all[cid] = {n, start}; else delete all[cid];
      if (JSON.stringify(was || null) !== JSON.stringify(all[cid] || null)){ await api.saveSetting('pay_split', JSON.stringify(all)); await refreshSettings(); }
      toast(n > 1 ? `Plan guardado: ${n} plazos de ${eur(Math.round(amount * 100 / n))} aprox.` : 'Plan de pago guardado'); render(); }
    catch(err){ toast(err.message); }
  };
  const fm = $('#fManual');
  if (fm) fm.onsubmit = async e => {
    e.preventDefault();
    const amount = num(fm.amount.value); if (amount == null || amount <= 0) return toast('Pon un importe válido');
    try {
      await api.addManualPayment({client_id: cid, amount_cents: Math.round(amount * 100), currency: 'eur', status: 'paid', description: fm.desc.value.trim() || 'Pago a mano', paid_at: new Date().toISOString()});
      const b = S.cache.billing || {};
      await api.saveBilling({client_id: cid, plan_name: b.plan_name || 'Plan', amount_cents: b.amount_cents ?? Math.round(amount * 100), currency: 'eur', period: b.period || 'month', manual_until: fm.until.value});
      toast('Pago apuntado'); render();
    } catch(err){ toast(err.message); }
  };
}
// Vuelta desde la página de pago de Stripe
(() => {
  const m = location.search.match(/[?&]pago=(ok|cancelado)/);
  if (!m) return;
  try { history.replaceState(null, '', location.pathname + location.hash); } catch(e){}
  setTimeout(() => {
    if (m[1] === 'ok'){ toast('¡Pago recibido! Gracias. En unos segundos lo verás al día.', 4000); setTimeout(() => { if (S.me) render(); }, 4000); }
    else toast('Pago cancelado. No se te ha cobrado nada.', 3500);
  }, 900);
})();

/* =====================================================================
   Acciones (delegación de eventos)
   ===================================================================== */
const reorder = (arr, i, dir) => { const j = i + dir; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
/* =====================================================================
   Conectar mi salud (atajo JPR Salud)
   ===================================================================== */
const coachFirst = () => esc(firstName(CFG.COACH_NAME) || 'tu coach');
async function healthData(cid){
  const coach = S.me.role === 'coach';
  const [link, days, pushN, rem] = await Promise.all([api.healthLink(cid).catch(() => null), api.healthDays(cid, 60).catch(() => []),
    coach ? api.pushCount(cid).catch(() => null) : null, coach ? api.lastReminder(cid).catch(() => null) : null]);
  S.cache.health = {link, days, pushN, rem}; return S.cache.health;
}
function pushCardHTML(state){
  const t = {
    on: ['Avisos activados', 'Te llegarán los recordatorios de tu coach, como el aviso de pasos de la noche.'],
    off: ['Activa los avisos', 'Recibe un aviso en el móvil si por la noche todavía no has llegado a tus pasos.'],
    install: ['Añade la app a tu pantalla de inicio', 'Para recibir avisos en el iPhone: en Safari toca Compartir › "Añadir a pantalla de inicio" y abre JPR Coach desde ese icono.'],
    denied: ['Avisos bloqueados', 'Los has bloqueado en el iPhone. Actívalos en Ajustes › Notificaciones › JPR Coach.'],
    unsupported: ['Avisos no disponibles', 'Este navegador no admite avisos. En iPhone, abre la app desde la pantalla de inicio.'],
    demo: ['Avisos en el móvil', 'En la demo no se envían avisos de verdad.'],
  }[state] || ['Avisos en el móvil', ''];
  const btns = state === 'on' ? `<div class="grid2" style="margin-top:10px"><button class="btn light sm" data-act="pushTest">${icon('send')} Probar aviso</button><button class="btn light sm" data-act="pushOff">Desactivar</button></div>`
    : state === 'off' ? `<button class="btn gold block" data-act="pushOn" style="margin-top:10px">${icon('bell')} Activar avisos</button>` : '';
  return `<div class="sec-title">Avisos en el móvil</div>
  <div class="card"><div class="item" style="padding:0"><span class="mini ${state === 'on' ? 'ic-ok' : 'ic-health'}">${icon('bell')}</span><div class="grow"><b>${t[0]}</b><div class="small muted">${t[1]}</div></div></div>${btns}</div>`;
}
function healthCardHTML(link){
  return `<div class="sec-title">Conectar mi salud</div>
  <div class="card"><div class="item" style="padding:0"><span class="mini ic-health">${icon('heart')}</span>
    <div class="grow"><b>${link ? 'Salud conectada' : 'Conectar mi salud'}</b><div class="small muted">${link ? `Último envío: ${esc(ago(link.last_sync_at))}` : `Comparte tus pasos, tu sueño y tus pulsaciones con ${coachFirst()}`}</div></div></div>
    <div class="grid2" style="margin-top:12px"><button class="btn gold sm" data-act="openHealth">${link ? 'Ver mi salud' : 'Conectar mi salud'}</button><button class="btn light sm" data-act="openHealthGuide">Cómo conectar</button></div>
    <p class="tiny muted" style="margin:8px 0 0">¿No sabes cómo se hace? Toca <b>Cómo conectar</b>: te lo explicamos paso a paso para iPhone y para Android.</p></div>`;
}
// Lo que se lee de un vistazo: hoy (o el último día con datos), media de 7 días y avisos
function healthBoxHTML(link, days, asCoach){
  const ms = HM.filter(m => (link.metrics || []).includes(m.k));
  if (!ms.length) return empty('Nada que mostrar', 'No hay ningún dato marcado para compartir.');
  const fresh = link.last_sync_at && Date.now() - new Date(link.last_sync_at) < 36 * 3600e3;
  const latest = k => { for (let i = days.length - 1; i >= 0; i--) if (days[i][k] != null) return days[i]; return null; };
  const avg7 = (k, skipDay) => { const v = days.filter(d => d.day !== skipDay && daysAgo(d.day) <= 7 && d[k] != null).map(d => d[k]); return v.length >= 2 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const tiles = ms.map(m => {
    const L = latest(m.k), a = L ? avg7(m.k, L.day) : null;
    const when = !L ? '' : L.day === today() ? 'hoy' : relDate(L.day);
    let cmp = '';
    if (L && a != null && m.k !== 'weight_kg'){
      const diff = L[m.k] - a, pct = a ? Math.round(diff / a * 100) : 0;
      const bad = (m.k === 'resting_hr' ? diff >= 5 : m.k === 'sleep_h' ? diff <= -0.75 : m.k === 'hrv_ms' ? pct <= -15 : false);
      cmp = `<div class="cmp ${bad ? 'up' : ''}">Media: ${fmtH(m.k, a)}${m.k === 'steps' && L.day === today() ? '' : Math.abs(pct) >= 3 ? ` (${pct > 0 ? '+' : ''}${pct} %)` : ''}</div>`;
    }
    return `<button class="htile ${S.p.hm === m.k ? 'on' : ''}" data-act="hMetric" data-v="${m.k}"><small>${m.l}${when ? ` · ${when}` : ''}</small><b>${L ? fmtH(m.k, L[m.k]) : '-'}${L && m.u ? `<i>${m.u}</i>` : ''}</b>${cmp || '<div class="cmp">&nbsp;</div>'}</button>`;
  }).join('');
  // Señales para el coach (o para el propio cliente)
  const sig = [];
  const sl = days.filter(d => daysAgo(d.day) <= 7 && d.sleep_h != null).map(d => d.sleep_h);
  if (ms.some(m => m.k === 'sleep_h') && sl.length >= 3){ const a = sl.reduce((x, y) => x + y, 0) / sl.length; if (a < 6.5) sig.push(`Duerme poco esta semana: ${fmtSleep(a)} de media.`); }
  const hr = latest('resting_hr'), hrA = hr ? avg7('resting_hr', hr.day) : null;
  if (ms.some(m => m.k === 'resting_hr') && hr && hrA != null && hr.resting_hr - hrA >= 5) sig.push(`Pulsaciones en reposo ${fmtNum(hr.resting_hr - hrA, 0)} por encima de su media: puede ir cargado o estar incubando algo.`);
  const hv = latest('hrv_ms'), hvA = hv ? avg7('hrv_ms', hv.day) : null;
  if (ms.some(m => m.k === 'hrv_ms') && hv && hvA && (hv.hrv_ms - hvA) / hvA <= -0.15) sig.push('VFC bastante por debajo de su media: recuperación baja.');
  const st = days.filter(d => daysAgo(d.day) >= 1 && daysAgo(d.day) <= 7 && d.steps != null).map(d => d.steps);
  if (ms.some(m => m.k === 'steps') && st.length >= 3 && st.reduce((x, y) => x + y, 0) / st.length < 5000) sig.push('Se mueve poco: menos de 5.000 pasos de media.');
  const sigTxt = asCoach ? sig : sig.map(s => s.replace('Duerme', 'Duermes').replace('su media', 'tu media').replace('Se mueve', 'Te mueves').replace('puede ir', 'puedes ir'));
  const m = ms.find(x => x.k === S.p.hm) || ms[0];
  const pts = days.filter(d => daysAgo(d.day) <= 30 && d[m.k] != null).map(d => ({x: d.day, y: +d[m.k]}));
  const week = days.filter(d => daysAgo(d.day) <= 6).slice().reverse();
  return `
    ${asCoach ? `<div class="card row between" style="gap:10px"><div><b><span class="live ${fresh ? '' : 'off'}"></span>${fresh ? 'Recibiendo datos' : link.last_sync_at ? 'Sin datos recientes' : 'Esperando el primer envío'}</b>
      <div class="small muted">Último envío: <span data-ago="${esc(link.last_sync_at || '')}">${esc(ago(link.last_sync_at))}</span></div></div>
      <span class="badge ok">Permiso dado</span></div>
    <div class="small muted" style="margin-top:8px">Avisos en el móvil: <b>${S.cache.health?.pushN == null ? '-' : S.cache.health.pushN ? 'activados' : 'no activados'}</b>${S.cache.health?.rem ? ` · último aviso de pasos ${esc(relDate(S.cache.health.rem.day))} (${fmtNum(S.cache.health.rem.steps, 0)} pasos)` : ''}</div>` : ''}
    ${sigTxt.length ? `<div class="card cream stack" style="margin-top:${asCoach ? 10 : 0}px;gap:4px">${sigTxt.map(s => `<div class="small"><b class="gold">›</b> ${esc(s)}</div>`).join('')}</div>` : ''}
    <div class="htiles" style="margin-top:10px">${tiles}</div>
    <p class="tiny muted" style="margin:6px 0 0">Media de los 7 días anteriores. Toca un dato para ver su gráfica.</p>
    <div class="sec-title">${esc(m.l)} <span class="r">últimos 30 días</span></div>
    <div class="card">${lineChart(pts, {decimals: m.k === 'sleep_h' ? 1 : m.d})}</div>
    ${week.length ? `<div class="sec-title">Última semana</div><div class="tbl-wrap"><table class="tbl wkt"><thead><tr><th>Día</th>${ms.map(x => `<th>${x.s}</th>`).join('')}</tr></thead><tbody>
      ${week.map(d => `<tr><td>${d.day === today() ? 'Hoy' : esc(fmtDate(d.day, {weekday:'short', day:'numeric'}))}</td>${ms.map(x => `<td>${fmtH(x.k, d[x.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
    ${asCoach ? `<details class="small muted" style="margin-top:14px"><summary>Último envío recibido (para revisar el atajo)</summary><pre class="mono tiny" style="white-space:pre-wrap;margin:8px 0 0">${esc(JSON.stringify(link.last_payload || {}, null, 1))}</pre></details>
      <p class="tiny muted">Dio su permiso el ${esc(fmtDate(link.consented_at.slice(0, 10), {day:'numeric', month:'long', year:'numeric'}))}. Si lo retira, dejarás de recibir datos.</p>` : ''}`;
}
function healthSummaryHTML(link, days){
  const last = k => { for (let i = days.length - 1; i >= 0; i--) if (days[i][k] != null) return days[i][k]; return null; };
  const ms = link ? HM.filter(m => (link.metrics || []).includes(m.k) && ['steps','sleep_h','resting_hr'].includes(m.k)) : [];
  return `<div class="sec-title">Conectar mi salud</div>
  <div class="card tap item" data-act="ctab" data-v="health"><span class="mini ic-health">${icon('heart')}</span>
    <div class="grow"><b>${link ? ms.map(m => `${fmtH(m.k, last(m.k))}${m.u ? ' ' + m.u : ''} ${m.k === 'steps' ? 'pasos' : m.k === 'sleep_h' ? 'de sueño' : ''}`.trim()).join(' · ') || 'Conectado' : 'Sin conectar'}</b>
    <div class="small muted">${link ? `${healthStatus(link, days).t} · último envío: ${esc(ago(link.last_sync_at))}${link.platform ? ` · ${link.platform === 'android' ? 'Android' : 'iPhone'}` : ''}` : 'Todavía no ha dado permiso para ver sus datos de salud (iPhone o Android)'}</div></div><span class="chev">›</span></div>`;
}
function healthCoachHTML(c, link, days){
  if (!link) return empty('Salud sin conectar', `${firstName(c.full_name) || 'Este cliente'} todavía no ha conectado la app de salud. Lo hace desde su Perfil, en Conectar mi salud, y tiene que dar su permiso.`,
    `<button class="btn sm" data-act="healthAsk">${icon('chat')} Pedírselo por mensaje</button>`)
    + (!(S.settings || {}).health_shortcut_url ? `<p class="tiny muted center">Si este cliente tiene iPhone, antes pon el enlace del atajo en tu Perfil, en Conectar mi salud. Si tiene Android, no hace falta.</p>` : '');
  return `<div id="healthBox">${healthBoxHTML(link, days, true)}</div>`;
}
// Refresca el apartado al llegar datos (tiempo real) y el "hace X min" cada 30 s
function mountHealthLive(cid, asCoach){
  if (!$('#healthBox')) return;
  const tick = setInterval(() => document.querySelectorAll('[data-ago]').forEach(el => { el.textContent = ago(el.dataset.ago || null); }), 30000);
  let unsub = () => {};
  try { unsub = api.subscribeHealth(cid, async () => {
    const {link, days} = await healthData(cid); const box = $('#healthBox'); if (!box) return;
    if (!link) return render();
    box.innerHTML = healthBoxHTML(link, days, asCoach); box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
  }); } catch(e){ console.warn(e); }
  S.cleanup = () => { clearInterval(tick); unsub(); };
}

/* Estado de la conexión de salud: qué llega, qué falta y si está al día */
function healthStatus(link, days){
  if (!link) return {k:'off', t:'Sin conectar', badge:'Pendiente', cls:'warn'};
  if (!link.last_sync_at) return {k:'never', t:'Falta terminar la conexión', badge:'Pendiente', cls:'warn'};
  const h = (Date.now() - new Date(link.last_sync_at)) / 3600e3;
  if (h <= 36) return {k:'ok', t:'Recibiendo datos', badge:'Al día', cls:'ok'};
  return {k:'stale', t:'Sin datos recientes', badge:'Revisar', cls:'warn'};
}
function healthArrivingHTML(link, days){
  const ms = HM.filter(m => (link.metrics || []).includes(m.k));
  const latest = k => { for (let i = days.length - 1; i >= 0; i--) if (days[i][k] != null) return days[i]; return null; };
  const rows = ms.map(m => { const L = latest(m.k);
    const recent = L && daysAgo(L.day) <= 2;
    return `<div class="row between small" style="gap:8px"><span>${recent ? '✅' : '⚠️'} <b>${m.l}</b></span><span class="muted">${L ? `${fmtH(m.k, L[m.k])}${m.u ? ' ' + m.u : ''} · ${L.day === today() ? 'hoy' : esc(relDate(L.day))}` : 'todavía nada'}</span></div>`; }).join('');
  const missing = ms.filter(m => { const L = latest(m.k); return !L || daysAgo(L.day) > 2; });
  return `<div class="sec-title">Qué está llegando</div><div class="card stack" style="gap:6px">${rows}
    ${missing.length ? `<p class="tiny muted" style="margin:4px 0 0">Lo marcado con ⚠️ no llega desde hace más de 2 días (o nunca). Suele ser que el móvil no lo está midiendo (sin reloj/pulsera, por ejemplo la FC en reposo y la VFC) o que falta darle permiso a ese dato. Revisa el paso de permisos de tu móvil.</p>` : '<p class="tiny muted" style="margin:4px 0 0">Todo lo que compartes está llegando. 👌</p>'}</div>`;
}

/* Guía llana para conectar Salud, pensada para quien usa poco el móvil.
   Solo explica los botones que ya existen en Conectar mi salud. */
VIEWS.healthGuide = async () => {
  const step = (n, title, body) => `<div class="guide-step"><span>${n}</span><div><b>${title}</b><p>${body}</p></div></div>`;
  const iphone = `
    ${step(1, 'Copia tu código', 'Vuelve a <b>Perfil › Conectar mi salud</b>. Verás un código largo: toca el botón de <b>copiar</b> que tiene a su derecha. No tienes que escribirlo a mano ni enseñárselo a nadie.')}
    ${step(2, 'Instala el atajo JPR Salud', 'En esa misma pantalla toca el botón dorado <b>Instalar el atajo JPR Salud</b>. Se abrirá la app <b>Atajos</b> de tu iPhone. Si no aparece ese botón, escríbele a ' + esc(coachFirst()) + ' por Mensajes y te pasa el enlace.')}
    ${step(3, 'Pega el código', 'En Atajos toca <b>Configurar atajo</b>. Mantén pulsado el hueco donde te pide el código, toca <b>Pegar</b> y después <b>Añadir atajo</b>.')}
    ${step(4, 'Envía tus datos la primera vez', 'Vuelve a JPR Coach y toca <b>Enviar mis datos ahora</b>. También puedes abrir la app <b>Atajos</b> y tocar <b>JPR Salud</b>.')}
    ${step(5, 'Dale permiso', 'El iPhone te preguntará si puede leer tus pasos, tu sueño y tus pulsaciones. Toca <b>Permitir</b> en todo lo que te pregunte. Sin ese permiso no puede enviar nada.')}
    ${step(6, 'Comprueba que funciona', 'Vuelve a <b>Perfil › Conectar mi salud</b> y toca <b>Probar la conexión</b>. Si dice que la conexión es correcta, tu código está bien. Esa prueba no envía datos nuevos: para enviarlos usa <b>Enviar mis datos ahora</b>. Arriba debería acabar poniendo <b>Recibiendo datos</b>.')}
    ${step(7, 'Haz que se envíe solo', 'Abre <b>Atajos</b>, toca abajo <b>Automatización</b> y luego <b>+</b>. Crea dos automatizaciones, eligiendo siempre <b>Ejecutar inmediatamente</b> y el atajo <b>JPR Salud</b>: una <b>Al abrir una app</b> que uses mucho, como WhatsApp o Instagram, y otra a la <b>Hora del día 21:30, diariamente</b>. Así no tienes que acordarte cada día.')}`;
  const android = `
    ${step(1, 'Descarga HC Webhook gratis', 'Vuelve a <b>Perfil › Conectar mi salud</b>, abre <b>Tengo Android</b> y toca <b>Descargar HC Webhook gratis</b>. <b>No la compres en Google Play</b>: este botón descarga la versión gratuita oficial.')}
    ${step(2, 'Instálala', 'Cuando termine la descarga, abre el archivo y toca <b>Instalar</b>. Si Android te pide permiso, toca <b>Ajustes › Permitir de esta fuente</b>, vuelve atrás e instálala. Es normal porque viene fuera de Google Play.')}
    ${step(3, 'Dale permiso a tus datos', 'Abre <b>HC Webhook</b> y acepta los permisos de <b>Health Connect</b> de lo que quieras compartir: <b>Pasos, Sueño, Frecuencia cardiaca en reposo, Variabilidad cardiaca, Calorías activas y Peso</b>. En Pasos elige resolución <b>Diaria</b>. Health Connect es donde Samsung Health, Fitbit, Garmin o Google Fit ya guardan esos datos. Si tu reloj o pulsera no los pasa a Health Connect, actívalo en su app, en <b>Ajustes › Health Connect</b>.')}
    ${step(4, 'Pega la dirección', 'Vuelve a JPR Coach y copia la dirección con el botón de <b>copiar</b>. Abre HC Webhook y entra en <b>Webhooks › Añadir</b>. Mantén pulsado el hueco, toca <b>Pegar</b> y deja el formato en <b>JSON</b>.')}
    ${step(5, 'Añade tu código', 'Vuelve a JPR Coach y copia el texto que empieza por <b>Bearer</b>. En el mismo webhook de HC Webhook añade una cabecera: en el nombre escribe <b>Authorization</b> y en el valor pega lo copiado. No compartas ese código con nadie.')}
    ${step(6, 'Ponlo cada hora y prueba', 'En HC Webhook elige envío automático <b>cada hora</b> y toca <b>Sincronizar ahora</b>. Después vuelve a <b>Perfil › Conectar mi salud</b> y toca <b>Probar la conexión</b>. Si dice que es correcta, tu código está bien; los datos llegan al sincronizar. Arriba debería acabar poniendo <b>Recibiendo datos</b>.')}`;
  return shell('Cómo conectar tu salud', `
    <div class="card cream"><b>Hazlo con calma, paso a paso.</b><p class="small" style="margin:6px 0 0">No tienes que borrar nada ni apuntar números. Solo sigue los pasos de tu móvil. Si te atascas, haz una foto de la pantalla donde te has quedado y mándasela a ${esc(coachFirst())} por Mensajes.</p></div>
    <div class="sec-title">Primero, en JPR Coach</div>
    <div class="card stack guide-steps">
      ${step(1, 'Entra en Conectar mi salud', 'Abajo toca <b>Perfil</b> y luego el botón <b>Conectar mi salud</b>.')}
      ${step(2, 'Elige qué compartes', 'Marca solo los datos que quieras compartir: pasos, sueño, pulsaciones y los demás que veas. Lo que no marques no se guarda.')}
      ${step(3, 'Da tu permiso', 'Marca la casilla de consentimiento y toca <b>Aceptar y conectar</b>. Te saldrá tu código personal y los pasos de tu móvil. Si ya hiciste esto antes, no lo repitas: sigue por tu móvil aquí abajo.')}
    </div>
    <div class="sec-title">Después, según tu móvil</div>
    <details class="card" ${isIOS || !isAndroid ? 'open' : ''}><summary><b>📱 Tengo iPhone</b></summary><div class="stack guide-steps" style="margin-top:12px">${iphone}</div></details>
    <details class="card" ${isAndroid ? 'open' : ''} style="margin-top:10px"><summary><b>🤖 Tengo Android</b></summary><div class="stack guide-steps" style="margin-top:12px">${android}</div></details>
    <div class="sec-title">Si algo no sale</div>
    <div class="card stack guide-steps">
      ${step(1, 'Mira que tienes internet', 'Abre cualquier página o app. Si no tienes conexión, los datos no pueden llegar.')}
      ${step(2, 'Repite solo el último paso', 'En iPhone toca otra vez <b>Enviar mis datos ahora</b> y acepta <b>Permitir</b> si te lo pregunta. En Android abre HC Webhook y toca <b>Sincronizar ahora</b>.')}
      ${step(3, 'Comprueba el código', 'En <b>Perfil › Conectar mi salud</b> toca <b>Probar la conexión</b>. Si falla, vuelve a copiar el código desde ahí y pégalo otra vez donde toque, sin escribirlo a mano.')}
      ${step(4, 'Pide ayuda con una foto', 'Si HC Webhook muestra un error, hazle una foto y mándasela a ' + esc(coachFirst()) + ' por Mensajes. En iPhone, manda foto de la pantalla donde te quedaste.')}
    </div>
    <div class="card cream" style="margin-top:12px"><b>⚠️ No toques «Desconectar mi salud» para arreglarlo.</b><p class="small" style="margin:6px 0 0">Ese botón es solo para dejar de compartir tus datos y te preguntará si quieres borrar lo ya enviado. Si algo falla, sigue los pasos de arriba o pide ayuda por Mensajes.</p></div>
    <button class="btn gold block" data-act="openHealth" style="margin-top:14px">${icon('heart')} Ir a Conectar mi salud</button>`,
    {backBtn: true, sub: CFG.BRAND});
};

VIEWS.healthConnect = async () => {
  const [link] = await Promise.all([api.healthLink(S.me.id).catch(() => null), refreshSettings()]);
  const url = (S.settings || {}).health_shortcut_url || '';
  const checks = sel => HM.map(m => `<label class="check"><input type="checkbox" name="m" value="${m.k}" ${sel.includes(m.k) ? 'checked' : ''}><span><b>${m.l}</b> <span class="muted small">· ${m.desc}</span></span></label>`).join('');
  if (!link) return shell('Conectar mi salud', `
    <div class="card cream"><b>¿Para qué sirve?</b><p class="small" style="margin:6px 0 0">${coachFirst()} verá cada día tus pasos, cómo has dormido y tus pulsaciones en reposo. Con eso ajusta mejor tu plan y tu descanso, sin que tengas que apuntar nada. Vale para <b>iPhone y Android</b>.</p>
      <button class="btn light block" data-act="openHealthGuide" style="margin-top:12px">Cómo conectar, paso a paso</button>
      <p class="tiny muted" style="margin:8px 0 0">Guía sencilla para iPhone y para Android, pensada para hacerlo sin prisa.</p></div>
    <form class="card stack" id="fHealth" style="margin-top:12px">
      <b>Elige qué compartes</b>
      ${checks(HM.map(m => m.k))}
      <div style="border-top:1px solid var(--rule-2);margin:4px 0 2px"></div>
      <label class="check"><input type="checkbox" name="consent"><span>Doy mi consentimiento para que ${esc(CFG.COACH_NAME || 'mi coach')} (${esc(CFG.BRAND || 'JPR Coach')}) reciba y guarde los datos de salud de mi móvil que he marcado, solo para seguir mi entrenamiento. Puedo desconectarlo cuando quiera desde aquí y pedir que se borren.</span></label>
      <button class="btn block" type="submit">${icon('check')} Aceptar y conectar</button>
    </form>
    <p class="tiny muted">Al aceptar te damos un código personal y te guiamos paso a paso según tu móvil (2 minutos). Los datos van directos de tu móvil a nuestros servidores en la Unión Europea, sin pasar por terceros, y solo los veis tú y ${coachFirst()}. Lo que no marques no se guarda. Ver la <a href="#" data-act="privacy">política de privacidad</a>.</p>`,
    {backBtn: true, sub: CFG.BRAND});
  const [{days}, pst] = await Promise.all([healthData(S.me.id), pushState()]);
  const st = healthStatus(link, days);
  const ingest = (CFG.SUPABASE_URL || '') + '/functions/v1/health-ingest';
  const iosSteps = `
      <div><b>1. Copia tu código</b>
        <div class="row" style="margin-top:8px"><input class="in grow mono" readonly value="${esc(link.token)}" id="hTok"><button class="btn sm" data-act="copyTok" aria-label="Copiar código">${icon('copy')}</button></div>
        <p class="tiny muted" style="margin:6px 0 0">Es personal: con él tus datos llegan a tu ficha. No lo compartas.</p></div>
      <div><b>2. Instala el atajo y pega el código</b>
        ${url ? `<a class="btn gold block" href="${esc(url)}" target="_blank" rel="noopener" style="margin-top:8px">${icon('ext')} Instalar el atajo JPR Salud</a><p class="tiny muted" style="margin:6px 0 0">Se abre la app Atajos. Toca "Configurar atajo", pega el código y toca "Añadir atajo".</p>`
          : `<p class="small muted" style="margin:4px 0 0">${coachFirst()} todavía no ha puesto el enlace del atajo. Escríbele por Mensajes y te lo pasa.</p>`}</div>
      <div><b>3. Ejecútalo una vez y dale permiso</b><p class="small muted" style="margin:4px 0 0">En la app Atajos, toca <b>JPR Salud</b> y luego <b>Permitir</b> en todo lo que te pregunte (es el permiso para leer tus pasos, sueño y pulsaciones). Al volver aquí, arriba pondrá "Recibiendo datos".</p>
        <a class="btn gold block" href="shortcuts://run-shortcut?name=JPR%20Salud" style="margin-top:8px">${icon('send')} Enviar mis datos ahora</a></div>
      <div><b>4. Que se envíe solo</b><p class="small muted" style="margin:4px 0 0">En Atajos, pestaña <b>Automatización</b> › <b>+</b>, crea estas dos, eligiendo <b>Ejecutar inmediatamente</b> y el atajo <b>JPR Salud</b>: <b>Al abrir una app</b> (WhatsApp o Instagram, la que más uses) y <b>Hora del día 21:30, diariamente</b>. El iPhone solo deja leer Salud con el móvil desbloqueado, por eso usamos momentos en los que lo estás usando.</p></div>`;
  const androidSteps = `
      <div><b>1. Instala HC Webhook (versión gratuita oficial)</b>
        <a class="btn gold block" href="https://github.com/mcnaveen/health-connect-webhook/releases/latest/download/app-foss-release.apk" target="_blank" rel="noopener" style="margin-top:8px">${icon('ext')} Descargar HC Webhook gratis</a>
        <p class="tiny muted" style="margin:6px 0 0"><b>En Google Play es de pago: no hace falta comprarla.</b> Este botón descarga la misma app en su versión gratuita oficial de código abierto. Al tocarlo se descarga un archivo: ábrelo y toca <b>Instalar</b>. Android puede pedirte permiso para instalar desde el navegador: toca <b>Ajustes › Permitir de esta fuente</b>, vuelve atrás e instálala; es normal en apps descargadas fuera de Google Play.</p>
        <p class="tiny muted" style="margin:6px 0 0">Es la app puente: lee tus datos de <b>Health Connect</b> (donde Samsung Health, Fitbit, Garmin o Google Fit ya guardan tus pasos, sueño y pulsaciones) y los manda directos a JPR Coach, sin servidores de terceros. Si tu reloj o pulsera aún no vuelca datos a Health Connect, actívalo en su app (Ajustes › Health Connect).</p></div>
      <div><b>2. Dale permiso a tus datos</b><p class="small muted" style="margin:4px 0 0">Abre HC Webhook y acepta los permisos de Health Connect de lo que quieras compartir: <b>Pasos, Sueño, Frecuencia cardiaca en reposo, Variabilidad cardiaca, Calorías activas y Peso</b>. En los tipos de datos elige resolución <b>Diaria</b> para Pasos.</p></div>
      <div><b>3. Pega esta dirección</b>
        <div class="row" style="margin-top:8px"><input class="in grow mono" readonly value="${esc(ingest)}" id="hUrl"><button class="btn sm" data-act="copyHealthUrl" aria-label="Copiar dirección">${icon('copy')}</button></div>
        <p class="tiny muted" style="margin:6px 0 0">En HC Webhook: Webhooks › Añadir › pega la dirección, formato <b>JSON</b>.</p></div>
      <div><b>4. Añade tu código como cabecera</b>
        <div class="row" style="margin-top:8px"><input class="in grow mono" readonly value="Bearer ${esc(link.token)}" id="hTok"><button class="btn sm" data-act="copyTok" aria-label="Copiar código">${icon('copy')}</button></div>
        <p class="tiny muted" style="margin:6px 0 0">En el mismo webhook, añade una cabecera: nombre <b>Authorization</b> y valor lo que acabas de copiar (empieza por "Bearer "). Es personal: no lo compartas.</p></div>
      <div><b>5. Ponlo cada hora y haz la primera prueba</b><p class="small muted" style="margin:4px 0 0">En HC Webhook elige envío automático <b>cada hora</b> y toca <b>Sincronizar ahora</b>. Al volver aquí, arriba pondrá "Recibiendo datos". Si en sus registros sale un error, hazle una foto y mándasela a ${coachFirst()} por Mensajes.</p></div>`;
  const plat = (id, title, body, open) => `<details class="card" ${open ? 'open' : ''} style="margin-top:10px"><summary><b>${title}</b></summary><div class="stack hsteps" style="margin-top:10px">${body}</div></details>`;
  return shell('Conectar mi salud', `
    <div class="card row between" style="gap:10px"><div><b><span class="live ${st.k === 'ok' ? '' : 'off'}"></span>${st.t}</b><div class="small muted">Último envío: <span data-ago="${esc(link.last_sync_at || '')}">${esc(ago(link.last_sync_at))}</span>${link.platform ? ` · ${link.platform === 'android' ? 'Android' : 'iPhone'}` : ''}</div></div>
      <span class="badge ${st.cls}">${st.badge}</span></div>
    ${st.k === 'stale' ? `<div class="card cream small" style="margin-top:10px"><b>Hace más de un día que no llegan datos.</b> Revisa que el atajo (iPhone) o HC Webhook (Android) sigue instalado y con permiso, y haz una prueba aquí abajo.</div>` : ''}
    <div class="grid2" style="margin-top:10px"><button class="btn gold sm" data-act="healthTest">${icon('send')} Probar la conexión</button><button class="btn light sm" data-act="openHealthGuide">Cómo conectar</button></div>
    <p class="tiny muted" style="margin:6px 0 0">Probar la conexión comprueba que tu código funciona y que el servidor responde. No guarda ningún dato nuevo. Si te atascas, toca <b>Cómo conectar</b>.</p>
    ${pst !== 'on' ? pushCardHTML(pst) : ''}
    ${days.length ? healthArrivingHTML(link, days) : ''}
    <div class="sec-title">Conectarlo en tu móvil</div>
    ${plat('ios', '📱 Tengo iPhone', iosSteps, isIOS || !isAndroid)}
    ${plat('android', '🤖 Tengo Android', androidSteps, isAndroid)}
    ${days.length ? `<div class="sec-title">Tus datos</div><div id="healthBox">${healthBoxHTML(link, days, false)}</div>` : '<div id="healthBox"></div>'}
    <div class="sec-title">Qué compartes</div>
    <form class="card stack" id="fHMetrics">${checks(link.metrics || [])}<button class="btn light block" type="submit">Guardar cambios</button></form>
    ${DEMO ? `<button class="btn gold block" data-act="demoHealthSend" style="margin-top:12px">${icon('send')} Simular un envío (demo)</button>` : ''}
    <button class="btn danger block" data-act="healthOff" style="margin-top:14px">Desconectar mi salud</button>
    <p class="tiny muted">Diste tu permiso el ${esc(fmtDate(link.consented_at.slice(0, 10), {day:'numeric', month:'long', year:'numeric'}))}. Al desconectar, tu código deja de funcionar al momento; borra también el atajo o el webhook de HC Webhook.</p>`,
    {backBtn: true, sub: CFG.BRAND});
};
VIEWS.healthConnect.mount = () => {
  const f = $('#fHealth');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const ms = [...f.querySelectorAll('[name=m]:checked')].map(i => i.value);
    if (!ms.length) return toast('Marca al menos un dato');
    if (!f.consent.checked) return toast('Para conectar tienes que dar tu consentimiento', 3200);
    const b = f.querySelector('[type=submit]'); b.disabled = true;
    try { await api.healthConnect(S.me.id, ms); toast('Permiso guardado. Ahora sigue los pasos de tu móvil'); render(); }
    catch(err){ toast(err.message); b.disabled = false; }
  };
  const g = $('#fHMetrics');
  if (g) g.onsubmit = async e => {
    e.preventDefault();
    const ms = [...g.querySelectorAll('[name=m]:checked')].map(i => i.value);
    if (!ms.length) return toast('Marca al menos un dato. Para no compartir nada, desconecta tu salud.', 3500);
    try { await api.healthSetMetrics(S.me.id, ms); toast('Guardado'); render(); } catch(err){ toast(err.message); }
  };
  if ($('#hTok')){
    const tick = setInterval(() => document.querySelectorAll('[data-ago]').forEach(el => { el.textContent = ago(el.dataset.ago || null); }), 30000);
    let unsub = () => {}; try { unsub = api.subscribeHealth(S.me.id, () => render()); } catch(e){}
    const back = () => { if (document.visibilityState === 'visible') setTimeout(() => { if ($('#hTok')) render(); }, 1500); };
    document.addEventListener('visibilitychange', back);
    S.cleanup = () => { clearInterval(tick); unsub(); document.removeEventListener('visibilitychange', back); };
  }
};

const ACT = {
  back, home, reload: () => boot(),
  nav: el => go(el.dataset.v, {}, false),
  tab: el => { S.stack = []; go(el.dataset.v, {}, false); },
  async demoLogin(el){ await api.signIn(el.dataset.id); await boot(); },
  rerender: () => render(),
  async chatOlder(el){
    const cid = el.dataset.id, before = el.dataset.before; el.disabled = true; el.textContent = 'Cargando…';
    try {
      const older = await api.messages(cid, before);
      if (!older.length){ el.parentElement.remove(); return toast('No hay mensajes anteriores'); }
      const chat = $('#chat'), scroller = el.closest('#ckBody') || document.scrollingElement;
      const h0 = scroller.scrollHeight, y0 = scroller.scrollTop;
      el.parentElement.insertAdjacentHTML('afterend', chatInner(older).inner);
      if (older.length < 500) el.parentElement.remove(); else { el.disabled = false; el.textContent = 'Ver mensajes anteriores'; el.dataset.before = older[0].created_at; }
      scroller.scrollTop = y0 + (scroller.scrollHeight - h0);
      chatImgs(chat);
    } catch(e){ el.disabled = false; el.textContent = 'Ver mensajes anteriores'; toast(isNetErr(e) ? 'Sin conexión. Inténtalo de nuevo.' : 'No se han podido cargar los mensajes anteriores'); }
  },
  async logout(){ const pend = outbox.get().length;
    if (!(await confirmBox('Cerrar sesión', pend ? `Tienes ${pend} dato${pend === 1 ? '' : 's'} sin enviar por falta de conexión. Si sales ahora se borrará${pend === 1 ? '' : 'n'} de este móvil. ¿Seguro que quieres salir?` : '¿Seguro que quieres salir?', 'Salir'))) return;
    S.unsub && S.unsub(); S.unsub = null; S.unread = {}; S.msgById = {}; restTimer(0);
    if (S.cleanup){ try { S.cleanup(); } catch(e){} S.cleanup = null; }
    S.cache = {}; S.rules = {}; S.myRule = null; S.draft = null; S.settings = {};
    clearLocalData(); await api.signOut(); S.me = null; S.stack = []; go('login', {}, false); },
  async resetDemo(){ if (!(await confirmBox('Reiniciar demo', 'Se borrarán los cambios y vuelven los datos de ejemplo.', 'Reiniciar', true))) return; api.reset(); toast('Demo reiniciada'); render(); },
  privacy: () => modal(PRIVACY_HTML + '<button class="btn block" data-x="ok" style="margin-top:12px">Cerrar</button>', (m, close) => m.querySelector('[data-x=ok]').onclick = close),
  compAdd(){ const box = $('#compRows'); if (!box) return; box.querySelector('p')?.remove();
    box.insertAdjacentHTML('beforeend', compRowHTML({})); box.lastElementChild.querySelector('input')?.focus(); },
  compDel: el => el.closest('.comp-row')?.remove(),
  pullAdd: el => pullForm(el.dataset.cid, null, el.dataset.kind || null),
  pullEdit: el => pullForm(el.dataset.cid, (S.cache.pullLogs || {})[el.dataset.id] || null),
  async pullDel(el){
    if (!(await confirmBox('Borrar apunte', 'Se borra este día del cuaderno de dominadas. No se puede deshacer.', 'Borrar', true))) return;
    try { await api.deleteLog(el.dataset.id); toast('Apunte borrado'); render(); }
    catch(err){ toast(err.message || 'No se ha podido borrar', 4000); }
  },
  copyInvite: () => doCopyInvite(),
  copyLink: async () => { try { await navigator.clipboard.writeText(location.origin + location.pathname); toast('Enlace copiado'); } catch(e){ toast('Mantén pulsado el enlace para copiarlo'); } },

  // Avisos en el móvil
  async pushOn(el){
    if (!('Notification' in window)) return toast('Este navegador no admite avisos');
    el.disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted'){ toast('Sin permiso no te pueden llegar avisos. Puedes activarlos en Ajustes del iPhone › Notificaciones.', 4500); return render(); }
      const reg = await swReady();
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: b64uBytes(VAPID_PUBLIC)});
      const j = sub.toJSON();
      await api.pushSave({endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, ua: navigator.userAgent.slice(0, 140)});
      toast('Avisos activados'); render();
    } catch(err){ toast(err.message || 'No se han podido activar los avisos', 4000); el.disabled = false; }
  },
  async pushOff(){
    try { const reg = await swReady(); const sub = await reg.pushManager.getSubscription(); if (sub){ await api.pushDelete(sub.endpoint).catch(() => {}); await sub.unsubscribe(); } toast('Avisos desactivados'); render(); }
    catch(err){ toast(err.message); }
  },
  async birthdayNow(el){
    const fb = $('#fBirthday'); if (!fb) return;
    if (!(await confirmBox('Enviar la felicitación ahora', 'Se guardan los cambios y el mensaje sale ya a quien cumpla años hoy y aún no lo haya recibido este año. A quien ya lo recibió no se le repite.', 'Enviar'))) return;
    el.disabled = true;
    try {
      await api.saveSetting('birthday', fb.on.value); await api.saveSetting('birthday_hour', fb.hour.value);
      await api.saveSetting('birthday_text', fb.text.value.trim()); await refreshSettings();
      const r = await api.birthdayNow(); const sent = ((r && r.birthday && r.birthday.results) || []).filter(x => x.sent_msg).length;
      toast(sent ? `Felicitación enviada a ${sent === 1 ? '1 cliente' : `${sent} clientes`}` : 'Nadie cumple años hoy o ya la habían recibido', 3500);
      await refreshSettings(); render();
    } catch(err){ toast(err.message); }
    el.disabled = false;
  },
  async nudgeNow(el){
    const fn = $('#fNudge'); if (!fn) return;
    const n = [...fn.querySelectorAll('input[name^=sk_]')].filter(x => !x.checked).length;
    if (!n) return toast('No hay nadie a quien enviárselo');
    if (!(await confirmBox('Enviar el aviso ahora', `Se guardan los cambios y el mensaje sale ya a quien no tenga Salud conectada, no esté marcado como "No enviarle" y no lo haya recibido hoy (como mucho ${NUDGE_MAX} veces en total).`, 'Enviar'))) return;
    el.disabled = true;
    try { await nudgeSave(fn); const r = await api.nudgeNow(); const sent = ((r && r.nudge && r.nudge.results) || []).filter(x => x.sent_msg).length;
      toast(sent ? `Mensaje enviado a ${sent === 1 ? '1 cliente' : `${sent} clientes`}` : 'No había nadie pendiente de aviso', 3500); await refreshSettings(); render(); }
    catch(err){ toast(err.message); }
    el.disabled = false;
  },
  async pushTest(el){ el.disabled = true; try { const r = await api.pushTest(); toast(r && r.sent ? 'Aviso enviado: te llegará en unos segundos' : 'No se ha podido enviar. Desactiva y vuelve a activar los avisos.', 4000); } catch(err){ toast(err.message); } el.disabled = false; },

  // Conectar mi salud
  openHealth: () => go('healthConnect'),
  openHealthGuide: () => go('healthGuide'),
  copyTok: async () => { const t = $('#hTok'); try { await navigator.clipboard.writeText(t.value); toast('Código copiado'); } catch(e){ t.select(); toast('Mantén pulsado el código para copiarlo'); } },
  copyHealthUrl: async () => { const t = $('#hUrl'); try { await navigator.clipboard.writeText(t.value); toast('Dirección copiada'); } catch(e){ t.select(); toast('Mantén pulsada la dirección para copiarla'); } },
  async healthTest(el){
    el.disabled = true; el.textContent = 'Probando…';
    try {
      const link = await api.healthLink(S.me.id);
      if (!link) throw new Error('Primero da tu permiso aquí arriba.');
      await api.healthTest(link.token, isAndroid ? 'android' : 'ios');
      toast('✅ Conexión correcta: tu código funciona. Ahora envía tus datos desde ' + (isAndroid ? 'HC Webhook (Sincronizar ahora).' : 'el atajo JPR Salud.'), 5000);
      render();
    } catch(err){ toast('❌ ' + (err.message || 'La prueba ha fallado'), 5500); el.disabled = false; render(); }
  },
  async healthOff(){
    if (!(await confirmBox('Desconectar mi salud', `${firstName(CFG.COACH_NAME) || 'Tu coach'} dejará de recibir tus datos y tu código dejará de funcionar. Después borra también el atajo de Atajos o el webhook de HC Webhook.`, 'Desconectar', true))) return;
    const wipe = await confirmBox('¿Borrar también lo ya enviado?', 'Si dices que sí, se borran todos los datos de Salud que ya estaban guardados. Si cancelas, se quedan para ver tu evolución.', 'Sí, borrarlos', true);
    try { await api.healthDisconnect(S.me.id, wipe); toast(wipe ? 'Salud desconectada y datos borrados' : 'Salud desconectada'); render(); } catch(err){ toast(err.message); }
  },
  demoHealthSend: async () => { await api.demoHealthSend(S.me.id); toast('Datos enviados'); },
  hMetric: el => { S.p.hm = el.dataset.v; const h = S.cache.health, box = $('#healthBox'); if (h?.link && box) box.innerHTML = healthBoxHTML(h.link, h.days, S.me.role === 'coach'); },
  healthAsk: () => { S.p.tab = 'chat'; S.p.prefill = `Hola. Si te parece bien, conecta la app de salud de tu iPhone en JPR Coach: Perfil › Conectar mi salud. Así veo tus pasos, tu sueño y tus pulsaciones en reposo, y ajusto mejor tu plan. Eliges tú qué compartes y lo puedes quitar cuando quieras.`; render(); },

  // Cumpleaños: abre su chat con una felicitación personal escrita, sin enviar
  birthdayMsg(el, ev){
    ev.stopPropagation();
    const name = el.dataset.name || '';
    go('client', {id: el.dataset.id, tab: 'chat', prefill: birthdayCfg().text.replaceAll('{nombre}', name).replaceAll('{edad}', '').replace(', !', '!').replace(/\s{2,}/g, ' ')});
  },
  // Renovación del bloque: abre el chat con el mensaje escrito, sin enviar
  renewMsg(el){
    const c = S.cache.client?.id === el.dataset.id ? S.cache.client : {id: el.dataset.id, status: 'active'};
    const rn = renewalOf(c), weeks = rn?.weeks || blockOf(c.id)?.weeks;
    const name = firstName(c.full_name) || '';
    S.p.tab = 'chat'; S.p.chat = 0;
    S.p.prefill = (rn?.kind === 'done'
      ? `Hola ${name}, tu bloque de ${weeks} semanas ya ha terminado. ¿Seguimos con el siguiente bloque?`
      : `Hola ${name}, esta semana cerramos tu bloque de ${weeks} semanas. ¿Seguimos con el siguiente bloque?`).replace('Hola ,', 'Hola,');
    render();
  },
  async renewSnooze(el){
    const c = S.cache.client?.id === el.dataset.id ? S.cache.client : {id: el.dataset.id, status: 'active'};
    const rn = renewalOf(c); if (!rn) return render();
    el.disabled = true;
    try {
      await refreshSettings(); const all = renewalSnoozeAll();
      all[c.id] = {until: addIso(today(), 7), end: rn.end};
      await api.saveSetting('renewal_snooze', JSON.stringify(all)); await refreshSettings();
      toast('Aviso silenciado 7 días'); render();
    } catch(err){ el.disabled = false; toast(err.message || 'No se ha podido guardar'); }
  },

  // Coach
  openClient: el => go('client', {id: el.dataset.id, tab: 'summary'}),
  openReview: el => go('client', {id: el.dataset.id, tab: 'progress', chat: 1}),
  async ckReviewed(el, ev){
    ev.stopPropagation();
    el.disabled = true;
    try {
      await refreshSettings(); const all = ckReviewedAll();
      all[el.dataset.id] = el.dataset.mark;
      await api.saveSetting('ck_reviewed', JSON.stringify(all));
      const pend = ckPendingAll();
      if (pend[el.dataset.id]){ delete pend[el.dataset.id]; await api.saveSetting('ck_pending', JSON.stringify(pend)); }
      await refreshSettings();
      toast('Revisión marcada como hecha'); render();
    } catch(err){ el.disabled = false; toast(err.message || 'No se ha podido guardar'); }
  },
  async ckPendingToggle(el, ev){
    ev.stopPropagation();
    el.disabled = true;
    try {
      await refreshSettings(); const all = ckPendingAll(), on = el.dataset.on === '1';
      if (on) delete all[el.dataset.id]; else all[el.dataset.id] = el.dataset.mark;
      await api.saveSetting('ck_pending', JSON.stringify(all)); await refreshSettings();
      toast(on ? 'Pendiente quitado' : '📌 Dejada pendiente: seguirá en Revisiones pendientes aunque le contestes', 3500); render();
    } catch(err){ el.disabled = false; toast(err.message || 'No se ha podido guardar'); }
  },
  ckNoticeOpen(){
    const list = S.cache.ckNotice || [];
    if (!list.some(x => !x.notified)) return toast('Todos los clientes activos ya han recibido el aviso de esta semana');
    modal(`<h2>Avisar a todos los clientes activos</h2>
      <p class="muted small">Todos los clientes activos, dé igual el día de revisión que tengan. Fuera pausados y bloque sin empezar. Desmarca a quien no quieras avisar. El mensaje va a su chat con aviso al móvil, como si se lo escribieras tú.</p>
      <div class="list" style="margin-top:10px;max-height:38dvh;overflow:auto">${list.map(x => `<label class="card item" style="gap:10px;${x.notified ? 'opacity:.55' : ''}">
        <input type="checkbox" data-ckn="${esc(x.id)}" ${x.notified ? 'disabled' : 'checked'} style="width:20px;height:20px;flex:0 0 auto">
        <span class="grow"><b>${esc(x.name)}</b><br><span class="small muted">${x.notified ? 'Ya avisado esta semana ✓' : `Su revisión es el ${esc(x.day)}`}${x.every > 1 ? ` · cada ${x.every} semanas` : ''}</span></span></label>`).join('')}</div>
      <label class="f" style="margin-top:12px">Mensaje<textarea class="in" id="cknText" rows="4" maxlength="1000">${esc(CK_NOTICE_DEFAULT)}</textarea></label>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button>
      <button class="btn gold" data-x="ok">Enviar aviso</button></div>`, (m, close) => {
      m.querySelector('[data-x=no]').onclick = close;
      m.querySelector('[data-x=ok]').onclick = async ev => {
        const btn = ev.currentTarget, text = m.querySelector('#cknText').value.trim();
        const sel = [...m.querySelectorAll('[data-ckn]:checked')].map(i => i.dataset.ckn);
        if (!text) return toast('El mensaje está vacío');
        if (!sel.length) return toast('No has marcado a nadie');
        btn.disabled = true; btn.textContent = 'Enviando…';
        try {
          // Recomprobación fresca: quien ya no esté activo (o ya avisado), fuera.
          const [clients] = await Promise.all([api.clients(), refreshSettings()]);
          const fresh = ckNoticeTargets(clients).filter(x => sel.includes(x.id) && !x.notified);
          let sent = 0, failed = 0;
          for (const x of fresh){
            const id = uid();
            try {
              await api.sendMessage({id, client_id: x.id, sender_id: S.me.id, body: text});
              const log = ckNoticeLogAll();
              log[x.id] = {...(log[x.id] || {}), [x.start]: id};
              await api.saveSetting('ck_notice_log', JSON.stringify(log));
              S.settings = {...(S.settings || {}), ck_notice_log: JSON.stringify(log)};
              sent++;
            } catch(e){ failed++; console.warn('aviso revisión', x.name, e); }
          }
          close();
          toast(sent ? `Aviso enviado a ${sent} ${sent === 1 ? 'cliente' : 'clientes'}${failed ? ` · ${failed} sin enviar, inténtalo otra vez` : ''}` : 'No se ha enviado a nadie: ya constaba el aviso de esta semana', 4500);
          render();
        } catch(err){ btn.disabled = false; btn.textContent = 'Enviar aviso'; toast(err.message || 'No se ha podido enviar'); }
      };
    }, {esc: true});
  },
  /* Foto a todos los clientes activos (botón del coach en Perfil): vista previa,
     lista con casillas y envío solo al confirmar. Cada cliente recibe su propia
     copia en su carpeta. Los ids se apuntan en plan_notice_log ANTES de enviar
     para que no cuenten como respuesta del coach en la cola de revisiones. Si
     alguno falla, la ventana sigue abierta y se reintenta solo con ese. */
  async photoAllOpen(){
    let cl = []; try { cl = await api.clients(); } catch(e){ return toast(isNetErr(e) ? 'Sin conexión. Inténtalo de nuevo.' : e.message); }
    const list = cl.filter(c => c.status === 'active').map(c => ({id: c.id, name: c.full_name || c.email || 'Cliente'})).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return toast('No tienes clientes activos');
    let blob = null, url = null, busy = false;
    modal(`<h2>Enviar foto a todos</h2>
      <p class="muted small">Le llega a cada uno en su chat con aviso al móvil, como si se la enviaras tú. Desmarca a quien no quieras.</p>
      <label class="btn light block" style="margin-top:10px">${icon('clip')} <span data-pa="pick">Elegir foto</span><input type="file" accept="image/*,.heic,.heif" data-pa="file" style="position:absolute;width:1px;height:1px;opacity:0"></label>
      <img data-pa="prev" class="hidden" alt="Foto que se va a enviar" style="display:block;max-width:100%;max-height:30dvh;margin:10px auto 0;border-radius:12px">
      <label class="f" style="margin-top:12px">Texto (opcional)<textarea class="in" data-pa="text" rows="2" maxlength="1000"></textarea></label>
      <div class="list" style="margin-top:10px;max-height:30dvh;overflow:auto">${list.map(x => `<label class="card item" style="gap:10px">
        <input type="checkbox" data-pac="${esc(x.id)}" checked style="width:20px;height:20px;flex:0 0 auto">
        <span class="grow"><b>${esc(x.name)}</b><br><span class="small muted" data-pas="${esc(x.id)}">Cliente activo</span></span></label>`).join('')}</div>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button>
      <button class="btn gold" data-x="ok" disabled>Elige una foto</button></div>`, (m, close) => {
      const q = k => m.querySelector(`[data-pa=${k}]`), ok = m.querySelector('[data-x=ok]'), no = m.querySelector('[data-x=no]');
      const boxes = () => [...m.querySelectorAll('[data-pac]')].filter(b => b.checked && !b.dataset.sent);
      const paint = () => { const n = boxes().length; ok.disabled = busy || !blob || !n; if (!busy) ok.textContent = !blob ? 'Elige una foto' : `Enviar a ${n} ${n === 1 ? 'cliente' : 'clientes'}`; };
      const lock = on => { busy = on; no.disabled = on; q('file').disabled = on; q('text').disabled = on; m.querySelectorAll('[data-pac]').forEach(b => { b.disabled = on || !!b.dataset.sent; }); paint(); };
      m.addEventListener('click', e => { if (busy && e.target === m) e.stopImmediatePropagation(); }, true);
      m.addEventListener('change', e => { if (e.target.matches('[data-pac]')) paint(); });
      no.onclick = close;
      q('file').onchange = async () => {
        const file = q('file').files[0]; if (!file) return;
        q('pick').textContent = 'Preparando la foto…'; blob = null; lock(true);
        try {
          blob = await preparePhoto(file, 2000, .85);
          if (url) URL.revokeObjectURL(url);
          url = URL.createObjectURL(blob); q('prev').src = url; q('prev').classList.remove('hidden'); q('pick').textContent = 'Cambiar foto';
        } catch(e){ blob = null; q('prev').classList.add('hidden'); q('pick').textContent = 'Elegir foto'; toast(e.message || 'No se ha podido preparar la foto', 5000); }
        q('file').value = ''; lock(false);
      };
      ok.onclick = async () => {
        if (busy || !blob) return;
        if (!navigator.onLine) return toast('Sin conexión. Las fotos necesitan internet.');
        const sel = boxes().map(b => b.dataset.pac); if (!sel.length) return toast('No has marcado a nadie');
        const body = q('text').value.trim() || 'Foto';
        lock(true); ok.textContent = 'Enviando…';
        let sent = 0, failed = 0;
        try {
          // Recomprobación fresca: quien ya no esté activo, fuera.
          const act = new Set((await api.clients()).filter(c => c.status === 'active').map(c => c.id));
          const jobs = sel.filter(id => act.has(id)).map(cid => ({cid, id: uid()}));
          const st = await api.settings();
          let log = []; try { log = JSON.parse(st.plan_notice_log || '[]') || []; } catch(e){}
          const val = JSON.stringify([...log, ...jobs.map(j => j.id)].slice(-800));
          await api.saveSetting('plan_notice_log', val);
          S.settings = {...(S.settings || {}), plan_notice_log: val};
          for (const j of jobs){
            ok.textContent = `Enviando ${sent + failed + 1} de ${jobs.length}…`;
            const mark = m.querySelector(`[data-pas="${j.cid}"]`), box = m.querySelector(`[data-pac="${j.cid}"]`);
            try {
              const path = `${j.cid}/photos/chat-${j.id}.${imgExtOf(blob)}`;
              await api.uploadChatImg(path, blob);
              await api.sendMessage({id: j.id, client_id: j.cid, sender_id: S.me.id, body, image_path: path});
              sent++; box.dataset.sent = '1'; mark.textContent = 'Enviada ✓';
            } catch(e){ failed++; mark.textContent = 'No se ha podido enviar'; console.warn('foto a todos', j.cid, e); }
          }
        } catch(err){ lock(false); return toast(err.message || 'No se ha podido enviar', 4500); }
        lock(false);
        toast(`Foto enviada a ${sent} ${sent === 1 ? 'cliente' : 'clientes'}${failed ? ` · ${failed} sin enviar: toca Enviar para reintentarlo` : ''}`, 5000);
        if (!failed) close();
      };
    }, {onClose: () => { if (url) URL.revokeObjectURL(url); }});
  },
  async activate(el, ev){ ev.stopPropagation(); await api.updateProfile(el.dataset.id, {status: 'active'}, true); toast('Cliente activado'); render(); },
  ctab: el => { S.p.tab = el.dataset.v; S.p.chat = 0; render(); },
  newPlan: () => go('planEdit', {clientId: S.p.id}),
  openVidLib: () => go('videoLib'),
  openTpl: () => go('tplList'),
  tplNew: () => go('planEdit', {tpl: true}),
  async tplAssign(el){
    const t = tplAll().find(x => x.id === el.dataset.id); if (!t) return;
    let cl = []; try { cl = await api.clients(); } catch(e){ return toast(isNetErr(e) ? 'Sin conexión. Inténtalo de nuevo.' : e.message); }
    if (!cl.length) return toast('Todavía no tienes clientes');
    modal(`<h2>Asignar "${esc(t.name)}"</h2><p class="muted">Se crea un plan nuevo para el cliente con esta plantilla. Podrás revisarlo antes de guardarlo, y al guardar pasa a ser su plan activo.</p>
      <select class="in" id="asgCl" style="margin-top:10px">${cl.map(c => `<option value="${esc(c.id)}">${esc(c.full_name || c.email || 'Cliente')}</option>`).join('')}</select>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn" data-x="ok">Continuar</button></div>`, (m, close) => {
      m.querySelector('[data-x=no]').onclick = close;
      m.querySelector('[data-x=ok]').onclick = () => { const cid = m.querySelector('#asgCl').value; close(); go('planEdit', {clientId: cid, fromTpl: t.id}); };
    });
  },
  tplEdit: el => go('planEdit', {tpl: true, tplId: el.dataset.id}),
  async tplDel(el){ const t = tplAll().find(x => x.id === el.dataset.id); if (!t || !(await confirmBox('Borrar plantilla', `Se borrará "${t.name}". Los planes de tus clientes no cambian.`, 'Borrar', true))) return;
    try { await tplSaveAll(tplAll().filter(x => x.id !== t.id)); toast('Plantilla borrada'); render(); } catch(e){ toast(e.message); } },
  tplAddDays(){
    const v = $('#tplPick')?.value || ''; const [id, di] = v.split(':'); const t = tplAll().find(x => x.id === id); if (!t) return;
    const days = clone(di != null ? [t.days[+di]] : t.days).map(d => ({...d, exercises: d.exercises.length ? d.exercises : [blankEx()]}));
    const ds = S.draft.days, blank = ds.length === 1 && ds[0].exercises.every(x => !(x.name || '').trim());
    if (blank) S.draft.days = days; else ds.push(...days);
    if (blank && t.notes && !S.draft.notes) S.draft.notes = t.notes;
    toast(days.length === 1 ? `Añadido "${days[0].name}"` : `Añadidos ${days.length} días`); render();
  },
  async tplFromDraft(el){
    const p = clone(S.draft), days = cleanDays(p.days).map(d => d.tabata ? {...d, tabata: {...d.tabata, start: ''}} : d); if (!days.some(d => d.exercises.length)) return toast('Añade al menos un ejercicio con nombre');
    el.disabled = true;
    try { const all = tplAll(), name = (p.name || '').trim() || 'Plantilla', i = all.findIndex(x => x.name === name), t = {id: i >= 0 ? all[i].id : uid(), name, notes: (p.notes || '').trim(), days};
      if (i >= 0) all[i] = t; else all.push(t); await tplSaveAll(all); toast(i >= 0 ? `Plantilla "${name}" actualizada` : `Guardada como plantilla "${name}"`); }
    catch(e){ toast(e.message); } el.disabled = false;
  },
  vlAdd: () => { S.draft.push({name: '', url: ''}); render(); setTimeout(() => { const ins = document.querySelectorAll('#vlist [data-path$=".name"]'); ins[ins.length - 1]?.focus(); }, 50); },
  vlDel: el => { S.draft.splice(+el.dataset.i, 1); render(); },
  vlPlay: el => { const r = S.draft[+el.dataset.i]; if (r?.url) playVideo(r.url, r.name); },
  async vlSave(el){
    const out = {}, seen = new Set(); S.draft.forEach(r => { const n = (r.name || '').trim(), u = (r.url || '').trim();
      if (n && u){ seen.add(n); if (VIDEO_SEED[n] !== u) out[n] = u; } });
    Object.keys(VIDEO_SEED).forEach(k => { if (!seen.has(k)) out[k] = ''; });
    el.disabled = true; try { await api.saveSetting('ex_videos', JSON.stringify(out)); await refreshSettings(); toast('Biblioteca guardada'); } catch(e){ toast(e.message); } el.disabled = false;
  },
  editPlan: el => go('planEdit', {clientId: S.p.id, planId: el.dataset.id}),
  newNut: () => go('nutEdit', {clientId: S.p.id}),
  editNut: el => go('nutEdit', {clientId: S.p.id, planId: el.dataset.id}),
  async dupPlan(el){
    const isPlan = el.dataset.kind === 'plan';
    const list = await (isPlan ? api.plans(S.p.id) : api.nutrition(S.p.id));
    const p = clone(list.find(x => x.id === el.dataset.id)); p.id = uid(); p.name += ' (copia)'; p.active = false;
    await (isPlan ? api.savePlan(p) : api.saveNutrition(p)); toast('Plan duplicado. Está archivado hasta que lo actives.'); render();
  },
  async activatePlan(el){
    const isPlan = el.dataset.kind === 'plan';
    const list = await (isPlan ? api.plans(S.p.id) : api.nutrition(S.p.id));
    const p = list.find(x => x.id === el.dataset.id); p.active = true;
    await (isPlan ? api.savePlan(p) : api.saveNutrition(p)); toast('Plan activado'); render();
  },
  async delPlan(el){
    if (!(await confirmBox('Borrar plan', 'Se borrará para siempre. Los entrenos ya registrados se conservan.', 'Borrar', true))) return;
    await (el.dataset.kind === 'plan' ? api.deletePlan(el.dataset.id) : api.deleteNutrition(el.dataset.id)); toast('Plan borrado'); render();
  },
  async exAdd(el){ const d = +el.dataset.d, ex = S.draft.days[d].exercises; ex.push(blankEx()); await render();
    const inp = document.querySelector(`[data-path="days.${d}.exercises.${ex.length - 1}.name"]`);
    inp?.scrollIntoView({behavior: 'smooth', block: 'center'}); setTimeout(() => inp?.focus({preventScroll: true}), 350);
    toast('Ejercicio añadido: escribe el nombre'); },
  detOn: el => { const x = S.draft.days[el.dataset.d].exercises[el.dataset.x], n = Math.max(1, parseInt(x.sets) || 3), kg = String(parseFloat(String(x.load || '').replace(',', '.')) || '');
    /* "12/10/8", "aprox - 10 - Back off" o "12, 10, 8": cada parte va a su serie; lo que no es un número va a la nota */
    const parts = String(x.reps || '').split(/\s*(?:\/|,|;|\s-\s)\s*/).map(z => z.trim()).filter(Boolean);
    const isR = z => /^\d+(\s*-\s*\d+)?(\s*(reps?|rep\.?))?$/i.test(z);
    const nice = z => /^aprox/i.test(z) ? 'Aproximación' : cap(z);
    const m = Math.max(n, parts.length > 1 ? parts.length : 0);
    x.detail = Array.from({length: m}, (_, i) => { const z = parts.length > 1 ? parts[i] ?? '' : parts[0] ?? '';
      const ty = x.kind === 'super' ? 'super' : /back\s*-?\s*off|backoff|drop\s*set/i.test(z) ? 'backoff' : '';
      return {reps: isR(z) ? z.replace(/\s*reps?\.?$/i, '') : (ty === 'backoff' ? '6-10' : ''), kg, rir: x.rir || '', type: ty, note: z && !isR(z) ? nice(z) : '', ...(ty === 'backoff' ? {drops: [{reps: '', kg: '', rir: '0'}, {reps: '', kg: '', rir: '0'}]} : {})}; }); render(); },
  detAdd: el => { const x = S.draft.days[el.dataset.d].exercises[el.dataset.x], l = x.detail.at(-1) || {}, ty = el.dataset.ty || '';
    x.detail.push({reps: ty === 'backoff' ? '6-10' : (l.reps || ''), kg: l.kg || '', rir: ty === 'backoff' ? '' : (l.rir || ''), type: ty, note: '', ...(ty === 'backoff' ? {drops: [{reps: '', kg: '', rir: '0'}, {reps: '', kg: '', rir: '0'}]} : {})}); render(); },
  detDropAdd: el => { const z = S.draft.days[el.dataset.d].exercises[el.dataset.x].detail[el.dataset.k]; z.type = 'backoff'; z.drops = z.drops?.length ? z.drops : [{reps: '', kg: '', rir: '0'}, {reps: '', kg: '', rir: '0'}]; z.drops.push({reps: '', kg: '', rir: '0'}); render(); },
  detDropDel: el => { const z = S.draft.days[el.dataset.d].exercises[el.dataset.x].detail[el.dataset.k]; z.drops = z.drops?.length ? z.drops : [{reps: '', kg: '', rir: '0'}, {reps: '', kg: '', rir: '0'}]; if (z.drops.length <= 2) return toast('Un back off lleva al menos 2 bajadas'); z.drops.splice(+el.dataset.j, 1); render(); },
  detTypeClear: el => { const x = S.draft.days[el.dataset.d].exercises[el.dataset.x]; x.detail[+el.dataset.k].type = ''; if (x.kind === 'super') x.kind = ''; render(); },
  kindSuper: el => { S.draft.days[el.dataset.d].exercises[el.dataset.x].kind = 'super'; render(); },
  kindClear: el => { S.draft.days[el.dataset.d].exercises[el.dataset.x].kind = ''; render(); },
  boAdd: el => { ACT.detOn(el); const x = S.draft.days[el.dataset.d].exercises[el.dataset.x], l = x.detail.at(-1) || {}; x.detail.push({reps: '6-10', kg: l.kg || '', rir: '', type: 'backoff', note: '', drops: [{reps: '', kg: '', rir: '0'}, {reps: '', kg: '', rir: '0'}]}); render(); },
  detDel: el => { const x = S.draft.days[el.dataset.d].exercises[el.dataset.x]; if (x.detail.length === 1) return toast('Deja al menos una serie'); x.detail.splice(+el.dataset.k, 1); render(); },
  detOff: el => { const x = S.draft.days[el.dataset.d].exercises[el.dataset.x], d = x.detail || [];
    x.kind = d.some(z => z.type === 'super') ? 'super' : '';
    x.sets = String(d.length || x.sets); x.reps = d[0]?.reps || x.reps; x.rir = d[0]?.rir || x.rir; if (d[0]?.kg) x.load = String(d[0].kg).replace('.', ',') + ' kg'; delete x.detail; render(); },
  exDel: el => { const ex = S.draft.days[el.dataset.d].exercises; ex.splice(el.dataset.x, 1); render(); },
  exMove: el => { reorder(S.draft.days[el.dataset.d].exercises, +el.dataset.x, +el.dataset.dir); render(); },
  tbOn: el => { const d = S.draft.days[el.dataset.d]; d.tabata = TB_DEFAULT(); if (!S.p.tpl) d.tabata.start = today(); render(); },
  async tbOff(el){ if (!(await confirmBox('Quitar Tabata', 'El día vuelve a series y repeticiones. Los ejercicios se quedan y los tiempos de cada semana se borran.', 'Quitar'))) return;
    const d = S.draft.days[el.dataset.d]; delete d.tabata; d.exercises.forEach(x => { if (!x.sets) Object.assign(x, {sets: '3', reps: '10', rest: '90 s'}); }); render(); },
  tbWeekAdd: el => { const ws = S.draft.days[el.dataset.d].tabata.weeks; const l = ws.at(-1) || {work: '20', rest: '10'}; ws.push({work: l.work, rest: l.rest}); render(); },
  tbWeekDel: el => { const ws = S.draft.days[el.dataset.d].tabata.weeks; if (ws.length === 1) return toast('Deja al menos una semana'); ws.splice(+el.dataset.k, 1); render(); },
  tplNewTb: () => go('planEdit', {tpl: true, tabata: true}),
  dayAdd: () => { const n = S.draft.days.length; S.draft.days.push({name: `Día ${String.fromCharCode(65 + n)}`, exercises: [blankEx()]}); render(); },
  async dayDel(el){ if (S.draft.days.length === 1) return toast('El plan necesita al menos un día'); if (!(await confirmBox('Quitar día', `Se quitará "${S.draft.days[el.dataset.d].name}" con sus ejercicios.`, 'Quitar', true))) return; S.draft.days.splice(el.dataset.d, 1); render(); },
  dayMove: el => { reorder(S.draft.days, +el.dataset.d, +el.dataset.dir); render(); },
  async planSave(el){
    const p = clone(S.draft);
    p.name = p.name.trim() || 'Plan de entrenamiento';
    p.days = cleanDays(p.days);
    if (!p.days.some(d => d.exercises.length)) return toast('Añade al menos un ejercicio con nombre');
    const nv = await learnVideos(p.days).catch(e => { console.warn('No se han guardado los vídeos', e); return 0; });
    const vMsg = nv ? ` y ${nv} ${nv === 1 ? 'vídeo nuevo' : 'vídeos nuevos'} en tu biblioteca` : '';
    if (S.p.tpl){ el.disabled = true;
      try { const all = tplAll(), t = {id: p.id || uid(), name: p.name.trim() || 'Plantilla', notes: (p.notes || '').trim(), days: p.days.map(d => d.tabata ? {...d, tabata: {...d.tabata, start: ''}} : d)};
        const i = all.findIndex(x => x.id === t.id); if (i >= 0) all[i] = t; else all.push(t);
        await tplSaveAll(all); toast('Plantilla guardada' + vMsg, 4000); back(); } catch(e){ toast(e.message); el.disabled = false; }
      return; }
    p.id = p.id || uid(); el.disabled = true;
    try { await api.savePlan(p); toast('Plan guardado' + vMsg, 4000); S.p.tab = 'train'; back(); } catch(e){ toast(e.message); el.disabled = false; }
  },
  mealAdd: () => { S.draft.meals.push({name: 'Comida', time: '', notes: '', options: [], _opts: ['']}); render(); },
  optAdd: el => { const mi = +el.dataset.m, ops = S.draft.meals[mi]._opts; ops.push(''); S.p._focus = `${mi}.${ops.length - 1}`; render(); },
  optDel: el => { const ops = S.draft.meals[+el.dataset.m]._opts; ops.splice(+el.dataset.o, 1); if (!ops.length) ops.push(''); render(); },
  async mealDel(el){ if (!(await confirmBox('Quitar comida', `Se quitará "${S.draft.meals[el.dataset.m].name}" y sus opciones.`, 'Quitar', true))) return; S.draft.meals.splice(el.dataset.m, 1); render(); },
  async nutSave(el){
    const p = nutClean(S.draft);
    if (S.p.tpl){ el.disabled = true;
      try { const all = nutTplAll(), t = {id: p.id || uid(), ...nutFields(p)}; if (!S.p.tplId) t.name = t.name === 'Plan de alimentación' ? 'Plantilla de alimentación' : t.name;
        const i = all.findIndex(x => x.id === t.id); if (i >= 0) all[i] = t; else all.push(t);
        await nutTplSaveAll(all); toast('Plantilla guardada'); back(); } catch(e){ toast(e.message); el.disabled = false; }
      return; }
    p.id = p.id || uid(); el.disabled = true;
    try { await api.saveNutrition(p); toast('Plan guardado'); S.p.tab = 'food'; back(); } catch(e){ toast(e.message); el.disabled = false; }
  },
  async nutTplFromDraft(el){
    const p = nutClean(S.draft); el.disabled = true;
    try { const all = nutTplAll(), i = all.findIndex(x => x.name === p.name), t = {id: i >= 0 ? all[i].id : uid(), ...nutFields(p)};
      if (i >= 0) all[i] = t; else all.push(t); await nutTplSaveAll(all); toast(i >= 0 ? `Plantilla "${p.name}" actualizada` : `Guardada como plantilla "${p.name}"`); }
    catch(e){ toast(e.message); }
    el.disabled = false;
  },
  openNutTpl: () => go('nutTplList'),
  openFoodLib: () => go('foodLib'),
  async foodAdd(el){ if (await foodForm(el.dataset.name || '')) render(); },
  async foodEdit(el){ if (await foodForm(el.dataset.name || '')) render(); },
  async foodDel(el){ const n = el.dataset.name; if (!(await confirmBox('Borrar alimento', `Se borrará "${n}" de tus alimentos.${FOODS_BASE.some(f => normEx(f[0]) === normEx(n)) ? ' Volverá a usarse el valor de la tabla base.' : ''}`, 'Borrar', true))) return;
    try { await api.saveSetting('foods_custom', JSON.stringify(foodsMine().filter(x => normEx(x.n) !== normEx(n)))); await refreshSettings(); toast('Alimento borrado'); render(); } catch(e){ toast(e.message); } },
  async reviewPlan(el){ const list = await api.plans(S.p.id); runReview('train', list.find(x => x.id === el.dataset.id)); },
  async reviewNut(el){ const list = await api.nutrition(S.p.id); runReview('food', list.find(x => x.id === el.dataset.id)); },
  reviewDraftTrain(){ runReview('train', S.draft); },
  reviewDraftFood(){ runReview('food', S.draft); },
  nutUseCalc(){ const t = calcDay(S.draft.meals); if (!t.k) return; S.draft.kcal = String(Math.round(t.k)); S.draft.protein_g = String(Math.round(t.p)); S.draft.carbs_g = String(Math.round(t.c)); S.draft.fat_g = String(Math.round(t.f)); render(); toast('Kcal y macros del plan actualizados. Guarda para que se queden.', 3500); },
  nutTplNew: () => go('nutEdit', {tpl: true}),
  nutTplEdit: el => go('nutEdit', {tpl: true, tplId: el.dataset.id}),
  async nutTplDel(el){ const t = nutTplAll().find(x => x.id === el.dataset.id); if (!t || !(await confirmBox('Borrar plantilla', `Se borrará "${t.name}". Los planes de tus clientes no cambian.`, 'Borrar', true))) return;
    try { await nutTplSaveAll(nutTplAll().filter(x => x.id !== t.id)); toast('Plantilla borrada'); render(); } catch(e){ toast(e.message); } },
  async nutTplAssign(el){
    const t = nutTplAll().find(x => x.id === el.dataset.id); if (!t) return;
    let cl = []; try { cl = await api.clients(); } catch(e){ return toast(isNetErr(e) ? 'Sin conexión. Inténtalo de nuevo.' : e.message); }
    if (!cl.length) return toast('Todavía no tienes clientes');
    modal(`<h2>Asignar "${esc(t.name)}"</h2><p class="muted">Se crea un plan de alimentación nuevo para el cliente con esta plantilla. Podrás revisarlo antes de guardarlo, y al guardar pasa a ser su plan activo.</p>
      <select class="in" id="asgNut" style="margin-top:10px">${cl.map(c => `<option value="${esc(c.id)}">${esc(c.full_name || c.email || 'Cliente')}</option>`).join('')}</select>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn" data-x="ok">Continuar</button></div>`, (m, close) => {
      m.querySelector('[data-x=no]').onclick = close;
      m.querySelector('[data-x=ok]').onclick = () => { const cid = m.querySelector('#asgNut').value; close(); go('nutEdit', {clientId: cid, fromTpl: t.id}); };
    });
  },
  async nutFromDoc(el){
    const d = (S.cache.docs || []).find(x => x.id === el.dataset.id); if (!d) return;
    el.disabled = true; toast('Leyendo el PDF', 15000);
    try {
      const urls = await api.fileUrls([d.path]); if (!urls[d.path]) throw new Error('No se ha podido abrir el PDF guardado. Recarga la app e inténtalo otra vez.'); const res = await fetch(urls[d.path]); if (!res.ok) throw new Error('No se ha podido descargar el PDF (error ' + res.status + ').');
      const imp = await dietFromPdf(new Uint8Array(await res.arrayBuffer()), d.name + '.pdf');
      $('#toast')?.classList.remove('show'); await offerDietImport(imp, S.p.id, d.name);
    } catch(e){ toast(isNetErr(e) ? 'Sin conexión. Inténtalo de nuevo.' : pdfErrMsg(e), 7000); }
    el.disabled = false;
  },

  // Cliente
  startDay: el => go('session', {dayIdx: +el.dataset.d}),
  tbDone: el => { const ei = +el.dataset.e, st = S.draft.entries[ei].sets[0]; st._done = !st._done; setTimeout(sessPersist, 0);
    el.closest('.set').classList.toggle('done', st._done);
    const nb = document.querySelector(`[data-note="${ei}.0"]`); if (nb) nb.classList.toggle('hidden', !st._done && !st.note);
    if (st._done){ const nx = document.querySelector(`[data-set="${ei + 1}.0"]`); if (nx) setTimeout(() => nx.scrollIntoView({behavior: 'smooth', block: 'center'}), 250); } },
  setDone: el => {
    const st = S.draft.entries[el.dataset.e].sets[el.dataset.s];
    st._done = !st._done; setTimeout(sessPersist, 0);
    const t = S.draft.entries[el.dataset.e]._target || {}, ph = phOf(t, st, +el.dataset.s);
    if (st._done){ if (!st.kg) st.kg = ph.kg; if (!st.reps) st.reps = ph.reps; if ((st.rir ?? '') === '' && ph.rir) st.rir = String(parseInt(ph.rir) || ph.rir); }
    const row = el.closest('.set'); row.classList.toggle('done', st._done);
    for (let x = row.nextElementSibling; x && x.classList.contains('drop'); x = x.nextElementSibling) x.classList.toggle('done', st._done);
    const nb = document.querySelector(`[data-note="${el.dataset.e}.${el.dataset.s}"]`); if (nb) nb.classList.toggle('hidden', !st._done && !st.note);
    row.querySelector('[data-path$=".kg"]').value = st.kg; row.querySelector('[data-path$=".reps"]').value = st.reps;
    const ri = row.querySelector('[data-path$=".rir"]'); if (ri) ri.value = st.rir ?? '';
    const e = S.draft.entries[el.dataset.e], lastSet = +el.dataset.s === e.sets.length - 1;
    if (st._done && setTypeOf(t, +el.dataset.s) === 'super'){ restTimer(0); const nx = S.draft.entries[+el.dataset.e + 1]; toast(`Superserie: sin descanso${nx ? `, ahora ${nx.exercise}` : ''}`, 2500);
      const tgt = document.querySelector(`[data-set="${+el.dataset.e + 1}.${+el.dataset.s}"]`) || document.querySelector(`[data-set="${+el.dataset.e + 1}.0"]`); tgt?.scrollIntoView({behavior: 'smooth', block: 'center'}); }
    else if (st._done) restTimer(restOf(t, S.draft.day_name), lastSet ? 'último de este ejercicio' : `antes de la serie ${+el.dataset.s + 2}`); else restTimer(0);
  },
  exSwap(el){ const e = S.draft.entries[el.dataset.e]; if (!e) return;
    exSwapModal(e.exercise, name => { applyExSwap(e, name); sessPersist(); render();
      toast(vidFor(name) ? `Ahora: ${name}, con su vídeo` : `Ahora: ${name}`); }); },
  exSwapPlan(el){ const d = +el.dataset.d, xi = +el.dataset.x, x = S.draft.days[d]?.exercises[xi]; if (!x) return;
    exSwapModal(x.name || 'Ejercicio', async name => { x.name = name; x.video = ''; await render();
      document.querySelector(`[data-path="days.${d}.exercises.${xi}.name"]`)?.scrollIntoView({behavior: 'smooth', block: 'center'});
      toast(vidFor(name) ? `Cambiado a ${name}, con su vídeo. Guarda el plan para que se quede.` : `Cambiado a ${name}. Guarda el plan para que se quede.`, 4000); }); },
  setAdd: (el, quiet) => { const e = S.draft.entries[el.dataset.e]; const last = e.sets.at(-1); e.sets.push({reps: '', kg: '', rir: '', _ph: {kg: last.kg || last._ph.kg, reps: last.reps || last._ph.reps, rir: last.rir || last._ph.rir}, _prev: e._last?.sets[e.sets.length] || null, _done: false}); if (quiet !== true) render(); },
  progEdit: () => go('programs'),
  openPhotoTrash: () => go('photoTrash'),
  async trashRestore(el){ const r = (S.cache.trash || []).find(x => x.id === el.dataset.id); if (!r) return;
    el.disabled = true;
    try { await api.restorePhoto(r); toast('Foto restaurada en su sitio'); render(); }
    catch(e){ toast(`No se ha podido restaurar: ${e.message || 'error'}`, 6000); el.disabled = false; } },
  async trashPurge(el){ const r = (S.cache.trash || []).find(x => x.id === el.dataset.id); if (!r) return;
    if (!(await confirmBox('Borrar para siempre', 'Esta foto se eliminará del todo y ya no se podrá recuperar.', 'Borrar para siempre', true))) return;
    try { await api.purgePhoto(r); toast('Foto borrada para siempre'); render(); }
    catch(e){ toast(`No se ha podido borrar: ${e.message || 'error'}`, 6000); } },
  progAdd: () => { S.draft.list.push({name: '', training: false, every: '1', photos: '4', _old: ''}); render(); },
  progDel(el){ const x = S.draft.list[+el.dataset.i], n = x._old ? Object.values(progAll()).filter(v => v === x._old).length : 0;
    if (n) return toast(`${n} cliente${n === 1 ? ' tiene' : 's tienen'} este programa. Cámbiales el programa antes de quitarlo.`, 4500);
    S.draft.list.splice(+el.dataset.i, 1); render(); },
  async progCatSave(el){
    const list = S.draft.list.map(x => ({...x, name: String(x.name || '').replace(/\s+/g, ' ').trim()}));
    if (list.some(x => !x.name)) return toast('Pon nombre a todos los programas');
    if (new Set(list.map(x => normEx(x.name))).size !== list.length) return toast('Hay dos programas con el mismo nombre');
    el.disabled = true;
    try {
      await refreshSettings();
      const cat = list.map(x => ({name: x.name, training: x.training === true || x.training === 'true', every: +x.every || 1, photos: +x.photos || 2}));
      await api.saveSetting('program_catalog', JSON.stringify(cat));
      const ren = list.filter(x => x._old && x._old !== x.name), all = progAll(); let ch = false;
      ren.forEach(x => Object.keys(all).forEach(k => { if (all[k] === x._old){ all[k] = x.name; ch = true; } }));
      if (ch) await api.saveSetting('client_program', JSON.stringify(all));
      await refreshSettings(); S.rules = {}; toast('Programas guardados'); S.draft = null; back();
    } catch(e){ toast(e.message); el.disabled = false; }
  },
  setDel: el => { S.draft.entries[el.dataset.e].sets.pop(); render(); },
  dropAdd: el => { const e = S.draft.entries[el.dataset.e], st = e.sets[el.dataset.s]; st.drops = st.drops || []; const n = dropsN(st, e._target, +el.dataset.s); while (st.drops.length < n) st.drops.push({kg: '', reps: '', rir: ''}); st.drops.push({kg: '', reps: '', rir: ''}); st._dropsN = n + 1; render(); },
  dropDel: el => { const e = S.draft.entries[el.dataset.e], st = e.sets[el.dataset.s]; st.drops = st.drops || []; const n = dropsN(st, e._target, +el.dataset.s); while (st.drops.length < n) st.drops.push({kg: '', reps: '', rir: ''}); st.drops.splice(+el.dataset.k, 1); st._dropsN = Math.max(0, n - 1); render(); },
  ssAdd: el => { el.dataset.es.split(',').forEach(i => ACT.setAdd({dataset: {e: i}}, true)); render(); },
  ssDel: el => { el.dataset.es.split(',').forEach(i => { const e = S.draft.entries[i]; if (e.sets.length > 1) e.sets.pop(); }); render(); },
  rpe: el => { S.draft.rpe = +el.dataset.v; document.querySelectorAll('[data-act=rpe]').forEach(b => b.classList.toggle('on', b === el)); sessPersist(); },
  async sessDiscard(){ const d = sessStored(S.me.id); if (!d) return render();
    if (!(await confirmBox('Descartar entreno', 'Se borrará lo que apuntaste en este entreno sin terminar.', 'Descartar', true))) return;
    sessDrop(S.me.id); try { localStorage.removeItem(t0Key(d.client_id, d.plan_id, d.day_name)); } catch(e){} toast('Entreno descartado'); render(); },
  logEdit: el => go('session', {edit: el.dataset.id}),
  async sessionSave(el){
    const s = S.draft;
    const entries = s.entries.map(e => ({exercise: e.exercise, ...(e._swapFrom && normEx(e._swapFrom) !== normEx(e.exercise) ? {swapped_from: e._swapFrom} : {}), sets: e.sets.map((st, si) => { const ph = phOf(e._target || {}, st, si); const o = {kg: String(st.kg || ph.kg || '').replace(',', '.'), reps: String(st.reps || ph.reps || '')}; if (String(st.rir ?? '').trim() !== '') o.rir = String(st.rir).trim(); if (String(st.note || '').trim()) o.note = String(st.note).trim(); const dr = dropsOf(st); if (dr.length) o.drops = dr; return o; }).filter((st, si) => st.kg || st.reps || st.drops?.length || (s._tbd && (e.sets[si]?._done || st.note)))})).filter(e => e.sets.length);
    if (s._tbd) entries.forEach(e => e.sets.forEach(st => { if (!st.reps && !st.note) st.note = 'Hecho'; }));
    if (!entries.length) return toast(s._tbd ? 'Marca al menos un bloque' : 'Apunta al menos una serie');
    el.disabled = true;
    try {
      const dur = s._edit ? s._dur : s._t0 ? Math.max(1, Math.round((Date.now() - s._t0) / 60000)) : null;
      const r = await saveOrQueue('log', {id: s.id, client_id: s.client_id, plan_id: s.plan_id, day_name: s.day_name, date: s.date, entries, rpe: s.rpe, notes: s.notes, duration_min: dur});
      if (s._edit){ toast(r._pending ? 'Cambios guardados en el móvil. Se enviarán al volver la conexión.' : 'Entreno corregido', 3000); S.draft = null; back(); return; }
      sessDrop(s.client_id);
      try { localStorage.removeItem(t0Key(s.client_id, s.plan_id, s.day_name)); } catch(e){} clearInterval(sessT);
      toast(r._pending ? 'Guardado en el móvil. Se enviará al volver la conexión.' : '¡Entreno guardado! Buen trabajo', 3000);
      S.stack = []; S.view = 'train'; S.p = {}; go('logSummary', {id: s.id});
    } catch(e){ toast(e.message); el.disabled = false; }
  },
  metricNew: () => go('metricNew'),
  checkinNew: () => go('checkin'),
  habOpen(){
    habOpen = !habOpen;
    const card = $('#habCard');
    if (card && S.cache.hab) card.outerHTML = habitsCardHTML(S.cache.hab.hist, S.cache.hab.auto);
  },
  obHabits(){
    habOpen = true;
    const card = $('#habCard');
    if (card && S.cache.hab) card.outerHTML = habitsCardHTML(S.cache.hab.hist, S.cache.hab.auto);
    document.getElementById('habCard')?.scrollIntoView({behavior:'smooth', block:'center'});
  },
  replyCheckin(){
    S.chatPrefill = `Hola ${firstName(S.cache.client?.full_name) || ''}, he revisado tu check-in.\n\nLo que veo: \n\nAjuste para estas semanas: \n\n`.replace('Hola ,', 'Hola,');
    S.p = {...S.p, tab: 'progress', chat: 1}; render();
  },
  ckChat(){ S.p.chat ? closeCkChat() : (S.p.chat = 1, openCkChat(S.p.id)); },
  ckChatClose: () => closeCkChat(),
  msgOrig(el, ev){ ev?.stopPropagation?.(); const b = el.closest('.bt, [data-tr-note]'); if (!b) return; const showO = !b._showO; b._showO = showO;
    b.innerHTML = `${esc(showO ? b._orig : b._trd).replace(/\n/g, '<br>')}<button class="lnk tiny trorig" data-act="msgOrig">${showO ? 'Ver traducción' : 'Traducido. Ver original'}</button>`; },
  async chatFile(el, ev){
    ev?.stopPropagation?.();
    const path = el.dataset.path; if (!path) return;
    const url = CHATIMG[path] || (await api.fileUrls([path]).catch(() => ({})))[path];
    if (!url) return toast('No se ha podido abrir el archivo. Revisa la conexión.', 5000);
    CHATIMG[path] = url;
    window.open(url, '_blank', 'noopener');
  },
  msgMenu(el, ev){
    if (ev?.target?.closest('button,audio,video,img,a,textarea,input')) return;
    const m = S.msgById[el.dataset.id]; if (!m || m._pending) return;
    const mine = m.sender_id === S.me.id;
    modal(`<h2>Mensaje</h2><div class="bquote" style="margin:10px 0"><b>${esc(mine ? 'Tú' : msgSenderName(m))}</b><span>${esc(msgExcerpt(m))}</span></div>
      <div class="stack">
      <button class="btn gold block" data-x="reply">↩ Responder a este mensaje</button>
      <button class="btn light block" data-x="react">☺ Reaccionar</button>
      ${mine && !m.image_path && !m.audio_path && !parseFileMark(m.body) ? '<button class="btn light block" data-x="edit">Editar</button>' : ''}
      ${S.me.role === 'coach' ? '<button class="btn danger block" data-x="del">Eliminar mensaje</button>' : ''}
      <button class="btn light block" data-x="no">Cancelar</button></div>`, (md, close) => {
      md.querySelector('[data-x=no]').onclick = close;
      md.querySelector('[data-x=reply]').onclick = () => { close(); ACT.msgReply(el); };
      md.querySelector('[data-x=react]').onclick = () => { close(); ACT.msgReact(el); };
      const ed = md.querySelector('[data-x=edit]'); if (ed) ed.onclick = () => { close(); ACT.msgEdit(el); };
      const dl = md.querySelector('[data-x=del]'); if (dl) dl.onclick = () => { close(); ACT.msgDel(el); };
    });
  },
  msgReply(el, ev){
    ev?.stopPropagation?.();
    const m = S.msgById[el.dataset.id]; if (!m || m._pending) return;
    S.replyTo = {id: m.id, client_id: m.client_id, name: msgSenderName(m), text: msgExcerpt(m)};
    paintReplyBar();
    const ta = document.querySelector('#fChat textarea');
    if (ta){ ta.focus(); ta.scrollIntoView({behavior: 'smooth', block: 'center'}); }
  },
  msgJump(el, ev){
    ev?.stopPropagation?.();
    const id = el.dataset.id;
    const target = id && [...document.querySelectorAll('#chat [data-mid]')].find(x => x.dataset.mid === id);
    if (!target) return toast('Ese mensaje no está cargado ahora mismo. La cita de arriba es lo que decía.', 4500);
    target.scrollIntoView({behavior: 'smooth', block: 'center'});
    target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
    setTimeout(() => target.classList.remove('flash'), 1800);
  },
  msgReact(el, ev){
    ev?.stopPropagation?.();
    const m = S.msgById[el.dataset.id]; if (!m) return;
    const mine = (m.reactions || {})[S.me.id] || '';
    modal(`<h2>Reaccionar</h2><div class="reactpick">${['👍','😀','❤️','💪','🔥','👏'].map(e => `<button type="button" class="${e === mine ? 'on' : ''}" data-e="${e}" aria-label="Reaccionar con ${e}">${e}</button>`).join('')}</div>
      <p class="muted" style="margin-top:10px">Toca otra vez el mismo para quitarlo. La otra persona lo ve en el mensaje.</p>`, (md, close) => {
      md.querySelectorAll('[data-e]').forEach(b => b.onclick = async () => {
        const e = b.dataset.e === mine ? '' : b.dataset.e; b.disabled = true;
        try { const r = await api.reactMessage(m, e); onMsgUpdate({...m, ...r}); close(); }
        catch(err){ toast(err.message, 6000); b.disabled = false; }
      });
    });
  },
  async msgDel(el, ev){
    ev?.stopPropagation?.();
    const m = S.msgById[el.dataset.id]; if (!m || S.me.role !== 'coach') return;
    const que = m.image_path ? 'la imagen' : m.audio_path ? 'el audio' : isVideoName(parseFileMark(m.body)?.name) ? 'el vídeo' : parseFileMark(m.body) ? 'el archivo' : 'el mensaje';
    if (!await confirmBox(`¿Eliminar ${que}?`, 'Desaparece también del chat de la otra persona. No se puede deshacer.', 'Sí, eliminar', true)) return;
    try { await api.deleteMessage(m); onMsgDelete(m); toast('Mensaje eliminado'); } catch(err){ toast(err.message, 6000); }
  },
  msgEdit(el){
    const m = S.msgById[el.dataset.id]; if (!m || m.sender_id !== S.me.id) return;
    modal(`<h2>Editar o eliminar</h2><textarea class="in" id="msgEditTa" rows="6" maxlength="4000" style="margin-top:12px;resize:vertical">${esc(m.body)}</textarea>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn gold" data-x="ok">${icon('check')} Guardar</button></div>
      <button class="btn danger block" data-x="del" style="margin-top:10px">${icon('trash')} Eliminar mensaje</button>`, (md, close) => {
      const ta = md.querySelector('#msgEditTa'); setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 50);
      md.querySelector('[data-x=no]').onclick = close;
      md.querySelector('[data-x=del]').onclick = async () => {
        close();
        if (!await confirmBox('¿Eliminar el mensaje?', 'Desaparece también del chat de la otra persona. No se puede deshacer.', 'Sí, eliminar', true)) return;
        try { await api.deleteMessage(m); onMsgDelete(m); toast('Mensaje eliminado'); } catch(err){ toast(err.message, 5000); }
      };
      md.querySelector('[data-x=ok]').onclick = async e => {
        const body = ta.value.trim(); if (!body || body === m.body){ close(); return; }
        e.target.disabled = true;
        try { const r = await api.editMessage(m.id, body); onMsgUpdate({...m, ...r}); close(); toast('Mensaje editado'); }
        catch(err){ toast(err.message, 5000); e.target.disabled = false; }
      };
    });
  },
  async riskTelegram(el){
    const list = S.cache.riskList || []; if (!list.length) return toast('No hay nadie en ámbar o rojo ahora mismo');
    el.disabled = true;
    try { const r = await api.riskAlert(list);
      toast(r?.demo ? 'En la demo no se envía de verdad. Con la función desplegada te llegaría a Telegram.' : 'Aviso enviado a tu Telegram', 4000);
    } catch(e){ console.warn(e); toast('Todavía no está desplegada la función risk-alert en Supabase. Los pasos están en el resumen de correcciones.', 5000); }
    el.disabled = false;
  },
  habitToggle(el){
    const k = el.dataset.k, t = today(), loc = habLocal();
    loc[t] = {...(loc[t] || {})};
    const cur = S.cache.hab?.hist?.[t]?.[k] === 1 || (loc[t][k] == null && S.cache.hab?.auto?.[k]);
    loc[t][k] = cur ? 0 : 1;
    habLocalSet(loc);
    if (S.cache.hab){ S.cache.hab.hist[t] = {...(S.cache.hab.hist[t] || {}), [k]: loc[t][k]};
      const card = $('#habCard'); if (card) card.outerHTML = habitsCardHTML(S.cache.hab.hist, S.cache.hab.auto); }
    habSync();
    if (!cur) toast('Hecho. Un día más sumando, sin prisa.');
  },
  readinessOpen(){ go('readiness'); },
  readinessFeel(el){
    if (S.me?.status !== 'active') return toast('Tu cuenta está pausada: no se pueden guardar marcas.');
    const loc = rdLocal(), t = today();
    loc[t] = {...(loc[t] || {}), [el.dataset.k]: el.dataset.v};
    rdLocalSet(loc); rdSync();
    render();
  },
  readinessMsg(el, ev){
    ev.stopPropagation();
    go('client', {id: el.dataset.id, tab:'chat', prefill: (S.cache.rdDrafts || {})[el.dataset.id] || ''});
  },
  mealPick(el){
    const p = picksGet(), m = el.dataset.m, o = +el.dataset.o;
    if (p[m] === o) delete p[m]; else p[m] = o;
    try { localStorage.setItem(pickKey(), JSON.stringify(p)); } catch(e){}
    el.parentElement.querySelectorAll('.opt.pick').forEach(x => { const on = x === el && p[m] === o; x.classList.toggle('on', on); x.querySelector('.k').innerHTML = on ? icon('check') : (+x.dataset.o + 1); });
    picksSend();
  },
  swapOpen(el){
    const mi = +el.dataset.m, oi = +el.dataset.o, meal = S.cache.nut?.meals?.[mi]; if (!meal) return;
    // Siempre se parte de la opción del coach; los cambios de hoy van en ch y se recalculan desde el original
    const sw = swapsGet(), ch = sw[mi] && sw[mi].o === oi && sw[mi].ch ? sw[mi].ch : {};
    swapModal(meal.options[oi], {ch, cid: S.me.id, onDone: (txt, how, ch2) => {
      const s = swapsGet(); if (Object.keys(ch2 || {}).length) s[mi] = {o: oi, t: txt, ch: ch2}; else delete s[mi]; swapsSet(s);
      const p = picksGet(); p[mi] = oi; try { localStorage.setItem(pickKey(), JSON.stringify(p)); } catch(e){}
      picksSend(0); render(); toast(Object.keys(ch2 || {}).length ? 'Cambio guardado para hoy' : 'La opción vuelve a ser la del plan');
    }});
  },
  skipOpen(el){ skipModal(+el.dataset.m); },
  async skipUndo(el){ if (!(await confirmBox('Deshacer el reparto', 'Esta comida vuelve a contar como siempre y las demás dejan de llevar el extra.', 'Deshacer'))) return;
    const all = skipGet(); delete all[el.dataset.m]; skipSet(all); picksSend(0); render(); },
  barcodeOpen(){ barcodeModal(); },
  extraDel(el){ const all = extraGet(), arr = all[el.dataset.m] || []; arr.splice(+el.dataset.i, 1);
    if (arr.length) all[el.dataset.m] = arr; else delete all[el.dataset.m]; extraSet(all); picksSend(0); render(); },
  async swapUndo(el){
    const mi = el.dataset.m; if (!(await confirmBox('Deshacer el cambio', 'La opción vuelve a quedar como la puso tu coach.', 'Deshacer'))) return;
    const s = swapsGet(); delete s[mi]; swapsSet(s); picksSend(0); render();
  },
  nutAdapt(){
    const d = S.draft, rs = restrOf(d.client_id); if (!d || !rs.length) return;
    const rows = [], left = new Set();
    d.meals.forEach(m => { if (!Array.isArray(m._opts)) m._opts = [...(m.options || [])];
      m._opts = m._opts.map((o, oi) => { const a = adaptOption(o, rs); a.left.forEach(x => left.add(x));
        if (a.changes.length) rows.push({meal: m.name, oi, ch: a.changes, k0: calcOption(o).k, k1: calcOption(a.txt).k, p0: calcOption(o).p, p1: calcOption(a.txt).p});
        return a.txt; }); });
    render();
    if (!rows.length) return toast('No había nada que cambiar.');
    modal(`<h2>Dieta adaptada ${esc(rs.map(r => RESTR[r].s).join(' y '))}</h2>
      <p class="small muted">Cada alimento se ha cambiado por su sustituto con las mismas kcal. Revisa y guarda el plan para que se quede.</p>
      <div class="list" style="margin-top:10px;max-height:55vh;overflow:auto">${rows.map(x => `<div class="card small"><b>${esc(x.meal)} · opción ${x.oi + 1}</b>
        ${x.ch.map(c => `<div style="margin-top:4px"><span class="muted" style="text-decoration:line-through">${esc(c.from)}</span><br>${esc(c.to)}${Math.round(c.p1 - c.p0) ? ` <span class="${Math.abs(c.p1 - c.p0) >= 5 ? 'swd' : 'muted'}">(proteína ${Math.round(c.p0)} → ${Math.round(c.p1)} g)</span>` : ''}</div>`).join('')}
        <div class="muted" style="margin-top:4px">Opción: ${Math.round(x.k0)} → ${Math.round(x.k1)} kcal · P ${Math.round(x.p0)} → ${Math.round(x.p1)}</div></div>`).join('')}</div>
      ${left.size ? `<div class="card small swwarn" style="margin-top:8px">Sin sustituto automático, cámbialos tú: ${esc([...left].join(', ').toLowerCase())}.</div>` : ''}
      <button class="btn gold block" style="margin-top:12px" data-close>Entendido</button>`, (m, close) => { m.querySelector('[data-close]').onclick = close; });
  },
  avatarPick(){ document.querySelector('[data-avatar]')?.click(); },
  async avatarDel(){ if (!(await confirmBox('Quitar foto de perfil', 'Volverán a salir tus iniciales.', 'Quitar'))) return;
    try { S.me = await api.setAvatar(null) || S.me; toast('Foto quitada'); render(); } catch(e){ toast(e.message); } },
  async notesLibSave(){
    const ta = document.querySelector('textarea[data-rich]'); const text = (ta && ta.value || '').trim();
    if (!text) return toast('Escribe o pega primero las indicaciones');
    modal(`<h2>Guardar indicaciones</h2><p class="small muted">Las tendrás a mano para insertarlas en cualquier plan o plantilla.</p>
      <label class="f" style="margin-top:10px">Nombre<input class="in" id="nlName" maxlength="60" placeholder="Por ejemplo: Progresión RIR 4 semanas"></label>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn" data-x="ok">Guardar</button></div>`, (m, close) => {
      m.querySelector('[data-x=no]').onclick = close;
      m.querySelector('[data-x=ok]').onclick = async () => {
        const name = m.querySelector('#nlName').value.trim() || text.split('\n')[0].replace(/^[#|\s-]+/, '').slice(0, 50) || 'Indicaciones';
        try { await refreshSettings(); const all = notesLib(); const i = all.findIndex(x => x.name === name); const it = {id: i >= 0 ? all[i].id : uid(), name, text};
          if (i >= 0) all[i] = it; else all.push(it); await api.saveSetting('train_notes_lib', JSON.stringify(all)); await refreshSettings(); close(); toast(`Guardadas como "${name}"`); render(); }
        catch(e){ toast(e.message); }
      };
    });
  },
  async notesLibPick(){
    await refreshSettings(); const all = notesLib();
    if (!all.length) return toast('Todavía no tienes indicaciones guardadas. Escribe unas y dale a "Guardar para reutilizar".', 4500);
    modal(`<h2>Indicaciones guardadas</h2><p class="small muted">Se añaden al final de las indicaciones del plan.</p>
      <div class="list" style="margin-top:10px">${all.map(x => `<div class="card"><div class="row between" style="gap:8px"><b>${esc(x.name)}</b>
        <span class="row" style="gap:6px"><button class="btn sm" data-nl="${esc(x.id)}">Insertar</button><button class="mini bad" data-nldel="${esc(x.id)}" aria-label="Borrar">${icon('trash')}</button></span></div>
        <div class="tiny" style="margin-top:6px;max-height:140px;overflow:hidden">${notesHTML(x.text)}</div></div>`).join('')}</div>
      <button class="btn light block" style="margin-top:12px" data-x="no">Cerrar</button>`, (m, close) => {
      m.querySelector('[data-x=no]').onclick = close;
      m.addEventListener('click', async e => {
        const a = e.target.closest('[data-nl]'), d = e.target.closest('[data-nldel]');
        if (a){ const x = all.find(y => y.id === a.dataset.nl); const ta = document.querySelector('textarea[data-rich]'); if (!x || !ta) return;
          ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + x.text; ta.dispatchEvent(new Event('input', {bubbles: true})); close(); toast(`"${x.name}" insertadas`); }
        if (d){ const x = all.find(y => y.id === d.dataset.nldel); if (!x) return; close();
          if (!(await confirmBox('Borrar indicaciones guardadas', `Se borrará "${x.name}". Los planes que ya las tienen no cambian.`, 'Borrar', true))) return;
          await api.saveSetting('train_notes_lib', JSON.stringify(notesLib().filter(y => y.id !== x.id))); await refreshSettings(); toast('Borradas'); render(); }
      });
    });
  },
  optSwap(el){
    const mi = +el.dataset.m, oi = +el.dataset.o, m = S.draft?.meals?.[mi]; if (!m) return;
    if (!Array.isArray(m._opts)) m._opts = [...(m.options || [])];
    swapModal(m._opts[oi], {coach: true, cid: S.draft.client_id, onDone: (txt, how) => {
      if (how === 'add') m._opts.splice(oi + 1, 0, txt); else m._opts[oi] = txt;
      render(); toast(how === 'add' ? 'Opción nueva añadida. Guarda el plan para que se quede.' : 'Opción cambiada. Guarda el plan para que se quede.', 3500);
    }});
  },
  async progSave(){
    const box = $('#progBox'), v = box.querySelector('input[name=prog]:checked')?.value;
    const name = v === '__other' ? box.querySelector('[name=other]').value.trim() : v;
    if (!name) return toast('Elige un programa');
    try { await refreshSettings(); const all = progAll(); all[S.p.id] = name; await api.saveSetting('client_program', JSON.stringify(all)); await refreshSettings(); toast('Programa guardado'); render(); } catch(e){ toast(e.message); }
  },
  async progClear(){
    try { await refreshSettings(); const all = progAll(); delete all[S.p.id]; await api.saveSetting('client_program', JSON.stringify(all)); await refreshSettings(); toast('Programa quitado'); render(); } catch(e){ toast(e.message); }
  },
  playVid: el => playVideo(el.dataset.url, el.dataset.title || el.closest('.exs')?.querySelector('.exs-head b')?.textContent || ''),
  async checkinSave(el){
    const d = S.draft, K = ['weight_kg','waist_cm','hip_cm','body_fat','visceral_fat','muscle_kg','chest_cm','arm_cm','thigh_cm', ...BIA_K];
    const m = {id: d.id, client_id: d.client_id, date: d.date, sleep: d.sleep, stress: d.stress, energy: d.energy};
    K.forEach(k => m[k] = num(d[k]));
    if (m.weight_kg == null && m.waist_cm == null) return toast('Apunta al menos tu peso o tu cintura');
    if ([d.diet, d.sleep, d.stress, d.energy].some(v => v == null)) return toast('Puntúa dieta, sueño, estrés y energía del 1 al 10');
    m.notes = [`Dieta ${d.diet}/10`, d.comment.trim()].filter(Boolean).join('\n');
    el.disabled = true; el.textContent = 'Enviando...';
    try {
      const r = await saveOrQueue('metric', m);
      const photos = Object.entries(S.ckPhotos || {}); let up = 0, photoErr = '';
      for (const [pose, f] of photos){
        try { el.textContent = `Subiendo fotos ${up + 1} de ${photos.length}`; await api.uploadPhoto({id: uid(), client_id: d.client_id, date: d.date, pose}, await preparePhoto(f)); up++; }
        catch(e){ photoErr = isNetErr(e) ? 'sin conexión' : (e && e.message) || 'error desconocido'; upDiag('subiendo la foto del check-in', f, e); }
      }
      let biaUp = '';
      if (S.ckBia){ try { el.textContent = 'Subiendo la captura de la báscula'; await api.sendScaleCapture(d.client_id, S.me.id, S.ckBia); biaUp = 'Captura de la báscula: en el chat'; }
        catch(e){ biaUp = `Captura de la báscula: no se ha podido subir (${isNetErr(e) ? 'sin conexión' : (e && e.message) || 'error'})`; } }
      const p = d._prev, dw = p && m.weight_kg != null ? m.weight_kg - num(p.weight_kg) : null;
      const line = (l, v, u, pv) => v == null ? null : `${l}: ${fmtNum(v)} ${u}${pv != null ? ` (${v - num(pv) === 0 ? '±0' : sign(v - num(pv))})` : ''}`;
      await refreshSettings(); // fecha de inicio al día por si el coach la acaba de poner
      const body = [checkinTitle(d.client_id, d.date),
        line('Peso', m.weight_kg, 'kg', p?.weight_kg), line('Cintura', m.waist_cm, 'cm', p?.waist_cm), line('Cadera', m.hip_cm, 'cm', p?.hip_cm),
        (bia => bia.length ? `Báscula: ${bia.join(' · ')}` : null)([['body_fat','Grasa','%'],['visceral_fat','Visceral',''],['muscle_kg','Masa muscular','kg'], ...BIA_X].filter(([k]) => m[k] != null).map(([k, l, u]) => `${l} ${fmtNum(m[k])}${u ? ' ' + u : ''}`)),
        trainingOn() ? `Entrenos 7 días: ${d._n7}` : null, `Dieta ${d.diet}/10 · Sueño ${d.sleep}/10 · Estrés ${d.stress}/10 · Energía ${d.energy}/10`,
        up ? `Fotos: ${up}` : null, biaUp || null, photoErr ? `Fotos: no se han podido subir (${photoErr})` : null, d.comment.trim() ? `\n${d.comment.trim()}` : null].filter(Boolean).join('\n');
      const msgRow = {id: uid(), client_id: d.client_id, sender_id: S.me.id, body};
      el.textContent = 'Enviando el mensaje a tu coach';
      let msgState = await sendCheckinMsg(msgRow);
      while (msgState === 'failed'){
        const again = await confirmBox('El mensaje no ha llegado', 'Tus medidas están guardadas, pero el mensaje del check-in no se ha podido enviar a tu coach. ¿Lo reintentamos ahora?', 'Reintentar envío');
        if (!again) break;
        el.textContent = 'Reenviando el mensaje...';
        msgState = await sendCheckinMsg(msgRow);
      }
      toast(msgState === 'failed' ? 'Medidas guardadas, pero el mensaje no se ha enviado. Se reintentará al abrir la app; si no llega, avisa a tu coach.'
        : photoErr ? `Check-in enviado, pero alguna foto no se ha subido (${photoErr}). Súbela luego en Progreso.`
        : (r._pending || msgState === 'pending') ? 'Guardado en el móvil. Se enviará al volver la conexión.'
        : (dw != null && dw < 0 ? '¡Check-in enviado! Vas por buen camino' : '¡Check-in enviado!'), msgState === 'failed' ? 7000 : 4000);
      S.ckPhotos = {}; S.ckBia = null; S.stack = []; go('today', {}, false);
    } catch(e){ toast(e.message); el.disabled = false; el.textContent = 'Enviar check-in'; }
  },
  async payTransfer(){
    const b = await api.billing(S.me.id).catch(() => null); if (!b) return;
    const sp = planSplit(b, await api.payments(S.me.id).catch(() => null));
    modal(`<h2>Pago por transferencia</h2><p class="small muted" style="margin:4px 0 12px">${esc(b.plan_name)}, ${esc(priceTxt(b))}.</p>${sp ? splitListHTML(sp) : ''}${transferHTML(b, S.me.full_name, sp)}
      <button class="btn light block" data-x="ok" style="margin-top:14px">Cerrar</button>`, (m, close) => m.querySelector('[data-x=ok]').onclick = close);
  },
  async copyIban(){ const v = ibanClean(payCfg().iban); try { await navigator.clipboard.writeText(v); toast('IBAN copiado'); } catch(e){ toast('Mantén pulsado el IBAN para copiarlo'); } },
  async planFromDoc(el){
    const d = (S.cache.docs || []).find(x => x.id === el.dataset.id); if (!d) return;
    el.disabled = true; toast('Leyendo el PDF', 15000);
    try {
      const urls = await api.fileUrls([d.path]); if (!urls[d.path]) throw new Error('No se ha podido abrir el PDF guardado. Recarga la app e inténtalo otra vez.'); const res = await fetch(urls[d.path]); if (!res.ok) throw new Error('No se ha podido descargar el PDF (error ' + res.status + ').');
      const imp = await planFromPdf(new Uint8Array(await res.arrayBuffer()), d.name + '.pdf');
      $('#toast')?.classList.remove('show'); await offerImport(imp, S.p.id, d.name);
    } catch(e){ toast(isNetErr(e) ? 'Sin conexión. Inténtalo de nuevo.' : pdfErrMsg(e), 7000); }
    el.disabled = false;
  },
  welcomePreview: async () => { const f = $('#fWelcome'); showWelcome({title: f.title.value || WELCOME_DEFAULT.title, body: f.body.value || WELCOME_DEFAULT.body}, 'Ana García', () => setTimeout(() => showWelcome({title: f.title.value || WELCOME_NUTRI_DEFAULT.title, body: f.nbody.value || WELCOME_NUTRI_DEFAULT.body}, 'Ana García (solo nutrición)'), 300)); },
  logSummary: el => go('logSummary', {id: el.dataset.id, cid: el.dataset.cid}),
  mscale: el => { S.draft[el.dataset.k] = +el.dataset.v; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); },
  async metricSave(el){
    const m = {...S.draft}; ['weight_kg','height_cm','waist_cm','hip_cm','chest_cm','arm_cm','thigh_cm','body_fat','visceral_fat','muscle_kg', ...BIA_K].forEach(k => m[k] = num(m[k]));
    if (['weight_kg','waist_cm','hip_cm','body_fat','visceral_fat','muscle_kg','sleep', ...BIA_K].every(k => m[k] == null)) return toast('Apunta al menos una medida');
    if (m.height_cm != null && num(S.me.height_cm) !== m.height_cm) api.updateProfile(S.me.id, {height_cm: m.height_cm}, false).then(p => { if (p) S.me = p; }).catch(() => {});
    el.disabled = true;
    try { const r = await saveOrQueue('metric', m); toast(r._pending ? 'Guardado en el móvil. Se enviará al volver la conexión.' : 'Medidas guardadas'); S.stack = []; go('progress', {}, false); }
    catch(e){ toast(e.message); el.disabled = false; }
  },
  pmetric: el => { S.p.metric = el.dataset.v; render(); },
  tday: el => { S.p.tday = el.dataset.v; render(); },
  async delLog(el){ if (!(await confirmBox('Borrar entreno', 'Se borrará este entreno del historial.', 'Borrar', true))) return; await api.deleteLog(el.dataset.id); toast('Entreno borrado'); render(); },
  cmpPose: el => { S.p.cmpPose = el.dataset.v; S.p.cmpA = S.p.cmpB = null; render(); },
  photoNew: () => photoModal(curCid()),
  biaNew: () => biaModal(curCid()),
  imgView(el){ const u = el.getAttribute('src'); if (!u) return; modal(`<img src="${esc(u)}" alt="Foto" style="width:100%;max-height:78dvh;object-fit:contain;border-radius:10px;display:block"><div class="grid2" style="margin-top:12px"><a class="btn light" href="${esc(u)}" target="_blank" rel="noopener">Abrir original</a><button class="btn gold" data-x="no">Cerrar</button></div>`, (m, close) => { m.querySelector('[data-x=no]').onclick = close; }, {cls: 'side', esc: true}); },
  dumpProgress: el => dumpProgressModal(el.dataset.id),
  async biaFromMsg(el){
    const m = S.msgById[el.dataset.id]; if (!m || !m.image_path) return;
    const url = CHATIMG[m.image_path] || (await api.fileUrls([m.image_path]).catch(() => ({})))[m.image_path];
    if (!url) return toast('No se ha podido abrir la foto');
    try { const blob = await (await fetch(url)).blob(); biaModal(m.client_id, blob, (m.created_at || '').slice(0, 10) || today()); }
    catch(e){ toast('No se ha podido abrir la foto'); }
  },
  photoView: el => {
    const p = (S.cache.photos || []).find(x => x.id === el.dataset.id); if (!p) return;
    const u = (S.cache.urls || {})[p.path];
    modal(`${u ? `<img src="${esc(u)}" style="width:100%;border-radius:12px;display:block" alt="">` : ''}
      <div class="row between" style="margin-top:10px"><div><b>${esc(cap(p.pose))}</b><div class="small muted">${esc(fmtDate(p.date, {day:'numeric', month:'long', year:'numeric'}))}</div></div>
      <button class="btn sm danger" data-x="del">${icon('trash')} Borrar</button></div>
      ${S.me.role === 'coach' ? `<button class="btn light block" data-x="move" style="margin-top:12px">${icon('chat')} Mover al chat</button>` : ''}
      <button class="btn light block" data-x="ok" style="margin-top:12px">Cerrar</button>`, (m, close) => {
      m.querySelector('[data-x=ok]').onclick = close;
      const mv = m.querySelector('[data-x=move]');
      if (mv) mv.onclick = async () => { close();
        if (!(await confirmBox('Mover al chat', 'La foto saldrá de Fotos de progreso y quedará en el chat con tu cliente. No se borra.', 'Mover al chat'))) return;
        try { await api.movePhotoToChat(p, S.me.id); toast('Foto movida al chat'); render(); }
        catch(e){ toast(isNetErr(e) ? 'Sin conexión. Inténtalo con internet.' : `No se ha podido mover: ${e.message || 'error'}`, 6000); } };
      m.querySelector('[data-x=del]').onclick = async () => { close(); if (!(await confirmBox('Borrar foto', S.me.role === 'coach' ? 'Irá a la papelera 30 días. Podrás restaurarla desde Perfil › Papelera de fotos.' : 'Dejará de verse en tu progreso. Tu coach podrá recuperarla durante 30 días si fue un error.', 'Borrar', true))) return;
        try { await api.deletePhoto(p); toast('Foto enviada a la papelera'); render(); }
        catch(e){ toast(`No se ha podido borrar: ${e.message || 'error'}`, 6000); } };
    });
  },
  async docDel(el){
    const d = (S.cache.docs || []).find(x => x.id === el.dataset.id); if (!d) return;
    if (!(await confirmBox('Borrar PDF', `Se borrará "${d.name}" y tu cliente dejará de verlo.`, 'Borrar', true))) return;
    await api.deleteDoc(d); toast('PDF borrado'); render();
  },
  async payNow(el){
    el.disabled = true; const t = el.innerHTML; el.textContent = 'Abriendo pago seguro';
    try {
      const r = await api.checkout();
      if (r && r.demo){ toast('Demo: pago simulado. En la app real se abre la página segura de Stripe.', 3500); render(); return; }
      if (r && r.url) location.href = r.url; else throw new Error('No se ha podido abrir el pago');
    } catch(e){ toast(e.message); el.disabled = false; el.innerHTML = t; }
  },
  async payPortal(el){
    el.disabled = true;
    try {
      const r = await api.portal();
      if (r && r.demo){ toast('Demo: en la app real se abre la página segura de Stripe para cambiar la tarjeta, ver recibos o cancelar.', 4000); el.disabled = false; return; }
      if (r && r.url) location.href = r.url; else throw new Error('No se ha podido abrir la gestión de pagos');
    } catch(e){ toast(e.message); el.disabled = false; }
  },
  async removePlan(el){
    const cid = S.p.id, b = S.cache.billing;
    if (el.dataset.sub === '1'){
      return modal(`<h2>Primero cancela la suscripción</h2><p class="muted">Este cliente tiene una suscripción en marcha y Stripe le seguiría cobrando. Pulsa <b>Ver en Stripe</b>, cancela su suscripción y después ya podrás quitarle el plan aquí.</p><button class="btn block" data-x="ok" style="margin-top:12px">Entendido</button>`, (m, close) => { m.querySelector('[data-x=ok]').onclick = close; });
    }
    if (!(await confirmBox('Quitar plan de pago', 'El cliente dejará de ver el botón Pagar. El historial de pagos se conserva y podrás ponerle otro plan cuando quieras.', 'Quitar plan', true))) return;
    await api.saveBilling({client_id: cid, plan_name: null, amount_cents: null, currency: 'eur', period: (b && b.period) || 'month', manual_until: null});
    toast('Plan quitado'); render();
  },
  async delPayment(el){ if (!(await confirmBox('Borrar pago', 'Se borrará este pago apuntado a mano.', 'Borrar', true))) return; await api.deletePayment(el.dataset.id); toast('Pago borrado'); render(); },
  async editMetric(el){
    const mets = await api.metrics(curCid()).catch(() => []), m0 = mets.find(x => x.id === el.dataset.id); if (!m0) return toast('No encuentro ese registro');
    metricModal(m0);
  },
  async metricAdd(el){
    // Revisión con fecha libre (para pasar revisiones atrasadas y tener el progreso completo)
    const cid = el.dataset.id, mets = await api.metrics(cid).catch(() => []);
    metricModal({id: uid(), client_id: cid, date: today(), notes: '', _new: true}, false, mets);
  },
  async startMetric(el){
    // Medidas de inicio: un registro con la fecha de inicio para que la gráfica arranque ahí
    const cid = el.dataset.id, [mets, c] = await Promise.all([api.metrics(cid).catch(() => []), api.profile(cid).catch(() => ({}))]);
    let m0 = startMetric(mets);
    if (!m0){ const ds = [...mets.map(m => m.date), (c.created_at || '').slice(0, 10)].filter(Boolean).sort();
      m0 = {id: uid(), client_id: cid, date: ds[0] || today(), notes: 'Medidas de inicio', _new: true}; }
    metricModal(m0, true, mets);
  },
  async delMetric(el){ if (!(await confirmBox('Borrar medidas', 'Se borrará este registro.', 'Borrar', true))) return; await api.deleteMetric(el.dataset.id); toast('Registro borrado'); render(); },
};
function metricModal(m0, start = false, mets = []){
    const F = [['weight_kg','Peso','kg'],['height_cm','Altura','cm'],['waist_cm','Cintura','cm'],['hip_cm','Cadera','cm'],['chest_cm','Pecho','cm'],['arm_cm','Brazo','cm'],['thigh_cm','Muslo','cm'],
      ['body_fat','Grasa','%'],['visceral_fat','Grasa visceral',''],['muscle_kg','Masa muscular','kg'], ...BIA_X.map(([k, l, u]) => [k, l, u])];
    const val = v => v == null || v === '' ? '' : String(v).replace('.', ',');
    const sc = (k, l) => `<label class="f">${l} (1-10)<input class="in" inputmode="numeric" data-mk="${k}" value="${val(m0[k])}"></label>`;
    const first = mets.filter(m => m.id !== m0.id).map(m => m.date).sort()[0];
    const fresh = !start && m0._new;
    // Panel lateral izquierdo (clase side): en pantallas anchas el chat queda visible a la derecha;
    // en móvil ocupa la pantalla y se desplaza con scroll, sin ventana en medio.
    modal(`<div class="row between" style="align-items:flex-start"><h2 style="margin:0">${start ? 'Medidas de inicio' : fresh ? 'Añadir revisión' : 'Editar medidas'}</h2><button class="mini" data-x="x" aria-label="Cerrar">${icon('x')}</button></div>
      ${fresh ? `<p class="small muted" style="margin:4px 0 0">Elige la fecha de la revisión: puede ser de días o meses atrás. Se coloca en su sitio en la tabla y en las gráficas.</p>` : ''}
      ${start ? `<p class="small muted" style="margin:4px 0 0">La gráfica empezará en esta fecha con estos datos.${first ? ` Pon una fecha igual o anterior a su primer registro (${fmtDate(first, {day: 'numeric', month: 'short', year: 'numeric'})}).` : ''}</p>` : ''}
      <label class="f" style="margin:8px 0">${start ? 'Fecha de inicio' : 'Fecha'}<input class="in" type="date" data-mk="date" value="${esc(m0.date)}"></label>
      <label class="upl" style="display:block;margin:10px 0"><input type="file" accept="image/*,.heic,.heif" id="metricBiaFile" hidden><span class="upl-box" data-prev="metric-bia" style="aspect-ratio:auto;min-height:96px">${icon('camera')}<b>Añadir captura de la báscula</b><small>Bioimpedancia: leo peso y datos y te relleno la revisión</small></span></label>
      <div id="metricBiaStatus" class="small muted" style="margin:-2px 0 8px"></div>
      <div class="grid2">${F.map(([k, l, u]) => `<label class="f">${l}${u ? ` (${u})` : ''}<input class="in" inputmode="decimal" data-mk="${k}" value="${esc(val(m0[k]))}"></label>`).join('')}</div>
      <div class="grid3" style="margin-top:8px">${sc('sleep','Sueño')}${sc('stress','Estrés')}${sc('energy','Energía')}</div>
      <label class="f" style="margin-top:8px">Notas<textarea class="in" data-mk="notes" rows="2">${esc(m0.notes || '')}</textarea></label>
      <div class="grid2" style="margin-top:14px"><button class="btn light" data-x="no">Cancelar</button><button class="btn gold" data-x="ok">Guardar cambios</button></div>`, (md, close) => {
      md.querySelector('[data-x=no]').onclick = close;
      md.querySelector('[data-x=x]').onclick = close;
      const ok = md.querySelector('[data-x=ok]'), status = md.querySelector('#metricBiaStatus');
      // Captura de báscula/bioimpedancia: mismo OCR que «Pasar a medidas»; rellena los campos y quedan editables antes de guardar.
      md.querySelector('#metricBiaFile').onchange = async e => {
        const inp = e.target, orig = inp.files && inp.files[0];
        const blob = await pickPhoto(inp, md.querySelector('[data-prev=metric-bia]'), 2000);
        if (!blob) return;
        ok.disabled = true; status.textContent = 'Leyendo la captura… (la primera vez tarda unos segundos)';
        let vals = {};
        try { vals = await biaFromImage(orig || blob).catch(() => biaFromImage(blob)); }
        catch(err){ toast(err.message || 'No he podido leer la captura', 5000); }
        let n = 0;
        Object.entries(vals).forEach(([k, v]) => { const i = md.querySelector(`[data-mk="${k}"]`); if (i && v != null){ i.value = val(v); n++; } });
        status.textContent = n ? `He leído ${n} dato${n === 1 ? '' : 's'}: ${biaSummary(vals)}. Revísalos y corrige lo que haga falta antes de guardar.` : 'No he encontrado datos en la captura. Escríbelos a mano o prueba con otra captura.';
        ok.disabled = false;
      };
      ok.onclick = async () => {
        let row = {...m0}; delete row._pending; delete row._new;
        md.querySelectorAll('[data-mk]').forEach(i => { const k = i.dataset.mk;
          if (k === 'date') row.date = i.value || m0.date; else if (k === 'notes') row.notes = i.value.trim();
          else if (['sleep','stress','energy'].includes(k)){ const v = parseInt(i.value); row[k] = v >= 1 && v <= 10 ? v : null; }
          else row[k] = num(i.value); });
        if (start){ if (!/inicio|partida/i.test(row.notes || '')) row.notes = ('Medidas de inicio. ' + (row.notes || '')).trim(); }
        if ((start || fresh) && F.every(([k]) => row[k] == null)) return toast('Apunta al menos una medida');
        // Si ya hay una revisión ese día, se completa esa en vez de duplicar la fecha
        const same = (start || fresh) ? mets.find(x => x.id !== row.id && x.date === row.date) : null;
        if (same){ const merged = {...same}; Object.entries(row).forEach(([k, v]) => { if (k !== 'id' && v != null && v !== '') merged[k] = v; }); row = merged; }
        ok.disabled = true; ok.textContent = 'Guardando…';
        try { await api.saveMetric(row); close(); toast(start ? 'Medidas de inicio guardadas' : fresh ? 'Revisión añadida' : 'Medidas actualizadas'); render(); }
        catch(e){ ok.disabled = false; ok.textContent = 'Guardar cambios'; toast(isNetErr(e) ? 'Sin conexión. Inténtalo con internet.' : `No se ha podido guardar: ${e.message || 'error'}`, 6000); }
      };
    }, {cls: 'side metric-side', esc: true});
}
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const fn = ACT[el.dataset.act]; if (!fn) return;
  if (el.tagName === 'A' || el.tagName === 'BUTTON') e.preventDefault();
  try { await fn(el, e); } catch(err){ console.error(err); toast(isNetErr(err) ? 'Sin conexión. Inténtalo de nuevo.' : (err.message || 'Error')); }
});

/* =====================================================================
   Formulario de inicio (valoración) · el cliente nuevo lo rellena antes de usar la app
   Tabla intake_forms: {client_id, answers (jsonb), step, status 'draft' | 'submitted', submitted_at}.
   Obligatorio si no lo ha enviado y no tiene plan activo; el coach puede pedirlo o quitarlo en la Ficha
   (ajuste intake_mode {clientId: 'ask' | 'skip'}).
   ===================================================================== */
const NONE = ['Ninguna', 'Ninguno', 'Nada de esto', 'Bien, sin problemas'];
const PARQ = [
  'Algún médico te ha dicho que tienes un problema de corazón o que solo hagas ejercicio con supervisión médica',
  'Sientes dolor en el pecho cuando haces esfuerzo',
  'En el último mes has tenido dolor en el pecho sin hacer esfuerzo',
  'Pierdes el equilibrio por mareos o te has desmayado alguna vez',
  'Tienes la tensión alta y no está controlada',
  'Tienes algún problema de huesos o articulaciones que pueda empeorar con el ejercicio',
];
const ALERG = ['Celiaquía (sin gluten estricto)', 'Sensibilidad al gluten no celíaca', 'Intolerancia a la lactosa', 'Alergia a la proteína de la leche', 'Alergia al huevo',
  'Alergia a frutos secos o cacahuete', 'Alergia al pescado o al marisco', 'Alergia a la soja', 'Intolerancia a la fructosa o al sorbitol', 'SIBO o colon irritable (dieta baja en FODMAP)', 'Otra', 'Ninguna'];
const isMujer = a => a.sex === 'Mujer';
const anyBut = k => a => (a[k] || []).some(x => !NONE.includes(x));
const IF_DEFAULT = [
  {t: 'Tú y tu objetivo', f: [
    {k: 'birth_date', t: 'date', l: 'Fecha de nacimiento', req: 1},
    {k: 'sex', t: 'radio', l: 'Sexo', o: ['Mujer', 'Hombre'], req: 1},
    {k: 'phone', t: 'text', l: 'Teléfono'},
    {k: 'city', t: 'text', l: 'Ciudad / País'},
    {k: 'job', t: 'text', l: 'Profesión'},
    {k: 'instagram', t: 'text', l: 'Usuario de Instagram', ph: '@tuusuario'},
    {k: 'goals', t: 'checks', l: 'Objetivo principal (puedes marcar más de uno)', req: 1, o: ['Perder grasa / barriga', 'Ganar músculo', 'Ganar fuerza', 'Perder grasa y ganar músculo',
      'Mejorar salud o analíticas', 'Rendimiento deportivo', 'Más energía y mejores digestiones', 'Llevarme mejor con la comida', 'Otro']},
    {k: 'why', t: 'area', l: '¿Qué quieres conseguir en estos 3 meses y por qué ahora?', req: 1},
    {k: 'event', t: 'radio', l: '¿Tienes una competición o evento con fecha?', o: ['Sí', 'No'], req: 1},
    {k: 'event_name', t: 'text', l: '¿Cuál?', ph: 'HYROX Madrid, boda, viaje...', c: {k: 'event', v: ['Sí']}},
    {k: 'event_date', t: 'date', l: 'Fecha', c: {k: 'event', v: ['Sí']}},
    {k: 'commit', t: 'scale', l: 'Compromiso real (1 poco, 10 total)', req: 1},
    {k: 'block', t: 'area', l: '¿Qué crees que te ha frenado hasta ahora?'},
    {k: 'source', t: 'radio', l: '¿Cómo me has conocido?', o: ['Instagram', 'TikTok', 'Facebook', 'Recomendación de un cliente', 'Otro']},
    {k: 'trainer', t: 'radio', l: '¿Entrenas ahora con alguien?', o: ['Sí, contigo', 'Sí, con otro entrenador', 'Entreno por mi cuenta', 'No entreno']},
  ]},
  {t: 'Salud y seguridad', f: [
    {t: 'info', l: 'Antes de entrenar necesito saber si hay algo que deba tener en cuenta. Contesta Sí o No a cada pregunta.'},
    ...PARQ.map((l, i) => ({k: 'parq' + i, t: 'yn', l, req: 1})),
    {k: 'pat', t: 'checks', l: 'Enfermedades diagnosticadas', req: 1, o: ['Diabetes tipo 1', 'Diabetes tipo 2', 'Hipertensión', 'Colesterol o triglicéridos altos', 'Hipotiroidismo', 'Hipertiroidismo',
      'SOP', 'Anemia', 'Enfermedad cardiovascular', 'Enfermedad renal', 'Hígado graso', 'TCA (trastorno de la conducta alimentaria)', 'Ansiedad / Depresión', 'Otra', 'Ninguna']},
    {k: 'pat_det', t: 'area', l: 'Cuéntame un poco más (desde cuándo, si está controlada, quién te la lleva)', c: {k: 'pat', any: 1}},
    {k: 'alerg', t: 'checks', l: 'Alergias, intolerancias y dietas especiales', req: 1, o: ALERG},
    {k: 'alerg_det', t: 'area', l: '¿Qué te pasa si lo comes? (aunque sea poca cantidad)', c: {k: 'alerg', any: 1}},
    {k: 'med', t: 'checks', l: 'Medicación que tomas ahora', req: 1, o: ['Ozempic / Wegovy / Mounjaro (GLP-1)', 'Metformina', 'Tiroides (Eutirox...)', 'Tensión o betabloqueantes',
      'Antidepresivos o ansiolíticos', 'Anticonceptivos hormonales', 'Terapia hormonal (menopausia o testosterona)', 'Otra', 'Ninguna']},
    {k: 'med_det', t: 'area', l: 'Nombre y dosis de la medicación, y suplementos que tomas (proteína, creatina, vitaminas...)'},
    {k: 'mujer', t: 'checks', l: 'Si eres mujer', o: ['Embarazo', 'Lactancia', 'Menopausia / Perimenopausia', 'Ciclo irregular', 'Reglas muy dolorosas', 'Nada de esto'], req: 1, c: {k: 'sex', v: ['Mujer']}},
    {k: 'digest', t: 'checks', l: '¿Cómo vas de digestiones? (lo que te pase a menudo)', req: 1, o: ['Bien, sin problemas', 'Hinchazón o gases', 'Estreñimiento', 'Diarrea o tránsito rápido', 'Ardor o reflujo', 'Pesadez después de comer']},
    {k: 'family', t: 'text', l: 'Enfermedades en tu familia directa (diabetes, colesterol, corazón...)'},
    {k: 'blood', t: 'radio', l: '¿Tienes una analítica de sangre del último año?', o: ['Sí, te la envío', 'No']},
    {t: 'info', l: 'Si tienes alguna enfermedad o tomas medicación, el plan se adapta a ello, pero no sustituye a tu médico. Cualquier cambio en tu tratamiento lo hablas con él.'},
  ]},
  {t: 'Medidas y fotos', f: [
    {t: 'info', l: 'Estas son tus primeras medidas de inicio. Pésate en ayunas, después de ir al baño. Mide la cintura a la altura del ombligo. Las fotos iniciales van aquí mismo, junto con estas medidas y el mismo día, para que todo cuadre desde el principio.'},
    {k: 'height_cm', t: 'num', l: 'Altura (cm)', req: 1},
    {k: 'weight', t: 'num', l: 'Peso actual (kg)', req: 1},
    {k: 'weight_goal', t: 'num', l: 'Peso objetivo (kg)'},
    {k: 'weight_max', t: 'num', l: 'Peso máximo que has tenido (kg)'},
    {k: 'waist', t: 'num', l: 'Cintura (cm)'},
    {k: 'hip', t: 'num', l: 'Cadera (cm)'},
    {k: 'body_fat', t: 'num', l: '% de grasa (si lo sabes)'},
    {k: 'visceral', t: 'num', l: 'Grasa visceral (si lo sabes)'},
    {k: 'w_trend', t: 'radio', l: 'Tu peso en el último año', o: ['Estable', 'He subido', 'He bajado', 'Sube y baja mucho']},
    {k: 'tools', t: 'checks', l: 'Tengo en casa', o: ['Báscula', 'Báscula de bioimpedancia', 'Cinta métrica', 'Báscula de cocina']},
    {k: 'photos', t: 'photos', l: 'Fotos iniciales de partida: de frente, de perfil y de espalda. En la de perfil, levanta los brazos hacia adelante, extendidos al frente, no hacia arriba, para que no te tapen la barriga. Que se te vea la barriga entera, desde la pelvis hasta el abdomen, con buena luz y ropa ajustada que no la tape. Súbelas aquí, con tus primeras medidas de inicio. Solo las vemos tú y yo.'},
  ]},
  {t: 'Tu día a día y tu entreno', f: [
    {k: 'work_h', t: 'text', l: 'Horario de trabajo', ph: 'De 8 a 15, a turnos...'},
    {k: 'wake', t: 'time', l: 'Hora de levantarte'},
    {k: 'bed', t: 'time', l: 'Hora de acostarte'},
    {k: 'work_type', t: 'checks', l: 'Tu trabajo es', o: ['Sentado casi todo el día', 'De pie o en movimiento', 'Físico / exigente', 'A turnos', 'Teletrabajo']},
    {k: 'sleep_h', t: 'num', l: 'Horas de sueño', req: 1},
    {k: 'sleep_q', t: 'scale', l: 'Calidad del sueño (1 fatal, 10 genial)', req: 1},
    {k: 'wakeups', t: 'radio', l: '¿Te despiertas por la noche?', o: ['No', 'A veces', 'Casi todas las noches']},
    {k: 'stress', t: 'scale', l: 'Estrés (1 nada, 10 mucho)', req: 1},
    {k: 'energy', t: 'scale', l: 'Energía (1 sin fuerzas, 10 a tope)', req: 1},
    {k: 'steps', t: 'num', l: 'Pasos al día (aproximado)'},
    {k: 'extra', t: 'checks', l: 'Además', o: ['Hijos pequeños a cargo', 'Viajo a menudo', 'Como fuera a menudo', 'Mucho café o té', 'Fumo']},
    {k: 'phone_os', t: 'radio', l: 'Tu móvil', o: ['iPhone', 'Android']},
    {k: 'sport', t: 'area', l: '¿Qué deporte haces ahora y cuántos días? (fuerza, HYROX, running, pádel...)', req: 1, ph: 'Si ahora no haces nada, pon "nada"'},
    {k: 'train_days', t: 'radio', l: 'Días de entreno a la semana', o: ['Ninguno', '1-2', '3-4', '5 o más']},
    {k: 'train_dur', t: 'radio', l: 'Duración media de cada sesión', o: ['Menos de 45 min', '45-60 min', '60-90 min', 'Más de 90 min']},
    {k: 'train_time', t: 'radio', l: '¿A qué hora sueles entrenar?', o: ['Mañana', 'Mediodía', 'Tarde', 'Noche', 'No entreno']},
    {k: 'fasted', t: 'radio', l: '¿Entrenas en ayunas?', o: ['Sí', 'No', 'A veces']},
    {k: 'exp', t: 'radio', l: 'Experiencia con pesas', o: ['Nunca he entrenado con pesas', 'Menos de 1 año', '1-3 años', 'Más de 3 años'], req: 1, tr: 1},
    {k: 'place', t: 'radio', l: '¿Dónde vas a entrenar?', o: ['Gimnasio', 'En casa', 'Los dos'], req: 1, tr: 1},
    {k: 'material', t: 'area', l: '¿Qué material tienes en casa?', ph: 'Mancuernas de 2 a 20 kg, banco, gomas...', tr: 1, c: {k: 'place', v: ['En casa', 'Los dos']}},
    {k: 'days_av', t: 'radio', l: 'Días que puedes entrenar de verdad', o: ['2', '3', '4', '5 o más'], req: 1, tr: 1},
    {k: 'time_av', t: 'radio', l: 'Tiempo por sesión', o: ['30-45 min', '45-60 min', '60-90 min', 'Más de 90 min'], req: 1, tr: 1},
    {k: 'injuries', t: 'area', l: 'Lesiones, dolores u operaciones (ahora o antes) y movimientos que te molestan', req: 1, tr: 1, ph: 'Si no tienes, pon "ninguna"'},
    {k: 'ex_like', t: 'area', l: 'Ejercicios que te gustan', tr: 1},
    {k: 'ex_hate', t: 'area', l: 'Ejercicios que odias o no puedes hacer', tr: 1},
  ]},
  {t: 'Cómo comes ahora', f: [
    {k: 'meals_n', t: 'radio', l: 'Comidas al día', o: ['1-2', '3', '4', '5 o más'], req: 1},
    {t: 'info', l: 'Un día normal de comidas: lo que comes de verdad, no lo que deberías. Pon la hora y qué comes y bebes.'},
    {k: 'm_des', t: 'area', l: 'Desayuno', req: 1, ph: '8:00 · café con leche y tostada con aceite'},
    {k: 'm_mm', t: 'area', l: 'Media mañana'},
    {k: 'm_com', t: 'area', l: 'Comida', req: 1},
    {k: 'm_mer', t: 'area', l: 'Merienda'},
    {k: 'm_cen', t: 'area', l: 'Cena', req: 1},
    {k: 'm_ent', t: 'area', l: 'Antes o después de entrenar'},
    {k: 'm_pic', t: 'area', l: 'Picoteo y extras'},
    {k: 'cook_who', t: 'text', l: '¿Quién cocina en casa?'},
    {k: 'lunch', t: 'radio', l: 'Entre semana, la comida del mediodía la haces', o: ['En casa', 'Tupper en el trabajo', 'Menú del día / restaurante', 'Comedor de empresa']},
    {k: 'out_w', t: 'num', l: 'Comidas fuera de casa a la semana'},
    {k: 'water', t: 'num', l: 'Agua al día (litros)'},
    {k: 'alc', t: 'radio', l: 'Alcohol', o: ['Nunca', '1-2 veces por semana', '3-4 veces por semana', 'Casi a diario'], req: 1},
    {k: 'alc_qty', t: 'text', l: '¿Qué y cuánto sueles beber cada vez?', ph: '2 cañas, 1 copa de vino...', c: {k: 'alc', v: ['1-2 veces por semana', '3-4 veces por semana', 'Casi a diario']}},
    {k: 'coffee', t: 'num', l: 'Cafés al día'},
    {k: 'soda', t: 'num', l: 'Refrescos o zumos al día'},
    {k: 'weekend', t: 'radio', l: 'Los fines de semana', o: ['Como parecido a diario', 'Me desordeno (cañas, picoteo)', 'Depende de la semana']},
    {k: 'hunger', t: 'checks', l: '¿Cuándo tienes más hambre o ansiedad por comer?', o: ['Mañana', 'Tarde', 'Noche', 'Fin de semana', 'Con estrés']},
    {k: 'weighed', t: 'radio', l: '¿Has pesado la comida o contado calorías alguna vez?', o: ['Sí, sin problema', 'Sí, pero me agobia', 'Nunca']},
  ]},
  {t: 'Gustos y cocina', f: [
    {k: 'diet', t: 'radio', l: 'Tipo de alimentación', o: ['Omnívora', 'Vegetariana', 'Vegana', 'Pescetariana', 'Flexitariana', 'Keto / Low carb', 'Otra'], req: 1},
    {k: 'avoid', t: 'checks', l: 'Alimentos que no comes por gusto o creencias', o: ['Huevos', 'Pescado / Marisco', 'Carne roja', 'Cerdo', 'Ninguno']},
    {k: 'prot', t: 'checks', l: 'Proteínas que comes a gusto', o: ['Pollo / Pavo', 'Ternera', 'Cerdo', 'Pescado blanco', 'Pescado azul', 'Marisco', 'Huevos', 'Yogur / Queso',
      'Legumbres', 'Tofu / Tempeh / Soja', 'Proteína en polvo', 'Embutido magro']},
    {k: 'carbs', t: 'checks', l: 'Hidratos que comes a gusto', o: ['Arroz', 'Pasta', 'Patata / Boniato', 'Pan', 'Avena / Cereales', 'Quinoa / Cuscús', 'Fruta']},
    {k: 'love', t: 'area', l: 'Alimentos que te encantan y no quieres quitar'},
    {k: 'hate', t: 'area', l: 'Alimentos que no te gustan nada'},
    {k: 'cook_t', t: 'radio', l: 'Tiempo que tienes para cocinar al día', o: ['Menos de 15 min', '15-30 min', '30-60 min', 'Más de 60 min'], req: 1},
    {k: 'cook_s', t: 'radio', l: 'En la cocina', o: ['Me defiendo poco', 'Lo básico', 'Me gusta cocinar']},
    {k: 'batch', t: 'radio', l: '¿Puedes dejar comida hecha para varios días?', o: ['Sí', 'A veces', 'No']},
    {k: 'kitchen', t: 'checks', l: 'Tengo en la cocina', o: ['Airfryer', 'Horno', 'Microondas', 'Robot de cocina']},
    {k: 'for_who', t: 'radio', l: '¿Para quién cocinas?', o: ['Solo para mí', 'Para mi pareja', 'Para la familia con hijos']},
    {k: 'budget', t: 'radio', l: 'Presupuesto para la compra', o: ['Ajustado', 'Normal', 'Sin problema']},
    {k: 'plan_pref', t: 'radio', l: '¿Cómo prefieres el plan?', o: ['Menú cerrado día a día', 'Varias opciones en cada comida', 'Me da igual'], req: 1},
  ]},
  {t: 'Lo que has probado y consentimiento', f: [
    {k: 'diets', t: 'checks', l: 'Dietas que has hecho', o: ['Dieta hipocalórica', 'Ayuno intermitente', 'Keto / Cetogénica', 'Dieta de un nutricionista', 'Batidos / Sustitutivos', 'Otra', 'Ninguna']},
    {k: 'prev', t: 'radio', l: '¿Has trabajado antes con un nutricionista o coach?', o: ['Sí, presencial', 'Sí, online', 'No']},
    {k: 'worked', t: 'area', l: '¿Qué te funcionó, qué no y por qué crees que no funcionó?'},
    {k: 'rev_day', t: 'radio', l: 'Día preferido para la revisión semanal', o: ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']},
    {k: 'more', t: 'area', l: '¿Algo más que deba saber?'},
    {k: 'c_true', t: 'consent', l: 'Confirmo que los datos son ciertos y te avisaré de cualquier cambio en mi salud.', req: 1},
    {k: 'c_data', t: 'consent', l: 'Autorizo a JPR Coach a usar mis datos personales y de salud solo para preparar y seguir mi plan. Puedo retirar este permiso cuando quiera.', req: 1},
    {k: 'c_social', t: 'consent', l: '(Opcional) Autorizo usar mis fotos de antes y después en redes sociales, sin mostrar mi cara.'},
  ]},
];
/* Norma de la casa, fija fuera del formulario editable: se ve también con
   formulario personalizado y hay que aceptarla para poder enviarlo. Solo en
   el formulario sin enviar (clientes nuevos o a quien se le pida otra vez);
   a los clientes actuales no se les manda ningún aviso. */
const IF_APP_RULE = {k: 'c_app', t: 'consent', req: 1,
  l: 'Entendido: las revisiones se hacen por la app, con mi check-in y mi progreso, y hablo con Julián por el chat de la app. Por WhatsApp no se hacen revisiones.'};
const ifAppRuleHTML = a => `<div class="iq" data-q="c_app"><p class="small iq-info" style="margin-bottom:10px"><b>Cómo trabajamos:</b> todo va por esta app. Las revisiones se hacen aquí, con tu check-in y tu progreso, y conmigo hablas por el chat de la app. Por WhatsApp no hago revisiones: si me las mandas por ahí, se me quedan fuera y no te puedo seguir bien.</p>
  <label class="check"><input type="checkbox" data-iq="c_app" ${a.c_app ? 'checked' : ''}><span>${esc(IF_APP_RULE.l)}<i class="req">*</i></span></label></div>`;
/* El formulario que ven los clientes: el que guarde el coach en Ajustes (app_settings.intake_form) o, si no hay, el de por defecto */
function IFS(){
  const raw = (S.settings || {}).intake_form || '';
  if (raw !== IFS._raw){ IFS._raw = raw; IFS._v = null;
    try { const x = raw ? JSON.parse(raw) : null; if (Array.isArray(x) && x.length && x.every(st => st && Array.isArray(st.f))) IFS._v = x; } catch(e){} }
  // La pregunta de contacto (WhatsApp/correo/llamada) ya no se pregunta: todo va por la app
  return (IFS._v || IF_DEFAULT).map(st => ({...st, f: st.f.filter(f => f.k !== 'contact')}));
}
// "Mostrar solo si": la respuesta a otra pregunta es una de estas (o cualquier cosa menos "Ninguna")
const ifCond = (c, a) => { if (!c || !c.k) return true; const v = a[c.k];
  if (c.any) return Array.isArray(v) ? v.some(x => !NONE.includes(x)) : !!v && !NONE.includes(v);
  const vs = c.v || []; if (!vs.length) return true; return Array.isArray(v) ? v.some(x => vs.includes(x)) : vs.includes(v); };
const ifTr = () => S.draft?._cid ? trainingFor(S.draft._cid) : trainingOn();
const ifVisible = (f, a, tr = ifTr()) => (!f.tr || tr) && (!f.show || f.show(a)) && ifCond(f.c, a);
const ifEmpty = (f, v) => f.t === 'checks' ? !(v || []).length : f.t === 'consent' ? !v : v == null || String(v).trim() === '';
const ifMissing = (s, a) => IFS()[s].f.find(f => f.k && f.req && ifVisible(f, a) && ifEmpty(f, a[f.k]));
const ifKey = () => 'jpr-intake-' + (S.me?.id || '');
const intakeModeAll = () => { try { return JSON.parse((S.settings || {}).intake_mode || '{}') || {}; } catch(e){ return {}; } };

/* ¿Tiene que rellenarlo antes de usar la app? Si falla (tabla sin crear, sin conexión) no bloquea. */
async function intakeRequired(){
  if (!S.me || S.me.role === 'coach' || S.me.status !== 'active') return false;
  try {
    const f = await api.intake(S.me.id); S.intake = f;
    if (f && f.status === 'submitted') return false;
    const mode = intakeModeAll()[S.me.id];
    if (mode === 'skip') return false;
    if (mode === 'ask') return true;
    const [pl, nu] = await Promise.all([api.plans(S.me.id), api.nutrition(S.me.id)]);
    return !pl.some(p => p.active) && !nu.some(n => n.active);
  } catch(e){ console.warn('formulario', e); return false; }
}

/* Avisos para el coach */
function intakeFlags(a){
  const fl = [], has = (k, v) => (a[k] || []).includes(v);
  if (PARQ.some((_, i) => a['parq' + i] === 'Sí')) fl.push({t: 'Seguridad: ha contestado Sí en ' + PARQ.filter((_, i) => a['parq' + i] === 'Sí').length + ' pregunta(s) para entrenar', c: 'bad'});
  if (has('pat', 'TCA (trastorno de la conducta alimentaria)')) fl.push({t: 'TCA', c: 'bad'});
  if (has('mujer', 'Embarazo')) fl.push({t: 'Embarazo', c: 'bad'});
  if (has('mujer', 'Lactancia')) fl.push({t: 'Lactancia', c: 'warn'});
  ['Diabetes tipo 1', 'Enfermedad renal', 'Enfermedad cardiovascular'].forEach(p => { if (has('pat', p)) fl.push({t: p, c: 'bad'}); });
  if (has('med', 'Ozempic / Wegovy / Mounjaro (GLP-1)')) fl.push({t: 'Toma GLP-1', c: 'warn'});
  const strict = (a.alerg || []).filter(x => /^Celiaqu|^Alergia/.test(x));
  if (strict.length) fl.push({t: 'Estricto: ' + strict.map(x => x.replace(/ \(.*\)$/, '')).join(', '), c: 'bad'});
  const soft = (a.alerg || []).filter(x => !strict.includes(x) && !NONE.includes(x));
  if (soft.length) fl.push({t: 'Evitar: ' + soft.map(x => x.replace(/ \(.*\)$/, '')).join(', '), c: 'warn'});
  return fl;
}
const flagsHTML = fl => fl.length ? `<div class="iq-flags">${fl.map(f => `<span class="iq-flag ${f.c}">${esc(f.t)}</span>`).join('')}</div>` : '';

/* ---------- Cliente: el formulario paso a paso ---------- */
function ifFieldHTML(f, a){
  if (!ifVisible(f, a)) return '';
  if (f.t === 'info') return `<p class="small muted iq-info">${esc(f.l)}</p>`;
  const v = a[f.k], req = f.req ? '<i class="req">*</i>' : '';
  const chip = (o, on, act) => `<button type="button" class="iq-chip ${on ? 'on' : ''}" data-act="${act}" data-k="${f.k}" data-v="${esc(o)}">${esc(o)}</button>`;
  const head = `<div class="iq-l">${esc(f.l)}${req}</div>`;
  switch (f.t){
    case 'text': case 'num': case 'date': case 'time':
      return `<label class="f iq" data-q="${f.k}">${esc(f.l)}${req}<input class="in" ${f.t === 'num' ? 'inputmode="decimal"' : `type="${f.t}"`} data-iq="${f.k}" value="${esc(v ?? '')}" placeholder="${esc(f.ph || '')}"></label>`;
    case 'area': return `<label class="f iq" data-q="${f.k}">${esc(f.l)}${req}<textarea class="in" rows="2" data-iq="${f.k}" placeholder="${esc(f.ph || '')}">${esc(v ?? '')}</textarea></label>`;
    case 'radio': return `<div class="iq" data-q="${f.k}">${head}<div class="iq-chips">${(f.o || []).map(o => chip(o, v === o, 'iqPick')).join('')}</div></div>`;
    case 'checks': return `<div class="iq" data-q="${f.k}">${head}<div class="iq-chips">${(f.o || []).map(o => chip(o, (v || []).includes(o), 'iqToggle')).join('')}</div></div>`;
    case 'scale': return `<div class="iq" data-q="${f.k}">${head}<div class="scale s10">${[1,2,3,4,5,6,7,8,9,10].map(n => `<button type="button" class="${+v === n ? 'on' : ''}" data-act="iqPick" data-k="${f.k}" data-v="${n}">${n}</button>`).join('')}</div></div>`;
    case 'yn': return `<div class="iq yn" data-q="${f.k}"><div class="small">${esc(f.l)}${req}</div><div class="iq-chips">${['Sí', 'No'].map(o => chip(o, v === o, 'iqPick')).join('')}</div></div>`;
    case 'consent': return `<label class="check iq" data-q="${f.k}"><input type="checkbox" data-iq="${f.k}" ${v ? 'checked' : ''}><span>${esc(f.l)}${req}</span></label>`;
    case 'photos': return `<div class="iq" data-q="${f.k}">${head}<div class="grid3">${['frente', 'perfil', 'espalda'].map(p => `<label class="upl"><input type="file" accept="image/*,.heic,.heif" data-pose="${p}" hidden><span class="upl-box ${(v || {})[p] ? 'has' : ''}" data-prev="${p}" ${S.ifPrev?.[p] ? `style="background-image:url('${S.ifPrev[p]}')"` : ''}>${icon('plus')}<b>${cap(p)}</b><small>${(v || {})[p] ? 'Subida ✓' : 'Toca para subir'}</small></span></label>`).join('')}</div>
      <p class="small" style="margin:8px 0 0"><b>Importante:</b> las fotos iniciales se suben aquí, junto con tus primeras medidas de inicio y el mismo día, para que cuadren con tu peso y tus medidas. Hazlas de frente, de perfil y de espalda; en la de perfil, brazos levantados hacia adelante, extendidos al frente y no hacia arriba, para que no te tapen la barriga. Que se te vea la barriga entera, desde la pelvis hasta el abdomen, con ropa ajustada que no la tape. Se guardan en tu Progreso y solo las vemos tú y yo. Si en este momento no puedes, súbelas hoy mismo: no las dejes para otro día.</p></div>`;
  }
  return '';
}
/* Datos de inicio ya enviados: el cliente los consulta, no los toca.
   Solo el coach los corrige desde la ficha (iqCoachEdit). */
const ifReadOnly = d => !!(d?._sub && !d._coach);
function ifFieldReadHTML(f, a){
  if (!ifVisible(f, a)) return '';
  if (f.t === 'info') return `<p class="small muted iq-info">${esc(f.l)}</p>`;
  const v = f.t === 'photos'
    ? ['frente', 'perfil', 'espalda'].map(p => `${cap(p)}: ${(a.photos || {})[p] ? 'subida ✓' : 'sin subir'}`).join(' · ')
    : ifVal(f, a[f.k]);
  return `<div class="iq" data-q="${f.k}"><div class="iq-l">${esc(f.l)}</div>
    <div class="small" style="white-space:pre-wrap">${v ? esc(v) : '<span class="muted">Sin contestar</span>'}</div></div>`;
}
VIEWS.intake = async () => {
  if (S.p.cid && (!S.draft || !S.draft._intake)){
    // Coach: rellena o corrige los datos de inicio de un cliente (clientes antiguos, datos que faltan)
    const cid = S.p.cid; const [f, c, mets] = await Promise.all([api.intake(cid).catch(() => null), api.profile(cid), api.metrics(cid).catch(() => [])]);
    const a = {...(f?.answers || {})};
    if (a.phone == null && c.phone) a.phone = c.phone;
    if (a.birth_date == null && c.birth_date) a.birth_date = c.birth_date;
    if (a.height_cm == null && c.height_cm) a.height_cm = String(c.height_cm);
    const st0 = (a._metric_id && mets.find(m => m.id === a._metric_id)) || mets.find(m => /formulario de inicio|datos de inicio/i.test(m.notes || ''));
    if (st0){ a._metric_id = st0.id; a._metric_date = st0.date;
      [['weight','weight_kg'],['waist','waist_cm'],['hip','hip_cm'],['body_fat','body_fat'],['visceral','visceral_fat']].forEach(([k, mk]) => { if ((a[k] == null || a[k] === '') && st0[mk] != null) a[k] = String(st0[mk]).replace('.', ','); }); }
    if (!a._metric_date) a._metric_date = mets.map(m => m.date).sort()[0] || (c.created_at || '').slice(0, 10) || today();
    S.draft = {_intake: true, _cid: cid, _cname: c.full_name, a, step: 0, _sub: true, _coach: true, _subAt: f?.submitted_at || null, _orig: JSON.parse(JSON.stringify(a))};
  }
  if (!S.draft || !S.draft._intake){
    let f = S.intake; try { f = await api.intake(S.me.id); } catch(e){}
    let ls = null; try { ls = JSON.parse(localStorage.getItem(ifKey())); } catch(e){}
    const base = f?.answers && Object.keys(f.answers).length ? {a: f.answers, step: f.step || 0} : ls || {a: {}, step: 0};
    const a = {...base.a}, sub = f?.status === 'submitted';
    if (a.phone == null && S.me.phone) a.phone = S.me.phone;
    if (a.birth_date == null && S.me.birth_date) a.birth_date = S.me.birth_date;
    if (a.height_cm == null && S.me.height_cm) a.height_cm = String(S.me.height_cm);
    S.draft = {_intake: true, a, step: sub ? 0 : Math.min(base.step || 0, IFS().length - 1), _sub: sub, _subAt: f?.submitted_at || null, _orig: JSON.parse(JSON.stringify(a))};
  }
  if (S.draft.step >= IFS().length) S.draft.step = IFS().length - 1;
  const d = S.draft, st = IFS()[d.step], n = IFS().length, last = d.step === n - 1, free = !S.intakeReq;
  const navBtns = d._sub
    ? `<div class="grid2" style="margin-top:14px"><button class="btn light" data-act="iqBack" ${d.step === 0 ? 'disabled' : ''}>Atrás</button><button class="btn light" data-act="iqNext" ${last ? 'disabled' : ''}>Siguiente</button></div>
      ${d._coach ? `<button class="btn gold block" data-act="iqUpdate" style="margin-top:10px">${icon('check')} Guardar cambios</button>` : ''}`
    : `<div class="grid2" style="margin-top:14px"><button class="btn light" data-act="iqBack" ${d.step === 0 ? 'disabled' : ''}>Atrás</button>
      ${last ? `<button class="btn gold" data-act="iqSend">${icon('send')} Enviar</button>` : `<button class="btn gold" data-act="iqNext">Siguiente</button>`}</div>`;
  if (d._coach) return shell('Datos de inicio', `
    ${d.step === 0 ? `<div class="card cream small stack" style="margin-bottom:12px"><div>Rellena o corrige los datos de inicio de <b>${esc(d._cname || 'este cliente')}</b>. No hace falta completarlo todo: guarda lo que tengas.</div>
      <label class="f">Fecha de inicio (la de sus medidas de partida)<input class="in" type="date" data-iq="_metric_date" value="${esc(d.a._metric_date || '')}"></label></div>` : ''}
    <div class="iq-prog"><div style="width:${Math.round((d.step + 1) / n * 100)}%"></div></div>
    <div class="ck-step"><span>${d.step + 1}</span>${esc(st.t)}<small class="muted" style="margin-left:auto;font-weight:600;font-size:13px">Paso ${d.step + 1} de ${n}</small></div>
    <div class="card stack">${st.f.map(f => ifFieldHTML(f, d.a)).join('')}</div>
    ${navBtns}`, {backBtn: true, sub: d._cname || 'Cliente'});
  return shell(d._sub ? 'Mis datos de inicio' : 'Formulario de inicio', `
    ${d._sub ? `<div class="card cream small" style="margin-bottom:12px">Aquí tienes lo que contestaste al empezar. Si algo ha cambiado, dímelo por el chat y lo actualizo yo.</div>` : ''}
    ${!d._sub && d.step === 0 ? `<div class="card cream small" style="margin-bottom:12px">Para hacerte un plan que puedas seguir de verdad, primero necesito conocerte: cómo comes ahora, tus horarios, tu salud y lo que te gusta. Contesta con sinceridad, aquí no hay respuestas buenas ni malas. Son unos 10 minutos y se guarda solo: si lo dejas a medias, sigues luego donde lo dejaste.<br><br><b>Y una cosa importante desde el principio:</b> las revisiones se hacen por la app, con tu check-in y tu progreso, y conmigo hablas por el chat de la app. Por WhatsApp no hago revisiones.</div>` : ''}
    <div class="iq-prog"><div style="width:${Math.round((d.step + 1) / n * 100)}%"></div></div>
    <div class="ck-step"><span>${d.step + 1}</span>${esc(st.t)}<small class="muted" style="margin-left:auto;font-weight:600;font-size:13px">Paso ${d.step + 1} de ${n}</small></div>
    <div class="card stack">${st.f.map(f => ifReadOnly(d) ? ifFieldReadHTML(f, d.a) : ifFieldHTML(f, d.a)).join('')}${last && !d._sub ? ifAppRuleHTML(d.a) : ''}</div>
    ${navBtns}
    ${d._sub ? '' : `<p class="tiny muted center" style="margin-top:10px">Los campos con <i class="req">*</i> son obligatorios. Cuando lo envíes, ${esc(firstName(CFG.COACH_NAME) || 'tu coach')} empieza a preparar tu plan.</p>`}
    ${free ? '' : '<button class="btn ghost block" data-act="logout" style="margin-top:4px">Cerrar sesión</button>'}
  `, free ? {backBtn: true, sub: CFG.BRAND} : {sub: CFG.BRAND});
};
let ifTimer = null;
function ifSaveSoon(now){
  const d = S.draft; if (!d?._intake || d._sub) return;
  try { localStorage.setItem(ifKey(), JSON.stringify({a: d.a, step: d.step})); } catch(e){}
  clearTimeout(ifTimer);
  const go_ = () => S.draft?._intake && !S.draft._sub && api.intakeSave({client_id: S.me.id, answers: d.a, step: d.step, status: 'draft'}).then(r => { S.intake = r; }).catch(e => console.warn('formulario', e));
  if (now) return go_() || null; ifTimer = setTimeout(go_, 1500);
}
VIEWS.intake.mount = () => {
  if (ifReadOnly(S.draft)) return;
  document.querySelectorAll('[data-iq]').forEach(el => {
    const ev = el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(ev, () => { S.draft.a[el.dataset.iq] = el.type === 'checkbox' ? el.checked : el.value; ifSaveSoon(); });
  });
  document.querySelectorAll('.upl input[type=file]').forEach(inp => inp.onchange = async () => {
    const box = document.querySelector(`[data-prev="${inp.dataset.pose}"]`);
    const blob = await pickPhoto(inp, box); if (!blob) return;
    box.classList.add('busy');
    try {
      await api.uploadPhoto({id: uid(), client_id: S.draft._cid || S.me.id, date: S.draft._coach ? (S.draft.a._metric_date || today()) : today(), pose: inp.dataset.pose, notes: 'Foto de partida'}, blob);
      S.draft.a.photos = {...(S.draft.a.photos || {}), [inp.dataset.pose]: true};
      S.ifPrev = {...(S.ifPrev || {}), [inp.dataset.pose]: URL.createObjectURL(blob)};
      box.querySelector('small').textContent = 'Subida ✓'; ifSaveSoon(true);
    } catch(e){ toast(isNetErr(e) ? 'Sin conexión: no se ha subido la foto. Prueba otra vez.' : 'No se ha podido subir la foto. ' + (e.message || '')); }
    box.classList.remove('busy');
  });
};
function ifGoMissing(f){
  toast('Te falta: ' + f.l.replace(/\s*\(.*$/, ''));
  const el = document.querySelector(`[data-q="${f.k}"]`); if (el){ el.classList.add('miss'); el.scrollIntoView({behavior: 'smooth', block: 'center'}); }
}
const intakeActs = {
  iqPick(el){ const d = S.draft; if (ifReadOnly(d)) return; d.a[el.dataset.k] = el.dataset.v; ifSaveSoon(); render(); },
  iqToggle(el){
    const d = S.draft; if (ifReadOnly(d)) return; const k = el.dataset.k, v = el.dataset.v; let cur = [...(d.a[k] || [])];
    if (cur.includes(v)) cur = cur.filter(x => x !== v);
    else cur = NONE.includes(v) ? [v] : [...cur.filter(x => !NONE.includes(x)), v];
    d.a[k] = cur; ifSaveSoon(); render();
  },
  iqNext(){
    const d = S.draft, miss = !d._coach && !ifReadOnly(d) && ifMissing(d.step, d.a); if (miss) return ifGoMissing(miss);
    d.step++; ifSaveSoon(true); S.nav = true; window.scrollTo(0, 0); render();
  },
  iqBack(){ const d = S.draft; if (d.step > 0){ d.step--; ifSaveSoon(true); S.nav = true; window.scrollTo(0, 0); render(); } },
  async iqSend(el){
    const d = S.draft, a = d.a, id = S.me.id;
    for (let s = 0; s < IFS().length; s++){ const miss = ifMissing(s, a); if (miss){ if (s !== d.step){ d.step = s; S.nav = true; await render(); } return ifGoMissing(miss); } }
    if (!a.c_app){ if (d.step !== IFS().length - 1){ d.step = IFS().length - 1; S.nav = true; await render(); } return ifGoMissing(IF_APP_RULE); }
    el.disabled = true; el.textContent = 'Enviando...'; clearTimeout(ifTimer);
    const wasReq = S.intakeReq; a._metric_id = a._metric_id || uid(); a._metric_date = a._metric_date || today();
    try {
      await api.intakeSave({client_id: id, answers: a, step: d.step, status: 'submitted', submitted_at: new Date().toISOString()});
      const patch = {}; if (a.birth_date) patch.birth_date = a.birth_date; if (a.phone) patch.phone = a.phone;
      if (num(a.height_cm)) patch.height_cm = num(a.height_cm); if (!S.me.goal && (a.goals || []).length) patch.goal = a.goals.join(', ');
      try { S.me = await api.updateProfile(id, patch, false) || S.me; } catch(e){ console.warn(e); }
      const m = {id: a._metric_id, client_id: id, date: a._metric_date, weight_kg: num(a.weight), height_cm: num(a.height_cm), waist_cm: num(a.waist), hip_cm: num(a.hip),
        body_fat: num(a.body_fat), visceral_fat: num(a.visceral), notes: 'Medidas de partida (formulario de inicio)'};
      if (m.weight_kg != null) await saveOrQueue('metric', m).catch(e => console.warn(e));
      const fl = intakeFlags(a);
      const body = ['Formulario de inicio completado', `Objetivo: ${(a.goals || []).join(', ')}`, a.event === 'Sí' ? `Evento: ${a.event_name || ''} ${a.event_date ? fmtDate(a.event_date, {day: 'numeric', month: 'long', year: 'numeric'}) : ''}`.trim() : null,
        fl.length ? `A revisar: ${fl.map(x => x.t).join(' · ')}` : null, 'Lo tienes entero en mi Ficha.'].filter(Boolean).join('\n');
      await saveOrQueue('msg', {id: uid(), client_id: id, sender_id: id, body}).catch(() => {});
      try { localStorage.removeItem(ifKey()); } catch(e){}
      S.intakeReq = false; S.draft = null; S.ifPrev = null;
      toast(`¡Formulario enviado! ${firstName(CFG.COACH_NAME) || 'Tu coach'} ya está con tu plan.`, 4500);
      if (wasReq){ home(); maybeWelcome(); } else back();
    } catch(e){ toast(isNetErr(e) ? 'Sin conexión. Tus respuestas están guardadas: inténtalo otra vez en un momento.' : e.message, 5000); el.disabled = false; el.innerHTML = `${icon('send')} Enviar`; }
  },
  async iqUpdate(el){
    const d = S.draft, a = d.a, id = d._cid || S.me.id;
    if (d._coach) return intakeCoachSave(el);
    if (ifReadOnly(d)) return toast('Si algo ha cambiado, dímelo por el chat y lo actualizo yo.', 4000);
    for (let s = 0; s < IFS().length; s++){ const miss = ifMissing(s, a); if (miss){ if (s !== d.step){ d.step = s; S.nav = true; await render(); } return ifGoMissing(miss); } }
    const tr = ifTr(), ch = [];
    IFS().forEach(st => st.f.forEach(f => { if (!f.k || f.t === 'photos' || !ifVisible(f, a, tr)) return;
      const o = ifVal(f, d._orig[f.k]), n = ifVal(f, a[f.k]); if (o !== n) ch.push(`• ${f.l.replace(/\s*\(.*$/, '')}: ${o || '(vacío)'} → ${n || '(vacío)'}`); }));
    if (JSON.stringify(a.photos || {}) !== JSON.stringify(d._orig.photos || {})) ch.push('• Ha subido fotos de partida nuevas');
    if (!ch.length){ toast('No has cambiado nada'); return; }
    el.disabled = true; el.textContent = 'Guardando...';
    try {
      // Las medidas de partida: se corrige el mismo registro de Progreso (o el que se guardó al enviar el formulario)
      if (!a._metric_id){ const {mets} = await myData(); const st0 = mets.find(m => /formulario de inicio/i.test(m.notes || '')); if (st0){ a._metric_id = st0.id; a._metric_date = st0.date; } }
      a._metric_id = a._metric_id || uid(); a._metric_date = a._metric_date || (d._subAt || '').slice(0, 10) || today(); a._edited_at = new Date().toISOString();
      await api.intakeSave({client_id: id, answers: a, step: 0, status: 'submitted', submitted_at: d._subAt || new Date().toISOString()});
      const patch = {}; if (a.birth_date) patch.birth_date = a.birth_date; if (a.phone) patch.phone = a.phone; if (num(a.height_cm)) patch.height_cm = num(a.height_cm);
      try { S.me = await api.updateProfile(id, patch, false) || S.me; } catch(e){ console.warn(e); }
      const m = {id: a._metric_id, client_id: id, date: a._metric_date, weight_kg: num(a.weight), height_cm: num(a.height_cm), waist_cm: num(a.waist), hip_cm: num(a.hip),
        body_fat: num(a.body_fat), visceral_fat: num(a.visceral), notes: 'Medidas de partida (formulario de inicio)'};
      if (m.weight_kg != null) await saveOrQueue('metric', m).catch(e => console.warn(e));
      const fl = intakeFlags(a), flo = intakeFlags(d._orig).map(x => x.t), nf = fl.filter(x => !flo.includes(x.t));
      const body = ['He corregido mis datos de inicio', ...ch.slice(0, 15), ch.length > 15 ? `...y ${ch.length - 15} cambios más` : null, nf.length ? `A revisar: ${nf.map(x => x.t).join(' · ')}` : null].filter(Boolean).join('\n');
      await saveOrQueue('msg', {id: uid(), client_id: id, sender_id: id, body}).catch(() => {});
      S.intake = {...(S.intake || {}), answers: a, status: 'submitted'}; S.draft = null; S.ifPrev = null;
      toast('Cambios guardados', 3500); back();
    } catch(e){ toast(isNetErr(e) ? 'Sin conexión. Inténtalo otra vez en un momento.' : e.message, 5000); el.disabled = false; el.innerHTML = `${icon('check')} Guardar cambios`; }
  },
  iqEdit: () => { S.draft = null; go('intake'); },
};

/* ---------- Coach: estado en la Ficha y respuestas ---------- */
async function intakeCoachSave(el){
  const d = S.draft, a = d.a, id = d._cid;
  el.disabled = true; el.textContent = 'Guardando...';
  try {
    a._metric_id = a._metric_id || uid(); a._metric_date = a._metric_date || today(); a._edited_at = new Date().toISOString(); a._by_coach = true;
    await api.intakeSave({client_id: id, answers: a, step: 0, status: 'submitted', submitted_at: d._subAt || new Date(a._metric_date + 'T12:00:00').toISOString()});
    const patch = {}; if (a.birth_date) patch.birth_date = a.birth_date; if (a.phone) patch.phone = a.phone; if (num(a.height_cm)) patch.height_cm = num(a.height_cm);
    if ((a.goals || []).length) patch.goal = a.goals.join(', ');
    if (Object.keys(patch).length) await api.updateProfile(id, patch, true).catch(e => console.warn(e));
    const m = {id: a._metric_id, client_id: id, date: a._metric_date, weight_kg: num(a.weight), height_cm: num(a.height_cm), waist_cm: num(a.waist), hip_cm: num(a.hip),
      body_fat: num(a.body_fat), visceral_fat: num(a.visceral), notes: 'Medidas de partida (datos de inicio)'};
    if ([m.weight_kg, m.waist_cm, m.hip_cm, m.body_fat, m.visceral_fat].some(v => v != null)){
      const old = (await api.metrics(id).catch(() => [])).find(x => x.id === m.id);
      await api.saveMetric(old ? {...old, ...m} : m);
    }
    S.draft = null; toast('Datos de inicio guardados', 3500); back();
  } catch(e){ toast(isNetErr(e) ? 'Sin conexión. Inténtalo otra vez en un momento.' : e.message, 5000); el.disabled = false; el.innerHTML = `${icon('check')} Guardar cambios`; }
}
const startMetric = mets => mets.find(m => /medidas de (inicio|partida)|formulario de inicio|datos de inicio/i.test(m.notes || ''));
function intakeCoachCardHTML(c, f){
  const mode = intakeModeAll()[c.id] || 'auto', fl = f?.status === 'submitted' ? intakeFlags(f.answers || {}) : [];
  const st = f?.status === 'submitted' ? `<span class="ck-tag ok">Enviado ${esc(relDate((f.submitted_at || '').slice(0, 10)))}</span>`
    : f ? `<span class="ck-tag">A medias · paso ${(f.step || 0) + 1} de ${IFS().length}</span>` : `<span class="ck-tag">Sin empezar</span>`;
  const how = mode === 'ask' ? 'Se lo pides tú: no puede usar la app hasta enviarlo.' : mode === 'skip' ? 'No se le pide.' : 'Automático: se le pide al entrar mientras no tenga un plan activo.';
  return `<div class="sec-title">Formulario de inicio</div><div class="card stack">
    <div class="row between"><b>Formulario de inicio</b>${st}</div>
    ${flagsHTML(fl)}
    ${f?.status !== 'submitted' ? `<p class="tiny muted" style="margin:0">${esc(how)}</p>
      <div class="row wrap" style="gap:6px">${[['auto', 'Automático'], ['ask', 'Pedírselo ya'], ['skip', 'No pedir']].map(([k, l]) => `<button class="btn sm ${mode === k ? '' : 'light'}" data-act="iqMode" data-id="${esc(c.id)}" data-v="${k}">${l}</button>`).join('')}</div>` : ''}
    ${f ? `<button class="btn gold" data-act="iqOpen" data-id="${esc(c.id)}">${f.status === 'submitted' ? 'Ver respuestas' : 'Ver lo que lleva'}</button>` : ''}
    <button class="btn light" data-act="iqCoachEdit" data-id="${esc(c.id)}">${icon('edit')} ${f ? 'Editar sus datos de inicio' : 'Rellenar sus datos de inicio'}</button>
    ${f?.status === 'submitted' ? iqClaudeBtns(c, f) : ''}
    ${f?.status === 'submitted' ? `<button class="btn light sm" data-act="iqAgain" data-id="${esc(c.id)}">Pedírselo otra vez</button>` : ''}
  </div>`;
}
const ifVal = (f, v) => f.t === 'checks' ? (v || []).join(', ') : f.t === 'consent' ? (v ? 'Sí' : 'No') : f.t === 'photos' ? Object.keys(v || {}).join(', ') + ' (en Progreso)' : f.t === 'date' && v ? fmtDate(v, {day: 'numeric', month: 'long', year: 'numeric'}) : String(v ?? '');
/* ---------- Coach: editar el formulario de inicio ---------- */
const FE_TYPES = [['text', 'Texto corto'], ['area', 'Texto largo'], ['num', 'Número'], ['date', 'Fecha'], ['time', 'Hora'], ['radio', 'Una opción'], ['checks', 'Varias opciones'],
  ['scale', 'Escala 1 a 10'], ['yn', 'Sí / No'], ['consent', 'Casilla de aceptar'], ['photos', 'Fotos (frente, perfil, espalda)'], ['info', 'Texto informativo']];
const FE_CHOICE = ['radio', 'checks'];
// Respuestas que la app usa por su nombre (ficha, medidas de inicio, avisos de salud)
const FE_LINKED = {birth_date: 'ficha', phone: 'ficha', height_cm: 'ficha y medidas', weight: 'medidas de inicio', waist: 'medidas de inicio', hip: 'medidas de inicio', body_fat: 'medidas de inicio',
  visceral: 'medidas de inicio', goals: 'ficha', sex: 'ficha', pat: 'avisos de salud', alerg: 'avisos e intolerancias', med: 'avisos de salud', mujer: 'avisos de salud', event: 'competición',
  event_date: 'competición', event_name: 'competición', photos: 'fotos de progreso', c_true: 'consentimiento', c_data: 'consentimiento'};
VIEWS.formEdit = async () => {
  if (!S.draft){ await refreshSettings(); S.draft = JSON.parse(JSON.stringify(IFS())); }
  const F = S.draft, custom = !!(S.settings || {}).intake_form;
  const qHTML = (q, si, qi, prev) => {
    const choice = FE_CHOICE.includes(q.t), info = q.t === 'info', p = `${si}.f.${qi}`;
    const condQ = q.c && prev.find(x => x.k === q.c.k);
    if (S.feOpen !== `${si}.${qi}`) return `<button type="button" class="fe-row ${info ? 'info' : ''}" data-act="feOpen" data-v="${si}.${qi}">
      <span class="grow">${esc((q.l || (q.t === 'photos' ? 'Fotos' : 'Sin texto')).slice(0, 90))}${q.req ? '<i class="req">*</i>' : ''}</span>
      <small>${esc((FE_TYPES.find(x => x[0] === q.t) || [, q.t])[1])}${FE_CHOICE.includes(q.t) ? ` · ${(q.o || []).length}` : ''}${q.c ? ' · condicional' : ''}${q.tr ? ' · entreno' : ''}</small></button>`;
    return `<div class="fe-q ${info ? 'info' : ''}">
      <div class="row" style="gap:6px"><select class="in grow" data-path="${p}.t" data-rr>${FE_TYPES.map(([v, l]) => `<option value="${v}" ${q.t === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <button class="mini" data-act="feQMove" data-s="${si}" data-q="${qi}" data-d="-1" aria-label="Subir">▲</button><button class="mini" data-act="feQMove" data-s="${si}" data-q="${qi}" data-d="1" aria-label="Bajar">▼</button>
        <button class="mini bad" data-act="feQDel" data-s="${si}" data-q="${qi}" aria-label="Quitar">${icon('x')}</button></div>
      <textarea class="in" rows="${info ? 3 : 1}" data-path="${p}.l" placeholder="${info ? 'Texto que verá el cliente' : 'Pregunta'}">${esc(q.l || '')}</textarea>
      ${choice ? `<label class="f">Opciones (una por línea)<textarea class="in" rows="${Math.min(10, Math.max(3, (q.o || []).length + 1))}" data-opts="${si}.${qi}">${esc((q.o || []).join('\n'))}</textarea></label>` : ''}
      ${['text', 'area', 'num'].includes(q.t) ? `<input class="in" data-path="${p}.ph" value="${esc(q.ph || '')}" placeholder="Ejemplo dentro de la casilla (opcional)">` : ''}
      ${info ? '' : `<div class="row" style="gap:14px;flex-wrap:wrap"><label class="check"><input type="checkbox" data-path="${p}.req" ${q.req ? 'checked' : ''}><span>Obligatoria</span></label>
        <label class="check"><input type="checkbox" data-path="${p}.tr" ${q.tr ? 'checked' : ''}><span>Solo clientes con entreno</span></label></div>`}
      <label class="f">Mostrar<select class="in" data-ck="${si}.${qi}"><option value="">Siempre</option>${prev.map(x => `<option value="${esc(x.k)}" ${q.c?.k === x.k ? 'selected' : ''}>Solo si en «${esc((x.l || x.k).slice(0, 50))}» contesta…</option>`).join('')}</select></label>
      ${condQ ? `<div class="iq-chips">${condQ.t === 'checks' ? `<label class="check"><input type="checkbox" data-cany="${si}.${qi}" ${q.c.any ? 'checked' : ''}><span>Cualquier cosa menos "Ninguna"</span></label>` : ''}
        ${q.c.any ? '' : (condQ.t === 'yn' ? ['Sí', 'No'] : condQ.t === 'consent' ? ['true'] : condQ.o || []).map(o => `<label class="check"><input type="checkbox" data-cv="${si}.${qi}" value="${esc(o)}" ${(q.c.v || []).includes(o) ? 'checked' : ''}><span>${esc(o === 'true' ? 'Marcada' : o)}</span></label>`).join('')}</div>` : ''}
      <div class="row between"><span class="tiny muted">Código: ${esc(q.k || '-')}${FE_LINKED[q.k] ? ` · se usa en ${FE_LINKED[q.k]}` : ''}</span><button class="btn light sm" data-act="feOpen" data-v="">Hecho</button></div>
    </div>`;
  };
  let prev = [];
  const secs = F.map((st, si) => { const open = S.feSec === si;
    if (!open){ st.f.forEach(q => { if (q.k && ['radio', 'checks', 'yn', 'consent'].includes(q.t)) prev.push(q); });
      return `<button type="button" class="card fe-sec fe-shut" data-act="feSec" data-s="${si}"><span class="fe-n">${si + 1}</span><b class="grow">${esc(st.t || 'Sin nombre')}</b><small class="muted">${st.f.filter(q => q.t !== 'info').length} preguntas</small>${icon('edit')}</button>`; }
    const html = `<div class="card fe-sec">
      <div class="row" style="gap:6px"><span class="fe-n">${si + 1}</span><input class="in grow fe-t" data-path="${si}.t" value="${esc(st.t || '')}" placeholder="Nombre del apartado">
        <button class="mini" data-act="feSMove" data-s="${si}" data-d="-1" aria-label="Subir">▲</button><button class="mini" data-act="feSMove" data-s="${si}" data-d="1" aria-label="Bajar">▼</button>
        <button class="mini bad" data-act="feSDel" data-s="${si}" aria-label="Quitar apartado">${icon('x')}</button></div>
      <div class="stack" style="margin-top:10px">${st.f.map((q, qi) => { const h = qHTML(q, si, qi, prev.slice()); if (q.k && ['radio', 'checks', 'yn', 'consent'].includes(q.t)) prev.push(q); return h; }).join('')}</div>
      <div class="grid2" style="margin-top:10px"><button class="btn light" data-act="feQAdd" data-s="${si}">${icon('plus')} Pregunta</button><button class="btn light" data-act="feQAdd" data-s="${si}" data-t="info">${icon('plus')} Texto</button></div>
      <button class="btn light block sm" style="margin-top:8px" data-act="feSec" data-s="-1">Cerrar apartado</button>
    </div>`; return html; }).join('');
  return shell('Formulario de inicio', `
    <p class="small" style="margin:0 2px 12px">Es lo que rellenan los clientes nuevos al entrar en la app. Cambia, añade o quita apartados, preguntas y opciones, y pulsa Guardar: lo verán al momento. Las respuestas que ya te han enviado no se pierden.</p>
    <div class="stack">${secs}</div>
    <div class="stack" style="margin-top:12px">
      <button class="btn light block" data-act="feSAdd">${icon('plus')} Añadir apartado</button>
      <button class="btn gold block" data-act="feSave">${icon('check')} Guardar formulario</button>
      ${custom ? `<button class="btn light block" data-act="feReset">Volver al formulario original</button>` : ''}
    </div>`, {backBtn: true, sub: `${F.length} apartados · ${F.reduce((n, st) => n + st.f.filter(q => q.t !== 'info').length, 0)} preguntas`});
};
VIEWS.formEdit.mount = () => {
  bindDraft();
  const Q = p => { const [si, qi] = p.split('.').map(Number); return S.draft[si].f[qi]; };
  document.querySelectorAll('[data-rr]').forEach(el => el.addEventListener('change', () => { const q = Q(el.dataset.path.split('.').filter((_, i) => i === 0 || i === 2).join('.'));
    if (FE_CHOICE.includes(q.t) && !(q.o || []).length) q.o = ['Opción 1', 'Opción 2']; if (q.t !== 'info' && !q.k) q.k = 'q' + Date.now().toString(36); render(); }));
  document.querySelectorAll('[data-opts]').forEach(el => el.addEventListener('input', () => { Q(el.dataset.opts).o = el.value.split('\n').map(x => x.trim()).filter(Boolean); }));
  document.querySelectorAll('[data-ck]').forEach(el => el.addEventListener('change', () => { const q = Q(el.dataset.ck); if (el.value) q.c = {k: el.value, v: []}; else delete q.c; render(); }));
  document.querySelectorAll('[data-cany]').forEach(el => el.addEventListener('change', () => { const q = Q(el.dataset.cany); q.c.any = el.checked ? 1 : 0; if (!el.checked) delete q.c.any; render(); }));
  document.querySelectorAll('[data-cv]').forEach(el => el.addEventListener('change', () => { const q = Q(el.dataset.cv), v = el.value === 'true' ? true : el.value;
    q.c.v = (q.c.v || []).filter(x => x !== v); if (el.checked) q.c.v.push(v); }));
};
Object.assign(ACT, {
  openFormEdit: () => { S.feSec = -1; S.feOpen = ''; go('formEdit'); },
  feSec: el => { S.feSec = +el.dataset.s; S.feOpen = ''; render(); },
  feOpen: el => { S.feOpen = el.dataset.v; render(); },
  feSAdd: () => { S.draft.push({t: 'Nuevo apartado', f: [{k: 'q' + Date.now().toString(36), t: 'text', l: ''}]}); S.feSec = S.draft.length - 1; S.feOpen = `${S.feSec}.0`; render(); },
  feSMove: el => { const i = +el.dataset.s, j = i + +el.dataset.d, F = S.draft; if (j < 0 || j >= F.length) return; [F[i], F[j]] = [F[j], F[i]]; S.feSec = j; S.feOpen = ''; render(); },
  async feSDel(el){ const st = S.draft[+el.dataset.s]; if (!(await confirmBox('Quitar apartado', `Se quita "${st.t}" con sus ${st.f.length} preguntas. No se guarda hasta que pulses Guardar.`, 'Quitar', true))) return;
    S.draft.splice(+el.dataset.s, 1); S.feSec = -1; render(); },
  feQAdd: el => { const st = S.draft[+el.dataset.s]; st.f.push(el.dataset.t === 'info' ? {t: 'info', l: ''} : {k: 'q' + Date.now().toString(36), t: 'text', l: ''}); S.feOpen = `${el.dataset.s}.${st.f.length - 1}`; render();
    setTimeout(() => { const t = [...document.querySelectorAll(`[data-path^="${el.dataset.s}.f."][data-path$=".l"]`)].at(-1); t?.focus(); }, 60); },
  feQMove: el => { const f = S.draft[+el.dataset.s].f, i = +el.dataset.q, j = i + +el.dataset.d; if (j < 0 || j >= f.length) return; [f[i], f[j]] = [f[j], f[i]]; S.feOpen = `${el.dataset.s}.${j}`; render(); },
  async feQDel(el){ const q = S.draft[+el.dataset.s].f[+el.dataset.q];
    if (FE_LINKED[q.k] && !(await confirmBox('Quitar pregunta', `Esta respuesta se usa en ${FE_LINKED[q.k]}. Si la quitas, eso dejará de rellenarse solo. ¿Seguro?`, 'Quitar', true))) return;
    S.draft[+el.dataset.s].f.splice(+el.dataset.q, 1); S.feOpen = ''; render(); },
  async feSave(el){
    const F = S.draft.filter(st => st.f.length);
    for (const st of F){ if (!String(st.t || '').trim()) return toast('Pon nombre a todos los apartados');
      for (const q of st.f){ q.l = String(q.l || '').trim(); if (!q.l && q.t !== 'photos') return toast(`Hay una pregunta sin texto en "${st.t}"`);
        if (FE_CHOICE.includes(q.t) && !(q.o || []).length) return toast(`"${q.l.slice(0, 40)}" necesita al menos una opción`);
        if (!FE_CHOICE.includes(q.t)) delete q.o; if (q.t !== 'info' && !q.k) q.k = 'q' + Math.random().toString(36).slice(2, 8);
        if (!q.req) delete q.req; if (!q.tr) delete q.tr; if (!q.ph) delete q.ph; if (q.c && !q.c.any && !(q.c.v || []).length) delete q.c; } }
    if (!F.length) return toast('El formulario necesita al menos un apartado');
    el.disabled = true; try { await api.saveSetting('intake_form', JSON.stringify(F)); await refreshSettings(); S.draft = null; toast('Formulario guardado. Los clientes ya lo ven así.', 4000); render(); }
    catch(e){ toast(e.message); } el.disabled = false;
  },
  async feReset(){ if (!(await confirmBox('Volver al original', 'Se borran tus cambios y vuelve el formulario de inicio original.', 'Volver al original', true))) return;
    await api.saveSetting('intake_form', ''); await refreshSettings(); S.draft = null; toast('Formulario original recuperado'); render(); },
});
VIEWS.intakeView = async () => {
  const [c, f] = await Promise.all([api.profile(S.p.id), api.intake(S.p.id)]);
  if (!f) return shell('Formulario de inicio', empty('Todavía no lo ha empezado', 'Cuando lo rellene, aquí verás todas sus respuestas.'), {backBtn: true});
  const a = f.answers || {}, tr = trainingFor(c.id), fl = intakeFlags(a);
  const age = a.birth_date ? Math.floor((Date.now() - parseDate(a.birth_date)) / 31557600000) : null;
  const canApply = (a.alerg || []).some(x => /^Celiaqu|lactosa/.test(x)) || (a.event === 'Sí' && a.event_date);
  return shell(c.full_name || 'Formulario', `
    <div class="card stack">
      <div class="row between"><b>${f.status === 'submitted' ? 'Enviado ' + esc(relDate((f.submitted_at || '').slice(0, 10))) + (a._edited_at ? ` · corregido ${esc(relDate(a._edited_at.slice(0, 10)))}` : '') : `A medias · paso ${(f.step || 0) + 1} de ${IFS().length}`}</b>${age != null ? `<span class="small muted">${age} años${a.sex ? ' · ' + esc(a.sex) : ''}</span>` : ''}</div>
      ${fl.length ? flagsHTML(fl) : '<div class="small muted">Sin avisos de salud.</div>'}
      ${canApply ? `<button class="btn" data-act="iqApply" data-id="${esc(c.id)}">${icon('check')} Pasar intolerancias y competición a la Ficha</button>` : ''}
      ${iqClaudeBtns(c, f)}
    </div>
    ${IFS().map(st => { const rows = st.f.filter(x => x.k && ifVisible(x, a, tr) && !ifEmpty(x, a[x.k]));
      return rows.length ? `<div class="sec-title">${esc(st.t)}</div><div class="card iq-ans">${rows.map(x => `<div><small>${esc(x.l)}</small><div>${esc(ifVal(x, a[x.k])).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>` : ''; }).join('')}
    ${(() => { const now = new Set(IFS().flatMap(st => st.f.map(x => x.k))), old = [...IF_DEFAULT.flatMap(st => st.f), IF_APP_RULE];
      const rest = Object.keys(a).filter(k => !k.startsWith('_') && !now.has(k) && (Array.isArray(a[k]) ? a[k].length : a[k] != null && typeof a[k] !== 'object' && String(a[k]).trim() !== ''));
      return rest.length ? `<div class="sec-title">Otras respuestas</div><div class="card iq-ans">${rest.map(k => { const x = old.find(y => y.k === k) || {k, l: k, t: Array.isArray(a[k]) ? 'checks' : 'text'};
        return `<div><small>${esc(x.l)}</small><div>${esc(ifVal(x, a[k])).replace(/\n/g, '<br>')}</div></div>`; }).join('')}</div>` : ''; })()}
  `, {backBtn: true, sub: 'Formulario de inicio'});
};
Object.assign(intakeActs, {
  iqOpen: el => go('intakeView', {id: el.dataset.id}),
  iqCoachEdit: el => { S.draft = null; go('intake', {cid: el.dataset.id}); },
  async iqMode(el){ try { await refreshSettings(); const all = intakeModeAll(); if (el.dataset.v === 'auto') delete all[el.dataset.id]; else all[el.dataset.id] = el.dataset.v;
    await api.saveSetting('intake_mode', JSON.stringify(all)); await refreshSettings(); toast('Guardado'); render(); } catch(e){ toast(e.message); } },
  async iqAgain(el){
    if (!(await confirmBox('Pedírselo otra vez', 'Al entrar verá el formulario con sus respuestas anteriores para revisarlas y volver a enviarlo. No podrá usar la app hasta que lo envíe.', 'Sí, pedírselo'))) return;
    try { const f = await api.intake(el.dataset.id); await api.intakeSave({client_id: el.dataset.id, answers: f?.answers || {}, step: 0, status: 'draft', submitted_at: null});
      await refreshSettings(); const all = intakeModeAll(); all[el.dataset.id] = 'ask'; await api.saveSetting('intake_mode', JSON.stringify(all)); await refreshSettings();
      toast('Se lo pedirá la próxima vez que entre'); render(); } catch(e){ toast(e.message); }
  },
  async iqApply(el){
    const cid = el.dataset.id, a = (await api.intake(cid))?.answers || {}; const done = [];
    try {
      await refreshSettings();
      const rs = {...(restrAll()[cid] || {})};
      if ((a.alerg || []).some(x => /^Celiaqu/.test(x))) rs.gluten = true;
      if ((a.alerg || []).some(x => /lactosa/.test(x))) rs.lactosa = true;
      if (JSON.stringify(rs) !== JSON.stringify(restrAll()[cid] || {})){ const all = restrAll(); all[cid] = rs; await api.saveSetting('diet_restrict', JSON.stringify(all)); done.push('intolerancias'); }
      if (a.event === 'Sí' && a.event_date){ await refreshSettings(); const all = compAll(), l = compList(cid);
        if (!l.some(x => x.date === a.event_date)){ l.push({name: (a.event_name || '').trim(), date: a.event_date, taper: 10, place: ''});
          all[cid] = l.sort((x, y) => x.date < y.date ? -1 : 1);
          await api.saveSetting('competitions', JSON.stringify(all)); done.push('competición'); } }
      await refreshSettings(); toast(done.length ? `Pasado a la Ficha: ${done.join(' y ')}` : 'La Ficha ya estaba al día');
    } catch(e){ toast(e.message); }
  },
});
/* ---------- Coach: pasar el formulario a Claude (Markdown) ---------- */
function intakeMarkdown(c, f){
  const a = f.answers || {}, tr = trainingFor(c.id), fl = intakeFlags(a), L = [];
  const age = a.birth_date ? Math.floor((Date.now() - parseDate(a.birth_date)) / 31557600000) : null;
  const line = (x, v) => { const t = ifVal(x, v).trim(), q = /[.:?!]$/.test(x.l) ? x.l : x.l + ':'; if (t) L.push(`- **${q}** ${t.replace(/\n/g, '\n  ')}`); };
  L.push(`# Formulario de inicio · ${c.full_name || 'Cliente'}`, '');
  L.push(`- Cliente: ${c.full_name || '-'}${c.email ? ` (${c.email})` : ''}`);
  if (age != null) L.push(`- Edad: ${age} años${a.sex ? ' · ' + a.sex : ''}`);
  L.push(`- Servicio: ${svcLabel(c.id)}`);
  L.push(`- Estado: ${f.status === 'submitted' ? 'enviado el ' + fmtDate((f.submitted_at || '').slice(0, 10), {day: 'numeric', month: 'long', year: 'numeric'}) : 'a medias'}${a._edited_at ? ' · corregido el ' + fmtDate(a._edited_at.slice(0, 10), {day: 'numeric', month: 'long', year: 'numeric'}) : ''}`);
  L.push(`- Avisos de salud: ${fl.length ? fl.map(x => x.t).join('; ') : 'ninguno'}`, '');
  IFS().forEach(st => { const rows = st.f.filter(x => x.k && ifVisible(x, a, tr) && !ifEmpty(x, a[x.k]));
    if (rows.length){ L.push(`## ${st.t}`, ''); rows.forEach(x => line(x, a[x.k])); L.push(''); } });
  const now = new Set(IFS().flatMap(st => st.f.map(x => x.k))), old = [...IF_DEFAULT.flatMap(st => st.f), IF_APP_RULE];
  const rest = Object.keys(a).filter(k => !k.startsWith('_') && !now.has(k) && (Array.isArray(a[k]) ? a[k].length : a[k] != null && typeof a[k] !== 'object' && String(a[k]).trim() !== ''));
  if (rest.length){ L.push('## Otras respuestas', ''); rest.forEach(k => line(old.find(y => y.k === k) || {k, l: k, t: Array.isArray(a[k]) ? 'checks' : 'text'}, a[k])); L.push(''); }
  L.push(`_Exportado desde JPR Coach el ${fmtDate(today(), {day: 'numeric', month: 'long', year: 'numeric'})}._`);
  return L.join('\n').replace(/\n{3,}/g, '\n\n');
}
// Se prepara al pintar la pantalla: así "Enviar a Claude" abre el menú de compartir al instante (Safari lo exige)
function iqClaudeBtns(c, f){
  S.iqMd = S.iqMd || {};
  S.iqMd[c.id] = {md: intakeMarkdown(c, f), file: `Formulario de inicio - ${(c.full_name || 'cliente').replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'cliente'}.md`};
  return `<button class="btn block" data-act="iqClaude" data-id="${esc(c.id)}">${icon('send')} Enviar a Claude</button>
    <div class="row" style="gap:6px"><button class="btn light sm grow" data-act="iqCopy" data-id="${esc(c.id)}">${icon('copy')} Copiar texto</button>
    <button class="btn light sm grow" data-act="iqDown" data-id="${esc(c.id)}">${icon('file')} Descargar .md</button></div>`;
}
function iqDownload(x){
  const u = URL.createObjectURL(new Blob([x.md], {type: 'text/markdown;charset=utf-8'})), l = document.createElement('a');
  l.href = u; l.download = x.file; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}
Object.assign(intakeActs, {
  async iqClaude(el){
    const x = (S.iqMd || {})[el.dataset.id]; if (!x) return;
    const file = new File([x.md], x.file, {type: 'text/plain'});
    try {
      if (navigator.canShare && navigator.canShare({files: [file]})) return await navigator.share({files: [file], title: x.file});
      if (navigator.share) return await navigator.share({title: x.file, text: x.md});
    } catch(e){ if (e.name === 'AbortError') return; console.warn('compartir', e); }
    iqDownload(x); try { await navigator.clipboard.writeText(x.md); } catch(e){}
    toast('Este navegador no deja compartir: lo he descargado y copiado. Pégalo en tu proyecto de Claude.', 5500);
  },
  async iqCopy(el){ const x = (S.iqMd || {})[el.dataset.id]; if (!x) return;
    try { await navigator.clipboard.writeText(x.md); toast('Copiado. En Claude: proyecto > Añadir contenido > Añadir texto.', 4500); } catch(e){ iqDownload(x); toast('No se pudo copiar: lo he descargado'); } },
  iqDown(el){ const x = (S.iqMd || {})[el.dataset.id]; if (x) iqDownload(x); },
});
Object.assign(ACT, intakeActs);

/* ---------- Política de privacidad (borrador) ---------- */
const PRIVACY_HTML = `<h2>Política de privacidad</h2>
<p class="tiny muted">Borrador pendiente de revisión legal.</p>
<div class="small" style="line-height:1.55">
<p><b>Responsable:</b> ${esc(CFG.COACH_NAME || 'el coach')} (${esc(CFG.BRAND || 'JPR Coach')}).</p>
<p><b>Qué datos tratamos:</b> nombre, email, teléfono, fecha de nacimiento, altura, peso, medidas corporales, entrenos y notas sobre tu estado (sueño, estrés, molestias). Algunos son datos de salud.</p>
<p><b>Para qué:</b> solo para preparar y seguir tu plan de entrenamiento y alimentación.</p>
<p><b>App Conectar mi salud (opcional):</b> solo si tú lo conectas y das tu permiso en Perfil › Conectar mi salud, recibimos los datos que marques (pasos, sueño, pulsaciones en reposo, variabilidad cardiaca, calorías activas y peso). Los envía un atajo de tu iPhone. Puedes cambiar qué compartes o desconectarlo cuando quieras, y borrar lo ya enviado.</p>
<p><b>Avisos en el móvil (opcional):</b> si los activas, guardamos la dirección de avisos de tu móvil para mandarte recordatorios, como el aviso de pasos de la noche. Puedes desactivarlos en Perfil o en los Ajustes de tu móvil.</p>
<p><b>Base legal:</b> tu consentimiento explícito, que das al crear la cuenta y puedes retirar cuando quieras.</p>
<p><b>Quién los ve:</b> tú y tu coach. Se guardan en servidores de Supabase en la Unión Europea. No se venden ni se ceden a terceros.</p>
<p><b>Cuánto tiempo:</b> mientras seas cliente. Si te das de baja, se borran cuando lo pidas.</p>
<p><b>Tus derechos:</b> puedes pedir acceso, corrección, borrado o una copia de tus datos escribiendo a tu coach. También puedes reclamar ante la Agencia Española de Protección de Datos.</p>
</div>`;

/* =====================================================================
   Arranque
   ===================================================================== */
/* Actualizaciones: al volver a la app busca versión nueva y, cuando se instala, recarga (sin perder lo que se está escribiendo) */
const APP_VERSION = 73;
if ('serviceWorker' in navigator){
  const had = !!navigator.serviceWorker.controller; let pend = false;
  const reloadSafe = () => { if (!S.draft) location.reload(); else pend = true; };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) reloadSafe(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
    if (pend && !S.draft) location.reload();
  });
}
async function boot(){
  try {
    const sess = await api.session();
    if (!sess){ S.me = null; return go('login', {}, false); }
    S.me = await api.me();
    if (!S.me){ await api.signOut(); return go('login', {}, false); }
    if (S.recovery || /type=recovery/.test(location.hash)) { S.recovery = true; return go('resetPw', {}, false); }
    if (S.me.role !== 'coach' && S.me.status !== 'active') return go('pending', {}, false);
    flushOutbox();
    S.unread = S.unread || {};
    if (!S.unsub){ try { S.unsub = api.subscribe(onNewMessage); } catch(e){ console.warn(e); } }
    refreshUnread();
    await refreshSettings();
    if (S.me.role !== 'coach'){ try { S.myRule = planRule(progOf(S.me.id, (await api.billing(S.me.id).catch(() => null))?.plan_name)); } catch(e){} }
    S.intakeReq = await intakeRequired();
    if (S.intakeReq){ S.stack = []; go('intake', {}, false); maybeWelcome(); return; }
    home();
    const pgo = new URLSearchParams(location.search).get('go'); if (pgo){ try { history.replaceState(null, '', location.pathname); } catch(e){} goFromPush(pgo); }
    maybeWelcome();
  } catch(e){
    console.error(e);
    if (isNetErr(e)) $('#app').innerHTML = authWrap(`<h1>Sin conexión</h1><p>No hemos podido conectar. Comprueba tu internet y vuelve a intentarlo.</p><button class="btn block" data-act="reload">Reintentar</button>`);
    else { S.me = null; go('login', {}, false); }
  }
}
api.onAuth((ev) => { if (ev === 'PASSWORD_RECOVERY'){ S.recovery = true; go('resetPw', {}, false); } });
boot();
})();
