from __future__ import annotations

import os
import time
from pathlib import Path


def replace_staged_file(
    staged: Path, path: Path, *, expected: bytes | None = None,
) -> tuple[bool, bytes | None]:
    """Publish a complete file, rechecking note contents after every sharing violation."""
    # Windows readers may briefly deny delete/rename access. Bound the wait to
    # 150 ms and propagate permanent failures without changing the original.
    delays = iter((0.01, 0.02, 0.04, 0.08))
    while True:
        try:
            if expected is not None:
                try:
                    current = path.read_bytes()
                except FileNotFoundError:
                    return False, None
                if current != expected or path.is_symlink():
                    return False, current
            os.replace(staged, path)
            return True, None
        except PermissionError as error:
            delay = next(delays, None)
            if delay is None or getattr(error, "winerror", None) not in (5, 32, 33):
                raise
            time.sleep(delay)
