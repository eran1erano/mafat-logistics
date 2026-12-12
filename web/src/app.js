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
import { zipSync, strToU8 } from 'fflate';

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
  'task.file': 'צירוף תמונה', 'user.photo': 'תמונת פרופיל', 'user.delete': 'מחיקת משתמש', 'vehicle.create': 'הוספת רכב', 'vehicle.update': 'עדכון רכב',
  'task.work': 'עדכון שלבים / ציוד', 'template.create': 'שמירת תבנית', 'recurring.create': 'כלל חוזר חדש', 'recurring.update': 'עדכון כלל חוזר', 'recurring.generate': 'פתיחת משימות חוזרות', 'vehicle.log': 'רישום ביומן רכב',
};
const FUEL = { ok: 'מעל חצי מיכל', refueled: 'תודלק', low: 'חסר דלק' };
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
    startDate: x.startDate || null, startTime: x.startTime || null, deadline: x.deadline || null, note: x.note || '',
    vehicleId: x.vehicleId || null, fuel: x.fuel || null, staffTask: !!x.staffTask, fuelFor: x.fuelFor || null, p: [x.p0, x.p1, x.p2, x.p3],
    checklist: x.checklist || [], items: x.items || [], loan: x.loan || null, recurringId: x.recurringId || null, created: ms(x.created), updated: ms(x.updated), intakeId: x.intakeId || null,
  };
};
const isOpen = t => OPEN.includes(t.status);
const outstanding = t => (t.items || []).filter(i => i.kind === 'loan' && !i.returned);
const nowStr = () => today() + 'T' + new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
const fmtStamp = s => s ? fmtDay(s.slice(0, 10)) + ' ' + s.slice(11, 16) : '';
const DOWS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const LOGT = { km: "קילומטראז'", service: 'טיפול', note: 'הערה' };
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
const S = { me: null, doms: [], users: [], tasks: [], intake: [], vehicles: [], templates: [], recurring: [], km: {}, items: [], ef: 'out', view: 'home', f: 'active', sf: 'all', sr: 'all', stf: 'toMe', sub: 'users', adding: false, rf: {} };
const dom = id => S.doms.find(d => d.id === id);
const dn = id => { const d = dom(id); return d ? d.path.map(p => dom(p)?.name).filter(Boolean).join(' › ') : ''; };
const un = id => { if (!id) return ''; if (id === S.me?.id) return S.me.name; const u = S.users.find(u => u.id === id); return u ? u.name + (u.deleted ? ' (נמחק)' : '') : ''; };
const veh = id => S.vehicles.find(v => v.id === id);
const vLabel = v => v ? v.name + ' · ' + v.plate : '';
const people = () => S.users.filter(u => !u.deleted);
const staffPeople = () => people().filter(u => u.active && ['superadmin', 'domain_manager'].includes(u.role));
// a vehicle domain: it or a parent has "רכב" in its name
const isVehDom = id => !!dom(id)?.path.some(p => (dom(p)?.name || '').includes('רכב'));
const rootName = id => dom(dom(id)?.path[0])?.name || 'ללא תחום';
const canManage = t => t.staffTask ? (isSuper() || t.creatorId === S.me.id) : isStaff();
const kind = t => t.staffTask ? 'משימת סגל' : t.fuelFor ? 'השלמת דלק (אוטומטית)' : t.vehicleId ? 'משימת רכב' : 'משימה';
const isSuper = () => S.me?.role === 'superadmin';
const isStaff = () => ['superadmin', 'domain_manager'].includes(S.me?.role);
const myDoms = () => S.doms.filter(d => !d.hidden && (isSuper() || d.path.some(p => S.me.domainIds.includes(p)))).sort((a, b) => dn(a.id).localeCompare(dn(b.id), 'he'));
const assignable = d => !d ? [] : S.users.filter(u => u.active && (isSuper() || u.domainIds.some(x => d.path.includes(x))));

