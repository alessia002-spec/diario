'use strict';

/* =========================================================
   Diario allenamenti di Massimo — bici, sci alpinismo, sci di fondo, corsa, forza
   Dati salvati in localStorage e, se la sincronizzazione è attiva,
   copiati su Firebase per averli uguali su iPhone, iPad e computer.
   ========================================================= */

const STORAGE_KEY = 'diario-massimo:allenamenti';
const LAST_SPORT_KEY = 'diario-massimo:ultimo-sport';
const ULTIMO_BACKUP_KEY = 'diario-massimo:ultimo-backup';
const AVVISO_HOME_KEY = 'diario-massimo:avviso-home-chiuso';

const SPORTS = {
  bici:         { nome: 'Bici',         breve: 'Bici',   icona: '🚴', tipi: ['Strada', 'Gravel', 'MTB', 'Rulli'] },
  scialpinismo: { nome: 'Sci Alpinismo', breve: 'Sci Alp.', icona: '🏔️', tipi: ['Gita', 'Pista', 'Gara'] },
  fondo:        { nome: 'Sci di fondo', breve: 'Fondo',  icona: '🎿', tipi: ['Skating', 'Classico'] },
  corsa:        { nome: 'Corsa',        breve: 'Corsa',  icona: '🏃', tipi: ['Strada', 'Trail', 'Pista', 'Tapis roulant'] },
  forza:        { nome: 'Forza',        breve: 'Forza',  icona: '🏋️', tipi: ['Pesi', 'Corpo libero', 'Circuito', 'Core e stretching'], palestra: true },
};

/** Esercizi suggeriti mentre si scrive (insieme a quelli già usati da Massimo). */
const ESERCIZI_COMUNI = ['Panca piana', 'Squat', 'Stacco da terra', 'Military press', 'Rematore con bilanciere', 'Trazioni', 'Lat machine',
  'Leg press', 'Affondi', 'Hip thrust', 'Curl bicipiti', 'French press', 'Dip', 'Calf raise', 'Plank', 'Crunch', 'Russian twist', 'Pulley'];

/** Converte i vecchi allenamenti "sci" (versione con un solo sport sci). */
function migra(a) {
  if (a && a.sport === 'sci') {
    const fondo = /fondo/i.test(a.tipo || '');
    return { ...a, sport: fondo ? 'fondo' : 'scialpinismo', tipo: fondo ? 'Skating' : (a.tipo === 'Scialpinismo' ? 'Gita' : a.tipo) };
  }
  if (a && a.sport === 'scialpinismo' && a.tipo === 'Risalita in pista') return { ...a, tipo: 'Pista' };
  return a;
}
const SPORT_KEYS = Object.keys(SPORTS);
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const MESI_BREVI = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

/* ---------------- Utility ---------------- */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Lettura/scrittura sicura: in finestre private o pagine incorporate lo storage può non funzionare. */
const leggi = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const scrivi = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };

/** true quando il diario gira dentro un'altra pagina (es. la versione di prova su claude.ai). */
const IN_PROVA = (() => { try { return window.self !== window.top; } catch { return true; } })();

