// Security-rules penetration tests. Run against the Firestore emulator (never production):
//   npx firebase emulators:exec --only firestore --project demo-logi "node --test tests/"
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertFails, assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch, serverTimestamp, Timestamp,
} from 'firebase/firestore';

let env;
const T0 = Timestamp.fromDate(new Date('2026-01-01T00:00:00Z'));
const paths = { d1: ['d1'], d1a: ['d1', 'd1a'], d2: ['d2'] };
const pf = d => ({ p0: paths[d][0] ?? null, p1: paths[d][1] ?? null, p2: null, p3: null });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-logi',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});
after(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'meta/setup'), { by: 'admin' });
    for (const [id, p] of Object.entries(paths)) {
      await setDoc(doc(db, 'domains', id), { name: id, parentId: p.length > 1 ? p[p.length - 2] : null, path: p, hidden: false });
    }
    const u = (id, role, domainIds, active = true) => setDoc(doc(db, 'users', id), { username: id, name: id, role, active, domainIds, created: T0 });
    await u('admin', 'superadmin', []);
    await u('mgr', 'domain_manager', ['d1']);
    await u('mgr2', 'domain_manager', ['d2']);
    await u('sol1', 'soldier', ['d1a']);
    await u('sol2', 'soldier', ['d2']);
    await u('gone', 'soldier', ['d1a'], false);
    const t = (id, d, assigneeId, extra = {}) => setDoc(doc(db, 'tasks', id), {
      title: id, description: '', domainId: d, urgency: 'normal', status: 'new', requiresApproval: false,
      creatorId: 'mgr', assigneeId, startDate: null, note: '', intakeId: null, created: T0, updated: T0, lastAudit: 'x', ...pf(d), ...extra,
    });
    await t('t1', 'd1a', 'sol1');
    await t('t2', 'd2', 'sol2');
    await t('t3', 'd1a', 'sol1', { status: 'in_progress', requiresApproval: true });
    await setDoc(doc(db, 'intake', 'i2'), { title: 'i2', details: '', source: '', domainId: 'd2', status: 'new', createdBy: 'sol2', created: T0, decisionNote: '', taskId: null, lastAudit: 'x', ...pf('d2') });
    await setDoc(doc(db, 'audit', 'old'), { ts: T0, uid: 'admin', action: 'login', entity: 'user', entityId: 'admin', before: null, after: null, result: 'ok' });
  });
});

const as = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const auditOf = (db, b, uid, entity, entityId, extra = {}) => {
  const r = doc(collection(db, 'audit'));
  b.set(r, { ts: serverTimestamp(), uid, action: entity + '.x', entity, entityId, before: null, after: null, result: 'ok', ...extra });
  return r.id;
};
/** A change in a batch together with its audit record (the legitimate way). */
const audited = async (uid, entity, path, data, mode = 'update', auditExtra = {}) => {
  const db = as(uid), b = writeBatch(db), id = path.split('/')[1];
  const a = auditOf(db, b, uid, entity, id, auditExtra);
  const r = doc(db, path);
  mode === 'set' ? b.set(r, { ...data, lastAudit: a }) : b.update(r, { ...data, lastAudit: a });
  return b.commit();
};
const newTask = (d, assigneeId, extra = {}) => ({
  title: 'new', description: '', domainId: d, urgency: 'normal', status: 'new', requiresApproval: false, creatorId: 'mgr',
  assigneeId, startDate: null, note: '', intakeId: null, created: serverTimestamp(), updated: serverTimestamp(), ...pf(d), ...extra,
});

