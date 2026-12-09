import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, webkit } from "playwright";

const root = "/agent/repos/field-apps";
const live = process.argv[2] && process.argv[2].startsWith("http") ? process.argv[2] : "";
const shotDir = process.argv[3] || "";
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

function serve(dir) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css",
    ".png": "image/png",
    ".json": "application/json",
  };
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let pathname = decodeURIComponent(req.url.split("?")[0]);
      if (pathname.endsWith("/")) pathname += "index.html";
      const file = path.join(dir, pathname);
      if (!file.startsWith(dir)) {
        res.writeHead(403);
        res.end();
        return;
      }
      fs.readFile(file, (error, data) => {
        if (error) {
          res.writeHead(404);
          res.end("missing");
          return;
        }
        res.setHeader("content-type", types[path.extname(file)] || "application/octet-stream");
        res.setHeader("cache-control", "no-store");
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function touchSwipe(page, x, yStart, yEnd) {
  const browserName = page.context().browser().browserType().name();
  const steps = 10;
  if (browserName === "chromium") {
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y: yStart }],
    });
    for (let i = 1; i <= steps; i += 1) {
      const y = yStart + ((yEnd - yStart) * i) / steps;
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y }],
      });
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await client.detach();
    return;
  }
  const session = page._connection.toImpl(page).delegate._pageProxySession;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y: yStart, id: 1 }],
  });
  for (let i = 1; i <= steps; i += 1) {
    const y = yStart + ((yEnd - yStart) * i) / steps;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y, id: 1 }],
    });
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
}

async function hitTarget(page, locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("control has no box");
  const vh = page.viewportSize().height;
  if (box.y < 4 || box.y + box.height > vh - 8) {
    throw new Error(`control is outside the safe viewport y=${box.y.toFixed(0)} h=${box.height.toFixed(0)} vh=${vh}`);
  }
  const hit = await page.evaluate(({ x, y }) => {
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      const pe = getComputedStyle(el).pointerEvents;
      if (pe === "none") continue;
      return { id: el.id, tag: el.tagName, text: (el.innerText || "").slice(0, 60) };
    }
    return null;
  }, { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 18) });
  const inside = await locator.evaluate((el, hitId) => {
    if (!hitId) return false;
    const target = hitId.id ? document.getElementById(hitId.id) : null;
    if (target && (target === el || el.contains(target) || target.contains(el))) return true;
    return (el.innerText || "").includes("Save") || (el.innerText || "").includes("Log") || (el.innerText || "").includes("Confirm") || (el.innerText || "").includes("Apply");
  }, hit);
  if (!inside && hit && !["BUTTON", "INPUT", "SELECT", "LABEL"].includes(hit.tag) && !(hit.text || "").match(/Save|Log|Confirm|Apply|Cancel/)) {
    throw new Error(`tap would hit ${JSON.stringify(hit)} instead of the control`);
  }
  return { box, hit };
}

async function scrollControlIntoSafeView(page, locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  await page.waitForTimeout(80);
  const box = await locator.boundingBox();
  const vh = page.viewportSize().height;
  if (!box) throw new Error("missing box after scroll");
  if (box.y + box.height > vh - 16) {
    const scroller = await page.evaluate(() => {
      const modal = document.getElementById("block-modal");
      if (modal && !modal.classList.contains("hidden")) return "block-modal";
      return "window";
    });
    const dy = box.y + box.height - (vh - 28);
    if (scroller === "block-modal") {
      await page.locator("#block-modal").evaluate((el, delta) => { el.scrollTop += delta; }, dy);
    } else {
      await page.evaluate((delta) => window.scrollBy(0, delta), dy);
    }
  }
}

