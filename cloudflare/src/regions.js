// 14 ta hudud va "Butun O'zbekiston" manbalar guruhi (app/regions.py dan ko'chirilgan).
import { W } from "./filters.js";

export const REGIONS = [
  { slug: "toshkent_sh", name: "Toshkent shahri", hashtag: "Toshkent", keywords: ["toshkent shahri", "toshkent sh", "chilonzor", "yunusobod", "mirzo ulug'bek", "mirzo ulugbek", "yakkasaroy", "shayxontohur", "olmazor", "uchtepa", "sergeli", "yashnobod", "mirobod", "bektemir", "yangihayot", "чиланзар", "юнусабад", "мирзо улугбек", "яккасарай", "шайхантахур", "алмазар", "учтепа", "сергели", "яшнабад", "мирабад", "бектемир", "ташкент", "тошкент"] },
  { slug: "toshkent_v", name: "Toshkent viloyati", hashtag: "Toshkent_viloyati", keywords: ["toshkent viloyati", "chirchiq", "olmaliq", "angren", "bekobod", "nurafshon", "yangiyo'l", "yangiyul", "zangiota", "qibray", "parkent", "bo'stonliq", "bostonliq", "g'azalkent", "ohangaron", "piskent", "chinoz", "ташкентская область", "чирчик", "алмалык", "ангрен", "бекабад", "нурафшан", "янгиюль", "зангиата", "кибрай", "паркент", "бостанлык", "газалкент", "ахангаран", "пскент", "чиназ"] },
  { slug: "andijon", name: "Andijon", hashtag: "Andijon", keywords: ["andijon", "asaka", "xonobod", "shahrixon", "qo'rg'ontepa", "андижан", "андижон", "асака", "ханабад", "шахрихан", "кургантепа"] },
  { slug: "buxoro", name: "Buxoro", hashtag: "Buxoro", keywords: ["buxoro", "kogon", "g'ijduvon", "gijduvon", "qorako'l", "vobkent", "бухара", "бухоро", "каган", "гиждуван", "каракуль", "вабкент"] },
  { slug: "fargona", name: "Farg'ona", hashtag: "Fargona", keywords: ["farg'ona", "fargona", "farg‘ona", "qo'qon", "qoqon", "marg'ilon", "margilon", "quvasoy", "rishton", "oltiariq", "beshariq", "фергана", "фаргона", "коканд", "маргилан", "кувасай", "риштан"] },
  { slug: "jizzax", name: "Jizzax", hashtag: "Jizzax", keywords: ["jizzax", "zomin", "g'allaorol", "gallaorol", "джизак", "жиззах", "зомин", "галляарал"] },
  { slug: "xorazm", name: "Xorazm", hashtag: "Xorazm", keywords: ["xorazm", "urganch", "xiva", "xonqa", "hazorasp", "shovot", "хорезм", "хоразм", "ургенч", "урганч", "хива", "ханка", "хазарасп"] },
  { slug: "namangan", name: "Namangan", hashtag: "Namangan", keywords: ["namangan", "chust", "kosonsoy", "to'raqo'rg'on", "uchqo'rg'on", "chortoq", "наманган", "чуст", "касансай", "туракурган", "учкурган", "чартак"] },
  { slug: "navoiy", name: "Navoiy", hashtag: "Navoiy", keywords: ["navoiy", "zarafshon", "uchquduq", "karmana", "nurota", "навои", "навоий", "зарафшан", "учкудук", "кармана", "нурата"] },
  { slug: "qashqadaryo", name: "Qashqadaryo", hashtag: "Qashqadaryo", keywords: ["qashqadaryo", "qarshi", "shahrisabz", "g'uzor", "koson", "кашкадарья", "қашқадарё", "карши", "шахрисабз", "китаб", "гузар", "касан", "мубарек"] },
  { slug: "qoraqalpogiston", name: "Qoraqalpog'iston", hashtag: "Qoraqalpogiston", keywords: ["qoraqalpog'iston", "qoraqalpogiston", "nukus", "xo'jayli", "beruniy", "to'rtko'l", "chimboy", "mo'ynoq", "каракалпак", "нукус", "ходжейли", "беруни", "турткуль", "чимбай", "муйнак"] },
  { slug: "samarqand", name: "Samarqand", hashtag: "Samarqand", keywords: ["samarqand", "kattaqo'rg'on", "kattaqorgon", "urgut", "bulung'ur", "jomboy", "pastdarg'om", "самарканд", "самарқанд", "каттакурган", "ургут", "булунгур", "джамбай"] },
  { slug: "sirdaryo", name: "Sirdaryo", hashtag: "Sirdaryo", keywords: ["sirdaryo", "guliston", "yangiyer", "boyovut", "сырдарья", "сирдарё", "гулистан", "янгиер", "баяут"] },
  { slug: "surxondaryo", name: "Surxondaryo", hashtag: "Surxondaryo", keywords: ["surxondaryo", "termiz", "denov", "sherobod", "boysun", "jarqo'rg'on", "сурхандарья", "сурхондарё", "термез", "денау", "шерабад", "байсун", "джаркурган"] },
];

export const BUTUN = { slug: "butun", name: "🌐 Butun O'zbekiston", hashtag: "Ozbekiston", keywords: [] };
export const SOURCE_GROUPS = [...REGIONS, BUTUN];
export const REGION_BY_SLUG = Object.fromEntries(SOURCE_GROUPS.map((r) => [r.slug, r]));
export const rname = (slug) => (REGION_BY_SLUG[slug] ? REGION_BY_SLUG[slug].name : slug);

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matndan viloyatlarni kalit so'zlar bo'yicha aniqlaydi (butun guruhi uchun). */
export function detectRegions(text, extraWords = {}) {
  const low = (text || "").toLowerCase().replace(/[ʻʼ‘’]/g, "'");
  const found = [];
  for (const r of REGIONS) {
    const words = [...r.keywords, ...(extraWords[r.slug] || [])];
    for (const w of words) {
      const re = new RegExp(`(?<!${W})${reEsc(w.toLowerCase())}(?!${W})`, "u");
      if (re.test(low)) { found.push(r.slug); break; }
    }
  }
  return found;
}