// ---------- anonymous / outsiders ----------
test('anonymous cannot read anything except the setup flag', async () => {
  const db = as(null);
  await assertSucceeds(getDoc(doc(db, 'meta/setup')));
  for (const c of ['tasks', 'users', 'audit', 'intake', 'domains']) await assertFails(getDocs(collection(db, c)));
  await assertFails(getDoc(doc(db, 'users/admin')));
});
test('signed-in stranger (no user record) gets nothing', async () => {
  const db = as('stranger');
  await assertFails(getDocs(collection(db, 'tasks')));
  await assertFails(getDocs(collection(db, 'users')));
  await assertFails(getDocs(collection(db, 'domains')));
});
test('stranger cannot make himself super-admin after setup', async () => {
  const db = as('stranger'), b = writeBatch(db);
  const a = auditOf(db, b, 'stranger', 'user', 'stranger');
  b.set(doc(db, 'users/stranger'), { username: 'stranger', name: 'x', role: 'superadmin', active: true, domainIds: [], created: serverTimestamp(), lastAudit: a });
  await assertFails(b.commit());
});
test('setup flag cannot be deleted or rewritten', async () => {
  await assertFails(deleteDoc(doc(as('admin'), 'meta/setup')));
  await assertFails(setDoc(doc(as('admin'), 'meta/setup'), { by: 'x' }));
});
test('first-run bootstrap works only once', async () => {
  await env.withSecurityRulesDisabled(ctx => deleteDoc(doc(ctx.firestore(), 'meta/setup')));
  const boot = uid => {
    const db = as(uid), b = writeBatch(db), a = auditOf(db, b, uid, 'user', uid);
    b.set(doc(db, 'users', uid), { username: uid, name: uid, role: 'superadmin', active: true, domainIds: [], created: serverTimestamp(), lastAudit: a });
    b.set(doc(db, 'meta/setup'), { by: uid });
    return b.commit();
  };
  await assertSucceeds(boot('first'));
  await assertFails(boot('second'));
});

// ---------- soldier ----------
test('soldier sees only his own tasks', async () => {
  const db = as('sol1');
  await assertSucceeds(getDocs(query(collection(db, 'tasks'), where('assigneeId', '==', 'sol1'))));
  await assertFails(getDocs(collection(db, 'tasks')));
  await assertFails(getDocs(query(collection(db, 'tasks'), where('assigneeId', '==', 'sol2'))));
  await assertFails(getDoc(doc(db, 'tasks/t2')));
  await assertFails(getDocs(query(collection(db, 'tasks'), where('p0', '==', 'd1'))));
});
test('soldier cannot read users, intake list or the audit log', async () => {
  const db = as('sol1');
  await assertSucceeds(getDoc(doc(db, 'users/sol1')));
  await assertFails(getDoc(doc(db, 'users/admin')));
  await assertFails(getDocs(collection(db, 'intake')));
  await assertFails(getDocs(collection(db, 'audit')));
});
test('soldier moves his task only along allowed steps', async () => {
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'done', updated: serverTimestamp() }));
  await assertSucceeds(audited('sol1', 'task', 'tasks/t1', { status: 'in_progress', updated: serverTimestamp() }));
  // requires approval: may only send for approval, not close
  await assertFails(audited('sol1', 'task', 'tasks/t3', { status: 'done', updated: serverTimestamp() }));
  await assertSucceeds(audited('sol1', 'task', 'tasks/t3', { status: 'pending_approval', updated: serverTimestamp() }));
});
test('soldier cannot touch someone else\'s task or change other fields', async () => {
  await assertFails(audited('sol1', 'task', 'tasks/t2', { status: 'in_progress', updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'in_progress', title: 'hacked', updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'in_progress', assigneeId: 'sol2', updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'in_progress', startDate: '2030-01-01', updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'in_progress', deadline: '2030-01-01T12:00', updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'in_progress', startTime: '08:00', updated: serverTimestamp() }));
});
test('soldier cannot create tasks or raise his own role', async () => {
  await assertFails(audited('sol1', 'task', 'tasks/nx', newTask('d1a', 'sol1', { creatorId: 'sol1' }), 'set'));
  await assertFails(audited('sol1', 'user', 'users/sol1', { role: 'superadmin' }));
  await assertFails(updateDoc(doc(as('sol1'), 'users/sol1'), { role: 'superadmin' }));
});
test('soldier can submit intake, but not pre-approved or in a fake domain path', async () => {
  const base = { title: 'req', details: '', source: '', domainId: 'd1a', status: 'new', createdBy: 'sol1', created: serverTimestamp(), decisionNote: '', taskId: null, ...pf('d1a') };
  await assertSucceeds(audited('sol1', 'intake', 'intake/a1', base, 'set'));
  await assertFails(audited('sol1', 'intake', 'intake/a2', { ...base, status: 'approved' }, 'set'));
  await assertFails(audited('sol1', 'intake', 'intake/a3', { ...base, p0: 'd2' }, 'set'));
  await assertFails(audited('sol1', 'intake', 'intake/a4', { ...base, createdBy: 'sol2' }, 'set'));
});

