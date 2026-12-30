"""Check lossless Bloodsport gameplay captures for pixels outside the red channel."""

import argparse
from pathlib import Path

from PIL import Image, ImageChops


def check(frame):
    """Return a diagnostic for an invalid or inconclusive gameplay capture."""
    red, green, blue, alpha = frame.convert("RGBA").split()
    if alpha.getextrema()[0] < 255:
        return "transparent pixels found, supply a composited gameplay frame"
    other = ImageChops.lighter(green, blue)
    box = other.getbbox()
    if box:
        y = box[1]
        x = other.crop((0, y, other.width, y + 1)).getbbox()[0]
        count = frame.width * frame.height - other.histogram()[0]
        return f"{count} pixels contain green or blue, first at ({x}, {y})"
    lo, hi = red.getextrema()
    if lo == hi:
        return "solid frame, supply a visible gameplay scene"
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("captures", type=Path, nargs="+", help="opaque, single-frame PNGs")
    failed = False
    for path in parser.parse_args().captures:
        try:
            with Image.open(path, formats=["PNG"]) as frame:
                reason = check(frame) if frame.n_frames == 1 else "export each frame separately"
        except OSError as error:
            reason = str(error)
        if reason:
            print(f"FAIL {path} — {reason}")
            failed = True
        else:
            print(f"PASS {path} — red channel only")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
