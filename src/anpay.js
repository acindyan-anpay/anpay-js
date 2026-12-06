/*!
 * @acindyan/anpay-js: anpay in the browser. No secrets: publishable keys only.
 *
 * Your server creates the checkout (with the PHP / Laravel / Node SDK) and gives the page its id and url.
 * This script sends the customer there (redirect or popup), reads the result when they come back,
 * and can wait for the final status. The real proof of payment is always on your server
 * (webhook or a server-side retrieve), never in the browser.
 *
 * <script src="anpay.js"></script>  → window.Anpay
 * const Anpay = require('@acindyan/anpay-js')  /  import Anpay from '@acindyan/anpay-js'
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Anpay = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var VERSION = '0.1.0';
    var OPEN_STATES = ['open', 'routing', 'awaiting_gateway'];

    function AnpayError(message, status, code) {
        var e = new Error(message);
        e.name = 'AnpayError';
        e.status = status || 0;
        e.code = code || 'unknown';
        return e;
    }

    /** True once the session won't change by itself (paid, failed, …, or a bank slip waiting for review). */
    function isSettled(s) {
        return OPEN_STATES.indexOf(s.status) === -1 || s.reason === 'offline_pending';
    }

    /** Reads ?anpay_session=…&status=…&reason=…&sig=… from the return URL. Not proof of payment. */
    function parseReturn(search) {
        var q = search;
        if (q === undefined && typeof location !== 'undefined') { q = location.search; }
        var params = new URLSearchParams(q || '');
        var id = params.get('anpay_session');
        if (!id) { return null; }
        return { sessionId: id, status: params.get('status'), reason: params.get('reason'), signed: !!params.get('sig') };
    }

    function init(options) {
        options = options || {};
        var baseUrl = String(options.baseUrl || '').replace(/\/+$/, '');
        var key = String(options.publishableKey || '');
        var fetchFn = options.fetch || (typeof fetch !== 'undefined' ? fetch.bind(typeof self !== 'undefined' ? self : this) : null);
        var win = options.window || (typeof window !== 'undefined' ? window : null);

        if (!/^https?:\/\/[^/]+/.test(baseUrl)) {
            throw AnpayError('Set baseUrl to your anpay address, for example https://pay.example.lk', 0, 'missing_base_url');
        }
        if (/^sk_/.test(key)) {
            throw AnpayError('Never put a secret key (sk_…) in a browser. Use a publishable key (pk_…).', 0, 'secret_key_in_browser');
        }
        var origin = baseUrl.match(/^https?:\/\/[^/]+/)[0];

        function request(path, query) {
            if (!/^(pk|dk)_(live|test)_/.test(key)) {
                return Promise.reject(AnpayError('A publishable key (pk_…) is needed for this call.', 0, 'missing_publishable_key'));
            }
            var qs = query ? '?' + new URLSearchParams(query).toString() : '';
            return fetchFn(baseUrl + path + qs, { headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' }, credentials: 'omit' })
                .then(function (res) {
                    return res.json().catch(function () { return {}; }).then(function (body) {
                        if (!res.ok) {
                            var e = (body && body.error) || {};
                            throw AnpayError(e.message || ('anpay returned HTTP ' + res.status), res.status, e.code);
                        }
                        return body;
                    });
                }, function (err) {
                    throw AnpayError('Could not reach anpay: ' + (err && err.message), 0, 'network_error');
                });
        }

        /** Only ever navigate to a checkout page on your anpay address (no open redirects). */
        function checkCheckoutUrl(url) {
            if (typeof url !== 'string' || url.indexOf(origin + '/pay/') !== 0) {
                throw AnpayError('That is not a checkout URL on ' + origin, 0, 'invalid_checkout_url');
            }
            return url;
        }

        var api = {
            version: VERSION,

            /** Send the customer to the hosted checkout in this tab. */
            redirectToCheckout: function (url) {
                win.location.assign(checkCheckoutUrl(url));
            },

            /**
             * Open the checkout in a popup. Call it straight from a click handler (popup blockers),
             * passing either the url or a function that resolves it (e.g. after asking your server).
             * Resolves with the final status ({id, status, reason}) once it settles, or when the popup closes.
             */
            openPopup: function (urlOrFactory, opts) {
                opts = opts || {};
                var popup = win.open('about:blank', 'anpay_checkout', 'popup,width=' + (opts.width || 480) + ',height=' + (opts.height || 720));
                if (!popup) {
                    return Promise.reject(AnpayError('The browser blocked the payment window. Allow popups or use redirectToCheckout.', 0, 'popup_blocked'));
                }
                return Promise.resolve(typeof urlOrFactory === 'function' ? urlOrFactory() : urlOrFactory)
                    .then(function (session) {
                        var url = typeof session === 'string' ? session : session && session.url;
                        var id = (session && session.id) || opts.sessionId || (String(url).match(/\/pay\/([^/?#]+)/) || [])[1];
                        popup.location.href = checkCheckoutUrl(url);
                        return api.waitForResult(id, { interval: opts.interval, timeout: opts.timeout, onUpdate: opts.onUpdate, until: function () { return popup.closed; } });
                    }, function (err) { popup.close(); throw err; });
            },

            /** Current status of a checkout: {id, status, reason}. */
            getStatus: function (sessionId) {
                return request('/v1/client/checkout-sessions/' + encodeURIComponent(sessionId) + '/status');
            },

            /**
             * Polls until the checkout settles (or opts.until() is true, or timeout).
             * opts: interval ms (3000), timeout ms (900000), onUpdate(status), until(), signal (AbortSignal).
             */
            waitForResult: function (sessionId, opts) {
                opts = opts || {};
                var interval = opts.interval || 3000;
                var deadline = Date.now() + (opts.timeout || 15 * 60 * 1000);
                var last = null;
                return new Promise(function (resolve, reject) {
                    function tick() {
                        if (opts.signal && opts.signal.aborted) { return reject(AnpayError('Stopped.', 0, 'aborted')); }
                        api.getStatus(sessionId).then(function (s) {
                            if (!last || last.status !== s.status || last.reason !== s.reason) {
                                last = s;
                                if (opts.onUpdate) { opts.onUpdate(s); }
                            }
                            if (isSettled(s) || (opts.until && opts.until()) || Date.now() > deadline) { return resolve(s); }
                            setTimeout(tick, interval);
                        }, function (err) {
                            if (err.status >= 400 && err.status < 500) { return reject(err); }
                            if (Date.now() > deadline) { return reject(err); }
                            setTimeout(tick, interval * 2);   // network hiccup: keep trying
                        });
                    }
                    tick();
                });
            },

            /** What the customer would be offered for this amount: {mode, gateways:[{gateway,label}], offline, reason}. */
            availableGateways: function (amount, currency, country) {
                var q = { amount: String(amount), currency: String(currency || 'LKR').toUpperCase() };
                if (country) { q.country = String(country).toUpperCase(); }
                return request('/v1/client/gateways/available', q);
            },

            /** Renders the gateway list into an element (text only, no HTML from the server). */
            mountGatewayList: function (target, opts) {
                var doc = (win && win.document) || (typeof document !== 'undefined' ? document : null);
                var el = typeof target === 'string' ? doc.querySelector(target) : target;
                if (!el) { return Promise.reject(AnpayError('Element not found: ' + target, 0, 'no_element')); }
                return api.availableGateways(opts.amount, opts.currency, opts.country).then(function (r) {
                    while (el.firstChild) { el.removeChild(el.firstChild); }
                    var ul = doc.createElement('ul');
                    ul.className = 'anpay-gateways';
                    r.gateways.forEach(function (g) {
                        var li = doc.createElement('li');
                        li.className = 'anpay-gateway anpay-gateway-' + String(g.gateway).replace(/[^a-z0-9_-]/gi, '');
                        li.setAttribute('data-gateway', g.gateway);
                        li.textContent = g.label;
                        ul.appendChild(li);
                    });
                    if (r.offline) {
                        var off = doc.createElement('li');
                        off.className = 'anpay-gateway anpay-gateway-offline';
                        off.textContent = opts.offlineLabel || 'Bank transfer or deposit';
                        ul.appendChild(off);
                    }
                    el.appendChild(ul);
                    return r;
                });
            }
        };
        return api;
    }

    return { init: init, parseReturn: parseReturn, isSettled: isSettled, VERSION: VERSION };
}));
