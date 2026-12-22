from __future__ import annotations

import os
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from desktop_notes import update_network, updates
from desktop_notes.config import ConfigStore
from desktop_notes.errors import UserVisibleError


class FakeManager:
    checks = 0
    downloads = 0
    restarts = 0

    def __init__(self, _source: object):
        self.info = SimpleNamespace(
            TargetFullRelease=SimpleNamespace(Version="1.1.0")
        )

    def check_for_updates(self) -> object:
        type(self).checks += 1
        return self.info

    def get_update_pending_restart(self) -> None:
        return None

    def download_updates(self, _info: object, progress_callback) -> None:
        type(self).downloads += 1

    def apply_updates_and_restart(self, _info: object) -> None:
        type(self).restarts += 1


def make_store(tmp_path: Path) -> ConfigStore:
    return ConfigStore(tmp_path / "config.json", tmp_path / "notes")


class FakeRuntime:
    def __init__(self, *, saved: bool = True, invisible: bool = False) -> None:
        self.saved = saved
        self.invisible = invisible
        self.prepared: list[bool] = []
        self.notifications = 0

    def update_restart_state(self) -> updates.UpdateRestartState:
        return updates.UpdateRestartState(self.saved, self.invisible)

    def prepare_update_restart(self, allow_visible: bool) -> bool:
        self.prepared.append(allow_visible)
        return self.saved and (allow_visible or self.invisible)

    def notify_update_state_changed(self) -> None:
        self.notifications += 1


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def test_store_package_uses_microsoft_store_updates(
    tmp_path: Path, monkeypatch: object
) -> None:
    opened: list[bool] = []
    monkeypatch.setattr(updates, "open_store_updates", lambda: opened.append(True))
    service = updates.UpdateService(make_store(tmp_path), store_package=True)

    assert service.check(force=True) == {
        "status": "store",
        "available_version": None,
        "auto_update": False,
    }
    assert service.install()["status"] == "store"
    assert opened == [True]


def test_update_check_is_cached_for_one_day(
    tmp_path: Path, monkeypatch: object
) -> None:
    FakeManager.checks = 0
    sources: list[str] = []
    monkeypatch.setattr(
        updates.velopack,
        "HttpSource",
        lambda url: sources.append(url) or object(),
    )
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    service = updates.UpdateService(make_store(tmp_path))

    first = service.check()
    second = service.check()

    assert first == {
        "status": "available",
        "available_version": "1.1.0",
        "auto_update": True,
    }
    assert second == first
    assert FakeManager.checks == 1
    assert sources == [
        "https://github.com/huangko555/Bitty-Note/releases/latest/download"
    ]


def test_install_downloads_and_hands_off_to_velopack(
    tmp_path: Path, monkeypatch: object
) -> None:
    FakeManager.checks = FakeManager.downloads = FakeManager.restarts = 0
    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    store = make_store(tmp_path)
    service = updates.UpdateService(store)

    service.install()

    assert FakeManager.checks == 1
    assert FakeManager.downloads == 1
    assert FakeManager.restarts == 1
    assert store.config.pending_update_version == "1.1.0"


def test_unpackaged_build_reports_update_as_unsupported(
    tmp_path: Path, monkeypatch: object
) -> None:
    def fail(_source: object) -> object:
        raise RuntimeError("This application is not properly installed")

    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", fail)

    assert updates.UpdateService(make_store(tmp_path)).check() == {
        "status": "unsupported",
        "available_version": None,
        "auto_update": False,
    }


def test_check_failure_has_check_specific_message(
    tmp_path: Path, monkeypatch: object
) -> None:
    class CheckFailingManager(FakeManager):
        def check_for_updates(self) -> object:
            raise OSError("network unavailable")

    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", CheckFailingManager)

    with pytest.raises(UserVisibleError, match="Couldn't check for updates"):
        updates.UpdateService(make_store(tmp_path)).check(force=True)


def test_download_failure_has_install_specific_message(
    tmp_path: Path, monkeypatch: object
) -> None:
    class DownloadFailingManager(FakeManager):
        def download_updates(self, _info: object, progress_callback) -> None:
            raise OSError("download unavailable")

    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", DownloadFailingManager)
    store = make_store(tmp_path)

    with pytest.raises(UserVisibleError, match="Automatic update failed"):
        updates.UpdateService(store).install()

    assert store.config.pending_update_version is None


