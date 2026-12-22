"""Vakansiya videosiga ovoz qo'yish: python vo.py [ovoz ...] (ovoz berilmasa, beshalasi)."""
import asyncio, os, re, subprocess, sys

VIDEO, MUSIC, LEN = "vakansiya_20mln.mp4", "a.wav", 18.5
# (boshlanishi, tugashi, matn): har bir gap o'z sahnasiga sig'ishi kerak
LINES = [
    (0.15, 2.75, "Yana besh millionmi?"),
    (3.25, 6.6, "Bu e'londa oyiga yigirma million so'mgacha!"),
    (6.85, 9.6, "Tajribali hanter sotuvchi kerak."),
    (9.85, 12.6, "Har o'n kunda to'lov, tushlik bepul, metro yonida."),
    (12.75, 15.0, "Yoshi o'n sakkizdan o'ttizgacha."),
    (15.2, 18.4, "Telefon raqami Telegram kanalimizda. Bizda ish uz!"),
]
# Gapiring v2: CC BY 4.0, videoning izohida "Ovoz: Gapiring" deb ko'rsatiladi
VOICES = {
    "ishontiruvchi": ("m1", "operator", "persuasive"),
    "quvnoq": ("m1", "assistant", "cheerful"),
    "yangiliklar": ("m1", "narrator", "news"),
    "ayol": ("f1", "assistant", "cheerful"),
    "sardor": "uz-UZ-SardorNeural",
}
TRIM = "silenceremove=start_periods=1:start_threshold=-45dB"


def ff(*a):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)


def dur(f):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]))


def cut_tail(f):
    """Model ba'zan gapdan keyin uzoq jimlik va mayda begona tovush qo'shadi: shuni kesadi."""
    log = subprocess.run(["ffmpeg", "-hide_banner", "-i", f, "-af", "silencedetect=-38dB:0.6", "-f", "null", "-"], capture_output=True, text=True).stderr
    gaps = list(zip(re.findall(r"silence_start: ([\d.]+)", log), re.findall(r"silence_end: ([\d.]+)", log)))
    if gaps and dur(f) - float(gaps[-1][1]) < 0.5:
        ff("-i", f, "-t", str(float(gaps[-1][0]) + 0.05), f + ".wav")
        os.replace(f + ".wav", f)


def speak(name, texts):
    raw = [f"vo_{name}_{i}_raw.wav" for i in range(len(texts))]
    v = VOICES[name]
    if isinstance(v, str):
        import edge_tts

        async def go():
            await asyncio.gather(*[edge_tts.Communicate(t.replace("'", "’"), v, rate="+8%", proxy=os.environ.get("HTTPS_PROXY")).save(f) for t, f in zip(texts, raw)])
        asyncio.run(go())
    else:
        global tts
        if "tts" not in globals():
            from gapiring import Gapiring
            tts = Gapiring()
        for t, f in zip(texts, raw):
            tts.save(f, t, voice=v[0], role=v[1], manner=v[2])
    out = []
    for f in raw:
        w = f.replace("_raw", "")
        ff("-i", f, "-af", f"{TRIM},areverse,{TRIM},areverse", "-ar", "44100", "-ac", "1", w)
        cut_tail(w)
        os.remove(f)
        out.append(w)
    return out


def main():
    names = sys.argv[1:] or list(VOICES)
    if bad := [n for n in names if n not in VOICES]:
        sys.exit(f"Bunday ovoz yo'q: {bad}. Borlari: {list(VOICES)}")
    for name in names:
        inp, fc = [], []
        for i, ((a, b, _), w) in enumerate(zip(LINES, speak(name, [x[2] for x in LINES]))):
            k = max(1, dur(w) / (b - a))
            print(f"{name} {i}: {dur(w):.2f}s, oyna {b - a:.2f}s, tezlik x{k:.2f}" + (" JUDA TEZ, matnni qisqartiring" if k > 1.25 else ""))
            inp += ["-i", w]
            fc.append(f"[{i + 2}]atempo={k:.4f},adelay={int(a * 1000)}:all=1[v{i}]")
        n = len(LINES)
        fc.append("".join(f"[v{i}]" for i in range(n)) + f"amix={n}:normalize=0,apad,atrim=0:{LEN},loudnorm=I=-15:TP=-2,aresample=44100,asplit[vo][sc]")
        fc.append("[1]volume=0.55[m];[m][sc]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=250[d];[vo][d]amix=2:normalize=0,alimiter=limit=0.89[a]")
        ff("-i", VIDEO, "-i", MUSIC, *inp, "-filter_complex", ";".join(fc), "-map", "0:v", "-map", "[a]", "-c:v", "copy",
           "-c:a", "aac", "-b:a", "192k", "-t", str(LEN), "-movflags", "+faststart", f"vakansiya_{name}.mp4")


if __name__ == "__main__":
    main()
