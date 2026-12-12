// Logistics command & control — web version (works on iPhone, Android and desktop).
// Same Firebase project, same security rules and audit log as the Android app.
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
  onAuthStateChanged, reauthenticateWithCredential, EmailAuthProvider, updatePassword,
} from 'firebase/auth';
import {
  getFirestore, collection, doc, getDoc, getDocs, query, where, orderBy, limit,
  writeBatch, serverTimestamp,
} from 'firebase/firestore';

const CFG = {
  apiKey: 'AIzaSyBis5eE-yPkYeBEaJWFgJnB14P1V8WOvWU',
  authDomain: 'mafat-logistics.firebaseapp.com',
  projectId: 'mafat-logistics',
  appId: '1:473100670385:web:743b8dd66b56b03b93d990',
};
const fb = initializeApp(CFG);
const auth = getAuth(fb);
const db = getFirestore(fb);
const MAIL = '@mafat-logistics.local';

// ---------------------------------------------------------------- labels
const ROLES = { superadmin: 'מנהל-על', domain_manager: 'מנהל תחום', soldier: 'איש מדור' };
const ST = { new: 'חדשה', in_progress: 'בטיפול', pending_approval: 'ממתינה לאישור', returned: 'הוחזרה לתיקון', done: 'הושלמה', rejected: 'נדחתה', cancelled: 'בוטלה' };
const UR = { normal: 'רגילה', high: 'גבוהה', urgent: 'דחופה', critical: 'קריטית' };
const HRS = { critical: 4, urgent: 8, high: 24, normal: 72 };
const OPEN = ['new', 'in_progress', 'pending_approval', 'returned'];
const NEED_NOTE = ['returned', 'rejected', 'cancelled'];
const ACT = {
  'task.create': 'יצירת משימה', 'task.status': 'שינוי סטטוס', 'task.update': 'עריכת משימה', 'intake.create': 'בקשה חדשה',
  'intake.approve': 'אישור בקשה', 'intake.reject': 'דחיית בקשה', 'user.create': 'יצירת משתמש', 'user.update': 'עדכון משתמש',
  'domain.create': 'יצירת תחום', 'domain.update': 'עדכון תחום', 'user.replace': 'החלפת חשבון', login: 'כניסה', logout: 'יציאה', 'password.change': 'החלפת סיסמה',
};
const DOW = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];

// ---------------------------------------------------------------- helpers
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = m => { const t = $('#t'); t.textContent = m; t.style.display = 'block'; clearTimeout(window._t); window._t = setTimeout(() => t.style.display = 'none', 3500); };
const ms = v => (v && v.toMillis) ? v.toMillis() : 0;
const pad = n => String(n).padStart(2, '0');
// Dates are plain yyyy-mm-dd strings in Israel time.
const isoDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const todayIL = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' }));
const today = () => isoDay(todayIL());
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDay(d); };
const fmtDay = s => { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; };
const dayLabel = s => s === today() ? 'היום' : s === addDays(today(), 1) ? 'מחר' : fmtDay(s);
const dowOf = s => DOW[new Date(s + 'T12:00:00').getDay()];
const fmtTime = v => v ? new Date(v).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const validUsername = u => /^[a-z0-9._-]{3,32}$/.test(u.trim().toLowerCase());
const emailOf = u => u.trim().toLowerCase() + MAIL;

function heb(e) {
  const m = String(e?.code || '') + ' ' + String(e?.message || e || '');
  if (e?.app) return e.message;
  if (/permission-denied|PERMISSION_DENIED/.test(m)) return 'אין הרשאה לפעולה';
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(m)) return 'שם משתמש או סיסמה שגויים';
  if (/too-many-requests/.test(m)) return 'יותר מדי ניסיונות. החשבון ננעל זמנית, נסה שוב בעוד כמה דקות';
  if (/email-already-in-use/.test(m)) return 'שם המשתמש כבר קיים';
  if (/weak-password/.test(m)) return 'הסיסמה חלשה מדי';
  if (/network|unavailable/i.test(m)) return 'אין חיבור לרשת';
  return 'שגיאה: ' + m.trim();
}
const appErr = m => Object.assign(new Error(m), { app: true });

