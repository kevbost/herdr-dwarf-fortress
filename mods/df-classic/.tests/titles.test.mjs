import test from "node:test";
import assert from "node:assert/strict";
import { isPathTitle, slashTitle } from "../titles.js";

test("isPathTitle: folders are, in every form the shells write them", () => {
  for (const path of ["~", "~/Documents/x", "/Users/sam/x", "/tmp", "/", "C:\\Users\\x", "~/My Drive/x y", "/Users/sam/My Drive", "✳ ~/code", "⠂ /Users/x/y"]) {
    assert.equal(isPathTitle(path), true, path);
  }
});

test("isPathTitle: names are not, a slash command and its words included", () => {
  for (const name of ["Claude Code", "ABC-1 widgets Create AGENTS.md", "/tidy-docs-files tidy pass (part 1)", "✳ /update-packages ABC-2", "/open-pr /ask-review", "", undefined, null, "fix the ~ bug"]) {
    assert.equal(isPathTitle(name), false, String(name));
  }
});

test("slashTitle: a slash command title keeps its slash and loses a leading glyph; anything else is null", () => {
  assert.equal(slashTitle("/tidy-docs-files tidy pass (part 1)"), "/tidy-docs-files tidy pass (part 1)");
  assert.equal(slashTitle("✳ /update-packages ABC-2"), "/update-packages ABC-2");
  assert.equal(slashTitle("ABC-1 widgets"), null);
  assert.equal(slashTitle("/Users/sam/x"), null);
  assert.equal(slashTitle("~/x"), null);
  assert.equal(slashTitle(undefined), null);
});
