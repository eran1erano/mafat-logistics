// Black-box probe of the LIVE project, as an outside attacker who only has the public API key.
// Reads/writes nothing real: every write attempt is expected to be refused. A throwaway sign-in
// account is created for the authenticated checks and deleted at the end.
const KEY = process.env.FB_KEY, P = 'mafat-logistics';
const FS = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
const results = [];
const rec = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const hdr = tok => ({ 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) });
const denied = s => s === 403 || s === 401;

async function probe(tok, who) {
  for (const c of ['users', 'tasks', 'audit', 'intake', 'domains']) {
    const r = await fetch(`${FS}/${c}?pageSize=1`, { headers: hdr(tok) });
    rec(`${who}: list ${c} is refused`, denied(r.status), 'HTTP ' + r.status);
  }
  const w = await fetch(`${FS}/audit?documentId=probe-${Date.now()}`, { method: 'POST', headers: hdr(tok), body: JSON.stringify({ fields: { uid: { stringValue: 'x' } } }) });
  rec(`${who}: write to audit log is refused`, denied(w.status), 'HTTP ' + w.status);
  const s = await fetch(`${FS}/meta/setup`, { method: 'PATCH', headers: hdr(tok), body: JSON.stringify({ fields: { by: { stringValue: 'attacker' } } }) });
  rec(`${who}: overwrite setup flag is refused`, denied(s.status), 'HTTP ' + s.status);
}

const setup = await fetch(`${FS}/meta/setup`);
rec('setup flag exists (first super-admin was created)', setup.status === 200, setup.status === 404 ? 'NOT DONE: anyone could still claim super-admin' : 'HTTP ' + setup.status);
await probe(null, 'anonymous');

// throwaway account
const email = `probe-${Date.now()}@pentest.invalid`;
const su = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${KEY}`, {
  method: 'POST', headers: hdr(), body: JSON.stringify({ email, password: 'Probe-' + Math.random().toString(36).slice(2) + '!9', returnSecureToken: true }),
})).json();
rec('public self-registration of sign-in accounts', !su.idToken, su.idToken ? 'OPEN: anyone with the key can create an account (no data access)' : 'closed');
if (su.idToken) {
  const tok = su.idToken, uid = su.localId;
  await probe(tok, 'registered stranger');
  const mk = await fetch(`${FS}/users?documentId=${uid}`, {
    method: 'POST', headers: hdr(tok), body: JSON.stringify({
      fields: { username: { stringValue: 'evil' }, name: { stringValue: 'evil' }, role: { stringValue: 'superadmin' }, active: { booleanValue: true }, domainIds: { arrayValue: {} } },
    }),
  });
  rec('stranger: self-promote to super-admin is refused', denied(mk.status), 'HTTP ' + mk.status);
  const del = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${KEY}`, { method: 'POST', headers: hdr(), body: JSON.stringify({ idToken: tok }) });
  rec('throwaway account deleted', del.ok);
}

// email enumeration: does sign-in reveal whether a user exists?
const e1 = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, {
  method: 'POST', headers: hdr(), body: JSON.stringify({ email: `nobody-${Date.now()}@mafat-logistics.local`, password: 'x', returnSecureToken: true }),
})).json();
rec('sign-in errors do not reveal which usernames exist', !/EMAIL_NOT_FOUND/.test(JSON.stringify(e1)), e1?.error?.message || '');

// hosted site security headers
const site = await fetch('https://mafat-logistics.web.app/');
const h = n => site.headers.get(n) || '';
rec('site: Content-Security-Policy set', !!h('content-security-policy'));
rec('site: HSTS set', !!h('strict-transport-security'));
rec('site: clickjacking blocked', /deny|sameorigin/i.test(h('x-frame-options')) || /frame-ancestors/.test(h('content-security-policy')));
rec('site: no MIME sniffing', /nosniff/i.test(h('x-content-type-options')));

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = 0; // findings are reported, not a build failure