// ---------------------------------------------------------------- data model
const task = d => {
  const x = d.data();
  return {
    id: d.id, title: x.title || '', description: x.description || '', domainId: x.domainId, urgency: x.urgency || 'normal',
    status: x.status || 'new', requiresApproval: !!x.requiresApproval, creatorId: x.creatorId, assigneeId: x.assigneeId || null,
    startDate: x.startDate || null, startTime: x.startTime || null, deadline: x.deadline || null, note: x.note || '', created: ms(x.created), updated: ms(x.updated), intakeId: x.intakeId || null,
  };
};
const isOpen = t => OPEN.includes(t.status);
// Israel local date + hour -> epoch ms (handles summer/winter time)
function ilMs(d, hm) {
  const g = Date.parse(d + 'T' + (hm || '00:00') + ':00Z'), x = new Date(g);
  const off = new Date(x.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' })) - new Date(x.toLocaleString('en-US', { timeZone: 'UTC' }));
  return g - off;
}
const startMs = t => t.startDate ? ilMs(t.startDate, t.startTime) : 0;
const deadlineMs = t => t.deadline ? ilMs(t.deadline.slice(0, 10), t.deadline.slice(11, 16)) : null;
const scheduled = t => isOpen(t) && !!t.startDate && startMs(t) > Date.now();
const startLabel = t => t.startDate ? dayLabel(t.startDate) + (t.startTime ? ' ' + t.startTime : '') : 'מיידי';
const dlLabel = t => t.deadline ? dayLabel(t.deadline.slice(0, 10)) + ' ' + t.deadline.slice(11, 16) : '';
// SLA: from the task's start to its deadline if a manager set one, otherwise the default hours for the urgency
function slaPct(t) {
  const start = Math.max(t.created, startMs(t)), end = isOpen(t) ? Date.now() : t.updated, dl = deadlineMs(t);
  if (dl != null) return dl <= start ? (end >= dl ? 100 : 0) : end <= start ? 0 : Math.floor((end - start) * 100 / (dl - start));
  return end <= start ? 0 : Math.floor((end - start) / 36000 / (HRS[t.urgency] || 72));
}
function sla(t) {
  if (scheduled(t)) return 'scheduled';
  const p = slaPct(t);
  return p >= 100 ? 'breach' : p >= 80 ? 'warn80' : p >= 50 ? 'warn50' : 'ok';
}

// ---------------------------------------------------------------- state
const S = { me: null, doms: [], users: [], tasks: [], intake: [], view: 'home', f: 'active', sf: 'all', sub: 'users', adding: false };
const dom = id => S.doms.find(d => d.id === id);
const dn = id => { const d = dom(id); return d ? d.path.map(p => dom(p)?.name).filter(Boolean).join(' › ') : ''; };
const un = id => !id ? '' : id === S.me?.id ? S.me.name : (S.users.find(u => u.id === id)?.name || '');
const isSuper = () => S.me?.role === 'superadmin';
const isStaff = () => ['superadmin', 'domain_manager'].includes(S.me?.role);
const myDoms = () => S.doms.filter(d => !d.hidden && (isSuper() || d.path.some(p => S.me.domainIds.includes(p)))).sort((a, b) => dn(a.id).localeCompare(dn(b.id), 'he'));
const assignable = d => !d ? [] : S.users.filter(u => u.active && (isSuper() || u.domainIds.some(x => d.path.includes(x))));

async function loadMe() {
  const u = auth.currentUser; if (!u) return null;
  const d = await getDoc(doc(db, 'users', u.uid));
  if (!d.exists()) return null;
  const x = d.data();
  return { id: d.id, username: x.username, name: x.name, role: x.role, active: !!x.active, domainIds: x.domainIds || [] };
}
async function load() {
  S.me = await loadMe(); if (!S.me) return;
  S.doms = (await getDocs(collection(db, 'domains'))).docs.map(d => ({ id: d.id, ...d.data(), path: d.data().path || [d.id] }));
  S.users = isStaff() ? (await getDocs(collection(db, 'users'))).docs.map(d => ({ id: d.id, ...d.data(), domainIds: d.data().domainIds || [] })).sort((a, b) => a.name.localeCompare(b.name, 'he')) : [];
  const c = collection(db, 'tasks');
  let docs;
  if (isSuper()) docs = (await getDocs(c)).docs;
  else if (isStaff()) docs = await scoped(c);
  else docs = (await getDocs(query(c, where('assigneeId', '==', S.me.id)))).docs;
  S.tasks = uniq(docs).map(task).sort((a, b) => b.created - a.created);
  const ci = collection(db, 'intake');
  S.intake = !isStaff() ? [] : uniq(isSuper() ? (await getDocs(ci)).docs : await scoped(ci))
    .map(d => ({ id: d.id, ...d.data(), created: ms(d.data().created) })).sort((a, b) => b.created - a.created);
}
const uniq = docs => [...new Map(docs.map(d => [d.id, d])).values()];
// Query shape the rules can check: one query per manager domain, on that domain's level.
async function scoped(c) {
  const out = [];
  for (const id of S.me.domainIds) {
    const d = dom(id); if (!d) continue;
    out.push(...(await getDocs(query(c, where('p' + (d.path.length - 1), '==', id)))).docs);
  }
  return out;
}

// ---------------------------------------------------------------- writes (each with its audit record)
const j = x => x == null ? null : typeof x === 'object' ? JSON.stringify(x) : String(x);
function audit(b, action, entity, entityId, before, after) {
  const r = doc(collection(db, 'audit'));
  b.set(r, { ts: serverTimestamp(), uid: auth.currentUser.uid, action, entity, entityId, before: j(before), after: j(after), result: 'ok' });
  return r.id;
}
const pathFields = d => ({ p0: d.path[0] ?? null, p1: d.path[1] ?? null, p2: d.path[2] ?? null, p3: d.path[3] ?? null });

const R = {
  async login(u, p) {
    await signInWithEmailAndPassword(auth, emailOf(u), p);
    const me = await loadMe();
    if (!me || !me.active) { await signOut(auth); throw appErr('החשבון אינו פעיל'); }
    const b = writeBatch(db); audit(b, 'login', 'user', me.id); await b.commit();
  },
  async logout() {
    try { const b = writeBatch(db); audit(b, 'logout', 'user', auth.currentUser.uid); await b.commit(); } catch (e) { }
    await signOut(auth);
  },
  async bootstrap(u, name, p) {
    const id = (await createUserWithEmailAndPassword(auth, emailOf(u), p)).user.uid;
    const b = writeBatch(db);
    const a = audit(b, 'user.create', 'user', id, null, { username: u, role: 'superadmin' });
    b.set(doc(db, 'users', id), { username: u.trim().toLowerCase(), name: name.trim(), role: 'superadmin', active: true, domainIds: [], created: serverTimestamp(), lastAudit: a });
    b.set(doc(db, 'meta', 'setup'), { by: id, at: serverTimestamp() });
    await b.commit();
    for (const n of ['רכב ותחבורה', 'מחסנים', 'אירועים', 'הסעדה']) await R.createDomain(n, null);
  },
  async createTask(f, b0) {
    const b = b0 || writeBatch(db), r = doc(collection(db, 'tasks'));
    const sd = f.startDate || (f.startTime ? today() : null);
    const a = audit(b, 'task.create', 'task', r.id, null, { title: f.title, domain_id: f.domain.id, urgency: f.urgency, assignee_id: f.assigneeId, date: sd, time: f.startTime || null, deadline: f.deadline || null });
    b.set(r, {
      title: f.title.trim(), description: (f.description || '').trim(), domainId: f.domain.id, urgency: f.urgency, status: 'new',
      requiresApproval: !!f.requiresApproval, creatorId: auth.currentUser.uid, assigneeId: f.assigneeId || null,
      startDate: sd, startTime: f.startTime || null, deadline: f.deadline || null, note: '', intakeId: f.intakeId || null, created: serverTimestamp(), updated: serverTimestamp(),
      lastAudit: a, ...pathFields(f.domain),
    });
    if (!b0) await b.commit();
    return r.id;
  },
  async move(t, to, note) {
    const b = writeBatch(db), a = audit(b, 'task.status', 'task', t.id, t.status, { to, note });
    b.update(doc(db, 'tasks', t.id), { status: to, note: note || t.note, updated: serverTimestamp(), lastAudit: a });
    await b.commit();
  },
  async editTask(t, ch) {
    const b = writeBatch(db), a = audit(b, 'task.update', 'task', t.id, { date: t.startDate, time: t.startTime, deadline: t.deadline, assignee_id: t.assigneeId, urgency: t.urgency }, ch);
    b.update(doc(db, 'tasks', t.id), { ...ch, updated: serverTimestamp(), lastAudit: a });
    await b.commit();
  },
  async createIntake(f) {
    const b = writeBatch(db), r = doc(collection(db, 'intake'));
    const a = audit(b, 'intake.create', 'intake', r.id, null, { title: f.title, source: f.source });
    b.set(r, {
      title: f.title.trim(), details: f.details.trim(), source: f.source.trim(), domainId: f.domain.id, status: 'new',
      createdBy: auth.currentUser.uid, created: serverTimestamp(), decisionNote: '', taskId: null, lastAudit: a, ...pathFields(f.domain),
    });
    await b.commit();
  },
  async approve(i, d, urgency, assigneeId, startDate, startTime, deadline) {
    const b = writeBatch(db);
    const tid = await R.createTask({ title: i.title, description: i.details, domain: d, urgency, assigneeId, startDate, startTime, deadline, intakeId: i.id }, b);
    const a = audit(b, 'intake.approve', 'intake', i.id, null, { task_id: tid });
    b.update(doc(db, 'intake', i.id), { status: 'approved', taskId: tid, lastAudit: a });
    await b.commit();
  },
  async reject(i, note) {
    const b = writeBatch(db), a = audit(b, 'intake.reject', 'intake', i.id, null, { note });
    b.update(doc(db, 'intake', i.id), { status: 'rejected', decisionNote: note, lastAudit: a });
    await b.commit();
  },
  // The sign-in account is made through a second, separate Firebase instance so the admin stays signed in.
  async createUser(u, name, p, role, domainIds) {
    const second = initializeApp(CFG, 'creator-' + Date.now());
    let id;
    try {
      const a2 = getAuth(second);
      id = (await createUserWithEmailAndPassword(a2, emailOf(u), p)).user.uid;
      await signOut(a2);
    } finally { await deleteApp(second); }
    const b = writeBatch(db), a = audit(b, 'user.create', 'user', id, null, { username: u, role, domains: domainIds });
    b.set(doc(db, 'users', id), { username: u.trim().toLowerCase(), name: name.trim(), role, active: true, domainIds, created: serverTimestamp(), lastAudit: a });
    await b.commit();
  },
  // Forgotten password: new account, same name/role/domains, open tasks moved, old account deactivated.
  async replaceAccount(old, nu, np) {
    await R.createUser(nu, old.name, np, old.role, old.domainIds);
    const q = await getDocs(query(collection(db, 'users'), where('username', '==', nu.trim().toLowerCase())));
    const newId = q.docs[0]?.id; if (!newId) throw appErr('החשבון החדש לא נמצא');
    const b = writeBatch(db);
    for (const t of S.tasks.filter(t => t.assigneeId === old.id && isOpen(t))) {
      const a = audit(b, 'task.update', 'task', t.id, { assignee_id: old.id }, { assignee_id: newId, reason: 'account replaced' });
      b.update(doc(db, 'tasks', t.id), { assigneeId: newId, updated: serverTimestamp(), lastAudit: a });
    }
    const a = audit(b, 'user.replace', 'user', old.id, { active: true }, { active: false, replaced_by: newId });
    b.update(doc(db, 'users', old.id), { active: false, lastAudit: a });
    await b.commit();
  },
  async updateUser(u, ch) {
    const b = writeBatch(db), a = audit(b, 'user.update', 'user', u.id, { role: u.role, active: u.active, domains: u.domainIds }, ch);
    b.update(doc(db, 'users', u.id), { ...ch, lastAudit: a });
    await b.commit();
  },
  async createDomain(name, parent) {
    if (parent && parent.path.length >= 4) throw appErr('אפשר עד 4 רמות של תחומים');
    const b = writeBatch(db), r = doc(collection(db, 'domains'));
    const a = audit(b, 'domain.create', 'domain', r.id, null, { name, parent_id: parent?.id || null });
    b.set(r, { name: name.trim(), parentId: parent?.id || null, path: [...(parent?.path || []), r.id], hidden: false, lastAudit: a });
    await b.commit();
  },
  async updateDomain(d, ch) {
    const b = writeBatch(db), a = audit(b, 'domain.update', 'domain', d.id, { name: d.name, hidden: d.hidden }, ch);
    b.update(doc(db, 'domains', d.id), { ...ch, lastAudit: a });
    await b.commit();
  },
  async changePassword(old, nw) {
    const u = auth.currentUser;
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, old));
    await updatePassword(u, nw);
    const b = writeBatch(db); audit(b, 'password.change', 'user', u.uid); await b.commit();
  },
};

