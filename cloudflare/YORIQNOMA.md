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
- **Yopilgan vakansiya:** yuborilgan xabar «yopildi» deb tahrirlanadi va ostida shu kasbdagi 3 ta ochiq vakansiya (maoshi yuqorisi birinchi) chiqadi.
- **📨 Murojaat qilish:** ish beruvchining Telegramiga tayyor xabar bilan yozish oynasi ochiladi (rezyume bo'lsa — xabarga o'zi qo'shiladi) yoki telefon raqami ko'rsatiladi. 3 kundan keyin bot natijani so'raydi: «ishga kirdim» bo'lsa xabarlarni to'xtatishni taklif qiladi; 2 kishi «bog'lanib bo'lmadi» desa — adminga ogohlantirish (post o'chirilmaydi).
- **💰 Maoshlar:** har kuni oxirgi 2 oylik e'lonlardan kasb × viloyat bo'yicha o'rtacha maosh hisoblanadi. Kartochkada «📊 Namanganda odatda 5 mln · bu e'londa 15% yuqori» ko'rinadi; menyuda kasb bo'yicha viloyatlar taqqoslanadi.
- **📚 Foydali:** suhbatga tayyorlanish, kasb turi bo'yicha savollar (rezyumedagi kasbga qarab), yaxshi rezyume, firibgarlikdan saqlanish, huquqlar; rezyumeni tayyor matn qilib olish.
- **Shikoyat (⚠️):** 1- va 3-shikoyatda admin tugmalar bilan xabar oladi. 3 ta shikoyat tushgan e'lon faqat bot ichida yashiriladi; kanaldagi post joyida qoladi, qaror adminda («Hammasi joyida» — qayta ko'rinadi).
- **Rezyume** ixtiyoriy, tugmalar bilan 1 daqiqada to'ldiriladi, hech qayerda e'lon qilinmaydi.
- **👥 Do'stlarni taklif qilish** (menyuda): har kimning shaxsiy havolasi bor. Do'st kanalga obuna bo'lgach hisoblanadi va taklif qilganga xabar boradi. 3 ta do'stdan keyin bonus: mos vakansiyalardan kuniga 2 tasi ko'proq darhol keladi. Admin panelda — taklif bilan kelganlar va eng faollar.
- **🏆 Haftalik TOP-10** (yakshanba, standart 18:00): har kanalda shu hafta chiqqan, hali yopilmagan eng yuqori maoshli 10 ta vakansiya (🥇🥈🥉). Maoshli vakansiya 5 tadan kam bo'lsa chiqmaydi. Admin panelda o'chirish mumkin.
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

## 🏢 Ish beruvchilar (izlovchilar botida)

- Kanal postidagi «E'lon berish» tugmasiga `https://t.me/<izlovchilar_boti>?start=e` havolasini qo'ying (🔘 Tugmalar). Havola admin panelda «👤 Ish izlovchilar boti → 🏢 Ish beruvchilar» da ko'rsatilgan.
- Ish beruvchi viloyatni tanlab, vakansiya matnini yuboradi (telefon yoki Telegram majburiy; harom va firibgarlik so'zlari darhol rad etiladi). Admin «✅ Joylash / ❌ Rad etish» tugmasi bilan xabar oladi.
- Tasdiqlangan e'lon odatdagi zanjirdan o'tadi: AI va halollik tekshiruvi, takror tekshiruvi, navbat, kanal. Ish beruvchiga har bosqich yoziladi, 3 kundan keyin natija keladi: ko'rishlar, botda ko'rsatilganlar, murojaatlar.
- **Pullik xizmatlar** (rekvizit kiritilgandan keyin ko'rinadi): 📌 pin 24 soat, 🔔 mos nomzodlarga yuborish, 🔁 qayta chiqarish, 🔥 «shoshilinch» belgisi, 💎 to'plam. To'lov: rekvizit → chek rasmi → admin «✅ To'lov keldi» bosadi → xizmat darhol bajariladi. Narxlar admin panelda o'zgartiriladi.
- **⭐ Brend paket (30 kun):** e'lonlarda «✅ Tasdiqlangan ish beruvchi» belgisi, belgilangan sondagi e'lon admin navbatisiz (AI tekshiruvi baribir bor), bepul pinlar, navbatda oldinroq. Tugashiga 3 kun qolganda eslatma.
- Pin uchun bot kanalda «Xabarlarni qadash» huquqiga ega bo'lishi kerak.

## 👥 Nomzodlar, rezyumelar bazasi va «Xodim topdingizmi?»

- **E'lon berish pullik** (standart 30 000 so'm, «🏢 Ish beruvchilar → 💵 Narxlar»da o'zgaradi; to'lov rekviziti kiritilmaguncha bepul ishlaydi). Ish beruvchi chek yuboradi — siz chek va e'lon matnini birga ko'rasiz, «✅» bosilsa e'lon tekshiruvga tushadi. Brend paketdagi e'lonlar paket ichida.
- **Nomzodlar (bepul):** bot orqali berilgan e'longa «📨 Murojaat» bosgan izlovchi o'z rezyumesini bir bosishda ish beruvchiga yuboradi. Ish beruvchi «✅ Suhbatga chaqirish» bossa — izlovchiga aloqa boradi, «❌ Mos emas» bossa — muloyim javob va o'xshash vakansiyalar.
- **Rezyumelar bazasi (bepul, ikki tomonlama rozilik):** izlovchi rezyumesida «👀 Ish beruvchilar ko'rsin»ni yoqadi. Kamida bitta e'lon joylagan ish beruvchi kasb bo'yicha qidiradi — telefonlar ko'rinmaydi. U «📩 Taklif» yuboradi; izlovchi «✅ Qiziqaman» desagina kontaktlar almashiladi. Kuniga 20 tagacha taklif, bir nomzodga 30 kunda bir marta.
- **«Xodim topdingizmi?»:** e'lon kanalda chiqqanidan 5 kun o'tgach ish beruvchidan bir marta so'raladi. «Ha» — kanaldagi post «✅ XODIM TOPILDI» deb belgilanadi va botdan olinadi. «Hali izlayapman» — e'lon mos izlovchilarga bir marta bepul qayta yuboriladi.

## 🎯 Potensial mijozlar (bosh menyuda)

Manba kanallarda oxirgi 30 kunda ko'p va qayta-qayta vakansiya bergan ish beruvchilar (telefon bo'yicha), ball bo'yicha tartiblangan. Har kuni o'zi yangilanadi.
Har birida: telefon, Telegram, viloyatlar, qaysi kasblarni izlayapti, nechta e'lon. «✉️ Taklif matni» — tayyor xabar (bepul joylash havolasi bilan); Telegrami bo'lsa — bir bosishda yozish oynasi.
Holat: 🆕 yangi → 📞 bog'lanildi → 🤝 mijoz / ❌ qiziqmadi, izoh qoldirish mumkin. Botdan e'lon bergan ish beruvchi o'zi «mijoz» bo'ladi.

