# Changelog

## v1.16.0 — 2026-12-27

### English

- Click the handle to the left of a paragraph to select its text. For a list item, the selection includes its children. For a heading, it covers the whole section. Drag the handle as usual to move the selection.
- Folded content stays folded when selected. The count gets the same selection background as the text. Copying includes the hidden text and leaves out internal fold markers.
- Drag previews now show the additional row or item count without a separate note about folded content.
- Fixed a Pinyin input issue that could join the next list item to the replacement text or leave an extra letter when typing over multiple rows. One undo restores the original text and folds.

### 简体中文

- 单击段落左侧的手柄即可选中文字。单击列表项的手柄会连同子项一起选中，单击标题的手柄会选中整节。拖动手柄仍可移动内容。
- 选中折叠内容时保持收起，计数标记和文字使用相同的选中底色。复制时会带上折叠的文字，自动略去内部折叠标记。
- 拖动预览保留额外的行数或项数，去掉了「含折叠内容」的说明。
- 修复用拼音替换多行文字时可能误合并下一项或多出一个字母的问题。撤销一次即可恢复原文和折叠状态。

## v1.15.0 — 2026-12-26

### English

- Hover over a note’s title bar to pin it or open the menu on the left, and minimize or close it on the right. Closing saves your edits and keeps the note in Home.
- Today stands out with a soft apricot background and a solid orange clock. The date picker uses the same colors in light and dark themes.
- When an assistant or another editor saves changes, idle notes refresh without taking focus. Rich text mode briefly highlights new or changed text.
- In **Settings → Use notes with AI**, edit your optional `AGENTS.md` preferences or install the bundled Skill for Codex in one click. Existing files are preserved.
- A robot icon marks `AGENTS.md` in Home and Quick open. Hover over it for an example. The Skill reads your preferences before working with notes and updates them only on request.
- Choose **Copy file path** in the note menu to share a note’s location. **Save as new note**, **Make a copy** and **Copy file path** now have distinct icons.

### 简体中文

- 鼠标移到便签标题栏，左侧可置顶或打开菜单，右侧可最小化或直接关闭。关闭前会自动保存，便签仍保留在主页。
- 「今天」改用杏橙色和实心时钟，在待办里更容易找到。日历中的当天和「今天」按钮也会随深浅主题使用对应配色。
- AI 助手或其他编辑器保存修改后，空闲便签会自动刷新，不抢焦点。富文本中新增或改写的文字会短暂高亮。
- 在「设置 → 用 AI 管理便签」中，可以编辑可选的 `AGENTS.md`，也可以一键为 Codex 安装随附的 Skill。已有文件不会被覆盖。
- 主页和快速打开用机器人图标标出 `AGENTS.md`，悬停可查看便签约定示例。Skill 会先读取约定，只有你要求时才会修改。
- 便签菜单新增「复制文件路径」。「另存为新便签」「创建副本」和「复制文件路径」使用不同图标，更容易区分。

## v1.14.1 — 2026-12-25

### English

- Use `bitty-note-cli.exe --help` for examples, `switch -h` for command help and `--version` for the local version. Invalid arguments now include a usage hint.
- The Bitty Note Skill follows your existing task lists and checks for late edits when switching weeks. Window and formatting details load only when needed.

### 简体中文

- 用 `bitty-note-cli.exe --help` 查看示例，`switch -h` 查看切换用法，`--version` 查询本地版本。参数有误时会提示如何查看帮助。
- 精简 Bitty Note Skill，沿用现有清单，换周后复核刚保存的修改。窗口和格式说明改为按需读取。

## v1.14.0 — 2026-12-25

### English

- Local agents can list, open, switch and safely close note windows with `bitty-note-cli.exe`. Switching reuses the window and saves edits first.
- Update the Bitty Note Skill to use window commands and keep your existing task lists, including weekly notes. For example, ask your agent to switch last week's window to this week's note.

### 简体中文

- 本机助理可通过 `bitty-note-cli.exe` 查询、打开、切换和安全关闭便签窗口。切换时先保存编辑内容，保留原窗口的位置、大小和置顶状态。
- 更新 Bitty Note Skill 后，可以直接让助理「把上周便签换成本周的」。助理会沿用已有的待办组织方式，支持按周维护清单。

## v1.13.2 — 2026-12-22

### English

- GitHub updates now use your Windows manual proxy settings when no explicit HTTPS or all-protocol proxy is set. The updater retries a failed connection once.
- Settings shows download progress and tells you when an update is ready to install. Checking for updates during a background download now shows its progress immediately.
- If a check times out or a download stalls, you can retry from Settings. If an older version can't reach GitHub, download and run the v1.13.2 installer once to get this fix.

### 简体中文

- GitHub 版更新器现在会在未单独指定 HTTPS 或全局代理时使用 Windows 手动代理设置。连接失败后会自动重试一次。
- 设置页会显示下载百分比，并在下载完成后提示可重启安装。后台下载期间点击检查更新，可直接查看当前进度。
- 检查超时或下载长时间没有进展时，可在设置页重试。如果旧版仍无法连接 GitHub，请手动下载并运行 v1.13.2 安装包，以获得这次修复。