/** Runs an action, shows the result, reloads and redraws. */
async function act(fn, ok) {
  try { await fn(); if (ok) say(ok); await load(); draw(); } catch (e) { say(heb(e)); }
}
window.closeDlg = () => $('#dlg').close();
// Event delegation instead of inline handlers, so the page can run under a strict
// Content-Security-Policy (no inline script at all). data-on="fn|arg1|arg2".
const callOn = (spec, extra) => {
  const [fn, ...args] = spec.split('|');
  const f = window[fn]; if (typeof f !== 'function') return;
  f(...args.map(a => a === 'true' ? true : a === 'false' ? false : a), ...extra);
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-on]'); if (el) { e.stopPropagation(); callOn(el.dataset.on, []); }
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-change]'); if (el) callOn(el.dataset.change, [el.value]);
});

// ---------------------------------------------------------------- UI pieces
const tg = (c, x) => `<span class="tag ${c}">${esc(x)}</span>`;
const sel = (id, arr, cur) => `<select id="${id}">${arr.map(([k, v]) => `<option value="${esc(k ?? '')}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
const card = (h, c = '') => `<div class="card ${c}">${h}</div>`;
const domOpts = list => list.map(d => [d.id, dn(d.id)]);

function tags(t) {
  let h = tg(t.urgency === 'critical' ? 'e' : t.urgency === 'urgent' ? 'w' : '', UR[t.urgency]);
  h += ' ' + (scheduled(t) ? tg('b', 'מתוכננת · ' + startLabel(t)) : tg(t.status === 'done' ? 'o' : t.status === 'pending_approval' ? 'w' : ['returned', 'rejected'].includes(t.status) ? 'e' : '', ST[t.status]));
  if (isOpen(t) && !scheduled(t)) {
    const s = sla(t), p = slaPct(t);
    h += ' ' + (s === 'breach' ? tg('e', t.deadline ? 'באיחור' : 'חריגה ' + p + '%') : s.startsWith('warn') ? tg('w', 'זמן טיפול ' + p + '%') : tg('o', 'תקין ' + p + '%'));
  }
  if (t.deadline && isOpen(t)) h += ' ' + tg(sla(t) === 'breach' ? 'e' : 'w', 'דד ליין: ' + dlLabel(t));
  return h;
}
function actions(t) {
  const b = (to, l, p) => `<button class="btn ${p ? 'p' : ''}" data-on="mv|${t.id}|${to}">${l}</button>`, s = t.status;
  let h = '';
  if (!isStaff() && t.assigneeId === S.me.id) {
    if (s === 'new' || s === 'returned') h += b('in_progress', 'התחלת טיפול', 1);
    if (s === 'in_progress') h += b(t.requiresApproval ? 'pending_approval' : 'done', t.requiresApproval ? 'שליחה לאישור' : 'סימון כהושלמה', 1);
  }
  if (isStaff()) {
    if (s === 'pending_approval') h += b('done', 'אישור', 1) + b('returned', 'החזרה לתיקון');
    if (OPEN.includes(s)) h += b('done', 'השלמה') + b('rejected', 'דחייה') + b('cancelled', 'ביטול');
  }
  return h;
}
const taskCard = t => card(`<div data-on="openTask|${t.id}" style="cursor:pointer"><b>${esc(t.title)}</b><p class="m">${esc(dn(t.domainId))} · ${t.assigneeId ? 'מבצע: ' + esc(un(t.assigneeId)) : 'ללא מבצע'}</p>${tags(t)}</div><div style="margin-top:8px">${actions(t)}</div>`);
const taskList = ts => `<div class="cards">${ts.map(taskCard).join('')}</div>`;