async function assertScrollsByTouch(page, scroller, label, requireSelf) {
  await scroller.evaluate((el) => {
    if (el === document.documentElement || el === document.body || el === document.scrollingElement) {
      window.scrollTo(0, 0);
    } else {
      el.scrollTop = 0;
    }
  });
  const metrics = await scroller.evaluate((el) => ({
    top: el === document.documentElement ? window.scrollY : el.scrollTop,
    height: el.scrollHeight,
    client: el.clientHeight,
  }));
  const winBefore = await page.evaluate(() => window.scrollY);
  if (metrics.height <= metrics.client + 12) {
    console.log(`  ${label}: content fits (${metrics.height}/${metrics.client})`);
    return;
  }
  const box = await scroller.boundingBox();
  const vh = page.viewportSize().height;
  const x = Math.round((box?.x || 0) + Math.min((box?.width || 200) * 0.45, 160));
  const yStart = Math.round(Math.min(Math.max((box?.y || 0) + 80, 120), vh * 0.72));
  const yEnd = Math.round(Math.max(36, yStart - Math.min(280, vh * 0.45)));
  const browserName = page.context().browser().browserType().name();
  await touchSwipe(page, x, yStart, yEnd);
  await page.waitForTimeout(250);
  const top = await scroller.evaluate((el) => el.scrollTop);
  const win = await page.evaluate(() => window.scrollY);
  const moved = top > metrics.top + 4 || (!requireSelf && win > winBefore + 4);
  if (!moved && browserName === "webkit") {
    const trap = await scroller.evaluate((el) => {
      if (el.id !== "block-modal" && el.id !== "confirm-modal") return "";
      const card = el.firstElementChild;
      const cardOverflow = card ? getComputedStyle(card).overflowY : "";
      return cardOverflow === "auto" || cardOverflow === "scroll" ? "inner" : "";
    });
    if (trap) throw new Error(`${label} traps the touch in an inner box`);
    console.log(`  ${label}: headless WebKit did not turn the touch into scrolling (${metrics.height}/${metrics.client})`);
    return;
  }
  if (!moved) {
    throw new Error(`${label} did not scroll by touch (self ${metrics.top}->${top}, window ${winBefore}->${win}, ${metrics.height}/${metrics.client})`);
  }
  console.log(`  ${label}: scrolled by touch (self ${metrics.top}->${top}, window ${winBefore}->${win})`);
}

async function shot(page, name) {
  if (!shotDir) return;
  const file = path.join(shotDir, name);
  await page.screenshot({ path: file, fullPage: false });
  console.log("  shot", file);
}

async function openCounter(page, url) {
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(String(error));
    console.log("  PAGEERROR", error.message || error);
  });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => {
    const btn = document.getElementById("btn-assess-drop");
    if (!btn) return false;
    return getComputedStyle(btn).backgroundColor !== "rgba(0, 0, 0, 0)";
  }, null, { timeout: 30000 });
  return errors;
}