const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Numero in formato italiano: 8.266 / 12,5 (sempre col punto delle migliaia). */
function fmtNum(n, dec = 0) {
  const f = 10 ** dec;
  const v = Math.round(Number(n || 0) * f) / f;
  const [int, frac] = Math.abs(v).toFixed(dec).split('.');
  const intFmt = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fracFmt = frac ? frac.replace(/0+$/, '') : '';
  return (v < 0 ? '-' : '') + intFmt + (fracFmt ? ',' + fracFmt : '');
}
const plurale = (n, uno, tanti) => `${n} ${n === 1 ? uno : tanti}`;
function fmtDurata(min) {
  min = Math.round(min || 0);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${pad(m)}′` : `${m}′`;
}
function fmtDataLunga(key) {
  return fromKey(key).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function fmtDataBreve(key) {
  return fromKey(key).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
}

/** Velocità / passo calcolati in base allo sport. */
function derivato(a) {
  if (!a.minuti) return '';
  const ore = a.minuti / 60;
  if (a.sport === 'corsa' && a.km) {
    const sec = Math.round((a.minuti * 60) / a.km);
    return `${Math.floor(sec / 60)}:${pad(sec % 60)} /km`;
  }
  if (a.sport === 'scialpinismo' && a.dislivello) {
    return `${fmtNum(a.dislivello / ore)} m/h`;
  }
  if (a.km) return `${fmtNum(a.km / ore, 1)} km/h`;
  return '';
}

function totali(lista) {
  return lista.reduce((t, a) => ({
    n: t.n + 1,
    km: t.km + (a.km || 0),
    disl: t.disl + (a.dislivello || 0),
    min: t.min + (a.minuti || 0),
    esercizi: t.esercizi + (a.esercizi || []).length,
    volume: t.volume + volume(a),
  }), { n: 0, km: 0, disl: 0, min: 0, esercizi: 0, volume: 0 });
}

/* ---------------- Stato & storage ---------------- */
function valido(a) {
  return a && typeof a === 'object'
    && /^\d{4}-\d{2}-\d{2}$/.test(a.date)
    && SPORT_KEYS.includes(a.sport);
}
function normalizza(a) {
  return {
    id: String(a.id || nuovoId()),
    date: a.date,
    sport: a.sport,
    tipo: String(a.tipo || ''),
    km: Math.max(0, Number(a.km) || 0),
    dislivello: Math.max(0, Math.round(Number(a.dislivello) || 0)),
    minuti: Math.max(0, Math.round(Number(a.minuti) || 0)),
    note: String(a.note || ''),
    ...(a.sport === 'forza' && Array.isArray(a.esercizi) && a.esercizi.length
      ? { esercizi: a.esercizi.map(normalizzaEsercizio).filter((e) => e.nome) } : {}),
    ...(a.esempio ? { esempio: true } : {}),
  };
}
function normalizzaEsercizio(e) {
  return {
    nome: String(e?.nome || '').trim().slice(0, 60),
    serie: Math.max(0, Math.round(Number(e?.serie) || 0)),
    rip: String(e?.rip ?? '').trim().slice(0, 10),
    kg: Math.max(0, Number(e?.kg) || 0),
  };
}

/* ---------------- Esercizi di forza ---------------- */
/** "Panca piana 4 × 8 × 60 kg" */
function fmtEsercizio(e) {
  const parti = [];
  if (e.serie) parti.push(String(e.serie));
  if (e.rip) parti.push(e.rip);
  let txt = parti.join(' × ');
  if (e.kg) txt += `${txt ? ' × ' : ''}${fmtNum(e.kg, 1)} kg`;
  return txt;
}
/** Volume = serie × ripetizioni × kg (solo dove sono tutti numeri). */
function volume(a) {
  return (a.esercizi || []).reduce((t, e) => t + (e.serie || 0) * (parseInt(e.rip, 10) || 0) * (e.kg || 0), 0);
}
function fmtVolume(kg) {
  return kg >= 1000 ? `${fmtNum(kg / 1000, 1)} t` : `${fmtNum(kg)} kg`;
}
const chiaveEsercizio = (nome) => nome.trim().toLowerCase().replace(/\s+/g, ' ');
function carica() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw.map(migra).filter(valido).map(normalizza) : [];
  } catch {
    return [];
  }
}
/**
 * Per la sincronizzazione tra dispositivi: quando è stato cambiato o eliminato
 * ogni allenamento ({ id: millisecondi }). Gli allenamenti restano nel formato di sempre.
 */
const ORARI_KEY = 'diario-massimo:orari';
function caricaOrari() {
  try {
    const o = JSON.parse(leggi(ORARI_KEY) || '{}') || {};
    return { modificati: o.modificati || {}, eliminati: o.eliminati || {} };
  } catch {
    return { modificati: {}, eliminati: {} };
  }
}
let orari = caricaOrari();
/** Come erano gli allenamenti all'ultimo salvataggio (per capire cosa è cambiato). */
let fotografia = new Map();
function fotografa() {
  fotografia = new Map(state.allenamenti.filter((a) => !a.esempio).map((a) => [a.id, JSON.stringify(a)]));
}
function scriviDati() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.allenamenti));
    localStorage.setItem(ORARI_KEY, JSON.stringify(orari));
  } catch (e) {
    avvisa('Impossibile salvare i dati: ' + e.message);
  }
}
function salva() {
  const ora = Date.now();
  const presenti = new Set();
  for (const a of state.allenamenti) {
    if (a.esempio) continue; // i dati di esempio restano solo su questo dispositivo
    presenti.add(a.id);
    if (fotografia.get(a.id) !== JSON.stringify(a)) {
      orari.modificati[a.id] = ora;
      delete orari.eliminati[a.id];
    }
  }
  for (const id of fotografia.keys()) {
    if (!presenti.has(id)) {
      orari.eliminati[id] = ora;
      delete orari.modificati[id];
    }
  }
  fotografa();
  scriviDati();
  programmaSync();
}

const oggi = new Date();
const state = {
  allenamenti: carica(),
  mese: new Date(oggi.getFullYear(), oggi.getMonth(), 1),
  anno: oggi.getFullYear(),
  filtroSport: 'tutti',
  metrica: 'ore',
  vista: 'calendario',
  giornoAperto: null,   // data del dialog "giorno" aperto
  inModifica: null,     // id dell'allenamento in modifica
};
fotografa();

function ordinati(lista) {
  return lista.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
function delMese(y, m) {
  const pref = `${y}-${pad(m + 1)}`;
  return state.allenamenti.filter((a) => a.date.startsWith(pref));
}
function dellAnno(y, finoA = null) {
  return state.allenamenti.filter((a) => a.date.startsWith(`${y}-`) && (!finoA || a.date.slice(5) <= finoA));
}

/* ---------------- Render: calendario ---------------- */
function renderCalendario() {
  const y = state.mese.getFullYear();
  const m = state.mese.getMonth();
  $('#month-label').textContent = `${MESI[m]} ${y}`;

  const perGiorno = new Map();
  for (const a of ordinati(state.allenamenti)) {
    if (!perGiorno.has(a.date)) perGiorno.set(a.date, []);
    perGiorno.get(a.date).push(a);
  }

  const offset = (new Date(y, m, 1).getDay() + 6) % 7; // lunedì = 0
  const giorni = new Date(y, m + 1, 0).getDate();
  const celle = Math.ceil((offset + giorni) / 7) * 7;
  const oggiKey = toKey(new Date());

  let html = '';
  for (let i = 0; i < celle; i++) {
    const d = new Date(y, m, 1 - offset + i);
    const key = toKey(d);
    const lista = perGiorno.get(key) || [];
    const cls = ['day'];
    if (d.getMonth() !== m) cls.push('fuori');
    if (key === oggiKey) cls.push('oggi');
    if (i % 7 >= 5) cls.push('weekend');

    const chips = lista.slice(0, 3).map((a) => {
      const val = a.km ? `${fmtNum(a.km)}`
        : a.minuti ? fmtDurata(a.minuti)
        : `${(a.esercizi || []).length} es.`;
      return `<span class="chip ${a.sport}">${SPORTS[a.sport].icona}<b>${val}</b></span>`;
    }).join('');
    const extra = lista.length > 3 ? `<span class="more">+${lista.length - 3}</span>` : '';
    const label = `${fmtDataLunga(key)}: ${lista.length ? plurale(lista.length, 'allenamento', 'allenamenti') : 'nessun allenamento'}`;

    html += `<button class="${cls.join(' ')}" data-date="${key}" aria-label="${esc(label)}">
      <span class="day-num">${d.getDate()}</span>${chips}${extra}
    </button>`;
  }
  $('#calendar').innerHTML = html;

  renderRiepilogo($('#month-summary'), delMese(y, m));
}

/* ---------------- Render: card riepilogo ---------------- */
function cardHtml(titolo, cls, t, extra = '') {
  const vuoto = t.n === 0 ? ' vuoto' : '';
  const palestra = SPORTS[cls]?.palestra;
  const righe = palestra
    ? `<dt>Tempo</dt><dd>${fmtDurata(t.min)}</dd>
      <dt>Esercizi</dt><dd>${fmtNum(t.esercizi)}</dd>
      <dt>Volume</dt><dd>${t.volume ? fmtVolume(t.volume) : '–'}</dd>`
    : `<dt>Km</dt><dd>${fmtNum(t.km)}</dd>
      <dt>D+</dt><dd>${fmtNum(t.disl)} m</dd>
      <dt>Tempo</dt><dd>${fmtDurata(t.min)}</dd>`;
  return `<div class="stat-card ${cls}${vuoto}">
    <h4>${titolo} <small>${palestra ? plurale(t.n, 'seduta', 'sedute') : cls === 'totale' ? plurale(t.n, 'allenamento', 'allenamenti') : plurale(t.n, 'uscita', 'uscite')}</small></h4>
    <dl>${righe}</dl>${extra}
  </div>`;
}

function renderRiepilogo(el, lista, confronto = null, sports = SPORT_KEYS) {
  let html = sports.map((s) => {
    const S = SPORTS[s];
    return cardHtml(`${S.icona} ${S.nome}`, s, totali(lista.filter((a) => a.sport === s)));
  }).join('');

  if (sports.length > 1) {
    const tot = totali(lista);
    let extra = '';
    if (confronto) {
      const prev = totali(confronto.lista);
      if (prev.min >= 600) { // confronto solo con almeno 10 ore di storico, altrimenti la % non dice nulla
        const diff = Math.round(((tot.min - prev.min) / prev.min) * 100);
        const cls = diff >= 0 ? 'su' : 'giu';
        extra = `<div class="delta">Ore vs ${esc(confronto.etichetta)}: <span class="${cls}">${diff >= 0 ? '+' : ''}${diff}%</span></div>`;
      }
    }
    html += cardHtml('Totale', 'totale', tot, extra);
  }
  el.innerHTML = html;
}

/* ---------------- Render: statistiche ---------------- */
function renderStatistiche() {
  const y = state.anno;
  $('#year-label').textContent = String(y);
  $$('#sport-filter button').forEach((b) => b.classList.toggle('active', b.dataset.sport === state.filtroSport));
  $$('#metric-switch button').forEach((b) => b.classList.toggle('active', b.dataset.metric === state.metrica));

  const sports = state.filtroSport === 'tutti' ? SPORT_KEYS : [state.filtroSport];
  const lista = dellAnno(y).filter((a) => sports.includes(a.sport));

  // Confronto con l'anno precedente: se è l'anno in corso, stesso periodo.
  const annoCorrente = new Date().getFullYear();
  const finoA = y === annoCorrente ? toKey(new Date()).slice(5) : null;
  const confronto = {
    lista: dellAnno(y - 1, finoA).filter((a) => sports.includes(a.sport)),
    etichetta: finoA ? `stesso periodo ${y - 1}` : String(y - 1),
  };
  renderRiepilogo($('#year-summary'), lista, confronto, sports);
  renderGrafico(lista, sports);
  renderRecord(lista, sports);
}

function valoreMetrica(a) {
  if (state.metrica === 'km') return a.km || 0;
  if (state.metrica === 'disl') return a.dislivello || 0;
  return (a.minuti || 0) / 60;
}
function fmtMetrica(v) {
  if (state.metrica === 'disl') return v >= 1000 ? `${fmtNum(v / 1000, 1)}k` : fmtNum(v);
  if (state.metrica === 'ore') return v >= 10 ? fmtNum(v) : fmtNum(v, 1);
  return fmtNum(v);
}

function renderGrafico(lista, sports) {
  const dati = MESI_BREVI.map(() => Object.fromEntries(sports.map((s) => [s, 0])));
  for (const a of lista) {
    const mi = Number(a.date.slice(5, 7)) - 1;
    dati[mi][a.sport] += valoreMetrica(a);
  }
  const tot = dati.map((o) => Object.values(o).reduce((x, v) => x + v, 0));
  const max = Math.max(...tot) || 1;
  const now = new Date();
  const meseCorrente = state.anno === now.getFullYear() ? now.getMonth() : -1;
  const unita = { ore: 'ore', km: 'km', disl: 'm di dislivello' }[state.metrica];

  $('#year-chart').innerHTML = dati.map((o, i) => {
    const segs = sports.map((s) => (o[s] > 0 ? `<div class="seg ${s}" style="height:${(o[s] / max) * 100}%"></div>` : '')).join('');
    const title = `${MESI[i]}: ${fmtMetrica(tot[i])} ${unita}`;
    return `<div class="bar-col${i === meseCorrente ? ' corrente' : ''}" title="${esc(title)}" data-month="${i}">
      <span class="bar-val">${tot[i] ? fmtMetrica(tot[i]) : ''}</span>
      <div class="bar">${segs}</div>
      <span class="bar-lbl">${MESI_BREVI[i]}</span>
    </div>`;
  }).join('');
}

function renderRecord(lista, sports) {
  const righe = [];
  const migliore = (arr, campo) => arr.reduce((best, a) => (a[campo] > (best ? best[campo] : 0) ? a : best), null);

  for (const s of sports) {
    const S = SPORTS[s];
    const delloSport = lista.filter((a) => a.sport === s);
    const km = migliore(delloSport, 'km');
    const disl = migliore(delloSport, 'dislivello');
    const dur = migliore(delloSport, 'minuti');
    if (km) righe.push({ a: km, titolo: `${S.nome}: uscita più lunga`, val: `${fmtNum(km.km, 1)} km` });
    if (disl) righe.push({ a: disl, titolo: `${S.nome}: più dislivello`, val: `${fmtNum(disl.dislivello)} m` });
    if (dur && dur !== km) righe.push({ a: dur, titolo: `${S.nome}: più tempo`, val: fmtDurata(dur.minuti) });
  }

  const esercizi = sports.includes('forza') ? recordEsercizi(lista) : [];

  if (!righe.length && !esercizi.length) {
    $('#records').innerHTML = `<div class="empty">Nessun allenamento registrato nel ${state.anno}.</div>`;
    return;
  }
  let html = righe.map((r) => `
    <div class="record" data-date="${r.a.date}">
      <span class="ico">${SPORTS[r.a.sport].icona}</span>
      <span class="txt"><strong>${esc(r.titolo)}</strong><span>${fmtDataBreve(r.a.date)}${r.a.tipo ? ' · ' + esc(r.a.tipo) : ''}${r.a.note ? ' · ' + esc(r.a.note) : ''}</span></span>
      <span class="val">${r.val}</span>
    </div>`).join('');

  if (esercizi.length) {
    html += `<h4 class="records-sub">🏋️ Massimali in palestra</h4>` + esercizi.map((r) => `
    <div class="record" data-date="${r.data}">
      <span class="ico">💪</span>
      <span class="txt"><strong>${esc(r.nome)}</strong><span>${fmtDataBreve(r.data)}${r.dettaglio ? ' · ' + esc(r.dettaglio) : ''}${r.progresso ? ` · <em class="su">${esc(r.progresso)}</em>` : ''}</span></span>
      <span class="val">${fmtNum(r.kg, 1)} kg</span>
    </div>`).join('');
  }
  $('#records').innerHTML = html;
}

/** Per ogni esercizio con i kg: peso massimo dell'anno e progresso dalla prima volta. */
function recordEsercizi(lista) {
  const perEsercizio = new Map();
  for (const a of ordinati(lista.filter((x) => x.sport === 'forza'))) {
    for (const e of a.esercizi || []) {
      if (!e.kg) continue;
      const k = chiaveEsercizio(e.nome);
      if (!perEsercizio.has(k)) perEsercizio.set(k, { nome: e.nome, primo: { kg: e.kg, data: a.date }, max: null });
      const r = perEsercizio.get(k);
      if (!r.max || e.kg > r.max.kg) r.max = { kg: e.kg, data: a.date, e };
    }
  }
  return Array.from(perEsercizio.values())
    .map((r) => ({
      nome: r.nome,
      kg: r.max.kg,
      data: r.max.data,
      dettaglio: [r.max.e.serie, r.max.e.rip].filter(Boolean).join(' × '),
      progresso: r.max.kg > r.primo.kg ? `+${fmtNum(r.max.kg - r.primo.kg, 1)} kg dal ${fmtDataBreve(r.primo.data)}` : '',
    }))
    .sort((x, y) => x.nome.localeCompare(y.nome, 'it'));
}

/* ---------------- Render: dati ---------------- */
function renderDati() {
  const n = state.allenamenti.length;
  const esempi = state.allenamenti.filter((a) => a.esempio).length;
  let info = n === 0 ? 'Nessun allenamento registrato.' : plurale(n, 'allenamento registrato', 'allenamenti registrati');
  if (n) {
    const primo = ordinati(state.allenamenti)[0];
    info += ` dal ${fmtDataLunga(primo.date).replace(/^\w+ /, '')}.`;
  }
  if (esempi) info += ` (${esempi} sono di esempio)`;
  $('#data-info').textContent = info;
  $('#remove-sample').hidden = esempi === 0;
  renderSync();
}

function renderSottotitolo() {
  const now = new Date();
  const t = totali(delMese(now.getFullYear(), now.getMonth()));
  const mese = MESI[now.getMonth()];
  $('#subtitle').textContent = t.n
    ? [`${mese}: ${plurale(t.n, 'allenamento', 'allenamenti')}`, fmtDurata(t.min), t.km ? `${fmtNum(t.km)} km` : '', t.disl ? `${fmtNum(t.disl)} m D+` : ''].filter(Boolean).join(' · ')
    : `Nessun allenamento a ${mese.toLowerCase()} — dai che si parte! 💪`;
}

function render() {
  renderSottotitolo();
  renderAvvisi();
  if (state.vista === 'calendario') renderCalendario();
  if (state.vista === 'statistiche') renderStatistiche();
  if (state.vista === 'dati') renderDati();
  if (state.giornoAperto && $('#day-dialog').open) renderGiorno(state.giornoAperto);
}

/* ---------------- Navigazione ---------------- */
function mostraVista(vista) {
  state.vista = vista;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${vista}`));
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === vista));
  $('#fab').classList.toggle('hidden', vista === 'dati');
  window.scrollTo(0, 0);
  render();
}
function cambiaMese(delta) {
  state.mese = new Date(state.mese.getFullYear(), state.mese.getMonth() + delta, 1);
  renderCalendario();
}