def test_automatic_update_installs_after_session_is_locked_for_two_minutes(
    tmp_path: Path, monkeypatch: object
) -> None:
    FakeManager.checks = FakeManager.downloads = FakeManager.restarts = 0
    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    runtime = FakeRuntime(saved=True, invisible=False)
    clock = FakeClock()
    service = updates.UpdateService(
        make_store(tmp_path),
        runtime=runtime,
        session_locked=lambda: True,
        clock=clock,
    )

    service.maintain()
    clock.advance(updates.LOCKED_INSTALL_DELAY_SECONDS - 1)
    service.maintain()
    assert FakeManager.restarts == 0

    clock.advance(1)
    service.maintain()

    assert FakeManager.downloads == 1
    assert FakeManager.restarts == 1
    assert runtime.prepared == [True]


def test_automatic_update_installs_after_every_window_is_invisible_for_thirty_minutes(
    tmp_path: Path, monkeypatch: object
) -> None:
    FakeManager.checks = FakeManager.downloads = FakeManager.restarts = 0
    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    runtime = FakeRuntime(saved=True, invisible=True)
    clock = FakeClock()
    service = updates.UpdateService(make_store(tmp_path), runtime=runtime, clock=clock)

    service.maintain()
    clock.advance(updates.INVISIBLE_INSTALL_DELAY_SECONDS)
    service.maintain()

    assert FakeManager.restarts == 1
    assert runtime.prepared == [False]


def test_visible_unlocked_windows_never_trigger_automatic_restart(
    tmp_path: Path, monkeypatch: object
) -> None:
    FakeManager.checks = FakeManager.downloads = FakeManager.restarts = 0
    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    runtime = FakeRuntime(saved=True, invisible=False)
    clock = FakeClock()
    service = updates.UpdateService(make_store(tmp_path), runtime=runtime, clock=clock)

    service.maintain()
    clock.advance(24 * 60 * 60)
    service.maintain()

    assert FakeManager.downloads == 1
    assert FakeManager.restarts == 0
    assert runtime.prepared == []


def test_disabling_automatic_updates_prevents_checks_and_downloads(
    tmp_path: Path, monkeypatch: object
) -> None:
    FakeManager.checks = FakeManager.downloads = FakeManager.restarts = 0
    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    store = make_store(tmp_path)
    service = updates.UpdateService(store, runtime=FakeRuntime())

    assert service.set_auto_update(False) == {"enabled": False}
    service.maintain()

    assert store.config.auto_update is False
    assert FakeManager.checks == 0
    assert FakeManager.downloads == 0


def test_automatic_download_failure_marks_the_version_and_notifies_windows(
    tmp_path: Path, monkeypatch: object
) -> None:
    class DownloadFailingManager(FakeManager):
        def download_updates(self, _info: object, progress_callback) -> None:
            raise OSError("download unavailable")

    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", DownloadFailingManager)
    runtime = FakeRuntime()
    service = updates.UpdateService(make_store(tmp_path), runtime=runtime)
    notifications = []
    runtime.notify_update_state_changed = lambda: notifications.append(service.state()["status"])

    service.maintain()

    assert service.state() == {
        "status": "error",
        "available_version": "1.1.0",
        "auto_update": True,
    }
    assert notifications == ["downloading", "error"]


