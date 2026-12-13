# 같은 크롭으로 변형을 나란히 붙인다: compare-note-light.png, compare-note-dark.png, compare-tasks-light.png
import sys, os
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
names = ["indigo", "blue", "teal", "amber", "rose", "graphite"]
crops = {"note-light": (248, 48, 1440, 520), "note-dark": (248, 48, 1440, 520), "tasks-light": (480, 230, 1210, 660)}
try: font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 28)
except Exception: font = ImageFont.load_default()
for key, box in crops.items():
    tiles = [Image.open(os.path.join(out, f"{n}-{key}.png")).convert("RGB").crop(box) for n in names]
    w, h = tiles[0].size; cols = 2; rows = (len(tiles) + 1) // 2; lab = 44
    sheet = Image.new("RGB", (cols * w + 10, rows * (h + lab) ), (128, 128, 128))
    d = ImageDraw.Draw(sheet)
    for i, (n, t) in enumerate(zip(names, tiles)):
        x = (i % cols) * (w + 10); y = (i // cols) * (h + lab)
        d.rectangle([x, y, x + w, y + lab], fill=(30, 30, 34)); d.text((x + 14, y + 8), n + (" (current)" if n == "indigo" else ""), fill=(255, 255, 255), font=font)
        sheet.paste(t, (x, y + lab))
    sheet.save(os.path.join(out, f"compare-{key}.png"))
print("ok")
