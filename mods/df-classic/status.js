// Role "status": the announcement line under the work area. Machine, branch,
// agent counts, the newest thing an agent wants said (a sentence in the game's
// voice, the newest that is still true: blocked or working while the agent is,
// finished until it works or needs you again, asleep while it is), what Look found on the
// map while Look is on, and the palette hint. A click on the announcement opens
// the announcements list (everything said, kept in history.js).
// Forked from mods/workspace-status (Herdr 0.1.19): hint() is the shipped one (its key label is shortcut.js).

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, run, window, keys, shared, openOverlay, checking } from "herdr";
import { pal, root } from "./kit.js";
import { chronicle, remember, shownLine } from "./history.js";
import { formatShortcut } from "./shortcut.js";

// An hour of idle is not a change anyone redraws this role for, so it looks once a minute.
const SLEEP_LOOK_MS = 60 * 1000;

export default class Status {
  init(_props, cx) {
    // `herdr-app check` runs init for real: no timer there.
    if (checking()) return;
    cx.timer.every(SLEEP_LOOK_MS, (cx) => {
      const last = chronicle.history.at(-1);
      this.announcement(agents());
      if (chronicle.history.at(-1) !== last) cx.notify();
    });
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint() {
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const key = formatShortcut(b?.keys, window()?.platform === "macos");
    return key ? `${key}  commands` : "commands";
  }

  // The newest line that is still true; a newer one replaces it at once.
  announcement(list) {
    const now = Date.now();
    const kept = remember({ history: chronicle.history, statuses: chronicle.statuses, sleepers: chronicle.sleepers, list, now });
    chronicle.history = kept.history;
    chronicle.statuses = kept.statuses;
    chronicle.sleepers = kept.sleepers;
    return shownLine({ history: chronicle.history, list, now });
  }

  render() {
    const c = pal();
    const space = spaces().find((s) => s.active);
    const list = agents();
    const needs = list.filter((a) => a.status === "blocked").length;
    // What Look found on the map, while Look is on, is said in place of an announcement.
    const look = shared("df.look");
    const note = this.announcement(list);
    const said = look?.text ? look : note;
    return root(h_flex().size_full().px(8).gap(16).items_center().whitespace_nowrap().bg(c.BLACK).text_color(c.LGRAY))
      .child(div().flex_none().text_color(c.WHITE).child(space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), (el) => el.child(div().flex_none().max_w(280).truncate().text_color(c.YELLOW).child(space.branch)))
      .child(h_flex().flex_none().gap(8).items_center().child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, (el) => el.child(div().text_color(c.LRED).child(`${needs} needs you`))))
      .child(div().id("announcement").flex_1().min_w(0).truncate().cursor_pointer().text_color(said ? c[said.color] : c.BLACK)
        .on_click(() => openOverlay({ mod: "df-classic", kind: "dialog", width: 880, height: 560, frame: "none", props: { role: "announcements" } }))
        .child(said?.text ?? ""))
      .child(div().id("palette").flex_none().text_color(c.DGRAY).hover((s) => s.text_color(c.WHITE)).on_click(() => run("app.palette")).child(this.hint()));
  }
}