## v1.13.1 — 2026-12-22

### English

- You can now drag left from the space after a date at the end of a line to select the date and the text before it. The selection highlight extends behind the date, preserving its color and shape.

### 简体中文

- 修复了从行尾日期右侧的空白处向左拖动时，无法选中日期和前方文字的问题。选区底色会延伸到日期背后，日期保留原有的颜色和形状。

## v1.13.0 — 2026-12-14

### English

- Dates now show how many days a task is overdue or how soon it’s due, with labels like “Tomorrow” and “In 3 days”. Hover over a date or focus it with the keyboard to see the full date and weekday.
- You can now place the cursor and type after a date at the end of a folded list item, task or heading.

### 简体中文

- 便签中的日期现在显示为「过期2天」「今天」「明天」「后天」「3天后」等。鼠标悬停或用键盘聚焦，即可查看完整日期和星期。
- 修复列表项、任务或标题折叠后，光标无法准确定位到行尾日期后方的问题。

## v1.12.0 — 2026-12-12

### English

- Insert a date from the toolbar or type `@YYYY-MM-DD`. Dates show when a task is overdue, due today or coming up in the next three days. Checking off a task dims and strikes through its dates.
- Save a copy of the current note in the same window. The original stays intact, and the copy keeps your checkmarks, background and always-on-top setting. Use Quick open to switch notes or open another window. Home also offers **Copy and open**.
- Preview archived notes and undo an archive from Home. Card actions appear immediately on hover in both views.
- Start typing immediately in a new note. Resume your reading position, reorder pinned notes and choose a compact Home list. Find keyboard commands under **Tips and shortcuts**.
- Choose a light, dark or system theme. The note menu groups background colors, actions and Quick open. Each note color has a light and a dark variant.
- Preserve Markdown and front matter when changing colors. Recover after a failed save, keep both versions during a conflict and review destination names before moving files. The app can recover settings from a local backup.
- Long notes with dates are faster to edit, and Quick open loads fewer files in large folders. Settings sync across windows, and controls fit better in small windows.
- The interface follows the system language by default, using Chinese for Chinese display languages and English otherwise. New installations ask before enabling startup with Windows.

### 简体中文

- 从工具栏插入日期，或输入 `@YYYY-MM-DD`。日期会提示逾期、今天和未来 3 天内的安排。勾选任务后，日期随之变灰并划掉。
- 在旧便签里「另存为新便签」，新副本沿用当前窗口、置顶状态、背景色和勾选状态。快速打开可就地切换或另开窗口，主页支持「复制并打开」。
- 在主页归档后可以撤销，在归档页可以只读预览。鼠标移到主页或归档页卡片上时，操作按钮立即出现。
- 新建后可以直接输入，再次打开时恢复阅读位置。支持置顶便签排序和「主页列表紧凑显示」，设置内增加「操作技巧」。
- 主题可选浅色、深色或跟随系统。便签菜单分为「背景颜色」「便签操作」「快速打开」，每种便签颜色分别适配浅色与深色主题。
- 修改背景色时保留 Markdown 格式和文件头。保存失败后可重试，外部编辑发生冲突时可保留两份，设置损坏后可从本地备份恢复。迁移前可查看文件数量及同名处理方案。
- 加快带日期的长便签编辑和大量便签下的快速打开，改进多窗口设置同步和小窗口布局。
- 界面语言默认跟随系统，中文系统显示中文，其他系统显示英文。首次启动时可自行决定是否开机自启。

## v1.11.5 — 2026-11-26

### English

- Fixed a display issue where checking or unchecking a task with nested items could also make the next task appear to change.
- Kept incomplete subtasks at their normal text color when the parent task is completed.

### 简体中文

- 修复勾选或取消勾选带子项的任务时，下方同级任务可能错误显示为已勾选或未勾选的问题。
- 父任务完成后，未完成的子任务仍以正常文字颜色显示。

## v1.11.4 — 2026-11-20

### English

- Fixed a note-window startup failure when WebView2 cancels an initial navigation and continues loading another page, including when opening copied and renamed notes.
- Allowed failed note windows to close and release their notes even when saving window state encounters a temporary file-access error, so opening the note can be retried without restarting the app.

### 简体中文

- 修复 WebView2 取消初次导航并继续加载页面时，便签窗口被提前关闭的问题，覆盖复制、改名后打开便签的场景。
- 窗口状态保存遇到临时文件访问错误时，仍能关闭失败窗口并释放便签，支持直接重试打开。

## v1.11.3 — 2026-11-13

### English

- Fixed text briefly appearing and then reverting or flickering during typing and deletion, including digits and Chinese input. Unified the editor's document-model dependency to prevent runtime conflicts after opening an empty note.

### 简体中文

- 修复输入和删除时文字短暂出现后回退、闪烁或无法编辑的问题，覆盖数字和中文输入；统一编辑器文档模型依赖，避免打开空白便签后触发运行时冲突。

