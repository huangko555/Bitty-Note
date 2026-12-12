// Run after npm run build. Timings include layout in Edge, not native I/O.
const assert = require("node:assert/strict");
const { launch, openFixture } = require("./ui-fixture.cjs");

async function edit(browser, count, withDates = false) {
  const suffix = withDates ? " @2026-12-14" : "";
  const content = Array.from({ length: count }, (_, i) => `- [ ] item ${i + 1}${suffix}\n`).join("");
  const page = await openFixture(browser, { content, focus: true });
  try {
    const editor = page.locator(".ProseMirror");
    assert.equal(await editor.locator(".date-chip").count(), withDates ? count : 0);
    await editor.focus();
    await page.keyboard.press("Control+Home");
    const samples = await page.evaluate(async () => {
      const host = document.querySelector(".editor-host");
      const marks = [];
      for (let i = 0; i < 25; i++) {
        await new Promise(requestAnimationFrame);
        const start = performance.now();
        if (!document.execCommand("insertText", false, "a")) throw new Error("Edit failed");
        // ProseMirror's DOM observer commits the content in a microtask.
        await Promise.resolve();
        void host.scrollHeight;
        marks.push(performance.now() - start);
      }
      return marks.slice(5).sort((a, b) => a - b);
    });
    await page.waitForFunction(() => window.fixture.notes[0].content.includes("a".repeat(25)));
    const saved = await page.evaluate(() => window.fixture.notes[0].content);
    assert.equal(saved.replace("a".repeat(25), ""), content);
    assert.deepEqual(page.errors, []);
    console.log(`${count} tasks${withDates ? " with dates" : ""}, edit + layout median ${samples[10].toFixed(1)} ms, p95 ${samples[18].toFixed(1)} ms`);
  } finally { await page.close(); }
}

async function library(browser, count) {
  const page = await openFixture(browser, { role: "main", rows: count });
  try {
    const timings = await page.evaluate(async () => {
      const times = [];
      for (let i = 0; i < 6; i++) {
        const before = document.querySelector(".home-page");
        window.fixture.notes[0].content += "!";
        const end = new Promise((done) => {
          const observer = new MutationObserver(() => {
            if (before.isConnected) return;
            observer.disconnect();
            done(document.querySelector("main").scrollHeight);
          });
          observer.observe(document.querySelector("#app"), { childList: true });
        });
        const start = performance.now();
        window.desktopNotesRefreshHome();
        await Promise.race([end, new Promise((_, reject) =>
          setTimeout(() => reject(new Error("List refresh timed out")), 5000))]);
        times.push(performance.now() - start);
      }
      return times.slice(1).sort((a, b) => a - b);
    });
    assert.equal(await page.locator("article").count(), count);
    if (count > 80) assert.ok(await page.locator(".note-actions").count() < 5);
    const last = page.locator("article").last();
    await last.locator(".note-open").focus();
    await last.locator(".archive-button").click();
    assert.ok(await last.locator(".archive-button.confirm").isVisible());
    assert.equal(await last.locator(".note-actions").count(), 1);
    assert.deepEqual(page.errors, []);
    console.log(`${count} notes, refresh + layout median ${timings[2].toFixed(1)} ms`);
  } finally { await page.close(); }
}

(async () => {
  const browser = await launch();
  try {
    for (const count of [100, 500, 1000]) await edit(browser, count);
    for (const count of [100, 500, 1000]) await edit(browser, count, true);
    for (const count of [25, 200, 1000]) await library(browser, count);
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
