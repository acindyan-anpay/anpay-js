# @acindyan/anpay-js

anpay in the browser. It sends the customer to the hosted checkout, reads the result when they come back, and can wait for the final status. It is one plain JavaScript file with no build step and no dependencies.

**Use publishable keys only (`pk_…`).** The script refuses a secret key (`sk_…`). Your **server** creates the checkout with an anpay server SDK (PHP, Laravel, Node, Python or .NET) and gives the page its `id` and `url`. The proof of payment is always on your server, through the webhook or a server-side `retrieve`, never in the browser.

With a bundler or Node:

```bash
npm install @acindyan/anpay-js
```

```js
import Anpay from '@acindyan/anpay-js';   // or: const Anpay = require('@acindyan/anpay-js')
```

Without one, copy `src/anpay.js` from the package to your own site:

```html
<script src="/js/anpay.js"></script>
<script>
  const anpay = Anpay.init({ baseUrl: 'https://pay.example.lk', publishableKey: 'pk_live_…' });
</script>
```

TypeScript types are included.

## Redirect

```js
const { url } = await (await fetch('/orders/1001/checkout', { method: 'POST' })).json();  // your server
anpay.redirectToCheckout(url);   // only ever opens /pay/… on your anpay address
```

## Popup

Call it straight from the click, so popup blockers allow it:

```js
button.onclick = async () => {
  const result = await anpay.openPopup(() => fetch('/orders/1001/checkout', { method: 'POST' }).then(r => r.json()),
    { onUpdate: s => console.log(s.status) });
  // result.status: paid | failed | cancelled | expired | awaiting_gateway (+ reason offline_pending)
  // Ask your server to confirm before showing "paid".
};
```

## Back on your return page

```js
const info = Anpay.parseReturn();          // {sessionId, status, reason, signed} or null
const final = await anpay.waitForResult(info.sessionId, { onUpdate: s => show(s.status) });
```

`parseReturn()` is only a hint for the screen. Your server confirms with its SDK's `confirmReturn()` or the webhook.

## Gateway list widget

```js
anpay.mountGatewayList('#gateways', { amount: 150000, currency: 'LKR' });
// <ul class="anpay-gateways"><li class="anpay-gateway anpay-gateway-payhere" data-gateway="payhere">PayHere</li>…</ul>
```

Labels are inserted as text, never as HTML. Style it with the classes.

## Errors

Promises reject with an `Error` that has `.status` (HTTP status, 0 for network) and `.code`. The codes include `not_found`, `invalid_api_key`, `popup_blocked`, `invalid_checkout_url`, `secret_key_in_browser` and `network_error`.

## Tests

`npm test` (Node 18+).
