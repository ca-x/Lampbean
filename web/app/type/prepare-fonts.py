"""Prepare the bundled webfonts from the upstream release downloads.

Maintainer command, separate from building or running Lampbean.
Requires fonttools[woff] 4.62.1 and Brotli 1.2.1.
"""

import argparse
import hashlib
import io
from pathlib import Path
from zipfile import ZipFile

from fontTools import subset
from fontTools.ttLib import TTFont


def checked(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected release checksum for {path.name}")
    return data


def book_characters():
    # Latin and punctuation, kana, compatibility forms, plus the two common
    # simplified/traditional repertoires. Other characters use platform fonts.
    chars = set(range(0x3400)) | set(range(0xFE00, 0x10000))
    for codec in ("gb2312", "big5"):
        for lead in range(0x81, 0xFF):
            for trail in range(0x40, 0xFF):
                char = bytes([lead, trail]).decode(codec, errors="ignore")
                if len(char) == 1:
                    chars.add(ord(char))
    return chars


def write_subset(data, destination, characters):
    font = TTFont(io.BytesIO(data), recalcTimestamp=False)
    options = subset.Options()
    options.layout_features = ["*"]
    sub = subset.Subsetter(options=options)
    sub.populate(unicodes=characters)
    sub.subset(font)
    font.flavor = "woff2"
    font.save(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("helix_zip", type=Path)
    parser.add_argument("wenkai_regular_ttf", type=Path)
    parser.add_argument("maple_cn_unhinted_zip", type=Path)
    args = parser.parse_args()
    destination = Path(__file__).with_name("fonts")
    destination.mkdir(exist_ok=True)
    helix = checked(args.helix_zip, "f163b110b1d9fd87fcf5fed69fd20491b8b46170bffd93d4e1db0df5548fdb80")
    wenkai = checked(args.wenkai_regular_ttf, "2d73eea94ad808999d90c0000c239a84a33b09d4bc6ab6c5b8bbf1eda8a7fc8b")
    maple = checked(args.maple_cn_unhinted_zip, "d41cb72721e99cfe4fbd1a7b0f182a013457de46aa612018f924dd024699d3b9")
    with ZipFile(io.BytesIO(helix)) as archive:
        for weight in ("Regular", "Italic", "Bold", "BoldItalic"):
            filename = f"HelixMono-{weight}.woff2"
            (destination / filename).write_bytes(archive.read(f"HelixMono/woff2/{filename}"))
    characters = book_characters()
    write_subset(wenkai, destination / "LXGWWenKai-Regular.woff2", characters)
    with ZipFile(io.BytesIO(maple)) as archive:
        write_subset(archive.read("MapleMono-CN-Regular.ttf"), destination / "MapleMono-CN-Regular.woff2", characters)


if __name__ == "__main__":
    main()