// ---------- audit log integrity ----------
test('every change must carry its own audit record', async () => {
  // no audit at all
  await assertFails(updateDoc(doc(as('sol1'), 'tasks/t1'), { status: 'in_progress', updated: serverTimestamp(), lastAudit: 'old' }));
  // audit about a different item
  const db = as('sol1'), b = writeBatch(db), a = auditOf(db, b, 'sol1', 'task', 't2');
  b.update(doc(db, 'tasks/t1'), { status: 'in_progress', updated: serverTimestamp(), lastAudit: a });
  await assertFails(b.commit());
});
test('audit log is append-only and cannot be forged', async () => {
  const db = as('admin');
  await assertFails(updateDoc(doc(db, 'audit/old'), { action: 'nothing' }));
  await assertFails(deleteDoc(doc(db, 'audit/old')));
  // forged author
  await assertFails(setDoc(doc(db, 'audit/f1'), { ts: serverTimestamp(), uid: 'mgr', action: 'x', entity: 'x', entityId: 'x', before: null, after: null, result: 'ok' }));
  // back-dated
  await assertFails(setDoc(doc(db, 'audit/f2'), { ts: T0, uid: 'admin', action: 'x', entity: 'x', entityId: 'x', before: null, after: null, result: 'ok' }));
  // extra fields
  await assertFails(setDoc(doc(db, 'audit/f3'), { ts: serverTimestamp(), uid: 'admin', action: 'x', entity: 'x', entityId: 'x', before: null, after: null, result: 'ok', evil: 1 }));
});

