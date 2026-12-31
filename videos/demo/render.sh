#!/bin/bash
# bash render.sh <folder> <out.mp4>  (CUT=2: the second cut)  each act is drawn with only its own screens loaded, then joined and given its sound. Run it again to go on after a stop.
set -e; mkdir -p "$1"; D=$(realpath "$1"); OUT=$(realpath -m "$2"); cd "$(dirname "$0")"; i=0; : > "$D/list"
while read -r acts from to; do
  i=$((i + 1)); echo "file '$i.mp4'" >> "$D/list"; [ -s "$D/$i.done" ] && continue
  node ../intro/render.mjs "$D/$i.mp4" --film ../demo --query "?acts=$acts${CUT:+&cut=$CUT}" --from "$from" --to "$to" --audio "audio/mix$CUT.wav" --jobs "${JOBS:-4}" --crf 10 < /dev/null; echo ok > "$D/$i.done"
done <<< "$([ "$CUT" = 2 ] && echo "1 0 66.6
1,2 66.6 69.8
2 69.8 126.6
2,3 126.6 128.4
3 128.4 178.2
3,4 178.2 179.4
4 179.4 225
4 225 300" || echo "1 0 48.4
1,2 48.4 49.6
2 49.6 109.6
2,3 109.6 111
3 111 161.4
3,4 161.4 162.8
4 162.8 224")"
T="-color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709"
ffmpeg -nostdin -v error -y -f concat -safe 0 -i "$D/list" -i "audio/mix$CUT.wav" -map 0:v -map 1:a -af alimiter=limit=0.8:level=false -c:v libx264 -preset "${PRESET:-medium}" -crf "${CRF:-18}" -profile:v high -level 4.2 -pix_fmt yuv420p $T -c:a aac -b:a 256k -movflags +faststart -shortest "$OUT"
