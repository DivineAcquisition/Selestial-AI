"""Turns the rendered bodies into pages for ../screens: the app's stylesheet and font, and drawings in place of a real home's photos.
python wrap.py <folder with *.body and app.css> <repo root>"""
import glob, os, re, shutil, sys
src, root = sys.argv[1:3]; out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../screens/"); os.makedirs(out, exist_ok=True)
shutil.copy(root + "/src/fonts/InterVariable.woff2", out + "Inter.woff2")
css = re.sub(r"/\*.*?\*/", "", open(src + "/app.css").read(), flags=re.S); open(out + "app.css", "w").write(re.sub(r"\n\s+", "\n", css))
PHOTOS = ["before", "kitchen", "bathroom", "shower"]
for f in sorted(glob.glob(src + "/*.body")):
    body = open(f).read(); n = iter(PHOTOS); body = re.sub(r'<img src="https://example[^"]*"', lambda m: f'<img src="../photos/{next(n)}.svg"', body).replace(' loading="lazy"', "")
    open(out + os.path.basename(f)[:-5] + ".html", "w").write('<!doctype html><html lang="en" class="light"><head><meta charset="utf-8"><link rel="stylesheet" href="app.css"><style>@font-face{font-family:Inter;src:url(Inter.woff2);font-weight:100 900}:root{--font-sans:Inter}html,body{overflow:hidden}</style></head><body><main>' + body + "</main></body></html>")
    print(os.path.basename(f), len(body))
