"""Copy the latest blog PNGs and cut each expression into a square icon."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw

DOWNLOADS = Path(r"C:\Users\user\Downloads")
ROOT = Path(r"c:\Users\user\keiba-app")
OUT = ROOT / "public" / "images" / "blog"
ICONS = OUT / "icons"

COPIES = {
    "CF8A3CEF-C639-4990-989C-4C21544D3349.png": "banner.png",
    "3E473631-4617-441A-90AE-3558116627DF.png": "category-stakes.png",
    "BE2EE15D-1331-4A59-BA15-4EA046CB7531.png": "category-review.png",
    "0B46CF15-B06E-408D-9068-F2DF86A73367.png": "category-guide.png",
    "C87A66C1-862A-4077-9B3F-D8154615184A.png": "category-diary.png",
    "8963FA42-8BE9-443D-AD68-8FA145E2E3E3.png": "sheet-admin.png",
    "4E76D90A-6A46-4EC6-A760-01BCA88AC2B2.png": "sheet-boy.png",
    "C82883E0-070B-4285-89D3-8F9D81EA957E.png": "sheet-girl.png",
    "9A00E12E-8D58-421A-8E64-81CD96F58EA8 (1).png": "brand-hero.png",
}

SHEETS = {
    "admin": {
        "file": "sheet-admin.png",
        "moods": [
            ("think", "疑問"),
            ("good", "納得"),
            ("write", "執筆"),
            ("surprise", "驚き"),
            ("relax", "ほっと"),
            ("laptop", "基本"),
        ],
    },
    "boy": {
        "file": "sheet-boy.png",
        "moods": [
            ("think", "疑問"),
            ("good", "笑顔"),
            ("write", "勉強"),
            ("surprise", "驚き"),
            ("down", "落ち込み"),
            ("laptop", "作業"),
            ("cheer", "応援"),
            ("wave", "あいさつ"),
        ],
    },
    "girl": {
        "file": "sheet-girl.png",
        "columns": 4,
        "moods": [
            ("happy", "笑顔"),
            ("good", "納得"),
            ("laptop", "作業"),
            ("surprise", "驚き"),
            ("think", "疑問"),
            ("down", "落ち込み"),
            ("cheer", "ガッツ"),
            ("wave", "あいさつ"),
        ],
    },
}


def save_web(src: Path, dest: Path, max_width: int) -> None:
    image = Image.open(src).convert("RGBA")
    if image.width > max_width:
        height = round(image.height * (max_width / image.width))
        image = image.resize((max_width, height), Image.Resampling.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    image.save(dest, "PNG", optimize=True)


def ink_counts(image: Image.Image) -> tuple[list[int], list[int]]:
    rgba = image.convert("RGBA")
    width, height = rgba.size
    pixels = rgba.load()
    rows = [0] * height
    cols = [0] * width
    for y in range(height):
        for x in range(width):
            red, green, blue, alpha = pixels[x, y]
            if alpha > 16 and not (red > 246 and green > 246 and blue > 246):
                rows[y] += 1
                cols[x] += 1
    return rows, cols


def split_counts(counts: list[int], parts: int) -> list[tuple[int, int]]:
    size = len(counts)
    window = max(6, size // 80)
    smoothed: list[float] = []
    for index in range(size):
        start = max(0, index - window)
        end = min(size, index + window + 1)
        smoothed.append(sum(counts[start:end]) / (end - start))
    cuts = [0]
    for part in range(1, parts):
        center = round(size * part / parts)
        span = max(window * 3, size // (parts * 5))
        low = max(cuts[-1] + size // (parts * 3), center - span)
        high = min(size - size // (parts * 3), center + span)
        best = min(range(low, high), key=lambda index: smoothed[index])
        cuts.append(best)
    cuts.append(size)
    return [(cuts[index], cuts[index + 1]) for index in range(parts)]


def clear_white(image: Image.Image) -> Image.Image:
    rgba = image.convert("RGBA")
    pixels = rgba.load()
    width, height = rgba.size
    for y in range(height):
        for x in range(width):
            red, green, blue, alpha = pixels[x, y]
            if red > 246 and green > 246 and blue > 246:
                pixels[x, y] = (255, 255, 255, 0)
    return rgba


def stamp(cell: Image.Image) -> Image.Image:
    trimmed = clear_white(cell)
    bbox = trimmed.getbbox()
    if bbox:
        trimmed = trimmed.crop(bbox)
    width, height = trimmed.size
    side = max(width, height) + 36
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    draw.ellipse((4, 4, side - 5, side - 5), fill=(255, 255, 255, 255))
    canvas.alpha_composite(trimmed, ((side - width) // 2, (side - height) // 2))
    return canvas.resize((256, 256), Image.Resampling.LANCZOS)


def cut_sheet(path: Path, moods: list[tuple[str, str]], speaker: str, columns: int) -> list[dict[str, str]]:
    image = Image.open(path).convert("RGBA")
    rows, cols = ink_counts(image)
    row_count = len(moods) // columns
    row_bands = split_counts(rows, row_count)
    col_bands = split_counts(cols, columns)
    print(f"{speaker}: {image.size} rows={len(row_bands)} cols={len(col_bands)}")
    folder = ICONS / speaker
    folder.mkdir(parents=True, exist_ok=True)
    icons: list[dict[str, str]] = []
    index = 0
    for top, bottom in row_bands:
        for left, right in col_bands:
            pad = 8
            box = (
                max(0, left - pad),
                max(0, top - pad),
                min(image.width, right + pad),
                min(image.height, bottom + pad),
            )
            mood, label = moods[index]
            icon = stamp(image.crop(box))
            dest = folder / f"{mood}.png"
            icon.save(dest, "PNG", optimize=True)
            icons.append(
                {
                    "id": mood,
                    "label": label,
                    "src": f"/images/blog/icons/{speaker}/{mood}.png",
                }
            )
            index += 1
    return icons


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for source_name, dest_name in COPIES.items():
        source = DOWNLOADS / source_name
        if not source.exists():
            raise SystemExit(f"missing {source}")
        width = 1920 if dest_name.startswith("category") or dest_name == "banner.png" else 1600
        save_web(source, OUT / dest_name, width)
        print("copied", dest_name)

    manifest: dict[str, list[dict[str, str]]] = {}
    for speaker, spec in SHEETS.items():
        manifest[speaker] = cut_sheet(OUT / spec["file"], spec["moods"], speaker, spec.get("columns", 2))

    profile = Image.open(ICONS / "admin" / "laptop.png")
    profile.save(OUT / "profile-admin.png", "PNG", optimize=True)
    target = ROOT / "src" / "lib" / "blog-icons.json"
    target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print("manifest", target)


if __name__ == "__main__":
    main()
