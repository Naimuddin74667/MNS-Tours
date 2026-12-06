# MNS Tours — owner portal (v2)

Mobile-first web app for **MNS Tours & Travels** (Maruti Dzire Tour S, MH04NJ1723): shifts, driver rent, Uber settlement, expenses, loan and the 50-50 partnership.
Replaces the old "Car Book" app (`Tomahawk/Test/Car-Book/`), which stays untouched and keeps working.

**App:** https://naimuddin74667.github.io/MNS-Tours/  ·  **Server:** Cloudflare Worker `mns-tours` on the same D1 database (`mns_enterprises`) as the old app.

## How it works
- Every date has two shifts: ☀ **Day** and ☾ **Night**. Each shift has one driver, who owes **₹600** (Settings).
- **Normal pattern** = who drives day / night. When the drivers swap, tap **⇄ They swapped** → date + who worked the double shift.
- One-off changes: tap a shift → who actually drove it (extended) or **Car off** (no rent).
- Drivers pay the owner directly (**+ Payment** / **✓ Got ₹600** on Home).
- **Uber (Siddique):** Uber online money goes to the owner's bank (from 1 Dec), so each shift = ₹600 − what Uber sent for it.
  Uber windows: Day D = D 12 AM → D+1 12 AM · Night D = D 12 PM → D+1 12 PM. A shift shows "Waiting report" until uploaded Uber data reaches its end.
- **Before 1 Dec** the old app's figures are imported line by line (tag "old") and can be edited — balances on 30 Nov: Naushad owes ₹18,701.81, Siddique −₹404.90.

## Files
| File | What |
|---|---|
| `index.html` | the whole app (vanilla HTML/CSS/JS) |
| `uber-report.js` | Fleet Hub "Payments Transaction" CSV reader (shared with the old app) |
| `worker.js` | Cloudflare Worker — paste into the `mns-tours` worker |
| `sw.js`, `manifest.json`, `logo*.png` | installable app + "Share → MNS Tours" for Uber CSVs |

## Data (D1)
- `t2_state` — this app's data (one JSON row). Only table this app writes, plus new Uber rows.
- Reads only: `app_state`, `ld_drivers`, `ld_entries` (old app). Shared: `users`, `sessions`, `uber_txns`.

## Deploy the worker (once)
Cloudflare → Workers & Pages → Create → Worker, name **mns-tours** → Deploy → Edit code → paste `worker.js` → Deploy →
Settings → Bindings → Add → D1 database, variable **DB**, database **mns_enterprises** → Save.