## v1.11.2 — 2026-11-09

### English

- Improved opening and switching between multiple notes by reducing repeated window-title updates.
- Fixed a freeze during note-window startup recovery and protected notes from conflicting rename, archive, delete, and storage-migration operations while their windows are opening.
- Preserved the correct window state after renaming and fixed window-position drift on high-DPI displays after restarting.
- Prevented delayed list refreshes from replacing newer notes or interrupting settings and archive navigation, and retained the home page's scroll position when notes change.
- Kept the note menu within the minimum window size, with a scrollable Quick open list and an accessible Open Bitty Note home action.
- Constrained dialogs to the available window size and wrapped long error messages, keeping their action buttons reachable by scrolling.

### 简体中文

- 减少重复的窗口标题更新，改善多便签的打开与切换体验。
- 修复便签窗口加载异常时的界面卡死，并在窗口创建期间保护便签，避免与重命名、归档、删除及存储迁移操作冲突。
- 确保重命名后正确保存窗口状态，修复高 DPI 屏幕下重启后窗口位置漂移的问题。
- 防止迟到的列表刷新覆盖新便签或打断设置页和归档页的切换，并在便签变化时保留主页滚动位置。
- 修复最小窗口下便签菜单被裁切的问题；快速打开列表支持独立滚动，底部“打开便签主页”入口保持可见。
- 弹窗按窗口可用尺寸限制大小，长错误文本自动换行，并支持滚动到操作按钮。

## v1.11.0 — 2026-11-04

### English

- Select text across multiple rows, then drag any selected row's handle to move, reorder, or delete the whole group. Groups retain their internal order and include complete heading sections and list subtrees.
- Added group highlighting, item counts and hidden-content hints, with one-step undo, selection preservation after moving, and cancellation when the document changes during a drag.
- Right-click the note title bar to open the existing note menu. The rename field retains its text-editing context menu.
- Updated editor, Markdown parser and build/test dependencies to address known security vulnerabilities.

### 简体中文

- 划选多行文字后，拖动任意选中行的手柄即可整组移动、排序或删除；组内顺序保持不变，标题章节及列表子项随所属内容一起操作。
- 新增整组高亮、数量和折叠内容提示；支持一次撤销、移动后保留选区，并在拖动期间文档变化时取消操作。
- 便签标题栏支持右键打开现有下拉菜单，重命名输入框保留文字编辑右键菜单。
- 更新编辑器、Markdown 解析器及构建测试依赖，修复已知安全漏洞。

## v1.10.2 — 2026-11-01

### English

- Fixed intermittent blank note windows and improved opening speed. Windows now appear only after the requested note is ready, and packaged builds no longer fall back to preview content when initialization fails.
- Preserved the latest text and background changes when saving, closing, or renaming notes; prevented stale external-read responses from replacing newer edits and kept notes open during temporary file-access failures.
- Fixed a window-close deadlock, restored renamed notes correctly after renderer recovery, and prevented automatic restarts while notes are loading or automatic updates have been disabled.
- Protected storage migrations from concurrent source edits and newly created destination files, and made startup tolerate malformed configuration without discarding valid storage settings.
- Reduced repeated note-preview reads, configuration writes, and rebuilding of fold controls during selection changes.

### 简体中文

- 修复便签窗口偶发白屏并加快打开速度：仅在目标便签内容就绪后显示窗口，正式版初始化失败时不再回退到演示内容。
- 保存、关闭或重命名便签时保留最新输入和背景颜色，防止过期的外部读取结果覆盖新编辑；文件暂时无法读取时保持便签打开。
- 修复关闭窗口时的死锁，确保渲染恢复后仍打开重命名后的正确便签，并阻止在便签加载中或已关闭自动更新后自动重启。
- 存储迁移时保护再次被修改的源文件和新出现的目标文件；配置损坏时保留有效的保存目录等设置，避免无法启动。
- 减少便签预览的重复读取、配置重复写盘，以及选区变化时折叠控件的重复构建。

## v1.10.1 — 2026-10-11

### English

- Fixed task lists and highlights disappearing after reopening notes containing unsupported Markdown or HTML tags. Rendering now recognizes supported toolbar formats and displays other syntax as plain text.
- Preserved hidden HTML comments, escaped text, and ordinary line breaks through edits and saves, while retaining existing front matter and fold markers.

### 简体中文

- 修复便签包含不支持的 Markdown 语法或 HTML 标签时，重新打开后任务列表和高亮失效的问题；改为只识别工具栏支持的格式，其余语法显示原文。
- 编辑和保存时保留隐藏的 HTML 注释、转义文本和普通换行，并继续保留现有 front matter 与折叠元数据。

## v1.10.0 — 2026-09-19

### English

- Fixed note windows that could intermittently turn blank after opening or remaining idle by repainting WebView2 surfaces when windows are revealed or reactivated and recovering failed renderer processes.
- Redesigned the note-window menu with background colors at the top, clearer actions, and a compact Quick open list showing up to five other notes with titles, previews, pin state, and background colors; the list now refreshes whenever the menu opens.
- Moved New note into the Quick open section, added an explicit Open Bitty Note home action, and removed the separate quick-create button from the title bar.
- Expanded both embedded UI font subsets to cover all current Simplified Chinese interface text, including the automatic-update messages.

