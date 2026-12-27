// Run against a local build with Playwright and Edge. No web server, user profile or network.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { launch, openFixture, root } = require("./ui-fixture.cjs");

const output = path.join(root, "tmp", "ui-check");
fs.mkdirSync(output, { recursive: true });
const shot = (page, key) => page.screenshot({ path: path.join(output, key + ".png"), animations: "disabled" });
const nextPaint = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function finish(page) {
  assert.deepEqual(page.errors, []);
  await page.close();
}
async function visible(page, selector) {
  const bounds = await page.locator(selector).first().boundingBox();
  const { width, height } = page.viewportSize();
  assert.ok(bounds && bounds.width > 0 && bounds.height > 0 && bounds.x >= -1 && bounds.y >= -1
    && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= height + 1,
    selector + " clipped: " + JSON.stringify(bounds));
}

async function agentNote(browser, language, theme) {
  const opts = { language, theme, width: 300, height: 380 };
  const key = language + "-guide";
  const home = await openFixture(browser, { ...opts, title: "AGENTS", role: "main", compact: true, background: "default" });
  await home.locator(".note-card").first().hover();
  await visible(home, ".agent-guide-badge svg");
  const mark = home.locator(".agent-guide-badge");
  const hint = await mark.getAttribute("title");
  assert.ok(hint.includes(language === "zh-CN" ? "待办按项目分组" : "Group tasks by project"));
  assert.equal(await mark.textContent(), "");
  await mark.hover();
  assert.ok(await mark.evaluate(el => el.matches(":hover")));
  assert.ok(await home.locator(".note-open strong").first().evaluate(el => el.scrollWidth <= el.clientWidth));
  await shot(home, key + "-home");
  await home.locator(".more-button").first().click();
  await shot(home, key + "-actions");
  await home.click('.note-context-menu [data-action="copy"]');
  await visible(home, "#dialog-copy-open");
  await shot(home, key + "-copy");
  await finish(home);
  const page = await openFixture(browser, opts);
  await page.evaluate(() => { window.fixture.notes[2].name = "AGENTS.md"; });
  await page.mouse.move(120, 18);
  await page.click("#note-menu-button");
  await page.waitForSelector(".agent-guide-badge");
  await visible(page, ".agent-guide-badge svg");
  assert.equal(await page.locator(".agent-guide-badge").getAttribute("title"), hint);
  await shot(page, key + "-menu");
  await finish(page);
}

async function layout(browser, language, width, height, theme) {
  const opts = { language, width, height, theme, fontSize: width === 300 ? 22 : 14 };
  const key = [language, width, theme].join("-");
  const page = await openFixture(browser, opts);
  await page.mouse.move(120, 18);
  await page.click('[data-action="note-menu"]');
  await page.waitForSelector(".quick-note-row");
  assert.deepEqual(await page.locator(".note-window-menu-actions > button").evaluateAll(
    (buttons) => buttons.map((button) => button.dataset.action)), ["rename", "save-as", "copy-path"]);
  assert.equal((await page.locator(".note-window-menu").boundingBox()).x, 8);
  for (const selector of [".title-bar", ".window-title", ".window-title-text", ".title-bar button"]) {
    const cursors = await page.locator(selector).evaluateAll(nodes => nodes.map(el => getComputedStyle(el).cursor));
    assert.ok(cursors.length && cursors.every(c => c === (selector.endsWith("button") ? "pointer" : "default")),
      selector + " cursor was " + cursors.join(","));
  }
  assert.equal(await page.locator('.note-background-option[aria-checked="true"]').getAttribute("title"),
    language === "zh-CN" ? "暖沙" : "Sand");
  const list = page.locator(".note-window-menu-note-list");
  assert.ok(await list.evaluate(el => el.clientHeight >= el.scrollHeight), "five quick notes should fit");
  const first = list.locator(".quick-note-row").first();
  const separate = first.locator(".quick-note-separate");
  assert.equal(await separate.evaluate(el => getComputedStyle(el).opacity), "0");
  await first.hover();
  assert.equal(await separate.evaluate(el => getComputedStyle(el).opacity), "1");
  await page.mouse.move(120, 18);
  await visible(page, '#window-close-button');
  for (const selector of ['[data-action="save-as"]', '[data-action="show-note-list"]', ".quick-note-row"]) {
    await visible(page, selector);
  }
  await shot(page, key + "-menu");
  const rules = await page.locator('.note-window-menu [role="separator"]').evaluateAll(nodes =>
    nodes.map(el => {
      const { left, right, height } = el.getBoundingClientRect();
      return { left, right, height };
    }));
  assert.equal(rules.length, 2);
  assert.deepEqual(rules[1], rules[0]);
  const hoveredRow = async (selector) => {
    const row = page.locator(selector);
    await row.hover();
    return row.evaluate(el => {
      const { left, right, height } = el.getBoundingClientRect();
      const { backgroundColor, borderRadius, borderTopWidth } = getComputedStyle(el);
      return { left, right, height, backgroundColor, borderRadius, borderTopWidth };
    });
  };
  const rename = await hoveredRow('[data-action="rename"]');
  assert.deepEqual(await hoveredRow('[data-action="show-note-list"]'), rename);
  await page.click('[data-action="save-as"]');
  await visible(page, '.create-panel [data-action="confirm"]');
  await shot(page, key + "-save");
  await page.keyboard.press("Escape");
  await page.click(".ProseMirror h1");
  await page.waitForSelector(".format-toolbar.visible");
  await visible(page, ".format-toolbar button:visible");
  const finalButton = await page.locator(".format-toolbar button:visible").last().boundingBox();
  assert.ok(finalButton && finalButton.x + finalButton.width <= width + 1, "Toolbar exceeds window width");
  await shot(page, key + "-editor");
  await finish(page);
  const home = await openFixture(browser, { ...opts, role: "main" });
  await shot(home, key + "-home");
  await home.click('[data-action="settings"]');
  await visible(home, '[data-action="agent-setup"]');
  await shot(home, key + "-settings");
  assert.equal(await home.locator("#language-select").inputValue(), "system");
  assert.equal(await home.locator("#keep-history, .history-setting").count(), 0);
  const opposite = language === "zh-CN" ? "en" : "zh-CN";
  for (const [choice, expected] of [[opposite, opposite], ["system", language]]) {
    await home.selectOption("#language-select", choice);
    await home.waitForFunction(lang => document.documentElement.lang === lang, expected);
    assert.equal(await home.locator("#language-select").inputValue(), choice);
    assert.equal(await home.locator('label[for="compact-list"]').textContent(),
      expected === "zh-CN" ? "主页列表紧凑显示" : "Compact Home list");
  }
  await home.click('[data-action="agent-setup"]');
  await visible(home, '[data-action="agent-instructions"]');
  await visible(home, '[data-action="agent-install"]');
  await visible(home, '[data-action="skill-prompt"]');
  await shot(home, key + "-agent");
  await home.click('[data-action="agent-install"]');
  await home.waitForFunction(() => document.querySelector("[data-agent-status]").textContent.includes("$bitty-note"));
  await home.click('[data-action="skill-prompt"]');
  await visible(home, ".modal-actions .primary");
  assert.equal(await home.locator(".modal-panel").evaluate((el) => el.scrollHeight <= el.clientHeight + 1), true);
  await shot(home, key + "-skill");
  await home.keyboard.press("Escape");
  await home.click('[data-action="browse"]');
  await home.waitForSelector(".modal-panel");
  assert.equal(await home.evaluate(() => window.fixture.calls.filter(([key]) => key === "migrate_directory").length), 0);
  await home.click(".modal-actions .primary");
  await home.waitForFunction(() => document.querySelector(".modal-panel")?.textContent.includes("C:\\Notes\\A.md"));
  await finish(home);
  console.log("Layout", key, "OK");
}

