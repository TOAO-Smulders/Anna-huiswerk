(() => {
'use strict';

/* ================= Basis ================= */
const C = window.HW_CONFIG || {};
const view = document.getElementById('view');
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
const local = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};
const shuffle = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const fmtDate = d => new Date(d).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const SAY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const ACC = { fr: 'é è ê à â ç ù û î ï ô œ', en: '' };
const VOICE = { fr: 'fr-FR', en: 'en-GB', nl: 'nl-NL' };
function speak(text, lang) {
  try { const u = new SpeechSynthesisUtterance(text); u.lang = VOICE[lang] || 'fr-FR'; u.rate = .85; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {}
}

if (!window.supabase || !C.SUPABASE_URL || C.SUPABASE_URL === 'VUL_IN') {
  view.innerHTML = '<div class="card"><p class="err">De app is nog niet gekoppeld aan de database.</p><p class="muted">Vul de Supabase-gegevens in config.js in.</p></div>';
  return;
}
const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

/* ================= Nakijken ================= */
const norm = s => String(s).toLowerCase().replace(/[’‘`´]/g, "'").replace(/[-–—…]/g, ' ').replace(/[.,!?;:"«»()]/g, ' ').replace(/\s+/g, ' ').trim();
const flat = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const tight = s => norm(s).replace(/[\s']/g, '');
function judge(input, answers, mode) {
  const f = mode === 'num' ? tight : norm, n = f(input);
  if (!n) return 'empty';
  if (answers.some(a => f(a) === n)) return 'ok';
  if (answers.some(a => flat(f(a)) === flat(n))) return 'accent';
  return 'bad';
}
const alts = s => String(s).split('|');
const noArt = a => a.flatMap(x => [x, x.replace(/^(de|het|een|the|a|an) /i, '')]);

/* Franse getallen */
const U = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const T = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante', 6: 'soixante' };
const numFr = n => { if (n === 100) return 'cent'; if (n < 20) return U[n]; if (n < 70) { const d = Math.floor(n / 10), r = n % 10; return T[d] + (r === 0 ? '' : r === 1 ? '-et-un' : '-' + U[r]); } if (n < 80) { const r = n - 60; return 'soixante' + (r === 11 ? '-et-onze' : '-' + U[r]); } if (n === 80) return 'quatre-vingts'; return 'quatre-vingt-' + U[n - 80]; };

/* ================= Toestand ================= */
const S = { user: null, profile: null, lessons: [], attempts: [], progress: {}, lesson: null, part: null, opt: {} };

/* ================= Opstart en inloggen ================= */
$('logout').onclick = async () => { await sb.auth.signOut(); location.hash = ''; location.reload(); };
$('nav-ouder').onclick = () => { location.hash = '#/ouder'; };
$('nav-home').onclick = () => { location.hash = '#/'; };

async function boot() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin();
  S.user = data.session.user;
  const p = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
  S.profile = p.data || { name: '', role: 'kind' };
  $('who').hidden = false;
  $('whoname').textContent = S.profile.name;
  $('nav-ouder').hidden = S.profile.role !== 'ouder';
  await loadData();
  flushOutbox();
  window.addEventListener('hashchange', route);
  route();
}

function showLogin(msg) {
  $('who').hidden = true;
  view.innerHTML = `<form class="card login" id="lf">
    <h2>Inloggen</h2>
    <label for="em">E-mailadres</label><input class="field" id="em" type="email" autocomplete="username" required>
    <label for="pw">Wachtwoord</label><input class="field" id="pw" type="password" autocomplete="current-password" required>
    <p class="err" id="lerr">${esc(msg || '')}</p>
    <button class="btn" style="width:100%">Inloggen</button></form>`;
  $('lf').onsubmit = async e => {
    e.preventDefault();
    $('lerr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: $('em').value.trim(), password: $('pw').value });
    if (error) { $('lerr').textContent = 'Inloggen lukt niet. Controleer je e-mailadres en wachtwoord.'; return; }
    location.reload();
  };
}

async function loadData() {
  const [l, a, p] = await Promise.all([
    sb.from('lessons').select('id,vak,titel,sort,content,active').order('vak').order('sort'),
    sb.from('attempts').select('lesson_id,part_id,total,first_ok,used_help,finished_at').eq('user_id', S.user.id).order('finished_at', { ascending: false }).limit(1000),
    sb.from('progress').select('key,state,updated_at').eq('user_id', S.user.id)
  ]);
  S.lessons = (l.data || []).filter(x => x.active || S.profile.role === 'ouder');
  S.attempts = a.data || [];
  S.progress = {};
  (p.data || []).forEach(r => { if (r.state) S.progress[r.key] = r.state; });
}

function route() {
  const h = location.hash.slice(1);
  document.body.classList.remove('v-en');
  $('nav-home').hidden = !(h.startsWith('/ouder') || h.startsWith('/l/'));
  if (h.startsWith('/ouder') && S.profile.role === 'ouder') return renderOuder();
  const m = h.match(/^\/l\/([^/]+)(?:\/([^/]+))?/);
  if (m) {
    const les = S.lessons.find(x => x.id === decodeURIComponent(m[1]));
    if (les) return openLesson(les, m[2] ? decodeURIComponent(m[2]) : null);
  }
  renderHome();
}

/* ================= Home ================= */
function bestOf(lid, pid) {
  const xs = S.attempts.filter(a => a.lesson_id === lid && a.part_id === pid);
  if (!xs.length) return null;
  return Math.max(...xs.map(a => Math.round(100 * a.first_ok / Math.max(1, a.total))));
}
const vakClass = v => /engels|english/i.test(v) ? 'en' : 'fr';
function renderHome() {
  $('title').textContent = 'Huiswerk';
  if (!S.lessons.length) { view.innerHTML = '<div class="card"><p>Er staan nog geen lessen klaar.</p></div>'; return; }
  const byVak = {};
  S.lessons.forEach(l => (byVak[l.vak] = byVak[l.vak] || []).push(l));
  view.innerHTML = Object.entries(byVak).map(([vak, ls]) => `<h2 class="vak">${esc(vak)}</h2><div class="lessons">${ls.map(l => {
    const parts = l.content.parts || [];
    return `<button class="lesson ${vakClass(vak)}" data-l="${esc(l.id)}"><b>${esc(l.titel)}</b><div class="parts">${parts.map(p => {
      if (p.type === 'reading') return `<span class="pill">${esc(p.t)}</span>`;
      const b = bestOf(l.id, p.id);
      return `<span class="pill ${b != null && b >= 90 ? 'ok' : ''}">${esc(p.t)}${b != null ? ' · ' + b + '%' : ''}</span>`;
    }).join('')}</div></button>`;
  }).join('')}</div>`).join('');
  view.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { location.hash = '#/l/' + encodeURIComponent(b.dataset.l); });
}

/* ================= Les ================= */
function openLesson(les, partId) {
  S.lesson = les;
  const parts = les.content.parts || [];
  const part = parts.find(p => p.id === partId) || parts.find(p => p.id === local.get('hw-last-' + les.id)) || parts[0];
  S.part = part;
  local.set('hw-last-' + les.id, part.id);
  document.body.classList.toggle('v-en', vakClass(les.vak) === 'en');
  $('title').textContent = les.vak;
  view.innerHTML = `<button class="ghost sm back" id="bk">← Alle lessen</button>
    <h2 style="font-size:clamp(22px,4vw,30px)">${esc(les.titel)}</h2>
    ${parts.length > 1 ? `<div class="modes">${parts.map(p => {
      const b = bestOf(les.id, p.id);
      return `<button class="mode" data-p="${esc(p.id)}" aria-pressed="${p.id === part.id}"><b>${esc(p.t)}</b><small>${esc(p.s || '')}${b != null ? ' · beste ' + b + '%' : ''}</small></button>`;
    }).join('')}</div>` : '<div style="height:14px"></div>'}
    <div class="opts" id="opts"></div>
    <div class="card" id="stage"></div>
    <details class="ref" id="ref" hidden><summary>Spiekbriefje bij dit onderdeel</summary><div id="refbody"></div></details>`;
  $('bk').onclick = () => { location.hash = '#/'; };
  view.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { location.hash = '#/l/' + encodeURIComponent(les.id) + '/' + encodeURIComponent(b.dataset.p); });
  renderRef(part);
  if (part.type === 'reading') return Reading.open(les, part);
  if (part.type === 'picture') return Picture.open(les, part);
  Drill.open(les, part);
}

function renderRef(p) {
  let h = '';
  if (p.type === 'pairs') h = '<div class="grid100">' + p.items.map(([a, b]) => `<div><b>${esc(alts(a)[0])}</b>${esc(alts(b)[0])}</div>`).join('') + '</div>';
  if (p.type === 'verbs') h = (p.ref ? `<p>${rich(p.ref)}</p>` : '') + '<div class="grid100">' + p.pron.map(([pr, e]) => `<div><b>${esc(pr)}</b>-${esc(e)} &nbsp; ${esc(p.example_stem || 'donn')}<u>${esc(e)}</u></div>`).join('') + '</div>' + (p.ref2 ? `<p class="muted">${rich(p.ref2)}</p>` : '');
  if (p.type === 'transform' || p.type === 'picture') h = p.ref ? `<p>${rich(p.ref)}</p>` : '';
  if (p.type === 'numbers') { const a = p.from || 1, z = p.to || 100; h = '<div class="grid100">' + Array.from({ length: z - a + 1 }, (_, i) => `<div><b>${a + i}</b>${numFr(a + i)}</div>`).join('') + '</div>'; }
  const r = $('ref');
  r.hidden = !h;
  $('refbody').innerHTML = h;
}

/* ================= Opslaan ================= */
const pending = {};
function saveProgress(key, state) {
  const wrapd = state ? { ...state, savedAt: Date.now() } : null;
  if (wrapd) { S.progress[key] = wrapd; local.set('hw-p-' + key, wrapd); } else { delete S.progress[key]; local.del('hw-p-' + key); }
  clearTimeout(pending[key]);
  pending[key] = setTimeout(async () => {
    await sb.from('progress').upsert({ user_id: S.user.id, key, state: wrapd, updated_at: new Date().toISOString() });
  }, state ? 1200 : 0);
}
function readProgress(key) {
  const a = S.progress[key], b = local.get('hw-p-' + key, null);
  if (!a) return b; if (!b) return a;
  return (b.savedAt || 0) > (a.savedAt || 0) ? b : a;
}
async function saveAttempt(rec) {
  S.attempts.unshift({ ...rec, finished_at: new Date().toISOString() });
  const { error } = await sb.from('attempts').insert(rec);
  if (error) { const q = local.get('hw-outbox', []); q.push(rec); local.set('hw-outbox', q); }
}
async function flushOutbox() {
  const q = local.get('hw-outbox', []); if (!q.length) return;
  const { error } = await sb.from('attempts').insert(q);
  if (!error) local.del('hw-outbox');
}
window.addEventListener('online', flushOutbox);

/* ================= Oefenrondes ================= */
const Drill = (() => {
  let les, part, key, st, cur, checked;
  const stage = () => $('stage');

  function build() {
    const lang = part.lang || 'fr';
    if (part.type === 'pairs') {
      const dir = S.opt.dir || local.get('hw-dir', 'fn');
      return part.items.map(([f, n]) => {
        const d = dir === 'mix' ? (Math.random() < .5 ? 'fn' : 'nf') : dir;
        return d === 'fn'
          ? { ask: 'Vertaal naar het Nederlands', p: alts(f)[0], say: alts(f)[0], a: noArt(alts(n)), show: alts(n)[0] }
          : { ask: 'Vertaal naar het ' + (part.langName || 'Frans'), p: alts(n)[0], a: alts(f), show: alts(f)[0], acc: true, sayAns: true };
      });
    }
    if (part.type === 'verbs') {
      const out = [];
      part.verbs.forEach(([v, nl]) => {
        const stem = v.slice(0, -2);
        shuffle(part.pron).slice(0, part.per || 2).forEach(([p, e]) => {
          const form = stem + e, el = p === 'je' && /^[aeiouhéèê]/.test(form), pr = el ? "j'" : p + ' ';
          out.push({ ask: 'Vervoeg het werkwoord (' + nl + ')', p: pr + '… (' + v + ')', a: [form, pr + form], show: pr + form, acc: true });
        });
      });
      return shuffle(out).slice(0, part.max || 20);
    }
    if (part.type === 'transform') return part.items.map(([p, a, lab]) => ({ ask: (part.ask || 'Maak ontkennend') + (lab ? ' · ' + lab : ''), p, say: p.replace(/ — .*/, ''), a: alts(a), show: alts(a)[0], acc: true }));
    if (part.type === 'numbers') {
      const g = S.opt.gdir || local.get('hw-gdir', 'nf'), ns = [], a = part.from || 1, z = part.to || 100;
      while (ns.length < Math.min(20, z - a + 1)) { const n = Math.random() < .5 && z >= 99 ? 70 + Math.floor(Math.random() * 30) : a + Math.floor(Math.random() * (z - a + 1)); if (!ns.includes(n)) ns.push(n); }
      return ns.map(n => g === 'nf' ? { ask: 'Schrijf in het Frans', p: String(n), a: [numFr(n)], show: numFr(n), acc: true, m: 'num', sayAns: true }
        : g === 'fn' ? { ask: 'Welk getal is dit?', p: numFr(n), say: numFr(n), a: [String(n)], show: String(n), m: 'num', numpad: true }
          : { ask: 'Luister en typ het getal', p: '', hear: numFr(n), a: [String(n)], show: n + ' · ' + numFr(n), m: 'num', numpad: true });
    }
    return [];
  }

  function opts() {
    const o = $('opts');
    if (part.type === 'pairs') {
      const d = S.opt.dir || local.get('hw-dir', 'fn'), L = part.langName || 'Frans';
      o.innerHTML = [['fn', L + ' → Nederlands'], ['nf', 'Nederlands → ' + L], ['mix', 'Door elkaar']].map(([k, l]) => `<button class="opt" data-d="${k}" aria-pressed="${d === k}">${l}</button>`).join('');
    } else if (part.type === 'numbers') {
      const g = S.opt.gdir || local.get('hw-gdir', 'nf');
      o.innerHTML = [['nf', 'Getal → Frans'], ['fn', 'Frans → getal'], ['ear', 'Luisteren']].map(([k, l]) => `<button class="opt" data-g="${k}" aria-pressed="${g === k}">${l}</button>`).join('');
    } else o.innerHTML = '';
    o.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.d) { S.opt.dir = b.dataset.d; local.set('hw-dir', b.dataset.d); }
      if (b.dataset.g) { S.opt.gdir = b.dataset.g; local.set('hw-gdir', b.dataset.g); }
      opts(); fresh();
    };
  }

  function fresh() {
    const items = build();
    st = { items, q: items.map((_, i) => i), total: items.length, firstOk: 0, helped: 0, help: false, seen: [], wrongs: {}, started: new Date().toISOString(), dir: S.opt.dir || local.get('hw-dir', 'fn'), gdir: S.opt.gdir || local.get('hw-gdir', 'nf') };
    $('ref').open = false;
    save(); next();
  }
  const save = () => saveProgress(key, st);

  function open(l, p) {
    les = l; part = p; key = l.id + ':' + p.id;
    opts();
    const prev = readProgress(key);
    if (prev && prev.q && prev.q.length && prev.items) {
      stage().innerHTML = `<h3 style="font-size:24px">Je was hier al mee bezig</h3><p>Nog ${prev.q.length} van de ${prev.total} te gaan, ${prev.firstOk} in één keer goed.</p>
        <div class="row"><button class="btn" id="cont">Verdergaan</button><button class="ghost" id="anew">Opnieuw beginnen</button></div>`;
      $('cont').onclick = () => { st = prev; next(); };
      $('anew').onclick = fresh;
    } else fresh();
  }

  function next() {
    checked = false;
    if (!st.q.length) return finish();
    cur = st.items[st.q[0]];
    const left = st.q.length, pct = Math.round(100 * (st.total - left) / st.total), lang = part.lang || 'fr';
    const acc = cur.acc && ACC[lang] ? '<div class="acc">' + ACC[lang].split(' ').map(c => `<button data-c="${c}" tabindex="-1">${c}</button>`).join('') + '</div>' : '<div style="height:14px"></div>';
    stage().innerHTML = `<div class="bar"><i style="width:${pct}%"></i></div>
      <div class="meta"><span>Nog ${left} te gaan</span><span>${st.firstOk} in één keer goed${st.help ? ' · spiekbriefje open' : ''}</span></div>
      <div class="ask">${esc(cur.ask)}</div>
      <div class="prompt"><span>${esc(cur.p)}</span>${cur.say || cur.hear ? `<button class="say" id="say" aria-label="Laat horen">${SAY}</button>` : ''}</div>
      <input class="ans" id="ans" autocomplete="off" autocapitalize="off" spellcheck="false" ${cur.numpad ? 'inputmode="numeric"' : ''} aria-label="Jouw antwoord">
      ${acc}<div class="fb" id="fb"></div>
      <div class="row"><button class="btn" id="go">Controleer</button><button class="ghost" id="skip">Weet ik niet</button></div>`;
    $('ans').focus({ preventScroll: true });
    $('ans').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); check(false); } };
    $('go').onclick = () => check(false);
    $('skip').onclick = () => check(true);
    if ($('say')) $('say').onclick = () => speak(cur.hear || cur.say, lang);
    bindAccents(stage());
    if (cur.hear) setTimeout(() => speak(cur.hear, lang), 250);
  }

  function check(giveUp) {
    if (checked) return next();
    const r = giveUp ? 'bad' : judge($('ans').value, cur.a, cur.m);
    if (r === 'empty') { $('ans').focus(); return; }
    checked = true;
    const idx = st.q.shift(), first = !st.seen.includes(idx), fb = $('fb');
    if (first) st.seen.push(idx);
    if (r === 'ok') {
      if (first && !st.help) st.firstOk++; else if (first) st.helped++;
      fb.className = 'fb ok'; fb.innerHTML = 'Goed!' + (cur.hear ? `<span>${esc(cur.show)}</span>` : '');
    } else {
      fb.className = 'fb ' + (r === 'accent' ? 'warn' : 'bad');
      fb.innerHTML = (r === 'accent' ? 'Bijna: let op de accenten.' : giveUp ? 'Geen probleem, onthoud deze:' : 'Niet goed.') + `<span>Het antwoord is: ${esc(cur.show)}</span>`;
      st.wrongs[idx] = (st.wrongs[idx] || 0) + 1;
      st.q.splice(Math.min(3, st.q.length), 0, idx);
      if (cur.sayAns) speak(cur.show, part.lang || 'fr');
    }
    save();
    $('go').textContent = 'Volgende'; $('skip').style.display = 'none'; $('go').focus();
  }

  function finish() {
    const pct = Math.round(100 * st.firstOk / st.total);
    const w = Object.keys(st.wrongs).map(Number);
    const wrongList = w.map(i => ({ p: st.items[i].p || st.items[i].hear, a: st.items[i].show, n: st.wrongs[i] }));
    saveAttempt({ lesson_id: les.id, part_id: part.id, total: st.total, first_ok: st.firstOk, helped: st.helped, used_help: st.help, wrong: wrongList, started_at: st.started });
    saveProgress(key, null);
    const done = st;
    stage().innerHTML = `<div class="done"><h2>${pct >= 90 ? 'Super!' : pct >= 70 ? 'Goed bezig!' : 'Klaar, nog even oefenen'}</h2>
      <p>${done.firstOk} van de ${done.total} in één keer goed (${pct}%).</p>
      ${done.help ? `<p class="muted">Spiekbriefje gebruikt: ${done.helped} goed met hulp. Die tellen niet als in één keer goed.</p>` : ''}
      ${w.length ? '<p><b>Deze gingen eerst fout:</b></p><ul>' + wrongList.map(x => `<li>${esc(x.p)} → ${esc(x.a)}</li>`).join('') + '</ul>' : done.helped ? '' : '<p>Alles in één keer goed.</p>'}
      <div class="row">${w.length ? '<button class="btn" id="redo">Oefen alleen deze</button>' : ''}<button class="${w.length ? 'ghost' : 'btn'}" id="again">Nog een ronde</button></div>
      <p class="saved">Opgeslagen</p></div>`;
    if (w.length) $('redo').onclick = () => {
      const items = shuffle(w.map(i => done.items[i]));
      st = { items, q: items.map((_, i) => i), total: items.length, firstOk: 0, helped: 0, help: false, seen: [], wrongs: {}, started: new Date().toISOString() };
      $('ref').open = false; save(); next();
    };
    $('again').onclick = fresh;
    refreshModeBadges();
  }

  function onRefOpen() { if (st && st.q && st.q.length && !st.help) { st.help = true; save(); const m = stage().querySelector('.meta span:last-child'); if (m) m.textContent += ' · spiekbriefje open'; } }
  return { open, onRefOpen };
})();

function refreshModeBadges() {
  view.querySelectorAll('[data-p]').forEach(b => {
    const p = S.lesson.content.parts.find(x => x.id === b.dataset.p), best = bestOf(S.lesson.id, p.id);
    b.querySelector('small').textContent = (p.s || '') + (best != null ? ' · beste ' + best + '%' : '');
  });
}

function bindAccents(root) {
  let last = null;
  root.addEventListener('focusin', e => { if (e.target.matches('input.ans,textarea,input[type=text]')) last = e.target; });
  root.querySelectorAll('[data-c]').forEach(c => {
    c.onmousedown = e => e.preventDefault();
    c.onclick = e => {
      e.preventDefault();
      const inp = last || root.querySelector('input.ans'); if (!inp) return;
      const s = inp.selectionStart ?? inp.value.length, en = inp.selectionEnd ?? s;
      inp.value = inp.value.slice(0, s) + c.dataset.c + inp.value.slice(en);
      inp.focus(); inp.setSelectionRange(s + 1, s + 1); inp.dispatchEvent(new Event('input'));
    };
  });
}

document.addEventListener('toggle', e => {
  if (e.target.id === 'ref' && e.target.open && S.part) {
    if (S.part.type === 'picture') Picture.onRefOpen(); else if (S.part.type !== 'reading') Drill.onRefOpen();
  }
}, true);

/* ================= Plaatje-opgave ================= */
const Picture = (() => {
  let les, part, key, st;
  function open(l, p) {
    les = l; part = p; key = l.id + ':' + p.id;
    $('opts').innerHTML = '';
    st = readProgress(key) || { a: {}, help: false };
    render();
  }
  const save = () => saveProgress(key, st);
  function render() {
    const s = $('stage'), lang = part.lang || 'fr';
    s.innerHTML = `<div class="ask">${esc(part.t)}</div><p style="margin:4px 0 0">${rich(part.intro || '')}</p>
      <img class="pic" alt="${esc(part.alt || '')}" src="${part.img && part.img.startsWith('data:image/') ? part.img : ''}">
      <ol class="d-list">${part.items.map((d, i) => { const me = st.a[i] || {}; return `<li data-i="${i}"><div class="s">${i + 1}. ${esc(d[0])}</div>
        <div class="ch"><button data-v="1" aria-pressed="${me.v === 1}">Klopt</button><button data-v="0" aria-pressed="${me.v === 0}">Klopt niet</button></div>
        <input class="ans" placeholder="Ontkennende zin" value="${esc(me.t || '')}" style="display:${me.v === 0 ? 'block' : 'none'}" aria-label="Zin ${i + 1}">
        <div class="fb"></div></li>`; }).join('')}</ol>
      ${ACC[lang] ? '<div class="acc">' + ACC[lang].split(' ').map(c => `<button data-c="${c}" tabindex="-1">${c}</button>`).join('') + '</div>' : ''}
      <div class="row"><button class="btn" id="dcheck">Nakijken</button><button class="ghost" id="dreset">Opnieuw</button><span class="saved" id="dsaved"></span></div>`;
    s.querySelectorAll('.d-list li').forEach(li => {
      const i = +li.dataset.i, inp = li.querySelector('input');
      li.querySelectorAll('.ch button').forEach(b => b.onclick = () => {
        st.a[i] = { ...(st.a[i] || {}), v: +b.dataset.v }; save();
        li.querySelectorAll('.ch button').forEach(x => x.setAttribute('aria-pressed', x === b));
        inp.style.display = b.dataset.v === '0' ? 'block' : 'none'; if (b.dataset.v === '0') inp.focus();
      });
      inp.oninput = () => { st.a[i] = { ...(st.a[i] || {}), t: inp.value }; save(); };
    });
    bindAccents(s);
    $('dcheck').onclick = grade;
    $('dreset').onclick = () => { st = { a: {}, help: false }; $('ref').open = false; save(); render(); };
  }
  function grade() {
    let pts = 0, open = 0; const wrong = [];
    $('stage').querySelectorAll('.d-list li').forEach(li => {
      const i = +li.dataset.i, [s, key, ans, why] = part.items[i], me = st.a[i] || {}, fb = li.querySelector('.fb');
      if (me.v == null) { open++; fb.className = 'fb warn'; fb.innerHTML = 'Nog niet ingevuld.'; return; }
      let ok;
      if (key === 2 && me.v === 1) ok = true;
      else if (me.v === 1) ok = false;
      else { const r = judge(me.t || '', alts(ans)); ok = r === 'ok'; if (r === 'accent') { fb.className = 'fb warn'; fb.innerHTML = `Bijna: let op de accenten.<span>${esc(alts(ans)[0])}</span>`; wrong.push({ p: s, a: alts(ans)[0], n: 1 }); return; } }
      if (ok) pts++; else wrong.push({ p: s, a: alts(ans)[0], n: 1 });
      fb.className = 'fb ' + (ok ? 'ok' : 'bad');
      fb.innerHTML = (ok ? 'Goed!' : me.v === 1 ? 'Deze klopt niet.' : 'De zin is nog niet goed.') + ((!ok || key === 2) ? `<span>${esc(why || '')} ${key === 2 ? 'Ontkennend: ' : ''}${esc(alts(ans)[0])}</span>` : '');
    });
    if (open) { $('dsaved').textContent = 'Vul eerst alles in.'; return; }
    saveAttempt({ lesson_id: les.id, part_id: part.id, total: part.items.length, first_ok: st.help ? 0 : pts, helped: st.help ? pts : 0, used_help: !!st.help, wrong, started_at: null });
    $('dsaved').textContent = `${pts} van de ${part.items.length} goed${st.help ? ' (met spiekbriefje)' : ''} · opgeslagen`;
    refreshModeBadges();
  }
  function onRefOpen() { if (st && !st.help) { st.help = true; save(); } }
  return { open, onRefOpen };
})();

/* ================= Leestoets ================= */
const Reading = (() => {
  let les, part, sub, timer;
  const qs = () => part.sections.flatMap(s => s.questions);
  const fields = () => qs().flatMap(q => q.kind === 'jo' ? q.statements.map((_, i) => q.id + '.' + i) : q.sub ? q.sub.map(x => x.id) : [q.id]);
  const words = t => (String(t || '').trim().match(/\S+/g) || []).length;

  async function open(l, p) {
    les = l; part = p; $('opts').innerHTML = '';
    $('stage').innerHTML = '<p class="muted">Laden…</p>';
    const r = await sb.from('submissions').select('*').eq('user_id', S.user.id).eq('lesson_id', l.id).eq('part_id', p.id).maybeSingle();
    sub = r.data || { answers: local.get('hw-sub-' + l.id + ':' + p.id, {}), status: 'concept' };
    render();
  }
  function persist() {
    local.set('hw-sub-' + les.id + ':' + part.id, sub.answers);
    clearTimeout(timer);
    timer = setTimeout(push, 1000);
  }
  async function push() {
    const row = { user_id: S.user.id, lesson_id: les.id, part_id: part.id, answers: sub.answers, status: sub.status, submitted_at: sub.submitted_at || null, updated_at: new Date().toISOString() };
    const { error } = await sb.from('submissions').upsert(row);
    const el = $('rsaved'); if (el) el.textContent = error ? 'Niet opgeslagen: controleer je internet.' : 'Opgeslagen';
  }
  function render() {
    const locked = sub.status === 'ingeleverd', A = sub.answers;
    $('stage').innerHTML = `<h2 style="font-size:clamp(22px,4vw,30px)">${esc(part.t)}</h2><p class="muted">${rich(part.intro || '')}</p>` +
      part.sections.map(sec => `<h3 style="margin-top:24px">${esc(sec.title)}</h3>
      ${sec.img && sec.img.startsWith('data:image/') ? `<img class="pic" alt="${esc(sec.alt || '')}" src="${sec.img}">` : ''}
      ${sec.questions.map(q => `<div class="q"><h3>${esc(q.n)} ${q.pts ? `<span class="pts">(${q.pts} pt.)</span>` : ''}</h3><p>${rich(q.text || '')}</p>
        ${q.kind === 'jo' ? q.statements.map((s, i) => `<div class="jo"><span>${'abcdefgh'[i]} · ${esc(s)}</span><div class="ch">${['juist', 'onjuist'].map(v => `<button data-f="${esc(q.id + '.' + i)}" data-v="${v}" aria-pressed="${A[q.id + '.' + i] === v}" ${locked ? 'disabled' : ''}>${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>`).join('')
        : q.sub ? q.sub.map(x => `<label for="f-${esc(x.id)}">${esc(x.label)}</label><textarea id="f-${esc(x.id)}" data-f="${esc(x.id)}" ${locked ? 'disabled' : ''}></textarea>`).join('')
        : q.kind === 'text' ? `<input type="text" data-f="${esc(q.id)}" autocomplete="off" ${locked ? 'disabled' : ''} aria-label="${esc(q.n)}">`
        : `<textarea data-f="${esc(q.id)}" ${locked ? 'disabled' : ''} aria-label="${esc(q.n)}"></textarea>${q.maxWords ? `<div class="wc" data-wc="${esc(q.id)}"></div>` : ''}`}</div>`).join('')}`).join('') +
      `<div id="rfoot"></div>`;
    $('stage').querySelectorAll('input[data-f],textarea[data-f]').forEach(el => {
      el.value = A[el.dataset.f] || '';
      el.oninput = () => { A[el.dataset.f] = el.value; persist(); wc(); };
    });
    $('stage').querySelectorAll('button[data-f]').forEach(b => b.onclick = () => {
      A[b.dataset.f] = b.dataset.v; persist();
      $('stage').querySelectorAll(`button[data-f="${CSS.escape(b.dataset.f)}"]`).forEach(x => x.setAttribute('aria-pressed', x === b));
    });
    wc(); foot();
  }
  function wc() {
    qs().filter(q => q.maxWords).forEach(q => { const el = $('stage').querySelector(`[data-wc="${CSS.escape(q.id)}"]`); if (!el) return; const n = words(sub.answers[q.id]); el.textContent = n + ' / ' + q.maxWords + ' woorden'; el.classList.toggle('over', n > q.maxWords); });
  }
  function summary() {
    return qs().map(q => q.kind === 'jo' ? q.n + ': ' + q.statements.map((_, i) => 'abcdefgh'[i] + ' ' + (sub.answers[q.id + '.' + i] || '')).join(', ')
      : q.sub ? q.sub.map(x => q.n + ' ' + x.id.slice(-1) + ': ' + (sub.answers[x.id] || '')).join('\n') : q.n + ': ' + (sub.answers[q.id] || '')).join('\n');
  }
  function foot() {
    const f = $('rfoot');
    if (sub.status === 'ingeleverd') {
      f.innerHTML = `<div class="sent"><h3>Ingeleverd</h3><p>Ingeleverd op ${esc(fmtDate(sub.submitted_at))}. Papa kan je antwoorden zien.</p>
        <div class="row"><button class="ghost" id="unlock">Toch nog iets aanpassen</button></div></div>`;
      $('unlock').onclick = () => { sub.status = 'concept'; push(); render(); };
      return;
    }
    f.innerHTML = `<div class="row" style="margin-top:10px"><button class="btn" id="hand">Inleveren</button><span class="saved" id="rsaved"></span></div><div class="miss" id="miss"></div>`;
    $('hand').onclick = async () => {
      const miss = fields().filter(k => !String(sub.answers[k] || '').trim()).map(k => k.replace(/^q/, '').replace(/\.(\d)$/, (_, d) => 'abcdefgh'[d]));
      if (miss.length) { $('miss').textContent = 'Nog niet ingevuld: vraag ' + miss.join(', ') + '.'; return; }
      const over = qs().find(q => q.maxWords && words(sub.answers[q.id]) > q.maxWords);
      if (over) { $('miss').textContent = over.n + ' heeft meer dan ' + over.maxWords + ' woorden.'; return; }
      sub.status = 'ingeleverd'; sub.submitted_at = new Date().toISOString();
      clearTimeout(timer); await push(); render();
      $('rfoot').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  }
  return { open, summary };
})();

/* ================= Ouder ================= */
async function renderOuder() {
  $('title').textContent = 'Voortgang';
  view.innerHTML = '<p class="muted">Laden…</p>';
  const [pr, at, sb_, ky] = await Promise.all([
    sb.from('profiles').select('*').order('created_at'),
    sb.from('attempts').select('*').order('finished_at', { ascending: false }).limit(2000),
    sb.from('submissions').select('*').order('updated_at', { ascending: false }),
    sb.from('lesson_keys').select('*')
  ]);
  const kids = (pr.data || []).filter(p => p.role === 'kind');
  const tab = local.get('hw-otab', 'voortgang');
  let kid = kids.find(k => k.id === local.get('hw-kid', '')) || kids[0];
  const lessonName = id => (S.lessons.find(l => l.id === id) || {}).titel || id;
  const partName = (lid, pid) => { const l = S.lessons.find(x => x.id === lid); const p = l && (l.content.parts || []).find(x => x.id === pid); return p ? p.t : pid; };
  const keys = {}; (ky.data || []).forEach(k => keys[k.lesson_id] = k.key);

  function draw() {
    const t = local.get('hw-otab', 'voortgang');
    let h = `<div class="tabs2">${[['voortgang', 'Voortgang'], ['ingeleverd', 'Ingeleverd werk'], ['lessen', 'Lessen'], ['gebruikers', 'Gebruikers']].map(([k, l]) => `<button class="opt" data-t="${k}" aria-pressed="${t === k}">${l}</button>`).join('')}</div>`;
    if (kids.length > 1 && (t === 'voortgang' || t === 'ingeleverd')) h += `<div class="opts">${kids.map(k => `<button class="opt" data-k="${esc(k.id)}" aria-pressed="${kid && k.id === kid.id}">${esc(k.name)}</button>`).join('')}</div>`;
    if (!kid && t !== 'lessen' && t !== 'gebruikers') h += '<div class="card"><p>Er is nog geen kind-account. Maak er een aan in Supabase.</p></div>';
    else if (t === 'voortgang') h += progressView();
    else if (t === 'ingeleverd') h += submissionsView();
    else if (t === 'lessen') h += lessonsView();
    else h += usersView();
    view.innerHTML = h;
    view.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { local.set('hw-otab', b.dataset.t); draw(); });
    view.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { kid = kids.find(k => k.id === b.dataset.k); local.set('hw-kid', kid.id); draw(); });
    bindLessons(); bindUsers();
  }

  function progressView() {
    const A = (at.data || []).filter(a => a.user_id === kid.id);
    const now = Date.now(), week = A.filter(a => now - new Date(a.finished_at) < 7 * 864e5);
    const days = new Set(week.map(a => new Date(a.finished_at).toDateString())).size;
    const last = A[0];
    let h = `<div class="kpis">
      <div class="kpi"><b>${last ? esc(new Date(last.finished_at).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' })) : '–'}</b><span>laatst geoefend</span></div>
      <div class="kpi"><b>${week.length}</b><span>rondes, afgelopen 7 dagen</span></div>
      <div class="kpi"><b>${days}</b><span>dagen geoefend, afgelopen 7 dagen</span></div>
      <div class="kpi"><b>${week.filter(a => a.used_help).length}</b><span>rondes met spiekbriefje, 7 dagen</span></div></div>`;
    // per onderdeel
    h += '<h3 class="sec">Per onderdeel</h3><p class="muted" style="margin:0 0 6px;font-size:14px">Balk: laatste score in één keer goed. Streepje: beste score.</p>';
    S.lessons.forEach(l => {
      const parts = (l.content.parts || []).filter(p => p.type !== 'reading');
      if (!parts.length) return;
      h += `<p style="margin:16px 0 0;font-weight:800">${esc(l.vak)} · ${esc(l.titel)}</p>`;
      parts.forEach(p => {
        const xs = A.filter(a => a.lesson_id === l.id && a.part_id === p.id);
        const sc = a => Math.round(100 * a.first_ok / Math.max(1, a.total));
        const lastS = xs.length ? sc(xs[0]) : null, bestS = xs.length ? Math.max(...xs.map(sc)) : null;
        h += `<div class="prow"><span>${esc(p.t)}</span><div class="meter">${lastS != null ? `<i style="width:${lastS}%"></i><u style="left:calc(${bestS}% - 1px)"></u>` : ''}</div><span class="n">${xs.length ? `${lastS}% · ${xs.length}×` : 'nog niet'}</span></div>`;
      });
    });
    // lastige items
    const tally = {};
    A.forEach(a => (a.wrong || []).forEach(w => { const k = w.p + ' → ' + w.a; tally[k] = tally[k] || { p: w.p, a: w.a, n: 0, les: a.lesson_id, part: a.part_id }; tally[k].n += w.n || 1; }));
    const hard = Object.values(tally).sort((x, y) => y.n - x.n).slice(0, 15);
    h += '<h3 class="sec">Gaat vaak fout</h3>' + (hard.length ? `<div class="scroll"><table><thead><tr><th>Vraag</th><th>Goede antwoord</th><th>Onderdeel</th><th class="r">Keer fout</th></tr></thead><tbody>${hard.map(x => `<tr><td>${esc(x.p)}</td><td>${esc(x.a)}</td><td>${esc(partName(x.les, x.part))}</td><td class="r">${x.n}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nog niets fout gegaan.</p>');
    // recente rondes
    h += '<h3 class="sec">Recente rondes</h3>' + (A.length ? `<div class="scroll"><table><thead><tr><th>Wanneer</th><th>Les</th><th>Onderdeel</th><th class="r">In één keer goed</th><th>Hulp</th></tr></thead><tbody>${A.slice(0, 40).map(a => `<tr><td>${esc(fmtDate(a.finished_at))}</td><td>${esc(lessonName(a.lesson_id))}</td><td>${esc(partName(a.lesson_id, a.part_id))}</td><td class="r">${a.first_ok}/${a.total}</td><td>${a.used_help ? 'spiekbriefje' + (a.helped ? ' (' + a.helped + ')' : '') : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nog geen rondes afgerond.</p>');
    return h;
  }

  function submissionsView() {
    const subs = (sb_.data || []).filter(s => s.user_id === kid.id);
    if (!subs.length) return '<div class="card"><p>Nog geen werk ingeleverd of begonnen.</p></div>';
    return subs.map(s => {
      const l = S.lessons.find(x => x.id === s.lesson_id), p = l && l.content.parts.find(x => x.id === s.part_id);
      if (!p) return '';
      const key = ((keys[s.lesson_id] || {}).parts || {})[s.part_id] || {}, K = key.answers || {}, N = key.notes || {};
      const qs = p.sections.flatMap(x => x.questions);
      const rows = qs.flatMap(q => q.kind === 'jo' ? q.statements.map((st, i) => [q.n + ' ' + 'abcdefgh'[i], st, q.id + '.' + i]) : q.sub ? q.sub.map(x => [q.n + ' ' + x.id.slice(-1), x.label.replace(/^\w · /, ''), x.id]) : [[q.n, q.text, q.id]]);
      return `<div class="card" style="margin-bottom:16px"><h3 style="font-size:21px">${esc(l.titel)} · ${esc(p.t)}</h3>
        <p class="muted">${s.status === 'ingeleverd' ? 'Ingeleverd op ' + esc(fmtDate(s.submitted_at)) : 'Nog niet ingeleverd · laatst bewerkt ' + esc(fmtDate(s.updated_at))}</p>
        ${rows.map(([n, txt, id]) => `<div class="cmp"><div class="h">${esc(n)} <span class="muted" style="font-weight:600">${esc(txt)}</span></div><div><small>Antwoord</small>${esc(s.answers[id] || '–')}</div><div class="k"><small>Antwoordmodel</small>${esc(K[id] || '–')}${N[id] ? `<span class="muted" style="display:block;font-size:13px">${esc(N[id])}</span>` : ''}</div></div>`).join('')}
        ${s.status === 'ingeleverd' ? `<div class="row" style="margin-top:12px"><button class="ghost sm" data-reopen="${esc(s.lesson_id + '|' + s.part_id)}">Terugzetten zodat ze kan aanpassen</button></div>` : ''}</div>`;
    }).join('');
  }

  function lessonsView() {
    return `<div class="card"><h3 style="font-size:21px">Les toevoegen of bijwerken</h3><p class="muted">Kies het lesbestand (.json) dat je van Claude kreeg. Een les met dezelfde naam wordt bijgewerkt; resultaten blijven bewaard.</p>
      <input type="file" id="lfile" accept=".json,application/json"><p id="lmsg"></p></div>
      <h3 class="sec">Lessen</h3>${S.lessons.map(l => `<div class="prow"><span><b>${esc(l.vak)}</b> · ${esc(l.titel)}</span><span class="muted">${(l.content.parts || []).length} onderdelen</span><button class="ghost sm" data-act="${esc(l.id)}">${l.active ? 'Verbergen' : 'Tonen'}</button></div>`).join('') || '<p class="muted">Nog geen lessen.</p>'}`;
  }
  function usersView() {
    return `<div class="card"><p class="muted">Nieuwe gebruikers maak je aan in Supabase (Authentication → Users). Hier pas je de naam en rol aan.</p>
      ${(pr.data || []).map(p => `<div class="prow"><input class="field" data-name="${esc(p.id)}" value="${esc(p.name)}" aria-label="Naam"><span class="muted">${p.role === 'ouder' ? 'ouder' : 'kind'}</span><button class="ghost sm" data-save="${esc(p.id)}">Opslaan</button></div>`).join('')}</div>`;
  }
  function bindUsers() {
    view.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
      const name = view.querySelector(`[data-name="${CSS.escape(b.dataset.save)}"]`).value.trim();
      const { error } = await sb.from('profiles').update({ name }).eq('id', b.dataset.save);
      b.textContent = error ? 'Mislukt' : 'Opgeslagen';
      const p = (pr.data || []).find(x => x.id === b.dataset.save); if (p && !error) p.name = name;
    });
    view.querySelectorAll('[data-reopen]').forEach(b => b.onclick = async () => {
      const [lid, pid] = b.dataset.reopen.split('|');
      const { error } = await sb.from('submissions').update({ status: 'concept' }).eq('user_id', kid.id).eq('lesson_id', lid).eq('part_id', pid);
      if (!error) { const s = sb_.data.find(x => x.user_id === kid.id && x.lesson_id === lid && x.part_id === pid); s.status = 'concept'; draw(); }
    });
  }
  function bindLessons() {
    const f = $('lfile');
    if (f) f.onchange = async () => {
      const msg = $('lmsg'); msg.className = ''; msg.textContent = 'Bezig met uploaden…';
      try {
        const d = JSON.parse(await f.files[0].text());
        if (!d.id || !d.vak || !d.titel || !d.content || !Array.isArray(d.content.parts)) throw new Error('Dit is geen geldig lesbestand.');
        const e1 = (await sb.from('lessons').upsert({ id: d.id, vak: d.vak, titel: d.titel, sort: d.sort || 0, content: d.content, active: true, updated_at: new Date().toISOString() })).error;
        if (e1) throw e1;
        if (d.key) { const e2 = (await sb.from('lesson_keys').upsert({ lesson_id: d.id, key: d.key })).error; if (e2) throw e2; }
        await loadData(); draw(); const m2 = $('lmsg'); if (m2) m2.textContent = `“${d.titel}” staat klaar.`;
      } catch (e) { msg.className = 'err'; msg.textContent = 'Uploaden mislukt: ' + (e.message || e); }
    };
    view.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const l = S.lessons.find(x => x.id === b.dataset.act);
      const { error } = await sb.from('lessons').update({ active: !l.active }).eq('id', l.id);
      if (!error) { l.active = !l.active; draw(); }
    });
  }
  draw();
}

boot();
})();
