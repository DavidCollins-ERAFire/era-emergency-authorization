# ERA Emergency Service Authorization

A small web app that lets an on-call technician text or email a customer a link. The customer uses it to approve the emergency service charges in writing before dispatch. This backs up the recorded phone approval.

Live site: https://era-authorize.netlify.app

## Pages

| Page | Who uses it | What it does |
| --- | --- | --- |
| `/` | Technician | Optionally enter the location, issue and tech name, then create a link and text, email or copy it. The page turns green when the customer signs and opens the signed PDF for upload to ServiceTrade. |
| `/a/<id>` | Customer | Shows the charges. The customer enters their name, role, company, PO number (optional), phone, email and service address, checks the two agreements, and signs. |
| `/office` | Office | Behind a passcode: search all authorizations, open PDFs, download a CSV, open the live Google Sheet, and delete test records (they go to a recycle-bin store and are never fully removed). |

## How it works

- Static pages live in `public/`. One Netlify Function, `netlify/functions/api.mts`, serves `/api/*`.
- Records are stored in Netlify Blobs: the `authorizations` store, plus `authorizations-deleted` for deleted records.
- Each signature saves the signer's details, IP address, browser, time and a snapshot of the terms.
- The signed PDF is generated on request with `pdf-lib` (`src/pdf.mts`).
- Rates and wording live in `src/terms.mts`. When the terms change, update `TERMS_VERSION`.
- Each signature is also POSTed to a Zapier webhook, which adds a row to the Google Sheet.

## Environment variables (set in Netlify, never in code)

| Name | Purpose |
| --- | --- |
| `OFFICE_PASSCODE` | Passcode for the `/office` page and its API routes |
| `SHEET_WEBHOOK_URL` | Zapier catch-hook URL that adds a row to the Google Sheet |

## Local development

```bash
npm install
npx netlify dev
```

## Deploy

```bash
npx netlify deploy --prod
```

## Printable QR code

`print/` has the on-call QR code as a PDF (poster and stickers) and a PNG. It points customers and techs to the live site.

## Related repos
- **era-fleet**: the truck fleet system (truck QR page, fleet portal, fleet Apps Script).
- **era-apps-scripts**: other Google Apps Script projects.

## Credits

Designed and built by **David Collins**, Emergency Response Associates, with **Claude** (Anthropic) as AI coding partner.

- David Collins: idea, requirements, ERA procedures, testing in the field, and owner of the system.
- Claude (Anthropic): code, setup and testing, working with David in Claude Code.

Commits Claude helped write carry a `Co-Authored-By: Claude` line, so the history shows who did what.
