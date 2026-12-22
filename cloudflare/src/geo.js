// Joylashuv → viloyat: eng yaqin shahar/tuman markazi bo'yicha (tashqi xizmatga so'rov yuborilmaydi).
const TOWNS = {
  toshkent_sh: [[41.311, 69.279], [41.275, 69.204], [41.364, 69.289], [41.227, 69.22], [41.30, 69.35], [41.33, 69.34], [41.35, 69.22], [41.21, 69.33]],
  toshkent_v: [[41.469, 69.582], [40.844, 69.598], [41.017, 70.144], [40.221, 69.269], [41.05, 69.36], [41.112, 69.047], [41.558, 69.771], [40.906, 69.638],
    [40.897, 69.35], [40.936, 68.76], [41.40, 69.20], [41.37, 69.88]],
  andijon: [[40.783, 72.344], [40.641, 72.239], [40.80, 73.0], [40.71, 72.06], [40.73, 72.76], [40.87, 72.95]],
  buxoro: [[39.775, 64.428], [39.722, 64.55], [40.10, 64.68], [39.50, 63.85], [40.13, 63.45], [39.42, 63.80], [40.0, 64.2]],
  fargona: [[40.389, 71.786], [40.528, 70.943], [40.471, 71.725], [40.30, 71.98], [40.357, 71.284], [40.43, 70.61], [40.52, 72.07]],
  jizzax: [[40.116, 67.842], [39.96, 68.40], [40.02, 67.59], [40.52, 68.03], [40.32, 67.95]],
  xorazm: [[41.55, 60.631], [41.378, 60.364], [41.47, 60.78], [41.32, 61.07], [41.65, 60.30]],
  namangan: [[40.998, 71.672], [41.0, 71.24], [41.25, 71.55], [41.07, 71.82], [41.11, 72.08], [40.87, 71.11], [41.0, 71.51]],
  navoiy: [[40.103, 65.374], [41.574, 64.20], [42.157, 63.556], [40.56, 65.69], [40.14, 65.35], [40.28, 65.15]],
  qashqadaryo: [[38.861, 65.789], [39.058, 66.834], [39.13, 66.88], [38.62, 66.25], [39.04, 65.58], [39.26, 65.15], [38.35, 66.5], [38.98, 66.68]],
  qoraqalpogiston: [[42.46, 59.61], [42.40, 59.45], [41.69, 60.75], [41.55, 61.0], [42.94, 59.77], [43.77, 59.02], [43.07, 58.90]],
  samarqand: [[39.654, 66.959], [39.90, 66.26], [39.40, 67.24], [39.76, 67.27], [39.70, 67.09], [39.97, 66.49], [39.97, 66.85], [39.6, 66.29]],
  sirdaryo: [[40.489, 68.784], [40.275, 68.822], [40.85, 68.66], [40.37, 69.02], [40.22, 69.12]],
  surxondaryo: [[37.224, 67.278], [38.27, 67.89], [37.66, 67.0], [38.21, 67.2], [37.5, 67.42], [38.0, 67.79], [37.83, 67.58]],
};

const km = (a, b) => {
  const r = Math.PI / 180;
  const x = (b[1] - a[1]) * r * Math.cos(((a[0] + b[0]) / 2) * r), y = (b[0] - a[0]) * r;
  return Math.sqrt(x * x + y * y) * 6371;
};

/** Eng yaqin viloyat (O'zbekistondan juda uzoq bo'lsa — null). */
export function regionByLocation(lat, lon) {
  let best = null, dist = Infinity;
  for (const [slug, pts] of Object.entries(TOWNS)) {
    for (const p of pts) {
      const d = km([lat, lon], p);
      if (d < dist) { dist = d; best = slug; }
    }
  }
  return dist <= 150 ? best : null;
}