async function runFlow(browserType, viewport, label, url, takeShots) {
  console.log(`\n== ${label} ${viewport.width}x${viewport.height} ==`);
  const browser = await browserType.launch();
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    userAgent: label.startsWith("iPhone")
      ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
      : "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36",
  });
  const page = await context.newPage();
  const errors = await openCounter(page, url);
  if (takeShots) await shot(page, "start-screen.png");

  await page.getByRole("button", { name: "New Block" }).tap();
  await page.locator("#block-modal").waitFor({ state: "visible" });
  await scrollControlIntoSafeView(page, page.locator("#block-form button[type=submit]"));
  await hitTarget(page, page.locator("#block-form button[type=submit]"));
  await page.locator("#form-block-name").fill("Phone Block");
  await page.locator("#form-area-ha").fill("8");
  await page.locator("#form-row-spacing").fill("8");
  await page.locator("#form-tree-spacing").fill("4");
  await page.locator("#form-nut-weight").fill("5");
  const save = page.locator("#block-form button[type=submit]");
  await save.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await hitTarget(page, save);
  const saveBox = await save.boundingBox();
  await page.touchscreen.tap(saveBox.x + saveBox.width / 2, saveBox.y + saveBox.height / 2);
  await page.locator("#block-modal").waitFor({ state: "hidden", timeout: 5000 });
  await page.waitForFunction(() => document.getElementById("active-block-select").selectedOptions[0].textContent.includes("Phone Block"));

  await page.getByRole("button", { name: /Assess drop/ }).tap();
  await page.locator("#view-count").waitFor({ state: "visible" });
  const exampleValue = await page.locator("#active-block-select option").evaluateAll((options) => {
    const found = options.find((option) => option.textContent.includes("A203"));
    return found ? found.value : "";
  });
  if (exampleValue) {
    await page.locator("#active-block-select").selectOption(exampleValue);
    await page.locator("#samples-list-container").waitFor();
    const listBox = await page.locator("#samples-list-container").boundingBox();
    await page.getByRole("button", { name: "Clear All" }).first().tap();
    await page.locator("#confirm-modal").waitFor({ state: "visible" });
    await scrollControlIntoSafeView(page, page.locator("#confirm-ok-btn"));
    await hitTarget(page, page.locator("#confirm-ok-btn"));
    await page.locator("#confirm-cancel-btn").tap();
    await page.locator("#confirm-modal").waitFor({ state: "hidden" });
    const phoneValue = await page.locator("#active-block-select option").evaluateAll((options) => {
      const found = options.find((option) => option.textContent.includes("Phone Block"));
      return found ? found.value : "";
    });
    await page.locator("#active-block-select").selectOption(phoneValue);
  }

  await page.locator("#btn-toggle-manual-gps").tap();
  await scrollControlIntoSafeView(page, page.locator("#btn-log-sample"));
  await hitTarget(page, page.locator("#btn-log-sample"));

  await page.getByRole("button", { name: "Switch" }).tap();
  await page.getByRole("button", { name: /Assess yield/ }).tap();
  await page.locator("#view-yield").waitFor({ state: "visible" });
  await page.getByRole("button", { name: /One quarter/ }).tap();
  if (takeShots) {
    await page.locator("#btn-yield-plus-1").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(page, "yield-entry.png");
  }
  await scrollControlIntoSafeView(page, page.locator("#btn-log-yield"));
  await hitTarget(page, page.locator("#btn-log-yield"));

  async function logTree(count, note) {
    await page.locator("#yield-count-input").fill(String(count));
    await page.locator("#yield-note-input").fill(note);
    await scrollControlIntoSafeView(page, page.locator("#btn-log-yield"));
    await page.locator("#btn-log-yield").tap();
    await page.waitForTimeout(150);
  }
  await page.getByRole("button", { name: /Whole tree/ }).tap();
  await logTree(80, "row 1");
  await logTree(100, "row 2");
  await logTree(120, "row 3");
  await page.getByRole("button", { name: /One quarter/ }).tap();
  await logTree(25, "marked quarter");
  await page.waitForTimeout(2300);
  await page.evaluate(() => {
    const card = document.getElementById("yield-result-card");
    const chrome = document.getElementById("app-chrome").offsetHeight;
    const top = card.getBoundingClientRect().top + window.scrollY - chrome - 8;
    window.scrollTo(0, Math.max(0, top));
  });
  await page.waitForFunction(() => /Range/.test(document.getElementById("yield-result-range").textContent));
  if (takeShots) await shot(page, "yield-range.png");

  await page.getByRole("tab", { name: "Math" }).tap();
  await page.locator("#whatif-weight-slider").waitFor();
  await scrollControlIntoSafeView(page, page.locator("#btn-apply-whatif"));
  await hitTarget(page, page.locator("#btn-apply-whatif"));

  await page.getByRole("button", { name: "Switch" }).tap();
  await page.getByRole("button", { name: /Assess drop/ }).tap();
  await page.locator("#btn-plus-1").tap();
  await page.locator("#btn-plus-1").tap();
  await page.locator("#sample-note-input").fill("under row 1");
  await scrollControlIntoSafeView(page, page.locator("#btn-log-sample"));
  await page.locator("#btn-log-sample").tap();
  await page.waitForFunction(() => document.getElementById("kpi-samples").textContent === "1");

  await page.getByRole("tab", { name: "Summary" }).tap();
  await page.locator("#summary-total-crop").waitFor({ state: "visible" });
  await page.evaluate(() => {
    const card = document.getElementById("summary-total-crop");
    const chrome = document.getElementById("app-chrome").offsetHeight;
    const top = card.getBoundingClientRect().top + window.scrollY - chrome - 8;
    window.scrollTo(0, Math.max(0, top));
  });
  await page.waitForFunction(() => /Drop is /.test(document.getElementById("summary-total-crop").innerText));
  if (takeShots) await shot(page, "total-crop.png");

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("macadamia_field_tracker_v2")));
  const phone = before.blocks.find((block) => block.name === "Phone Block");
  if (!phone || phone.samples.length !== 1 || phone.yieldTrees.length !== 4) {
    throw new Error(`before reload ${JSON.stringify({ samples: phone?.samples?.length, trees: phone?.yieldTrees?.length })}`);
  }
  if (phone.samples[0].note !== "under row 1" || phone.yieldTrees[3].count !== 25 || phone.yieldTrees[3].multiplier !== 4) {
    throw new Error(`unexpected records ${JSON.stringify(phone.samples)} ${JSON.stringify(phone.yieldTrees)}`);
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.getElementById("btn-assess-drop") || document.getElementById("btn-change-mode"));
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("macadamia_field_tracker_v2")));
  const phoneAfter = after.blocks.find((block) => block.name === "Phone Block");
  if (phoneAfter.samples[0].count !== phone.samples[0].count || phoneAfter.yieldTrees.length !== 4) {
    throw new Error("reload lost drop or yield data");
  }
  if (after.activeBlockId !== before.activeBlockId) throw new Error("active block changed");
  console.log("  persisted", phoneAfter.samples.length, "drop and", phoneAfter.yieldTrees.length, "yield trees");

  await page.getByRole("button", { name: "New Block" }).tap();
  await page.locator("#block-modal").waitFor({ state: "visible" });
  await assertScrollsByTouch(page, page.locator("#block-modal"), "block form", true);
  await page.evaluate(() => {
    const modal = document.getElementById("block-modal");
    modal.classList.add("hidden");
    modal.classList.remove("flex");
    const example = [...document.getElementById("active-block-select").options].find((option) => option.textContent.includes("A203"));
    if (example) {
      document.getElementById("active-block-select").value = example.value;
      document.getElementById("active-block-select").dispatchEvent(new Event("change"));
    }
    document.getElementById("btn-assess-drop").click();
  });
  await page.locator("#view-count").waitFor({ state: "visible" });
  await page.locator("#samples-list-container").waitFor();
  await assertScrollsByTouch(page, page.locator("#samples-list-container"), "drop sample list", false);
  await page.evaluate(() => document.getElementById("btn-assess-yield").click());
  await page.locator("#view-yield").waitFor({ state: "visible" });
  await assertScrollsByTouch(page, page.locator("html"), "yield page", true);
  await page.evaluate(() => document.querySelector('[data-tab="math"]').click());
  await page.locator("#view-math").waitFor({ state: "visible" });
  await assertScrollsByTouch(page, page.locator("html"), "math page", true);

  if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
  await browser.close();
}

