# Food Card Platform (Unified React PWA)

Built per **`BRD-Follow-v1.0.docx` (`BRD-FCD-001`)** and **`DFD-Follow-v1.0.docx` (`DFD-FCD-002`)**.
Legacy PHP/MySQL files are preserved under `legacy/`.

## Quick Start
```bash
cp .env.example .env
npm install
npm run db:migrate
npm run db:seed
```
Run API (`:3002`) and PWA (`:5175`):
```bash
npm run dev:api
npm run dev
```
Production build:
```bash
npm run build
npm run build:api
```

## Key Security & BRD Controls
- Isolated carts via HTTP-only `fc_cart` cookie token.
- Atomic checkout transaction reading authoritative DB `price_paise` (ignores client prices).
- Integer-paise INR totals (`subtotal_paise + tax_paise = total_paise`).
- Magic-byte verified image uploads (JPEG/PNG/WebP, 2 MB max, random UUID keys, `X-Content-Type-Options: nosniff`).
- Validated kitchen queue transitions (`pending → confirmed → preparing → ready → completed`).
- Argon2id cookie auth for Staff/Owner + Owner revenue reports, AOV, top items & audit trail.