// Use an isolated transfer so these tests never touch the system clipboard.
function transferSelection(page, action = "copy") {
  return page.locator(".ProseMirror").evaluate((el, type) => {
    const transfer = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent(type, { clipboardData: transfer, bubbles: true, cancelable: true }));
    return transfer.getData("text/plain");
  }, action);
}

async function selectByRowHandle(browser) {
  const section = "# 想法\n\n- 父项\n    - 子项\n        - 孙项\n- 同级\n";
  const page = await openFixture(browser, {
    content: "普通段落\n\n" + section + "\n# 下一节\n\n末尾\n",
  });
  const select = async (row, expected) => {
    await row.hover();
    await page.locator(".block-drag-handle").click();
    await nextPaint(page);
    assert.ok(await page.locator(".ProseMirror").evaluate(el => el === document.activeElement));
    assert.ok(await page.isVisible(".format-toolbar.visible"));
    assert.equal(await transferSelection(page), expected);
  };
  await select(page.locator(".ProseMirror > p").first(), "普通段落\n");
  const items = page.locator(".ProseMirror li p");
  const toggles = page.locator("li .fold-toggle");
  const badgeColors = (row) => row.locator(".fold-toggle-count").evaluate(el => {
    const style = getComputedStyle(el);
    return [style.color, style.backgroundColor];
  });
  const checkBadge = async (row, originalColors) => {
    const badge = row.locator(".fold-toggle-count");
    assert.ok(await badge.isVisible());
    assert.deepEqual(await badgeColors(row), originalColors);
    assert.ok(await badge.evaluate(el => getComputedStyle(el.closest(".fold-toggle"), "::before").backgroundColor
      === getComputedStyle(el.closest("h1, p"), "::selection").backgroundColor));
  };
  await toggles.nth(1).click();
  await toggles.first().click();
  const parentColors = await badgeColors(items.first());
  await select(items.first(), "- 父项\n    - 子项\n        - 孙项\n");
  assert.equal(await page.locator("li .fold-toggle.is-collapsed").count(), 2);
  await checkBadge(items.first(), parentColors);
  assert.ok(await items.nth(1).isHidden());
  await toggles.first().click();
  const childColors = await badgeColors(items.nth(1));
  await select(items.nth(1), "- 子项\n    - 孙项\n");
  await checkBadge(items.nth(1), childColors);
  assert.ok(await items.nth(2).isHidden());
  await toggles.first().click();
  await page.locator("h1 .fold-toggle").first().click();
  const heading = page.locator(".ProseMirror h1").first();
  const headingColors = await badgeColors(heading);
  await select(heading, section);
  await checkBadge(heading, headingColors);
  assert.ok(await items.first().isHidden());
  assert.equal(await page.locator(".fold-toggle.is-collapsed").count(), 3);
  await page.keyboard.press("Backspace");
  assert.equal(await items.count(), 0);
  assert.ok(await page.getByText("下一节", { exact: true }).isVisible());
  await page.keyboard.press("Control+z");
  assert.equal(await page.locator(".fold-toggle.is-collapsed").count(), 3);
  assert.equal(await transferSelection(page), section);
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => document.getSelection()?.isCollapsed
    && !document.querySelector(".fold-selected"));
  assert.equal(await page.locator(".fold-selected").count(), 0);
  assert.ok(await items.first().isHidden());
  await finish(page);
  console.log("Folded row selection, count highlight, nested Markdown copy and undo OK");
}

