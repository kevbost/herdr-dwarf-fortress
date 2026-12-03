import { test } from "node:test";
import assert from "node:assert/strict";
import { formatShortcut } from "../shortcut.js";

test("a binding is written as the shipped mods write it: glyphs on a Mac, names elsewhere", () => {
  { // modifiers in the shipped order, joined by nothing on a Mac and a space elsewhere
    assert.equal(formatShortcut("cmd-shift-p", true), "⇧⌘P");
    assert.equal(formatShortcut("cmd-shift-p", false), "⇧ Super P");
  }
  { // several strokes, a lone key with a name, a dash as the key
    assert.equal(formatShortcut("ctrl-k ctrl-c", false), "Ctrl K, Ctrl C");
    assert.equal(formatShortcut("escape", false), "Esc");
    assert.equal(formatShortcut("cmd-pageup", true), "⌘Page Up");
    assert.equal(formatShortcut("ctrl--", false), "Ctrl -");
  }
  { // a modifier alone, no binding at all, and a stroke it cannot read, shown as written
    assert.equal(formatShortcut("shift", true), "⇧");
    assert.equal(formatShortcut("", true), "");
    assert.equal(formatShortcut(undefined, true), "");
    assert.equal(formatShortcut("bogus-key", false), "bogus-key");
  }
});