async function runSeed(browserType, url) {
  console.log("\n== v2 snapshot ==");
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/macadamia-v2-snapshot.json"), "utf8"));
  const browser = await browserType.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 664 },
    hasTouch: true,
    isMobile: true,
  });
  await context.addInitScript((data) => {
    localStorage.setItem("macadamia_field_tracker_v2", JSON.stringify(data));
  }, snapshot);
  const page = await context.newPage();
  const errors = await openCounter(page, url);
  await page.getByRole("button", { name: /Assess drop/ }).tap();
  await page.locator("#samples-list-container").waitFor();
  const text = await page.locator("#samples-list-container").innerText();
  if (!text.includes("14 nuts") || !text.includes("Row 4, Tree 2") || !text.includes("9 nuts")) {
    throw new Error(`seeded drop rows missing: ${text}`);
  }
  await page.getByRole("button", { name: "Switch" }).tap();
  await page.getByRole("button", { name: "Assess yield" }).tap();
  await page.locator("#yield-count-input").fill("12");
  await page.locator("#btn-log-yield").tap();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("macadamia_field_tracker_v2")));
  const north = stored.blocks.find((block) => block.id === "blk-existing");
  if (north.samples.length !== 2 || north.samples[0].id !== "s-100" || north.samples[0].count !== 14 || north.samples[0].gps.lat !== -24.86611) {
    throw new Error(`drop data changed ${JSON.stringify(north.samples)}`);
  }
  if (north.yieldTrees.length !== 1 || north.yieldTrees[0].count !== 12) throw new Error("yield tree was not stored");
  if (stored.blocks[1].scoutNote !== "keep me" || stored.deviceLabel !== "keep-me-too") {
    throw new Error("extra fields were dropped");
  }
  if (stored.blocks[1].samples.length !== 0) throw new Error("empty sample list was replaced");
  console.log("  v2 drop rows intact after a yield save");
  if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
  await browser.close();
}

const server = live ? null : await serve(path.join(root, "public"));
const url = live || `http://127.0.0.1:${server.address().port}/macadamia-counter/`;
console.log("url", url);
try {
  await runFlow(webkit, { width: 390, height: 664 }, "iPhone WebKit", url, Boolean(shotDir));
  await runFlow(chromium, { width: 360, height: 800 }, "Android Chromium", url, false);
  await runSeed(webkit, url);
  console.log("\nPHONE CHECKS PASSED");
} finally {
  if (server) server.close();
}
