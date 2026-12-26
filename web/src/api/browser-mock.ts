import { version } from "../../../package.json";
import { t } from "../i18n";
import type { DesktopApi } from "../api";
import type { AppLanguage, LanguagePreference, OpenedNote, TextHighlightColor } from "../types";

const TEXT_HIGHLIGHT_MARKUP = /==(?:\{(?:red|yellow|blue|green)\}|(?!\{))(.*?)==/g;
const MARKDOWN_MARKERS = /^(?:#{1,6}\s+|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)|(?:\*\*|~~|(?<!\*)\*(?!\*)|(?<!\w)_{1,2}(?!\s)|(?<!\s)_{1,2}(?!\w))/g;

function plainPreview(text: string): string {
  const previewLines: string[] = [];
  for (const rawLine of text.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split(/\r?\n/)) {
    const line = rawLine.trim()
      .replace(TEXT_HIGHLIGHT_MARKUP, "$1")
      .replace(MARKDOWN_MARKERS, "")
      .trim();
    if (/^[-+*]$/.test(line)) continue;
    if (line) previewLines.push(line);
    if (previewLines.length === 3) break;
  }
  const preview = previewLines.join(" ");
  return preview.length <= 120 ? preview : `${preview.slice(0, 119)}…`;
}

export function browserMock(): DesktopApi {
  const searchParams = new URLSearchParams(window.location.search);
  const notePreviewEnabled = import.meta.env.DEV && searchParams.get("preview") === "note";
  const homePreviewEnabled = import.meta.env.DEV && searchParams.get("preview") === "home";
  let notes: OpenedNote[] = homePreviewEnabled
    ? [
      {
        name: "今天要做.md",
        content: "整理一下今天最重要的三件事。",
        revision: "preview-home-1",
        has_bom: false,
        newline: "\n",
        background: "sand",
      },
      {
        name: "设计想法.md",
        content: "便签正文保持清爽，只用底边表达颜色。",
        revision: "preview-home-2",
        has_bom: false,
        newline: "\n",
        background: "sky",
      },
      {
        name: "稍后阅读.md",
        content: "把零散的资料集中到这里。",
        revision: "preview-home-3",
        has_bom: false,
        newline: "\n",
        background: "rose",
      },
      {
        name: "默认便签.md",
        content: "这是没有设置背景颜色时的卡片效果。",
        revision: "preview-home-4",
        has_bom: false,
        newline: "\n",
        background: "default",
      },
      {
        name: "会议记录.md",
        content: "整理讨论结论和后续事项。",
        revision: "preview-home-5",
        has_bom: false,
        newline: "\n",
        background: "default",
      },
      {
        name: "购物清单.md",
        content: "记下周末需要采购的物品。",
        revision: "preview-home-6",
        has_bom: false,
        newline: "\n",
        background: "default",
      },
      {
        name: "灵感碎片.md",
        content: "随手收集还没有整理的想法。",
        revision: "preview-home-7",
        has_bom: false,
        newline: "\n",
        background: "default",
      },
      {
        name: "本周计划.md",
        content: "集中处理本周准备推进的事情。",
        revision: "preview-home-8",
        has_bom: false,
        newline: "\n",
        background: "default",
      },
    ]
    : notePreviewEnabled
      ? [
        {
          name: "便签详情预览.md",
          content: "# 便签详情\n\n这是用于调整界面的本地预览便签。\n\n- 可以修改背景颜色\n- 可以展开右上角菜单\n- 可以测试标题重命名状态",
          revision: "preview-note",
          has_bom: false,
          newline: "\n",
          background: "sand",
        },
        {
          name: "本周计划.md",
          content: "集中处理本周准备推进的事情。",
          revision: "preview-note-2",
          has_bom: false,
          newline: "\n",
          background: "mint",
        },
        {
          name: "项目发布检查清单.md",
          content: "整理发布前需要确认的构建、文档和版本信息。",
          revision: "preview-note-3",
          has_bom: false,
          newline: "\n",
          background: "sky",
        },
        {
          name: "会议记录.md",
          content: "记录今天讨论的结论与后续行动。",
          revision: "preview-note-4",
          has_bom: false,
          newline: "\n",
          background: "default",
        },
        {
          name: "突然想到的产品改进方向.md",
          content: "先记下来，之后再整理成完整方案。",
          revision: "preview-note-5",
          has_bom: false,
          newline: "\n",
          background: "lavender",
        },
        {
          name: "购物清单.md",
          content: "周末需要采购的物品。",
          revision: "preview-note-6",
          has_bom: false,
          newline: "\n",
          background: "default",
        },
      ]
      : [];
  let archivedNotes: OpenedNote[] = [];
  let demoUpdateAvailable = false;
  const updateDemoEnabled = import.meta.env.DEV && (
    import.meta.env.VITE_UPDATE_DEMO === "1"
    || searchParams.get("update-demo") === "1"
  );
  const demoDelay = (milliseconds: number) => new Promise<void>((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
  let saveDir = "Browser preview (no files are written)";
  let autostart = false;
  let autoUpdate = true;
  let alwaysOnTop = false;
  let language: LanguagePreference = notePreviewEnabled || homePreviewEnabled ? "zh-CN" : "system";
  const resolvedLanguage = (): AppLanguage => language === "system"
    ? (/^zh(?:-|$)/i.test(navigator.language) ? "zh-CN" : "en")
    : language;
  let textHighlightColor: TextHighlightColor = "red";
  let pinnedNotes: string[] = notePreviewEnabled ? ["本周计划.md"] : [];
  const revision = () => `${Date.now()}-${Math.random()}`;
  const summary = (items: OpenedNote[]) =>
    items.map((note, index) => ({
      name: note.name,
      preview: plainPreview(note.content),
      modified_ms: Date.now() - index,
      pinned: pinnedNotes.some((item) => item.toLocaleLowerCase() === note.name.toLocaleLowerCase()),
      background: note.background ?? "default",
    }));
  const uniqueName = (requested: string) => {
    const base = (requested.trim() || new Date().toISOString().slice(0, 10)).replace(/\.md$/i, "");
    let name = `${base}.md`;
    let index = 2;
    while (notes.some((note) => note.name.toLowerCase() === name.toLowerCase())) {
      name = `${base} (${index}).md`;
      index += 1;
    }
    return name;
  };
  const get = (items: OpenedNote[], name: string): OpenedNote => {
    const note = items.find((item) => item.name === name);
    if (!note) throw new Error(t("missingTitle"));
    return { ...note };
  };
  const makeCopy = (note: OpenedNote, name: string) => {
    const copy = { ...note, name: uniqueName(name), revision: revision() };
    notes.unshift(copy);
    return { ...copy };
  };
  const ordered = () => {
    const rank = (note: OpenedNote) => {
      const index = pinnedNotes.indexOf(note.name);
      return index < 0 ? pinnedNotes.length : index;
    };
    return summary([...notes].sort((a, b) => rank(a) - rank(b)));
  };
  const api: DesktopApi = {
    bootstrap: async () => ({
      config: {
        save_dir: saveDir,
        language: resolvedLanguage(),
        language_preference: language,
        autostart,
        always_on_top: alwaysOnTop,
        window_x: null,
        window_y: null,
        window_width: 350,
        window_height: 530,
        note_window_sizes: {},
        pinned_notes: [...pinnedNotes],
        editor_font: "DengXian",
        editor_font_size: 14,
        heading_divider: true,
        editor_highlight_color: "#456FC4",
        text_highlight_color: textHighlightColor,
        auto_update: autoUpdate,
        last_update_check_ms: null,
        available_version: null,
        downloaded_update_version: null,
        pending_update_version: null,
        automatic_update_error_version: null,
      },
      notes: ordered(),
      system_fonts: ["Microsoft YaHei", "DengXian", "SimSun", "KaiTi"],
      app_version: version,
      update_state: updateDemoEnabled
        ? { status: "idle", available_version: null, auto_update: autoUpdate }
        : { status: "unsupported", available_version: null, auto_update: false },
      update_result: null,
      window_role: notePreviewEnabled ? "note" : "main",
      initial_note: notePreviewEnabled ? notes[0]?.name ?? null : null,
    }),
    windowReady: async () => {},
    windowFailed: async () => false,
    listNotes: async () => ordered(),
    listQuickNotes: async (current) => ordered().filter((item) => item.name !== current).slice(0, 5),
    switchNote: async (_, target) => get(notes, target),
    saveAsNote: async (current, name) => makeCopy(get(notes, current), name),
    saveDraftCopy: async (note, name, content) => makeCopy({ ...note, content }, name),
    openArchivedNote: async (name) => get(archivedNotes, name),
    legacyArchiveCount: async () => 0,
    importLegacyArchive: async () => {},
    setAppearance: async () => {},
    setReadingPosition: async () => {},
    getUpdateState: async () => api.checkUpdate(),
    movePinnedNote: async (name, direction) => {
      const index = pinnedNotes.indexOf(name);
      if (index >= 0 && pinnedNotes[index + direction]) {
        pinnedNotes.splice(index, 1);
        pinnedNotes.splice(index + direction, 0, name);
      }
      return [...pinnedNotes];
    },
    previewMigration: async () => ({
      plan_id: "demo", note_count: notes.length, archive_count: archivedNotes.length, renamed_files: [],
    }),
    listArchivedNotes: async () => summary(archivedNotes),
    createNote: async (requested) => {
      const note: OpenedNote = {
        name: uniqueName(requested),
        content: "",
        revision: revision(),
        has_bom: false,
        newline: "\n",
        background: "default",
      };
      notes.unshift(note);
      return { ...note };
    },
    duplicateNote: async (name, requested) => makeCopy(get(notes, name), requested),
    renameNote: async (name, requested) => {
      const note = notes.find((item) => item.name === name);
      if (!note) throw new Error(t("missingTitle"));
      const stem = (requested.trim() || new Date().toISOString().slice(0, 10))
        .replace(/\.md$/i, "");
      const renamedName = `${stem}.md`;
      if (notes.some((item) => (
        item !== note && item.name.toLocaleLowerCase() === renamedName.toLocaleLowerCase()
      ))) {
        throw new Error(t("noteNameExists", { name: renamedName }));
      }
      note.name = renamedName;
      pinnedNotes = pinnedNotes.map((item) => (
        item.toLocaleLowerCase() === name.toLocaleLowerCase() ? renamedName : item
      ));
      return { ...note };
    },
    acquireNote: async () => true,
    openNoteWindow: async () => "opened",
    showMainWindow: async () => {},
    openAgentInstructions: async () => {},
    installAgentSkill: async () => "installed",
    changedNote: async () => null,
    openNoteInEditor: async () => {},
    requestNoteRename: async () => "available",
    openNote: async (name) => {
      const note = notes.find((item) => item.name === name);
      if (!note) throw Object.assign(new Error(t("missingTitle")), { name: "NoteNotFoundError" });
      return { ...note };
    },
    saveNote: async (note, content) => {
      const stored = notes.find((item) => item.name === note.name);
      if (!stored) return { status: "missing", revision: null, external_content: null, has_bom: false, newline: "\n" };
      if (stored.revision !== note.revision) return {
        status: "conflict", revision: stored.revision, external_content: stored.content,
        has_bom: stored.has_bom, newline: stored.newline, external_background: stored.background,
      };
      stored.content = content;
      stored.background = note.background ?? "default";
      stored.revision = revision();
      return { status: "saved", revision: stored.revision, external_content: null, has_bom: false, newline: "\n" };
    },
    recreateNote: async (note, content) => {
      const recreated = { ...note, content, revision: revision() };
      notes.unshift(recreated);
      return { ...recreated };
    },
    archiveNote: async (name) => {
      const note = notes.find((item) => item.name === name);
      if (!note) throw new Error(t("missingTitle"));
      notes = notes.filter((item) => item.name !== name);
      pinnedNotes = pinnedNotes.filter((item) => item.toLocaleLowerCase() !== name.toLocaleLowerCase());
      let archivedName = note.name;
      let index = 2;
      while (archivedNotes.some((item) => item.name.toLowerCase() === archivedName.toLowerCase())) {
        archivedName = `${note.name.replace(/\.md$/i, "")} (${index}).md`;
        index += 1;
      }
      archivedNotes.unshift({ ...note, name: archivedName });
      return archivedName;
    },
    moveNoteToTrash: async (name) => {
      if (!notes.some((item) => item.name === name)) {
        throw new Error(t("missingTitle"));
      }
      notes = notes.filter((item) => item.name !== name);
      pinnedNotes = pinnedNotes.filter((item) => item.toLocaleLowerCase() !== name.toLocaleLowerCase());
    },
    setNotePinned: async (name, pinned) => {
      if (!notes.some((item) => item.name === name)) {
        throw new Error(t("missingTitle"));
      }
      pinnedNotes = pinnedNotes.filter(
        (item) => item.toLocaleLowerCase() !== name.toLocaleLowerCase(),
      );
      if (pinned) pinnedNotes.unshift(name);
      return [...pinnedNotes];
    },
    restoreArchivedNote: async (name) => {
      const note = archivedNotes.find((item) => item.name === name);
      if (!note) throw new Error(t("missingTitle"));
      archivedNotes = archivedNotes.filter((item) => item.name !== name);
      const restoredName = uniqueName(note.name.replace(/\.md$/i, ""));
      notes.unshift({ ...note, name: restoredName });
      return restoredName;
    },
    deleteArchivedNote: async (name) => {
      if (!archivedNotes.some((item) => item.name === name)) {
        throw new Error(t("missingTitle"));
      }
      archivedNotes = archivedNotes.filter((item) => item.name !== name);
    },
    chooseDirectory: async () => "Browser preview/New folder",
    openDirectory: async () => {},
    migrateDirectory: async (path) => {
      saveDir = path;
      const copiedCount = notes.length + archivedNotes.length;
      return { copied_count: copiedCount, recycled_count: copiedCount, retained_files: [] };
    },
    setAutostart: async (enabled) => {
      autostart = enabled;
    },
    setAlwaysOnTop: async (enabled) => {
      alwaysOnTop = enabled;
    },
    getAlwaysOnTop: async () => alwaysOnTop,
    setEditorPreferences: async () => {},
    setHeadingDivider: async () => {},
    setEditorHighlightColor: async (color) => color.toUpperCase(),
    setTextHighlightColor: async (color) => {
      textHighlightColor = color;
      return color;
    },
    setLanguage: async (nextLanguage) => {
      language = nextLanguage;
      return resolvedLanguage();
    },
    checkUpdate: async (force = false) => {
      if (!updateDemoEnabled) return { status: "unsupported", available_version: null, auto_update: false };
      if (!force) return { status: "idle", available_version: null, auto_update: autoUpdate };
      await demoDelay(1_200);
      demoUpdateAvailable = true;
      return { status: "available", available_version: "1.2.0", auto_update: autoUpdate };
    },
    installUpdate: async () => {
      if (!updateDemoEnabled || !demoUpdateAvailable) {
        return { status: "unsupported", available_version: null, auto_update: false };
      }
      await demoDelay(1_600);
      demoUpdateAvailable = false;
      return { status: "idle", available_version: null, auto_update: autoUpdate };
    },
    setAutoUpdate: async (enabled) => {
      autoUpdate = enabled;
      return autoUpdate;
    },
    setUpdateReady: async () => {},
    openProjectHomepage: async () => {
      window.open("https://github.com/huangko555/Bitty-Note", "_blank", "noopener");
    },
    startWindowInteraction: async () => {},
    updateWindowInteraction: async () => {},
    endWindowInteraction: async () => {},
    minimizeWindow: async () => {},
    closeWindow: async () => {},
    cancelClose: async () => {},
  };
  return api;
}