### 简体中文

- 修复便签窗口在打开或长时间闲置后偶发全白的问题；窗口显示或重新激活时会刷新 WebView2 画面，并在渲染进程故障后自动恢复。
- 重新设计便签窗口菜单：背景颜色置于顶部，操作层级更加清晰，并新增紧凑的“快速打开”列表，最多显示五个其他便签的标题、预览、置顶状态和背景颜色；每次打开菜单都会刷新列表。
- 将“新建便签”移入“快速打开”区域，新增明确的“打开便签主页”操作，并移除标题栏中单独的快速新建按钮。
- 扩充两份内嵌界面字体子集，覆盖当前全部简体中文界面文字，包括自动更新相关提示。

## v1.9.1 — 2026-09-14

### English

- Fixed startup restoration so notes closed before exiting no longer reopen; the next launch now restores exactly the note windows that were still open when the app exited.

### 简体中文

- 修复启动恢复会重新打开此前已关闭便签的问题；下次启动现在只恢复退出应用时仍然打开的便签窗口。

## v1.9.0 — 2026-09-14

### English

- Added quiet automatic updates for the GitHub edition: updates download in the background and install after Windows has been locked for 2 minutes, after every app window has been minimized or hidden for 30 minutes, or on the next launch.
- Protected active work during automatic updates: visible-but-unfocused windows never trigger a restart, and installation waits until every note has finished saving.
- Added an Automatic Updates setting, enabled by default, while keeping manual update checks available when it is turned off; Microsoft Store editions continue to use Store-managed updates.
- Kept routine update activity unobtrusive, surfacing an indicator only when manual attention is needed or an automatic update fails.

### 简体中文

- GitHub 版新增静默自动更新：更新会在后台下载，并于 Windows 锁屏满 2 分钟、所有应用窗口最小化或隐藏满 30 分钟，或下次启动时安装。
- 自动更新会保护正在进行的工作：窗口仍可见但未聚焦时绝不触发重启，并且只有所有便签均已保存后才会安装。
- 新增默认开启的“自动更新”设置；关闭后仍可手动检查更新，Microsoft Store 版继续由商店管理更新。
- 日常检查和下载保持安静，仅在需要手动处理或自动更新失败时显示提醒。

## v1.8.2 — 2026-09-11

### English

- Preserve every note that was open when the manager begins closing, regardless of the number of note windows or asynchronous close order.
- Keep the manager completely hidden on the next launch whenever one or more saved note windows are restored.

### 简体中文

- 主面板开始关闭时会保留当时打开的所有便签，不再受便签数量或异步关闭顺序影响。
- 下次启动只要恢复了一个或多个便签，主面板就始终保持隐藏。

## v1.8.1 — 2026-09-10

### English

- Restored the last open note window on the next launch when the manager had already been closed, while keeping the manager hidden whenever notes are restored.
- Eliminated the brief blank manager flash during startup by resizing hidden WinForms windows without implicitly showing them; note windows now appear only after their content is ready.
- Cleared the note title-bar menu's lingering hover indicator after closing the menu with a second pointer click.

### 简体中文

- 主面板已关闭时退出应用，会在下次启动恢复最后一个仍打开的便签；恢复便签期间主面板保持隐藏。
- 隐藏的 WinForms 窗口调整尺寸时不再被意外显示，消除了启动期间短暂闪现的空白主面板；便签内容就绪后才会显示窗口。
- 修复用鼠标再次点击关闭便签标题栏菜单后，移开指针仍残留菜单指示状态的问题。

## v1.8.0 — 2026-09-10

### English

- Reworked the app around a note-list manager and independent note windows: cards now open directly in their own windows, open notes are restored at startup without forcing the manager open, and each note can reopen the manager from its menu.
- Redesigned the note title bar and single-level action menu with clearer pin state, create, minimize, rename, background color, open-list, and close-window controls.
- Added per-note background colors stored in Markdown front matter, with color-aware interaction states and subtle colored card edges on the home and archive pages while keeping the reading surface consistent.
- Made row-drag previews translucent so target content stays visible, reduced their shadow, and restored full opacity only while drag-to-delete is active.
- Updated the bundled Skill to preserve front matter during normal content edits and change `bitty-background` only when explicitly requested.

### 简体中文

- 将应用调整为“便签列表主面板 + 独立便签窗口”的结构：便签卡片改为直接在独立窗口打开；启动时只恢复上次开启的便签，不强制显示主面板；便签菜单可随时重新打开列表。
- 重新设计便签标题栏和单层操作菜单，明确整合置顶状态、新建、最小化、重命名、背景颜色、打开便签列表和关闭窗口等操作。
- 新增通过 Markdown front matter 保存的单便签背景颜色，并让交互状态随颜色协调变化；首页和归档页以轻微立体的彩色下边缘表达颜色，同时保持阅读区域一致。
- 拖动行时的预览卡改为半透明并减弱阴影，便于观察目标位置；仅在触发拖动删除时恢复完全不透明。
- 更新内置 Skill：普通正文编辑会完整保留 front matter，只有用户明确要求时才修改 `bitty-background`。