// ------------------------------------------------------------------ shahar va tumanlar (yaqin ishni topish uchun)
// [nom, viloyat, kenglik, uzunlik]. Koordinatalar taxminiy (tuman markazi) — masofa «~N km» ko'rinishida beriladi.
const P = [
  ["Chilonzor", "toshkent_sh", 41.275, 69.204], ["Yunusobod", "toshkent_sh", 41.364, 69.289], ["Mirzo Ulug'bek", "toshkent_sh", 41.33, 69.34],
  ["Yakkasaroy", "toshkent_sh", 41.29, 69.26], ["Mirobod", "toshkent_sh", 41.29, 69.29], ["Shayxontohur", "toshkent_sh", 41.32, 69.23],
  ["Olmazor", "toshkent_sh", 41.35, 69.22], ["Uchtepa", "toshkent_sh", 41.29, 69.17], ["Sergeli", "toshkent_sh", 41.227, 69.22],
  ["Yashnobod", "toshkent_sh", 41.30, 69.35], ["Bektemir", "toshkent_sh", 41.21, 69.33], ["Yangihayot", "toshkent_sh", 41.20, 69.24],
  ["Chirchiq", "toshkent_v", 41.469, 69.582], ["Olmaliq", "toshkent_v", 40.844, 69.598], ["Angren", "toshkent_v", 41.017, 70.144],
  ["Bekobod", "toshkent_v", 40.221, 69.269], ["Yangiyo'l", "toshkent_v", 41.112, 69.047], ["Ohangaron", "toshkent_v", 40.906, 69.638],
  ["G'azalkent", "toshkent_v", 41.558, 69.771], ["Nurafshon", "toshkent_v", 41.04, 69.36], ["Parkent", "toshkent_v", 41.29, 69.68],
  ["Andijon", "andijon", 40.783, 72.344], ["Asaka", "andijon", 40.641, 72.239], ["Xonobod", "andijon", 40.80, 73.0], ["Shahrixon", "andijon", 40.71, 72.06],
  ["Qo'rg'ontepa", "andijon", 40.73, 72.76], ["Paxtaobod", "andijon", 40.93, 72.50], ["Baliqchi", "andijon", 40.87, 71.85],
  ["Buxoro", "buxoro", 39.775, 64.428], ["Kogon", "buxoro", 39.722, 64.55], ["G'ijduvon", "buxoro", 40.10, 64.68], ["Qorako'l", "buxoro", 39.50, 63.85],
  ["Farg'ona", "fargona", 40.389, 71.786], ["Qo'qon", "fargona", 40.528, 70.943], ["Marg'ilon", "fargona", 40.471, 71.725], ["Quva", "fargona", 40.52, 72.07],
  ["Rishton", "fargona", 40.357, 71.284], ["Beshariq", "fargona", 40.43, 70.61], ["Quvasoy", "fargona", 40.30, 71.98],
  ["Jizzax", "jizzax", 40.116, 67.842], ["Zomin", "jizzax", 39.96, 68.40], ["G'allaorol", "jizzax", 40.02, 67.59], ["Do'stlik", "jizzax", 40.52, 68.03],
  ["Urganch", "xorazm", 41.55, 60.631], ["Xiva", "xorazm", 41.378, 60.364], ["Xonqa", "xorazm", 41.47, 60.78], ["Hazorasp", "xorazm", 41.32, 61.07],
  ["Namangan", "namangan", 40.998, 71.672], ["Chust", "namangan", 41.0, 71.24], ["Kosonsoy", "namangan", 41.25, 71.55], ["Chortoq", "namangan", 41.07, 71.82],
  ["Uychi", "namangan", 41.08, 71.92], ["Uchqo'rg'on", "namangan", 41.11, 72.08], ["Pop", "namangan", 40.87, 71.11], ["To'raqo'rg'on", "namangan", 41.0, 71.51],
  ["Navoiy", "navoiy", 40.103, 65.374], ["Zarafshon", "navoiy", 41.574, 64.20], ["Uchquduq", "navoiy", 42.157, 63.556], ["Nurota", "navoiy", 40.56, 65.69],
  ["Qarshi", "qashqadaryo", 38.861, 65.789], ["Shahrisabz", "qashqadaryo", 39.058, 66.834], ["Kitob", "qashqadaryo", 39.13, 66.88],
  ["G'uzor", "qashqadaryo", 38.62, 66.25], ["Koson", "qashqadaryo", 39.04, 65.58], ["Muborak", "qashqadaryo", 39.26, 65.15], ["Yakkabog'", "qashqadaryo", 38.98, 66.68],
  ["Nukus", "qoraqalpogiston", 42.46, 59.61], ["Xo'jayli", "qoraqalpogiston", 42.40, 59.45], ["Beruniy", "qoraqalpogiston", 41.69, 60.75],
  ["To'rtko'l", "qoraqalpogiston", 41.55, 61.0], ["Chimboy", "qoraqalpogiston", 42.94, 59.77], ["Qo'ng'irot", "qoraqalpogiston", 43.07, 58.90],
  ["Samarqand", "samarqand", 39.654, 66.959], ["Kattaqo'rg'on", "samarqand", 39.90, 66.26], ["Urgut", "samarqand", 39.40, 67.24],
  ["Bulung'ur", "samarqand", 39.76, 67.27], ["Jomboy", "samarqand", 39.70, 67.09], ["Ishtixon", "samarqand", 39.97, 66.49], ["Payariq", "samarqand", 39.97, 66.85],
  ["Guliston", "sirdaryo", 40.489, 68.784], ["Yangiyer", "sirdaryo", 40.275, 68.822], ["Shirin", "sirdaryo", 40.22, 69.12], ["Sirdaryo", "sirdaryo", 40.85, 68.66],
  ["Termiz", "surxondaryo", 37.224, 67.278], ["Denov", "surxondaryo", 38.27, 67.89], ["Sherobod", "surxondaryo", 37.66, 67.0], ["Sho'rchi", "surxondaryo", 38.0, 67.79],
  ["Qumqo'rg'on", "surxondaryo", 37.83, 67.58], ["Boysun", "surxondaryo", 38.21, 67.2],
];
const normKey = (s) => String(s).toLowerCase().replace(/[ʻʼ‘’`´']/g, "").replace(/(?<![cs])h/g, "x").replace(/q/g, "k").replace(/\s+/g, " ").trim();
export const PLACES = P.map(([name, region, lat, lon]) => {
  const key = normKey(name);
  // to'liq so'z yoki o'zbekcha qo'shimcha bilan: «Chilonzorda», «Qo'qonlik» — ha; «popular» — yo'q
  return { key, name, region, lat, lon, re: new RegExp(`(?:^| )${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:da|ga|dan|ning|lik|dagi|ka|ga|dagi|liklar)?(?= |$)`) };
});
export const PLACE_BY_KEY = Object.fromEntries(PLACES.map((p) => [p.key, p]));
export const placesIn = (region) => PLACES.filter((p) => p.region === region);
export const kmBetween = (a, b) => km([a.lat, a.lon], [b.lat, b.lon]);

/** Eng yaqin shahar/tuman (25 km ichida). */
export function placeByLocation(lat, lon) {
  let best = null, dist = Infinity;
  for (const p of PLACES) { const d = km([lat, lon], [p.lat, p.lon]); if (d < dist) { dist = d; best = p; } }
  return dist <= 25 ? best : null;
}

/** Normallashgan matndan (stext) shahar/tumanni topadi — faqat berilgan viloyatlar ichidan, so'z boshidan. */
export function placeInText(stext, regions) {
  const t = stext || "";
  for (const p of PLACES) {
    if (regions && !regions.includes(p.region)) continue;
    if (p.re.test(t)) return p;
  }
  return null;
}