async function replaceSelectionWithPinyin(browser) {
  async function typePinyin(page, first, expected) {
    const session = await page.context().newCDPSession(page);
    for (const text of ["x", "xi", "xin"]) {
      await session.send("Input.imeSetComposition", {
        text, selectionStart: text.length, selectionEnd: text.length,
      });
      await nextPaint(page);
      assert.equal(await first.evaluate(el => el.lastChild.textContent), text);
    }
    await session.send("Input.insertText", { text: "新" });
    await page.waitForFunction(() => window.fixture.notes[0].content.includes("新"));
    assert.equal(await page.evaluate(() => window.fixture.notes[0].content), expected);
    await page.keyboard.press("Control+z");
    await nextPaint(page);
  }
  const cases = [
    ["- [ ] 父项\n    - 子项\n- [ ] 末尾\n", "- [ ] 新\n- [ ] 末尾\n", "li p"],
    ["- 父项\n    - 子项\n- 末尾\n", "- 新\n- 末尾\n", "li p"],
    ["# 计划\n\n正文\n\n- 子项\n\n# 下节\n\n末尾\n", "# 新\n\n# 下节\n\n末尾\n", "h1"],
  ];
  for (const [content, expected, selector] of cases) {
    for (const folded of [true, false]) {
      const page = await openFixture(browser, { content });
      const editor = page.locator(".ProseMirror");
      const first = editor.locator(selector).first();
      if (folded) {
        await editor.locator(".fold-toggle").first().click();
        await first.hover();
        await page.locator(".block-drag-handle").click();
      } else {
        const point = (el, end) => {
          const range = document.createRange();
          range.selectNodeContents(el.lastChild);
          const r = range.getBoundingClientRect();
          return [end ? r.right - 1 : r.left + 1, r.top + r.height / 2];
        };
        const last = editor.getByText("子项", { exact: true });
        await page.mouse.move(...await last.evaluate(point, true));
        await page.mouse.down();
        await page.mouse.move(...await first.evaluate(point, false), { steps: 20 });
        await page.mouse.up();
      }
      await nextPaint(page);
      const copied = await transferSelection(page);
      assert.ok(copied.includes("子项") && !copied.includes("末尾"));
      await typePinyin(page, first, expected);
      assert.equal(await transferSelection(page), copied);
      assert.equal(await editor.locator(".fold-toggle.is-collapsed").count(), Number(folded));
      await finish(page);
    }
  }
  const page = await openFixture(browser, { content: cases[0][0] });
  const first = page.locator(".ProseMirror li p").first();
  await first.click();
  await page.keyboard.press("Control+a");
  await nextPaint(page);
  assert.equal(await transferSelection(page), cases[0][0]);
  await typePinyin(page, first, "- [ ] 新\n");
  assert.equal(await transferSelection(page), cases[0][0]);
  await finish(page);
  console.log("Pinyin replacement and single undo for folded rows, mouse ranges and select all OK");
}

function dateAppearance(nodes) {
  return nodes.map(node => {
    const { color, backgroundColor, outline, borderRadius } = getComputedStyle(node);
    return { color, backgroundColor, outline, borderRadius };
  });
}

async function dragSelectDates(browser) {
  for (const [prefix, dates, theme] of [
    ["", "@2026-12-13", "light"],
    ["- [ ] ", "@2026-12-13 @2026-12-14", "dark"],
    ["# ", "@2026-12-13", "light"],
  ]) {
    const page = await openFixture(browser, {
      content: prefix + "请核对资料 " + dates + "\n", theme, width: 440, fontSize: 18,
      now: new Date(2026, 11, 12, 9),
    });
    const chips = page.locator(".ProseMirror time");
    const appearance = await chips.evaluateAll(dateAppearance);
    const left = await chips.first().evaluate(chip => {
      const range = document.createRange();
      range.setStart(chip.previousSibling, 1);
      range.collapse(true);
      return range.getBoundingClientRect().left;
    });
    const box = await chips.last().boundingBox();
    const right = box.x + box.width + 20, y = box.y + box.height / 2;
    for (const [start, end] of [[right, left], [left, right]]) {
      await page.mouse.move(start, y);
      await page.mouse.down();
      // Cross the chip gradually. A single jump skips Chromium's intermediate selection changes.
      await page.mouse.move(end, y, { steps: 24 });
      await page.mouse.up();
      await nextPaint(page);
      const copied = await transferSelection(page);
      assert.equal(copied.trimEnd(), prefix + "核对资料 " + dates);
      assert.equal(await page.locator(".date-picker").isVisible(), false);
      assert.deepEqual(await chips.evaluateAll(dateAppearance), appearance, "selection must preserve the chip");
      assert.ok(await chips.evaluateAll(nodes => nodes.every(chip => {
        const backdrop = getComputedStyle(chip, "::before");
        const selection = getComputedStyle(chip.closest("p, h1"), "::selection");
        return backdrop.content !== "none" && backdrop.backgroundColor === selection.backgroundColor
          && Number(backdrop.zIndex) < 0;
      })), "the text selection should extend behind each date");
      if (start === right) {
        await shot(page, theme + "-date-selection" + (prefix === "# " ? "-heading" : ""));
        await page.keyboard.press("ArrowRight");
        await nextPaint(page);
        assert.deepEqual(await chips.evaluateAll(dateAppearance), appearance);
        assert.ok(await chips.evaluateAll(nodes => nodes.every(chip => getComputedStyle(chip, "::before").content === "none")));
      } else {
        assert.equal(await transferSelection(page, "cut"), copied);
        assert.equal(await chips.count(), 0);
        assert.equal(await page.locator(".ProseMirror p, .ProseMirror h1").textContent(), "请");
        await page.keyboard.press("Control+z");
        assert.equal(await transferSelection(page), copied);
      }
    }
    await finish(page);
  }
  console.log("Bidirectional date selection, highlighting, copy, cut and undo OK");
}