/* ---------------- Dialog giorno ---------------- */
function apriGiorno(key) {
  const lista = state.allenamenti.filter((a) => a.date === key);
  if (!lista.length) { apriForm({ date: key }); return; }
  state.giornoAperto = key;
  renderGiorno(key);
  $('#day-dialog').showModal();
}
function renderGiorno(key) {
  const lista = ordinati(state.allenamenti.filter((a) => a.date === key));
  if (!lista.length) { $('#day-dialog').close(); return; }
  $('#day-title').textContent = fmtDataLunga(key);
  $('#day-list').innerHTML = lista.map((a) => {
    const S = SPORTS[a.sport];
    const stats = [
      a.km ? `<span>📏 ${fmtNum(a.km, 1)} km</span>` : '',
      a.dislivello ? `<span>⛰️ ${fmtNum(a.dislivello)} m</span>` : '',
      a.minuti ? `<span>⏱️ ${fmtDurata(a.minuti)}</span>` : '',
      derivato(a) ? `<span>⚡ ${derivato(a)}</span>` : '',
      volume(a) ? `<span>💪 ${fmtVolume(volume(a))}</span>` : '',
    ].join('');
    const esercizi = (a.esercizi || []).length
      ? `<ul class="w-esercizi">${a.esercizi.map((e) => `<li><span>${esc(e.nome)}</span><b>${esc(fmtEsercizio(e))}</b></li>`).join('')}</ul>`
      : '';
    return `<button class="workout ${a.sport}" data-id="${a.id}">
      <div class="w-head"><span>${S.icona} ${S.nome}${a.tipo ? ' · ' + esc(a.tipo) : ''}</span><small>modifica ›</small></div>
      <div class="w-stats">${stats}</div>
      ${esercizi}
      ${a.note ? `<div class="w-note">${esc(a.note)}</div>` : ''}
    </button>`;
  }).join('');
}

/* ---------------- Form allenamento ---------------- */
const form = $('#workout-form');

function popolaTipi(sport, selezionato = '') {
  const tipi = SPORTS[sport].tipi;
  const opts = tipi.includes(selezionato) || !selezionato ? tipi : [selezionato, ...tipi];
  form.tipo.innerHTML = opts.map((t) => `<option${t === selezionato ? ' selected' : ''}>${esc(t)}</option>`).join('');
}

function rigaEsercizioHtml(e = {}) {
  return `<div class="esercizio">
    <div class="es-top">
      <input class="es-nome" list="lista-esercizi" autocomplete="off" placeholder="Esercizio (es. Panca piana)" value="${esc(e.nome || '')}" aria-label="Nome esercizio">
      <button type="button" class="icon-btn close" data-rimuovi-es aria-label="Rimuovi esercizio">×</button>
    </div>
    <div class="es-nums">
      <label class="unit"><input class="es-serie" inputmode="numeric" autocomplete="off" placeholder="0" value="${e.serie || ''}" aria-label="Serie"><em>serie</em></label>
      <label class="unit"><input class="es-rip" inputmode="numeric" autocomplete="off" placeholder="0" value="${esc(e.rip || '')}" aria-label="Ripetizioni"><em>rip.</em></label>
      <label class="unit"><input class="es-kg" inputmode="decimal" autocomplete="off" placeholder="0" value="${e.kg ? String(e.kg).replace('.', ',') : ''}" aria-label="Chili"><em>kg</em></label>
    </div>
  </div>`;
}

function aggiornaListaEsercizi() {
  const usati = new Map();
  for (const a of state.allenamenti) for (const e of a.esercizi || []) usati.set(chiaveEsercizio(e.nome), e.nome);
  for (const n of ESERCIZI_COMUNI) if (!usati.has(chiaveEsercizio(n))) usati.set(chiaveEsercizio(n), n);
  $('#lista-esercizi').innerHTML = Array.from(usati.values()).map((n) => `<option value="${esc(n)}"></option>`).join('');
}

/** Forza: niente km/dislivello, ma la lista degli esercizi. */
function aggiornaCampiSport(sport) {
  const palestra = !!SPORTS[sport]?.palestra;
  $('#campo-km').hidden = palestra;
  $('#campo-disl').hidden = palestra;
  $('#campo-esercizi').hidden = !palestra;
  form.note.placeholder = palestra ? 'Es. giorno A, spalla un po\' rigida' : 'Es. giro del lago con Paolo, gambe buone';
  if (palestra && !$$('#esercizi-righe .esercizio').length) {
    $('#esercizi-righe').insertAdjacentHTML('beforeend', rigaEsercizioHtml());
  }
}

/** Legge le righe degli esercizi; restituisce { esercizi } o { errore }. */
function leggiEsercizi() {
  const esercizi = [];
  for (const [i, riga] of $$('#esercizi-righe .esercizio').entries()) {
    const v = (c) => riga.querySelector(c).value.trim();
    const nome = v('.es-nome');
    const serie = v('.es-serie');
    const rip = v('.es-rip');
    const kg = v('.es-kg');
    if (!nome && !serie && !rip && !kg) continue;
    if (!nome) return { errore: `Esercizio ${i + 1}: manca il nome.` };
    if (!/^\d*$/.test(serie)) return { errore: `${nome}: le serie devono essere un numero intero.` };
    if (kg && !/^\d*[.,]?\d*$/.test(kg)) return { errore: `${nome}: kg non validi, es. 62,5` };
    esercizi.push(normalizzaEsercizio({ nome, serie, rip, kg: Number(kg.replace(',', '.')) || 0 }));
  }
  return { esercizi };
}

function apriForm(dati = {}) {
  const esistente = dati.id ? state.allenamenti.find((a) => a.id === dati.id) : null;
  state.inModifica = esistente ? esistente.id : null;
  const a = esistente || {
    date: dati.date || toKey(new Date()),
    sport: leggi(LAST_SPORT_KEY) || 'bici',
  };
  const sport = SPORTS[a.sport] ? a.sport : 'bici';

  form.reset();
  $('#form-title').textContent = esistente ? 'Modifica allenamento' : 'Nuovo allenamento';
  $('#delete-workout').hidden = !esistente;
  $('#form-error').hidden = true;
  form.date.value = a.date;
  form.querySelector(`input[name="sport"][value="${sport}"]`).checked = true;
  popolaTipi(sport, a.tipo || leggi(`${LAST_SPORT_KEY}:${sport}`) || '');
  form.km.value = a.km ? String(a.km).replace('.', ',') : '';
  form.dislivello.value = a.dislivello || '';
  form.ore.value = a.minuti ? Math.floor(a.minuti / 60) : '';
  form.minuti.value = a.minuti ? pad(a.minuti % 60) : '';
  form.note.value = a.note || '';
  $('#esercizi-righe').innerHTML = (a.esercizi || []).map(rigaEsercizioHtml).join('');
  aggiornaListaEsercizi();
  aggiornaCampiSport(sport);

  $('#form-dialog').showModal();
  if (!esistente && !SPORTS[sport].palestra) setTimeout(() => form.km.focus(), 50);
}

function erroreForm(msg) {
  const el = $('#form-error');
  el.textContent = msg;
  el.hidden = false;
}