def test_disabling_updates_during_final_readiness_check_prevents_restart(tmp_path, monkeypatch):
    FakeManager.checks = FakeManager.downloads = FakeManager.restarts = 0
    monkeypatch.setattr(updates.velopack, "HttpSource", lambda _url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", FakeManager)
    runtime = FakeRuntime(saved=True, invisible=True)
    clock = FakeClock()
    service = updates.UpdateService(make_store(tmp_path), runtime=runtime, clock=clock)
    service.maintain()
    clock.advance(updates.INVISIBLE_INSTALL_DELAY_SECONDS)
    def prepare(_allow_visible):
        service.set_auto_update(False)
        return True
    runtime.prepare_update_restart = prepare
    service.maintain()
    assert FakeManager.restarts == 0

def test_automatic_failures_are_rate_limited_across_restarts(tmp_path, monkeypatch):
    class OfflineManager(FakeManager):
        checks = 0

        def check_for_updates(self):
            type(self).checks += 1
            raise OSError("offline")

    monkeypatch.setattr(updates.velopack, "HttpSource", lambda url: object())
    monkeypatch.setattr(updates.velopack, "UpdateManager", OfflineManager)
    store = make_store(tmp_path)
    for _ in range(3):
        updates.UpdateService(store, runtime=FakeRuntime()).maintain()
    assert OfflineManager.checks == 1
    assert store.config.last_update_attempt_ms and store.config.last_update_check_ms is None
    with pytest.raises(UserVisibleError):
        updates.UpdateService(store).check(force=True)
    assert OfflineManager.checks == 2


def test_manual_actions_share_background_download_instead_of_queueing(tmp_path, monkeypatch):
    started, finish = threading.Event(), threading.Event()

    class SlowManager(FakeManager):
        downloads = restarts = 0

        def download_updates(self, info, progress_callback):
            type(self).downloads += 1
            progress_callback(45)
            started.set()
            assert finish.wait(5)

    monkeypatch.setattr(updates.velopack, "UpdateManager", SlowManager)
    service = updates.UpdateService(make_store(tmp_path), runtime=FakeRuntime())
    worker = threading.Thread(target=service.maintain)
    worker.start()
    try:
        assert started.wait(2)
        for result in (service.check(force=True), service.install()):
            assert result == dict(status="downloading", progress=45, available_version="1.1.0", auto_update=True)
        assert worker.is_alive()
    finally:
        finish.set()
        worker.join(2)
    assert service.state()["downloaded"] is True
    assert SlowManager.downloads == 1 and SlowManager.restarts == 0
    service.install()
    assert SlowManager.downloads == SlowManager.restarts == 1


def test_transient_failure_retries_once_and_timeout_allows_manual_retry(tmp_path, monkeypatch):
    class TimeoutManager(FakeManager):
        checks = 0

        def check_for_updates(self):
            type(self).checks += 1
            if type(self).checks <= 2:
                raise RuntimeError("Network error: Http error: timeout: global")
            return self.info

    monkeypatch.setattr(updates.velopack, "UpdateManager", TimeoutManager)
    service = updates.UpdateService(make_store(tmp_path))
    with pytest.raises(UserVisibleError, match="timed out"):
        service.check(force=True)
    assert TimeoutManager.checks == 2 and service.state()["status"] == "error"
    assert service.check(force=True)["status"] == "available"
    assert TimeoutManager.checks == 3


def test_late_download_is_reused_without_surprise_restart(tmp_path, monkeypatch):
    clock = FakeClock()

    class StalledManager(FakeManager):
        downloads = restarts = 0

        def download_updates(self, info, progress_callback):
            type(self).downloads += 1
            progress_callback(35)
            clock.advance(updates.DOWNLOAD_STALL_SECONDS + 1)
            progress_callback(100)

    monkeypatch.setattr(updates.velopack, "UpdateManager", StalledManager)
    runtime = FakeRuntime()
    service = updates.UpdateService(make_store(tmp_path), runtime=runtime, clock=clock)
    assert service.install()["downloaded"] is True
    assert runtime.prepared == []
    assert StalledManager.restarts == 0
    service.install()
    assert StalledManager.downloads == StalledManager.restarts == 1


def test_retry_keeps_slow_download_alive_while_progress_changes(tmp_path, monkeypatch):
    clock = FakeClock()

    class RetryManager(FakeManager):
        downloads = restarts = 0

        def download_updates(self, info, progress_callback):
            type(self).downloads += 1
            if self.downloads == 1:
                raise RuntimeError("Network error: Http error: io: unexpected end of file")
            for percent in (25, 50, 75, 100):
                clock.advance(60)
                progress_callback(percent)

    monkeypatch.setattr(updates.velopack, "UpdateManager", RetryManager)
    service = updates.UpdateService(make_store(tmp_path), runtime=FakeRuntime(), clock=clock)
    service.install()
    assert RetryManager.downloads == 2 and RetryManager.restarts == 1


def test_update_proxy_respects_overrides_and_restores_environment(monkeypatch):
    for key in list(os.environ):
        if key.lower().endswith("_proxy"):
            monkeypatch.delenv(key)
    request = update_network.urllib.request
    monkeypatch.setattr(request, "getproxies_registry", lambda: {"https": "http://localhost:1234"})
    monkeypatch.setattr(request, "proxy_bypass_registry", lambda host: False)
    seen = []

    def fail():
        seen.append(os.environ.get("HTTPS_PROXY"))
        raise RuntimeError("package verification failed")

    with pytest.raises(RuntimeError, match="verification"):
        update_network.request_update(fail)
    assert seen == ["http://localhost:1234"] and "HTTPS_PROXY" not in os.environ
    monkeypatch.setenv("HTTPS_PROXY", "http://localhost:9876")
    assert update_network.request_update(lambda: os.environ.get("HTTPS_PROXY")) == "http://localhost:9876"
    monkeypatch.delenv("HTTPS_PROXY")
    monkeypatch.setenv("NO_PROXY", "github.com")
    assert update_network.request_update(lambda: os.environ.get("HTTPS_PROXY")) is None
    monkeypatch.delenv("NO_PROXY")
    monkeypatch.setattr(request, "proxy_bypass_registry", lambda host: True)
    assert update_network.request_update(lambda: os.environ.get("HTTPS_PROXY")) is None
