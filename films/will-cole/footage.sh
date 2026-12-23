#!/bin/sh
# The parts of Will's approved video this ad uses, as numbered frames (30 a second) and two sound excerpts.
#   sh footage.sh will.mp4     the original of Wistia video 6p65esjllh, 720x1280
set -e
mkdir -p footage audio/will
size="scale=1440:2560:flags=lanczos:in_color_matrix=bt709:out_color_matrix=bt601:out_range=full,unsharp=5:5:0.5:5:5:0,format=yuvj444p"
ffmpeg -v error -y -i "$1" -an -vf "fps=30,select='between(n,16,120)+between(n,321,571)',$size" -fps_mode passthrough -frame_pts 1 -q:v 2 footage/%04d.jpg
# the noise filter delays the sound by 28 ms, so each cut starts that much later to stay in sync with his lips
clean="highpass=f=80,afftdn=nr=8:nf=-48"
ffmpeg -v error -y -i "$1" -vn -ac 1 -ar 48000 -af "$clean,atrim=0.968:4.028,asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=2.96:d=0.1" audio/will/a.wav
ffmpeg -v error -y -i "$1" -vn -ac 1 -ar 48000 -af "$clean,atrim=10.958:18.768,asetpts=PTS-STARTPTS,afade=t=in:d=0.03,afade=t=out:st=7.68:d=0.13" audio/will/b.wav
