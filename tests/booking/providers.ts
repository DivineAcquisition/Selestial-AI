/**
 * What stands in the browser for Stripe's script and Square's page. The site loads Stripe with Stripe's own packages
 * (@stripe/stripe-js, @stripe/react-stripe-js); only the script they fetch from js.stripe.com is replaced, by one that
 * draws a labelled box, says it is ready, and passes "pay" to the stand-in bank in ../fakeStripe.ts. Square's hosted page
 * is a plain page with "Pay" and "Cancel". No real card form is drawn and no card detail exists anywhere here.
 */
export type StripeScript = "works" | "blocked" | "never_ready" | "refused";

export const stripeScript = (mode: Exclude<StripeScript, "blocked">) => `
window.Stripe = function (key, options) {
  (window.__stripe = window.__stripe || []).push({ key, account: options && options.stripeAccount });
  const elements = (config) => ({
    clientSecret: config && config.clientSecret,
    update() {}, getElement() { return null; }, fetchUpdates: async () => ({}), submit: async () => ({}), on() {}, off() {},
    create(type) {
      const listeners = {};
      let box = null;
      const element = {
        on(name, run) { (listeners[name] = listeners[name] || []).push(run); return element; },
        once(name, run) { return element.on(name, run); },
        off() { return element; },
        update() {}, focus() {}, blur() {}, clear() {}, collapse() {}, unmount() {},
        destroy() { if (box) box.remove(); },
        mount(target) {
          box = document.createElement("div");
          box.setAttribute("data-stand-in", "stripe-" + type);
          box.innerHTML = '<label style="display:block;font:14px system-ui">Test card (stand-in for Stripe)<input aria-label="Test card" value="4242 4242 4242 4242" readonly style="display:block;width:100%;padding:10px;border:1px solid #ccc;border-radius:8px"></label>';
          target.appendChild(box);
          if (${mode === "works"}) setTimeout(() => (listeners.ready || []).forEach((run) => run(element)), 60);
          // What Stripe says when the page's key can't open this account's payment.
          if (${mode === "refused"}) setTimeout(() => (listeners.loaderror || []).forEach((run) => run({ elementType: type, error: { type: "invalid_request_error", message: "stand-in refusal" } })), 60);
        },
      };
      return element;
    },
  });
  const nothing = async () => ({});
  return {
    elements, createToken: nothing, createPaymentMethod: nothing, confirmCardPayment: nothing, _registerWrapper() {}, registerAppInfo() {},
    confirmSetup: ({ elements: form, confirmParams }) => window.__bank({ setup: true, clientSecret: form.clientSecret, key, account: options && options.stripeAccount, returnUrl: confirmParams && confirmParams.return_url }),
    confirmPayment: ({ elements: form, confirmParams }) => window.__bank({ clientSecret: form.clientSecret, key, account: options && options.stripeAccount, returnUrl: confirmParams && confirmParams.return_url }),
  };
};`;

/** Square's own card form on the page: a labelled box, and a one-time token when it is asked. The last digits say what the bank does. */
export const squareCardScript = `
window.Square = { payments: (applicationId, locationId) => {
  (window.__squareForm = window.__squareForm || []).push({ applicationId, locationId });
  let n = 0;
  return { card: async () => {
    let box = null;
    return {
      attach: async (target) => {
        box = document.createElement("div");
        box.setAttribute("data-stand-in", "square-card");
        box.innerHTML = '<label style="display:block;font:14px system-ui">Test card (stand-in for Square)<input aria-label="Square test card" value="4111 1111 1111 1111" style="display:block;width:100%;padding:10px;border:1px solid #ccc;border-radius:8px"></label>';
        target.appendChild(box);
      },
      destroy: async () => { if (box) box.remove(); },
      tokenize: async (details) => {
        (window.__squareForm.asked = window.__squareForm.asked || []).push(details);
        const typed = box.querySelector("input").value.replace(/\\D/g, "");
        if (typed.length < 15) return { status: "Invalid", errors: [{ message: "Credit card number is not valid" }] };
        return { status: "OK", token: "cnon:" + (typed === "4000000000000002" ? "declined" : "typed") + "-" + Date.now() + "-" + (n += 1) + "-" + typed.slice(-4) };
      },
    };
  } };
} };`;

export const squarePage = (order: { id: string; total: number; name: string }) => `<!doctype html><meta name="viewport" content="width=device-width"><title>Square (stand-in)</title>
<main style="font:16px system-ui;max-width:24rem;margin:3rem auto;padding:0 1rem">
<h1>Square checkout (stand-in)</h1><p id="order">${order.name}</p><p id="total">$${(order.total / 100).toFixed(2)}</p>
<button id="pay" style="padding:12px 20px">Pay</button> <button id="cancel" style="padding:12px 20px">Cancel</button>
<script>
const go = async (paid) => { location.href = await window.__square(${JSON.stringify("ORDER")}, paid); };
document.getElementById("pay").onclick = () => go(true);
document.getElementById("cancel").onclick = () => go(false);
</script></main>`.replace('"ORDER"', JSON.stringify(order.id));