## v1.7.0 — 2026-09-08

### English

- Added an option to open a note in the default Markdown editor from the home context menu, along with compact scroll controls for returning to the top and creating a note.
- Simplified highlight editing so punctuation can be entered at the middle or boundary of highlighted text without duplication or unexpected caret movement.
- Reliably clear dragged text selections whenever the app loses focus, including after interacting with the title bar.
- Delay separate note windows until their content is ready, with timeout feedback instead of leaving an unresponsive blank window.
- Restore every separately opened note after restart while preserving its last normal position and size as closely as the current display permits.

### 简体中文

- 首页右键菜单支持使用默认 Markdown 编辑器打开便签，并增加紧凑的回到顶部和新建便签滚动操作。
- 简化高亮文本编辑逻辑，在高亮内部或边界输入标点时不再重复输入或异常移动光标。
- 窗口失去焦点时可靠取消拖选范围，包括先与标题栏交互后再切换到窗口外的情况。
- 独立便签窗口会在内容就绪后再显示，超时时给出错误提示，避免留下无响应的纯色窗口。
- 重启后恢复上次打开的全部独立便签，并在当前屏幕可用范围内尽量保留它们的位置和尺寸。

## v1.6.0 — 2026-09-06

### English

- Added a Settings entry that provides a selectable installation prompt for connecting Bitty Note to AI agents through the bundled Skill.
- Expanded note context menus with Lucide icons, copy, pinning, archive, restore, and Recycle Bin actions; destructive moves now require an in-place second confirmation.
- Added middle-click opening in a separate note window and increased note-card title text for readability.
- Grouped the home list into Pinned and Recently edited sections, keeping both groups ordered by edit time and pin state synchronized across renames, archive operations, and restored notes.

### 简体中文

- 在设置中增加 Skill 获取入口，提供可选择、可复制的安装提示词，用于将 Bitty Note 接入 AI Agent。
- 扩展便签右键菜单并补充 Lucide 图标，支持复制、置顶、归档、还原及移至回收站；危险操作需在原位置二次确认。
- 支持鼠标中键在独立便签窗口中打开记录，并增大便签卡片标题字号以提升可读性。
- 首页增加“置顶”和“最近编辑”分组，两组均按编辑时间排序，并确保重命名、归档及还原后的置顶状态保持同步。

## v1.5.4 — 2026-09-04

### English

- Made title-bar actions respond to the first click when a note window is inactive, including Back, New note, Always on top, and Minimize across main and separate note windows.
- Preserved startup cleanup for stale hover and focus states without disabling title-bar pointer handling during normal window activation.

### 简体中文

- 便签窗口失去焦点后，标题栏的返回、新建、置顶和最小化按钮现在首次点击即可生效，覆盖主窗口和独立便签窗口。
- 保留启动时对陈旧悬浮及焦点状态的清理，同时避免在普通窗口激活时临时关闭标题栏指针响应。

## v1.5.3 — 2026-09-01

### English

- Kept drag-to-delete danger-card text centered while fully visible, shifting it only as far as needed when the card extends beyond the window.
- Constrained the text to the card's inner padding, maximized its visible area when full visibility is impossible, and recalculated placement during dragging and window resizing.

### 简体中文

- 拖动删除危险卡片的文字在可完整显示时保持居中；卡片超出窗口时，仅做保证可见所需的最小偏移。
- 文字始终受卡片内边距约束；无法完整显示时选择窗口内可见面积最大的位置，并在拖动及窗口尺寸变化时重新计算。

## v1.5.2 — 2026-08-31

### English

- Required at least 180 px of current rightward travel before drag-to-delete can activate, even when a long preview overlaps a viewport-clamped target in a narrow window.
- Increased the preferred gap between the floating preview and delete target to 180 px, and cancel deletion immediately when the pointer moves back inside the travel threshold.

### 简体中文

- 行拖动删除必须保持至少 180px 的当前向右位移才能激活；即使窄窗口中的长预览卡提前重叠被边界限制的删除目标，也不会误进入删除态。
- 将浮动预览卡与删除目标的期望间距增加到 180px；指针退回位移门槛以内时立即取消删除态。

## v1.5.1 — 2026-08-31

### English

- Restored row-handle range feedback to the subtle filled background, removing the distracting outer shadow while preserving the full affected range.
- Moved the drag-to-delete target farther from the floating preview, increasing the separation to reduce accidental deletion activation.

### 简体中文

- 将行拖动手柄的范围反馈恢复为轻量背景填色，移除干扰视觉的外阴影，同时继续覆盖完整受影响范围。
- 将拖动删除目标进一步移离浮动预览卡，增大间距以降低误触删除的可能性。

## v1.5.0 — 2026-08-30

### English

