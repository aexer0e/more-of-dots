"""Verify an alternate encoding before adding it to src/shared/map-aliases.json.

python scripts/verify-map-alias.py hub-response.json one.rep two.rep ...
The first argument is a /v1/maps/:code response. Requires Pillow.
"""
import base64
import gzip
import hashlib
import io
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops


def decode(data):
    surface = base64.b64decode(data["map_surface"], validate=True)
    image = Image.open(io.BytesIO(surface), formats=["PNG"])
    if image.mode not in ("RGB", "RGBA") or image.getexif().get(274, 1) != 1:
        raise ValueError("Expected a game RGB or RGBA map")
    return hashlib.sha256(surface).hexdigest(), image.convert("RGBA")


def verify(reference, files):
    original = reference["map"]
    canonical, image = decode(original)
    if reference["mapHash"] != canonical:
        raise ValueError("Registry hash differs from supplied map")
    aliases = {}
    for path in files:
        raw = path.read_bytes()
        replay = json.loads(gzip.decompress(raw) if raw.startswith(b"\x1f\x8b") else raw)
        data = replay["map"] if isinstance(replay.get("map"), dict) else replay["custom_map"]
        for field in ("cities", "capitals", "bridges", "infantry", "tanks"):
            if data[field] != original[field]:
                raise ValueError(f"{path}: different {field}")
        digest, other = decode(data)
        if image.size != other.size or any(channel.getbbox() for channel in ImageChops.difference(image, other).split()):
            raise ValueError(f"{path}: different terrain")
        if digest != canonical:
            aliases["custom:" + digest] = "custom:" + canonical
    return aliases


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    result = verify(json.loads(Path(sys.argv[1]).read_bytes()), map(Path, sys.argv[2:]))
    print(json.dumps(result, indent=2, sort_keys=True))
