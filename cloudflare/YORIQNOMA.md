# Bizda ish — Cloudflare versiyasi (server kerak emas, bepul)

Tizim butunlay Cloudflare'ning bepul tarifida ishlaydi:

- **Worker `bizdaish`** — Telegram bot (admin panel) va webhook.
- **Durable Object taymeri** — har 20 soniyada uyg'onadi. Hamkor kanallarni tekshiradi, postlarni AI'dan o'tkazadi,
  navbat bilan kanallarga joylaydi, reklama va bayram tabriklarini chiqaradi, kunlik hisobot yuboradi.
- **D1 baza `bizdaish-db`** — manbalar, kanallar, postlar, sozlamalar. Cloudflare 30 kunlik tiklash
  (Time Travel) imkonini beradi, alohida zaxira nusxa kerak emas.
- **Cloudflare AI** — bepul, kalitsiz, avtomatik qo'shilgan. Botdan Groq, Gemini, Claude va boshqalarni qo'shish mumkin.

Hamkor kanallar `t.me/s/<username>` sahifasi orqali o'qiladi: kanalga hech qanday bot yoki profil qo'shilmaydi,
hamkor buni sezmaydi. Shu sababli faqat **ochiq** (username'i bor) kanallar qo'shiladi.

## Sizdan talab qilinadigan 4 ta qadam

1. **Bot yarating.** Telegram'da @BotFather → `/newbot` → nom va username bering. BotFather token beradi.
   Tokenni hech kimga (shu chatga ham) yubormang.
2. **Tokenni Cloudflare'ga qo'ying.** dash.cloudflare.com → **Workers & Pages** → **bizdaish** → **Settings** →
   **Variables and Secrets** → **Add** → Type: **Secret**, Name: `BOT_TOKEN`, Value: tokeningiz → **Deploy**.
   20–30 soniyada tizim botni o'zi ulaydi.
3. **Botni egallang.** Botingizga `/start <kod>` yuboring (kodni Claude aytadi). Shundan keyin bot faqat
   sizga bo'ysunadi.
4. **Botni kanallaringizga admin qiling** (post joylash, tahrirlash, o'chirish huquqlari bilan).
   Kanallar botda o'zi paydo bo'ladi. Birinchi qo'shilgan kanal umumiy kanal bo'ladi (keyin o'zgartirish mumkin).

Qolganini botning **🧭 Sozlash ro'yxati** bo'limi qadamma-qadam ko'rsatadi:
- manbalar qo'shish;
- yo'naltirish;
- surat va imzo;
- tugmalar.

## Bepul limitlar haqida

| Narsa | Bepul limit | Bizga yetadimi |
|---|---|---|
| Worker so'rovlari | kuniga 100 000 | ha (taymer ~4 300 + bot) |
| Durable Object | kuniga 100 000 so'rov | ha |
| D1 | kuniga 5 mln o'qish, 100 ming yozish | ha |
| Cloudflare AI | kuniga 10 000 neyron | **~80–100 ta post** |

Kuniga 100 tadan ko'p vakansiya kelsa, botda 🤖 AI xizmatlari → ➕ orqali bepul **Groq** yoki **Gemini**
kalitini qo'shing. Biri tugasa, keyingisi ishlaydi. Hech biri ishlamasa, postlar tekshiruvsiz chiqmaydi:
AI qayta ishlaguncha kutib turadi.

## Dasturchi uchun

```bash
cd cloudflare
npm install
npm test          # to'liq oqim sinovi (soxta Telegram, t.me va AI bilan)
CF_ACCOUNT_ID=... CF_API_TOKEN=... D1_ID=... PUBLIC_URL=https://bizdaish.<subdomen>.workers.dev ./deploy.sh
```

Boshqaruv navbati `bizdaish-ctl` orqali buyruq yuborish mumkin. Natija D1 `settings.ctl_result` ga yoziladi.
Buyruqlar: `{"cmd":"kick"}`, `{"cmd":"run"}`, `{"cmd":"webhook"}`, `{"cmd":"selftest"}`.

Kod tuzilishi (`src/`):

- **Asosiy oqim:**
  - `tme.js` — kanal o'qish;
  - `processor.js` — filtr, AI;
  - `publisher.js` — joylash, tahrir, yopilgan vakansiya;
  - `poller.js` — kuzatish;
  - `jobs.js` — reklama, bayram, hisobot;
  - `app.js` — qadam;
  - `scheduler.js` — taymer;
  - `index.js` — webhook;
  - `admin/` — bot menyulari.
- **Ichki modullar:** `ai.js`, `prompt.js`, `db.js`, `filters.js`, `formatter.js`, `regions.js`, `defaults.js`, `notify.js`, `tg.js`.

`prompt.js` va `regions.js` Python versiyasidan (`app/`) avtomatik ko'chirilgan.