## 📋 Kun yakuni ro'yxatlari va avtomatik limit

- **Ro'yxatlar** (standart 21:00): limit sabab kanalga chiqmay qolgan vakansiyalar 20 tadan ro'yxat-postlarga yig'iladi (kanalga ko'pi bilan 5 ta). Har bir vakansiya botda ochiladi (to'liq matn va aloqa). Umumiy kanalda faqat viloyat kanali yo'q e'lonlar, viloyatlar bo'yicha guruhlangan. Sig'maganlari — «botda qidiring».
- **Avtomatik limit** (dushanba): ro'yxatga vakansiya ortib qolgan va bir post ko'rishlari tushmagan bo'lsa — kunlik limit +2; ko'rishlar 20%+ tushsa — −2. Siz qo'ygan qiymatdan pastga tushmaydi, ko'pi bilan 2 baravar (40 gacha). O'zgarishlar haqida xabar keladi.
- **Kanallar o'zaro reklamasi** (chorshanba 12:00): har kanalda barcha kanallarimiz ro'yxati (obunachilar, haftalik vakansiyalar).
- Uchalasi ⚙️ Sozlamalarda yoqiladi/o'chiriladi.

## 🕵️ Shubhali raqamlar

AI firibgarlik deb topgan 2 ta e'lon yoki 3 ta shikoyat bo'lgan raqam «shubhali» bo'ladi: shu raqamli yangi e'lonlar kanalga chiqmay ushlab turiladi, sizga «🚫 Qora ro'yxatga / ✅ Ishonchli» tugmalari bilan xabar keladi. Botda bunday e'lonlarda ogohlantirish chiqadi. Qora ro'yxatga faqat siz qo'shasiz.

## 📣 Reklama (reklamachi o'zi, izlovchilar botida)

Menyuda «📣 Kanallarda reklama»: kanallar (narx obunachilar soniga qarab: «💰 Reklama → 💵 Narxlar» dagi 1000 obunachi narxi) → bo'sh vaqtlar (kalendar, kunlik limit, tungi va Juma tanaffusi hisobga olinadi) → pin (+50%) → post (matn yoki rasm) → halollik tekshiruvi → narx → chek. Siz «✅ To'lov keldi» bosasiz — reklama rejalashtiriladi, chiqqach va 24 soatdan keyin reklamachiga natija boradi. Ishlashi uchun: 1000 obunachi narxi va to'lov rekviziti kiritilgan bo'lishi kerak.

## 🔎 Inline qidiruv va yaqin ish

- **Inline:** @BotFather → /setinline → izlovchilar boti → masalan «kasb yozing…». Shundan keyin istalgan chatda `@bot sotuvchi` — vakansiyalar chiqadi; kartochkadagi «📤 Ulashish» vakansiyani istalgan chatga kartochka bo'lib yuboradi.
- **Yaqin ish:** ⚙️ Sozlamalar → 🏠 Yaqin joy (tuman/shahar yoki joylashuv). Yaqin ishlar oldinda, kartochkada «🏠 Sizga yaqin» yoki «~N km».

## ⚙️ AI zaxirasi va haftalik hisobot

- 5+ marta ketma-ket xato bergan AI navbat oxiriga o'tadi, surunkali ishlamasa — 2 soat dam oladi va o'zi qayta sinaladi. Oxirgi 6 soatda 2 tadan kam AI ishlagan bo'lsa — eslatma (12 soatda bir).
- Dushanba 09:00 — haftalik hisobot: obunachilar, chiqqan postlar, talabgir kasblar, izlovchilar boti, murojaatlar, ish beruvchilar, daromad, AI va baza.

## 🩺 /holat va faol soatlar

- **/holat** (yoki menyudagi «🩺 Holat»): svetofor (🟢/🟡/🔴), har bir muammo va uni hal qilish yo'li, ikkala botning bugungi baza o'qishlari, AI, navbat, kanallar, izlovchilar boti.
- **⏰ Faol soatlarga moslash** (Sozlamalar, standart yoqiq): har kuni oxirgi 14 kundagi ko'rishlardan har kanalning qaysi soatlarda ko'proq o'qilishi hisoblanadi. Faol soatlarda postlar tezroq, sokin soatlarda sekinroq chiqadi; eng faol soatlarda eng to'liq (maoshli) e'lonlar oldinga o'tadi.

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
