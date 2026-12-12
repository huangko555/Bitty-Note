# 小记的桌面架构

小记是一个 Windows 桌面进程。每个窗口用 pywebview 加载同一份 WebView2 界面，拥有独立的页面状态和便签编辑会话。所有窗口共用配置和文件操作的协调机制。Markdown 文件始终是便签正文的来源。

## 从哪里开始读

| 关注点 | 入口 | 负责的事情 |
| --- | --- | --- |
| 桌面生命周期 | [main.py](../backend/desktop_notes/main.py) | 单实例、主窗口、恢复子窗口、加载超时、退出和更新调度 |
| 窗口归属 | [window_coordinator.py](../backend/desktop_notes/window_coordinator.py) | 窗口登记、切换、聚焦已有窗口、通知其他窗口 |
| 跨语言调用 | [api.ts](../web/src/api.ts) 与 [bridge.py](../backend/desktop_notes/bridge.py) | 前端类型和调用适配、Python 对外方法、配置与仓库协调 |
| 页面 | [main.ts](../web/src/main.ts)、[pages](../web/src/pages)、[components](../web/src/components) | 装配事件与依赖、主页与归档、设置、便签动作、弹窗和标题栏 |
| 编辑器 | [editor](../web/src/editor) | ProseMirror、Markdown 转换、折叠、列表、快捷键和拖动 |
| 保存会话 | [note-session.ts](../web/src/note-session.ts) | 原文、编辑器基线、待保存变更、冲突和失败后的继续编辑 |
| 文件 | [repository.py](../backend/desktop_notes/repository.py)、[note_document.py](../backend/desktop_notes/note_document.py) | 文件名、编码、文件头、版本检查、写入、归档和回收 |
| 恢复与迁移 | [config.py](../backend/desktop_notes/config.py)、[storage.py](../backend/desktop_notes/storage.py) | 配置备份、目录迁移和重名映射 |

## 窗口如何切换

- 启动先建立隐藏的主页。前端完成初始化后通知后端，再根据上次会话显示主页或恢复便签窗口。主窗口和便签窗口都有启动失败处理。
- 从便签「另存为新便签」时，先等待当前草稿保存成功。后端再次核对文件版本，排他创建副本并更新窗口归属。前端换入新会话，保留原生窗口和置顶属性。复制失败时，原会话仍然可用。
- 「快速打开」的名称复用当前窗口，右侧箭头请求独立窗口。目标已打开时，协调器聚焦已有窗口。其他窗口仍占用的名称不能被新建或重命名操作抢走。
- 语言、主题、字体和列表密度等配置由协调器分发到其他窗口。语言偏好默认为 `system`，启动和切换时按 Windows 显示语言解析为 `zh-CN` 或 `en`。手动选择的语言优先。单张便签的背景写在文件里。主页的置顶排序与原生窗口的始终置顶分开管理。

## 编辑和写盘

1. 打开文件时记录原始内容、文件头、编码、换行方式和完整文件的修订值。编辑器维护独立的转换基线。修改背景色无需重新生成正文。
2. 内容编辑触发 400 毫秒防抖，持续输入时最多等待约 2.5 秒就发起一次保存。失焦、切换和关闭也会请求保存。耗时的 Markdown 序列化尽量推迟到需要正文时。
3. 后端比较磁盘版本，把新数据写入同目录临时文件并刷新，再次检查目标后替换。新建文件采用排他操作。进程内通过共享锁协调写入。外部程序不受此锁约束，最后核对与系统替换之间仍有极短的竞争窗口。
4. 遇到外部修改，由用户选择读回磁盘、保留两份或确认覆盖。覆盖授权仅针对刚看到的版本。保存失败时复制内容不会清除未保存状态。
5. 配置保存在本地应用数据目录，读取异常时可以从备份恢复。文件位置见[隐私政策](../PRIVACY.md)。

## 目录迁移

先生成计划并展示文件数量与改名结果。确认时重新检查计划，复制和校验受管理的文件，更新路径、置顶顺序和阅读位置，最后处理旧文件。遇到错误时只回滚仍与本次写入内容一致的文件，保留并报告并发改动。迁移不递归接管用户的其他目录。

## 边界和扩展

- 新增界面文案时同步更新 [i18n.ts](../web/src/i18n.ts) 两种语言。样式从 [styles.css](../web/src/styles.css) 按层导入，主题变量与布局规则分开。
- 新增桥接方法时对齐后端导出、前端类型、调用适配和开发模拟接口。开发用的 [browser-mock.ts](../web/src/api/browser-mock.ts) 仅在 Vite 开发环境加载。
- [updates.py](../backend/desktop_notes/updates.py) 统一负责自动检查间隔和安全安装条件。前端只展示状态与发起手动操作。Microsoft Store 包走商店更新。

[选择与视口设计记录](./adr/0001-selection-viewport-intent.md) · [列表拖动调研](./research/list-drag-hierarchy.md) · [验证方法](./testing.md)
