"""Fetch pinned rehearsal assets. Existing verified files work without a network."""
import hashlib
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import quote
from urllib.request import urlopen
from zipfile import ZipFile

BASE = Path("private")
SAMPLE = BASE / "model"
REVISION = "ed43dcf7e88d56f79d2e42fecb084bf6923f44e0"
REPO = f"https://raw.githubusercontent.com/Speykious/arch-chan/{REVISION}/"
RELEASE = "https://github.com/SakuraMotion/PurismCore/releases/download/v1.1.0/PurismCore-v1.1.0-Web.zip"
CORE = "ee229d1b28c33a9f57f02c777f8633141042cd771e5e47bf4795ba345b3a0b39"
FILES = {
    "Arch Chan Model0.2048/texture_00.png": "83ada01290c90713c7b6eb7f038f513756acb7156282aeeb6e997f565dfbc246",
    "Arch Chan Model0.cdi3.json": "7ac92cf1c3d5ee0f3bc6b0dc09a0c2054e8fdcec33ad585fd76d5b12c7385f22",
    "Arch Chan Model0.moc3": "edd79490147c4920d16dc7c80dffe3fc998db0e599c9024c884fd9d4e1041f9b",
    "Arch Chan Model0.physics3.json": "80c0f805f02d42830c7ea9181e17f83cd719032f5b3feccb76169f558e11280d",
    "LICENSE.md": "a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499",
    "Mouse.exp3.json": "6e5399f25f112ed3232ea3e759cdc4a00765969ffd1b8ac5e7563af5783fbc15",
    "arch chan model0.model3.json": "5c81770840211eeff4d80312a1a77a8bdb707a3ab15c14d14b1453c93082c14c"
}


def install(path, data):
    if path.is_symlink() or not path.resolve().is_relative_to(BASE.resolve()):
        raise ValueError("Unexpected link in rehearsal assets")
    if path.exists():
        if path.read_bytes() != data:
            raise ValueError(f"Existing file differs, move it aside first: {path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
    os.replace(tmp.name, path)


def fetch(url, path, digest):
    if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return
    if path.exists():
        raise ValueError(f"Existing file differs, move it aside first: {path}")
    print("Downloading", path.suffix, flush=True)
    with urlopen(url, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Download did not match the pinned version of {path}")
    install(path, data)


def setup():
    os.umask(0o077)
    if "--core-only" not in sys.argv:
        for name, digest in FILES.items():
            prefix = "" if name == "LICENSE.md" else "Live2D/"
            fetch(REPO + prefix + quote(name), SAMPLE / name, digest)
    archive = BASE / "core.zip"
    fetch(RELEASE, archive, CORE)
    with ZipFile(archive) as sdk:
        prefix = "PurismCore-v1.1.0-Web/"
        install(BASE / "purismcore.js", sdk.read(prefix + "Core-v5/purismcore.js"))
        install(BASE / "core-license.txt", sdk.read(prefix + "LICENSE"))
    print("Verified local rendering assets.")


if __name__ == "__main__":
    try:
        setup()
    except (OSError, ValueError) as error:
        sys.exit(f"Setup failed. {error}")
