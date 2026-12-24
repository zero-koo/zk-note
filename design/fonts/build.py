# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0"]
# ///
"""src/fonts 의 글꼴 파일을 만든다: `uv run design/fonts/build.py`. 출처와 라이선스는 src/fonts/README.md."""

import hashlib
import json
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from io import BytesIO
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT = Path(__file__).parents[2] / "src/fonts"
GOOGLE_FONTS = "https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl"
SOURCES = {
    "gowun-dodum": (
        f"{GOOGLE_FONTS}/gowundodum/GowunDodum-Regular.ttf",
        "a6e457933227483a11758fd0947bc74422a106d46f0bf057fdaa5af94a30067d",
    ),
    "noto-serif-kr": (
        f"{GOOGLE_FONTS}/notoserifkr/NotoSerifKR%5Bwght%5D.ttf",
        "11f8d5de6f1b79195efba3828aaa2ec95c1178f5ae976fb23c8d53250a9938f3",
    ),
}

# Pretendard's, in em, and how high the middle of its 한글 is. Text then sits as high in a line in every font. CSS has
# `ascent-override`, but Safari does not.
ASCENT, DESCENT = 0.9521, 0.2412
HANGUL_MIDDLE = 0.3554

HANGUL = set(range(0xAC00, 0xD7A4))


def is_common(syllable: int) -> bool:
    try:
        return len(chr(syllable).encode("euc_kr")) == 2
    except UnicodeEncodeError:
        return False


# The 2,350 syllables of KS X 1001, which nearly all Korean text is written with, and what is not Hangul.
COMMON_HANGUL = {syllable for syllable in HANGUL if is_common(syllable)}
OTHERS = {*range(0x20, 0x250), *range(0x2000, 0x2C00), *range(0x3000, 0x3400), *range(0xFF00, 0xFFF0)}
# 한자 stays with Pretendard: it would more than double the files.
PARTS = {"common": COMMON_HANGUL | OTHERS, "rest": HANGUL - COMMON_HANGUL}


def download(url: str, sha256: str) -> bytes:
    data = urllib.request.urlopen(url).read()
    if (got := hashlib.sha256(data).hexdigest()) != sha256:
        raise SystemExit(f"{url}: sha256 {got}")
    return data


def middle_of_hangul(data: bytes) -> float:
    font = TTFont(BytesIO(data))
    glyphs, names = font["glyf"], font.getBestCmap()
    middles = [(glyphs[names[ord(char)]].yMin + glyphs[names[ord(char)]].yMax) / 2 for char in "한글날의말을"]
    return sum(middles) / len(middles) / font["head"].unitsPerEm


def build(data: bytes, hangul_middle: float, unicodes: set[int], weights: float | tuple[float, float], path: Path) -> None:
    font = TTFont(BytesIO(data), recalcTimestamp=False)
    options = Options()
    options.layout_features = ["*"]
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    if "fvar" in font:
        font = instantiateVariableFont(font, {"wght": weights})
    em = font["head"].unitsPerEm
    higher = hangul_middle - HANGUL_MIDDLE
    ascent, descent = round((ASCENT + higher) * em), round((DESCENT - higher) * em)
    font["hhea"].ascent = font["OS/2"].sTypoAscender = font["OS/2"].usWinAscent = ascent
    font["hhea"].descent = font["OS/2"].sTypoDescender = -descent
    font["OS/2"].usWinDescent = descent
    font.flavor = "woff2"
    font.save(path)
    print(f"{path.name}: {path.stat().st_size / 1024:.0f}KB")


if __name__ == "__main__":
    sample = {ord(char) for char in json.loads((OUT / "preview.json").read_text())["sample"]}
    with ProcessPoolExecutor(max_workers=3) as pool:
        jobs = []
        for name, source in SOURCES.items():
            data = download(*source)
            hangul_middle = middle_of_hangul(data)
            for part, unicodes in {**PARTS, "preview": sample}.items():
                # The app uses no weights but 400 to 700.
                weights = 400 if part == "preview" else (400, 700)
                jobs.append(pool.submit(build, data, hangul_middle, unicodes, weights, OUT / f"{name}-{part}.woff2"))
        for job in jobs:
            job.result()