// The date field: empty = right away; a future date makes the task "planned".
function dateField(id, cur) {
  const t = today(), q = (v, l) => `<button type="button" class="fc ${((v || '') === (cur || '') || (!v && !cur)) ? 'on' : ''}" data-on="setDate|${id}|${v || ''}">${l}</button>`;
  return `<label>תאריך ביצוע</label><input type="date" id="${id}" min="${t}" value="${cur || ''}" data-change="setDate|${id}">
  <div class="dq">${q('', 'היום (מיידי)')}${q(addDays(t, 1), 'מחר')}${q(addDays(t, 7), 'בעוד שבוע')}</div>
  <p class="m" id="${id}_l">${cur && cur > t ? 'מתוכננת ל' + dowOf(cur) + ', ' + fmtDay(cur) : 'מיידי'}</p>`;
}
window.setDate = (id, v) => {
  const t = today(); if (v && v <= t) v = '';
  const el = $('#' + id); el.value = v;
  $('#' + id + '_l').textContent = v ? 'מתוכננת ל' + dowOf(v) + ', ' + fmtDay(v) : 'מיידי';
  el.parentElement.querySelectorAll('.dq .fc').forEach((b, i) => b.classList.toggle('on', [ '', addDays(t, 1), addDays(t, 7)][i] === v));
};
const dateVal = id => { const v = $('#' + id).value; return v && v > today() ? v : null; };
// optional start hour and (managers only) deadline
const timeField = (id, cur) => `<label>שעת התחלה (לא חובה)</label><input type="time" id="${id}" value="${cur || ''}">`;
const dlField = (id, cur) => `<label>דד ליין (לא חובה)</label><input type="datetime-local" id="${id}" min="${today()}T00:00" value="${cur || ''}">`;
const timeVal = id => { const v = $('#' + id).value; return /^\d{2}:\d{2}$/.test(v) ? v : null; };
const dlVal = id => { const v = $('#' + id).value.slice(0, 16); return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? v : null; };
function dlErr(sd, st, dl) {
  if (!dl) return null;
  const d = ilMs(dl.slice(0, 10), dl.slice(11, 16));
  if (d < Date.now()) return 'הדד ליין כבר עבר';
  if (d <= ilMs(sd || today(), st)) return 'הדד ליין חייב להיות אחרי מועד ההתחלה';
  return null;
}

function dialog(html) { const d = $('#dlg'); d.innerHTML = html + `<div style="margin-top:12px"><button class="btn" data-on="closeDlg">סגירה</button></div>`; d.showModal(); }
const closeDlg = () => $('#dlg').close();

// ---------------------------------------------------------------- screens
const NAV = () => [['home', 'מסך הבית'], ['tasks', 'משימות'], ['intake', 'תיבת קליטה'],
  ...(isStaff() ? [['soldiers', 'מצב החיילים']] : []), ...(isSuper() ? [['admin', 'ניהול']] : []), ['settings', 'הגדרות']];

function login(setup) {
  $('#v').innerHTML = `<div class="login"><div class="box"><img src="/logo_mpt.png" width="130" alt="מפא״ת">
  <h1>${setup ? 'הגדרה ראשונית' : 'מערכת שליטה, ניהול ובקרה'}</h1><p style="color:var(--gl);margin:0 0 14px">${setup ? 'יצירת מנהל-על ראשון. מופיע פעם אחת בלבד.' : 'מדור לוגיסטיקה'}</p>
  ${setup ? '<input id="n" placeholder="שם מלא" aria-label="שם מלא">' : ''}
  <input id="u" placeholder="שם משתמש" aria-label="שם משתמש" autocomplete="username" autocapitalize="none">
  <input id="p" type="password" placeholder="${setup ? 'סיסמה (10 תווים לפחות)' : 'סיסמה'}" aria-label="סיסמה" autocomplete="${setup ? 'new-password' : 'current-password'}">
  ${setup ? '<input id="p2" type="password" placeholder="אימות סיסמה" aria-label="אימות סיסמה" autocomplete="new-password">' : ''}
  <div class="err" id="e"></div><button class="btn p" id="go">${setup ? 'יצירה וכניסה' : 'כניסה'}</button>
  <p class="m" style="margin-top:16px">מערכת בלמ״ס בלבד</p><img src="/logo_mod.png" width="46" alt="משרד הביטחון"> <img src="/logo_idf.png" width="52" alt="צה״ל"></div></div>`;
  const go = async () => {
    const u = $('#u').value, p = $('#p').value; $('#e').textContent = '';
    if (setup) {
      const n = $('#n').value;
      const err = !n.trim() ? 'חסר שם' : !validUsername(u) ? 'שם משתמש: 3 עד 32 תווים, אותיות באנגלית, ספרות, נקודה או מקף' : p.length < 10 ? 'הסיסמה קצרה מ־10 תווים' : p !== $('#p2').value ? 'הסיסמאות לא זהות' : '';
      if (err) { $('#e').textContent = err; return; }
    }
    $('#go').disabled = true;
    try { if (setup) await R.bootstrap(u, $('#n').value, p); else await R.login(u, p); await load(); draw(); }
    catch (e) { $('#e').textContent = heb(e); $('#go').disabled = false; }
  };
  $('#go').onclick = go; $('#p').onkeydown = e => { if (e.key === 'Enter' && !setup) go(); };
}