// ---------- domain manager ----------
test('manager sees his domain and everything under it, nothing else', async () => {
  const db = as('mgr');
  await assertSucceeds(getDocs(query(collection(db, 'tasks'), where('p0', '==', 'd1'))));
  await assertFails(getDocs(query(collection(db, 'tasks'), where('p0', '==', 'd2'))));
  await assertSucceeds(getDoc(doc(db, 'tasks/t1')));
  await assertFails(getDoc(doc(db, 'tasks/t2')));
  await assertFails(getDocs(collection(db, 'tasks')));
  await assertFails(getDocs(query(collection(db, 'intake'), where('p0', '==', 'd2'))));
});
test('manager creates tasks (also planned for a future date) only inside his scope', async () => {
  await assertSucceeds(audited('mgr', 'task', 'tasks/n1', newTask('d1a', 'sol1', { startDate: '2027-01-15' }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n2', newTask('d2', null), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n3', newTask('d1a', 'sol2'), 'set')); // assignee outside scope
  await assertFails(audited('mgr', 'task', 'tasks/n4', newTask('d1a', null, { p0: 'd2' }), 'set')); // forged path
  await assertFails(audited('mgr', 'task', 'tasks/n5', newTask('d1a', null, { startDate: 'tomorrow' }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n6', newTask('d1a', null, { status: 'done' }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n7', newTask('d1a', null, { creatorId: 'admin' }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n8', newTask('d1a', 'gone'), 'set')); // inactive assignee
});
test('manager status changes: note required where needed, no reopening', async () => {
  await assertFails(audited('mgr', 'task', 'tasks/t1', { status: 'rejected', note: '', updated: serverTimestamp() }));
  await assertSucceeds(audited('mgr', 'task', 'tasks/t1', { status: 'rejected', note: 'לא רלוונטי', updated: serverTimestamp() }));
  await assertFails(audited('mgr', 'task', 'tasks/t1', { status: 'in_progress', updated: serverTimestamp() }));
  await assertFails(audited('mgr', 'task', 'tasks/t1', { title: 'edit after close', updated: serverTimestamp() }));
  await assertFails(audited('mgr', 'task', 'tasks/t2', { status: 'done', updated: serverTimestamp() }));
});
test('manager can reschedule an open task in scope', async () => {
  await assertSucceeds(audited('mgr', 'task', 'tasks/t1', { startDate: '2027-02-01', updated: serverTimestamp() }));
  await assertFails(audited('mgr', 'task', 'tasks/t1', { domainId: 'd2', updated: serverTimestamp() }));
  await assertFails(audited('mgr', 'task', 'tasks/t1', { creatorId: 'admin', updated: serverTimestamp() }));
});
test('manager sets start time and deadline; bad formats are refused', async () => {
  await assertSucceeds(audited('mgr', 'task', 'tasks/n9', newTask('d1a', 'sol1', { startDate: '2027-01-15', startTime: '08:30', deadline: '2027-01-16T14:00' }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n10', newTask('d1a', null, { startTime: '25:00' }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/n11', newTask('d1a', null, { deadline: 'tomorrow' }), 'set'));
  await assertSucceeds(audited('mgr', 'task', 'tasks/t1', { deadline: '2027-02-01T16:00', startTime: '09:00', updated: serverTimestamp() }));
  await assertSucceeds(audited('mgr', 'task', 'tasks/t1', { deadline: null, updated: serverTimestamp() }));
  await assertFails(audited('mgr', 'task', 'tasks/t1', { deadline: 12, updated: serverTimestamp() }));
});
test('manager cannot manage users or domains, nor approve intake outside scope', async () => {
  await assertFails(audited('mgr', 'user', 'users/sol1', { role: 'domain_manager' }));
  await assertFails(audited('mgr', 'user', 'users/mgr', { domainIds: ['d1', 'd2'] }));
  await assertFails(audited('mgr', 'domain', 'domains/x', { name: 'x', parentId: null, path: ['x'], hidden: false }, 'set'));
  await assertFails(audited('mgr', 'intake', 'intake/i2', { status: 'rejected', decisionNote: 'no' }));
});
test('manager of the right domain approves intake only with a matching task', async () => {
  const db = as('mgr2'), b = writeBatch(db);
  const tr = doc(collection(db, 'tasks')), a1 = auditOf(db, b, 'mgr2', 'task', tr.id);
  b.set(tr, { ...newTask('d2', 'sol2', { creatorId: 'mgr2', intakeId: 'i2' }), lastAudit: a1 });
  const a2 = auditOf(db, b, 'mgr2', 'intake', 'i2');
  b.update(doc(db, 'intake/i2'), { status: 'approved', taskId: tr.id, lastAudit: a2 });
  await assertSucceeds(b.commit());
});
test('approving intake by pointing at an unrelated task is refused', async () => {
  await assertFails(audited('mgr2', 'intake', 'intake/i2', { status: 'approved', taskId: 't2' }));
});

// ---------- super-admin ----------
test('super-admin manages users but cannot lock himself out', async () => {
  await assertSucceeds(audited('admin', 'user', 'users/sol1', { role: 'domain_manager' }));
  await assertFails(audited('admin', 'user', 'users/admin', { active: false }));
  await assertFails(audited('admin', 'user', 'users/admin', { role: 'soldier' }));
  await assertFails(audited('admin', 'user', 'users/sol1', { username: 'renamed' }));
});
test('domains: max 4 levels and a correct path', async () => {
  await assertSucceeds(audited('admin', 'domain', 'domains/x1', { name: 'x', parentId: 'd1a', path: ['d1', 'd1a', 'x1'], hidden: false }, 'set'));
  await assertFails(audited('admin', 'domain', 'domains/x2', { name: 'x', parentId: 'd1a', path: ['d2', 'x2'], hidden: false }, 'set'));
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'domains/l4'), { name: 'l4', parentId: 'l3', path: ['d1', 'd1a', 'l3', 'l4'], hidden: false }));
  await assertFails(audited('admin', 'domain', 'domains/l5', { name: 'x', parentId: 'l4', path: ['d1', 'd1a', 'l3', 'l4', 'l5'], hidden: false }, 'set'));
});
test('nothing can ever be deleted', async () => {
  for (const p of ['tasks/t1', 'users/sol1', 'domains/d1', 'intake/i2']) await assertFails(deleteDoc(doc(as('admin'), p)));
});

// ---------- deactivated account ----------
test('deactivated user is locked out completely', async () => {
  const db = as('gone');
  await assertFails(getDocs(query(collection(db, 'tasks'), where('assigneeId', '==', 'gone'))));
  await assertFails(getDocs(collection(db, 'domains')));
  await assertFails(audited('gone', 'intake', 'intake/g1', { title: 'x', details: '', source: '', domainId: 'd1a', status: 'new', createdBy: 'gone', created: serverTimestamp(), decisionNote: '', taskId: null, ...pf('d1a') }, 'set'));
});

// ---------- replace account (forgotten password) ----------
test('super-admin replaces an account: new user, open tasks moved, old one deactivated', async () => {
  await assertSucceeds(audited('admin', 'user', 'users/sol1b', { username: 'sol1b', name: 'sol1', role: 'soldier', active: true, domainIds: ['d1a'], created: serverTimestamp() }, 'set'));
  const db = as('admin'), b = writeBatch(db);
  const a1 = auditOf(db, b, 'admin', 'task', 't1');
  b.update(doc(db, 'tasks/t1'), { assigneeId: 'sol1b', updated: serverTimestamp(), lastAudit: a1 });
  const a2 = auditOf(db, b, 'admin', 'user', 'sol1');
  b.update(doc(db, 'users/sol1'), { active: false, lastAudit: a2 });
  await assertSucceeds(b.commit());
});
test('a manager cannot replace accounts', async () => {
  await assertFails(audited('mgr', 'user', 'users/x9', { username: 'x9', name: 'x', role: 'soldier', active: true, domainIds: ['d1a'], created: serverTimestamp() }, 'set'));
  await assertFails(audited('mgr', 'user', 'users/sol1', { active: false }));
});

// ---------- delete user, photos ----------
test('super-admin deletes a user (kept for history, can never come back); not himself', async () => {
  await assertSucceeds(audited('admin', 'user', 'users/sol1', { active: false, deleted: true }));
  await assertFails(audited('admin', 'user', 'users/sol1', { active: true }));
  await assertFails(audited('admin', 'user', 'users/sol2', { deleted: true }));          // still active
  await assertFails(audited('admin', 'user', 'users/admin', { active: false, deleted: true }));
  await assertFails(audited('mgr', 'user', 'users/sol1', { active: false, deleted: true }));
});
test('everyone sets only his own profile photo, small JPEG only', async () => {
  const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(1000);
  await assertSucceeds(audited('sol1', 'user', 'users/sol1', { photo: jpg }));
  await assertFails(audited('sol1', 'user', 'users/sol2', { photo: jpg }));
  await assertFails(audited('sol1', 'user', 'users/sol1', { photo: jpg, role: 'superadmin' }));
  await assertFails(audited('sol1', 'user', 'users/sol1', { photo: 'data:text/html;base64,AAAA' }));
  await assertFails(audited('sol1', 'user', 'users/sol1', { photo: 'data:image/jpeg;base64,' + 'A'.repeat(210000) }));
  await assertSucceeds(audited('admin', 'user', 'users/sol2', { photo: jpg }));
});

// ---------- staff tasks ----------
test('manager gives a staff task to a manager of another domain; soldiers cannot get staff tasks', async () => {
  await assertSucceeds(audited('mgr', 'task', 'tasks/s1', newTask('d1', 'mgr2', { staffTask: true }), 'set'));
  await assertFails(audited('mgr', 'task', 'tasks/s2', newTask('d1', 'sol1', { staffTask: true }), 'set'));
  // the receiving manager sees and works it, the giver manages it
  await assertSucceeds(getDoc(doc(as('mgr2'), 'tasks/s1')));
  await assertSucceeds(audited('mgr2', 'task', 'tasks/s1', { status: 'in_progress', updated: serverTimestamp() }));
  await assertSucceeds(audited('mgr', 'task', 'tasks/s1', { urgency: 'high', updated: serverTimestamp() }));
  await assertFails(getDoc(doc(as('sol2'), 'tasks/s1')));
});

// ---------- vehicles and fuel ----------
test('only the super-admin manages vehicles; everyone active can read them', async () => {
  const v = { name: 'טויוטה', plate: '12-345-67', code: 'A1', fuelCode: '9911', active: true };
  await assertSucceeds(audited('admin', 'vehicle', 'vehicles/v1', v, 'set'));
  await assertFails(audited('mgr', 'vehicle', 'vehicles/v2', v, 'set'));
  await assertSucceeds(getDoc(doc(as('sol1'), 'vehicles/v1')));
  await assertFails(getDoc(doc(as('gone'), 'vehicles/v1')));
});
test('driver must report fuel when finishing a vehicle task, and may open the refuel task', async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'vehicles/v1'), { name: 'v', plate: '1', code: '1', fuelCode: '1', active: true });
    await updateDoc(doc(db, 'tasks/t1'), { status: 'in_progress', vehicleId: 'v1' });
  });
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'done', updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { status: 'done', fuel: 'empty', updated: serverTimestamp() }));
  const db = as('sol1'), b = writeBatch(db);
  const a1 = auditOf(db, b, 'sol1', 'task', 't1');
  b.update(doc(db, 'tasks/t1'), { status: 'done', fuel: 'low', updated: serverTimestamp(), lastAudit: a1 });
  const a2 = auditOf(db, b, 'sol1', 'task', 'fuel_t1');
  b.set(doc(db, 'tasks/fuel_t1'), { ...newTask('d1a', 'sol1', { creatorId: 'sol1', vehicleId: 'v1', fuelFor: 't1', startDate: '2027-01-02', urgency: 'high' }), lastAudit: a2 });
  await assertSucceeds(b.commit());
  // a soldier cannot open other tasks, nor a refuel task without reporting low fuel
  await assertFails(audited('sol1', 'task', 'tasks/fuel_t3', newTask('d1a', 'sol1', { creatorId: 'sol1', vehicleId: 'v1', fuelFor: 't3' }), 'set'));
  await assertFails(audited('sol1', 'task', 'tasks/x1', newTask('d1a', 'sol1', { creatorId: 'sol1', vehicleId: 'v1', fuelFor: 't1' }), 'set'));
});

