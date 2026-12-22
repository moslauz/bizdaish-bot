# sinov kadrlari: t.sh vaqtlar...
cd "$(dirname "$0")"; ../node_modules/.bin/esbuild ep.js --bundle --outfile=b.js --log-level=error || exit 1
timeout 110 node r.js "$@"; n=$#; c=${COL:-6}; i=0; in=""; for t in "$@"; do cp f_$t.jpg q_$(printf %03d $i).jpg; i=$((i+1)); done
ffmpeg -y -loglevel error -framerate 1 -i q_%03d.jpg -vf "scale=330:-1,tile=${c}x$(((n+c-1)/c))" -frames:v 1 sheet.jpg; rm q_*.jpg
