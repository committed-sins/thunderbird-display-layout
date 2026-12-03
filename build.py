"""Package the Thunderbird extension as an XPI."""

import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
FILES = ("manifest.json", "schema.json", "display-layout.js")


def main():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    target = dist / f"thunderbird-display-layout-{manifest['version']}.xpi"
    with ZipFile(target, "w", compression=ZIP_DEFLATED, compresslevel=9) as package:
        for name in FILES:
            package.writestr(
                ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0)),
                (ROOT / name).read_bytes(),
                compress_type=ZIP_DEFLATED,
                compresslevel=9,
            )
    print(target)


if __name__ == "__main__":
    main()
