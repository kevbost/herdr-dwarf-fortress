// Role "agents": the agents as the game's unit list. Each row starts with the
// agent's creature glyph, the same character in the same color as on the map,
// then its name and what it is doing. Grouped or priority views; parents take
// their most urgent sub-agent's place.
// Forked from mods/agents (Herdr 0.1.19): everything but the drawing is the
// shipped code. The sidebar helpers it shared with other mods are in kit.js.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, exec, layoutOptions, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props } from "herdr";
import { CH, pal, root, narrow, toggleSidebar, glyphCell, spinner, menuRow, textButton, agentGlyphs, creatureInk, prInk } from "./kit.js";
import { tile } from "./tiles.js";
import { petChar } from "./glyphs.js";
import { isAsleep } from "./sleep.js";
import { isPathTitle, slashTitle } from "./titles.js";
import { parsePrs, prLabel, prDue, workDirs, pickDir, parseChecks, prState, behindRequest, parseBehind } from "./prs.js";

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = slashTitle(l?.title) ?? clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone (titles.js).
  const path = isPathTitle(l?.title);
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", hotkey: "p" },
  { id: "grouped", label: "Grouped by space", hotkey: "g" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
// A status as a DF color name: what a section header and a folded count are written in.
const STATUS_COLOR = { blocked: "LRED", done: "LGREEN", working: "LCYAN" };
// The columns after a row's PR number, in px of the 9 px wide letters: fixed, so the numbers line up.
const AGE_W = 3 * 9; // "<1m", "55m", or the pin button
const STATUS_W = 6 * 9; // "No Job", "Asleep"; "Needs you!" is wider and grows it
// The tree lines in front of a sub-agent, as box-drawing text.
const BRANCH = { "└": "└", "├": "├", "│": "│", "": " " };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export default class Agents {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    // Open PR numbers by folder -> branch; asked of gh only while the layout's "PR numbers" option is on.
    this.prs = new Map();
    this.branches = new Map();
    this.checks = new Map();
    this.behinds = new Map();
    this.repos = new Map();
    this.prAsked = new Map();
    this.prBusy = false;
    cx.timer.every(30000, (cx) => { this.refreshPrs(cx); cx.notify(); });
    this.refreshPrs(cx);
  }

  // `gh pr list` in each local agent folder that is due. A failed ask keeps the old answer.
  refreshPrs(cx) {
    if (this.prBusy || !layoutOptions().pr_numbers) return;
    const now = Date.now();
    const labels = new Map(terminals().map((t) => [t.address, t.labels]));
    const agentPanes = new Set(agents().map((a) => a.pane));
    const folders = [...new Set(panes().filter((p) => p.terminal && !p.terminal.includes("/") && agentPanes.has(p.pane)).flatMap((p) => workDirs(p, labels.get(p.terminal))))]
      .filter((cwd) => prDue(this.prAsked.get(cwd), now));
    if (!folders.length) return;
    this.prBusy = true;
    for (const cwd of folders) this.prAsked.set(cwd, now);
    cx.spawn(async (cx) => {
      try {
        await Promise.all(folders.map(async (cwd) => {
          try {
            const [r, b, common] = await Promise.all([
              exec("gh", ["pr", "list", "--state", "open", "--json", "number,url,baseRefName,headRefName,isCrossRepository,isDraft,mergeable,reviewDecision", "--limit", "100"], { cwd, timeout: 15000 }),
              exec("git", ["branch", "--show-current"], { cwd, timeout: 5000 }),
              exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, timeout: 5000 }),
            ]);
            if (common.code === 0) this.repos.set(cwd, common.stdout.trim());
            else this.repos.delete(cwd);
            if (r.code === 0) this.prs.set(cwd, parsePrs(r.stdout));
            if (b.code === 0) this.branches.set(cwd, b.stdout.trim());
            const pr = this.prs.get(cwd)?.get(this.branches.get(cwd));
            if (pr) {
              // Only the required checks count. Exit codes are not read: gh exits non-zero for a failed or pending one.
              const c = await exec("gh", ["pr", "checks", String(pr.number), "--required", "--json", "bucket"], { cwd, timeout: 15000 });
              this.checks.set(`${cwd}#${pr.number}`, /no required checks/i.test(`${c.stdout}${c.stderr}`) ? [] : parseChecks(c.stdout));
              // How far main has moved on. gh prints the answer even when it exits non-zero; text that is no answer keeps the old one.
              if (pr.owner && pr.name && pr.base) {
                const m = await exec("gh", behindRequest([pr]), { cwd, timeout: 15000 });
                const [behind] = parseBehind(m.stdout, 1) ?? [undefined];
                if (behind !== undefined) this.behinds.set(`${cwd}#${pr.number}`, behind);
              }
            }
          } catch {}
        }));
      } finally {
        this.prBusy = false;
      }
      cx.notify();
    });
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return a.since ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(c) {
    const on = sortOf().id;
    return root(v_flex().w_full().p(4).bg(c.BLACK))
      .child(div().h(CH).flex_none().text_color(c.WHITE).child("Sort agents"))
      .children(SORTS.map((s) => menuRow({ c, id: `sort-${s.id}`, hotkey: s.hotkey, label: s.label, selected: s.id === on })
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  // A sub-agent is drawn in its parent's dark color, on the map too.
  // `lead`: the columns of the space tree the agent hangs in, kept so its
  // sub-agents sit under it.
  subRow(c, s, shown, compact, parent, lead = "") {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .px(4)
      .h(CH)
      .flex_none()
      .gap(8)
      .items_center()
      .whitespace_nowrap()
      .when(on, (el) => el.bg(c.BLUE))
      .hover((s) => s.bg(c.CYAN))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .child(div().flex_none().text_color(c.DGRAY).child(`${lead} ${s.lines.map((l) => BRANCH[l] ?? " ").join("")}`))
      .child(glyphCell(petChar(k.address), parent?.dark ?? c.DGRAY))
      .child(div().flex_1().min_w(0).truncate().text_color(on ? c.WHITE : c.LGRAY).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(c, { status: st }, compact));
  }

  // What the agent is doing, as the unit list's job column. compact: a mark
  // only, where a header already says the state.
  status(c, a, compact = false) {
    if (a.status === "working") return spinner(c.LCYAN);
    if (a.status === "blocked") return div().flex_none().text_color(c.LRED).child(compact ? "!" : "Needs you!");
    if (a.status === "done") return compact ? glyphCell(tile("sun"), c.YELLOW) : div().flex_none().text_color(c.LGREEN).child("Done");
    // The game's job for a sleeper is "Asleep"; "No Job" is for idlers. The 30 s timer in init redraws this when the hour passes.
    if (isAsleep(a, Date.now())) return div().flex_none().text_color(c.DGRAY).child(compact ? "Z" : "Asleep");
    return div().flex_none().text_color(c.YELLOW).child(compact ? "" : "No Job");
  }

  render() {
    const c = pal();
    if (props()?.sortMenu) return this.sortMenu(c);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const glyphs = agentGlyphs(c);
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      const lead = !branch.has(a.address) ? "" : branch.get(a.address) === "├─" ? " │ " : "   ";
      return [r, ...subs.map((s) => this.subRow(c, s, shown, byPriority, glyphs.get(a.address), lead))];
    };

    // The fold mark; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .flex_none()
        .text_color(open ? c.DGRAY : (c[STATUS_COLOR[top]] ?? c.DGRAY))
        .cursor_pointer()
        .hover((s) => s.text_color(c.WHITE))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(open ? "v" : `>${subs.length}`);
    };

    // A row reads "space · detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const allPanes = panes();
    const leads = leadPanes(allPanes);
    const paneOf = new Map(allPanes.map((p) => [p.pane, p]));
    const prsOn = Boolean(layoutOptions().pr_numbers);
    const termLabels = new Map(all.map((t) => [t.address, t.labels]));
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    // The agent's creature: the character and ink the map draws it with.
    const creature = (a) => {
      const glyph = glyphs.get(a.address);
      if (!glyph) return glyphCell(" ", c.BLACK);
      const ink = creatureInk(c, glyph, a);
      return glyphCell(glyph.char, ink.color, ink.background);
    };

    const row = (a, i, subs = []) => {
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      const at = prsOn ? paneOf.get(a.pane) : null;
      // Where Claude cd'd to (the label), else the pane's folder.
      const dir = at ? pickDir(at, termLabels.get(at.terminal), this.repos) : null;
      const prBranch = dir ? this.branches.get(dir) ?? (dir === at.cwd ? at.branch : null) : null;
      const pr = dir ? prLabel(this.prs.get(dir), prBranch) : null;
      const prInfo = pr ? this.prs.get(dir).get(prBranch) : null;
      const ink = prInk(c, prState(prInfo && { ...prInfo, behind: this.behinds.get(`${dir}#${prInfo.number}`) ?? null }, this.checks.get(`${dir}#${prInfo?.number}`)));
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(CH)
          .px(4)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(c.CYAN))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .whitespace_nowrap()
          .tooltip(`${a.space_name || label(a)}: ${a.status}`)
          .child(div().flex_none().text_color(c.LGRAY).child(String(i + 1)))
          .child(creature(a))
          .child(div().flex_1().min_w(0).truncate().text_color(a.focused ? c.WHITE : a.status === "idle" ? c.DGRAY : c.LGRAY).child(a.space_name || label(a)))
          .child(h_flex().w(9).flex_none().items_center().justify_center().child(this.status(c, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = textButton(c, `pin-${a.address}`, isPinned ? "unpin" : "pin")
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        });
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const nameInk = a.focused ? c.WHITE : idle ? c.DGRAY : c.LGRAY;
      return h_flex()
        .id(`ag-${a.address}`)
        .px(4)
        .h(CH)
        .flex_none()
        .items_center()
        .gap(8)
        .whitespace_nowrap()
        .when(a.focused, (el) => el.bg(c.BLUE))
        .cursor_pointer()
        .hover((s) => s.bg(c.CYAN))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(branch.has(a.address), el => el.child(div().flex_none().text_color(c.DGRAY).child(` ${branch.get(a.address)}`)))
        .child(div().id(`agent-fold-${a.address}`).flex_none()
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(creature(a)))
        .child(h_flex().flex_1().min_w(0).gap(4).items_center()
          .child(div().min_w(0).when(full && Boolean(more), (el) => el.max_w(120)).truncate().text_color(nameInk).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(c.DGRAY).child(`· ${more}`))))
        .when(Boolean(machine), el => el.child(div().flex_none().text_color(c.DGRAY).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(Boolean(pr), el => el.child(div().flex_none().text_color(ink).child(pr)))
        .child(h_flex().flex_none().min_w(AGE_W).justify_end()
          .when(this.hovered === a.address, el => el.child(pin))
          .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_color(c.DGRAY).child(duration(now - when)))))
        .child(h_flex().flex_none().min_w(byPriority && !isPinned ? 9 : STATUS_W).justify_end().child(this.status(c, a, byPriority && !isPinned)));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // Grouped by space, each agent hangs under its group's header like a
    // worktree under its repo in the spaces list: `├─`, the last one `└─`.
    const branch = new Map();
    if (!collapsed && !byPriority) {
      for (const g of groups) g.members.forEach((a, n) => branch.set(a.address, n === g.members.length - 1 ? "└─" : "├─"));
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(4)
        .h(CH)
        .flex_none()
        .gap(8)
        .items_center()
        .whitespace_nowrap()
        .cursor_pointer()
        .hover((s) => s.bg(c.CYAN))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().min_w(0).truncate().text_color(c[STATUS_COLOR[g.status]] ?? c.DGRAY).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().flex_none().text_color(c.DGRAY).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(c, { status: top }, true)))
          .child(div().flex_none().text_color(c.DGRAY).child(">")));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return root(v_flex().size_full().min_h(0).bg(c.BLACK))
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(8)
            .h(CH)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_color(c.WHITE).child("Agents"))
            .child(
              textButton(c, "ag-sort", `[${sort.label}]`)
                .on_click(() => openOverlay({ mod: "df-classic", kind: "popup", width: 240, height: 68, props: { role: "agents", sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(8).text_color(c.DGRAY).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 4).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(CH)
            .flex_none()
            .items_center()
            .justify_center()
            .child(textButton(c, "collapse", "»").on_click(toggleSidebar)),
        ),
      );
  }
}
