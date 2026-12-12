# 本地开发

小记（Bitty Note）面向 Windows x64。以下命令在仓库根目录的 PowerShell 中执行，使用与 Windows 构建工作流一致的 Python 3.12 和 Node.js 24。桌面窗口需要 Microsoft Edge WebView2 Runtime。制作 GitHub 安装包时还需要 .NET 8 SDK。

## 从干净的检出开始

```powershell
py -3.12 -m venv .venv
& '.\.venv\Scripts\python.exe' -m pip install -e '.[dev]'
npm.cmd ci
& '.\.venv\Scripts\python.exe' '.\scripts\check_version.py'
npm.cmd run build
```

`pyproject.toml` 定义桌面依赖和开发工具。`package-lock.json` 锁定前端依赖。`npm.cmd run build` 先进行类型检查，再将界面写入 `dist/web`。

## 选择运行方式

| 目的 | 命令 | 数据范围 |
| --- | --- | --- |
| 调整界面 | `npm.cmd run dev` | 使用开发专用的浏览器模拟接口 |
| 测试真实窗口和文件 | `& '.\.venv\Scripts\python.exe' '.\scripts\test-note-workflow-e2e.py'` | 仅在独立测试目录写入示例记录 |
| 正常启动桌面应用 | `& '.\.venv\Scripts\python.exe' -m desktop_notes.main` | 读取当前 Windows 用户的实际配置和便签，可能激活已启动的实例 |

桌面应用加载编译后的前端。修改 `web/` 后需要重新构建。调试保存、迁移、恢复或窗口启动时，优先使用[隔离测试](./testing.md)。

源码、未安装的构建目录和便携版启动时都不会自动改写现有的开机自启入口。主动在设置里切换开机自启仍会修改当前用户的设置。源码和未打包的可执行文件不运行 Velopack 后台更新检查。

## 文件夹约定

| 位置 | 用途 |
| --- | --- |
| `backend/desktop_notes/`、`web/src/` | 桌面代码和前端代码 |
| `tests/`、`web/src/**/*.test.ts` | Python 和前端测试 |
| `assets/`、`web/src/assets/` | 应用图标、文档图和界面实际使用的资源 |
| `assets/source/` | 设计源素材，不参与运行时加载 |
| `scripts/`、`packaging/` | 构建、检查、测试和打包配置 |
| `build/`、`dist/` | 构建中间文件和当前可运行产物 |
| `tmp/` | 诊断、截图、试验数据和本地整理清单 |
| `release/github/`、`release/store/` | 各渠道最近一次完成的本地打包结果 |
| `release/trial/`、`release/archive/` | 本地试用包和按版本分类的历史产物 |

`& '.\scripts\organize-local.ps1'` 只预览可归档的已知产物。核对清单后可加 `-Apply` 执行移动。操作会记录来源与去向，跳过当前产物，不删除历史文件。归档本身不会释放磁盘空间。

## 界面字体

常规构建使用仓库里的 WOFF2 文件。修改界面文字后，运行 `& '.\.venv\Scripts\python.exe' -m pytest tests/test_fonts.py` 检查两种字重、页面标题和手写标识是否覆盖所需字符。正文仍使用用户选择的系统字体。

如检查报告缺字，将 Sarasa UI SC 1.0.40 的 `SarasaUiSC-Regular.ttf`、`SarasaUiSC-SemiBold.ttf` 和 Smiley Sans 2.0.1 的 `SmileySans-Oblique.otf` 放在同一个本地目录。以下命令以 `tmp/font-sources/` 为例。

```powershell
& '.\.venv\Scripts\python.exe' '.\scripts\build_ui_fonts.py' '.\tmp\font-sources'
& '.\.venv\Scripts\python.exe' -m pytest tests/test_fonts.py
npm.cmd run build
```

脚本保留原有字符并补充新文案用字。只需提交更新后的子集，原始字体留在本机。

## 构建与版本

- `& '.\scripts\build.ps1'` 安装开发依赖、校验版本、构建前端、运行测试、生成图标并用 PyInstaller 生成 `dist/Bitty-Note/Bitty-Note.exe`。它会刷新本地构建目录。
- `package-github.ps1` 和 `package-store-msix.ps1` 只准备对应渠道的本地安装包。使用独立临时目录，成功后才把上一批产物移至归档并切换当前目录。打包和对外发布是分开的操作。
- 版本由 `pyproject.toml`、`backend/desktop_notes/__init__.py`、`package.json` 和 `package-lock.json` 的两处根版本共同声明。开发中的改动先写进 [Unreleased](../CHANGELOG.md)，定版时统一调整。

## 命名

中文界面和文案用「小记」，英文和商店产品名用「Bitty Note」。仓库、默认便签目录和可执行文件保留 `Bitty-Note`。旧配置目录 `DesktopNotes`、内部包名 `bitty` 和安装标识 `BittyNote` 是已有的兼容标识，不随展示名调整。

[架构](./architecture.md) · [Markdown 格式](./markdown-format.md) · [验证方法](./testing.md)