async function inlineDateInput(browser) {
  const page = await openFixture(browser, { content: "Plan", now: new Date(2026, 11, 12, 9) });
  const chips = page.locator(".ProseMirror time");
  await page.click(".ProseMirror p");
  await page.keyboard.press("End");
  await page.keyboard.type(" @2026-12-12");
  assert.equal(await chips.count(), 1, "typed date should convert immediately");
  assert.equal(await chips.first().innerText(), "今天");
  await page.keyboard.press("Backspace");
  assert.equal(await chips.count(), 0);
  await page.keyboard.press("Control+z");
  assert.equal(await chips.count(), 1, "undo should bring back the whole date");
  await page.keyboard.press("Shift+ArrowLeft");
  const copied = await transferSelection(page);
  assert.equal(copied, "@2026-12-12");
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.getSelection().isCollapsed);
  await page.keyboard.type(" next ");
  assert.equal(await chips.count(), 1);
  await page.locator(".ProseMirror").evaluate((el, text) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, copied);
  assert.equal(await chips.count(), 2);
  await page.keyboard.type(" @2026-02-29 `@2026-12-25`");
  assert.equal(await chips.count(), 2);
  await page.keyboard.type(" **@2026-12-13**");
  assert.equal(await page.locator("strong time").count(), 1);
  await page.waitForFunction(() => window.fixture.notes[0].content.endsWith("**@2026-12-13**\n"));
  assert.equal(await page.evaluate(() => window.fixture.notes[0].content),
    "Plan @2026-12-12 next @2026-12-12 @2026-02-29 `@2026-12-25` **@2026-12-13**\n");
  await finish(page);
  console.log("Date input, deletion, undo, copy and paste OK");
}

async function foldedDateCaret(browser) {
  for (const row of ["- [ ] Parent", "- Parent", "# Parent"]) {
    const content = row + " @2026-12-14\n" + (row.startsWith("#") ? "\nChild" : "    - Child") + "\n";
    const page = await openFixture(browser, { content, now: new Date(2026, 11, 12, 9) });
    const chip = page.locator(".date-chip");
    await page.locator(".fold-toggle").click();
    await page.locator(".fold-toggle.is-collapsed").waitFor();
    const box = await chip.boundingBox();
    await page.mouse.click(box.x + box.width + 4, box.y + box.height / 2);
    // Let the editor sync the native selection before typing.
    await nextPaint(page);
    await page.keyboard.type("X");
    assert.equal(await chip.evaluate(el => el.nextSibling?.textContent), "X", row + " click after date");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Home");
    await page.keyboard.press("End");
    await page.keyboard.type("Y");
    assert.equal(await chip.evaluate(el => el.nextSibling?.textContent), "Y", row + " End after date");
    await page.locator(".fold-toggle").click();
    await page.waitForFunction(() => window.fixture.notes[0].content.includes("@2026-12-14Y")
      && !window.fixture.notes[0].content.includes("bitty-folded"));
    assert.equal(await page.evaluate(() => window.fixture.notes[0].content), content.replace("@2026-12-14", "@2026-12-14Y"));
    await finish(page);
  }
  console.log("Caret after dates in folded tasks, lists and headings OK");
}

function dateColors(nodes) {
  return nodes.map(node => {
    const { color, backgroundColor } = getComputedStyle(node);
    return [color, backgroundColor];
  });
}