function salvaForm(e) {
  e.preventDefault();
  const sport = form.sport.value;
  const date = form.date.value;
  const num = (v) => Number(String(v).trim().replace(',', '.')) || 0;
  const palestra = !!SPORTS[sport]?.palestra;
  const kmTesto = palestra ? '' : form.km.value.trim();
  if (kmTesto && !/^\d*[.,]?\d*$/.test(kmTesto)) return erroreForm('Km non validi: usa solo numeri, es. 42,5');
  const campiNumerici = palestra ? [['ore', 'Ore'], ['minuti', 'Minuti']] : [['dislivello', 'Dislivello'], ['ore', 'Ore'], ['minuti', 'Minuti']];
  for (const [campo, nome] of campiNumerici) {
    if (!/^\d*$/.test(form[campo].value.trim())) return erroreForm(`${nome}: usa solo numeri interi.`);
  }
  const km = num(kmTesto);
  const dislivello = palestra ? 0 : Math.round(num(form.dislivello.value));
  let esercizi = [];
  if (palestra) {
    const r = leggiEsercizi();
    if (r.errore) return erroreForm(r.errore);
    esercizi = r.esercizi;
  }
  const minuti = Math.round(num(form.ore.value) * 60 + num(form.minuti.value));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return erroreForm('Inserisci una data valida.');
  if (!SPORTS[sport]) return erroreForm('Scegli uno sport.');
  if (km < 0 || dislivello < 0 || minuti < 0) return erroreForm('I valori non possono essere negativi.');
  if (palestra && !minuti && !esercizi.length) return erroreForm('Inserisci la durata o almeno un esercizio.');
  if (!palestra && !km && !minuti) return erroreForm('Inserisci almeno i km o la durata.');

  const record = normalizza({
    id: state.inModifica || nuovoId(),
    date, sport, km, dislivello, minuti, esercizi,
    tipo: form.tipo.value,
    note: form.note.value.trim(),
  });

  const idx = state.allenamenti.findIndex((a) => a.id === record.id);
  if (idx >= 0) state.allenamenti[idx] = record;
  else state.allenamenti.push(record);
  salva();

  scrivi(LAST_SPORT_KEY, sport);
  scrivi(`${LAST_SPORT_KEY}:${sport}`, record.tipo);

  $('#form-dialog').close();
  // Porta il calendario sul mese dell'allenamento salvato
  const d = fromKey(date);
  state.mese = new Date(d.getFullYear(), d.getMonth(), 1);
  render();
  toast(idx >= 0 ? 'Allenamento aggiornato ✓' : `${SPORTS[sport].icona} Allenamento salvato ✓`);
}

async function eliminaCorrente() {
  if (!state.inModifica) return;
  if (!(await chiedi('Eliminare questo allenamento?', { ok: 'Elimina', pericolo: true }))) return;
  state.allenamenti = state.allenamenti.filter((a) => a.id !== state.inModifica);
  salva();
  $('#form-dialog').close();
  render();
  toast('Allenamento eliminato');
}

/* ---------------- Backup / export ---------------- */
const suTelefono = () => window.matchMedia('(pointer: coarse)').matches;

/**
 * Salva un file. Sul telefono apre il menu Condividi (su iPhone: "Salva su File",
 * AirDrop, Mail…), che funziona anche quando il diario è installato come app.
 * Restituisce true se il file è stato salvato o condiviso.
 */
async function scarica(nome, contenuto, tipo) {
  if (IN_PROVA) {
    avvisa('Nella versione di prova online non si possono salvare file. Il backup e l\'export funzioneranno nell\'app installata sul telefono.');
    return false;
  }
  const blob = new Blob([contenuto], { type: tipo });
  if (suTelefono() && navigator.canShare) {
    const file = new File([blob], nome, { type: tipo });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: nome });
        return true;
      } catch (err) {
        if (err.name === 'AbortError') return false; // menu chiuso senza salvare
        // altrimenti prova col download classico
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

async function esportaJson() {
  const dati = {
    app: 'diario-massimo',
    versione: 1,
    esportato: new Date().toISOString(),
    allenamenti: ordinati(state.allenamenti),
  };
  const ok = await scarica(`diario-massimo-${toKey(new Date())}.json`, JSON.stringify(dati, null, 2), 'application/json');
  if (!ok) return;
  scrivi(ULTIMO_BACKUP_KEY, String(Date.now()));
  renderAvvisi();
  toast('Backup salvato ✓');
}

function importaJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const dati = JSON.parse(reader.result);
      const lista = Array.isArray(dati) ? dati : dati.allenamenti;
      if (!Array.isArray(lista)) throw new Error('formato non riconosciuto');
      const validi = lista.map(migra).filter(valido).map(normalizza);
      const mappa = new Map(state.allenamenti.map((a) => [a.id, a]));
      let nuovi = 0;
      for (const a of validi) {
        if (!mappa.has(a.id)) nuovi++;
        mappa.set(a.id, a);
      }
      state.allenamenti = Array.from(mappa.values());
      salva();
      render();
      toast(`Ripristinati ${validi.length} allenamenti (${nuovi} nuovi)`);
    } catch (err) {
      avvisa('Impossibile leggere il backup: ' + err.message);
    }
  };
  reader.readAsText(file);
}

async function esportaCsv() {
  const num = (n, dec) => (n ? Number(n).toFixed(dec).replace('.', ',') : '0');
  const cella = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const righe = [['Data', 'Sport', 'Tipo', 'Km', 'Dislivello (m)', 'Durata (h:mm)', 'Minuti', 'Esercizi', 'Note'].join(';')];
  for (const a of ordinati(state.allenamenti)) {
    righe.push([
      a.date.split('-').reverse().join('/'),
      SPORTS[a.sport].nome,
      cella(a.tipo),
      num(a.km, 1),
      a.dislivello,
      `${Math.floor(a.minuti / 60)}:${pad(a.minuti % 60)}`,
      a.minuti,
      cella((a.esercizi || []).map((e) => `${e.nome} ${fmtEsercizio(e)}`.trim()).join(' | ')),
      cella(a.note),
    ].join(';'));
  }
  const ok = await scarica(`allenamenti-massimo-${toKey(new Date())}.csv`, '\uFEFF' + righe.join('\r\n'), 'text/csv;charset=utf-8');
  if (ok) toast('CSV esportato ✓');
}

/* ---------------- Importazione da Garmin Connect (CSV) ----------------
   Su connect.garmin.com → Attività → Tutte le attività → "Esporta CSV".
   Il file ha una riga per attività con colonne tipo "Activity Type", "Date",
   "Title", "Distance", "Time", "Total Ascent" (o le stesse in italiano). */

/** Legge un CSV gestendo virgolette e separatore (virgola o punto e virgola). */
function leggiCsv(testo) {
  testo = testo.replace(/^﻿/, '');
  const primaRiga = testo.split(/\r?\n/, 1)[0];
  const sep = (primaRiga.match(/;/g) || []).length > (primaRiga.match(/,/g) || []).length ? ';' : ',';
  const righe = [];
  let riga = [];
  let cella = '';
  let virgolette = false;
  for (let i = 0; i < testo.length; i++) {
    const c = testo[i];
    if (virgolette) {
      if (c === '"' && testo[i + 1] === '"') { cella += '"'; i++; }
      else if (c === '"') virgolette = false;
      else cella += c;
    } else if (c === '"') virgolette = true;
    else if (c === sep) { riga.push(cella); cella = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && testo[i + 1] === '\n') i++;
      riga.push(cella); cella = '';
      if (riga.some((x) => x.trim() !== '')) righe.push(riga);
      riga = [];
    } else cella += c;
  }
  riga.push(cella);
  if (riga.some((x) => x.trim() !== '')) righe.push(riga);
  return righe;
}

