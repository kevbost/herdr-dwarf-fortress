// Reading an agent's live title, for the rows and tabs that show it. Pure: no herdr imports, so Node can test it.
// A title that is the folder the program is in ("~/Documents/x", "/Users/x/y", "C:\x") is not a name. One that
// starts with a slash command ("/tidy-docs-files tidy pass") is.

// What the title says with only a leading status glyph or spinner gone (a leading ~ or / stays).
const afterGlyph = (raw) => (raw ?? "").replace(/^[^\p{L}\p{N}~/]+/u, "");

/** Whether a title is a folder, not a name. */
export function isPathTitle(raw) {
  const text = afterGlyph(raw).trim();
  if (/^[A-Za-z]:\\/.test(text)) return true;
  const first = text.split(/\s/)[0];
  if (/^~($|\/)/.test(first)) return true;
  if (!first.startsWith("/")) return false;
  // "/Users/x" has a second slash and "/tmp" stands alone; "/tidy-docs-files tidy pass" is a command and its words.
  return first.indexOf("/", 1) !== -1 || first === text;
}

/** A title that starts with a slash command, as it is written (the generic cleanup would drop its slash); else null. */
export function slashTitle(raw) {
  const text = afterGlyph(raw).trim();
  return text.startsWith("/") && !isPathTitle(raw) ? text : null;
}