async function datePicker(browser, language, width, height, theme) {
  const zh = language === "zh-CN";
  const key = [language, width, theme, "dates"].join("-");
  const content = zh
    ? "# 这周要做的事\n\n- [ ] 提交报销单 @2026-12-11\n- [ ] 寄出样品 @2026-12-12\n- [ ] 确认设计稿 @2026-12-14\n- [ ] 预约体检 @2026-12-19\n- [x] 整理会议记录 @2026-12-10\n\n# 随手记\n\n下次讨论定在"
    : "# This week\n\n- [ ] Submit expenses @2026-12-11\n- [ ] Ship samples @2026-12-12\n- [ ] Review drafts @2026-12-14\n- [ ] Book a checkup @2026-12-19\n- [x] Meeting notes @2026-12-10\n\n# Notes\n\nNext meeting ";
  const page = await openFixture(browser, {
    language, width, height, theme, content, now: new Date(2026, 11, 12, 9),
    background: theme === "dark" ? "default" : "sand",
  });
  const chips = page.locator(".date-chip");
  const add = page.locator(".format-toolbar .insert-date-button");
  const calendar = page.locator(".date-picker");
  await page.locator(".ProseMirror > p").last().click();
  await page.keyboard.press("End");
  await page.waitForSelector(".format-toolbar.visible");
  await visible(page, ".format-toolbar .insert-date-button");
  await page.mouse.move(125, 30);
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await chips.evaluateAll(nodes => nodes.map(n => n.dataset.dateState)),
    ["overdue", "today", "soon", "later", "done"]);
  assert.deepEqual(await chips.allTextContents(), zh
    ? ["过期1天", "今天", "后天", "7天后", "2天前"]
    : ["1 day overdue", "Today", "In 2 days", "In 7 days", "2 days ago"]);
  const colors = await chips.evaluateAll(dateColors);
  assert.equal(new Set(colors.map(([color]) => color)).size, 5, "date states need distinct text colors");
  assert.equal(new Set(colors.map(([, fill]) => fill)).size, 5, "date states need distinct fills");
  const today = chips.nth(1);
  assert.equal(colors[1][1], theme === "dark" ? "rgb(89, 56, 31)" : "rgb(255, 228, 198)");
  const face = await today.locator("circle").evaluate(el => getComputedStyle(el).fill);
  assert.equal(face, theme === "dark" ? "rgb(255, 175, 94)" : "rgb(211, 97, 11)");
  assert.notEqual(await today.locator("path").evaluate(el => getComputedStyle(el).stroke), face,
    "clock hands must remain visible on the solid face");
  assert.ok(await chips.evaluateAll(nodes => nodes.every(n => n.getBoundingClientRect().height > 10)));
  await shot(page, key);
  await chips.nth(2).hover();
  const hint = page.locator(".date-tooltip");
  await hint.waitFor();
  await nextPaint(page);
  await visible(page, ".date-tooltip");
  assert.equal(await hint.textContent(), zh ? "2026年12月14日 周一" : "Mon, Dec 14, 2026");
  assert.ok(await hint.evaluate(el => {
    const style = getComputedStyle(el);
    return style.fontFamily.includes("Bitty UI") && document.fonts.check('600 12px "Bitty UI"', el.textContent);
  }));
  await shot(page, key + "-hover");
  assert.ok(await hint.isVisible());
  await add.click();
  assert.equal(await hint.count(), 0);
  await visible(page, ".date-picker");
  assert.deepEqual(await calendar.locator('[data-offset="0"], [aria-current="date"]').evaluateAll(dateColors),
    [colors[1], colors[1]], "the Today shortcut and calendar day should match the Today chip");
  await shot(page, key + "-calendar");
  await calendar.locator('[data-offset="3"]').click();
  assert.equal(await chips.last().getAttribute("datetime"), "2026-12-15");
  assert.equal(await page.locator(".ProseMirror > p time").count(), 1);
  await chips.last().click();
  await calendar.locator('[data-month="1"]').click();
  await calendar.locator('[data-day="2027-01-02"]').click();
  assert.equal(await chips.last().innerText(), zh ? "21天后" : "In 21 days");
  await chips.last().hover();
  await hint.waitFor();
  assert.equal(await hint.textContent(), zh ? "2027年1月2日 周六" : "Sat, Jan 2, 2027");
  await chips.last().click();
  assert.equal(await hint.count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await calendar.isVisible(), false);
  await page.waitForFunction(() => window.fixture.notes[0].content.includes("@2027-01-02"));
  await chips.last().click();
  await calendar.locator(".date-remove").click();
  assert.equal(await chips.count(), 5);
  await page.keyboard.press("Control+z");
  assert.equal(await chips.count(), 6);
  await page.evaluate(lang => window.desktopNotesPreferences({ language: lang }), zh ? "en" : "zh-CN");
  assert.equal(await chips.nth(1).innerText(), zh ? "Today" : "今天");
  assert.equal(await add.count(), 1);
  assert.equal(await page.locator(".editor-settings-popover").count(), 1);
  await finish(page);
  console.log("Date picker", key, "OK");
}

