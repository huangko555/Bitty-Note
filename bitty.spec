# -*- mode: python ; coding: utf-8 -*-

analysis = Analysis(
    ["run_bitty.py"],
    pathex=["backend"],
    binaries=[],
    datas=[
        ("dist/web", "dist/web"),
        ("skills/bitty-note", "skills/bitty-note"),
        ("web/src/assets/fonts/OFL-FuzzyBubbles.txt", "licenses"),
        ("web/src/assets/fonts/OFL-SarasaGothic.txt", "licenses"),
        ("web/src/assets/fonts/OFL-SmileySans.txt", "licenses"),
    ],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=1,
)

pyz = PYZ(analysis.pure)

exe = EXE(
    pyz,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="Bitty-Note",
    icon="assets/app-icon.ico",
    manifest="packaging/Bitty-Note.manifest",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
)

cli_analysis = Analysis(["run_cli.py"], pathex=["backend"], noarchive=False)
cli = EXE(
    PYZ(cli_analysis.pure),
    cli_analysis.scripts,
    [],
    exclude_binaries=True,
    name="bitty-note-cli",
    icon="assets/app-icon.ico",
    console=True,
)

bundle = COLLECT(
    exe,
    cli,
    analysis.binaries,
    analysis.datas,
    cli_analysis.binaries,
    cli_analysis.datas,
    strip=False,
    upx=False,
    name="Bitty-Note",
)
