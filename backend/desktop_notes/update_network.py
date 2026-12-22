"""Network policy for Velopack's HTTPS requests."""

import logging
import os
import urllib.request
from contextlib import contextmanager
from typing import Callable, Iterator, TypeVar

T = TypeVar("T")


def _windows_proxy() -> str | None:
    if os.name != "nt":
        return None
    proxies = urllib.request.getproxies_environment()
    if "https" in proxies or "all" in proxies:
        return None
    if urllib.request.proxy_bypass_environment("github.com", proxies):
        return None
    if urllib.request.proxy_bypass_registry("github.com"):
        return None
    return urllib.request.getproxies_registry().get("https")


@contextmanager
def _update_proxy() -> Iterator[None]:
    # Velopack reads HTTPS_PROXY, not Windows Internet Settings. The update
    # service serializes these calls. Never persist a proxy or pass it to setup.
    proxy = _windows_proxy()
    if not proxy:
        yield
        return
    previous = os.environ.get("HTTPS_PROXY")
    os.environ["HTTPS_PROXY"] = proxy
    try:
        yield
    finally:
        if previous is None:
            os.environ.pop("HTTPS_PROXY", None)
        else:
            os.environ["HTTPS_PROXY"] = previous


def request_update(operation: Callable[[], T]) -> T:
    # Retry a transport failure once, re-reading the proxy. Never retry a
    # package validation error or bypass a configured proxy on failure.
    try:
        with _update_proxy():
            return operation()
    except (RuntimeError, ConnectionError, TimeoutError) as error:
        if isinstance(error, RuntimeError) and "network error:" not in str(error).lower():
            raise
        logging.warning("Update connection failed. Retrying once.")
    with _update_proxy():
        return operation()