/** Numero da testo Garmin: "1,234.5", "1.234,5", "12,35", "--". `intero` = valore senza decimali (es. metri). */
function numeroGarmin(s, intero = false) {
  s = String(s ?? '').trim().replace(/\s/g, '');
  if (!s || /^-+$/.test(s)) return 0;
  const punto = s.lastIndexOf('.');
  const virgola = s.lastIndexOf(',');
  let dec = null;
  if (punto >= 0 && virgola >= 0) {
    dec = punto > virgola ? '.' : ',';
  } else if (punto >= 0 || virgola >= 0) {
    const sep = punto >= 0 ? '.' : ',';
    const parti = s.split(sep);
    const migliaia = parti.length > 2 || (intero && parti[parti.length - 1].length === 3);
    dec = migliaia ? null : sep;
  }
  if (dec) s = s.split(dec === '.' ? ',' : '.').join('').replace(dec, '.');
  else s = s.replace(/[.,]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** "01:23:45" / "1:23:45.6" / "45:10" → minuti. */
function minutiGarmin(s) {
  const parti = String(s ?? '').trim().split(':').map((x) => Number(x.replace(',', '.')));
  if (parti.some((x) => !Number.isFinite(x))) return 0;
  if (parti.length === 3) return Math.round(parti[0] * 60 + parti[1] + parti[2] / 60);
  if (parti.length === 2) return Math.round(parti[0] + parti[1] / 60);
  return 0;
}

/** "2026-02-14 09:12:33", "14/02/2026 09:12" → "2026-02-14". */
function dataGarmin(s) {
  s = String(s ?? '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}

/** Tipo di attività Garmin → sport del diario (null = da ignorare, es. nuoto o sci in pista). */
function sportGarmin(tipo) {
  const t = String(tipo || '').toLowerCase();
  if (/backcountry|ski ?tour|alpinism|skialp|scialp|splitboard/.test(t)) {
    return { sport: 'scialpinismo', tipo: 'Gita' };
  }
  if (/cross.?country|fondo|nordic|\bxc\b/.test(t)) {
    return { sport: 'fondo', tipo: /skat/.test(t) ? 'Skating' : 'Classico' };
  }
  if (/run|corsa|trail|treadmill|tapis/.test(t)) {
    let tipoCorsa = 'Strada';
    if (/trail/.test(t)) tipoCorsa = 'Trail';
    else if (/treadmill|tapis|indoor/.test(t)) tipoCorsa = 'Tapis roulant';
    else if (/track|pista/.test(t)) tipoCorsa = 'Pista';
    return { sport: 'corsa', tipo: tipoCorsa };
  }
  if (/strength|forza|weight|pesi|gym|palestra|hiit|functional|funzional|yoga|pilates|stretch|core/.test(t)) {
    let tipoForza = 'Pesi';
    if (/hiit|circuit/.test(t)) tipoForza = 'Circuito';
    else if (/yoga|pilates|stretch|core|mobil/.test(t)) tipoForza = 'Core e stretching';
    else if (/bodyweight|corpo libero|calisthen/.test(t)) tipoForza = 'Corpo libero';
    return { sport: 'forza', tipo: tipoForza };
  }
  if (/ski|sci|snowboard/.test(t)) return null; // sci in pista: non registrato
  if (/cycl|bik|bici|cicl|ride|gravel|mtb/.test(t)) {
    let tipoBici = 'Strada';
    if (/mountain|mtb/.test(t)) tipoBici = 'MTB';
    else if (/gravel|cyclocross/.test(t)) tipoBici = 'Gravel';
    else if (/indoor|virtual|rulli|trainer|spin/.test(t)) tipoBici = 'Rulli';
    return { sport: 'bici', tipo: tipoBici };
  }
  return null;
}

const COLONNE_GARMIN = {
  tipo: ['activity type', 'tipo di attività', 'tipo attività', 'tipo di attivita', 'attività', 'tipo'],
  data: ['date', 'data', 'start time', 'ora di inizio'],
  titolo: ['title', 'titolo', 'nome', 'activity name', 'nome attività'],
  distanza: ['distance', 'distanza'],
  tempo: ['time', 'tempo', 'duration', 'durata', 'moving time', 'tempo in movimento', 'elapsed time', 'tempo trascorso'],
  ascesa: ['total ascent', 'ascesa totale', 'salita totale', 'dislivello positivo', 'elev gain', 'elevation gain'],
};

/** C'è già un allenamento uguale (stesso giorno e sport, km o durata quasi uguali)? */
function giaPresente(a, lista = state.allenamenti) {
  return lista.some((b) => b.date === a.date && b.sport === a.sport
    && Math.abs((b.km || 0) - a.km) <= Math.max(0.5, a.km * 0.03)
    && (!a.km ? Math.abs((b.minuti || 0) - a.minuti) <= 5 : true));
}

/** Analizza il CSV di Garmin e restituisce cosa si può importare (senza salvare). */
function analizzaGarmin(testo) {
  const righe = leggiCsv(testo);
  if (righe.length < 2) throw new Error('il file è vuoto');
  const intest = righe[0].map((h) => h.trim().toLowerCase());
  const col = {};
  for (const [chiave, nomi] of Object.entries(COLONNE_GARMIN)) {
    col[chiave] = nomi.map((n) => intest.indexOf(n)).find((i) => i >= 0) ?? -1;
  }
  if (col.tipo < 0 || col.data < 0) {
    throw new Error('non sembra un export di Garmin Connect (mancano le colonne "Tipo di attività" e "Data")');
  }

  const risultato = { nuovi: [], giaPresenti: 0, ignorati: {}, errori: 0 };
  const esistentiId = new Set(state.allenamenti.map((a) => a.id));
  const simile = giaPresente;

  for (const r of righe.slice(1)) {
    const cella = (k) => (col[k] >= 0 ? r[col[k]] ?? '' : '');
    const tipoGarmin = cella('tipo').trim();
    const mapping = sportGarmin(tipoGarmin);
    if (!mapping) {
      const k = tipoGarmin || 'Sconosciuto';
      risultato.ignorati[k] = (risultato.ignorati[k] || 0) + 1;
      continue;
    }
    const date = dataGarmin(cella('data'));
    if (!date) { risultato.errori++; continue; }

    const a = normalizza({
      id: 'garmin-' + cella('data').trim().replace(/[^0-9]/g, '') + '-' + mapping.sport,
      date,
      sport: mapping.sport,
      tipo: mapping.tipo,
      km: Math.round(numeroGarmin(cella('distanza')) * 100) / 100,
      dislivello: numeroGarmin(cella('ascesa'), true),
      minuti: minutiGarmin(cella('tempo')),
      note: cella('titolo').trim(),
    });
    if (!a.km && !a.minuti) { risultato.errori++; continue; }
    if (esistentiId.has(a.id) || simile(a) || risultato.nuovi.some((b) => b.id === a.id)) {
      risultato.giaPresenti++;
      continue;
    }
    risultato.nuovi.push(a);
  }
  return risultato;
}

function riepilogoGarmin(r) {
  const perSport = SPORT_KEYS
    .map((s) => [s, r.nuovi.filter((a) => a.sport === s).length])
    .filter(([, n]) => n)
    .map(([s, n]) => `  ${SPORTS[s].icona} ${SPORTS[s].nome}: ${n}`);
  const righe = [`Allenamenti nuovi da importare: ${r.nuovi.length}`, ...perSport];
  if (r.giaPresenti) righe.push('', `Già presenti nel diario (saltati): ${r.giaPresenti}`);
  const ign = Object.entries(r.ignorati);
  if (ign.length) {
    righe.push('', `Altre attività ignorate: ${ign.reduce((t, [, n]) => t + n, 0)}`);
    righe.push('  ' + ign.map(([t, n]) => `${t} (${n})`).join(', '));
  }
  if (r.errori) righe.push('', `Righe non leggibili: ${r.errori}`);
  return righe.join('\n');
}

function importaGarmin(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    let r;
    try {
      r = analizzaGarmin(String(reader.result));
    } catch (err) {
      avvisa('Impossibile leggere il file Garmin: ' + err.message);
      return;
    }
    if (!r.nuovi.length) {
      avvisa('Nessun allenamento nuovo da importare.\n\n' + riepilogoGarmin(r));
      return;
    }
    if (!(await chiedi(riepilogoGarmin(r), { ok: 'Importa' }))) return;
    state.allenamenti.push(...r.nuovi);
    salva();
    // Mostra il mese dell'attività più recente importata
    const ultima = ordinati(r.nuovi).pop();
    const d = fromKey(ultima.date);
    state.mese = new Date(d.getFullYear(), d.getMonth(), 1);
    mostraVista('calendario');
    toast(`⌚ Importati ${r.nuovi.length} allenamenti da Garmin`);
  };
  reader.readAsText(file);
}

/* ---------------- Inserimento di più allenamenti insieme ---------------- */
function rigaBulkHtml(date, sport) {
  const opzioni = SPORT_KEYS.map((s) =>
    `<option value="${s}"${s === sport ? ' selected' : ''}>${SPORTS[s].icona} ${SPORTS[s].breve}</option>`).join('');
  return `<div class="bulk-row">
    <div class="bulk-top">
      <input type="date" name="date" value="${date}" aria-label="Data">
      <select name="sport" aria-label="Sport">${opzioni}</select>
      <button type="button" class="icon-btn close" data-remove aria-label="Rimuovi riga">×</button>
    </div>
    <div class="bulk-nums">
      <label><span>Km</span><input name="km" inputmode="decimal" autocomplete="off" placeholder="0"></label>
      <label><span>D+ (m)</span><input name="disl" inputmode="numeric" autocomplete="off" placeholder="0"></label>
      <label><span>Ore</span><input name="ore" inputmode="numeric" autocomplete="off" placeholder="0"></label>
      <label><span>Min</span><input name="min" inputmode="numeric" autocomplete="off" placeholder="00"></label>
    </div>
  </div>`;
}

/** Nuova riga: parte dal giorno prima dell'ultima riga e ne copia lo sport. */
function aggiungiRigaBulk() {
  const righe = $$('#bulk-rows .bulk-row');
  const ultima = righe[righe.length - 1];
  let date = toKey(new Date());
  let sport = leggi(LAST_SPORT_KEY) || 'bici';
  if (ultima) {
    const d = fromKey(ultima.querySelector('[name="date"]').value || date);
    d.setDate(d.getDate() - 1);
    date = toKey(d);
    sport = ultima.querySelector('[name="sport"]').value;
  }
  if (!SPORTS[sport]) sport = 'bici';
  $('#bulk-rows').insertAdjacentHTML('beforeend', rigaBulkHtml(date, sport));
  aggiornaContoBulk();
  return $$('#bulk-rows .bulk-row').pop();
}

function leggiRigaBulk(riga) {
  const v = (n) => riga.querySelector(`[name="${n}"]`).value.trim();
  const numeri = [v('km'), v('disl'), v('ore'), v('min')];
  if (numeri.every((x) => !x)) return { vuota: true };
  if (!numeri.every((x) => !x || /^\d*[.,]?\d*$/.test(x))) return { errore: 'usa solo numeri' };
  const num = (x) => Number(x.replace(',', '.')) || 0;
  const date = v('date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { errore: 'manca la data' };
  const km = num(v('km'));
  const minuti = Math.round(num(v('ore')) * 60 + num(v('min')));
  if (!km && !minuti) return { errore: 'servono i km o la durata' };
  const sport = SPORTS[v('sport')] ? v('sport') : 'bici';
  return {
    a: normalizza({
      id: nuovoId(), date, sport, km, minuti,
      dislivello: num(v('disl')),
      tipo: leggi(`${LAST_SPORT_KEY}:${sport}`) || SPORTS[sport].tipi[0],
    }),
  };
}

function righeBulkCompilate() {
  return $$('#bulk-rows .bulk-row').filter((r) => !leggiRigaBulk(r).vuota).length;
}
function aggiornaContoBulk() {
  const n = righeBulkCompilate();
  $('#bulk-count').textContent = n ? `${plurale(n, 'allenamento', 'allenamenti')} da salvare` : '';
}

function apriBulk() {
  $('#bulk-rows').innerHTML = '';
  $('#bulk-error').hidden = true;
  for (let i = 0; i < 3; i++) aggiungiRigaBulk();
  $('#bulk-dialog').showModal();
}

/** Chiede conferma prima di chiudere se ci sono righe compilate non salvate. */
async function chiudiBulk() {
  if (righeBulkCompilate() > 0
    && !(await chiedi('Uscire senza salvare gli allenamenti inseriti?', { ok: 'Esci senza salvare', annulla: 'Continua', pericolo: true }))) return;
  $('#bulk-dialog').close();
}

function salvaBulk() {
  const nuovi = [];
  const errori = [];
  let saltati = 0;
  $$('#bulk-rows .bulk-row').forEach((riga, i) => {
    riga.classList.remove('errore');
    const r = leggiRigaBulk(riga);
    if (r.vuota) return;
    if (r.errore) {
      errori.push(`riga ${i + 1}: ${r.errore}`);
      riga.classList.add('errore');
      return;
    }
    if (giaPresente(r.a) || giaPresente(r.a, nuovi)) { saltati++; return; }
    nuovi.push(r.a);
  });

  const el = $('#bulk-error');
  if (errori.length) {
    el.textContent = 'Controlla ' + errori.join(' · ');
    el.hidden = false;
    return;
  }
  if (!nuovi.length) {
    el.textContent = saltati ? 'Questi allenamenti sono già nel diario.' : 'Compila almeno una riga.';
    el.hidden = false;
    return;
  }
  state.allenamenti.push(...nuovi);
  salva();
  $('#bulk-dialog').close();
  const d = fromKey(ordinati(nuovi).pop().date);
  state.mese = new Date(d.getFullYear(), d.getMonth(), 1);
  mostraVista('calendario');
  toast(`${nuovi.length === 1 ? 'Salvato' : 'Salvati'} ${plurale(nuovi.length, 'allenamento', 'allenamenti')}${saltati ? ` (${saltati} già presenti)` : ''} ✓`);
}

/* ---------------- Dati di esempio ---------------- */
function caricaEsempi(silenzioso = false) {
  const out = [];
  const rnd = (min, max) => min + Math.random() * (max - min);
  const fine = new Date();
  const inizio = new Date(fine.getFullYear() - 1, fine.getMonth(), 1);
  const giriBici = ['Giro del lago', 'Salita al Ghisallo', 'Uscita col gruppo', 'Pianura con vento', 'Colle di sera'];
  const note = {
    scialpinismo: ['Neve perfetta', 'Pellate fino al rifugio', 'Un po\' di crosta in discesa'],
    fondo: ['Anello lungo', 'Neve veloce', 'Tecnica e ritmo'],
    corsa: ['Lungo lento', 'Ripetute', 'Corsa defaticante'],
  };
  const pesca = (arr) => arr[Math.floor(Math.random() * arr.length)];

  for (let d = new Date(inizio); d <= fine; d.setDate(d.getDate() + 1)) {
    const mese = d.getMonth();
    const dow = (d.getDay() + 6) % 7;
    const inverno = mese === 11 || mese <= 2;
    const key = toKey(d);

    if (inverno && (dow === 5 || dow === 6) && Math.random() < 0.75) {
      if (Math.random() < 0.6) {
        const disl = Math.round(rnd(700, 1600) / 10) * 10;
        out.push({ date: key, sport: 'scialpinismo', tipo: Math.random() < 0.85 ? 'Gita' : 'Pista', km: Number(rnd(8, 16).toFixed(1)), dislivello: disl, minuti: Math.round((disl / rnd(450, 650)) * 60 + 50), note: pesca(note.scialpinismo) });
      } else {
        const km = Number(rnd(15, 35).toFixed(1));
        out.push({ date: key, sport: 'fondo', tipo: Math.random() < 0.6 ? 'Skating' : 'Classico', km, dislivello: Math.round(km * rnd(8, 20)), minuti: Math.round((km / rnd(11, 16)) * 60), note: pesca(note.fondo) });
      }
    } else if (!inverno && (dow === 5 || dow === 6) && Math.random() < 0.85) {
      const km = Number(rnd(60, 130).toFixed(1));
      out.push({ date: key, sport: 'bici', tipo: Math.random() < 0.8 ? 'Strada' : 'Gravel', km, dislivello: Math.round(km * rnd(8, 18)), minuti: Math.round((km / rnd(24, 29)) * 60), note: giriBici[Math.floor(Math.random() * giriBici.length)] });
    }
    if ((dow === 1 || dow === 3) && Math.random() < (inverno ? 0.45 : 0.6)) {
      const km = Number(rnd(30, 55).toFixed(1));
      out.push({ date: key, sport: 'bici', tipo: inverno ? 'Rulli' : 'Strada', km, dislivello: inverno ? 0 : Math.round(km * rnd(5, 12)), minuti: Math.round((km / rnd(25, 30)) * 60), note: '' });
    }
    if (dow === 0 && Math.random() < 0.7) {
      const settimane = Math.floor((d - inizio) / (7 * 86400000));
      const kg = (base) => Math.round((base + settimane * 0.15) * 2) / 2; // piccoli progressi nel tempo
      const giornoA = Math.random() < 0.5;
      const esercizi = giornoA
        ? [{ nome: 'Panca piana', serie: 4, rip: '8', kg: kg(55) }, { nome: 'Rematore con bilanciere', serie: 4, rip: '10', kg: kg(40) }, { nome: 'Military press', serie: 3, rip: '10', kg: kg(25) }, { nome: 'Plank', serie: 3, rip: '60″', kg: 0 }]
        : [{ nome: 'Squat', serie: 4, rip: '10', kg: kg(65) }, { nome: 'Stacco da terra', serie: 3, rip: '6', kg: kg(80) }, { nome: 'Affondi', serie: 3, rip: '12', kg: kg(12) }, { nome: 'Trazioni', serie: 3, rip: '8', kg: 0 }];
      out.push({ date: key, sport: 'forza', tipo: 'Pesi', km: 0, dislivello: 0, minuti: Math.round(rnd(50, 75)), esercizi, note: giornoA ? 'Giorno A: spinta e tirata' : 'Giorno B: gambe' });
    }
    if ((dow === 2 || dow === 4) && Math.random() < 0.55) {
      const km = Number(rnd(7, 14).toFixed(1));
      const trail = Math.random() < 0.25;
      out.push({ date: key, sport: 'corsa', tipo: trail ? 'Trail' : 'Strada', km, dislivello: Math.round(km * (trail ? rnd(30, 60) : rnd(3, 10))), minuti: Math.round(km * rnd(trail ? 6.5 : 5.2, trail ? 8 : 6.1)), note: note.corsa[Math.floor(Math.random() * 3)] });
    }
  }
  state.allenamenti.push(...out.map((a) => normalizza({ ...a, esempio: true })));
  salva();
  render();
  if (!silenzioso) toast(`Caricati ${out.length} allenamenti di esempio`);
}
function rimuoviEsempi() {
  const prima = state.allenamenti.length;
  state.allenamenti = state.allenamenti.filter((a) => !a.esempio);
  salva();
  render();
  toast(`Rimossi ${prima - state.allenamenti.length} allenamenti di esempio`);
}
async function cancellaTutto() {
  if (!state.allenamenti.length) return;
  const ovunque = collegato() ? ' Spariranno anche dall\'iPad e dal computer collegati.' : '';
  if (!(await chiedi(`Cancellare TUTTI i ${state.allenamenti.length} allenamenti?${ovunque} L'operazione non si può annullare (a meno che tu non abbia un backup).`, { ok: 'Cancella tutto', pericolo: true }))) return;
  state.allenamenti = [];
  salva();
  render();
  toast('Tutti gli allenamenti sono stati cancellati');
}

/* ---------------- Sincronizzazione tra dispositivi ---------------- */
/*
 * Gli allenamenti vengono copiati su Firebase (database Firestore) in un unico documento,
 * il cui nome è un codice segreto di 20 caratteri: chi ha il codice vede il diario.
 * Ogni dispositivo unisce la sua copia con quella online: vince la modifica più recente
 * e un allenamento eliminato sparisce ovunque. I dati restano anche sul dispositivo,
 * quindi il diario funziona pure senza internet (si aggiorna appena torna la rete).
 */
/** Dati del progetto Firebase (sono pubblici per natura: la protezione è il codice segreto). */
const CLOUD = { progetto: 'diario-massimo', chiave: 'AIzaSyDZCTCASx8i_X8My5lcizfRxonTBhTCikU' };
const SYNC_KEY = 'diario-massimo:sync';            // { codice, ultima, errore }
const AVVISO_SYNC_KEY = 'diario-massimo:avviso-sync-chiuso';
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789'; // niente i, l, o, 0, 1 (si confondono)
/** Solo in locale sul Mac: un finto Firebase per le prove (vedi strumenti/finto_firebase.py). */
const CLOUD_PROVA = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? leggi('diario-massimo:cloud-prova') : null;
const cloudPronto = () => !IN_PROVA && !!(CLOUD_PROVA || (CLOUD.progetto && CLOUD.chiave));

let sync = (() => { try { return JSON.parse(leggi(SYNC_KEY) || '{}') || {}; } catch { return {}; } })();
const salvaStatoSync = () => scrivi(SYNC_KEY, JSON.stringify(sync));
const collegato = () => cloudPronto() && !!sync.codice;

function nuovoCodice() {
  const out = [];
  while (out.length < 20) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 248 && out.length < 20) out.push(ALFABETO[b % ALFABETO.length]); // 248 = 8 × 31: nessuna lettera favorita
    }
  }
  return out.join('');
}
const fmtCodice = (c) => c.match(/.{1,4}/g).join('-');
/** Accetta il codice anche scritto con maiuscole, spazi o trattini. */
function leggiCodice(testo) {
  const c = String(testo || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return c.length === 20 && [...c].every((x) => ALFABETO.includes(x)) ? c : null;
}

function urlDocumento(codice) {
  const base = CLOUD_PROVA || `https://firestore.googleapis.com/v1/projects/${CLOUD.progetto}/databases/(default)/documents`;
  return `${base}/diari/${codice}?key=${encodeURIComponent(CLOUD.chiave)}`;
}
async function leggiRemoto(codice) {
  const r = await fetch(urlDocumento(codice), { cache: 'no-store' });
  if (r.status === 404) return { dati: null, grezzo: null, versione: null };
  if (!r.ok) throw new Error(`risposta ${r.status}`);
  const doc = await r.json();
  const grezzo = doc.fields?.dati?.stringValue || null;
  let dati = null;
  try { dati = JSON.parse(grezzo); } catch { /* documento rovinato: lo si riscrive */ }
  return { dati, grezzo, versione: doc.updateTime || null };
}
/** Scrive solo se nessun altro ha scritto nel frattempo; false = da riprovare. */
async function scriviRemoto(codice, testo, versione) {
  const condizione = versione ? `currentDocument.updateTime=${encodeURIComponent(versione)}` : 'currentDocument.exists=false';
  const r = await fetch(`${urlDocumento(codice)}&${condizione}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { dati: { stringValue: testo }, aggiornato: { timestampValue: new Date().toISOString() } } }),
  });
  if (r.ok) return true;
  if ([400, 404, 409, 412].includes(r.status)) {
    const stato = (await r.json().catch(() => ({})))?.error?.status;
    if (r.status !== 400 || ['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED'].includes(stato)) return false;
  }
  throw new Error(`risposta ${r.status}`);
}

const conChiaviOrdinate = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
/** Unisce la copia online con quella di questo dispositivo. */
function unisci(remoto) {
  const r = remoto && Array.isArray(remoto.allenamenti) ? remoto : { allenamenti: [] };
  const mod = { ...(r.modificati || {}) };
  const elim = { ...(r.eliminati || {}) };
  const perId = new Map();
  for (const a of r.allenamenti.map(migra).filter(valido).map(normalizza)) {
    if (!a.esempio) perId.set(a.id, a);
  }
  for (const a of state.allenamenti) {
    if (a.esempio) continue;
    const quiQuando = orari.modificati[a.id] || 0;
    if (!perId.has(a.id) || quiQuando > (mod[a.id] || 0)) {
      perId.set(a.id, a);
      mod[a.id] = quiQuando;
    }
  }
  for (const [id, t] of Object.entries(orari.eliminati)) {
    if (!(elim[id] >= t)) elim[id] = t;
  }
  for (const [id, t] of Object.entries(elim)) {
    if (!perId.has(id)) continue;
    if ((mod[id] || 0) <= t) perId.delete(id);
    else delete elim[id]; // modificato dopo essere stato eliminato altrove: resta
  }
  for (const id of Object.keys(mod)) if (!perId.has(id)) delete mod[id];
  return { v: 1, allenamenti: ordinati([...perId.values()]), modificati: conChiaviOrdinate(mod), eliminati: conChiaviOrdinate(elim) };
}
function applicaUnione(u) {
  const esempi = state.allenamenti.filter((a) => a.esempio);
  const prima = JSON.stringify(ordinati(state.allenamenti.filter((a) => !a.esempio)));
  state.allenamenti = [...u.allenamenti, ...esempi];
  orari = { modificati: { ...u.modificati }, eliminati: { ...u.eliminati } };
  fotografa();
  scriviDati();
  if (JSON.stringify(u.allenamenti) !== prima) render();
}

let syncInCorso = null;
let syncAncora = false;
let syncTimer;
function programmaSync(ritardo = 1500) {
  if (!collegato()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sincronizza, ritardo);
}
function sincronizza() {
  if (!collegato()) return Promise.resolve(false);
  if (syncInCorso) { syncAncora = true; return syncInCorso; }
  syncInCorso = (async () => {
    try {
      for (let tentativo = 0; tentativo < 5; tentativo++) {
        const { dati, grezzo, versione } = await leggiRemoto(sync.codice);
        const unito = unisci(dati);
        applicaUnione(unito);
        const testo = JSON.stringify(unito);
        if (testo === grezzo || await scriviRemoto(sync.codice, testo, versione)) break;
        // un altro dispositivo ha scritto nello stesso istante: si rilegge e si riprova
      }
      sync.ultima = Date.now();
      sync.errore = '';
      return true;
    } catch (err) {
      sync.errore = navigator.onLine === false ? 'offline' : String(err?.message || err);
      return false;
    } finally {
      if (sync.codice) salvaStatoSync();
      syncInCorso = null;
      if (state.vista === 'dati') renderSync();
      renderAvvisi();
      if (syncAncora) { syncAncora = false; programmaSync(300); }
    }
  })();
  if (state.vista === 'dati') renderSync();
  return syncInCorso;
}

async function attivaSync() {
  sync = { codice: nuovoCodice() };
  salvaStatoSync();
  if (await sincronizza()) {
    toast('Sincronizzazione attivata ✓');
  } else {
    avvisa('Non riesco a collegarmi a internet. Il codice è pronto: riproverò da solo appena c\'è connessione.');
  }
}
async function collegaCodice(testo) {
  const codice = leggiCodice(testo);
  if (!codice) {
    return avvisa('Il codice non sembra giusto: sono 20 lettere e numeri, come quelli che vedi sul telefono in Dati (es. abcd-efgh-jkmn-pqrs-tuvw).');
  }
  if (codice === sync.codice) return toast('Questo dispositivo è già collegato ✓');
  try {
    const { dati } = await leggiRemoto(codice);
    if (!dati) return avvisa('Non trovo nessun diario con questo codice. Controlla di averlo scritto giusto.');
  } catch {
    return avvisa('Non riesco a collegarmi. Controlla la connessione a internet e riprova.');
  }
  sync = { codice };
  salvaStatoSync();
  $('#sync-codice').value = '';
  await sincronizza();
  render();
  const n = state.allenamenti.filter((a) => !a.esempio).length;
  toast(`Collegato ✓ ${plurale(n, 'allenamento', 'allenamenti')}`);
}
async function scollegaSync() {
  const ok = await chiedi('Scollegare questo dispositivo? Gli allenamenti restano qui, ma non si aggiorneranno più con gli altri dispositivi.', { ok: 'Scollega' });
  if (!ok) return;
  sync = {};
  salvaStatoSync();
  render();
}
async function inviaCodice() {
  const codice = fmtCodice(sync.codice);
  const link = `${location.origin}${location.pathname}#collega=${codice}`;
  const testo = `Codice del Diario: ${codice}\n\nSull'iPad o sul computer apri il Diario, vai su Dati → "Ho già un codice" e scrivilo. Oppure apri questo link:\n${link}`;
  if (suTelefono() && navigator.share) {
    try {
      await navigator.share({ title: 'Codice del Diario', text: testo });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(testo);
    toast('Codice copiato ✓ Incollalo dove vuoi');
  } catch {
    avvisa(testo);
  }
}

function quando(ms) {
  const d = new Date(ms);
  const ora = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return toKey(d) === toKey(new Date()) ? `oggi alle ${ora}` : `${fmtDataBreve(toKey(d))} alle ${ora}`;
}
function renderSync() {
  const pronto = cloudPronto();
  $('#sync-off').hidden = !pronto || !!sync.codice;
  $('#sync-on').hidden = !pronto || !sync.codice;
  $('#sync-spenta').hidden = pronto;
  $('#sync-spenta').textContent = IN_PROVA
    ? 'Nella versione di prova la sincronizzazione è spenta: funziona nell\'app vera.'
    : 'La sincronizzazione non è ancora disponibile.';
  if (!pronto || !sync.codice) return;
  $('#sync-codice-mostra').textContent = fmtCodice(sync.codice);
  let stato;
  if (syncInCorso) stato = '⏳ Sto aggiornando…';
  else if (sync.errore === 'offline') stato = '📴 Senza internet: aggiorno appena torna la connessione.';
  else if (sync.errore) stato = '⚠️ L\'ultimo aggiornamento non è riuscito. Riprovo da solo.';
  else if (sync.ultima) stato = `✅ Collegato · aggiornato ${quando(sync.ultima)}`;
  else stato = '⏳ In attesa della connessione…';
  $('#sync-stato').textContent = stato;
}

/* ---------------- Conferme e messaggi (dentro la pagina) ---------------- */
function chiedi(testo, { ok = 'OK', annulla = 'Annulla', pericolo = false, soloOk = false } = {}) {
  return new Promise((resolve) => {
    const d = $('#confirm-dialog');
    const si = $('#confirm-yes');
    const no = $('#confirm-no');
    $('#confirm-text').textContent = testo;
    si.textContent = ok;
    si.className = 'btn ' + (pericolo ? 'danger-fill' : 'primary');
    no.textContent = annulla;
    no.hidden = soloOk;
    const fine = (valore) => {
      d.removeEventListener('close', allaChiusura);
      si.onclick = null;
      no.onclick = null;
      if (d.open) d.close();
      resolve(valore);
    };
    const allaChiusura = () => fine(false);
    si.onclick = () => fine(true);
    no.onclick = () => fine(false);
    d.addEventListener('close', allaChiusura);
    d.showModal();
    si.focus();
  });
}
const avvisa = (testo) => chiedi(testo, { soloOk: true });

/* ---------------- Toast ---------------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------------- Eventi ---------------- */
$('#prev-month').addEventListener('click', () => cambiaMese(-1));
$('#next-month').addEventListener('click', () => cambiaMese(1));
$('#today-btn').addEventListener('click', () => {
  const n = new Date();
  state.mese = new Date(n.getFullYear(), n.getMonth(), 1);
  renderCalendario();
});
$('#calendar').addEventListener('click', (e) => {
  const day = e.target.closest('.day');
  if (day) apriGiorno(day.dataset.date);
});

// Swipe orizzontale sul calendario per cambiare mese
let touchX = null;
$('#calendar').addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
$('#calendar').addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 60) cambiaMese(dx < 0 ? 1 : -1);
});

$('#prev-year').addEventListener('click', () => { state.anno--; renderStatistiche(); });
$('#next-year').addEventListener('click', () => { state.anno++; renderStatistiche(); });
$('#sport-filter').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { state.filtroSport = b.dataset.sport; renderStatistiche(); }
});
$('#metric-switch').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { state.metrica = b.dataset.metric; renderStatistiche(); }
});
$('#year-chart').addEventListener('click', (e) => {
  const col = e.target.closest('.bar-col');
  if (!col) return;
  state.mese = new Date(state.anno, Number(col.dataset.month), 1);
  mostraVista('calendario');
});
$('#records').addEventListener('click', (e) => {
  const r = e.target.closest('.record');
  if (r) apriGiorno(r.dataset.date);
});

