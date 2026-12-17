# "Bizda ish uz" — avtonom vakansiya tizimi
## Yakuniy reja (1-bosqich)

---

## 1. Umumiy tavsif

Tizim hamkor Telegram kanallaridagi vakansiyalarni avtomatik yig'adi, tekshiradi,
tozalaydi va 14 ta hudud kanali hamda 1 ta umumiy kanalga joylaydi.
Boshqaruv Telegram bot ichidagi **admin panel** orqali amalga oshiriladi.

```
Hamkor kanallar (viloyatlar bo'yicha guruhlangan)
        ↓   Userbot (sizning profilingiz) faqat o'qiydi
1. Kalit so'z filtri (tez, bepul)
2. Takrorlanish tekshiruvi
3. AI tekshiruvi: vakansiyami, halolmi, firibgarlik bormi, kasbi
        ↓   Shubhali yoki harom bo'lsa → RAD ETILADI (jurnalga yoziladi)
4. AI shablonga keltiradi, imzo va inline tugmalar qo'shiladi
        ↓
Navbat → Bot joylaydi → Viloyat kanali + Umumiy kanal
```

**Kelishilgan asosiy qarorlar:**

| Masala | Qaror |
|---|---|
| Hududlar | 14 ta alohida kanal (Qoraqalpog'iston va Toshkent shahri ham alohida) va 1 ta umumiy kanal |
| Kim o'qiydi | Userbot (sizning bitta profilingiz, API ID va hash orqali) |
| Kim joylaydi | Bot (faqat sizning kanallaringizda admin bo'ladi) |
| Manbalar | Viloyatlar bo'yicha guruhlanadi, har bir viloyatga xohlagancha kanal qo'shiladi |
| Yo'naltirish | Alohida menyu: viloyat → kanal, bir bosishda |
| Umumiy kanal | Barcha viloyatlarning hamma postlari chiqadi |
| Shubhali postlar | Avtomatik **rad etiladi** |
| Halollik | Shubha bo'lsa, **rad etiladi** |
| Juma tanaffusi | Bor |
| Bayram tabriklari | Bor |
| Reklama bo'limi | 1-bosqichda bor |
| Post ko'rinishi | AI har bir postni bir xil shablonga keltiradi |
| Inline tugmalar | Har bir post ostida bo'ladi, admin paneldan sozlanadi |
| Admin | Faqat siz + maxfiy zaxira admin (faqat favqulodda holat uchun) |
| Til | O'zbekcha postlar (lotin/kirill) → o'zbek lotin; ruscha postlar rus tilida qoladi |
| Rasm | Har bir post bizning standart suratimiz bilan chiqadi |
| Hamkor post o'chirsa | Bizdagi nusxa "❌ Vakansiya yopildi" deb belgilanadi, aloqa ma'lumotlari yashiriladi |
| Hamkor post tahrirlasa | Bizdagi nusxa ham yangilanadi |
| Shikoyat tugmasi | Yo'q |
| AI ishlov berish | 1-bosqichda bor |
| Userbot himoyasi | 1-bosqichda bor |
| Aqlli statistika | 1-bosqichda bor |

---

## 2. Admin panel: bosh menyu

```
📍 Viloyatlar (manbalar)    🔀 Yo'naltirish
📢 Mening kanallarim        🧹 Filtrlar
🕌 Halollik filtri          🚫 Rad etilganlar
📋 Navbat                   💰 Reklama
📊 Statistika               ⚙️ Sozlamalar
```

### 📍 2.1. Viloyatlar (manbalar)
- 14 ta viloyat tugmasi, har birida manbalar soni ko'rinadi: `Namangan (5)`.
- Viloyat ichida hamkor kanallar ro'yxati, bugun nechta post kelgani va holati (✅ yoki ⏸).
- **➕ Kanal qo'shish:**
  - bitta xabarda bir nechta @username yuborish mumkin (ommaviy qo'shish);
  - yopiq kanal taklif havolasi (t.me/+...) orqali qo'shish;
  - kanaldan biror postni forward qilish orqali qo'shish;
  - natija hisoboti chiqadi: qo'shildi, topilmadi, boshqa viloyatda allaqachon bor.
- Kanal ustiga bosilganda: ⏸ To'xtatish, 🔄 Boshqa viloyatga ko'chirish, 🗑 O'chirish (tasdiq bilan), 📊 Statistika.
- 20 tadan ortiq manba bo'lsa, ro'yxat sahifalarga bo'linadi.
- **"Jim" manba ogohlantirishi:** kanal N kundan beri post chiqarmasa, sizga xabar keladi.

### 🔀 2.2. Yo'naltirish
- 14 ta viloyat ro'yxati va har biri qaysi kanalga ulangani: `Namangan → @bizdaish_namangan ✅`.
- Viloyat bosilganda kanallaringiz chiqadi, bir bosishda ulanadi.
- Har bir viloyat uchun:
  - 🔘 umumiy kanalga ham yuborilsin (standart holatda yoqilgan);
  - 🔘 viloyatni vaqtincha o'chirib qo'yish.
- Ulanmagan viloyatda post to'planib qolsa, ogohlantirish keladi.

### 📢 2.3. Mening kanallarim
- Botni kanalga admin qilishingiz bilan kanal bu ro'yxatda **o'zi paydo bo'ladi**.
- Har bir kanal uchun sozlamalar:
  - imzo matni;
  - postlar orasidagi interval;
  - kunlik limit;
  - tungi tanaffus.
- Bot kanaldan chiqarilsa yoki admin huquqi olinsa, darhol ogohlantirish keladi.

### 🧹 2.4. Filtrlar
- Stop-so'zlar: reklama, kurs, rezyume, "ish qidiryapman"...
- Firibgarlik belgilari: oldindan to'lov, hujjat uchun pul, depozit, chet elga viza...
- Qora ro'yxat: telefon raqamlar va @username'lar.
- Takrorlanishni tekshirish muddati (masalan, 7 kun). Takroriy post bir kanalga ham, umumiy kanalga ham ikki marta tushmaydi.
- Minimal matn uzunligi.
- Aloqa ma'lumoti (raqam yoki username) bo'lmasa, post rad etiladi.

### 🕌 2.5. Halollik filtri
Qoida: **shubha bo'lsa, rad etiladi.** Quyidagi toifalar bloklanadi (ro'yxatni admin paneldan to'ldirish mumkin):
- spirtli ichimlik (bar, do'kon, ishlab chiqarish);
- qimor, bukmeker, kazino, tikish, lotereya;
- cho'chqa go'shti;
- tungi klub, hostes, eskort;
- fol ochish, sehr, "ekstrasens";
- foizli kredit va mikroqarz;
- oddiy banklar va mikromoliya tashkilotlaridagi ishlar;
- sigaret, vape, nos;
- musiqali restoran va to'yxonalar;
- sug'urta;
- konsert va musiqa reklamasi;
- reklamada ayollar surati.

Bu filtr **vakansiyalarga ham, reklamaga ham** qo'llanadi.

### 🚫 2.6. Rad etilganlar jurnali
Postlar avtomatik rad etilgani uchun xavfsizlik yo'li sifatida jurnal yuritiladi:
- har bir rad etilgan postning sababi ko'rsatiladi (firibgarlik, halollik, takror, stop-so'z...);
- ♻️ **Qayta tiklash** tugmasi: AI xato qilgan bo'lsa, postni bir bosishda joylash mumkin;
- 🚫 Qora ro'yxatga qo'shish tugmasi;
- jurnal 30 kundan keyin avtomatik tozalanadi.

### 📋 2.7. Navbat
- Joylanishni kutayotgan postlar ko'rinadi.
- Postni o'chirish, darhol joylash yoki vaqtini o'zgartirish mumkin.
- Navbatda 24 soatdan ortiq turgan post avtomatik o'chiriladi, shunda eski vakansiyalar chiqmaydi.

### 💰 2.8. Reklama
1. Reklama postini yuklaysiz (matn, rasm yoki video).
2. **Halollik filtri** tekshiradi.
3. Kanallarni tanlaysiz: ☑️ alohida viloyatlar yoki 🔥 hammasi.
4. Sozlamalarni belgilaysiz: vaqt, pin muddati, necha soatdan keyin avtomatik o'chirilishi.
5. Bot hammasini o'zi bajaradi va oxirida mijozga yuborishga tayyor hisobot chiqaradi (ko'rishlar soni).

Qo'shimcha imkoniyatlar:
- **Reklama kalendari:** bitta kanalga bir vaqtda ikki reklama tushmaydi.
- **Kunlik limit:** masalan, har bir kanalda kuniga ko'pi bilan 3 ta reklama.
- **Narxlar ro'yxati** obunachilar soniga qarab hisoblanadi.

### 📊 2.9. Statistika (aqlli)
- **Har kuni kechqurun avtomatik hisobot:**
  - yig'ilgan, joylangan va rad etilgan postlar (sabablari bilan);
  - viloyatlar kesimida.
- Kanallarning obunachilar o'sishi.
- **Eng ko'p ko'rilgan kasblar va viloyatlar.** Bu reklama narxini belgilash uchun kerak.
- **Hamkor kanallar reytingi:** kim qancha sifatli post berdi. Bu shartnoma ulushlarini ko'rib chiqishda dalil bo'ladi.

### 🖼 2.9.1. Standart surat
- Har bir post **bizning standart suratimiz** bilan chiqadi; manbadagi rasmlar olinmaydi.
- Surat bot orqali yuklanadi: bitta umumiy surat va xohlasangiz har bir kanal uchun alohida surat (masalan, viloyat nomi yozilgan).
- Telegram'da surat ostidagi matn 1024 belgi bilan cheklangan. AI shablonni shu hajmga sig'diradi: asosiy ma'lumotlar (lavozim, maosh, manzil, aloqa) hech qachon qisqartirilmaydi.

### 🔄 2.9.2. Hamkor post bilan sinxronlash
- Hamkor kanal postni **o'chirsa**: bizning barcha kanallarimizdagi nusxa tahrirlanadi — boshiga **"❌ Vakansiya yopildi"** qo'shiladi, **aloqa ma'lumotlari yashiriladi**.
- Hamkor kanal postni **tahrirlasa**: o'zgarish AI orqali qayta ishlanib, bizdagi nusxa ham yangilanadi.
- Har bir joylangan post qaysi manba postidan olingani bazada saqlanadi.

### 🔍 2.9.3. Qidiruv qulayliklari
- **Maosh heshteglari:** AI "5 mln", "$400", "500 ming" kabi yozuvlarni bir formatga keltiradi va oraliq heshtegini qo'shadi: #3mlngacha, #3_5mln, #5_10mln, #10mlndan.
- **Qidiruv posti:** har bir kanalda pin qilingan post — "Kasbingiz bo'yicha qidiring: #Haydovchi #Oshpaz ...". Bot uni har hafta eng ko'p uchragan kasblar bo'yicha avtomatik yangilaydi.

### 🔘 2.10. Inline tugmalar
Har bir post ostida inline tugmalar bo'ladi (ularni bot joylagani uchun bu imkoniyat bor).
- **Boshlang'ich tugmalar:**
  - ↗️ **Ulashish** — postning havolasi bilan Telegram'ning "yuborish" oynasini ochadi;
  - 📢 **Boshqa viloyatlar** — Telegram jild (chat folder) havolasi: bitta bosishda barcha 15 ta kanalga obuna;
  - 📝 **E'lon berish** — hozircha sizning profilingizga yozishga olib boradi (keyinchalik anketa/pullik e'lon botiga almashtiriladi).
- Tugmalar admin panelda **matn + havola** ko'rinishida qo'shiladi va o'zgartiriladi.
- Umumiy tugmalar barcha kanallarga qo'llanadi; har bir kanal uchun alohida tugma ham qo'shish mumkin.
- Tugmalarning tartibi va qatorlarini o'zgartirish mumkin.
- Reklama postlariga mijozning o'z tugmalari qo'shiladi.

### ⚙️ 2.11. Sozlamalar
- ⏸ / ▶️ Butun tizimni to'xtatish va yoqish.
- 🕌 **Juma tanaffusi:** juma kuni 12:00–13:30 da post chiqmaydi.
- 🌙 **Tungi tanaffus:** 00:00–07:00. Tun bo'yi to'plangan postlar ertalab interval bilan, asta-sekin chiqadi.
- ⏱ **Interval (standart):** viloyat kanallarida 3 daqiqa, umumiy kanalda 1 daqiqa. Admin paneldan o'zgartiriladi.
- ✍️ **Imzo:** bot orqali kiritiladi va o'zgartiriladi (umumiy imzo hamda har bir kanal uchun alohida imzo).
- 🎉 **Bayram tabriklari:**
  - Ramazon oyining boshlanishi;
  - Ramazon hayiti;
  - Qurbon hayiti.
  - Sanalar hijriy taqvim bo'yicha avtomatik hisoblanadi. Bayramdan 7 kun oldin bot sanani sizga eslatadi; O'zbekiston musulmonlari idorasi e'lon qilgan sana farq qilsa, bir bosishda tuzatasiz. Javob bermasangiz, hisoblangan sanada chiqadi.
  - Tabrik matnlari oldindan tayyorlanadi, bot orqali tahrirlash mumkin.
  - Bayram kuni oddiy postlar tabrikdan keyin chiqa boshlaydi.
- Admin: faqat siz.
- 🔐 **Zaxira admin:** ikkinchi profil yoki ishonchli odam ID'si. Oddiy holatda hech qanday huquqi yo'q; faqat asosiy admin akkaunti yo'qolganda tizimni boshqarishni tiklash uchun.

---

## 3. AI ishlov berish

Har bir post (kalit so'z filtridan o'tgach) AI tomonidan tekshiriladi:
1. **Haqiqiy vakansiyami?** Rezyume, reklama yoki kurs bo'lsa, rad etiladi.
2. **Halolmi?** Halollik filtri qoidalari bo'yicha tekshiriladi.
3. **Firibgarlik belgilari bormi?**
4. **Kasb toifasi** aniqlanadi va heshteg qo'shiladi (#Haydovchi, #IT, #Oshpaz...).
5. **Matn bir xil shablonga keltiriladi:**
   ```
   💼 Lavozim
   🏢 Ish beruvchi
   📍 Manzil
   💰 Maosh
   🕘 Ish vaqti
   📋 Talablar
   📞 Aloqa
   #Viloyat #Kasb
   ✍️ Imzo
   ```
   Shablon qatorlari faqat emoji bilan boshlanadi, shuning uchun o'zbekcha va ruscha postlarda bir xil ko'rinadi.
   **Til:** o'zbekcha postlar (kirill bo'lsa ham) o'zbek lotin yozuviga keltiriladi; ruscha postlar rus tilida qoladi, lekin shablon bir xil.
   Asl matnda bo'lmagan ma'lumot o'ylab topilmaydi: bo'lmasa, qator tushirib qoldiriladi. Ish beruvchining aloqa ma'lumoti aynan saqlanadi.