- Redesigned row drag deletion with a nearby target, overlap-based activation and hysteresis, clearer danger feedback, stronger depth shadows, and a solid red delete button with a white icon.
- Kept nested-list drop guides close to the pointer by treating the space below an expanded parent as the first visible child slot, while collapsed parents continue to move as a single block.
- Kept the menu bar, formatting toolbar, and editor caret hidden when a window starts or returns from the taskbar, preventing stale focus from appearing on controls or in the editor.
- Made GitHub release preflight compatible with Windows PowerShell 5 and added a regression test for the missing-release path.

### 简体中文

- 重新设计行拖拽删除：删除目标靠近拖拽行，基于重叠和迟滞进入危险态，并强化危险反馈、立体阴影以及红底白色图标的删除按钮。
- 让嵌套列表的插入提示保持在鼠标附近：展开父项下方对应第一个可见子项槽位，收起父项仍作为整体移动。
- 窗口启动或从任务栏恢复时，保持菜单栏、格式工具栏和编辑器光标隐藏，避免控件或编辑器残留焦点。
- 提升 GitHub 发布预检对 Windows PowerShell 5 的兼容性，并为 Release 不存在的路径补充回归测试。

## v1.4.0 — 2026-08-29

### English

- Added text background highlighting in red, yellow, blue, and green, with Markdown-compatible syntax, a persisted preferred color, and a compact toolbar palette.
- Made overlapping and nested highlights serialize and reopen reliably, allowed spaces and punctuation to exit active highlight input, and rendered highlights in completed task rows as gray without changing their Markdown.
- Preserved the caret and child-list structure when converting list types, including indented sublists and mixed task, bullet, and ordered lists.
- Restored native taskbar-button behavior for the custom Windows frame: clicking the active app minimizes it, while clicking a minimized window restores it.
- Kept the menu bar and editing toolbar hidden and the editor unfocused on startup, and fixed title-bar dragging so the window stops immediately when the mouse button is released.
- Renamed the heading and list accent-color setting for clarity, removed spell-check settings and behavior, and strengthened the Windows pin and taskbar E2E checks against layout changes.

### 简体中文

- 新增红、黄、蓝、绿四色文字背景高亮，支持兼容 Markdown 的语法、持久化常用颜色和紧凑的工具栏色板。
- 提升交叠及嵌套高亮的序列化与重新打开稳定性；支持通过空格或标点退出高亮输入；已完成任务行中的高亮仅以灰色显示，不修改原 Markdown。
- 切换列表类型时保留光标和子列表结构，覆盖缩进子列表以及任务、项目符号和有序列表的混合场景。
- 为 Windows 自绘窗口恢复原生任务栏按钮行为：点击当前前台应用时最小化，点击已最小化窗口时恢复。
- 启动时保持菜单栏和编辑工具栏隐藏且编辑器不自动获得焦点，并修复标题栏拖动在松开鼠标后仍持续跟随的问题。
- 将标题与列表强调色设置改为更准确的名称，移除拼写检查设置及行为，并增强置顶与任务栏 E2E 脚本对工具栏布局变化的适应性。

## v1.3.10 — 2026-08-21

### English

- Made the original row or heading section semi-transparent while dragging, while keeping the floating preview fully opaque and applying the feedback without animation.
- Kept row-handle hover and drag backgrounds clipped to the visible editor area instead of disappearing when part of the feedback extends beyond the window.
- Hid the editor caret when the application window loses focus without clearing the logical selection or editing state.
- Enabled Per-Monitor V2 rendering for crisp text on mixed-DPI displays, restored secondary-monitor position and logical size accurately across restarts, and positioned the hidden startup window before its first visible frame.

### 简体中文

- 拖动行或标题章节时，将原位置内容设为半透明，同时保持浮动预览完全不透明，并且反馈不使用动画。
- 行手柄的悬停与拖动背景超出窗口时按编辑区可见范围裁切，不再因部分越界而整体消失。
- 应用窗口失去焦点时隐藏编辑器光标，同时保留逻辑选区和编辑状态。
- 启用 Per-Monitor V2，在混合 DPI 显示器上保持文字清晰；重启后准确恢复副屏位置与逻辑尺寸，并在启动窗口首次可见前完成定位。

## v1.3.9 — 2026-08-15

### English

- Added note renaming from the home-page context menu and directly from an open note's title, with conflict feedback and coordination for notes already open in another window.
- Added dedicated note windows from the home-page context menu, including focus reuse for notes already open, independent per-note window sizes, synchronized pin state, and coordinated saves and updates.
- Made task checkboxes scale with editor line height while keeping their rounded outlines, row-to-row dimensions, and checkmark alignment visually stable.
- Kept the drag-to-delete target inside the usable window area and snapped its final position to whole pixels for consistent border rendering.

### 简体中文