async function moveDate(browser) {
  const page = await openFixture(browser, {
    content: "- [x] Done @2028-02-29\n- [ ] Next\n",
    width: 300, height: 380, fontSize: 22, now: new Date(2028, 1, 28, 21),
  });
  const chip = page.locator(".date-chip");
  const picker = page.locator(".date-picker");
  assert.equal(await chip.getAttribute("data-date-state"), "done");
  const row = page.locator(".task-content p").last();
  await chip.dragTo(row);
  assert.equal(await row.locator(".date-chip").count(), 1, "dragged date should change tasks");
  assert.equal(await chip.count(), 1);
  assert.equal(await chip.getAttribute("data-date-state"), "soon");
  assert.equal(await picker.isVisible(), false);
  await page.waitForFunction(() => window.fixture.notes[0].content.includes("Next @2028-02-29")
    || window.fixture.notes[0].content.includes("Next@2028-02-29"));
  await chip.click();
  const currentDay = picker.locator('[aria-current="date"]');
  assert.equal(await currentDay.getAttribute("data-day"), "2028-02-28");
  await page.clock.setFixedTime(new Date(2028, 1, 29, 1));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.equal(await chip.getAttribute("data-date-state"), "today");
  assert.equal(await currentDay.getAttribute("data-day"), "2028-02-29");
  assert.equal(await picker.locator(":focus").getAttribute("data-day"), "2028-02-29");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  assert.equal(await chip.getAttribute("datetime"), "2028-03-01");
  await chip.click();
  await picker.locator('[data-month="1"]').click();
  await picker.locator('[data-month="1"]').click();
  await picker.locator('[data-month="1"]').click();
  await picker.locator('[data-month="1"]').click();
  assert.equal(await picker.evaluate(el => el.scrollHeight <= el.clientHeight + 1), true);
  await visible(page, ".date-remove");
  await shot(page, "zh-CN-300-large-date-edit");
  await page.mouse.click(12, 55);
  assert.equal(await picker.isVisible(), false);
  assert.equal(await chip.getAttribute("datetime"), "2028-03-01");
  await finish(page);
  console.log("Date drag, task ownership, leap day, keyboard and six-week calendar OK");
}

async function datePosition(browser) {
  const page = await openFixture(browser, {
    width: 780, height: 660, content: "Top @2026-12-13\n\n" + "Line\n\n".repeat(50) + "Bottom @2026-12-14\n",
  });
  const chip = page.locator(".date-chip").first();
  const panel = page.locator(".date-picker");
  await chip.click();
  const a = await chip.boundingBox(), b = await panel.boundingBox();
  assert.ok(b.y >= a.y + a.height && b.y < a.y + a.height + 15 && Math.abs(b.x - a.x) < 15,
    "The calendar should open next to a date when there is room");
  // A Windows accessibility invoke can arrive after the window lost focus.
  // The old button must never turn a cancelled edit into a new insertion.
  const oldButton = await panel.locator('[data-offset="0"]').elementHandle();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await panel.waitFor({ state: "hidden" });
  await oldButton.evaluate(button => button.click());
  await oldButton.dispose();
  assert.deepEqual(await page.locator(".date-chip").evaluateAll(nodes => nodes.map(n => n.dateTime)),
    ["2026-12-13", "2026-12-14"]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await chip.click();
  // An accessibility action can briefly transfer and restore native focus
  // within a single interaction. It should edit the same target exactly once.
  await page.evaluate(() => {
    const day = document.querySelector('.date-picker [data-day="2026-12-16"]');
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    day.click();
  });
  assert.deepEqual(await page.locator(".date-chip").evaluateAll(nodes => nodes.map(n => n.dateTime)),
    ["2026-12-16", "2026-12-14"]);
  const host = page.locator(".editor-host");
  await host.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const before = await host.evaluate(el => el.scrollTop);
  await page.locator(".date-chip").last().click();
  await panel.locator('[data-day="2026-12-15"]').click();
  await page.waitForFunction(() => window.fixture.notes[0].content.includes("Bottom @2026-12-15"));
  assert.ok(Math.abs(await host.evaluate(el => el.scrollTop) - before) < 2, "changing a date scrolled the note");
  await finish(page);
  console.log("Calendar positioning and off-screen caret OK");
}

async function pinStates(browser, theme) {
  const page = await openFixture(browser, {
    theme, title: "A long title must not overlap the permanent pin".repeat(2),
  });
  const pin = page.locator("#window-pin-button");
  const state = async (pressed, expectedIcon) => {
    await page.waitForFunction(({ pressed, expectedIcon }) => {
      const button = document.querySelector("#window-pin-button");
      return button.getAttribute("aria-pressed") === String(pressed)
        && getComputedStyle(button.parentElement).opacity === (expectedIcon ? "1" : "0");
    }, { pressed, expectedIcon });
    const icon = await pin.evaluate(button => {
      if (getComputedStyle(button.parentElement).opacity === "0") return null;
      const visible = Array.from(button.children).filter(el => el.getClientRects().length);
      return visible.map(el => [el.className, getComputedStyle(el.querySelector("path")).fill]);
    });
    assert.deepEqual(icon, expectedIcon ? [[expectedIcon, "none"]] : null);
  };
  await page.mouse.move(170, 140);
  await state(false, null);
  await page.hover(".title-bar");
  await state(false, "pin-symbol");
  await pin.hover();
  await state(false, "pin-symbol");
  await pin.click();
  await page.mouse.move(170, 140);
  await state(true, "pin-symbol");
  assert.equal(await page.locator("#note-menu-button").evaluate(el => getComputedStyle(el).opacity), "0");
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".window-actions")).opacity === "0");
  const title = await page.locator(".window-title-text").boundingBox();
  const hitbox = await pin.boundingBox();
  assert.ok(title.x >= hitbox.x + hitbox.width);
  await page.hover(".title-bar");
  await state(true, "pin-symbol");
  assert.equal(await pin.evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
  await pin.hover();
  await state(true, "unpin-symbol");
  assert.equal(await pin.getAttribute("title"), "取消窗口置顶");
  await pin.click();
  await state(false, "pin-symbol");
  await page.mouse.move(170, 140);
  await state(false, null);
  assert.equal(await pin.getAttribute("title"), "窗口置顶");
  assert.deepEqual(await page.evaluate(() => window.fixture.calls
    .filter(([key]) => key === "set_always_on_top").map(([, enabled]) => enabled)), [true, false]);
  await finish(page);
  console.log(theme, "outline pin, unpin preview, visibility and long title OK");
}