$$('.tabbar button').forEach((b) => b.addEventListener('click', () => mostraVista(b.dataset.view)));
$('#fab').addEventListener('click', () => apriForm());

$('#day-list').addEventListener('click', (e) => {
  const w = e.target.closest('.workout');
  if (w) apriForm({ id: w.dataset.id });
});
$('#day-add').addEventListener('click', () => apriForm({ date: state.giornoAperto }));
$('#day-dialog').addEventListener('close', () => { state.giornoAperto = null; });

$('#esercizi-aggiungi').addEventListener('click', () => {
  $('#esercizi-righe').insertAdjacentHTML('beforeend', rigaEsercizioHtml());
  const righe = $$('#esercizi-righe .esercizio');
  righe[righe.length - 1].querySelector('.es-nome').focus();
});
$('#esercizi-righe').addEventListener('click', (e) => {
  const x = e.target.closest('[data-rimuovi-es]');
  if (x) x.closest('.esercizio').remove();
});
$('#sport-picker').addEventListener('change', (e) => {
  const sport = e.target.value;
  aggiornaCampiSport(sport);
  popolaTipi(sport, leggi(`${LAST_SPORT_KEY}:${sport}`) || '');
});
form.addEventListener('submit', salvaForm);
$('#delete-workout').addEventListener('click', eliminaCorrente);