async function loadMe() {
  const u = auth.currentUser; if (!u) return null;
  const d = await getDoc(doc(db, 'users', u.uid));
  if (!d.exists()) return null;
  const x = d.data();
  return { id: d.id, username: x.username, name: x.name, role: x.role, active: !!x.active, domainIds: x.domainIds || [], photo: x.photo || null };
}
async function load() {
  S.me = await loadMe(); if (!S.me) return;
  S.doms = (await getDocs(collection(db, 'domains'))).docs.map(d => ({ id: d.id, ...d.data(), path: d.data().path || [d.id] }));
  S.users = isStaff() ? (await getDocs(collection(db, 'users'))).docs.map(d => ({ id: d.id, ...d.data(), domainIds: d.data().domainIds || [] })).sort((a, b) => a.name.localeCompare(b.name, 'he')) : [];
  const c = collection(db, 'tasks');
  let docs;
  if (isSuper()) docs = (await getDocs(c)).docs;
  else if (isStaff()) docs = [...await scoped(c), ...(await getDocs(query(c, where('assigneeId', '==', S.me.id)))).docs,
    ...(await getDocs(query(c, where('creatorId', '==', S.me.id), where('staffTask', '==', true)))).docs];
  else docs = (await getDocs(query(c, where('assigneeId', '==', S.me.id)))).docs;
  S.tasks = uniq(docs).map(task).sort((a, b) => b.created - a.created);
  const ci = collection(db, 'intake');
  S.intake = !isStaff() ? [] : uniq(isSuper() ? (await getDocs(ci)).docs : await scoped(ci))
    .map(d => ({ id: d.id, ...d.data(), created: ms(d.data().created) })).sort((a, b) => b.created - a.created);
  try { S.vehicles = (await getDocs(collection(db, 'vehicles'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name, 'he')); } catch (e) { S.vehicles = []; }
  if (isStaff()) {
    try { S.templates = (await getDocs(collection(db, 'templates'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name, 'he')); } catch (e) { S.templates = []; }
    try { S.recurring = uniq(isSuper() ? (await getDocs(collection(db, 'recurring'))).docs : await scoped(collection(db, 'recurring'))).map(d => ({ id: d.id, ...d.data() })); } catch (e) { S.recurring = []; }
    S.km = {};
    for (const v of S.vehicles.filter(v => v.active !== false)) {
      try { const l = (await getDocs(query(collection(db, 'vehicles', v.id, 'log'), where('type', '==', 'km')))).docs.map(d => d.data()).sort((a, b) => ms(b.created) - ms(a.created)); if (l[0]) S.km[v.id] = l[0].km; } catch (e) { }
    }
    // recurring tasks for the coming week, opened by the first manager who opens the app that day
    if (S.genOn !== today()) {
      S.genOn = today();
      let made = 0; try { made = await R.generate(); } catch (e) { }
      if (made) return load();
    }
  }
}
const recDue = (r, d) => r.freq === 'daily' ? true : r.freq === 'weekly' ? (r.days || []).includes(new Date(d + 'T12:00:00Z').getUTCDay()) : (r.days || []).includes(+d.slice(8, 10));
const recLabel = r => (r.freq === 'daily' ? 'כל יום' : r.freq === 'weekly' ? 'כל שבוע: ' + [...(r.days || [])].sort().map(i => DOWS[i]).join(', ') : 'כל חודש ב־' + [...(r.days || [])].sort((a, b) => a - b).join(', ')) + (r.startTime ? ' · ' + r.startTime : '');
function vehicleAlerts() {
  const lim = addDays(today(), 30), t = today();
  return S.vehicles.filter(v => v.active !== false).flatMap(v => [
    v.testExpiry && v.testExpiry <= lim ? vLabel(v) + ': טסט ' + (v.testExpiry < t ? 'פג ב־' : 'עד ') + fmtDay(v.testExpiry) : null,
    v.insuranceExpiry && v.insuranceExpiry <= lim ? vLabel(v) + ': ביטוח ' + (v.insuranceExpiry < t ? 'פג ב־' : 'עד ') + fmtDay(v.insuranceExpiry) : null,
    v.serviceKm && S.km[v.id] >= v.serviceKm - 500 ? vLabel(v) + ': טיפול ב־' + v.serviceKm + ' ק"מ (כעת ' + S.km[v.id] + ')' : null,
  ].filter(Boolean));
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
    const b = b0 || writeBatch(db), r = f.id ? doc(db, 'tasks', f.id) : doc(collection(db, 'tasks'));
    const sd = f.startDate || (f.startTime ? today() : null);
    const a = audit(b, 'task.create', 'task', r.id, null, { title: f.title, domain_id: f.domain.id, urgency: f.urgency, assignee_id: f.assigneeId, date: sd, time: f.startTime || null, deadline: f.deadline || null });
    b.set(r, {
      title: f.title.trim(), description: (f.description || '').trim(), domainId: f.domain.id, urgency: f.urgency, status: 'new',
      requiresApproval: !!f.requiresApproval, creatorId: auth.currentUser.uid, assigneeId: f.assigneeId || null,
      startDate: sd, startTime: f.startTime || null, deadline: f.deadline || null,
      vehicleId: f.vehicleId || null, staffTask: !!f.staffTask, note: '',
      checklist: f.checklist || [], items: f.items || [], loan: f.loan || null, recurringId: f.recurringId || null, intakeId: f.intakeId || null, created: serverTimestamp(), updated: serverTimestamp(),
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
  async approve(i, d, urgency, assigneeId, startDate, startTime, deadline, vehicleId) {
    const b = writeBatch(db);
    const tid = await R.createTask({ title: i.title, description: i.details, domain: d, urgency, assigneeId, startDate, startTime, deadline, vehicleId, intakeId: i.id }, b);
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
  // checklist ticks, equipment, loan record and returns — by the assignee or a manager
  async saveWork(t, ch, what) {
    const b = writeBatch(db), a = audit(b, 'task.work', 'task', t.id, null, { what });
    b.update(doc(db, 'tasks', t.id), { checklist: ch.checklist ?? t.checklist, items: ch.items ?? t.items, loan: ch.loan === undefined ? t.loan : ch.loan, updated: serverTimestamp(), lastAudit: a });
    await b.commit();
  },
  async saveTemplate(f) {
    const b = writeBatch(db), r = doc(collection(db, 'templates')), a = audit(b, 'template.create', 'template', r.id, null, { name: f.name });
    b.set(r, { ...f, items: f.items.map(i => ({ name: i.name, qty: i.qty, kind: i.kind, returned: false, returnedAt: null, returnedBy: null })), createdBy: auth.currentUser.uid, lastAudit: a });
    await b.commit();
  },
  async saveRecurring(r, f, d) {
    const b = writeBatch(db), ref = r ? doc(db, 'recurring', r.id) : doc(collection(db, 'recurring'));
    const a = audit(b, r ? 'recurring.update' : 'recurring.create', 'recurring', ref.id, null, { title: f.title, freq: f.freq, active: f.active });
    b.set(ref, { createdBy: r?.createdBy || auth.currentUser.uid, lastGen: r?.lastGen || null, ...f, domainId: d.id, lastAudit: a, ...pathFields(d) });
    await b.commit();
  },
  // opens the tasks of every active rule for the coming week; fixed ids (rule + date) prevent duplicates
  async generate() {
    const t0 = today(), until = addDays(t0, 6), have = new Set(S.tasks.map(t => t.id));
    let made = 0;
    for (const r of S.recurring.filter(r => r.active)) {
      let day = r.lastGen && r.lastGen >= t0 ? addDays(r.lastGen, 1) : t0;
      const d = dom(r.domainId); if (!d || day > until) continue;
      const b = writeBatch(db);
      for (; day <= until; day = addDays(day, 1)) {
        const id = 'rec_' + r.id + '_' + day;
        if (!recDue(r, day) || have.has(id)) continue;
        await R.createTask({ id, title: r.title, description: r.description, domain: d, urgency: r.urgency, assigneeId: r.assigneeId, requiresApproval: r.requiresApproval,
          startDate: day, startTime: r.startTime, vehicleId: r.vehicleId, checklist: (r.checklist || []).map(c => ({ t: c.t, done: false })), recurringId: r.id }, b);
        made++;
      }
      const a = audit(b, 'recurring.generate', 'recurring', r.id, r.lastGen, until);
      b.update(doc(db, 'recurring', r.id), { lastGen: until, lastAudit: a });
      try { await b.commit(); } catch (e) { }
    }
    return made;
  },
  async vehicleLog(v) { return (await getDocs(collection(db, 'vehicles', v.id, 'log'))).docs.map(d => ({ id: d.id, ...d.data(), created: ms(d.data().created) })).sort((a, b) => b.created - a.created); },
  addLogTo(b, vid, type, km, note, taskId) {
    const r = doc(collection(db, 'vehicles', vid, 'log')), a = audit(b, 'vehicle.log', 'vehicle', vid, null, { type, km, note });
    b.set(r, { type, km: km ?? null, date: today(), note: (note || '').slice(0, 500), by: auth.currentUser.uid, created: serverTimestamp(), taskId: taskId || null, lastAudit: a });
  },
  async addLog(v, type, km, note) { const b = writeBatch(db); R.addLogTo(b, v.id, type, km, note, null); await b.commit(); },
  async saveVehicle(v, f) {
    const b = writeBatch(db), r = v ? doc(db, 'vehicles', v.id) : doc(collection(db, 'vehicles'));
    const a = audit(b, v ? 'vehicle.update' : 'vehicle.create', 'vehicle', r.id, v ? { name: v.name, plate: v.plate, active: v.active } : null, f);
    b.set(r, { ...f, lastAudit: a });
    await b.commit();
  },
  async files(t) { return (await getDocs(collection(db, 'tasks', t.id, 'files'))).docs.map(d => ({ id: d.id, ...d.data(), created: ms(d.data().created) })).sort((a, b) => a.created - b.created); },
  // a compressed photo on a task, with the uploader's "unclassified" declaration
  async addFile(t, name, data) {
    const b = writeBatch(db), r = doc(collection(db, 'tasks', t.id, 'files'));
    const a = audit(b, 'task.file', 'task', t.id, null, { file: name, declared_unclassified: true });
    b.set(r, { name: name.slice(0, 200), mime: 'image/jpeg', data, by: auth.currentUser.uid, created: serverTimestamp(), declared: true, lastAudit: a });
    await b.commit();
  },
  async setPhoto(uid, data) {
    const b = writeBatch(db), a = audit(b, 'user.photo', 'user', uid, null, { photo: data ? 'set' : 'removed', declared_unclassified: true });
    b.update(doc(db, 'users', uid), { photo: data, lastAudit: a });
    await b.commit();
  },
  // removed from the app for good; open tasks left without an assignee; history stays
  async deleteUser(u) {
    const b = writeBatch(db);
    for (const t of S.tasks.filter(t => t.assigneeId === u.id && isOpen(t)).slice(0, 400)) {
      const a = audit(b, 'task.update', 'task', t.id, { assignee_id: u.id }, { assignee_id: null, reason: 'user deleted' });
      b.update(doc(db, 'tasks', t.id), { assigneeId: null, updated: serverTimestamp(), lastAudit: a });
    }
    const a = audit(b, 'user.delete', 'user', u.id, { name: u.name, role: u.role }, { deleted: true });
    b.update(doc(db, 'users', u.id), { active: false, deleted: true, lastAudit: a });
    await b.commit();
  },
  // end of a vehicle task: fuel report; "low" opens a refuel task for tomorrow in the same batch
  async finishVehicle(t, to, fuel, km) {
    const b = writeBatch(db), a = audit(b, 'task.status', 'task', t.id, t.status, { to, fuel });
    if (km != null && t.vehicleId) R.addLogTo(b, t.vehicleId, 'km', km, 'בסיום משימה: ' + t.title, t.id);
    b.update(doc(db, 'tasks', t.id), { status: to, fuel, updated: serverTimestamp(), lastAudit: a });
    if (fuel === 'low') {
      const id = 'fuel_' + t.id, v = veh(t.vehicleId), a2 = audit(b, 'task.create', 'task', id, null, { auto: 'fuel', for: t.id });
      b.set(doc(db, 'tasks', id), {
        title: 'השלמת דלק' + (v ? ' – ' + vLabel(v) : ''), description: 'נפתחה אוטומטית: בסיום המשימה "' + t.title + '" דווח שחסר דלק.',
        domainId: t.domainId, urgency: 'high', status: 'new', requiresApproval: false, creatorId: auth.currentUser.uid,
        assigneeId: t.assigneeId || auth.currentUser.uid, startDate: addDays(today(), 1), startTime: null, deadline: null,
        vehicleId: t.vehicleId, staffTask: false, fuelFor: t.id, note: '', intakeId: null, created: serverTimestamp(), updated: serverTimestamp(),
        lastAudit: a2, p0: t.p[0] ?? null, p1: t.p[1] ?? null, p2: t.p[2] ?? null, p3: t.p[3] ?? null,
      });
    }
    await b.commit();
  },
  // same task to another day, with a reason; the deadline moves by the same number of days
  async postpone(t, day, reason) {
    const ch = { startDate: day, note: reason };
    if (t.deadline) {
      const shift = Math.round((Date.parse(day + 'T12:00:00Z') - Date.parse((t.startDate || today()) + 'T12:00:00Z')) / 86400000);
      ch.deadline = addDays(t.deadline.slice(0, 10), shift) + 'T' + t.deadline.slice(11, 16);
    }
    await R.editTask(t, ch);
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
  if (t.staffTask) h += ' ' + tg('b', 'משימת סגל');
  if (veh(t.vehicleId)) h += ' ' + tg('', 'רכב: ' + vLabel(veh(t.vehicleId)));
  if (t.fuel) h += ' ' + tg(t.fuel === 'low' ? 'w' : 'o', 'דלק: ' + FUEL[t.fuel]);
  if (t.checklist.length) h += ' ' + tg(t.checklist.every(c => c.done) ? 'o' : '', 'שלבים ' + t.checklist.filter(c => c.done).length + '/' + t.checklist.length);
  if (outstanding(t).length) h += ' ' + tg(t.loan?.due && t.loan.due < today() ? 'e' : 'b', 'ציוד בחוץ: ' + outstanding(t).length + (t.loan?.name ? ' · ' + t.loan.name : ''));
  if (t.recurringId) h += ' ' + tg('', 'חוזרת');
  return h;
}
function actions(t) {
  const b = (to, l, p) => `<button class="btn ${p ? 'p' : ''}" data-on="mv|${t.id}|${to}">${l}</button>`, s = t.status;
  let h = '';
  const m = canManage(t);
  if (t.assigneeId === S.me.id && (!isStaff() || t.staffTask || !m)) {
    if (s === 'new' || s === 'returned') h += b('in_progress', 'התחלת טיפול', 1);
    if (s === 'in_progress') h += b(t.requiresApproval ? 'pending_approval' : 'done', t.requiresApproval ? 'שליחה לאישור' : 'סימון כהושלמה', 1);
  }
  if (m) {
    if (s === 'pending_approval') h += b('done', 'אישור', 1) + b('returned', 'החזרה לתיקון');
    if (OPEN.includes(s)) h += b('done', 'השלמה') + b('rejected', 'דחייה') + b('cancelled', 'ביטול');
    if (OPEN.includes(s) && s !== 'pending_approval') h += `<button class="btn" data-on="ppDlg|${t.id}">העברה ליום אחר</button>`;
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

// vehicle picker (only in a vehicle domain) and vehicle details for the driver
function vehField(id, domId, cur) {
  if (!isVehDom(domId)) return '';
  const l = S.vehicles.filter(v => v.active || v.id === cur);
  if (!l.length) return '<p class="m">אין רכבים ברשימה. מנהל-על מוסיף רכבים בניהול › רכבים.</p>';
  return `<label>רכב (חובה במשימת רכב)</label>${sel(id, [['', 'בחירת רכב'], ...l.map(v => [v.id, vLabel(v)])], cur || '')}`;
}
const vehInfo = v => v ? `<div class="card" style="background:#1B1A14"><b style="color:var(--gold)">פרטי הרכב</b><p><span class="m">סוג רכב:</span> ${esc(v.name)}</p><p><span class="m">מספר רכב:</span> ${esc(v.plate)}</p><p><span class="m">קוד רכב:</span> ${esc(v.code)}</p><p><span class="m">קוד דלק:</span> ${esc(v.fuelCode)}</p></div>` : '';
const avatar = (u, n = 40) => u?.photo ? `<img src="${esc(u.photo)}" alt="" class="av" style="width:${n}px;height:${n}px">`
  : `<span class="av" style="width:${n}px;height:${n}px;font-size:${Math.round(n / 2.6)}px">${esc((u?.name || '?').split(' ').filter(Boolean).slice(0, 2).map(x => x[0]).join(''))}</span>`;

// checklist, equipment and loan inside a task
function workHtml(t) {
  const can = (t.assigneeId === S.me.id || canManage(t)) && !['rejected', 'cancelled'].includes(t.status);
  let h = '';
  if (t.checklist.length) h += `<hr style="border-color:var(--line)"><h2>שלבי ביצוע · ${t.checklist.filter(c => c.done).length}/${t.checklist.length}</h2>` +
    t.checklist.map((c, i) => `<label class="rad"><input type="checkbox" ${c.done ? 'checked' : ''} ${can ? `data-on="ckTgl|${t.id}|${i}"` : 'disabled'}> <span style="${c.done ? 'color:var(--mut)' : ''}">${esc(c.t)}</span></label>`).join('');
  if (t.items.length || can) {
    h += `<hr style="border-color:var(--line)"><h2>ציוד</h2>` + (t.items.length ? '' : '<p class="m">לא נופק ציוד.</p>') + t.items.map((it, i) => `<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><div style="flex:1"><b>${esc(it.qty + ' × ' + it.name)}</b><br><span class="m" style="font-size:12px">${it.kind === 'loan' ? (it.returned ? 'הוחזר ' + fmtStamp(it.returnedAt) + (un(it.returnedBy) ? ' · ' + esc(un(it.returnedBy)) : '') : 'מושאל – טרם הוחזר') : 'חד פעמי – ללא החזרה'}</span></div>
      ${it.kind === 'loan' ? `<label class="rad" style="color:${it.returned ? '#6DBF98' : '#EBC25E'}"><input type="checkbox" ${it.returned ? 'checked' : ''} ${can ? `data-on="retTgl|${t.id}|${i}"` : 'disabled'}> הוחזר</label>` : ''}</div>`).join('');
    if (can) h += `<button class="btn" data-on="itemsDlg|${t.id}">${t.items.length ? 'עריכת ציוד' : '+ ניפוק ציוד'}</button>`;
    if (t.items.some(i => i.kind === 'loan')) {
      const l = t.loan;
      h += `<p style="color:var(--gold);font-weight:700;margin-bottom:2px">למי הושאל</p>` + (!l || !l.name ? '<p style="color:#EBC25E">טרם הוזן שואל</p>'
        : `<p><span class="m">שם:</span> ${esc(l.name)}${l.unit ? ' · ' + esc(l.unit) : ''}${l.phone ? ' · ' + esc(l.phone) : ''}</p>${l.due ? `<p><span class="m">להחזיר עד:</span> ${fmtDay(l.due)}${l.due < today() && outstanding(t).length ? ' · <b style="color:#E08A7E">באיחור</b>' : ''}</p>` : ''}
        ${l.sig ? `<p class="m" style="font-size:12px">נחתם ${fmtStamp(l.signedAt)}${un(l.signedBy) ? ' · הוחתם על ידי ' + esc(un(l.signedBy)) : ''}</p><img src="${esc(l.sig)}" alt="חתימה" style="background:#fff;border-radius:8px;max-width:100%;height:80px">` : ''}`);
      if (can) h += `<div><button class="btn" data-on="loanDlg|${t.id}">${l ? 'עריכת פרטי השואל' : 'פרטי השואל'}</button>${l && l.name ? `<button class="btn" data-on="signDlg|${t.id}">${l.sig ? 'חתימה מחדש' : 'החתמת השואל'}</button>` : ''}</div>`;
    }
  }
  return h;
}
// equipment rows being edited (new task form / item dialog), kept in S.items
const KIND = { loan: 'מושאל – חוזר ללוגיסטיקה', consumable: 'חד פעמי – ללא החזרה' };
const itemsEditor = () => `<div id="ied">${S.items.map((it, i) => `<div style="display:flex;gap:8px;align-items:center;margin:3px 0"><span style="flex:1">${esc(it.qty + ' × ' + it.name)}</span>${tg(it.kind === 'loan' ? 'b' : '', it.kind === 'loan' ? 'מושאל' : 'חד פעמי')}<button class="btn" data-on="itemRm|${i}">הסרה</button></div>`).join('')}</div>
  <div class="g c2"><div><label>פריט (למשל: שולחן)</label><input id="iname"></div><div><label>כמות</label><input id="iqty" type="number" min="1" value="1"></div></div>${sel('ikind', Object.entries(KIND), 'loan')}<button class="btn" data-on="itemAdd">+ הוספת פריט</button>`;
const parseChecks = s => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 40).map(t => ({ t, done: false }));

// reports: the tasks that match the filter
function repList() {
  const f = S.rf, from = f.from ? ilMs(f.from) : 0, to = f.to ? ilMs(addDays(f.to, 1)) : Infinity;
  const roleOf = id => (S.users.find(u => u.id === id) || (S.me.id === id ? S.me : null))?.role;
  return S.tasks.filter(t => (!f.who || t.assigneeId === f.who || t.creatorId === f.who) && (!f.role || roleOf(t.assigneeId) === f.role)
    && (!f.root || dom(t.domainId)?.path[0] === f.root) && t.created >= from && t.created < to
    && (!f.stat || (f.stat === 'open' ? isOpen(t) : f.stat === 'done' ? t.status === 'done' : f.stat === 'late' ? isOpen(t) && sla(t) === 'breach' : ['rejected', 'cancelled'].includes(t.status))));
}
const fmtFull = v => v ? new Date(v).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
function taskRows(list) {
  const head = ['מזהה', 'כותרת', 'תיאור', 'סוג משימה', 'תחום ראשי', 'תחום מלא', 'דחיפות', 'סטטוס', 'מבצע', 'תפקיד המבצע', 'נוצרה על ידי', 'נוצרה',
    'תאריך ביצוע', 'שעת התחלה', 'דד ליין', 'עודכנה', 'זמן טיפול', 'רכב', 'מספר רכב', 'קוד רכב', 'דיווח דלק', 'נדרש אישור מנהל', 'נימוק אחרון', 'מקור (בקשת קליטה)',
    'שלבים (בוצעו/סה"כ)', 'ציוד חד פעמי', 'ציוד מושאל', 'מושאל שטרם הוחזר', 'שואל', 'יחידת השואל', 'טלפון השואל', 'להחזיר עד', 'נחתם', 'משימה חוזרת'];
  return [head, ...list.map(t => {
    const v = veh(t.vehicleId), who = S.users.find(u => u.id === t.assigneeId) || (S.me.id === t.assigneeId ? S.me : null), s0 = sla(t);
    return [t.id, t.title, t.description, kind(t), rootName(t.domainId), dn(t.domainId), UR[t.urgency], ST[t.status], un(t.assigneeId), who ? ROLES[who.role] : '',
      un(t.creatorId), fmtFull(t.created), t.startDate ? fmtDay(t.startDate) : 'מיידי', t.startTime || '', t.deadline ? fmtDay(t.deadline.slice(0, 10)) + ' ' + t.deadline.slice(11, 16) : '',
      fmtFull(t.updated), scheduled(t) ? 'מתוכננת' : (s0 === 'breach' ? 'חריגה' : s0.startsWith('warn') ? 'מתקרבת' : 'תקין') + ' ' + slaPct(t) + '%',
      v?.name || '', v?.plate || '', v?.code || '', FUEL[t.fuel] || '', t.requiresApproval ? 'כן' : 'לא', t.note, t.intakeId ? 'כן' : '',
      t.checklist.length ? t.checklist.filter(c => c.done).length + '/' + t.checklist.length : '',
      t.items.filter(i => i.kind !== 'loan').map(i => i.qty + ' ' + i.name).join(', '), t.items.filter(i => i.kind === 'loan').map(i => i.qty + ' ' + i.name).join(', '),
      outstanding(t).map(i => i.qty + ' ' + i.name).join(', '), t.loan?.name || '', t.loan?.unit || '', t.loan?.phone || '', t.loan?.due ? fmtDay(t.loan.due) : '',
      t.loan ? (t.loan.sig ? 'כן' : 'לא') : '', t.recurringId ? 'כן' : ''];
  })];
}
async function allSheets() {
  const out = [['משימות', taskRows(S.tasks)],
    ['משתמשים', [['שם', 'שם משתמש', 'תפקיד', 'תחומים', 'מצב'], ...S.users.map(u => [u.name, u.username, ROLES[u.role], u.domainIds.map(dn).join(', '), u.deleted ? 'נמחק' : u.active ? 'פעיל' : 'מושבת'])]],
    ['רכבים', [['סוג רכב', 'מספר רכב', 'קוד רכב', 'קוד דלק', 'פעיל'], ...S.vehicles.map(v => [v.name, v.plate, v.code, v.fuelCode, v.active ? 'כן' : 'לא'])]],
    ['בקשות קליטה', [['כותרת', 'פירוט', 'מקור', 'תחום', 'סטטוס', 'נפתחה על ידי', 'נפתחה', 'נימוק החלטה'], ...S.intake.map(i => [i.title, i.details, i.source, dn(i.domainId), { new: 'חדשה', approved: 'אושרה', rejected: 'נדחתה' }[i.status] || i.status, un(i.createdBy), fmtFull(i.created), i.decisionNote])]],
    ['ציוד מושאל', [['משימה', 'פריט', 'כמות', 'שואל', 'יחידה', 'טלפון', 'להחזיר עד', 'הוחזר', 'הוחזר בתאריך', 'סומן על ידי', 'נחתם'],
      ...S.tasks.flatMap(t => t.items.filter(i => i.kind === 'loan').map(i => [t.title, i.name, i.qty, t.loan?.name || '', t.loan?.unit || '', t.loan?.phone || '', t.loan?.due ? fmtDay(t.loan.due) : '',
        i.returned ? 'כן' : 'לא', fmtStamp(i.returnedAt), un(i.returnedBy), t.loan?.sig ? 'כן' : 'לא']))]],
    ['תחומים', [['תחום', 'נתיב מלא', 'מוסתר'], ...S.doms.map(d => [d.name, dn(d.id), d.hidden ? 'כן' : 'לא'])]]];
  const vl = [['רכב', 'מספר רכב', 'זמן', 'סוג', "קילומטראז'", 'הערה', 'נרשם על ידי']];
  for (const v of S.vehicles) { try { for (const e of await R.vehicleLog(v)) vl.push([v.name, v.plate, fmtFull(e.created), LOGT[e.type] || e.type, e.km ?? '', e.note, un(e.by)]); } catch (e) { } }
  out.push(['יומן רכבים', vl]);
  if (isSuper()) {
    const l = (await getDocs(query(collection(db, 'audit'), orderBy('ts', 'desc'), limit(300)))).docs.map(d => d.data());
    out.push(['יומן פעילות', [['זמן', 'משתמש', 'פעולה', 'סוג', 'מזהה', 'לפני', 'אחרי'], ...l.map(r => [fmtFull(ms(r.ts)), un(r.uid), ACT[r.action] || r.action, r.entity, r.entityId, r.before || '', r.after || ''])]]);
  }
  return out;
}
// minimal .xlsx writer: text cells, right-to-left sheets, bold frozen header with filter
function xlsx(sheets) {
  const x = v => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const col = i => { let n = i + 1, r = ''; while (n > 0) { const m = (n - 1) % 26; r = String.fromCharCode(65 + m) + r; n = Math.floor((n - 1) / 26); } return r; };
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const f = {
    '[Content_Types].xml': H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>',
    '_rels/.rels': H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': H + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map(([n], i) => `<sheet name="${x(n.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': H + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  };
  sheets.forEach(([, rows], i) => {
    const w = rows[0]?.length || 0;
    f[`xl/worksheets/sheet${i + 1}.xml`] = H + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'
      + Array.from({ length: w }, (_, c) => `<col min="${c + 1}" max="${c + 1}" width="18" customWidth="1"/>`).join('') + '</cols><sheetData>'
      + rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, c) => `<c r="${col(c)}${ri + 1}" t="inlineStr"${ri ? '' : ' s="1"'}><is><t xml:space="preserve">${x(v)}</t></is></c>`).join('') + '</row>').join('')
      + '</sheetData>' + (rows.length > 1 && w ? `<autoFilter ref="A1:${col(w - 1)}${rows.length}"/>` : '') + '</worksheet>';
  });
  const z = {}; for (const k in f) z[k] = strToU8(f[k]);
  return new Blob([zipSync(z)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
const stamp = () => today() + '_' + new Date().toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).replace(':', '');

// photos: shrink in the browser (canvas) and store inline as JPEG
function shrink(file, maxDim, maxLen) {
  return new Promise((res, rej) => {
    if (!/^image\//.test(file.type)) return rej(appErr('הקובץ שנבחר אינו תמונה'));
    const fr = new FileReader();
    fr.onerror = () => rej(appErr('לא ניתן לקרוא את התמונה'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => rej(appErr('לא ניתן לקרוא את התמונה'));
      img.onload = () => {
        const k = Math.min(1, maxDim / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        for (let q = 0.8; q >= 0.25; q -= 0.1) { const d = c.toDataURL('image/jpeg', q); if (d.length <= maxLen) return res(d); }
        rej(appErr('התמונה גדולה מדי'));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function dialog(html) { const d = $('#dlg'); d.innerHTML = html + `<div style="margin-top:12px"><button class="btn" data-on="closeDlg">סגירה</button></div>`; d.showModal(); }
const closeDlg = () => $('#dlg').close();

// ---------------------------------------------------------------- screens
const NAV = () => [['home', 'מסך הבית'], ['tasks', 'משימות'], ...(isStaff() ? [['staff', 'משימות סגל']] : []), ['intake', 'תיבת קליטה'],
  ...(isStaff() ? [['equipment', 'ציוד מושאל'], ['soldiers', 'חיילים וסגל'], ['reports', 'דוחות']] : []), ...(isSuper() ? [['admin', 'ניהול']] : []), ['settings', 'הגדרות']];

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
    const now = Date.now(), soon = S.tasks.filter(t => isOpen(t) && deadlineMs(t) && deadlineMs(t) >= now && deadlineMs(t) <= now + 7200000 && (isStaff() || t.assigneeId === S.me.id));
    const lateL = isStaff() ? S.tasks.filter(t => outstanding(t).length && t.loan?.due && t.loan.due < today()) : [], va = isStaff() ? vehicleAlerts() : [];
    const toMe = S.tasks.filter(t => t.staffTask && isOpen(t) && t.assigneeId === S.me.id).length;
    const alerts = soon.length || lateL.length || va.length ? card(`<h2>לתשומת לב</h2>${soon.map(t => `<p style="color:#EBC25E">• דד ליין בעוד פחות משעתיים: ${esc(t.title)} (${dlLabel(t)})</p>`).join('')}${lateL.map(t => `<p style="color:#E08A7E;cursor:pointer" data-on="go|equipment">• ציוד באיחור: ${esc(t.title)} · ${esc(t.loan.name || '')}</p>`).join('')}${va.map(x => `<p style="color:#EBC25E">• ${esc(x)}</p>`).join('')}`, 'w') : '';
    $('#main').innerHTML = `<h1>שלום, ${esc(S.me.name)}</h1><p class="m">${dowOf(today())}, ${fmtDay(today())}</p>${toMe ? `<div class="card" data-on="go|staff" style="cursor:pointer;color:#7FA7D9">יש לך ${toMe} משימות סגל פתוחות</div>` : ''}${alerts}
    <div class="g k">${kpi(open.length, 'משימות פתוחות', '', 'tasks')}${kpi(open.filter(t => ['urgent', 'critical'].includes(t.urgency)).length, 'דחופות', 'w', 'tasks')}
    ${kpi(open.filter(t => sla(t) === 'breach').length, 'חריגות זמן טיפול', 'e', 'tasks')}${kpi(planned.length, 'מתוכננות', 'b', 'tasks')}
    ${isStaff() ? kpi(S.tasks.filter(t => t.status === 'pending_approval').length, 'ממתינות לאישור', '', 'tasks') + kpi(S.intake.filter(i => i.status === 'new').length, 'בקשות בקליטה', '', 'intake') : ''}</div>
    <br><h2>${isStaff() ? 'משימות פתוחות' : 'המשימות הפתוחות שלי'}</h2>${open.length ? taskList(open.slice(0, 10)) : '<p class="m">אין משימות פתוחות.</p>'}
    ${planned.length ? '<h2 style="margin-top:16px">מתוכננות בקרוב</h2>' + taskList(planned.slice(0, 5)) : ''}`;
  },
  tasks() {
    const mine = S.tasks.filter(t => !t.staffTask);
    const active = mine.filter(t => isOpen(t) && !scheduled(t)), planned = mine.filter(scheduled).sort((a, b) => startMs(a) - startMs(b)), closed = mine.filter(t => !isOpen(t));
    const fc = (k, l) => `<button class="fc ${S.f === k ? 'on' : ''}" data-on="setF|${k}">${l}</button>`;
    let list;
    if (S.f === 'planned') {
      const g = {}; planned.forEach(t => (g[t.startDate] ||= []).push(t));
      list = planned.length ? Object.entries(g).map(([d, l]) => `<div class="dg">${dayLabel(d)} · ${dowOf(d)}</div>` + taskList(l)).join('') : '<p class="m">אין משימות מתוכננות. אפשר לקבוע תאריך עתידי כשיוצרים משימה.</p>';
    } else {
      const l = S.f === 'active' ? active : S.f === 'closed' ? closed : mine;
      list = l.length ? taskList(l) : '<p class="m">אין משימות להצגה.</p>';
    }
    const doms = myDoms();
    const tplSel = S.templates.length ? `<label>מתבנית (לא חובה)</label>${sel('ntpl', [['', 'ללא תבנית'], ...S.templates.map(x => [x.id, x.name])], '')}` : '';
    const form = !isStaff() ? '' : S.adding ? card(`<h2>משימה חדשה</h2>${tplSel}<label>כותרת</label><input id="nt"><label>פירוט (לא חובה)</label><textarea id="ndesc" rows="2"></textarea>
      <div class="g c2"><div><label>תחום</label>${sel('nd', domOpts(doms), doms[0]?.id)}</div><div><label>דחיפות</label>${sel('nu', Object.entries(UR), 'normal')}</div>
      <div><label>מבצע</label><span id="naw">${sel('na', [['', 'ללא'], ...assignable(doms[0]).map(u => [u.id, u.name])], '')}</span></div><div>${dateField('ndate', null)}</div><div>${timeField('ntime', null)}</div><div>${dlField('ndl', null)}</div><div id="nvw">${vehField('nv', doms[0]?.id, null)}</div></div>
      <label>שלבי ביצוע (שורה לכל שלב, לא חובה)</label><textarea id="nck" rows="3"></textarea><label>ציוד (לא חובה)</label>${itemsEditor()}
      <label><input type="checkbox" id="nr" style="width:auto"> נדרש אישור מנהל לסגירה</label><button class="btn p" data-on="newTask">יצירת משימה</button> <button class="btn" data-on="tplSave">שמירה כתבנית</button> <button class="btn" data-on="S_adding|false">ביטול</button>`)
      : `<button class="btn p" data-on="S_adding|true">+ משימה חדשה</button> <button class="btn" data-on="go|recurring">משימות חוזרות · ${S.recurring.filter(r => r.active).length}</button>`;
    $('#main').innerHTML = `<h1>משימות</h1>${form}<div class="fcs">${fc('active', 'פעילות · ' + active.length)}${fc('planned', 'מתוכננות · ' + planned.length)}${fc('closed', 'סגורות · ' + closed.length)}${fc('all', 'הכל · ' + mine.length)}</div>${list}`;
    const nd = $('#nd'); if (nd) nd.onchange = () => { $('#naw').innerHTML = sel('na', [['', 'ללא'], ...assignable(dom(nd.value)).map(u => [u.id, u.name])], ''); $('#nvw').innerHTML = vehField('nv', nd.value, null); };
    const tp = $('#ntpl'); if (tp) tp.onchange = () => {
      const x = S.templates.find(y => y.id === tp.value); if (!x) return;
      $('#nt').value = x.title; $('#ndesc').value = x.description || ''; $('#nu').value = x.urgency; $('#nr').checked = !!x.requiresApproval;
      $('#nck').value = (x.checklist || []).map(c => c.t).join('\n'); S.items = (x.items || []).map(i => ({ ...i })); $('#ied').outerHTML = itemsEditor().split('<div class="g c2">')[0];
    };
  },
  equipment() {
    const t0 = today(), out = S.tasks.filter(t => outstanding(t).length).sort((a, b) => (a.loan?.due || '9') .localeCompare(b.loan?.due || '9'));
    const late = out.filter(t => t.loan?.due && t.loan.due < t0), back = S.tasks.filter(t => t.items.some(i => i.kind === 'loan') && !outstanding(t).length).sort((a, b) => b.updated - a.updated);
    const fc = (k, l) => `<button class="fc ${S.ef === k ? 'on' : ''}" data-on="setEF|${k}">${l}</button>`;
    const l = { out, late, back }[S.ef];
    $('#main').innerHTML = `<h1>ציוד מושאל</h1><p class="m">ציוד שנופק במשימות וצריך לחזור ללוגיסטיקה. סימון "הוחזר" נשמר ביומן הפעילות.</p>
      <div class="fcs">${fc('out', 'בחוץ · ' + out.length)}${fc('late', 'באיחור · ' + late.length)}${fc('back', 'הוחזר · ' + back.length)}</div>
      ${l.length ? l.map(t => { const lt = t.loan?.due && t.loan.due < t0 && outstanding(t).length; return card(`<b>${esc(t.title)}</b>
        <p class="m">${t.loan ? 'שואל: ' + esc([t.loan.name, t.loan.unit, t.loan.phone].filter(Boolean).join(' · ')) : '<span style="color:#EBC25E">טרם הוזן שואל</span>'}</p>
        ${t.loan?.due ? `<p style="color:${lt ? '#E08A7E' : 'var(--mut)'}">להחזיר עד ${fmtDay(t.loan.due)}${lt ? ' · באיחור' : ''}</p>` : ''}${t.loan ? tg(t.loan.sig ? 'o' : 'w', t.loan.sig ? 'נחתם' : 'לא נחתם') : ''}
        ${t.items.map((it, i) => it.kind === 'loan' ? `<label class="rad"><input type="checkbox" ${it.returned ? 'checked' : ''} data-on="retTgl|${t.id}|${i}"> ${esc(it.qty + ' × ' + it.name)}</label>` : '').join('')}`, lt ? 'e' : ''); }).join('') : '<p class="m">אין ציוד להצגה.</p>'}`;
  },
  recurring() {
    const r = S.editR ? S.recurring.find(x => x.id === S.editR) : null, doms = myDoms(), d0 = r?.domainId || doms[0]?.id;
    const form = S.recForm ? card(`<h2>${r ? 'עריכת כלל' : 'כלל חדש'}</h2><label>כותרת</label><input id="rt" value="${esc(r?.title || '')}"><label>פירוט (לא חובה)</label><textarea id="rdsc" rows="2">${esc(r?.description || '')}</textarea>
      <div class="g c2"><div><label>תחום</label>${sel('rdom', domOpts(doms), d0)}</div><div><label>דחיפות</label>${sel('rurg', Object.entries(UR), r?.urgency || 'normal')}</div>
      <div><label>מבצע</label><span id="rwho">${sel('rass', [['', 'ללא'], ...assignable(dom(d0)).map(u => [u.id, u.name])], r?.assigneeId || '')}</span></div><div><label>שעת התחלה (לא חובה)</label><input type="time" id="rtime" value="${r?.startTime || ''}"></div>
      <div><label>תדירות</label>${sel('rfreq', [['daily', 'כל יום'], ['weekly', 'שבועי'], ['monthly', 'חודשי']], r?.freq || 'weekly')}</div><div><label>ימים</label><div id="rdays"></div></div><div id="rvw">${vehField('rveh', d0, r?.vehicleId)}</div></div>
      <label>שלבי ביצוע (שורה לכל שלב, לא חובה)</label><textarea id="rck" rows="3">${esc((r?.checklist || []).map(c => c.t).join('\n'))}</textarea>
      <button class="btn p" data-on="recSave">שמירה</button> <button class="btn" data-on="recForm|false">ביטול</button>`) : `<button class="btn p" data-on="recNew">+ כלל חדש</button>`;
    $('#main').innerHTML = `<h1>משימות חוזרות</h1><button class="btn" data-on="go|tasks">חזרה למשימות</button><p class="m">המשימות נפתחות אוטומטית לשבוע הקרוב, כשמנהל פותח את האפליקציה. הן מופיעות אצל המבצע תחת "מתוכננות".</p>${form}
      ${S.recurring.length ? S.recurring.map(x => card(`<b>${esc(x.title)}${x.active ? '' : ' (מושהה)'}</b><p class="m">${esc(recLabel(x) + ' · ' + dn(x.domainId) + (un(x.assigneeId) ? ' · ' + un(x.assigneeId) : ''))}</p>${x.lastGen ? `<p class="m" style="font-size:12px">נפתחו משימות עד ${fmtDay(x.lastGen)}</p>` : ''}
        <button class="btn" data-on="recEdit|${x.id}">עריכה</button><button class="btn" data-on="recTgl|${x.id}">${x.active ? 'השהיה' : 'הפעלה'}</button>`)).join('') : '<p class="m">אין משימות חוזרות.</p>'}`;
    if (S.recForm) {
      const days = () => { const f = $('#rfreq').value, cur = r?.freq === f ? (r.days || []) : (f === 'weekly' ? [0] : [1]);
        $('#rdays').innerHTML = f === 'daily' ? '<p class="m">כל יום</p>' : f === 'weekly' ? DOWS.map((n, i) => `<label class="rad" style="display:inline-flex;margin-inline-end:8px"><input type="checkbox" class="rd" value="${i}" ${cur.includes(i) ? 'checked' : ''}> ${n}</label>`).join('') : `<input id="rmd" placeholder="למשל 1,15" value="${cur.join(',')}">`; };
      days(); $('#rfreq').onchange = days;
      $('#rdom').onchange = () => { const v = $('#rdom').value; $('#rwho').innerHTML = sel('rass', [['', 'ללא'], ...assignable(dom(v)).map(u => [u.id, u.name])], ''); $('#rvw').innerHTML = vehField('rveh', v, null); };
    }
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
    const ps = people().filter(u => u.active && (S.sr === 'all' || u.role === S.sr)).map(u => {
      const ts = S.tasks.filter(t => t.assigneeId === u.id && !['cancelled', 'rejected'].includes(t.status)), now = ts.filter(t => !scheduled(t));
      return { u, done: now.filter(t => t.status === 'done').length, total: now.length, planned: ts.filter(scheduled).length };
    });
    // green: nothing pending (no tasks or all done) · amber: some done · red: none done yet
    const st = p => p.done >= p.total ? 'g' : p.done === 0 ? 'r' : 'a', c = k => ps.filter(p => st(p) === k).length;
    const fc = (k, l) => `<button class="fc ${S.sf === k ? 'on' : ''}" data-on="setSF|${k}">${l}</button>`;
    const rc = (k, l) => `<button class="fc ${S.sr === k ? 'on' : ''}" data-on="setSR|${k}">${l}</button>`;
    const ord = { r: 0, a: 1, g: 2 };
    const sh = ps.filter(p => S.sf === 'all' || st(p) === S.sf).sort((x, y) => ord[st(x)] - ord[st(y)] || x.u.name.localeCompare(y.u.name, 'he'));
    $('#main').innerHTML = `<h1>מצב החיילים והסגל</h1><p class="m">לכל אחד: משימות / בוצעו. ירוק: אין משימות פתוחות · צהוב: בתהליך · אדום: עוד לא ביצע.</p>
    <div class="fcs">${fc('all', 'כולם · ' + ps.length)}${fc('g', 'ירוק · ' + c('g'))}${fc('a', 'בתהליך · ' + c('a'))}${fc('r', 'לא ביצע · ' + c('r'))}</div>
    <div class="fcs">${rc('all', 'כל התפקידים')}${Object.entries(ROLES).map(([k, v]) => rc(k, v)).join('')}</div>
    <div class="hg">${sh.map(p => `<div style="text-align:center;width:124px;cursor:pointer" data-on="solDlg|${p.u.id}"><div class="hx ${st(p)}" style="margin:auto"><div class="in">${p.u.photo ? `<img src="${esc(p.u.photo)}" alt="" class="av" style="width:36px;height:36px">` : ''}<span style="font-size:20px;font-weight:700">${p.total}/${p.done}</span><span style="font-size:9px;color:var(--mut)">משימות/בוצעו</span></div></div>
      <b style="font-size:13px">${esc(p.u.name)}</b>${p.u.role !== 'soldier' ? `<div style="color:var(--gold);font-size:11px">${ROLES[p.u.role]}</div>` : ''}${p.planned ? `<div style="color:#7FA7D9;font-size:10px">+${p.planned} מתוכננות</div>` : ''}</div>`).join('') || '<p class="m">אין אנשים להצגה.</p>'}</div>`;
  },
  staff() {
    const all = S.tasks.filter(t => t.staffTask), toMe = all.filter(t => t.assigneeId === S.me.id && isOpen(t)), fromMe = all.filter(t => t.creatorId === S.me.id && isOpen(t)), open = all.filter(isOpen);
    const fc = (k, l) => `<button class="fc ${S.stf === k ? 'on' : ''}" data-on="setSTF|${k}">${l}</button>`;
    const l = { toMe, fromMe, open, all }[S.stf];
    const doms = myDoms();
    const form = S.adding ? card(`<h2>משימת סגל חדשה</h2><label>כותרת</label><input id="nt"><label>פירוט (לא חובה)</label><textarea id="ndesc" rows="2"></textarea>
      <div class="g c2"><div><label>תחום</label>${sel('nd', domOpts(doms), doms[0]?.id)}</div><div><label>דחיפות</label>${sel('nu', Object.entries(UR), 'normal')}</div>
      <div><label>למי (איש סגל)</label>${sel('na', [['', 'בחירה'], ...staffPeople().map(u => [u.id, u.name + ' · ' + ROLES[u.role]])], '')}</div><div>${dateField('ndate', null)}</div><div>${timeField('ntime', null)}</div><div>${dlField('ndl', null)}</div><div id="nvw">${vehField('nv', doms[0]?.id, null)}</div></div>
      <label><input type="checkbox" id="nr" style="width:auto"> נדרש אישור לסגירה</label><button class="btn p" data-on="newTask|staff">יצירת משימה</button> <button class="btn" data-on="S_addingStaff|false">ביטול</button>`)
      : `<button class="btn p" data-on="S_addingStaff|true">+ משימת סגל חדשה</button>`;
    $('#main').innerHTML = `<h1>ניהול משימות סגל</h1><p class="m">משימות בין אנשי הסגל: מנהל נותן משימה למנהל אחר, גם מתחום אחר. חיילים לא רואים את המשימות האלה.</p>${form}
      <div class="fcs">${fc('toMe', 'אליי · ' + toMe.length)}${fc('fromMe', 'נתתי · ' + fromMe.length)}${fc('open', 'פתוחות · ' + open.length)}${fc('all', 'הכל · ' + all.length)}</div>${l.length ? taskList(l) : '<p class="m">אין משימות סגל להצגה.</p>'}`;
    const nd = $('#nd'); if (nd) nd.onchange = () => { $('#nvw').innerHTML = vehField('nv', nd.value, null); };
  },
  reports() {
    const f = S.rf, list = repList();
    const roots = S.doms.filter(d => !d.parentId);
    const bars = (rows, cls) => rows.length ? rows.map(([k, n]) => `<div class="bar"><div class="bl"><span>${esc(k)}</span><span class="m">${n} · ${Math.round(n * 100 / Math.max(1, list.length))}%</span></div><div class="bt"><i class="${cls}" style="width:${Math.round(n * 100 / Math.max(...rows.map(r => r[1])))}%"></i></div></div>`).join('') : '<p class="m">אין נתונים.</p>';
    const cnt = fn => Object.entries(list.reduce((m, t) => { const k = fn(t); m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
    const done = list.filter(t => t.status === 'done').length, late = list.filter(t => isOpen(t) && sla(t) === 'breach').length;
    const since = Date.now() - 7 * 86400000, loadBy = {};
    S.tasks.filter(t => isOpen(t) && !scheduled(t) && t.assigneeId).forEach(t => loadBy[t.assigneeId] = (loadBy[t.assigneeId] || 0) + 1);
    const top = Object.entries(loadBy).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const weekly = card(`<h2>סיכום שבועי · 7 ימים אחרונים</h2><p>נפתחו: ${S.tasks.filter(t => t.created >= since).length} · הושלמו: ${S.tasks.filter(t => t.status === 'done' && t.updated >= since).length}</p>
      <p>פתוחות בחריגה כעת: ${S.tasks.filter(t => isOpen(t) && !scheduled(t) && sla(t) === 'breach').length} · פריטים מושאלים בחוץ: ${S.tasks.reduce((n, t) => n + outstanding(t).length, 0)}</p>
      ${top.length ? '<p style="color:var(--gl)">העמוסים ביותר (משימות פתוחות): ' + top.map(([id, n]) => esc(un(id) || '?') + ' ' + n).join(' · ') + '</p>' : ''}`, 'b');
    $('#main').innerHTML = `<h1>דוחות וניתוח</h1>${weekly}${S.me.role === 'domain_manager' ? '<p class="m">מוצגות המשימות של התחומים שלך ומשימות הסגל שלך.</p>' : ''}
    ${card(`<h2>סינון</h2><div class="g c2"><div><label>אדם (מבצע או יוצר)</label>${sel('rw', [['', 'כולם'], ...S.users.map(u => [u.id, u.name + ' · ' + ROLES[u.role] + (u.deleted ? ' (נמחק)' : '')])], f.who || '')}</div>
      <div><label>תפקיד המבצע</label>${sel('rr', [['', 'כל התפקידים'], ...Object.entries(ROLES)], f.role || '')}</div>
      <div><label>תחום</label>${sel('rd', [['', 'כל התחומים'], ...roots.map(d => [d.id, d.name])], f.root || '')}</div>
      <div><label>סטטוס</label>${sel('rs', [['', 'הכל'], ['open', 'פתוחות'], ['late', 'בחריגה / באיחור'], ['done', 'הושלמו'], ['other', 'נדחו / בוטלו']], f.stat || '')}</div>
      <div><label>מתאריך (יצירה)</label><input type="date" id="rf1" value="${f.from || ''}"></div><div><label>עד תאריך</label><input type="date" id="rf2" value="${f.to || ''}"></div></div>
      <button class="btn p" data-on="repApply">החלת סינון</button> <button class="btn" data-on="repClear">ניקוי</button>
      <p style="color:var(--gl);font-weight:700">${list.length} משימות בסינון</p>
      <button class="btn p" data-on="xlsFiltered">ייצוא הסינון לאקסל</button> <button class="btn" data-on="xlsAll">ייצוא כל המידע לאקסל</button>`)}
    <div class="g c2">${card('<h2>לפי תחום</h2>' + bars(cnt(t => rootName(t.domainId)), 'g'))}${card('<h2>לפי סוג משימה</h2>' + bars(cnt(kind), 'b'))}
    ${card('<h2>לפי סטטוס</h2>' + bars(cnt(t => scheduled(t) ? 'מתוכננת' : ST[t.status]), 'o'))}${card('<h2>לפי מבצע (10 המובילים)</h2>' + bars(cnt(t => un(t.assigneeId) || 'ללא מבצע').slice(0, 10), 'w'))}</div>
    ${card(`<h2>תמונת מצב</h2><p>הושלמו: ${done} מתוך ${list.length}${list.length ? ' (' + Math.round(done * 100 / list.length) + '%)' : ''}</p><p>פתוחות בחריגה / באיחור: ${late}</p><p>דיווחי חוסר דלק: ${list.filter(t => t.fuel === 'low').length}</p>`)}`;
  },
  admin() {
    const fc = (k, l) => `<button class="fc ${S.sub === k ? 'on' : ''}" data-on="setSub|${k}">${l}</button>`;
    const all = [...S.doms].sort((a, b) => dn(a.id).localeCompare(dn(b.id), 'he')), vis = all.filter(d => !d.hidden);
    let h = '';
    if (S.sub === 'users') {
      h = card(`<h2>משתמש חדש</h2><div class="g c2"><div><label>שם מלא</label><input id="xn"></div><div><label>שם משתמש (אותיות באנגלית וספרות)</label><input id="xu" autocapitalize="none"></div>
        <div><label>סיסמה ראשונית (10 תווים לפחות)</label><input id="xp" type="password" autocomplete="new-password"></div><div><label>תפקיד</label>${sel('xr', Object.entries(ROLES), 'soldier')}</div>
        <div><label>תחום</label>${sel('xd', [['', 'ללא'], ...domOpts(vis)], vis[0]?.id)}</div></div><button class="btn p" data-on="newUser">יצירה</button>`)
        + people().map(u => card(`<div style="display:flex;gap:10px;align-items:center">${avatar(u, 38)}<b>${esc(u.name)}${u.active ? '' : ' (מושבת)'}</b></div><p class="m">${esc(u.username)} · ${ROLES[u.role]}${u.domainIds.length ? ' · ' + esc(u.domainIds.map(dn).join(', ')) : ''}</p>
        ${u.id !== S.me.id ? `<button class="btn" data-on="userDlg|${u.id}">עריכה</button>${u.active ? `<button class="btn" data-on="repDlg|${u.id}">החלפת חשבון</button>` : ''}<button class="btn" data-on="tgl|${u.id}">${u.active ? 'השבתה' : 'הפעלה'}</button><button class="btn" data-on="upStart|user|${u.id}">תמונה</button><button class="btn" style="color:#E08A7E" data-on="delDlg|${u.id}">מחיקה</button>` : `<button class="btn" data-on="upStart|user|${u.id}">תמונה</button>`}`)).join('');
    } else if (S.sub === 'domains') {
      h = card(`<h2>תחום חדש</h2><label>שם התחום</label><input id="dn"><label>מתחת לתחום</label>${sel('dp', [['', 'ללא (תחום ראשי)'], ...domOpts(vis.filter(d => d.path.length < 4))], '')}<button class="btn p" data-on="newDom">הוספה</button>`)
        + all.map(d => `<div style="margin-inline-start:${(d.path.length - 1) * 18}px">${card(`<b>${esc(d.name)}${d.hidden ? ' (מוסתר)' : ''}</b><p class="m">רמה ${d.path.length}</p>
        <button class="btn" data-on="renDom|${d.id}">שינוי שם</button><button class="btn" data-on="hideDom|${d.id}">${d.hidden ? 'הצגה' : 'הסתרה'}</button>`)}</div>`).join('');
    } else if (S.sub === 'vehicles') {
      const e = S.editV ? veh(S.editV) : null;
      h = `<p class="m">משימה בתחום שיש בשמו "רכב" (וכל תת־תחום שלו) מחייבת בחירת רכב. הנהג רואה את פרטי הרכב במשימה.</p>`
        + card(`<h2>${e ? 'עריכת רכב' : 'רכב חדש'}</h2><div class="g c2"><div><label>סוג רכב</label><input id="vn" value="${esc(e?.name || '')}"></div><div><label>מספר רכב</label><input id="vp" value="${esc(e?.plate || '')}"></div>
          <div><label>קוד רכב</label><input id="vc" value="${esc(e?.code || '')}"></div><div><label>קוד דלק</label><input id="vf" value="${esc(e?.fuelCode || '')}"></div>
          <div><label>טסט בתוקף עד</label><input type="date" id="vte" value="${e?.testExpiry || ''}"></div><div><label>ביטוח בתוקף עד</label><input type="date" id="vie" value="${e?.insuranceExpiry || ''}"></div>
          <div><label>טיפול הבא בקילומטראז' (לא חובה)</label><input type="number" id="vsk" min="0" value="${e?.serviceKm ?? ''}"></div></div>
          <button class="btn p" data-on="vSave">${e ? 'שמירה' : 'הוספה'}</button>${e ? ' <button class="btn" data-on="vEdit|">ביטול</button>' : ''}`)
        + (S.vehicles.length ? S.vehicles.map(v => card(`<b>${esc(v.name)}${v.active ? '' : ' (לא פעיל)'}</b><p class="m">מספר: ${esc(v.plate)} · קוד רכב: ${esc(v.code)} · קוד דלק: ${esc(v.fuelCode)}</p>
          <p class="m" style="font-size:12px">${esc([v.testExpiry ? 'טסט עד ' + fmtDay(v.testExpiry) : '', v.insuranceExpiry ? 'ביטוח עד ' + fmtDay(v.insuranceExpiry) : '', S.km[v.id] != null ? S.km[v.id] + ' ק"מ' : '', v.serviceKm ? 'טיפול ב־' + v.serviceKm : ''].filter(Boolean).join(' · '))}</p>
          <button class="btn" data-on="vEdit|${v.id}">עריכה</button><button class="btn" data-on="vLog|${v.id}">יומן</button><button class="btn" data-on="vTgl|${v.id}">${v.active ? 'הוצאה משימוש' : 'החזרה לשימוש'}</button>`)).join('') : '<p class="m">אין רכבים.</p>');
    } else h = '<div id="aud"><p class="m">טוען...</p></div>';
    $('#main').innerHTML = `<h1>ניהול</h1><div class="fcs">${fc('users', 'משתמשים')}${fc('domains', 'תחומים')}${fc('vehicles', 'רכבים')}${fc('audit', 'יומן פעילות')}</div>${h}`;
    if (S.sub === 'audit') loadAudit();
  },
  settings() {
    $('#main').innerHTML = `<h1>הגדרות</h1>${card(`<div style="display:flex;gap:12px;align-items:center">${avatar(S.me, 64)}<button class="btn" data-on="upStart|user|${S.me.id}">${S.me.photo ? 'החלפת תמונה' : 'הוספת תמונה'}</button>${S.me.photo ? `<button class="btn" data-on="rmPhoto">הסרת תמונה</button>` : ''}</div><p>שם: ${esc(S.me.name)}</p><p>משתמש: ${esc(S.me.username)}</p><p>תפקיד: ${ROLES[S.me.role]}</p><p>תחומים: ${esc(S.me.domainIds.map(dn).join(', '))}</p>`)}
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
  setF: k => { S.f = k; V.tasks(); }, setSF: k => { S.sf = k; V.soldiers(); }, setSR: k => { S.sr = k; V.soldiers(); }, setSub: k => { S.sub = k; V.admin(); },
  setSTF: k => { S.stf = k; V.staff(); }, setEF: k => { S.ef = k; V.equipment(); },
  // ---- checklist / equipment / loan
  ckTgl(id, i) {
    const t = S.tasks.find(x => x.id === id), ch = t.checklist.map((c, j) => j === +i ? { ...c, done: !c.done } : c);
    act(() => R.saveWork(t, { checklist: ch }, 'checklist')).then(() => { if ($('#dlg').open) window.openTask(id); });
  },
  retTgl(id, i) {
    const t = S.tasks.find(x => x.id === id), me = S.me.id;
    const items = t.items.map((x, j) => j === +i ? { ...x, returned: !x.returned, returnedAt: !x.returned ? nowStr() : null, returnedBy: !x.returned ? me : null } : x);
    const back = !t.items[+i].returned;
    act(() => R.saveWork(t, { items }, 'return'), back ? 'סומן כהוחזר' : null).then(() => { if ($('#dlg').open) window.openTask(id); });
  },
  itemAdd() {
    const n = $('#iname').value.trim(), q = Math.max(1, parseInt($('#iqty').value, 10) || 1);
    if (!n) return say('חסר שם פריט');
    S.items.push({ name: n.slice(0, 100), qty: q, kind: $('#ikind').value, returned: false, returnedAt: null, returnedBy: null });
    $('#ied').outerHTML = itemsEditor().split('<div class="g c2">')[0]; $('#iname').value = ''; $('#iqty').value = '1';
  },
  itemRm(i) { S.items.splice(+i, 1); $('#ied').outerHTML = itemsEditor().split('<div class="g c2">')[0]; },
  itemsDlg(id) {
    const t = S.tasks.find(x => x.id === id); S.items = t.items.map(x => ({ ...x }));
    dialog(`<h2>ציוד במשימה</h2><b>${esc(t.title)}</b>${itemsEditor()}<br><button class="btn p" data-on="itemsGo|${id}">שמירה</button> <button class="btn" data-on="openTask|${id}">חזרה</button>`);
  },
  itemsGo(id) { const t = S.tasks.find(x => x.id === id), items = S.items.slice(0, 60); S.items = []; act(() => R.saveWork(t, { items }, 'items'), 'הציוד נשמר').then(() => window.openTask(id)); },
  loanDlg(id) {
    const t = S.tasks.find(x => x.id === id), l = t.loan || {};
    dialog(`<h2>למי הושאל הציוד</h2><label>שם השואל</label><input id="ln" value="${esc(l.name || '')}"><label>יחידה</label><input id="lu" value="${esc(l.unit || '')}">
      <label>טלפון</label><input id="lp" type="tel" value="${esc(l.phone || '')}"><label>להחזיר עד (לא חובה)</label><input type="date" id="ld" value="${l.due || ''}">
      <button class="btn p" data-on="loanGo|${id}">שמירה</button> <button class="btn" data-on="openTask|${id}">חזרה</button>`);
  },
  loanGo(id) {
    const t = S.tasks.find(x => x.id === id), n = $('#ln').value.trim(); if (!n) return say('חסר שם השואל');
    const l = t.loan || {}, loan = { name: n.slice(0, 100), unit: $('#lu').value.trim().slice(0, 100), phone: $('#lp').value.replace(/[^0-9-]/g, '').slice(0, 20), due: $('#ld').value || null, sig: l.sig || null, signedAt: l.signedAt || null, signedBy: l.signedBy || null };
    act(() => R.saveWork(t, { loan }, 'loan'), 'פרטי השואל נשמרו').then(() => window.openTask(id));
  },
  signDlg(id) {
    const t = S.tasks.find(x => x.id === id);
    dialog(`<h2>חתימת השואל</h2><p class="m">${esc(t.loan.name)} מאשר שקיבל את הציוד המושאל ויחזיר אותו ללוגיסטיקה.</p>
      <canvas id="sig" width="360" height="150" style="background:#fff;border-radius:10px;width:100%;touch-action:none"></canvas>
      <button class="btn" data-on="sigClear">ניקוי</button> <button class="btn p" data-on="signGo|${id}">שמירת החתימה</button> <button class="btn" data-on="openTask|${id}">חזרה</button>`);
    const c = $('#sig'), g = c.getContext('2d'); g.lineWidth = 3; g.lineCap = 'round'; g.strokeStyle = '#000'; S._signed = false;
    let down = false;
    const pos = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
    c.onpointerdown = e => { down = true; c.setPointerCapture(e.pointerId); const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); };
    c.onpointermove = e => { if (!down) return; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); S._signed = true; };
    c.onpointerup = c.onpointercancel = () => { down = false; };
  },
  sigClear() { const c = $('#sig'); c.getContext('2d').clearRect(0, 0, c.width, c.height); S._signed = false; },
  signGo(id) {
    if (!S._signed) return say('יש לחתום');
    const c = $('#sig'), o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
    const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, 0, 0);
    const t = S.tasks.find(x => x.id === id), loan = { ...t.loan, sig: o.toDataURL('image/png'), signedAt: nowStr(), signedBy: S.me.id };
    if (loan.sig.length > 80000) return say('החתימה גדולה מדי, נסה שוב');
    act(() => R.saveWork(t, { loan }, 'signature'), 'החתימה נשמרה').then(() => window.openTask(id));
  },
  tplSave() {
    const title = $('#nt').value.trim(); if (!title) return say('חסרה כותרת');
    dialog(`<h2>שמירה כתבנית</h2><label>שם התבנית (למשל: הקמת אירוע)</label><input id="tpn"><button class="btn p" data-on="tplGo">שמירה</button>`);
    S._tpl = { title, description: $('#ndesc').value.trim(), urgency: $('#nu').value, requiresApproval: $('#nr').checked, checklist: parseChecks($('#nck').value), items: S.items.slice() };
  },
  tplGo() { const n = $('#tpn').value.trim(); if (!n) return say('חסר שם'); closeDlg(); const f = { name: n.slice(0, 80), ...S._tpl }; R.saveTemplate(f).then(async () => { say('התבנית נשמרה'); S.templates = (await getDocs(collection(db, 'templates'))).docs.map(d => ({ id: d.id, ...d.data() })); }).catch(e => say(heb(e))); },
  // ---- recurring
  recNew() { S.editR = null; S.recForm = true; V.recurring(); },
  recEdit(id) { S.editR = id; S.recForm = true; V.recurring(); },
  recForm(v) { S.recForm = v; V.recurring(); },
  recSave() {
    const r = S.editR ? S.recurring.find(x => x.id === S.editR) : null, d = dom($('#rdom').value), title = $('#rt').value.trim(), freq = $('#rfreq').value;
    if (!title || !d) return say('חסרים כותרת או תחום');
    const days = freq === 'daily' ? [] : freq === 'weekly' ? [...document.querySelectorAll('.rd:checked')].map(x => +x.value) : [...new Set(($('#rmd').value || '').split(',').map(x => parseInt(x, 10)).filter(x => x >= 1 && x <= 31))];
    if (freq !== 'daily' && !days.length) return say('יש לבחור ימים');
    const f = { title, description: $('#rdsc').value.trim(), urgency: $('#rurg').value, assigneeId: $('#rass').value || null, requiresApproval: r?.requiresApproval || false,
      checklist: parseChecks($('#rck').value), startTime: timeVal('rtime'), vehicleId: $('#rveh')?.value || null, freq, days, active: r ? r.active !== false : true };
    S.recForm = false; act(() => R.saveRecurring(r, f, d), 'הכלל נשמר. המשימות ייפתחו בכניסה הבאה של מנהל');
  },
  recTgl(id) {
    const r = S.recurring.find(x => x.id === id), d = dom(r.domainId); if (!d) return;
    const f = { title: r.title, description: r.description || '', urgency: r.urgency, assigneeId: r.assigneeId || null, requiresApproval: !!r.requiresApproval, checklist: r.checklist || [],
      startTime: r.startTime || null, vehicleId: r.vehicleId || null, freq: r.freq, days: r.days || [], active: !r.active };
    act(() => R.saveRecurring(r, f, d));
  },
  // ---- vehicle log
  async vLog(id) {
    const v = veh(id);
    dialog(`<h2>יומן רכב: ${esc(vLabel(v))}</h2><p><span class="m">טסט עד:</span> ${v.testExpiry ? fmtDay(v.testExpiry) : '—'} · <span class="m">ביטוח עד:</span> ${v.insuranceExpiry ? fmtDay(v.insuranceExpiry) : '—'}</p>
      <p><span class="m">טיפול הבא:</span> ${v.serviceKm ?? '—'} · <span class="m">קילומטראז' אחרון:</span> ${S.km[v.id] ?? '—'}</p>
      <h2>רישום חדש</h2>${sel('lgt', Object.entries(LOGT), 'km')}<label>קילומטראז'</label><input id="lgk" type="number" min="0"><label>הערה</label><input id="lgn"><button class="btn p" data-on="vLogAdd|${id}">הוספה</button>
      <h2>היסטוריה</h2><div id="lgl"><p class="m">טוען...</p></div>`);
    try { const l = await R.vehicleLog(v); $('#lgl').innerHTML = l.length ? l.map(e => `<p>${fmtFull(e.created)} · ${LOGT[e.type] || e.type}${e.km != null ? ' · ' + e.km + ' ק"מ' : ''}<br><span class="m" style="font-size:12px">${esc([un(e.by), e.note].filter(Boolean).join(' · '))}</span></p>`).join('') : '<p class="m">אין רישומים.</p>'; } catch (e) { $('#lgl').innerHTML = ''; }
  },
  vLogAdd(id) {
    const v = veh(id), t = $('#lgt').value, k = parseInt($('#lgk').value, 10), n = $('#lgn').value.trim();
    if (t === 'km' && !(k >= 0)) return say("חסר קילומטראז'");
    act(() => R.addLog(v, t, t === 'note' || !(k >= 0) ? null : k, n), 'נרשם').then(() => window.vLog(id));
  },
  S_adding: v => { S.adding = v; S.items = []; V.tasks(); }, S_addingStaff: v => { S.adding = v; V.staff(); },
  fuelGo(id, to) {
    const f = document.querySelector('input[name=fuel]:checked')?.value; if (!f) return say('יש לבחור תשובה');
    const t = S.tasks.find(x => x.id === id);
    const km = parseInt($('#fkm').value, 10);
    closeDlg(); act(() => R.finishVehicle(t, to, f, Number.isFinite(km) && km >= 0 ? km : null), f === 'low' ? 'הסטטוס עודכן. נפתחה משימת השלמת דלק למחר' : 'הסטטוס עודכן');
  },
  ppDlg(id) {
    const t = S.tasks.find(x => x.id === id);
    dialog(`<h2>העברה ליום אחר</h2><b>${esc(t.title)}</b><p class="m">המשימה נשארת אותה משימה, עם ההיסטוריה שלה. זמן הטיפול מתחיל מחדש ביום החדש${t.deadline ? ', והדד ליין זז באותו מספר ימים' : ''}.</p>
      <label>ליום</label><input type="date" id="ppd" min="${today()}" value="${addDays(today(), 1)}"><label>סיבה מוצדקת (חובה)</label><textarea id="ppr" rows="2"></textarea><button class="btn p" data-on="ppGo|${id}">העברה</button>`);
  },
  ppGo(id) {
    const d = $('#ppd').value, r = $('#ppr').value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < today()) return say('יש לבחור תאריך');
    if (!r) return say('נדרשת סיבה');
    closeDlg(); act(() => R.postpone(S.tasks.find(x => x.id === id), d, r), 'המשימה הועברה ל־' + fmtDay(d));
  },
  // upload: declaration first (automatic), then the file picker
  upStart(kindArg, id) {
    S._up = { kind: kindArg, id };
    dialog(`<h2 style="color:#EBC25E">הצהרה לפני העלאה</h2><p>המערכת מאושרת לחומר בלתי מסווג (בלמ״ס) בלבד.</p><p class="m">אין להעלות מסמכים, צילומי מסך או תמונות שמכילים מידע מסווג, מיקומים רגישים או פרטים אישיים שאינם נדרשים.</p>
      <label class="rad"><input type="checkbox" id="decl"> <b>אני מצהיר שהחומר שאני מעלה הוא בלתי מסווג</b></label>
      <input type="file" id="upf" accept="image/*" style="display:none" data-change="upFile"><button class="btn p" data-on="upPick">המשך לבחירת תמונה</button>`);
  },
  upPick() { if (!$('#decl').checked) return say('יש לסמן את ההצהרה'); $('#upf').click(); },
  async upFile() {
    const file = $('#upf').files[0], u = S._up; if (!file || !u) return;
    closeDlg();
    try {
      if (u.kind === 'task') {
        const t = S.tasks.find(x => x.id === u.id), d = await shrink(file, 1600, 850000);
        await act(() => R.addFile(t, 'תמונה_' + stamp() + '.jpg', d), 'התמונה צורפה');
        window.openTask(u.id);
      } else {
        const d = await shrink(file, 320, 150000);
        await act(() => R.setPhoto(u.id, d), 'התמונה עודכנה');
      }
    } catch (e) { say(heb(e)); }
  },
  rmPhoto() { act(() => R.setPhoto(S.me.id, null), 'התמונה הוסרה'); },
  bigImg(fid, tid) {
    const f = (S._files || []).find(x => x.id === fid); if (!f) return;
    dialog(`<img src="${esc(f.data)}" alt="" style="width:100%;border-radius:12px"><p class="m">${esc(un(f.by) + ' · ' + fmtTime(f.created) + ' · הוצהר כבלמ״ס')}</p><button class="btn" data-on="openTask|${tid}">חזרה למשימה</button>`);
  },
  delDlg(id) {
    const u = S.users.find(x => x.id === id), n = S.tasks.filter(t => t.assigneeId === id && isOpen(t)).length;
    dialog(`<h2 style="color:#E08A7E">מחיקת ${esc(u.name)}</h2><p>המשתמש יוסר מהאפליקציה ולא יוכל להיכנס יותר. אי אפשר לבטל את זה.</p>
      <p class="m">${n} משימות פתוחות שלו יישארו בלי מבצע, כדי שתקצה אותן מחדש. המשימות שביצע והיסטוריית הפעולות נשמרות עם השם שלו.</p><button class="btn p" data-on="delGo|${id}">מחיקה</button>`);
  },
  delGo(id) { closeDlg(); act(() => R.deleteUser(S.users.find(x => x.id === id)), 'המשתמש נמחק'); },
  vEdit(id) { S.editV = id || null; V.admin(); },
  vSave() {
    const sk = parseInt($('#vsk').value, 10);
    const f = { name: $('#vn').value.trim(), plate: $('#vp').value.trim(), code: $('#vc').value.trim(), fuelCode: $('#vf').value.trim(),
      testExpiry: $('#vte').value || null, insuranceExpiry: $('#vie').value || null, serviceKm: Number.isFinite(sk) && sk >= 0 ? sk : null };
    if (!f.name || !f.plate) return say('חסרים סוג רכב או מספר רכב');
    const v = S.editV ? veh(S.editV) : null; S.editV = null;
    act(() => R.saveVehicle(v, { ...f, active: v ? v.active !== false : true }), v ? 'הרכב עודכן' : 'הרכב נוסף');
  },
  vTgl(id) { const v = veh(id); act(() => R.saveVehicle(v, { name: v.name, plate: v.plate, code: v.code, fuelCode: v.fuelCode, active: !(v.active !== false), testExpiry: v.testExpiry || null, insuranceExpiry: v.insuranceExpiry || null, serviceKm: v.serviceKm ?? null })); },
  repApply() { S.rf = { who: $('#rw').value, role: $('#rr').value, root: $('#rd').value, stat: $('#rs').value, from: $('#rf1').value, to: $('#rf2').value }; V.reports(); },
  repClear() { S.rf = {}; V.reports(); },
  xlsFiltered() { download(xlsx([['משימות', taskRows(repList())]]), 'משימות_' + stamp() + '.xlsx'); },
  async xlsAll() { try { download(xlsx(await allSheets()), 'לוגיסטיקה_כל_המידע_' + stamp() + '.xlsx'); } catch (e) { say(heb(e)); } },
  mv(id, to) {
    const t = S.tasks.find(x => x.id === id);
    if (t.vehicleId && ['done', 'pending_approval'].includes(to) && !t.fuel) {
      const v = veh(t.vehicleId);
      return dialog(`<h2>סיום נסיעה – דיווח דלק</h2>${v ? `<p class="m">${esc(vLabel(v))}</p>` : ''}<p><b>האם יש מעל חצי מיכל דלק?</b></p>
        <label class="rad"><input type="radio" name="fuel" value="ok"> כן, יש מעל חצי מיכל</label><label class="rad"><input type="radio" name="fuel" value="refueled"> לא היה – תדלקתי</label>
        <label class="rad" style="color:#EBC25E"><input type="radio" name="fuel" value="low"> חסר דלק ולא הצלחתי לתדלק</label>
        <p class="m">אם חסר דלק, תיפתח אוטומטית משימת השלמת דלק למחר על אותו רכב. המנהל יכול להעביר אותה למבצע אחר.</p>
        <label>קילומטראז' בסיום הנסיעה (לא חובה)</label><input id="fkm" type="number" min="0"><button class="btn p" data-on="fuelGo|${id}|${to}">אישור וסיום</button>`);
    }
    if (NEED_NOTE.includes(to)) {
      dialog(`<h2>נימוק (חובה)</h2><textarea id="note" rows="3"></textarea><button class="btn p" data-on="mvNote|${id}|${to}">אישור</button>`);
    } else act(() => R.move(t, to, ''), 'הסטטוס עודכן');
  },
  mvNote(id, to) {
    const n = $('#note').value.trim(); if (!n) return say('נדרש נימוק');
    closeDlg(); act(() => R.move(S.tasks.find(x => x.id === id), to, n), 'הסטטוס עודכן');
  },
  newTask(staffArg) {
    const staff = staffArg === 'staff', d = dom($('#nd')?.value), title = $('#nt').value, v = $('#nv')?.value || null;
    if (!title.trim() || !d) return say('חסרים כותרת או תחום');
    if (staff && !$('#na').value) return say('יש לבחור איש סגל');
    if (isVehDom(d.id) && !v && S.vehicles.some(x => x.active)) return say('במשימת רכב יש לבחור רכב');
    const sd = dateVal('ndate'), st = timeVal('ntime'), dl = dlVal('ndl'), e = dlErr(sd, st, dl);
    if (e) return say(e);
    act(async () => {
      await R.createTask({ title, description: $('#ndesc').value, domain: d, urgency: $('#nu').value, assigneeId: $('#na').value || null, requiresApproval: $('#nr').checked, startDate: sd, startTime: st, deadline: dl, vehicleId: v, staffTask: staff,
        checklist: parseChecks($('#nck')?.value || ''), items: staff ? [] : S.items.map(i => ({ ...i, returned: false, returnedAt: null, returnedBy: null })) });
      S.adding = false; S.items = [];
    }, sd ? 'המשימה תוכננה ל־' + fmtDay(sd) + (st ? ' ' + st : '') : 'המשימה נוצרה');
  },
  async openTask(id) {
    const t = S.tasks.find(x => x.id === id), can = canManage(t) && isOpen(t);
    const who = t.staffTask ? staffPeople() : assignable(dom(t.domainId));
    const line = (k, v) => v ? `<p><span class="m">${k}:</span> ${esc(v)}</p>` : '';
    dialog(`<h2>${esc(t.title)}</h2>${tags(t)}${t.description ? `<p>${esc(t.description)}</p>` : ''}
      ${line('תחום', dn(t.domainId))}${line('תאריך ביצוע', t.startDate ? startLabel(t) + ' · ' + dowOf(t.startDate) : 'מיידי')}${line('דד ליין', dlLabel(t))}${line('מבצע', un(t.assigneeId) || 'ללא')}${t.staffTask ? line('סוג', 'משימת סגל · ניתנה על ידי ' + un(t.creatorId)) : ''}
      ${vehInfo(veh(t.vehicleId))}${line('דיווח דלק', FUEL[t.fuel] || '')}${t.fuelFor ? '<p class="m">נפתחה אוטומטית אחרי דיווח על חוסר דלק.</p>' : ''}
      ${line('נוצרה', fmtTime(t.created) + (un(t.creatorId) ? ' · ' + un(t.creatorId) : ''))}${line('עודכנה', fmtTime(t.updated))}${line('נדרש אישור מנהל', t.requiresApproval ? 'כן' : '')}${line('נימוק אחרון', t.note)}
      ${can ? `<hr style="border-color:var(--line)"><h2>עריכה</h2>${dateField('edate', t.startDate)}${timeField('etime', t.startTime)}${dlField('edl', t.deadline)}${vehField('ev', t.domainId, t.vehicleId)}<label>דחיפות</label>${sel('eu', Object.entries(UR), t.urgency)}
      <label>מבצע</label>${sel('ea', [['', 'ללא'], ...who.map(u => [u.id, u.name])], t.assigneeId || '')}<button class="btn p" data-on="saveTask|${t.id}">שמירת שינויים</button>` : ''}
      ${workHtml(t)}
      <hr style="border-color:var(--line)"><h2>תמונות</h2><div id="files" class="files"><p class="m">טוען...</p></div><button class="btn" data-on="upStart|task|${t.id}">+ צירוף תמונה</button>
      <div id="hist"></div>`);
    R.files(t).then(l => { const el = $('#files'); if (el) el.innerHTML = l.length ? l.map(f => `<img src="${esc(f.data)}" alt="${esc(f.name)}" title="${esc(un(f.by) + ' · ' + fmtTime(f.created) + ' · הוצהר כבלמ״ס')}" data-on="bigImg|${f.id}|${t.id}">`).join('') : '<p class="m">אין תמונות.</p>'; S._files = l; }).catch(() => { const el = $('#files'); if (el) el.innerHTML = ''; });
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
    const v = $('#ev') ? ($('#ev').value || null) : t.vehicleId;
    if (v !== t.vehicleId) ch.vehicleId = v;
    closeDlg(); if (Object.keys(ch).length) act(() => R.editTask(t, ch), 'המשימה עודכנה');
  },
  newIntake() {
    const d = dom($('#ido').value), title = $('#it').value;
    if (!title.trim() || !d) return say('חסרים כותרת או תחום');
    act(() => R.createIntake({ title, details: $('#idt').value, source: $('#is').value, domain: d }), 'הבקשה נשלחה');
  },
  apDlg(id) {
    const r = S.intake.find(x => x.id === id), d = dom(r.domainId);
    dialog(`<h2>הפיכה למשימה</h2><b>${esc(r.title)}</b><label>דחיפות</label>${sel('au', Object.entries(UR), 'normal')}<label>מבצע</label>${sel('aa', [['', 'ללא'], ...assignable(d).map(u => [u.id, u.name])], '')}${dateField('adate', null)}${timeField('atime', null)}${dlField('adl', null)}${vehField('av', r.domainId, null)}<button class="btn p" data-on="apGo|${id}">אישור</button>`);
  },
  apGo(id) {
    const r = S.intake.find(x => x.id === id), d = dom(r.domainId), u = $('#au').value, a = $('#aa').value || null, sd = dateVal('adate');
    const st = timeVal('atime'), dl = dlVal('adl'), e = dlErr(sd, st, dl);
    if (e) return say(e);
    const v = $('#av')?.value || null;
    closeDlg(); if (d) act(() => R.approve(r, d, u, a, sd, st, dl, v), 'נוצרה משימה');
  },
  rj(id) { dialog(`<h2>נימוק דחייה (חובה)</h2><textarea id="rn" rows="3"></textarea><button class="btn p" data-on="rjGo|${id}">דחייה</button>`); },
  rjGo(id) { const n = $('#rn').value.trim(); if (!n) return say('נדרש נימוק'); closeDlg(); act(() => R.reject(S.intake.find(x => x.id === id), n), 'הבקשה נדחתה'); },
  solDlg(uid) {
    const u = S.users.find(x => x.id === uid), l = S.tasks.filter(t => t.assigneeId === uid);
    dialog(`<div style="display:flex;gap:10px;align-items:center">${avatar(u, 48)}<div><h2 style="margin:0">${esc(u.name)}</h2><span class="m">${ROLES[u.role]}</span></div></div>${l.length ? l.map(t => `<p><b>${esc(t.title)}</b><br>${tags(t)}</p>`).join('') : '<p class="m">אין משימות.</p>'}`);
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