// ---------- task photos ----------
test('task photos: assignee and managers upload with the unclassified declaration; outsiders cannot', async () => {
  const f = (by, extra = {}) => ({ name: 'p.jpg', mime: 'image/jpeg', data: 'data:image/jpeg;base64,AAAA', by, created: serverTimestamp(), declared: true, ...extra });
  const up = async (uid, data, fid) => { const db = as(uid), b = writeBatch(db); const a = auditOf(db, b, uid, 'task', 't1'); b.set(doc(db, 'tasks/t1/files/' + fid), { ...data, lastAudit: a }); return b.commit(); };
  await assertSucceeds(up('sol1', f('sol1'), 'f2'));
  await assertSucceeds(up('mgr', f('mgr'), 'f3'));
  await assertFails(up('sol2', f('sol2'), 'f4'));
  await assertFails(up('sol1', f('sol1', { declared: false }), 'f5'));
  await assertFails(up('sol1', f('sol1', { mime: 'application/pdf' }), 'f6'));
  await assertSucceeds(getDocs(collection(as('sol1'), 'tasks/t1/files')));
  await assertFails(getDocs(collection(as('sol2'), 'tasks/t1/files')));
  await assertFails(deleteDoc(doc(as('admin'), 'tasks/t1/files/f2')));
});
test('manager lists the staff tasks he gave, across domains', async () => {
  await assertSucceeds(audited('mgr', 'task', 'tasks/s9', newTask('d1', 'mgr2', { staffTask: true }), 'set'));
  await assertSucceeds(getDocs(query(collection(as('mgr'), 'tasks'), where('creatorId', '==', 'mgr'), where('staffTask', '==', true))));
  await assertSucceeds(getDocs(query(collection(as('mgr2'), 'tasks'), where('assigneeId', '==', 'mgr2'))));
});