$$('[data-close]').forEach((b) => b.addEventListener('click', () => {
  const d = b.closest('dialog');
  if (d.id === 'bulk-dialog') { chiudiBulk(); return; }
  d.close();
}));
// Chiudi i dialog cliccando fuori (non quello multiplo: si perderebbe quanto scritto)
$$('dialog').forEach((d) => d.addEventListener('click', (e) => {
  if (e.target === d && d.id !== 'bulk-dialog') d.close();
}));

// Inserimento multiplo
$('#open-bulk').addEventListener('click', apriBulk);
$('#bulk-add-row').addEventListener('click', () => {
  const riga = aggiungiRigaBulk();
  riga.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
$('#bulk-rows').addEventListener('click', (e) => {
  const x = e.target.closest('[data-remove]');
  if (!x) return;
  if ($$('#bulk-rows .bulk-row').length > 1) x.closest('.bulk-row').remove();
  else x.closest('.bulk-row').querySelectorAll('.bulk-nums input').forEach((i) => { i.value = ''; });
  aggiornaContoBulk();
});
$('#bulk-rows').addEventListener('input', (e) => {
  e.target.closest('.bulk-row')?.classList.remove('errore');
  aggiornaContoBulk();
});
$('#bulk-save').addEventListener('click', salvaBulk);
$('#bulk-dialog').addEventListener('cancel', (e) => { e.preventDefault(); chiudiBulk(); });

$('#export-json').addEventListener('click', esportaJson);
$('#import-json').addEventListener('change', (e) => {
  if (e.target.files[0]) importaJson(e.target.files[0]);
  e.target.value = '';
});
$('#import-garmin').addEventListener('change', (e) => {
  if (e.target.files[0]) importaGarmin(e.target.files[0]);
  e.target.value = '';
});
$('#export-csv').addEventListener('click', esportaCsv);
$('#load-sample').addEventListener('click', caricaEsempi);
$('#remove-sample').addEventListener('click', rimuoviEsempi);
$('#delete-all').addEventListener('click', cancellaTutto);
$('#sync-attiva').addEventListener('click', attivaSync);
$('#sync-form').addEventListener('submit', (e) => {
  e.preventDefault();
  collegaCodice($('#sync-codice').value);
});
$('#sync-invia').addEventListener('click', inviaCodice);
$('#sync-ora').addEventListener('click', async () => {
  if (await sincronizza()) toast('Aggiornato ✓');
  else avvisa('Non riesco ad aggiornare: controlla la connessione a internet.');
});
$('#sync-scollega').addEventListener('click', scollegaSync);

/* ---------------- App installata (iPhone) ---------------- */
const suIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installata = () => window.navigator.standalone === true
  || window.matchMedia('(display-mode: standalone)').matches;

/** Avvisi in cima al calendario: come installare l'app e promemoria backup. */
function renderAvvisi() {
  const avvisi = [];

  const esempi = state.allenamenti.filter((a) => a.esempio).length;
  if (esempi) {
    avvisi.push(`<div class="avviso" data-avviso="esempi">
      <span class="ico">🧪</span>
      <span class="txt"><strong>Stai guardando dati di esempio</strong>${esempi} allenamenti inventati, per vedere come funziona. Toglili quando inizi a usarlo davvero.</span>
      <button class="btn small" data-azione="rimuovi-esempi">Rimuovi</button>
    </div>`);
  }

  if (!IN_PROVA && suIos() && !installata() && !leggi(AVVISO_HOME_KEY)) {
    avvisi.push(`<div class="avviso" data-avviso="home">
      <span class="ico">📲</span>
      <span class="txt"><strong>Mettila nella schermata Home</strong>
        Tocca <b>Condividi</b> <span class="share-ico" aria-label="icona Condividi">⬆︎</span> in basso, poi <b>Aggiungi alla schermata Home</b>. Si aprirà come un'app.</span>
      <button class="icon-btn close" data-chiudi="home" aria-label="Chiudi">×</button>
    </div>`);
  }

  if (cloudPronto() && !sync.codice && !leggi(AVVISO_SYNC_KEY)) {
    avvisi.push(`<div class="avviso" data-avviso="sync">
      <span class="ico">🔄</span>
      <span class="txt"><strong>Diario su iPhone, iPad e computer</strong>Collega i tuoi dispositivi per vedere e scrivere gli allenamenti da tutti.</span>
      <button class="btn primary small" data-azione="sync">Come fare</button>
      <button class="icon-btn close" data-chiudi="sync" aria-label="Chiudi">×</button>
    </div>`);
  }

  const n = state.allenamenti.filter((a) => !a.esempio).length;
  const ultimo = Number(leggi(ULTIMO_BACKUP_KEY)) || 0;
  const giorni = ultimo ? Math.floor((Date.now() - ultimo) / 86400000) : null;
  if (!IN_PROVA && !collegato() && n >= 10 && (giorni === null || giorni >= 30)) {
    const quando = giorni === null ? 'Non hai ancora fatto un backup' : `Ultimo backup ${giorni} giorni fa`;
    avvisi.push(`<div class="avviso" data-avviso="backup">
      <span class="ico">💾</span>
      <span class="txt"><strong>${quando}</strong>I dati sono solo su questo telefono: salvane una copia su File o iCloud.</span>
      <button class="btn primary small" data-azione="backup">Backup</button>
    </div>`);
  }
  $('#avvisi').innerHTML = avvisi.join('');
}

$('#avvisi').addEventListener('click', (e) => {
  if (e.target.closest('[data-chiudi="home"]')) {
    scrivi(AVVISO_HOME_KEY, '1');
    renderAvvisi();
  }
  if (e.target.closest('[data-chiudi="sync"]')) {
    scrivi(AVVISO_SYNC_KEY, '1');
    renderAvvisi();
  }
  if (e.target.closest('[data-azione="sync"]')) mostraVista('dati');
  if (e.target.closest('[data-azione="backup"]')) esportaJson();
  if (e.target.closest('[data-azione="rimuovi-esempi"]')) rimuoviEsempi();
});

// Modalità offline: attiva quando il diario è pubblicato in HTTPS.
// In locale sul Mac resta spenta (così ogni modifica si vede subito), salvo aprire con ?offline
if (!IN_PROVA && 'serviceWorker' in navigator
  && (location.protocol === 'https:' || new URLSearchParams(location.search).has('offline'))) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* non bloccante */ });
}
// Chiede al sistema di non cancellare i dati del diario per liberare spazio
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

