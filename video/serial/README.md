# «Oxirgi qog'oz» multseriali

3D qahramonlar (`chars.js`), 1-qism sahnalari (`ep/ep.js`), tovush (`ep/snd.py`), gaplar vaqti (`plan.py`, `lines.py`).

1. `npm i`
2. `python3 plan.py && python3 lines.py` — gaplar vaqti va lab harakati (keyin `ep/lines.js` oxiriga `;window.WP=<warp.json>` qo'shiladi)
3. `npx esbuild ep/ep.js --bundle --outfile=ep/b.js && node ep/r.js` — kadrlar (`ep/fr/`), taxminan 20 daqiqa
4. `python3 ep/snd.py` — ovoz va musiqa (`ep/snd.wav`), keyin ffmpeg bilan 24 fps yig'iladi

Ovoz: Gapiring v2 (CC BY 4.0), post matnida «Ovoz: Gapiring» deb yoziladi.

2-qism `ep2/` papkasida: `python3 ep2/lines.py` (gaplar), `python3 ep2/snd.py` (tovush), `ep2/ep.js` (sahnalar), `cover2.js` (muqova).
