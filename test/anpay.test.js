// node --test test/   (Node 18+). Fake fetch and window; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const Anpay = require('../src/anpay.js');

const BASE = 'https://pay.example.lk';
const PK = 'pk_test_' + 'a'.repeat(48);

function fakeFetch(handler) {
    const calls = [];
    const fn = async (url, init) => {
        calls.push({ url, init });
        const [status, body] = await handler(url, init, calls.length);
        return { ok: status >= 200 && status < 300, status, json: async () => body };
    };
    fn.calls = calls;
    return fn;
}

test('refuses secret keys and missing base url', () => {
    assert.throws(() => Anpay.init({ baseUrl: BASE, publishableKey: 'sk_live_' + 'b'.repeat(48) }), /secret key/);
    assert.throws(() => Anpay.init({ publishableKey: PK }), /baseUrl/);
});

test('parseReturn reads the query and is not proof', () => {
    assert.deepEqual(Anpay.parseReturn('?anpay_session=cs_1&status=paid&sig=x.y'), { sessionId: 'cs_1', status: 'paid', reason: null, signed: true });
    assert.equal(Anpay.parseReturn('?foo=1'), null);
});

test('getStatus sends the publishable key, never cookies', async () => {
    const fetch = fakeFetch(() => [200, { id: 'cs_1', status: 'open', reason: null }]);
    const anpay = Anpay.init({ baseUrl: BASE + '/', publishableKey: PK, fetch });
    assert.equal((await anpay.getStatus('cs_1')).status, 'open');
    assert.equal(fetch.calls[0].url, BASE + '/v1/client/checkout-sessions/cs_1/status');
    assert.equal(fetch.calls[0].init.headers.Authorization, 'Bearer ' + PK);
    assert.equal(fetch.calls[0].init.credentials, 'omit');
});

test('errors carry status and code', async () => {
    const anpay = Anpay.init({ baseUrl: BASE, publishableKey: PK, fetch: fakeFetch(() => [404, { error: { code: 'not_found', message: 'No such checkout session.' } }]) });
    await assert.rejects(anpay.getStatus('cs_x'), (e) => e.status === 404 && e.code === 'not_found');
});

test('waitForResult polls until settled, tolerating a network hiccup', async () => {
    const seq = [['throw'], [200, { id: 'cs_1', status: 'awaiting_gateway', reason: null }], [200, { id: 'cs_1', status: 'paid', reason: null }]];
    const fetch = fakeFetch((u, i, n) => { const r = seq[Math.min(n, seq.length) - 1]; if (r[0] === 'throw') { throw new Error('offline'); } return r; });
    const updates = [];
    const anpay = Anpay.init({ baseUrl: BASE, publishableKey: PK, fetch });
    const s = await anpay.waitForResult('cs_1', { interval: 1, onUpdate: (x) => updates.push(x.status) });
    assert.equal(s.status, 'paid');
    assert.deepEqual(updates, ['awaiting_gateway', 'paid']);
});

test('offline_pending counts as settled', () => {
    assert.equal(Anpay.isSettled({ status: 'awaiting_gateway', reason: 'offline_pending' }), true);
    assert.equal(Anpay.isSettled({ status: 'awaiting_gateway', reason: null }), false);
});

test('only checkout URLs on the anpay address are opened', () => {
    const assigned = [];
    const window = { location: { assign: (u) => assigned.push(u) } };
    const anpay = Anpay.init({ baseUrl: BASE, publishableKey: PK, window });
    anpay.redirectToCheckout(BASE + '/pay/cs_1');
    assert.deepEqual(assigned, [BASE + '/pay/cs_1']);
    assert.throws(() => anpay.redirectToCheckout('https://evil.example/pay/cs_1'), /not a checkout URL/);
    assert.throws(() => anpay.redirectToCheckout(BASE + '/admin'), /not a checkout URL/);
});

test('openPopup opens first, then loads the checkout and resolves with the result', async () => {
    const popup = { closed: false, location: { href: '' }, close() { this.closed = true; } };
    const window = { open: () => popup };
    const fetch = fakeFetch(() => [200, { id: 'cs_9', status: 'paid', reason: null }]);
    const anpay = Anpay.init({ baseUrl: BASE, publishableKey: PK, window, fetch });
    const result = await anpay.openPopup(async () => ({ id: 'cs_9', url: BASE + '/pay/cs_9' }), { interval: 1 });
    assert.equal(popup.location.href, BASE + '/pay/cs_9');
    assert.equal(result.status, 'paid');
    await assert.rejects(Anpay.init({ baseUrl: BASE, publishableKey: PK, window: { open: () => null } }).openPopup(BASE + '/pay/x'), (e) => e.code === 'popup_blocked');
});

test('gateway list is rendered as text only', async () => {
    const created = [];
    const mk = (tag) => { const n = { tag, children: [], attrs: {}, className: '', textContent: '', appendChild(c) { this.children.push(c); }, setAttribute(k, v) { this.attrs[k] = v; }, removeChild(c) { this.children = this.children.filter((x) => x !== c); }, get firstChild() { return this.children[0]; } }; created.push(n); return n; };
    const el = mk('div');
    const window = { document: { createElement: mk, querySelector: () => el } };
    const fetch = fakeFetch(() => [200, { mode: 'customer_choice', gateways: [{ gateway: 'payhere', label: '<b>PayHere</b>' }], offline: true, reason: null }]);
    const anpay = Anpay.init({ baseUrl: BASE, publishableKey: PK, window, fetch });
    await anpay.mountGatewayList('#gw', { amount: 150000, currency: 'lkr' });
    assert.match(fetch.calls[0].url, /\/v1\/client\/gateways\/available\?amount=150000&currency=LKR$/);
    const ul = el.children[0];
    assert.equal(ul.children[0].textContent, '<b>PayHere</b>');
    assert.equal(ul.children[1].className, 'anpay-gateway anpay-gateway-offline');
});

test('the version matches package.json', () => {
    assert.equal(Anpay.VERSION, require('../package.json').version);
});
