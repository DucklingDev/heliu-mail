import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("frontend is the finished mailbox product", async () => {
  const [page, layout, css, packageJson] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/layout.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
    readFile(new URL("package.json", root), "utf8"),
  ]);
  assert.match(page, /统一收件箱/);
  assert.match(page, /ConnectDialog/);
  assert.match(page, /ComposeDialog/);
  assert.match(page, /NEXT_PUBLIC_API_BASE_URL/);
  assert.match(layout, /合流/);
  assert.match(layout, /lang="zh-CN"/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(page, /SkeletonPreview|codex-preview/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
});

test("design tokens stay restrained and consistent", async () => {
  const css = await readFile(new URL("app/globals.css", root), "utf8");
  assert.match(css, /--primary:\s*oklch\(0\.45 0\.074 200\)/);
  assert.doesNotMatch(css, /background-clip:\s*text/i);
  assert.doesNotMatch(css, /backdrop-filter/i);
  assert.doesNotMatch(css, /border-radius:\s*(3[2-9]|[4-9]\d)px/i);
});
