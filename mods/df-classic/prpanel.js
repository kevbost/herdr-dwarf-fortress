// Role "prpanel": the PRs tab of the right-hand panel (next to Files and Changes), for the
// pull requests the person wrote: the open ones, then the ones merged within a window. The window
// is the layout option "Merged PRs shown" (1 day, 3 days or a week; a week to begin with) until the person types one in the
// header (`1w 5d`: weeks, days, hours; kept in shared `df.prs.window`); an empty box is the option again.
// Layout option "PRs panel" (off by default) gives the tab its button. It asks GitHub through
// gh every two minutes, and only while this tab is the one shown. A click opens the PR.

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, layout, layoutOptions, window, shared, setShared, theme } from "herdr";
import { CH, GLYPH_W, pal, root, find, prInk, spinner } from "./kit.js";
import { prDue, behindRequest, parseBehind } from "./prs.js";
import { QUERY, searches, behindTargets, parsePanel, parseWindow, optionWindow, formatWindow, mergedTitle, ago } from "./prlist.js";

// What opens a link, by platform.
const WINDOW_KEY = "df.prs.window";

// The shipped Files and Changes panels' measures: a 14 px side inset all the way down (the list's 6 plus a row's 8),
// a line under the header, rows 28 px high, and their rounding: 7 px on a row's hover, 4 on a small control's. The
// panel's 10 px corners with a 1 px line round it.
const SIDE = 14;
const LIST_PAD = 6;
const ROW_H = 28;
const ROW_RADIUS = 7;
const CONTROL_RADIUS = 4;
const PANEL_RADIUS = 10;
const SECTION_GAP = 10;
// The list under the header is set at the shipped panels' 13 px; the header keeps the layout's 15.
const LIST_TEXT = 13;

const OPENERS = { macos: ["open"], linux: ["xdg-open"], windows: ["cmd", "/c", "start", ""] };

export default class PrPanel {
  init(_props, cx) {
    this.data = null;
    this.error = null;
    this.asked = undefined;
    this.busy = false;
    this.updatedAt = null;
    this.statusText = "";
    // What the box says. `override` is the last text that read as a window, or null (an empty box: the layout option
    // decides). `fetched` is the window the list was asked for.
    this.text = shared(WINDOW_KEY) ?? "";
    this.override = parseWindow(this.text);
    this.fetched = undefined;
    this.focused = false;
    this.placeholder = formatWindow(this.optionMs());
    this.input = this.makeInput(this.text);
    // Cheap: it asks nothing unless the tab is shown and the two minutes are up, and redraws only after an answer.
    cx.timer.every(5000, (cx) => { this.refresh(cx); this.relabel(cx); });
  }

  optionMs() {
    return optionWindow(layoutOptions().pr_merged_days);
  }

  /** The window in force: what was typed, else the layout option. */
  windowMs() {
    return this.override ?? this.optionMs();
  }

  // The placeholder is fixed when the state is made, so it is made again when the layout option changes it.
  makeInput(value) {
    const input = InputState.new({ value, placeholder: this.placeholder });
    input.on("change", (_event, cx) => this.typed(cx));
    input.on("submit", () => input.blur());
    input.on("focus", (_event, cx) => { this.focused = true; cx.notify(); });
    input.on("blur", (_event, cx) => { this.focused = false; cx.notify(); });
    return input;
  }

  typed(cx) {
    this.text = this.input.value();
    const typedMs = parseWindow(this.text);
    if (typedMs !== null || this.text.trim() === "") {
      this.override = typedMs;
      setShared(WINDOW_KEY, this.text.trim());
    }
    cx.notify();
  }

  /** What the row under the title says, as of now. Never blank: the row keeps one shape in every state. */
  status() {
    if (this.busy) return "asking GitHub";
    if (!this.updatedAt) return this.error ? "could not ask GitHub" : "waiting for GitHub";
    const age = ago(this.updatedAt, Date.now());
    return age === "0m" ? "updated just now" : `updated ${age} ago`;
  }

  // The age moves on without any new data: redraw only when its words change, once a minute at most.
  relabel(cx) {
    if (this.status() === this.statusText || !this.shown()) return;
    cx.notify();
  }

  /** The button's ask: now, not in two minutes. */
  refreshNow(cx) {
    this.asked = undefined;
    this.refresh(cx);
  }

  shown() {
    const tree = layout();
    const panel = find(tree, "panel");
    return Boolean(panel) && !panel.hidden && find(tree, "panel-body")?.active === "prs";
  }

