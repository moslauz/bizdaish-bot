# Vakansiya videosi (Reels, 1080x1920)

`v.html` - sahnalar, `r.js` - kadrlar, `a.py` - musiqa, `vo.py` - o'zbekcha ovoz (Gapiring v2 va edge-tts).

```bash
npm install && pip install numpy edge-tts gapiring "tokenizers<0.23"
node r.js && python3 a.py
ffmpeg -framerate 30 -i fr/%04d.jpg -i a.wav -vf format=yuv420p -c:v libx264 -crf 17 -c:a aac -b:a 192k -movflags +faststart -t 18.5 vakansiya_20mln.mp4
python3 vo.py            # beshala ovoz
python3 vo.py quvnoq     # bittasi
```

`r.js` uchun Playwright va Chromium kerak. Tayyor natija: `vakansiya_Sardor.mp4`, muqova: `muqova_20mln.jpg`.

Ovozlar: `ishontiruvchi`, `quvnoq`, `yangiliklar` (erkak), `ayol`, `sardor`. Birinchi to'rttasi Gapiring v2 (CC BY 4.0): bunday videoning izohida "Ovoz: Gapiring" deb yoziladi.
