import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const page = await readFile(new URL("../app/displays/[id]/page.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../app/displays/[id]/page.module.css", import.meta.url), "utf8");
const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
const globalCss = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
const themeControl = await readFile(new URL("../app/theme-control.tsx", import.meta.url), "utf8");
const home = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
const media = await readFile(new URL("../app/media/page.tsx", import.meta.url), "utf8");

test("elementos são ativados, configurados e removidos no inspetor", () => {
  assert.match(page, /function ElementPanel/);
  assert.match(page, /Ativar \{elementLabel\(kind\)\}/);
  assert.match(page, /Desativar e remover \{elementLabel\(kind\)\}/);
  assert.doesNotMatch(page, /Adicionar elemento/);
});

test("tema do painel é independente da identidade da TV", () => {
  assert.match(page, /<ThemeControl/);
  assert.doesNotMatch(page, /panelTheme|data-theme=\{panelTheme\}/);
  assert.match(css, /Deliberately exclude/);
  assert.match(css, /TV preview colors remain scoped to \.screen/);
});

test("tema é global, persistente e aplicado antes da hidratação", () => {
  assert.match(layout, /painel-interface-theme/);
  assert.match(layout, /document\.documentElement\.dataset\.theme=t/);
  assert.match(layout, /<head><script/);
  assert.match(themeControl, /document\.documentElement\.dataset\.theme = next/);
  assert.match(themeControl, /localStorage\.setItem/);
  assert.match(globalCss, /:root\[data-theme="dark"\]/);
  assert.match(globalCss, /--pd-surface-elevated/);
});

test("controle global está disponível nas páginas administrativas", () => {
  assert.match(home, /<ThemeControl/);
  assert.match(media, /<ThemeControl/);
  assert.match(page, /<ThemeControl/);
});

test("inspetor mantém adaptação para larguras intermediária e móvel", () => {
  assert.match(css, /@media \(max-width: 820px\)/);
  assert.match(css, /@media \(max-width: 620px\)/);
  assert.match(css, /\.editorWorkspace \{ display: flex; flex-direction: column; \}/);
});