function draw() {
  if (!S.me) return;
  const n = NAV().map(x => `<a class="${x[0] === S.view ? 'on' : ''}" data-on="go|${x[0]}">${x[1]}</a>`).join('');
  $('#v').innerHTML = `<div class="chips">${n}</div><div class="app"><aside class="side"><img src="/logo_mpt.png" alt="מפא״ת"><div class="t">מדור לוגיסטיקה</div>${n}<div class="ft"><img src="/logo_mod.png" alt=""><img src="/logo_idf.png" alt=""></div></aside>
  <div><div class="top"><span style="flex:1"></span><span>${esc(S.me.name)} · <span class="m">${ROLES[S.me.role]}</span></span><button class="btn" data-on="refresh">רענון</button><button class="btn" data-on="logout">יציאה</button></div><main id="main"></main></div></div>`;
  V[S.view]();
}
window.go = v => { S.view = v; S.adding = false; draw(); };
window.refresh = () => act(async () => { }, 'עודכן');
window.logout = async () => { await R.logout(); S.me = null; login(false); };

const kpi = (n, l, c, v) => `<div class="card kpi ${c}" data-on="go|${v}" style="cursor:pointer"><b>${n}</b><span class="m">${l}</span></div>`;
const V = {
  home() {
    const open = S.tasks.filter(t => isOpen(t) && !scheduled(t)), planned = S.tasks.filter(scheduled).sort((a, b) => startMs(a) - startMs(b));
    $('#main').innerHTML = `<h1>שלום, ${esc(S.me.name)}</h1><p class="m">${dowOf(today())}, ${fmtDay(today())}</p>
    <div class="g k">${kpi(open.length, 'משימות פתוחות', '', 'tasks')}${kpi(open.filter(t => ['urgent', 'critical'].includes(t.urgency)).length, 'דחופות', 'w', 'tasks')}
    ${kpi(open.filter(t => sla(t) === 'breach').length, 'חריגות זמן טיפול', 'e', 'tasks')}${kpi(planned.length, 'מתוכננות', 'b', 'tasks')}
    ${isStaff() ? kpi(S.tasks.filter(t => t.status === 'pending_approval').length, 'ממתינות לאישור', '', 'tasks') + kpi(S.intake.filter(i => i.status === 'new').length, 'בקשות בקליטה', '', 'intake') : ''}</div>
    <br><h2>${isStaff() ? 'משימות פתוחות' : 'המשימות הפתוחות שלי'}</h2>${open.length ? taskList(open.slice(0, 10)) : '<p class="m">אין משימות פתוחות.</p>'}
    ${planned.length ? '<h2 style="margin-top:16px">מתוכננות בקרוב</h2>' + taskList(planned.slice(0, 5)) : ''}`;
  },
  tasks() {
    const active = S.tasks.filter(t => isOpen(t) && !scheduled(t)), planned = S.tasks.filter(scheduled).sort((a, b) => startMs(a) - startMs(b)), closed = S.tasks.filter(t => !isOpen(t));
    const fc = (k, l) => `<button class="fc ${S.f === k ? 'on' : ''}" data-on="setF|${k}">${l}</button>`;
    let list;
    if (S.f === 'planned') {
      const g = {}; planned.forEach(t => (g[t.startDate] ||= []).push(t));
      list = planned.length ? Object.entries(g).map(([d, l]) => `<div class="dg">${dayLabel(d)} · ${dowOf(d)}</div>` + taskList(l)).join('') : '<p class="m">אין משימות מתוכננות. אפשר לקבוע תאריך עתידי כשיוצרים משימה.</p>';
    } else {
      const l = S.f === 'active' ? active : S.f === 'closed' ? closed : S.tasks;
      list = l.length ? taskList(l) : '<p class="m">אין משימות להצגה.</p>';
    }
    const doms = myDoms();
    const form = !isStaff() ? '' : S.adding ? card(`<h2>משימה חדשה</h2><label>כותרת</label><input id="nt"><label>פירוט (לא חובה)</label><textarea id="ndesc" rows="2"></textarea>
      <div class="g c2"><div><label>תחום</label>${sel('nd', domOpts(doms), doms[0]?.id)}</div><div><label>דחיפות</label>${sel('nu', Object.entries(UR), 'normal')}</div>
      <div><label>מבצע</label><span id="naw">${sel('na', [['', 'ללא'], ...assignable(doms[0]).map(u => [u.id, u.name])], '')}</span></div><div>${dateField('ndate', null)}</div><div>${timeField('ntime', null)}</div><div>${dlField('ndl', null)}</div></div>
      <label><input type="checkbox" id="nr" style="width:auto"> נדרש אישור מנהל לסגירה</label><button class="btn p" data-on="newTask">יצירת משימה</button> <button class="btn" data-on="S_adding|false">ביטול</button>`)
      : `<button class="btn p" data-on="S_adding|true">+ משימה חדשה</button>`;
    $('#main').innerHTML = `<h1>משימות</h1>${form}<div class="fcs">${fc('active', 'פעילות · ' + active.length)}${fc('planned', 'מתוכננות · ' + planned.length)}${fc('closed', 'סגורות · ' + closed.length)}${fc('all', 'הכל · ' + S.tasks.length)}</div>${list}`;
    const nd = $('#nd'); if (nd) nd.onchange = () => { $('#naw').innerHTML = sel('na', [['', 'ללא'], ...assignable(dom(nd.value)).map(u => [u.id, u.name])], ''); };
  },
  intake() {
    const doms = myDoms().length ? myDoms() : S.doms.filter(d => !d.hidden);
    const st = { new: ['w', 'חדשה'], approved: ['o', 'אושרה'], rejected: ['e', 'נדחתה'] };
    $('#main').innerHTML = `<h1>תיבת קליטה</h1>${card(`<h2>בקשה חדשה</h2><label>כותרת</label><input id="it"><label>פירוט</label><textarea id="idt" rows="2"></textarea>
      <div class="g c2"><div><label>מקור הבקשה</label><input id="is" placeholder="למשל: טלפון מאגף ב׳"></div><div><label>תחום</label>${sel('ido', domOpts(doms), doms[0]?.id)}</div></div><button class="btn p" data-on="newIntake">שליחה</button>`)}
      ${isStaff() ? '<h2 style="margin-top:16px">בקשות</h2>' + (S.intake.length ? '' : '<p class="m">אין בקשות.</p>') + S.intake.map(r => card(`<b>${esc(r.title)}</b><p class="m">${esc([dn(r.domainId), r.source, fmtTime(r.created)].filter(Boolean).join(' · '))}</p>
      ${r.details ? `<p>${esc(r.details)}</p>` : ''}${tg(...(st[r.status] || ['', r.status]))}${r.decisionNote ? `<p class="m">נימוק: ${esc(r.decisionNote)}</p>` : ''}
      ${r.status === 'new' ? `<div style="margin-top:8px"><button class="btn p" data-on="apDlg|${r.id}">אישור והפיכה למשימה</button><button class="btn" data-on="rj|${r.id}">דחייה</button></div>` : ''}`)).join('') : ''}`;
  },
  soldiers() {
    const scope = new Set(myDoms().map(d => d.id));
    const ps = S.users.filter(u => u.role === 'soldier' && u.active && (isSuper() || u.domainIds.some(d => scope.has(d)))).map(u => {
      const ts = S.tasks.filter(t => t.assigneeId === u.id && !['cancelled', 'rejected'].includes(t.status)), now = ts.filter(t => !scheduled(t));
      return { u, done: now.filter(t => t.status === 'done').length, total: now.length, planned: ts.filter(scheduled).length };
    });
    const st = p => p.total && p.done >= p.total ? 'g' : p.done === 0 ? 'r' : 'a', c = k => ps.filter(p => st(p) === k).length;
    const fc = (k, l) => `<button class="fc ${S.sf === k ? 'on' : ''}" data-on="setSF|${k}">${l}</button>`;
    const sh = ps.filter(p => S.sf === 'all' || st(p) === S.sf);
    $('#main').innerHTML = `<h1>מצב החיילים</h1><p class="m">ירוק: הושלם הכל · צהוב: בתהליך · אדום: לא הושלם. משימות מתוכננות לא נספרות עד התאריך שלהן.</p>
    <div class="fcs">${fc('all', 'הכל · ' + ps.length)}${fc('g', 'הושלם · ' + c('g'))}${fc('a', 'בתהליך · ' + c('a'))}${fc('r', 'לא הושלם · ' + c('r'))}</div>
    <div class="hg">${sh.map(p => `<div class="hx ${st(p)}" data-on="solDlg|${p.u.id}" style="cursor:pointer"><div class="in"><b>${esc(p.u.name)}</b><span>${p.done}/${p.total}</span>${p.planned ? `<span style="color:#7FA7D9;font-size:10px">+${p.planned} מתוכננות</span>` : ''}</div></div>`).join('')}</div>`;
  },
  admin() {
    const fc = (k, l) => `<button class="fc ${S.sub === k ? 'on' : ''}" data-on="setSub|${k}">${l}</button>`;
    const all = [...S.doms].sort((a, b) => dn(a.id).localeCompare(dn(b.id), 'he')), vis = all.filter(d => !d.hidden);
    let h = '';
    if (S.sub === 'users') {
      h = card(`<h2>משתמש חדש</h2><div class="g c2"><div><label>שם מלא</label><input id="xn"></div><div><label>שם משתמש (אותיות באנגלית וספרות)</label><input id="xu" autocapitalize="none"></div>
        <div><label>סיסמה ראשונית (10 תווים לפחות)</label><input id="xp" type="password" autocomplete="new-password"></div><div><label>תפקיד</label>${sel('xr', Object.entries(ROLES), 'soldier')}</div>
        <div><label>תחום</label>${sel('xd', [['', 'ללא'], ...domOpts(vis)], vis[0]?.id)}</div></div><button class="btn p" data-on="newUser">יצירה</button>`)
        + S.users.map(u => card(`<b>${esc(u.name)}${u.active ? '' : ' (מושבת)'}</b><p class="m">${esc(u.username)} · ${ROLES[u.role]}${u.domainIds.length ? ' · ' + esc(u.domainIds.map(dn).join(', ')) : ''}</p>
        ${u.id !== S.me.id ? `<button class="btn" data-on="userDlg|${u.id}">עריכה</button>${u.active ? `<button class="btn" data-on="repDlg|${u.id}">החלפת חשבון</button>` : ''}<button class="btn" data-on="tgl|${u.id}">${u.active ? 'השבתה' : 'הפעלה'}</button>` : ''}`)).join('');
    } else if (S.sub === 'domains') {
      h = card(`<h2>תחום חדש</h2><label>שם התחום</label><input id="dn"><label>מתחת לתחום</label>${sel('dp', [['', 'ללא (תחום ראשי)'], ...domOpts(vis.filter(d => d.path.length < 4))], '')}<button class="btn p" data-on="newDom">הוספה</button>`)
        + all.map(d => `<div style="margin-inline-start:${(d.path.length - 1) * 18}px">${card(`<b>${esc(d.name)}${d.hidden ? ' (מוסתר)' : ''}</b><p class="m">רמה ${d.path.length}</p>
        <button class="btn" data-on="renDom|${d.id}">שינוי שם</button><button class="btn" data-on="hideDom|${d.id}">${d.hidden ? 'הצגה' : 'הסתרה'}</button>`)}</div>`).join('');
    } else h = '<div id="aud"><p class="m">טוען...</p></div>';
    $('#main').innerHTML = `<h1>ניהול</h1><div class="fcs">${fc('users', 'משתמשים')}${fc('domains', 'תחומים')}${fc('audit', 'יומן פעילות')}</div>${h}`;
    if (S.sub === 'audit') loadAudit();
  },
  settings() {
    $('#main').innerHTML = `<h1>הגדרות</h1>${card(`<p>שם: ${esc(S.me.name)}</p><p>משתמש: ${esc(S.me.username)}</p><p>תפקיד: ${ROLES[S.me.role]}</p><p>תחומים: ${esc(S.me.domainIds.map(dn).join(', '))}</p>`)}
    ${card(`<h2>החלפת סיסמה</h2><label>סיסמה נוכחית</label><input id="po" type="password" autocomplete="current-password"><label>סיסמה חדשה (10 תווים לפחות)</label><input id="pn" type="password" autocomplete="new-password"><label>אימות</label><input id="pn2" type="password" autocomplete="new-password"><button class="btn p" data-on="chPw">החלפה</button>`)}
    ${card(`<h2>התקנה באייפון</h2><p class="m">בספארי: כפתור השיתוף, ואז "הוספה למסך הבית". באנדרואיד מומלץ להשתמש באפליקציה.</p><p class="m">באתר אין התראות כשהוא סגור. משימות חדשות מופיעות כשנכנסים.</p>`)}
    <p class="m">מערכת בלמ״ס בלבד</p>`;
  },
};

