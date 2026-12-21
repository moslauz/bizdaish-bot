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

## 👤 Ish izlovchilar boti

Alohida ochiq bot. Chatda doim bitta «jonli kartochka» turadi, barcha tugmalar xabar ostida; bosilganda shu kartochka o'zgaradi.

- **Ulash:** @BotFather → /newbot → tokenni admin panelda «👤 Ish izlovchilar boti» → «🔑 Tokenni kiritish» orqali yuboring (xabar o'chiriladi). Webhook, /start buyrug'i va tavsifni bot o'zi sozlaydi.
- **Savolsiz boshlash:** viloyat kanal postidagi «🔎 Menga mos ish topish» tugmasidan o'zi olinadi. Bo'lmasa, foydalanuvchi bir bosishda tanlaydi yoki joylashuvini yuboradi (eng yaqin shahar bo'yicha aniqlanadi; joylashuv tugmasi Telegram cheklovi sabab pastda chiqadi va viloyat tanlangach o'zi yo'qoladi).
- **Majburiy obuna e'lonlardan oldin:** viloyat kanaliga (kanali bo'lmasa — umumiy kanalga). Foydalanuvchi kanalga qo'shilishi bilan asosiy bot buni sezadi va lenta o'zi ochiladi. Kanaldan chiqsa — xabarlar to'xtaydi, bitta eslatma boradi.
- **Lenta:** viloyatdagi oxirgi 7 kunlik vakansiyalar, ⬅️ ➡️ bilan. «👍 Mos» — kasb qiziqishlarga qo'shiladi va shunday yangi e'lonlar keladi; «👎 Mos emas» — bunday e'lonlar ko'rsatilmaydi. Yozib qidirilgan kasb ham qiziqishlarga qo'shiladi.
- **Qidiruv** barcha manba kanallardagi, filtr va halollik tekshiruvidan o'tgan vakansiyalardan. Kanalimizda chiqqan e'lon kanalga olib boradi, faqat manbada bo'lgani botning o'zida to'liq ko'rsatiladi. Lotin/kirill farqi yo'q.
- **Xabarlar o'zi sozlanadi:** kuniga 3 tagacha eng mosi darhol (admin panelda o'zgartiriladi), qolgani kechqurun (standart 19:00) bitta ro'yxatda. Qiziqishi hali yo'qlarga — viloyatning bugungi eng yuqori maoshli vakansiyalari. 3 kundan beri kirmaganlarga faqat kechki ro'yxat, 14 kundan keyin 3 kunda bir, 30 kundan keyin haftada bir.
- **Yopilgan vakansiya:** yuborilgan xabar «yopildi» deb tahrirlanadi.
- **Shikoyat (⚠️):** 1- va 3-shikoyatda admin tugmalar bilan xabar oladi. 3 ta shikoyat tushgan e'lon faqat bot ichida yashiriladi; kanaldagi post joyida qoladi, qaror adminda («Hammasi joyida» — qayta ko'rinadi).
- **Rezyume** ixtiyoriy, tugmalar bilan 1 daqiqada to'ldiriladi, hech qayerda e'lon qilinmaydi.
- **Kanallarda kunlik dayjest** (standart 20:00): bugun joylangan eng yuqori maoshli 10 ta vakansiya, bot havolasi bilan. Kanalda bugun 3 tadan kam post bo'lsa chiqmaydi.

## Bepul limitlar haqida

| Narsa | Bepul limit | Bizga yetadimi |
|---|---|---|
| Worker so'rovlari | kuniga 100 000 | ha (taymer ~4 300 + bot) |
| Durable Object | kuniga 100 000 so'rov | ha |
| D1 | kuniga 5 mln o'qish, 100 ming yozish | ha |
| Cloudflare AI | kuniga 10 000 neyron | **~80–100 ta post** |

Kuniga 100 tadan ko'p vakansiya kelsa, botda 🤖 AI xizmatlari → 📚 Bepul AI'lar bo'limidan qo'shing:
u yerda 11 ta bepul xizmat (Gemini, Groq, OpenRouter, Z.ai, Requesty, Kilo, Vaaya, MegaNova, Gonka, CLōD,
Cloudflare AI) va har birining kalitini olish qo'llanmasi bor. Biri tugasa, keyingisi ishlaydi. Hech biri
ishlamasa, postlar tekshiruvsiz chiqmaydi: AI qayta ishlaguncha kutib turadi.

AI limitini tejash uchun yana ikkita narsa ishlaydi:

- **Paket.** Bir so'rovda 5 ta post yuboriladi (🤖 AI xizmatlari → 📦 Paket: 1/3/5/8/10).
- **O'zi o'rganadigan model.** Bot AI qarorlaridan o'rganadi. AI bilan ≥97% mos kelgach, aniq chiqindini
  (reklama, rezyume, harom, firibgarlik) AI'siz o'zi rad etadi. Vakansiyani qabul qilish har doim AI orqali;
  har 10-tasi nazorat uchun baribir AI'ga boradi. Aniqlik pasaysa, model o'zi kuzatuvchi rejimiga qaytadi
  (🤖 AI xizmatlari → 🧠 O'zi o'rganish).

### Baza (D1) limiti nazorati

D1 limiti butun Cloudflare akkaunti uchun umumiy: kuniga 5 mln o'qish, boshqa loyihalar bilan birga.
Limit har kuni 00:00 UTC da (Toshkentda 05:00) yangilanadi. Bot o'z o'qishlarini o'zi sanaydi.
Kunlik ulush: Bizda ish uchun 2,5 mln, kanal qidiruv uchun 1 mln (`db_budget` sozlamasi).

- **60%** — adminga ogohlantirish (kuniga bir marta).
- **80%** — tejamkor rejim. Postlar chiqishda davom etadi. Tahrir/o'chirish tekshiruvi to'xtaydi,
  rejali ishlar 15 daqiqada bir bajariladi, ish izlovchilar boti siyrakroq tekshiradi. Soat 05:00 da
  bot o'zi oddiy rejimga qaytadi.
- **Limit tugasa** — bot adminga bazasiz, to'g'ridan-to'g'ri xabar beradi va 05:00 gacha kutadi
  (30 daqiqada bir tekshirib turadi). Shu vaqtda botga yozilsa, qisqa javob qaytadi:
  "05:00 da tiklanadi". Tiklangach, "baza yana ishlayapti" xabari keladi.
- **Ertalabki hisobot** kechagi o'qishlarni ko'rsatadi: ikkala bot, ulushga nisbatan foizda.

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
