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
from typing import NamedTuple
from zipfile import ZipFile

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT = Path(__file__).parents[2] / "src/fonts"
GOOGLE_FONTS = "https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl"


class Source(NamedTuple):
    url: str
    sha256: str
    # How much larger to draw it.
    scale: float = 1
    # The name for our version of a font whose own is reserved (OFL 1.1, condition 3).
    renamed: str | None = None


SOURCES = {
    "gowun-dodum": Source(
        f"{GOOGLE_FONTS}/gowundodum/GowunDodum-Regular.ttf",
        "a6e457933227483a11758fd0947bc74422a106d46f0bf057fdaa5af94a30067d",
    ),
    "noto-serif-kr": Source(
        f"{GOOGLE_FONTS}/notoserifkr/NotoSerifKR%5Bwght%5D.ttf",
        "11f8d5de6f1b79195efba3828aaa2ec95c1178f5ae976fb23c8d53250a9938f3",
    ),
    # Its syllables are then as wide as Pretendard's, 0.86em, for it to be read as easily in a menu.
    "pen": Source(
        f"{GOOGLE_FONTS}/nanumpenscript/NanumPenScript-Regular.ttf",
        "6f0d1ab29c7894010dc88831fb7a0a51edb79136e450344183de5b1a8b52bd43",
        scale=1.4,
        renamed="ZK Pen",
    ),
}
D2CODING = Source(
    "https://github.com/naver/d2-coding-font/releases/download/VER1.4.0/D2Coding-Ver1.4.0-20261003.zip",
    "17e2da5e2879006eb725b87943f7988736ef8b6c9f8b84bc8e3bdbcb8dd46744",
)
# Of the two in the zip, the one without ligatures.
D2CODING_FILE = "D2Coding/D2Coding-Ver1.4.0-20261003.ttf"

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


def download(source: Source) -> bytes:
    data = urllib.request.urlopen(source.url).read()
    if (got := hashlib.sha256(data).hexdigest()) != source.sha256:
        raise SystemExit(f"{source.url}: sha256 {got}")
    return data


def original(data: bytes, source: Source) -> TTFont:
    font = TTFont(BytesIO(data), recalcTimestamp=False)
    font["head"].unitsPerEm = round(font["head"].unitsPerEm / source.scale)
    if source.renamed:
        rename(font, source.renamed)
    return font


def rename(font: TTFont, name: str) -> None:
    names = font["name"]
    # Copyright, license and its address stay. The rest has the old name in it.
    names.names = [record for record in names.names if record.nameID in (0, 13, 14)]
    for name_id, text in {1: name, 2: "Regular", 3: name, 4: name, 6: name.replace(" ", "")}.items():
        names.setName(text, name_id, 3, 1, 0x409)


def middle_of_hangul(font: TTFont) -> float:
    glyphs, names = font["glyf"], font.getBestCmap()
    middles = [(glyphs[names[ord(char)]].yMin + glyphs[names[ord(char)]].yMax) / 2 for char in "한글날의말을"]
    return sum(middles) / len(middles) / font["head"].unitsPerEm


def build(data: bytes, source: Source, unicodes: set[int], weights: float | tuple[float, float], path: Path) -> None:
    font = original(data, source)
    higher = middle_of_hangul(font) - HANGUL_MIDDLE
    options = Options()
    options.layout_features = ["*"]
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    if "fvar" in font:
        font = instantiateVariableFont(font, {"wght": weights})
    em = font["head"].unitsPerEm
    ascent, descent = round((ASCENT + higher) * em), round((DESCENT - higher) * em)
    font["hhea"].ascent = font["OS/2"].sTypoAscender = font["OS/2"].usWinAscent = ascent
    font["hhea"].descent = font["OS/2"].sTypoDescender = -descent
    font["OS/2"].usWinDescent = descent
    font["hhea"].lineGap = font["OS/2"].sTypoLineGap = 0
    save(font, path)


def save(font: TTFont, path: Path) -> None:
    font.flavor = "woff2"
    font.save(path)
    print(f"{path.name}: {path.stat().st_size / 1024:.0f}KB")


def build_d2coding(sample: set[int]) -> None:
    """Whole and unchanged but for the compression, so it is still D2Coding by its license. Only the preview is not."""
    data = ZipFile(BytesIO(download(D2CODING))).read(D2CODING_FILE)
    save(TTFont(BytesIO(data), recalcBBoxes=False, recalcTimestamp=False), OUT / "d2coding-whole.woff2")
    font = TTFont(BytesIO(data), recalcTimestamp=False)
    rename(font, "ZK Code Preview")
    subsetter = Subsetter()
    subsetter.populate(unicodes=sample)
    subsetter.subset(font)
    save(font, OUT / "d2coding-preview.woff2")


if __name__ == "__main__":
    samples = json.loads((OUT / "preview.json").read_text())
    sample, code_sample = ({ord(char) for char in samples[use]} for use in ("text", "code"))
    with ProcessPoolExecutor(max_workers=3) as pool:
        jobs = [pool.submit(build_d2coding, code_sample)]
        for name, source in SOURCES.items():
            data = download(source)
            for part, unicodes in {**PARTS, "preview": sample}.items():
                # The app uses no weights but 400 to 700.
                weights = 400 if part == "preview" else (400, 700)
                jobs.append(pool.submit(build, data, source, unicodes, weights, OUT / f"{name}-{part}.woff2"))
        for job in jobs:
            job.result()