async function loadAudit() {
  try {
    const l = (await getDocs(query(collection(db, 'audit'), orderBy('ts', 'desc'), limit(300)))).docs.map(d => ({ ...d.data(), ts: ms(d.data().ts) }));
    $('#aud').innerHTML = `<p class="m">יומן שלא ניתן לשינוי או למחיקה. 300 הרשומות האחרונות.</p>` + card(`<div class="sc"><table><tr><th>זמן</th><th>משתמש</th><th>פעולה</th><th>פריט</th></tr>${l.map(r => `<tr><td>${fmtTime(r.ts)}</td><td>${esc(un(r.uid) || String(r.uid).slice(0, 6))}</td><td>${esc(ACT[r.action] || r.action)}</td><td>${esc(r.entity)} ${esc(String(r.entityId).slice(0, 6))}</td></tr>`).join('')}</table></div>`);
  } catch (e) { $('#aud').innerHTML = `<p class="err">${esc(heb(e))}</p>`; }
}

// ---------------------------------------------------------------- handlers
Object.assign(window, {
  setF: k => { S.f = k; V.tasks(); }, setSF: k => { S.sf = k; V.soldiers(); }, setSub: k => { S.sub = k; V.admin(); },
  S_adding: v => { S.adding = v; V.tasks(); },
  mv(id, to) {
    const t = S.tasks.find(x => x.id === id);
    if (NEED_NOTE.includes(to)) {
      dialog(`<h2>נימוק (חובה)</h2><textarea id="note" rows="3"></textarea><button class="btn p" data-on="mvNote|${id}|${to}">אישור</button>`);
    } else act(() => R.move(t, to, ''), 'הסטטוס עודכן');
  },
  mvNote(id, to) {
    const n = $('#note').value.trim(); if (!n) return say('נדרש נימוק');
    closeDlg(); act(() => R.move(S.tasks.find(x => x.id === id), to, n), 'הסטטוס עודכן');
  },
  newTask() {
    const d = dom($('#nd')?.value), title = $('#nt').value;
    if (!title.trim() || !d) return say('חסרים כותרת או תחום');
    const sd = dateVal('ndate'), st = timeVal('ntime'), dl = dlVal('ndl'), e = dlErr(sd, st, dl);
    if (e) return say(e);
    act(async () => {
      await R.createTask({ title, description: $('#ndesc').value, domain: d, urgency: $('#nu').value, assigneeId: $('#na').value || null, requiresApproval: $('#nr').checked, startDate: sd, startTime: st, deadline: dl });
      S.adding = false;
    }, sd ? 'המשימה תוכננה ל־' + fmtDay(sd) + (st ? ' ' + st : '') : 'המשימה נוצרה');
  },
  async openTask(id) {
    const t = S.tasks.find(x => x.id === id), can = isStaff() && isOpen(t);
    const line = (k, v) => v ? `<p><span class="m">${k}:</span> ${esc(v)}</p>` : '';
    dialog(`<h2>${esc(t.title)}</h2>${tags(t)}${t.description ? `<p>${esc(t.description)}</p>` : ''}
      ${line('תחום', dn(t.domainId))}${line('תאריך ביצוע', t.startDate ? startLabel(t) + ' · ' + dowOf(t.startDate) : 'מיידי')}${line('דד ליין', dlLabel(t))}${line('מבצע', un(t.assigneeId) || 'ללא')}
      ${line('נוצרה', fmtTime(t.created) + (un(t.creatorId) ? ' · ' + un(t.creatorId) : ''))}${line('עודכנה', fmtTime(t.updated))}${line('נדרש אישור מנהל', t.requiresApproval ? 'כן' : '')}${line('נימוק אחרון', t.note)}
      ${can ? `<hr style="border-color:var(--line)"><h2>עריכה</h2>${dateField('edate', t.startDate)}${timeField('etime', t.startTime)}${dlField('edl', t.deadline)}<label>דחיפות</label>${sel('eu', Object.entries(UR), t.urgency)}
      <label>מבצע</label>${sel('ea', [['', 'ללא'], ...assignable(dom(t.domainId)).map(u => [u.id, u.name])], t.assigneeId || '')}<button class="btn p" data-on="saveTask|${t.id}">שמירת שינויים</button>` : ''}
      <div id="hist"></div>`);
    if (isStaff()) {
      try {
        const h = (await getDocs(query(collection(db, 'audit'), where('entity', '==', 'task'), where('entityId', '==', id)))).docs.map(d => ({ ...d.data(), ts: ms(d.data().ts) })).sort((a, b) => a.ts - b.ts);
        if (h.length) $('#hist').innerHTML = '<hr style="border-color:var(--line)"><h2>היסטוריה</h2>' + h.map(r => `<div class="hist">${fmtTime(r.ts)} · ${esc(un(r.uid) || '?')} · ${esc(ACT[r.action] || r.action)}</div>`).join('');
      } catch (e) { }
    }
  },
  saveTask(id) {
    const t = S.tasks.find(x => x.id === id), ch = {}, st = timeVal('etime'), dl = dlVal('edl'), a = $('#ea').value || null, u = $('#eu').value;
    const d = dateVal('edate') || (st ? today() : null), e = dlErr(d, st, dl);
    if (e) return say(e);
    if (d !== t.startDate) ch.startDate = d;
    if (st !== t.startTime) ch.startTime = st;
    if (dl !== t.deadline) ch.deadline = dl;
    if (a !== t.assigneeId) ch.assigneeId = a;
    if (u !== t.urgency) ch.urgency = u;
    closeDlg(); if (Object.keys(ch).length) act(() => R.editTask(t, ch), 'המשימה עודכנה');
  },
  newIntake() {
    const d = dom($('#ido').value), title = $('#it').value;
    if (!title.trim() || !d) return say('חסרים כותרת או תחום');
    act(() => R.createIntake({ title, details: $('#idt').value, source: $('#is').value, domain: d }), 'הבקשה נשלחה');
  },
  apDlg(id) {
    const r = S.intake.find(x => x.id === id), d = dom(r.domainId);
    dialog(`<h2>הפיכה למשימה</h2><b>${esc(r.title)}</b><label>דחיפות</label>${sel('au', Object.entries(UR), 'normal')}<label>מבצע</label>${sel('aa', [['', 'ללא'], ...assignable(d).map(u => [u.id, u.name])], '')}${dateField('adate', null)}${timeField('atime', null)}${dlField('adl', null)}<button class="btn p" data-on="apGo|${id}">אישור</button>`);
  },
  apGo(id) {
    const r = S.intake.find(x => x.id === id), d = dom(r.domainId), u = $('#au').value, a = $('#aa').value || null, sd = dateVal('adate');
    const st = timeVal('atime'), dl = dlVal('adl'), e = dlErr(sd, st, dl);
    if (e) return say(e);
    closeDlg(); if (d) act(() => R.approve(r, d, u, a, sd, st, dl), 'נוצרה משימה');
  },
  rj(id) { dialog(`<h2>נימוק דחייה (חובה)</h2><textarea id="rn" rows="3"></textarea><button class="btn p" data-on="rjGo|${id}">דחייה</button>`); },
  rjGo(id) { const n = $('#rn').value.trim(); if (!n) return say('נדרש נימוק'); closeDlg(); act(() => R.reject(S.intake.find(x => x.id === id), n), 'הבקשה נדחתה'); },
  solDlg(uid) {
    const u = S.users.find(x => x.id === uid), l = S.tasks.filter(t => t.assigneeId === uid);
    dialog(`<h2>${esc(u.name)}</h2>${l.length ? l.map(t => `<p><b>${esc(t.title)}</b><br>${tags(t)}</p>`).join('') : '<p class="m">אין משימות.</p>'}`);
  },
  newUser() {
    const n = $('#xn').value, u = $('#xu').value, p = $('#xp').value;
    if (!n.trim()) return say('חסר שם');
    if (!validUsername(u)) return say('שם משתמש: 3 עד 32 תווים, אותיות באנגלית, ספרות, נקודה או מקף');
    if (p.length < 10) return say('הסיסמה קצרה מ־10 תווים');
    if (S.users.some(x => x.username === u.trim().toLowerCase())) return say('שם המשתמש כבר קיים');
    act(() => R.createUser(u, n, p, $('#xr').value, $('#xd').value ? [$('#xd').value] : []), 'המשתמש נוצר');
  },
  repDlg(id) {
    const u = S.users.find(x => x.id === id), n = S.tasks.filter(t => t.assigneeId === id && isOpen(t)).length;
    dialog(`<h2>החלפת חשבון: ${esc(u.name)}</h2><p class="m">למי ששכח סיסמה. נפתח חשבון חדש עם אותו שם, תפקיד ותחומים, ${n} משימות פתוחות עוברות אליו, והחשבון הישן מושבת. שום דבר לא נמחק.</p>
      <label>שם משתמש חדש</label><input id="rpu" value="${esc(u.username + '2')}" autocapitalize="none"><label>סיסמה זמנית (10 תווים לפחות)</label><input id="rpp" type="password" autocomplete="new-password">
      <p class="m">אחרי הכניסה הראשונה, החייל מחליף את הסיסמה במסך ההגדרות.</p><button class="btn p" data-on="repGo|${id}">החלפה</button>`);
  },
  repGo(id) {
    const u = S.users.find(x => x.id === id), nu = $('#rpu').value, np = $('#rpp').value;
    if (!validUsername(nu)) return say('שם משתמש: 3 עד 32 תווים, אותיות באנגלית, ספרות, נקודה או מקף');
    if (S.users.some(x => x.username === nu.trim().toLowerCase())) return say('שם המשתמש כבר קיים');
    if (np.length < 10) return say('הסיסמה קצרה מ־10 תווים');
    closeDlg(); act(() => R.replaceAccount(u, nu, np), 'החשבון הוחלף. שם המשתמש החדש: ' + nu.trim().toLowerCase());
  },
  tgl(id) { const u = S.users.find(x => x.id === id); act(() => R.updateUser(u, { active: !u.active }), u.active ? 'המשתמש הושבת' : 'המשתמש הופעל'); },
  userDlg(id) {
    const u = S.users.find(x => x.id === id), vis = S.doms.filter(d => !d.hidden);
    dialog(`<h2>עריכת ${esc(u.name)}</h2><label>שם</label><input id="en" value="${esc(u.name)}"><label>תפקיד</label>${sel('er', Object.entries(ROLES), u.role)}
      <label>תחום</label>${sel('ed', [['', 'ללא'], ...domOpts(vis)], u.domainIds[0] || '')}<p class="m">איפוס סיסמה למשתמש אחר אינו אפשרי. המשתמש מחליף סיסמה בעצמו בהגדרות.</p><button class="btn p" data-on="userGo|${id}">שמירה</button>`);
  },
  userGo(id) {
    const u = S.users.find(x => x.id === id), d = $('#ed').value;
    const ch = { name: $('#en').value.trim(), role: $('#er').value, domainIds: d ? [d] : [] };
    closeDlg(); act(() => R.updateUser(u, ch), 'המשתמש עודכן');
  },
  newDom() { const n = $('#dn').value; if (!n.trim()) return say('חסר שם'); act(() => R.createDomain(n, dom($('#dp').value) || null), 'התחום נוסף'); },
  renDom(id) { const d = dom(id); dialog(`<h2>שינוי שם</h2><input id="rnm" value="${esc(d.name)}"><button class="btn p" data-on="renGo|${id}">שמירה</button>`); },
  renGo(id) { const n = $('#rnm').value.trim(); closeDlg(); if (n) act(() => R.updateDomain(dom(id), { name: n }), 'השם עודכן'); },
  hideDom(id) { const d = dom(id); act(() => R.updateDomain(d, { hidden: !d.hidden })); },
  chPw() {
    const o = $('#po').value, n = $('#pn').value;
    if (n.length < 10) return say('הסיסמה קצרה מ־10 תווים');
    if (n !== $('#pn2').value) return say('הסיסמאות לא זהות');
    act(() => R.changePassword(o, n), 'הסיסמה הוחלפה');
  },
});

// ---------------------------------------------------------------- start
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { });
let started = false;
onAuthStateChanged(auth, async () => {
  if (started) return; started = true;
  try {
    await load();
    if (S.me && S.me.active) return draw();
    if (auth.currentUser) await signOut(auth);
    const setup = !(await getDoc(doc(db, 'meta', 'setup'))).exists();
    login(setup);
  } catch (e) { login(false); }
});
