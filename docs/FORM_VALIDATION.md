# Forms: do not let the browser block a submit the app also checks

Written after a real defect on the company claim form (`apps/web/src/pages/industry-contribution-network.tsx`), December 7 2026.

## What happened

The authority declaration checkbox carried the HTML `required` attribute, and `handleClaimSubmit` also checked it and set a translated error message.

With the box unticked, the browser's constraint validation stopped the submit before React's `onSubmit` ran. Measured on the live test host: `form.checkValidity()` false, zero network requests, empty console, no message on the page. The only feedback was a native validation bubble at the bottom of a long form, which is easy to miss. Two rounds of testing read it as "submit does nothing", and it held up a merge.

## The rule

A control that React also validates must not carry a native constraint that can block the submit first. Native validation wins, and it replaces a visible, translated error with a silent no-op.

- Prefer one layer. Either the browser validates and the field is visible and obvious, or the app validates and shows its own message.
- If the app already checks a control (`if (!x) { setError(...); return; }`), drop `required` from that control so the check can run.
- The risk is highest on checkboxes and other small controls far from the submit button, where the native bubble points at something the person is not looking at.

## Checking it

In the browser, with the control in its failing state:

```js
document.querySelector("form").checkValidity() // false means the browser will block the submit
```

Then click submit and watch the network log. If nothing is sent and nothing is shown on the page, a native constraint is the first thing to rule out.