// Versione di prova online: alla prima apertura mostra un anno di dati di esempio
const ESEMPI_VISTI_KEY = 'diario-massimo:esempi-visti';
if (IN_PROVA && !state.allenamenti.length && !leggi(ESEMPI_VISTI_KEY)) {
  scrivi(ESEMPI_VISTI_KEY, '1');
  caricaEsempi(true);
}

render();

// Sincronizzazione: all'apertura, quando si torna sull'app, quando torna internet e ogni 2 minuti
if (collegato()) sincronizza();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') programmaSync(200);
});
window.addEventListener('online', () => programmaSync(200));
setInterval(() => {
  if (document.visibilityState === 'visible') programmaSync(0);
}, 120000);

// Link "…#collega=codice" mandato dal telefono: collega questo dispositivo
const codiceDalLink = (location.hash.match(/collega=([\w-]+)/) || [])[1];
if (codiceDalLink) {
  history.replaceState(null, '', location.pathname + location.search);
  if (cloudPronto() && leggiCodice(codiceDalLink) !== sync.codice) {
    mostraVista('dati');
    chiedi('Collegare questo dispositivo al diario? Vedrai qui gli stessi allenamenti del telefono.', { ok: 'Collega' })
      .then((ok) => ok && collegaCodice(codiceDalLink));
  }
}