- 支持从主页右键菜单重命名便签，也可直接双击已打开便签的标题重命名；名称冲突会就地提示，已在其他窗口打开的便签会自动协调处理。
- 支持从主页右键菜单在独立窗口打开便签；已打开的便签会复用并聚焦原窗口，同时保存各便签的独立窗口尺寸，并同步置顶状态、保存与更新流程。
- 任务复选框会随编辑器行高缩放，同时保持圆角描边、连续多行尺寸和勾号位置稳定一致。
- 拖动删除目标会限制在窗口可用区域内，并将最终位置吸附到整数像素，使描边显示保持一致。

## v1.3.8 — 2026-08-13

### English

- Made insert actions below folded headings expand the section and place the caret on the resulting row, reusing an existing empty tail row instead of creating a duplicate.
- Preserved bullet, ordered, and task-list types when inserting after folded list content, including unchecked state for new task items.
- Reworked task checkboxes as stable 18 px SVG controls so their outlines and checkmarks stay visually consistent across consecutive rows.
- Enlarged the drag-to-delete target and its contents for clearer feedback and easier targeting.

### 简体中文

- 点击折叠标题下方的插行入口后自动展开章节并将光标定位到结果行；末尾已有空行时直接复用，不再重复新增。
- 在折叠列表内容后插行时延续项目符号、有序列表或任务列表类型，新任务项保持未勾选。
- 将任务复选框调整为稳定的 18px SVG 控件，使连续多行的外框和勾号保持一致。
- 放大拖动删除目标及其内部元素，使反馈更清晰、更容易命中。

## v1.3.7 — 2026-08-11

### English

- Stabilized drag hit testing at the document tail so the terminal blank row and the visual space below it share the same drop guide position.
- Kept document-end actions and caret placement consistent while dragging near folded or empty content.

### 简体中文

- 稳定文档末尾的拖动命中，让末尾空行与下方视觉空白区域使用同一引导线位置。
- 拖动到折叠或空内容附近时，保持文档末尾操作入口与光标定位行为一致。

## v1.3.6 — 2026-08-11

### English

- Made undo and redo preserve the original operation's viewport intent: text edits reveal their restored caret, while task checks, row operations, folding, and toolbar formatting keep the current viewport.
- Prevented window-level undo and redo from stealing focus, showing the toolbar, or scrolling the note when the editor is unfocused.

### 简体中文

- 让撤销和重做继承原操作的视口意图：文本编辑会显示恢复后的光标，任务勾选、行操作、折叠和工具栏格式化则保持当前视口。
- 编辑器失焦时，通过窗口快捷键撤销或重做不再抢占焦点、显示工具栏或滚动便签。

## v1.3.5 — 2026-08-11

### English

- Aligned the terminal blank-row drop guide with the guide shown in the visual space below it.
- Matched folded-child hover highlighting to the content-width boundary used by inside drop targets, without changing the fold button hover effect.

### 简体中文

- 统一末尾空行尾部与下方视觉空白区域的拖放引导线位置。
- 将折叠子项的悬停背景改为与内部拖放目标相同的内容宽度边界，同时保持折叠按钮自身的 hover 效果不变。

## v1.3.4 — 2026-08-11

### English

- Prevented passive editor changes, including checking tasks and deleting dragged rows, from jumping the viewport to a stale selection at the document start.
- Kept toolbar formatting at the current viewport while preserving normal caret-following for direct text edits, undo, and redo.

### 简体中文

- 修复勾选任务、拖动删除行等被动编辑操作可能跟随旧选区跳到文档开头的问题。
- 工具栏格式化时保持当前视口，同时保留直接文本编辑、撤销和重做时正常跟随光标的行为。

## v1.3.3 — 2026-08-11

### English

- Separated the document-end action area from real blank rows so terminal highlighting, insertion, and dragging stay accurate.
- Fixed insertion and drop behavior at folded document endings, including keeping the final action visible and expanding folded content atomically.
- Recovered the intended caret position when clicking text that becomes visible after expanding folded content.

### 简体中文

- 将文档末尾操作区与真实空行分离，使末尾高亮、插入和拖动命中保持准确。
- 修复折叠文档末尾的插入与拖放行为，包括保持末尾操作入口可见并原子展开折叠内容。
- 修复点击刚展开的折叠内容时光标可能被 WebView 覆盖的问题。

## v1.3.2 — 2026-08-11

### English

- Kept fold controls out of drag-preview text and made the preview count show only the additional rows moving with the selected row.

### 简体中文

- 避免折叠控件文字混入拖动预览，并将预览数量改为随当前行一起移动的额外行数。

## v1.3.1 — 2026-08-11

### English

- Fixed drag-handle hit testing when a folded final section contains the document's terminal blank line.

### 简体中文

- 修复末尾折叠章节包含文档空行时，拖动手柄命中检测异常的问题。

## v1.3.0 — 2026-08-11

### English

- Added persistent folding for heading sections and nested list branches, with hidden-row count badges and clear hover feedback.
- Preserved fold state in Markdown files without exposing internal markers in note previews.
- Refined row dragging with list-marker previews, stable section boundaries, smooth handle-area scrolling, and accurate terminal empty-row drop targets.
- Kept the viewport stable while folding, unfolding, and moving content across long notes.
- Improved Backspace behavior when joining task-list paragraphs and avoided unnecessary startup registry rewrites.

