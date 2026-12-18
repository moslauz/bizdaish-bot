# Bizda ish — avtonom vakansiya tizimi

Hamkor Telegram kanallaridan vakansiyalarni o'qiydi. Har birini filtr va AI orqali tekshiradi (halollik, firibgarlik, takror),
bir xil shablonga keltiradi va 14 ta viloyat kanali hamda 1 ta umumiy kanalga joylaydi.

## Ikki versiya

| | Cloudflare (asosiy) | Python (server) |
|---|---|---|
| Papka | [`cloudflare/`](cloudflare/) | `app/`, `deploy/` |
| Server | kerak emas, bepul | Oracle yoki boshqa VPS |
| Hamkor kanallar | faqat ochiq (t.me/s orqali) | ochiq va yopiq (userbot orqali) |
| Yo'riqnoma | [cloudflare/YORIQNOMA.md](cloudflare/YORIQNOMA.md) | [YORIQNOMA.md](YORIQNOMA.md) |

To'liq reja: [REJA.md](REJA.md).

Maxfiy ma'lumotlar (token, kalitlar, sessiya) repozitoriyga tushmaydi. Ular faqat Cloudflare Secrets ichida yoki serverda saqlanadi.
