# 测试与验收

从[开发环境](./development.md)开始。以下命令均在项目根目录运行。自动化使用合成记录。验证打包程序时，请指定**由当前源码构建**的可执行文件，旧版本可能没有测试实例隔离机制。

## 日常检查

```powershell
& '.\.venv\Scripts\python.exe' '.\scripts\check_version.py'
& '.\.venv\Scripts\python.exe' -m pytest
npm.cmd test
npm.cmd run build
& '.\scripts\test-release-artifacts.ps1'
```

- `tests/test_note_safety.py` 等后端测试覆盖改色、外部写入竞争、系统语言识别、文件重名、迁移与配置恢复。
- `web/src/` 下的 Vitest 用例覆盖编辑器、拖动、快捷键、保存会话、窗口操作与页面交互。样式测试通过 `test-support/read-styles.ts` 读取分拆后的样式。
- 产物测试在 `tmp/` 的独立目录生成小型示例文件，检查版本、文件集合、摘要、归档轮换和暂存目录边界。还会验证缺少主程序、缺少前端入口或混入 WebView2 用户数据的包会被拒绝。对当前未签名的 Velopack 安装程序，校验产品名、版本和内嵌完整包的 SHA-256。测试不运行安装程序，也不连接发布服务。

## Hyper-V 安装冒烟测试

在获准使用的干净 Windows 测试机上验证 GitHub 安装包。宿主机须有支持
`DesktopScript` 和 `-Files` 的 vm-testing 驱动。请在仓库根目录运行
`pwsh -File ./scripts/test-vm.ps1`。可通过 `-Driver` 指定驱动路径，
通过 `-ArtifactDirectory` 指定当前版本的完整 GitHub 产物目录，默认读取
`release/github`。需要核对鼠标和拼音时，加上 `-CheckInput`。这项检查
在独立文本框中进行，应用内输入与保存仍需单独验收。

脚本在宿主机核验整套产物，只向虚拟机传输安装包和测试脚本，核对 SHA-256 后
在登录桌面静默安装。遇到现有安装或运行实例时停止。它复用本项目的隔离配置，
验证已安装程序恢复唯一的中文环境便签窗口、产生就绪日志并保持响应，然后关闭测试实例。
接着通过安装目录里的命令行工具在另一份隔离配置中运行窗口命令测试。
返回的 JSON 包含任务编号和文件摘要。超时后先查原任务状态，避免重复安装。

虚拟机会保持运行，保留安装和测试日志供检查。收集所需证据后，按授权范围关机并
恢复干净快照，再重复全新安装。覆盖升级、商店包、数据迁移和真实输入需按风险另测。

## 编译后界面与性能

脚本使用 Node.js 的 `playwright` 包和本机 Edge。若开发环境没有该包，可单独安装到临时目录，避免改动应用依赖和锁文件。

```powershell
npm.cmd install --prefix .\tmp\ui-tools --no-save --package-lock=false playwright
$env:NODE_PATH = (Resolve-Path -LiteralPath '.\tmp\ui-tools\node_modules').Path
node .\scripts\test-web-ui.cjs
node .\scripts\benchmark-web.cjs
```

已有可解析的 Playwright 时跳过前两行。可通过 `BITTY_TEST_BROWSER` 指定兼容浏览器的可执行文件。脚本加载 `dist/web`，使用拦截请求和内存数据，不依赖开发服务器。`tmp/ui-check/` 中的截图用于核对中英文、浅深色、350 × 530 和 300 × 380 两档尺寸。脚本同时检查标题栏光标、菜单分组、语言切换、两套配色，以及主页和归档卡片在启用系统动画时能否立即显示操作按钮。

日期测试用固定的本地日期和独立剪贴板数据，覆盖手输、插入、改期、移除、撤销、拖到其他任务、键盘跨闰日选取、六行日历及长便签滚动位置。`web/src/editor/dates.test.ts` 另用模拟时钟检查跨年、零点和唤醒后的显示与保存行为。

性能脚本分别构造 100、500、1,000 行普通任务和每行附有日期的任务，以及 25、200、1,000 张卡片，核对日期数量、输入结果与列表末尾操作。对比时使用相同硬件、浏览器、构建方式和数据量，避免把单次耗时当成跨机器的门槛。

## 原生 Windows 测试

在交互式 Windows 桌面运行，先执行 `npm.cmd run build`。配置、便签和测试实例使用 `tmp/native-e2e/` 下的独立标识，关闭自动更新和开机自启。原生窗口可能短暂显示。测试目录保留供失败排查，其中可能包含 WebView2 缓存，不要上传。

```powershell
& '.\.venv\Scripts\python.exe' -B '.\scripts\test-note-workflow-e2e.py'
& '.\.venv\Scripts\python.exe' -B '.\scripts\test-compact-layout-e2e.py' --language zh-CN
& '.\.venv\Scripts\python.exe' -B '.\scripts\test-compact-layout-e2e.py' --language en
```

第一条命令使用真实 Python 桥接、WebView2 和文件系统。它检查刚编辑就另存、原件与副本字节一致、窗口句柄与置顶不变、原窗切换、独立窗口、已有窗口去重、主页归档与撤销、新建焦点、改名和关闭前保存。测试还会从 Windows 改变置顶状态，验证无需重新聚焦就能正确切换。后两条命令检查小窗口、缩放和长错误信息。

本地构建可执行文件后，分开执行以下测试。它们会实际启动指定程序。

```powershell
$exe = (Resolve-Path -LiteralPath '.\dist\Bitty-Note\Bitty-Note.exe').Path
& '.\scripts\test-close-e2e.ps1' -ExecutablePath $exe
& '.\scripts\test-cli-e2e.ps1' -CliPath (Join-Path (Split-Path -Parent $exe) 'bitty-note-cli.exe')
& '.\scripts\test-multiwindow-e2e.ps1' -ExecutablePath $exe
& '.\scripts\test-pin-e2e.ps1' -ExecutablePath $exe -PinOnly
& '.\scripts\test-taskbar-toggle-e2e.ps1' -ExecutablePath $exe
```

多窗口脚本不带 `-ExecutablePath` 时改为运行上面的原生便签流程。移除 `-PinOnly` 会额外测试实际指针拖动和缩放。部分系统的任务栏只暴露滚动接口，需要在空闲测试桌面上主动加 `-AllowPointer` 才能点击测试窗口的专属任务栏按钮。脚本会检查测试标识和按钮位置，并把指针移回原处。

## 交付前重点核对

1. 制作含 BOM、CRLF、注释、有序任务和代码缩进的临时便签。只改背景后对比正文，另存后对比新旧文件。
2. 让另一个编辑器在冲突弹窗出现后再次写入。确认旧授权不能覆盖新版本，保留两份后两边内容都在。
3. 在临时目标目录放入同名便签，核对迁移预览、重命名、置顶归属和旧文件处理。不要用日常便签做破坏性测试。
4. 对照中英文文案、隐私说明和商店截图。Windows 构建工作流生成校验清单并保存构建产物，不会自动创建公开版本。