### 简体中文

- 为标题章节和多层列表分支增加可持久化的折叠功能，并显示隐藏行数徽标和明确的悬浮反馈。
- 将折叠状态保存在 Markdown 文件中，同时避免内部标记出现在便签摘要里。
- 完善行拖动体验，包括列表标记预览、稳定的章节边界、手柄区域平滑滚动和准确的末尾空行落点。
- 在折叠、展开以及长便签跨区域移动内容时保持视口稳定。
- 改进任务列表段落的退格合并行为，并避免重复写入开机启动注册表。

## v1.2.0 — 2026-08-10

### English

- Made heading rows move together with their complete sections while preserving section boundaries.
- Added explicit list drop zones for placing rows before, inside, or after list items while preserving hierarchy and list type.
- Kept the editor viewport at the drop location after moving content across long notes.
- Added a compact, opaque drag preview beside the pointer and restored source highlighting when dragged content returns to view.
- Placed the Markdown storage path on its own row with the action buttons below it.

### 简体中文

- 拖动标题行时会连同完整章节一起移动，并保持章节边界正确。
- 为列表增加明确的前方、内部和后方落点，同时保持层级关系与列表类型。
- 在长便签中跨区域移动内容后，编辑器视口会停留在松手位置。
- 增加位于指针旁的不透明简洁拖动预览，并在拖动内容重新进入视口时恢复来源高亮。
- Markdown 保存路径改为独占一行，操作按钮排列在下一行。

## v1.1.3 — 2026-08-09

### English

- Added clear progress feedback while downloading GitHub updates, including a notification, continuous icon animation, a disabled update button, and temporary update-dot hiding.

### 简体中文

- 为 GitHub 更新下载过程增加明确的进行中反馈，包括轻通知、持续旋转的更新图标、禁用更新按钮和临时隐藏更新红点。

## v1.1.2 — 2026-08-09

### English

- Made GitHub update checks use the static Velopack release manifest, avoiding GitHub API rate limits.
- Added distinct messages for update-check failures and download or installation failures.
- Added an undoable row-delete target when dragging a row by its handle, with precise release hit testing and preserved editor scroll position.
- Made undo and redo shortcuts work across the note window while preserving the behavior of other text inputs.

### 简体中文

- 将 GitHub 更新检查改为读取 Velopack 静态发布清单，避免 GitHub API 限流。
- 区分更新检查失败与下载或安装失败的提示。
- 增加通过行手柄拖动删除的可撤销目标，精确判断松开位置并保持编辑器滚动位置。
- 让撤销和重做快捷键在便签窗口内统一生效，同时保留其他文本输入框自身的快捷键行为。

## v1.1.1 — 2026-08-02

### English

- Fixed window-size persistence so the restored size matches the previous session.
- Standardized the language selector typography without changing its compact layout.
- Renamed the archive subfolder to `Archive` and automatically migrated the legacy `归档` folder without losing existing notes.

### 简体中文

- 修复窗口尺寸保持，使重启后的尺寸与上次使用时一致。
- 统一语言选择器的字体样式，同时保持紧凑布局不变。
- 将归档子目录改为 `Archive`，并自动迁移旧的 `归档` 文件夹，不丢失已有记录。

## v1.1.0 — 2026-08-02

> This prerelease is unsigned. Windows may display an unknown-publisher or SmartScreen warning. Do not treat it as the final stable package.

### English

- Added a complete English interface and made English the default language.
- Added a custom language selector in Settings for switching between English and Simplified Chinese.
- Updated the English page titles to `Bitty-Note`, `Settings`, and `Archive` while preserving the embedded title-font style.
- Changed the default notes folder to `Documents/Bitty-Note` for new users.
- Added daily update checks, manual update controls, update indicators, and Velopack-based GitHub updates.
- Added a direct GitHub project button in Settings.
- Unified lightweight notifications at the center of the title bar.
- Improved initial window sizing and window-size persistence across restarts.
- Added English-first and Simplified Chinese README pages with language-specific hero images.
- Added the MIT License, privacy policy, code-signing policy, third-party notices, and a traceable Windows build workflow.

### 简体中文

- 新增完整英文界面，并将英文设为默认语言。
- 在设置中增加自绘语言选择器，可切换英文和简体中文。
- 英文页面标题改为 `Bitty-Note`、`Settings` 和 `Archive`，并继续使用嵌入的标题字体风格。
- 新用户的默认记录目录改为 `Documents/Bitty-Note`。
- 增加每日更新检查、手动检查更新、更新红点以及基于 Velopack 的 GitHub 更新。
- 在设置中增加直接打开项目主页的 GitHub 按钮。
- 将轻通知统一到标题栏正中间。
- 改进首次启动窗口尺寸以及重启后的尺寸保持。
- README 改为英文主页和手动切换的中文版，两种语言分别使用对应首图。
- 增加 MIT 协议、隐私政策、代码签名政策、第三方许可声明和可追溯的 Windows 自动构建流程。