  refresh(cx) {
    const options = layoutOptions();
    if (this.busy || !options.pr_panel || !this.shown()) return;
    const placeholder = formatWindow(this.optionMs());
    if (placeholder !== this.placeholder && !this.focused) {
      this.placeholder = placeholder;
      this.input.release();
      this.input = this.makeInput(this.text);
      cx.notify();
    }
    // A new window is asked for at once, once the box is left; otherwise every two minutes.
    if (this.fetched !== this.windowMs() && !this.focused) this.asked = undefined;
    if (!prDue(this.asked, Date.now())) return;
    this.busy = true;
    this.asked = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        const windowMs = this.windowMs();
        this.fetched = windowMs;
        const found = searches(now, windowMs);
        const answer = await exec("gh", ["api", "graphql", "-f", `query=${QUERY}`, "-f", `open=${found.open}`, "-f", `merged=${found.merged}`], { timeout: 30000 });
        // How far each base branch has moved on: a second ask, since it needs the first answer's branches. A failed one leaves the PRs reading as not behind.
        const targets = behindTargets(answer.stdout);
        const behinds = new Map();
        if (targets.length) {
          const moved = await exec("gh", behindRequest(targets), { timeout: 30000 }).catch(() => undefined);
          const counts = parseBehind(moved?.stdout ?? "", targets.length);
          targets.forEach((target, i) => { if (counts?.[i] !== null && counts?.[i] !== undefined) behinds.set(target.url, counts[i]); });
        }
        const data = parsePanel(answer.stdout, now, windowMs, behinds);
        if (data) { data.title = mergedTitle(windowMs); data.windowMs = windowMs; this.updatedAt = Date.now(); }
        if (data) { this.data = data; this.error = null; }
        else this.error = (answer.stderr || "gh gave no answer").split("\n")[0].trim().slice(0, 120);
      } catch {
        this.error = "gh did not run: is it installed and logged in?";
      } finally {
        this.busy = false;
      }
      cx.notify();
    });
  }

  open(url) {
    if (!url.startsWith("https://")) return;
    const [program, ...args] = OPENERS[window()?.platform] ?? OPENERS.macos;
    exec(program, [...args, url]).catch(() => {});
  }

  row(c, pr) {
    const ink = prInk(c, pr.state);
    return h_flex().id(`pr-${pr.kind}-${pr.repo}-${pr.number}`).h(ROW_H).flex_none().px(8).gap(8).items_center().rounded(ROW_RADIUS).whitespace_nowrap().cursor_pointer()
      .hover((s) => s.bg(c.CYAN))
      .on_click(() => this.open(pr.url))
      .tooltip(`${pr.repo} #${pr.number}: ${pr.title}`)
      .child(div().flex_none().text_color(ink).child(`#${pr.number}`))
      .child(div().flex_none().text_color(c.DGRAY).child(pr.repo))
      .child(div().flex_1().min_w(0).truncate().text_color(c.LGRAY).child(pr.title))
      .when(Boolean(pr.note), (el) => el.child(div().flex_none().text_color(ink).child(pr.note)));
  }

  // `above` is the room over the title: none for the first section.
  section(c, title, rows, empty, above) {
    return [
      div().h(CH).flex_none().px(8).mt(above).text_color(c.WHITE).child(title),
      ...(rows.length ? rows.map((pr) => this.row(c, pr)) : [div().h(CH).flex_none().px(8).text_color(c.DGRAY).child(empty)]),
    ];
  }

  render() {
    const c = pal();
    const on = layoutOptions().pr_panel === true;
    const body = !on
      ? [div().px(8).text_color(c.DGRAY).child("Turn on PRs panel in Settings, Look.")]
      : this.error && !this.data
        ? [div().px(8).text_color(c.LRED).child(this.error)]
        : !this.data
          ? [] // the row under the title says what is going on
          : [
              ...this.section(c, "Open", this.data.open, "No open pull requests.", 0),
              // A window of zero is no merged list at all.
              ...(this.data.windowMs === 0 ? [] : this.section(c, this.data.title ?? "Merged", this.data.merged, "None.", SECTION_GAP)),
              ...(this.error ? [div().px(8).text_color(c.LRED).child(this.error)] : []),
            ];
    this.statusText = this.status();
    const readable = this.text.trim() === "" || parseWindow(this.text) !== null;
    const edge = theme().border;
    return root(v_flex().size_full().min_h(0).overflow_hidden().rounded(PANEL_RADIUS).border_1().border_color(edge).bg(c.BLACK))
      .child(
        v_flex().flex_none().px(SIDE).py(6).border_b(1).border_color(edge)
          .child(
            h_flex().h(CH).flex_none().items_center().gap(8)
              .child(div().flex_none().text_color(c.WHITE).child("Pull requests"))
              .child(div().flex_1())
              .child(div().flex_none().text_color(c.DGRAY).child("Merged"))
              .child(
                div().id("pr-window").flex_none().w(72).h(CH).tooltip("How far back merged pull requests show: weeks, days, hours, like 1w 5d")
                  .child(Input.new(this.input).w(72).h(CH).px(4).rounded(CONTROL_RADIUS).bg(this.focused ? c.BLUE : c.BLACK).text_color(readable ? c.LGREEN : c.LRED)),
              )
              .when(on, (el) =>
                el.child(
                  div().id("pr-refresh").flex_none().px(4).mr(-4).rounded(CONTROL_RADIUS).cursor_pointer().text_color(c.DGRAY)
                    .hover((s) => s.bg(c.CYAN).text_color(c.WHITE)).tooltip("Ask GitHub again now")
                    .on_click((_e, cx) => this.refreshNow(cx)).child("[r]"),
                ),
              ),
          )
          .when(on, (el) =>
            el.child(
              // The words, then a spinner slot of a fixed width: the text keeps its place, and nothing moves when the spinner comes and goes.
              h_flex().h(CH).flex_none().items_center().gap(8)
                .child(div().min_w(0).truncate().text_color(c.DGRAY).child(this.statusText))
                .child(div().flex_none().w(GLYPH_W).h(CH).when(this.busy, (slot) => slot.child(spinner(c.LCYAN)))),
            ),
          ),
      )
      .child(v_flex().id("pr-list").flex_1().min_h(0).p(LIST_PAD).text_size(LIST_TEXT).overflow_y_scrollbar().mode("always").children(body));
  }
}
