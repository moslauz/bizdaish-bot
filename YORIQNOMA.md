# Ishga tushirish yo'riqnomasi

Kod, o'rnatish va sozlashning hammasi tayyor. Sizdan faqat **shaxsingiz, telefoningiz va kartangiz kerak bo'ladigan** ishlar qoladi.
Ularni hech kim siz uchun qila olmaydi: hisoblar sizning nomingizga ochiladi, kodlar sizning telefoningizga keladi.

**Qisqa yo'l (taxminan 30–40 daqiqa):**
1. Bot yarating va tokenni oling (3-bo'lim) → Telegram ID'ingizni bilib oling (4-bo'lim).
2. Oracle'da server oching va `deploy/oracle-init.sh` matnini qo'ying (7-bo'lim). Server hamma narsani o'zi o'rnatadi.
3. Botga `/start` yozing → **🧭 Sozlash ro'yxati**. Bot qolgan hamma qadamni tugmalar bilan ko'rsatadi:
   - userbotni ulash (`/ulash`);
   - AI qo'shish;
   - kanallar, yo'naltirish va manbalar;
   - standart surat va imzo.

> 🔒 **Asosiy qoida:** token, `api_hash`, parol, kod va AI kalitini **hech qachon shu chatga yozmang**.
> Ular faqat Oracle formasiga (token) yoki o'z botingizga kiritiladi. Bot maxfiy xabarlarni saqlagach darhol o'chiradi.

---

## 1. Userbot uchun profil

1. Alohida SIM-karta bilan yangi Telegram profil oching (tavsiya), yoki ikkinchi profilingizdan foydalaning.
2. **2FA (ikki bosqichli parol)ni yoqing:**
   Telegram → Sozlamalar → Maxfiylik va xavfsizlik → Ikki bosqichli tasdiqlash → Parol o'rnatish.
3. Profilga ism va rasm qo'ying, shunda u "tirik" profilga o'xshaydi.
4. Hamkor kanallarga hozircha qo'lda obuna bo'lish **shart emas**: admin paneldan kanal qo'shganingizda tizim o'zi obuna bo'ladi.

## 2. API ID va API Hash

1. Shu userbot profili bilan kiring: **https://my.telegram.org**
2. Telefon raqamni kiriting → Telegram'ga kelgan kodni kiriting.
3. **"API development tools"** bo'limini oching.
4. Formani to'ldiring:
   - App title: `Bizda ish` (ixtiyoriy nom);
   - Short name: `bizdaish`;
   - Platform: `Other`.
5. **App api_id** (raqam) va **App api_hash** (uzun matn) chiqadi. Ularni server ishga tushgach botga yuborasiz:
   `/ulash` → api_id → api_hash → telefon raqam → kod → 2FA parol.
   Kodni raqamlar orasiga harf qo'yib yuboring (masalan `1a2b3c4d5`), aks holda Telegram kodni bekor qiladi.

## 3. Bot (admin panel va joylash uchun)

1. Telegram'da oching: **https://t.me/BotFather**
2. `/newbot` buyrug'ini yuboring.
3. Bot nomini yozing, masalan: `Bizda ish admin`.
4. Username yozing, oxiri `bot` bilan tugashi kerak, masalan: `bizdaish_admin_bot`.
5. BotFather **token** beradi (`1234567890:AA...` ko'rinishida). Xavfsiz joyga saqlang.

## 4. Telegram ID'laringiz

Admin panel faqat sizga ochilishi uchun ID raqamingiz kerak.

1. **https://t.me/userinfobot** ni oching va `/start` bosing.
2. Chiqqan **Id** raqamini yozib oling. Bu ID'ni chatda aytishingiz mumkin, u maxfiy emas.
3. **Zaxira admin** uchun xuddi shu ishni o'sha profil (ikkinchi profilingiz yoki ishonchli odam) bilan qiling.

## 5. Kanallar (14 ta viloyat va 1 ta umumiy)

1. Har bir kanalni oching (hammasini birdan ochish shart emas).
2. Har biriga **botni admin qiling**: Kanal → Adminlar → Admin qo'shish → botingizni toping. Quyidagi huquqlarni yoqing:
   - ✅ Xabar joylash;
   - ✅ Boshqalarning xabarlarini tahrirlash;
   - ✅ Boshqalarning xabarlarini o'chirish.
3. Bot qo'shilishi bilan kanal admin panelda o'zi paydo bo'ladi.

**"Boshqa viloyatlar" tugmasi uchun jild havolasi** (kanallar ochilgandan keyin qilinadi):

1. Telegram → Sozlamalar → Chat jildlari → Yangi jild yaratish.
2. Nomini yozing (masalan, "Bizda ish") va 15 ta kanalni qo'shing.
3. "Jilddan havola ulashish" (Share folder) → **havolani nusxalang** (`t.me/addlist/...`).
4. Bu havolani keyin admin panelga kiritasiz.

## 6. AI xizmatlari (bot ichidan qo'shiladi)

AI kalitlari `.env` fayliga yozilmaydi. Ular **botning o'zida** qo'shiladi:
admin panel → **🤖 AI xizmatlari** → **➕ AI qo'shish**. Bot kalit yozilgan xabaringizni saqlagan zahoti o'chirib tashlaydi.
Kalit kunlik zaxira nusxaga ham tushmaydi.

Bir nechta AI qo'shish mumkin. Ular tartib bilan ishlaydi: birinchisining limiti tugasa yoki xato bersa, keyingisi ishga tushadi.
Hech biri ishlamasa, postlar faqat kalit so'z filtri orqali o'tadi va sizga xabar keladi.

| Xizmat | Narxi | Kalit qayerdan olinadi |
|---|---|---|
| **Claude** (eng aniq) | Pullik, Visa/Mastercard kerak | https://platform.claude.com → API Keys |
| **Gemini** | Bepul limiti bor | https://aistudio.google.com/apikey |
| **Cloudflare Workers AI** | Kunlik bepul limiti bor | https://dash.cloudflare.com → My Profile → API Tokens → «Workers AI» shabloni. Account ID ham kerak bo'ladi |
| **Groq** | Bepul limiti bor | https://console.groq.com/keys |
| **OpenRouter** va boshqalar | Modelga qarab | https://openrouter.ai/keys yoki OpenAI formatidagi istalgan API |

**Byudjet 0 bo'lsa:** avval Gemini, keyin Cloudflare va Groq'ni zaxira qilib qo'shing.
**Aniqlik muhim bo'lsa:** Claude'ni birinchi qilib qo'ying, bepul xizmatlar zaxira bo'lib turadi.

Har bir xizmat sahifasida quyidagi tugmalar bor:
- 🧪 sinash;
- ⬆️ birinchi qilish;
- ⏸ to'xtatish;
- 🧠 modelni almashtirish;
- 🔑 kalitni almashtirish;
- 📃 mavjud modellar ro'yxati.

> Bepul limitlar va model nomlari vaqti-vaqti bilan o'zgaradi. Biror xizmat «Model topilmadi» desa, «📃 Modellar ro'yxati»dan yangisini tanlang.
> Claude uchun xarajat chegarasini platform.claude.com → **Limits** bo'limida qo'yib qo'ying.

## 7. Server: Oracle Cloud Always Free (bepul)

Tizim kechayu kunduz ishlashi uchun server kerak. **Oracle Cloud Always Free** bepul server beradi.
Ro'yxatdan o'tishda karta faqat tasdiqlash uchun so'raladi (vaqtincha kichik summa ushlanib, keyin qaytariladi).

1. https://www.oracle.com/cloud/free/ → **Start for free**.
2. **Home Region**ni tanlang. ⚠️ Uni keyin o'zgartirib bo'lmaydi. Yaqinroq region tanlang, masalan **Germany Central (Frankfurt)**.
3. Karta bilan tasdiqlang va hisob ochilishini kuting (bir necha daqiqadan bir necha soatgacha).
4. **Compute → Instances → Create instance**:
   - **Image:** Canonical **Ubuntu 24.04**;
   - **Shape:** «Always Free-eligible» belgisi borlaridan **VM.Standard.A1.Flex** (ARM, 1 OCPU, 6 GB RAM).
     Agar «Out of capacity» desa, **VM.Standard.E2.1.Micro** (1 GB RAM) ni tanlang, bizning tizimga u ham yetadi;
   - **SSH keys:** «Generate a key pair for me» → **Save private key** (faylni xavfsiz saqlang, hech kimga bermang).
5. **Show advanced options → Management → Initialization script → Paste cloud-init script**.
   Maydonga `deploy/oracle-init.sh` faylining **butun matnini** qo'ying. Faqat ikki qatorni to'ldiring:
   `BOT_TOKEN` (BotFather bergan token) va `ADMIN_ID` (@userinfobot bergan raqam).
6. **Create** bosing. 5–10 daqiqadan so'ng bot sizga «✅ Tizim ishga tushdi» deb yozadi. Server sozlamasi shu bilan tugadi,
   serverga kirish yoki buyruq yozish shart emas.
7. Keyinchalik men kodni yangilasam, **⚙️ Sozlamalar → 🔄 Kodni yangilash** tugmasini bosasiz, tizim o'zi yangilanadi.

Agar 10 daqiqadan keyin ham bot yozmasa, Oracle'da server sahifasini oching va holatini menga ayting
(«Running» yoki boshqa). Token va kalitlarni yubormang.

**Muhim — «bo'sh turgan» server:** Oracle 7 kun davomida juda kam yuklangan bepul serverlarni qaytarib olishi mumkin.
Bizning bot kam resurs ishlatadi, shuning uchun bu xavf bor. Ikki himoya qilamiz:
- ma'lumotlar bazasining zaxira nusxasi har kuni botda sizga yuboriladi, server yo'qolsa ham hammasi tiklanadi;
- xohlasangiz, hisobni **Pay As You Go**ga o'tkazish mumkin. Bepul resurslar bepulligicha qoladi, faqat bepul limitdan oshgan narsa
  uchun pul olinadi. Bunda **Budgets** bo'limida, masalan, $1 lik ogohlantirish qo'ying. Bu bosqichni qilishdan oldin Oracle
  sahifasidagi shartlarni o'qib chiqing.

Manbalar: https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm ,
https://www.infoq.com/news/2026/07/oracle-cloud-free-tier-limits/

**Private key va boshqa maxfiy ma'lumotlarni chatga yozmang.**

## 8. Standart surat

Har bir post shu surat bilan chiqadi.
- O'lcham: **1280×720** (yotiq) yoki **1080×1080** (kvadrat).
- Ustida kanal nomi va logotip bo'lsin; viloyat kanallari uchun viloyat nomi yozilgan alohida variantlar ham qilsa bo'ladi.
- Xohlasangiz, Canva'da dizaynini tayyorlashda yordam beraman.

## 9. Hamkor kanallar ro'yxati

Admin panel ishga tushganda kiritasiz, lekin hozirdan tayyorlab qo'ysangiz qulay:

| Viloyat | Hamkor kanallar |
|---|---|
| Toshkent shahri | @... , @... |
| Toshkent viloyati | |
| Andijon | |
| Buxoro | |
| Farg'ona | |
| Jizzax | |
| Xorazm | |
| Namangan | |
| Navoiy | |
| Qashqadaryo | |
| Qoraqalpog'iston | |
| Samarqand | |
| Sirdaryo | |
| Surxondaryo | |

---

## Tekshiruv ro'yxati

- [ ] Userbot profili va 2FA
- [ ] `api_id` va `api_hash`
- [ ] Bot tokeni
- [ ] Telegram ID (sizniki va zaxira admin)
- [ ] Kanallar va bot admin qilingan
- [ ] Jild havolasi
- [ ] Kamida bitta AI kaliti (bot orqali qo'shiladi)
- [ ] Oracle Cloud server (cloud-init skripti bilan)
- [ ] Standart surat
- [ ] Hamkor kanallar ro'yxati
