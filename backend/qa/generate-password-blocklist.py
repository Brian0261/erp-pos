"""Regenera la lista local desde el catálogo público fijado. No conserva ni imprime entradas."""

import argparse
import hashlib
from pathlib import Path
from urllib.request import urlopen


COMMIT = "8a7c5daa498962e240a52c9b29164174478ffe78"
SOURCE = "Passwords/Common-Credentials/xato-net-10-million-passwords-1000000.txt"
BLOB = "e5e73232c8f4f53edfe9c0fd699f415da8a336e3"
LICENSE_BLOB = "fbd3be5da1b5c7363ab6d581e4cc6a22a8893683"
SIZE = 8_557_632
COUNT = 3000
OUTPUT = Path(__file__).resolve().parents[1] / "src/main/resources/security/password-blocklist.sha256"
LICENSE = OUTPUT.with_suffix(".LICENSE")


def git_blob_id(contents: bytes) -> str:
    return hashlib.sha1(f"blob {len(contents)}\0".encode("ascii") + contents).hexdigest()


def generate(source: bytes) -> bytes:
    if len(source) != SIZE:
        raise ValueError("Tamaño inesperado del catálogo")
    if git_blob_id(source) != BLOB:
        raise ValueError("El catálogo no coincide con el blob fijado")
    fingerprints = {}
    for raw in source.split(b"\n"):
        try:
            password = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if 15 <= len(password) <= 128:
            fingerprints[hashlib.sha256(raw).hexdigest()] = None
            if len(fingerprints) == COUNT:
                break
    if len(fingerprints) != COUNT:
        raise ValueError("No se alcanzó el número requerido de entradas elegibles")
    return ("\n".join(fingerprints) + "\n").encode("ascii")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Compara con el recurso versionado")
    args = parser.parse_args()
    base = f"https://raw.githubusercontent.com/danielmiessler/SecLists/{COMMIT}"
    with urlopen(f"{base}/{SOURCE}", timeout=25) as response:
        source = response.read(SIZE + 1)
    with urlopen(f"{base}/LICENSE", timeout=25) as response:
        license_text = response.read(2048)
    if git_blob_id(license_text) != LICENSE_BLOB:
        raise ValueError("La licencia no coincide con el blob fijado")
    result = generate(source)
    if args.verify:
        if OUTPUT.read_bytes().replace(b"\r\n", b"\n") != result or LICENSE.read_bytes().replace(b"\r\n", b"\n") != license_text:
            raise ValueError("El recurso local no coincide con el generado")
    else:
        OUTPUT.parent.mkdir(exist_ok=True)
        OUTPUT.write_bytes(result)
        LICENSE.write_bytes(license_text)
    print(f"Entradas: {COUNT}")
    print(f"Catálogo SHA-256: {hashlib.sha256(source).hexdigest()}")
    print(f"Recurso SHA-256 (LF): {hashlib.sha256(result).hexdigest()}")


if __name__ == "__main__":
    main()
