import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { extname, resolve } from "node:path";
import { dirname } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function start(): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    if (rel.includes("..")) {
      res.writeHead(400);
      res.end("bad path");
      return;
    }
    const path = resolve(root, rel);
    if (path !== root && !path.startsWith(root + "/") || !existsSync(path)) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    res.end(readFileSync(path));
  });
  return new Promise((done) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no port");
      done({ server, port: address.port });
    });
  });
}

test("the laboratory page renders the replay in a browser", async () => {
  const { server, port } = await start();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("canvas");
    const banner = await page.locator("header.banner").innerText();
    assert.match(banner, /modeled, not measured/i);
    assert.match(banner, /physicalRelease false/);
    await page.click("#load-preset");
    await page.waitForFunction(() => {
      const node = document.querySelector("#readout");
      const text = node ? node.textContent || "" : "";
      return /Datum C/i.test(text) && text.includes("STB-ZERO-SPF-2X4-60-001");
    });
    const readout = await page.locator("#readout").innerText();
    assert.match(readout, /Datum C/i);
    assert.match(readout, /restraint not established/i);
    const reportText = await page.locator("#report").innerText();
    assert.match(reportText, /not production yield|SIMULATED_COMPLETION/i);
    assert.match(reportText, /STORE_VERIFIED_PLAN/);
    assert.match(reportText, /adopted\s+false/i);
    assert.match(reportText, /calculated-reproduction-of-store-ledger/);
    const parentIn = Number((reportText.match(/parent ([0-9.]+) in/) ?? [])[1]);
    const remnantIn = Number((reportText.match(/remnant ([0-9.]+) in/) ?? [])[1]);
    const atStart = Number(await page.locator("#readout").getAttribute("data-remaining"));
    assert.ok(Number.isFinite(parentIn) && Math.abs(atStart - parentIn) < 1e-3, `start remaining ${atStart} parent ${parentIn}`);
    await page.evaluate(() => {
      const scrub = document.querySelector("#scrub") as HTMLInputElement | null;
      if (!scrub) throw new Error("no scrub");
      scrub.value = scrub.max;
      scrub.dispatchEvent(new Event("input"));
    });
    const atEnd = Number(await page.locator("#readout").getAttribute("data-remaining"));
    assert.ok(Number.isFinite(remnantIn) && Math.abs(atEnd - remnantIn) < 1e-3, `end remaining ${atEnd} remnant ${remnantIn}`);
    await page.evaluate(() => {
      const scrub = document.querySelector("#scrub") as HTMLInputElement | null;
      if (!scrub) throw new Error("no scrub");
      scrub.value = "0";
      scrub.dispatchEvent(new Event("input"));
    });
    const drawn = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!canvas) return null;
      const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (!gl) return { width: canvas.width, height: canvas.height, gl: false };
      return { width: canvas.width, height: canvas.height, gl: true };
    });
    assert.ok(drawn && drawn.gl && drawn.width > 100 && drawn.height > 100);

    await page.selectOption("#preset", "examples/brace-16-candidate-tool-x-48.json");
    await page.click("#load-preset");
    await page.waitForFunction(() => {
      const report = document.querySelector("#report");
      return !!report && /candidate-tool-x-48/.test(report.textContent || "") && /delta\s+3\.000000/.test(report.textContent || "");
    });
    const candidate = await page.locator("#report").innerText();
    assert.match(candidate, /adopted\s+false/i);
    assert.match(candidate, /CANDIDATE_ASSUMPTION/);

    await page.selectOption("#preset", "examples/brace-16-candidate-saw-1-x-72.json");
    await page.click("#load-preset");
    await page.waitForFunction(() => {
      const report = document.querySelector("#report");
      const text = report ? report.textContent || "" : "";
      return text.includes("candidate-saw-1-x-72") && /SAW-1 at X 72\.000/.test(text) && /delta\s+0\.000000/.test(text);
    });

    assert.equal(errors.length, 0, errors.join("\n"));
  } finally {
    await browser.close();
    await new Promise((done) => server.close(() => done(null)));
  }
});