- AI xizmatlari bot ichidan qo'shiladi (🤖 AI xizmatlari): Claude, Gemini, Cloudflare Workers AI, Groq, OpenRouter yoki OpenAI formatidagi istalgan API.
  Ular tartib bilan sinanadi: biri ishlamasa (limit, xato), keyingisi ishlaydi. Claude pullik, qolganlarining bepul limiti bor.
- Claude tekshirishni rad etsa (refusal), post shubhali hisoblanib, rad etiladi.
- Kalit so'z filtri birinchi turadi va aniq spamni bepul o'chiradi. Shu bilan AI xarajati kamayadi.
- AI ishlamay qolsa, tizim to'xtamaydi: kalit so'z filtri bilan ishlashda davom etadi va sizga ogohlantirish yuboriladi.

---

## 4. Userbot himoyasi

- Shaxsiy emas, **alohida profil** tavsiya etiladi.
- Profilda **2FA (ikki bosqichli parol)** yoqilgan bo'lishi shart.
- Userbot **faqat o'qiydi**. Postlarni bot joylaydi, shuning uchun profilga yuk kam tushadi.
- Harakatlar orasida tasodifiy pauzalar qo'yiladi.
- **"Qizdirish":** yangi profilga manbalar 1–2 hafta davomida bosqichma-bosqich qo'shiladi.
- Telegram cheklov qo'ysa (FloodWait), tizim avtomatik sekinlashadi va sizga xabar beradi.
- Session fayli serverda himoyalangan holda saqlanadi.

