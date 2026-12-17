# Bizda ish — avtonom vakansiya tizimi

Hamkor Telegram kanallaridan vakansiyalarni o'qiydi. Har birini filtr va AI orqali tekshiradi (halollik, firibgarlik, takror),
bir xil shablonga keltiradi va 14 ta viloyat kanali hamda 1 ta umumiy kanalga joylaydi.

- **Ishga tushirish:** [YORIQNOMA.md](YORIQNOMA.md)
- **To'liq reja:** [REJA.md](REJA.md)

Qisqa yo'l:
1. Oracle Cloud'da server yaratayotganda `deploy/oracle-init.sh` ni Initialization script maydoniga qo'ying.
   Unda faqat `BOT_TOKEN` va `ADMIN_ID` ni to'ldiring.
2. Botga `/start` yozing → **🧭 Sozlash ro'yxati**.

Maxfiy ma'lumotlar (token, kalitlar, sessiya) repozitoriyga tushmaydi. Ular faqat serverda saqlanadi (`.env`, `data/`).