async function noteTitleControls(browser) {
  const page = await openFixture(browser, { width: 240, height: 304, title: "窄窗口中的长标题".repeat(8) });
  await page.mouse.move(110, 160);
  await page.hover(".title-bar");
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".window-actions")).opacity === "1");
  const controls = await page.locator(".title-bar button, .window-title-text").evaluateAll(nodes =>
    nodes.map(el => {
      const { left, right } = el.getBoundingClientRect();
      return { name: el.dataset.action || "title", left, right };
    }));
  assert.deepEqual(controls.map(el => el.name), ["pin", "note-menu", "title", "minimize", "close"]);
  assert.ok(controls.every((el, i) => el.left >= (controls[i-1]?.right ?? 0) && el.right <= 240));
  assert.equal(controls[2].left + controls[2].right, 240);
  await page.locator("#window-close-button").hover();
  await shot(page, "narrow-title-close");
  await page.locator("#window-close-button").click();
  await page.waitForFunction(() => window.fixture.calls.some(([key]) => key === "close_window"));
  assert.deepEqual(await page.evaluate(() => window.fixture.calls
    .filter(([key]) => ["close_window", "minimize_window", "archive_note"].includes(key))
    .map(([key]) => key)), ["close_window"]);
  await finish(page);
}

async function checkInlineContrast(page, label) {
  const issues = await page.locator(".app-shell").evaluate(shell => {
    // Let the browser composite the translucent outline over the date's own fill.
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    function luminance(...layers) {
      ctx.clearRect(0, 0, 1, 1);
      for (const color of layers) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, byte => {
        const v = byte / 255;
        return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    }
    const contrast = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    const failures = [];
    for (const el of shell.querySelectorAll(".ProseMirror mark, .ProseMirror .date-chip")) {
      const style = getComputedStyle(el);
      const bg = style.backgroundColor;
      const name = el.dataset.dateState || el.dataset.highlightColor;
      if (contrast(luminance(style.color), luminance(bg)) < 4.5) failures.push(name + " text");
      if (el.matches("mark")) {
        if (style.boxShadow === "none") failures.push(name + " marker edge");
        continue;
      }
      const outside = getComputedStyle(el.closest("mark") || shell).backgroundColor;
      if (style.outlineStyle === "none" || contrast(luminance(bg, style.outlineColor), luminance(outside)) < 1.5) {
        failures.push(name + " edge on " + outside);
      }
    }
    return failures;
  });
  assert.deepEqual(issues, [], label + " inline contrast");
}

async function palette(browser, theme) {
  const dates = "@2026-12-11 @2026-12-12 @2026-12-14 @2026-12-19";
  const marks = ["red", "yellow", "blue", "green"].map(color => `=={${color}}${color} ${dates}==`);
  const content = `# ${marks.join(" ")}\n\n${dates} ~~@2026-12-19~~ ~~@2026-12-12~~\n\n- [x] =={yellow}Done @2026-12-10==\n\n`
    + "    =={blue}Notes @2026-12-11==\n    - [ ] =={red}Next @2026-12-14==\n";
  const page = await openFixture(browser, { theme, background: "default", content, now: new Date(2026, 11, 12, 9) });
  assert.equal(await page.locator("h1 mark .date-chip").count(), 16);
  assert.equal(await page.locator('mark [data-date-state="done"]').count(), 2);
  const [done] = await page.locator('[data-date-state="done"]').evaluateAll(dateColors);
  assert.deepEqual(await page.locator("s .date-chip").evaluateAll(dateColors), [done, done]);
  const struckClock = page.locator('s [data-date-state="today"] circle');
  assert.equal(await struckClock.evaluate(el => getComputedStyle(el).fill), "none",
    "struck dates should lose the orange clock fill");
  const [first, second, child] = await page.locator(".task-content mark").evaluateAll(
    nodes => nodes.map(el => getComputedStyle(el).backgroundColor));
  assert.equal(first, second);
  assert.notEqual(child, first);
  await page.hover(".title-bar");
  await page.click('[data-action="note-menu"]');
  const swatches = page.locator(".note-background-option");
  assert.equal(await swatches.count(), 8);
  const papers = new Set(), choices = new Set(), laterFills = new Set();
  for (const swatch of await swatches.all()) {
    await swatch.click();
    const selected = page.locator('.note-background-option[aria-checked="true"]');
    const color = await swatch.getAttribute("data-background");
    assert.equal(await selected.getAttribute("data-background"), color);
    assert.equal(await page.locator(".app-shell").getAttribute("data-note-background"), color);
    assert.equal(await selected.getAttribute("aria-label"),
      await swatch.getAttribute("title"));
    const paper = await page.locator(".app-shell").evaluate(el => getComputedStyle(el).backgroundColor);
    const fill = await swatch.evaluate(el => getComputedStyle(el).backgroundColor);
    if (color === "default") assert.equal(paper, theme === "light" ? "rgb(250, 249, 245)" : "rgb(34, 35, 33)");
    assert.equal(await page.locator(".title-bar").evaluate(el => getComputedStyle(el).backgroundColor), paper);
    await checkInlineContrast(page, theme + " " + color);
    laterFills.add(await page.locator('[data-date-state="later"]').first().evaluate(el => getComputedStyle(el).backgroundColor));
    papers.add(paper);
    choices.add(fill);
  }
  assert.equal(papers.size, 8);
  assert.equal(choices.size, 8);
  assert.equal(laterFills.size, 8, "later dates should blend with each note background");
  await finish(page);
  return [...papers, ...choices];
}

async function workflow(browser) {
  const page = await openFixture(browser, { focus: true, content: "1. [x] first\n2. [ ] second\n" });
  await page.waitForFunction(() => document.activeElement?.classList.contains("ProseMirror"));
  await page.keyboard.press("Control+Enter");
  await page.waitForFunction(() => !document.querySelector("li").classList.contains("is-checked"));
  await page.keyboard.press("End");
  await page.keyboard.type(" task");
  await page.mouse.move(120, 18);
  await page.click('[data-action="note-menu"]');
  await page.click('[data-action="save-as"]');
  await page.fill(".create-panel input", "New week");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".window-title-text")?.textContent.includes("New week"));
  const state = await page.evaluate(() => window.fixture);
  assert.equal(state.notes.length, 7);
  assert.equal(state.notes[0].content, state.notes[1].content);
  assert.match(state.notes[0].content, /1\. \[ \] first task/);
  assert.equal(state.notes[0].background, "sand");
  assert.equal(state.calls.filter(([key]) => key === "save_as_note").length, 1);
  assert.ok(!state.calls.some(([key]) => ["show_main_window", "open_note_window", "close_window"].includes(key)));
  await page.mouse.move(120, 18);
  await page.click('[data-action="note-menu"]');
  await page.click(".note-window-menu-note-item");
  await page.waitForFunction(() => document.querySelector(".window-title-text")?.textContent.includes("本周计划"));
  await page.mouse.move(120, 18);
  await page.click('[data-action="note-menu"]');
  await page.click('[data-action="rename"]');
  assert.equal(await page.locator(".title-rename-input").evaluate(el => getComputedStyle(el).cursor), "text");
  await page.keyboard.press("Escape");
  await finish(page);
  console.log("New-note focus, task toggle, save as, reuse window and rename OK");

  const home = await openFixture(browser, { role: "main", rows: 32 });
  // Check the normal motion preference. Reduced motion would mask a sliding grid column.
  await home.emulateMedia({ reducedMotion: "no-preference" });
  const checkInstantActions = async (card, controls) => {
    await card.hover();
    assert.deepEqual(await card.evaluate((el, selector) => ({
      transitions: [el, el.querySelector(selector)].map(target => getComputedStyle(target).transitionDuration),
      opacity: getComputedStyle(el.querySelector(selector)).opacity,
      animations: el.getAnimations({ subtree: true }).length,
    }), controls), { transitions: ["0s", "0s"], opacity: "1", animations: 0 });
  };
  const card = home.locator(".note-card").nth(13);
  await checkInstantActions(card, ".note-actions");
  const top = await home.locator("main").evaluate((el) => el.scrollTop);
  await card.locator(".archive-button").click();
  assert.equal(await home.locator("main").evaluate((el) => el.scrollTop), top);
  await card.locator(".archive-button").click();
  await home.click(".toast.actionable button");
  await home.waitForFunction(() => window.fixture.archive.length === 0 && document.querySelectorAll(".note-card").length === 32);
  assert.equal(await home.locator(".note-card").count(), 32);
  // Undo moves the pointer to the toast and rebuilds the cards.
  await checkInstantActions(card, ".note-actions");
  await card.locator(".archive-button").click();
  await card.locator(".archive-button").click();
  await home.waitForFunction(() => window.fixture.archive.length === 1);
  await home.click('[data-action="show-archive"]');
  await checkInstantActions(home.locator(".archived-note-card").first(), ".archived-note-actions");
  await home.click(".archived-note-summary");
  await home.waitForSelector(".read-only-body");
  await finish(home);
  console.log("Instant card actions on Home and Archive, undo and read-only preview OK");
}

(async () => {
  const browser = await launch();
  try {
    await noteTitleControls(browser);
    await selectByRowHandle(browser);
    await replaceSelectionWithPinyin(browser);
    await dragSelectDates(browser);
    await foldedDateCaret(browser);
    await inlineDateInput(browser);
    await moveDate(browser);
    await datePosition(browser);
    for (const language of ["zh-CN", "en"]) {
      await agentNote(browser, language, language === "zh-CN" ? "light" : "dark");
      await datePicker(browser, language, 350, 530, "light");
      await datePicker(browser, language, 300, 380, "dark");
      await layout(browser, language, 350, 530, "light");
      await layout(browser, language, 300, 380, "dark");
    }
    await pinStates(browser, "light");
    await pinStates(browser, "dark");
    const light = await palette(browser, "light");
    const dark = await palette(browser, "dark");
    assert.ok(light.every((color, i) => color !== dark[i]));
    console.log("Light and dark backgrounds, swatches, date edges and highlighted text OK");
    await workflow(browser);
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
