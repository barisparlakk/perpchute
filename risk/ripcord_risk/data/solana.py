"""Minimal pure-Python Solana helpers: base58 and find_program_address.

Avoids a heavy native dependency for the one thing we need (deriving the Phoenix trader PDA).
Tested against known vectors from the Rise SDK fixtures (tests/test_engine_api.py).
"""

from __future__ import annotations

import hashlib

_B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_B58_IDX = {c: i for i, c in enumerate(_B58)}


def b58decode(s: str) -> bytes:
    n = 0
    for ch in s:
        if ch not in _B58_IDX:
            raise ValueError(f"invalid base58 character {ch!r}")
        n = n * 58 + _B58_IDX[ch]
    body = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(s) - len(s.lstrip("1"))
    return b"\x00" * pad + body


def b58encode(b: bytes) -> str:
    n = int.from_bytes(b, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = _B58[r] + out
    pad = len(b) - len(b.lstrip(b"\x00"))
    return "1" * pad + out


def pubkey_bytes(s: str) -> bytes:
    b = b58decode(s)
    if len(b) != 32:
        raise ValueError(f"not a 32-byte public key: {s}")
    return b


# --- ed25519 on-curve check (RFC 8032 §5.1.3 point decoding) -----------------------------------
_P = 2**255 - 19
_D = (-121665 * pow(121666, _P - 2, _P)) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def is_on_curve(b: bytes) -> bool:
    y = int.from_bytes(b, "little") & ((1 << 255) - 1)
    sign = b[31] >> 7
    if y >= _P:
        return False
    y2 = y * y % _P
    u = (y2 - 1) % _P
    v = (_D * y2 + 1) % _P
    x2 = u * pow(v, _P - 2, _P) % _P
    if x2 == 0:
        return sign == 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = x * _SQRT_M1 % _P
    return (x * x - x2) % _P == 0


_PDA_MARKER = b"ProgramDerivedAddress"


def create_program_address(seeds: list[bytes], program_id: bytes) -> bytes | None:
    h = hashlib.sha256(b"".join(seeds) + program_id + _PDA_MARKER).digest()
    return None if is_on_curve(h) else h


def find_program_address(seeds: list[bytes], program_id: str) -> tuple[str, int]:
    pid = pubkey_bytes(program_id)
    for bump in range(255, -1, -1):
        addr = create_program_address([*seeds, bytes([bump])], pid)
        if addr is not None:
            return b58encode(addr), bump
    raise ValueError("no viable bump seed")
