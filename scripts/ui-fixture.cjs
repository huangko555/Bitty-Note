// Offline harness for the packaged web assets. The fixture never opens user documents.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const app = path.join(root, "dist", "web");

async function launch() {
  const edge = process.env.BITTY_TEST_BROWSER || path.join(
    process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe",
  );
  return chromium.launch({
    ...(fs.existsSync(edge) ? { executablePath: edge } : {}),
    headless: true,
    args: ["--disable-background-networking", "--disable-extensions", "--no-first-run"],
  });
}

function initialize({ version, language, role, theme, focus, rows, content, background, compact, update, fontSize, title }) {
  const zh = language === "zh-CN";
  const samples = zh ? [
    ["本周计划", "# 这周想做的事\n\n- [x] 整理上周的访谈笔记\n- [ ] 周三前发出初稿\n    - 核对数据和配图\n    - 请小组同事试读\n- [ ] 周五下午回顾进度\n\n# 下班以后\n\n=={yellow}周四 19:30== 去听音乐会\n\n- 取寄存的胶卷\n- 给阳台的薄荷浇水\n", "sand"],
    ["周末出游", "坐早班火车去海边，记得带上相机。", "sky"],
    ["读书摘记", "把喜欢的段落留在这里。", "mint"],
    ["咖啡豆清单", "耶加雪菲、危地马拉、云南日晒", "peach"],
    ["下次试试", "给旧相册重新排个版", "lavender"],
    ["购物清单", "酸奶、柠檬、面粉和无盐黄油", "rose"],
  ] : [
    ["Weekly plan", "# This week\n\n- [x] Organize interview notes\n- [ ] Send the draft by Wednesday\n    - Check the figures\n    - Ask the team for feedback\n- [ ] Review progress on Friday\n\n# After work\n\nConcert on Thursday at =={yellow}7:30 pm==\n\n- Pick up the film rolls\n- Water the mint on the balcony\n", "sand"],
    ["Weekend trip", "Early train to the coast. Pack the camera.", "sky"],
    ["Reading notes", "A few paragraphs worth revisiting.", "mint"],
    ["Coffee beans", "Yirgacheffe, Guatemala, Yunnan", "peach"],
    ["Ideas to try", "Lay out the old photo album again.", "lavender"],
    ["Groceries", "Yogurt, lemons, flour and unsalted butter", "rose"],
  ];
  const notes = Array.from({ length: rows }, (_, i) => {
    const [name, text, color] = samples[i % samples.length];
    return { name: name + (i < 6 ? "" : " " + i) + ".md", content: i === 0 ? content ?? text : text,
      revision: "r" + i, pinned: i < 2, background: i === 0 ? background ?? color : color, newline: "\n", has_bom: false };
  });
  let active = notes[0];
  if (title) active.name = title + ".md";
  const archive = [];
  const calls = [];
  const summary = (note, i) => ({
    ...note, modified_ms: 2000 - i, preview: note.content.replace(/^# /gm, "").replace(/- \[[ x]\]/g, "").replace(/\s+/g, " ").trim(),
  });
  const updateState = { status: update, available_version: null, auto_update: false };
  const config = {
    language, language_preference: "system", theme, autostart: false, auto_update: false, always_on_top: false, compact_list: compact,
    editor_font: zh ? "Microsoft YaHei" : "Segoe UI", editor_font_size: fontSize,
    editor_highlight_color: "#456FC4", heading_divider: true, text_highlight_color: "red",
    save_dir: "C:\\Notes\\Bitty-Note", pinned_notes: notes.filter((n) => n.pinned).map((n) => n.name),
  };
  function byName(name) {
    const note = notes.find((item) => item.name === name);
    if (!note) throw new Error("Missing note");
    return note;
  }
  function duplicate(name, requested) {
    const result = { ...byName(name), name: requested + ".md", pinned: false };
    notes.unshift(result);
    return result;
  }
  window.fixture = { notes, archive, calls, fail: "", ready: false };
  window.pywebview = { api: new Proxy({}, { get(_, key) {
    return async (...args) => {
      calls.push([key, ...args]);
      if (key === window.fixture.fail) throw new Error("Simulated file access error");
      switch (key) {
        case "bootstrap": return { config: { ...config }, window_role: role,
          initial_note: role === "note" ? active.name : null, focus_editor: focus,
          initial_note_data: role === "note" ? { ...active } : null, system_fonts: ["Segoe UI", "Microsoft YaHei"],
          notes: role === "main" ? notes.map(summary) : [], app_version: version, update_state: updateState };
        case "window_ready": window.fixture.ready = true; break;
        case "set_always_on_top": config.always_on_top = args[0]; return { enabled: config.always_on_top };
        case "get_always_on_top": return { enabled: config.always_on_top };
        case "get_update_state": return updateState;
        case "set_language": return { language: args[0] === "system" ? language : args[0] };
        case "list_notes": return notes.map(summary);
        case "list_quick_notes": return notes.filter((n) => n !== active).slice(0, 5).map(summary);
        case "open_note": return { ...byName(args[0]) };
        case "changed_note": {
          const current = byName(args[0]);
          return current.revision === args[1] ? null : { ...current };
        }
        case "install_agent_skill": return "installed";
        case "switch_note": active = byName(args[1]); return { ...active };
        case "save_note": {
          const note = byName(args[0]);
          if (args[2] !== note.revision) return { status: "conflict", revision: note.revision, external_content: note.content };
          note.content = args[1]; note.background = args[5]; note.revision += "x";
          return { status: "saved", revision: note.revision };
        }
        case "save_as_note":
        case "save_draft_copy":
          active = duplicate(args[0], args[1]);
          if (key === "save_draft_copy") active.content = args[2];
          return { ...active };
        case "duplicate_note": return duplicate(...args);
        case "create_note": {
          const created = { name: args[0] + ".md", content: "", revision: "new", newline: "\n", has_bom: false };
          notes.unshift(created);
          return created;
        }
        case "open_note_window": return { status: "opened" };
        case "list_archived_notes": return archive.map(summary);
        case "legacy_archive_count": return 0;
        case "archive_note": {
          const note = byName(args[0]);
          notes.splice(notes.indexOf(note), 1);
          archive.unshift(note);
          return { archived_name: note.name };
        }
        case "open_archived_note": return archive.find((n) => n.name === args[0]);
        case "restore_archived_note": {
          notes.unshift(...archive.splice(archive.findIndex((n) => n.name === args[0]), 1));
          return { restored_name: args[0] };
        }
        case "choose_directory": return "C:\\Work\\Notes";
        case "preview_migration": return { plan_id: "fixture", note_count: notes.length, archive_count: 2, renamed_files: [["A.md", "A (2).md"]] };
        case "migrate_directory": return { copied_count: 8, recycled_count: 7, retained_files: ["C:\\Notes\\A.md"] };
        case "window_failed": window.fixture.failure = args[0]; break;
      }
    };
  } }) };
}

async function openFixture(browser, options = {}) {
  const {
    width = 350, height = 530, scale = 1, language = "zh-CN", role = "note", theme = "light",
    focus = false, rows = 6, content, background, compact = false, update = "store", fontSize = 14, title,
  } = options;
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: scale, offline: true, reducedMotion: "reduce",
  });
  const errors = [];
  if (options.now) await page.clock.setFixedTime(options.now);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1);
    if (url.origin !== "https://bitty.invalid" || !/^(?:index\.html|assets\/[a-zA-Z0-9_\-.]+)$/.test(file)) return route.abort();
    return route.fulfill({ path: path.join(app, file) });
  });
  await page.addInitScript(initialize, {
    version: require("../package.json").version, language, role, theme, focus, rows, content, background, compact, update, fontSize, title,
  });
  await page.goto("https://bitty.invalid/index.html");
  await page.waitForFunction(() => window.fixture.ready || window.fixture.failure, null, { timeout: 8000 });
  if (await page.evaluate(() => window.fixture.failure)) throw new Error(await page.locator("body").innerText());
  await page.evaluate(() => document.fonts.ready);
  page.setDefaultTimeout(4000);
  page.errors = errors;
  return page;
}

module.exports = { launch, openFixture, root };
