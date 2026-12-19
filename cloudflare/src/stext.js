// Qidiruv uchun matnni bir xil ko'rinishga keltirish (bog'liqliksiz modul).
const CYR = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n",
  о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "s", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e",
  ю: "yu", я: "ya", ў: "o", қ: "k", ғ: "g", ҳ: "x" };

/** Lotin/kirill, katta/kichik harf, tutuq belgisi farqlari yo'qoladi: «Ҳайдовчи», «haydovchi», «xaydovchi» → bir xil. */
export function norm(s) {
  return String(s || "").toLowerCase().replace(/[а-яёўқғҳ]/g, (c) => CYR[c] ?? c)
    .replace(/[ʻʼ‘’`´']/g, "").replace(/(?<![cs])h/g, "x").replace(/q/g, "k").replace(/ts/g, "s")
    .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** So'z o'zagi: qo'shimchalar farq qilsa ham topilsin («sotuvchi» → «sotuvc» → «sotuvchilar» ham). */
export const stem = (w) => (w.length >= 6 ? w.slice(0, w.length - 2) : w);


export const searchText = (post, data) => norm([data?.title, data?.profession, data?.employer, data?.location, post.raw_text].filter(Boolean).join(" ")).slice(0, 3000);