// ---------- equipment, loans, checklist ----------
test('assignee ticks the checklist, issues equipment, takes a signature and marks returns', async () => {
  await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'tasks/t1'), { checklist: [{ t: 'a', done: false }, { t: 'b', done: false }] }));
  const items = [{ name: 'שולחן', qty: 10, kind: 'loan', returned: false }, { name: 'מזלגות', qty: 200, kind: 'consumable' }];
  const loan = { name: 'דני', unit: 'אגף ב', phone: '050', due: '2027-01-03', sig: 'data:image/png;base64,AAAA', signedAt: '2027-01-01T10:00' };
  await assertSucceeds(audited('sol1', 'task', 'tasks/t1', { checklist: [{ t: 'a', done: true }, { t: 'b', done: false }], items, loan, updated: serverTimestamp() }));
  await assertSucceeds(audited('sol1', 'task', 'tasks/t1', { items: [{ ...items[0], returned: true }, items[1]], updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { checklist: [{ t: 'a', done: true }], updated: serverTimestamp() }));       // cannot drop items
  await assertFails(audited('sol1', 'task', 'tasks/t1', { loan: { ...loan, sig: 'data:text/html;base64,AA' }, updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t1', { loan: { ...loan, extra: 1 }, updated: serverTimestamp() }));
  await assertFails(audited('sol1', 'task', 'tasks/t2', { items, updated: serverTimestamp() }));                                     // not his task
  await assertFails(audited('sol1', 'task', 'tasks/t1', { items, urgency: 'critical', updated: serverTimestamp() }));
  await assertSucceeds(audited('mgr', 'task', 'tasks/n20', newTask('d1a', 'sol1', { checklist: [{ t: 'x', done: false }], items, loan: null }), 'set'));
});

// ---------- templates, recurring, vehicle log ----------
test('templates: staff only', async () => {
  const t = { name: 'אירוע', title: 'הקמת אירוע', description: '', urgency: 'normal', requiresApproval: false, checklist: [], items: [] };
  await assertSucceeds(audited('mgr', 'template', 'templates/tp1', { ...t, createdBy: 'mgr' }, 'set'));
  await assertFails(audited('sol1', 'template', 'templates/tp2', { ...t, createdBy: 'sol1' }, 'set'));
  await assertFails(getDocs(collection(as('sol1'), 'templates')));
  await assertFails(deleteDoc(doc(as('mgr2'), 'templates/tp1')));
  await assertSucceeds(deleteDoc(doc(as('mgr'), 'templates/tp1')));
});
test('recurring rules: managers inside their scope; generated tasks carry the rule id', async () => {
  const r = { title: 'בדיקת רכבים', description: '', domainId: 'd1a', urgency: 'normal', assigneeId: 'sol1', requiresApproval: false, checklist: [],
    startTime: '08:00', vehicleId: null, freq: 'weekly', days: [0], active: true, lastGen: null, createdBy: 'mgr', ...pf('d1a') };
  await assertSucceeds(audited('mgr', 'recurring', 'recurring/r1', r, 'set'));
  await assertFails(audited('mgr2', 'recurring', 'recurring/r2', { ...r, createdBy: 'mgr2' }, 'set'));
  await assertFails(audited('mgr', 'recurring', 'recurring/r3', { ...r, freq: 'hourly' }, 'set'));
  await assertSucceeds(audited('mgr', 'recurring', 'recurring/r1', { lastGen: '2027-01-10' }));
  await assertFails(getDoc(doc(as('mgr2'), 'recurring/r1')));
  await assertSucceeds(audited('mgr', 'task', 'tasks/rec_r1_2027-01-10', newTask('d1a', 'sol1', { recurringId: 'r1', startDate: '2027-01-10' }), 'set'));
});
test('vehicle log: any active user appends readings; nobody edits; super sets expiry dates', async () => {
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'vehicles/v1'), { name: 'v', plate: '1', code: '1', fuelCode: '1', active: true }));
  const up = async (uid, data, lid) => { const db = as(uid), b = writeBatch(db); const a = auditOf(db, b, uid, 'vehicle', 'v1'); b.set(doc(db, 'vehicles/v1/log/' + lid), { ...data, lastAudit: a }); return b.commit(); };
  const e = by => ({ type: 'km', km: 12345, date: '2027-01-01', note: '', by, created: serverTimestamp(), taskId: 't1' });
  await assertSucceeds(up('sol1', e('sol1'), 'l1'));
  await assertFails(up('sol1', e('mgr'), 'l2'));
  await assertFails(up('sol1', { ...e('sol1'), km: -5 }, 'l3'));
  await assertFails(up('gone', e('gone'), 'l4'));
  await assertFails(deleteDoc(doc(as('admin'), 'vehicles/v1/log/l1')));
  await assertSucceeds(audited('admin', 'vehicle', 'vehicles/v1', { name: 'v', plate: '1', code: '1', fuelCode: '1', active: true, testExpiry: '2027-05-01', insuranceExpiry: '2027-06-01', serviceKm: 20000 }, 'set'));
  await assertFails(audited('admin', 'vehicle', 'vehicles/v1', { name: 'v', plate: '1', code: '1', fuelCode: '1', active: true, testExpiry: 'soon' }, 'set'));
});