---

## 5. Monitoring va o'zini tiklash

- Dastur qulasa, avtomatik qayta ishga tushadi.
- Quyidagi hollarda ogohlantirish keladi:
  - userbot sessiyasi uzilsa;
  - bot kanaldan chiqarilsa;
  - AI ishlamay qolsa;
  - server xotirasi to'lsa.
- Ma'lumotlar bazasining zaxira nusxasi har kuni botga fayl sifatida yuboriladi.
- `/status` buyrug'i tizimning to'liq holatini bir qarashda ko'rsatadi.

---

## 6. Tayyorgarlik: siz bajaradigan ishlar

| № | Ish | Izoh |
|---|---|---|
| 1 | Userbot uchun profil tayyorlash va 2FA yoqish | Alohida raqam tavsiya etiladi |
| 2 | my.telegram.org saytidan `api_id` va `api_hash` olish | **Chatga yozmang** |
| 3 | @BotFather orqali admin panel botini yaratish | Tokenni **chatga yozmang** |
| 4 | 14 ta viloyat kanali va 1 ta umumiy kanalni ochish | Bir vaqtda bo'lishi shart emas |
| 5 | Botni har bir kanalga admin qilish | Post joylash, tahrirlash, o'chirish va pin huquqlari bilan |
| 6 | Hamkor kanallar ro'yxatini viloyatlar bo'yicha tayyorlash | |
| 7 | Oracle Cloud Always Free serverini ochish | Bepul, karta faqat tasdiqlash uchun |
| 8 | Kamida bitta AI kalitini olish | Bot ichida qo'shiladi, chatga yozilmaydi |

---

## 7. Keyingi bosqichlarga qoldirilganlar

- 👤 Ish qidiruvchilar uchun shaxsiy obuna boti.
- 💳 Ish beruvchilar uchun pullik e'lon (Click/Payme).
- 🌐 Veb-sayt va Telegram Mini App.
- 📰 Kunlik dayjest.
- 🔗 Kanallararo reklama.

---

## 8. Holat

Reja kelishildi va kod yozildi. Barcha oflayn testlar o'tdi (`tests/test_offline.py`, `tests/test_admin.py`, `tests/test_ai.py`).
Haqiqiy Telegram va AI kalitlari bilan sinov serverga o'rnatilgandan keyin qilinadi.
