#!/usr/bin/env node
// Parse the VIT Chennai Winter 2026-27 venue list (PDF) into data/allocation.json.
//
//   npm run parse:allocation [-- path/to/venues.pdf]
//
// Row format: ROOM CLASS_ID COURSE_CODE TITLE TYPE SLOT FACULTY SCHOOL
// Slot codes are placed on days/times with lib/timetable.mjs. Codes that are not
// on that slot chart (I1–I10, M…, N…, R…, U…, AL…) can't be placed: those classes
// are listed as "unplaced" and their rooms are marked partial.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_SLOTS } from "../lib/timetable.mjs";
import { KEEP_BLOCKS, pdfLines, venueRows, isLaw } from "../lib/allocation-parser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDF = path.resolve(process.argv[2] || path.join(ROOT, "data/raw/Winter_2026-27_Venues.pdf"));
const OUT = path.join(ROOT, "data/allocation.json");
const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true });

const { lines, pages } = await pdfLines(PDF);
const head = lines.find((l) => /Semester \d{4}-\d{2}/.test(l)) || "";
const sem = head.match(/(Fall|Winter|Summer) Semester (\d{4}-\d{2})/);
const semName = sem ? `${sem[1]} ${sem[2]}` : "Unknown semester";
const declared = Number((lines.find((l) => /class entries across/.test(l)) || "").match(/(\d+) class entries/)?.[1] || 0);

const { rows, failed } = venueRows(lines);
const stats = { found: rows.length + failed.length, kept: 0, skipped: { NIL: 0, law: 0, otherBlock: 0 } };
const bookings = [], unplaced = [], otherBlocks = new Map(), lawOnly = new Map();

for (const r of rows) {
  if (r.room !== "NIL") { const t = lawOnly.get(r.room) || { law: 0, other: 0 }; t[isLaw(r) ? "law" : "other"]++; lawOnly.set(r.room, t); }
  if (r.room === "NIL" || r.slots.includes("NIL")) { stats.skipped.NIL++; continue; }
  if (isLaw(r)) { stats.skipped.law++; continue; }
  const block = r.room.split("-")[0];
  if (!KEEP_BLOCKS.includes(block)) { stats.skipped.otherBlock++; otherBlocks.set(r.room, (otherBlocks.get(r.room) || 0) + 1); continue; }
  stats.kept++;
  const known = r.slots.filter((s) => ALL_SLOTS.has(s));
  const unknown = r.slots.filter((s) => !ALL_SLOTS.has(s));
  const base = { room: r.room, course: r.course, title: r.title, type: r.type, classId: r.classId, faculty: r.faculty, school: r.school };
  if (known.length) bookings.push({ ...base, slots: known });
  if (unknown.length) unplaced.push({ ...base, slots: unknown, placed: known });
}

// Rooms: everything a kept class uses. A room with any unplaced class is "partial":
// it may be busy at times the slot chart can't show.
const roomMap = new Map();
for (const b of [...bookings, ...unplaced]) {
  if (!roomMap.has(b.room)) roomMap.set(b.room, { id: b.room, block: b.room.split("-")[0], lab: 0, theory: 0, partial: false });
}
for (const b of bookings) roomMap.get(b.room)[b.slots.some((s) => /^L\d+$/.test(s)) ? "lab" : "theory"]++;
for (const u of unplaced) roomMap.get(u.room).partial = true;
const rooms = [...roomMap.values()]
  .map((r) => ({ id: r.id, block: r.block, kind: r.lab && !r.theory ? "lab" : r.lab ? "both" : "theory", ...(r.partial ? { partial: true } : {}) }))
  .sort((a, b) => KEEP_BLOCKS.indexOf(a.block) - KEEP_BLOCKS.indexOf(b.block) || cmp(a.id, b.id));

const busy = {};
for (const b of bookings) for (const s of b.slots) (busy[s] ||= new Set()).add(b.room);
const busyBySlot = Object.fromEntries(Object.entries(busy).sort(([a], [b]) => cmp(a, b)).map(([s, set]) => [s, [...set].sort(cmp)]));

const out = {
  semester: semName,
  source: path.basename(PDF),
  coverage: { classes: stats.found, kept: stats.kept, unplaced: unplaced.length, partialRooms: rooms.filter((r) => r.partial).length },
  blocks: KEEP_BLOCKS.filter((b) => rooms.some((r) => r.block === b)),
  rooms,
  bookings,
  unplaced,
  busyBySlot,
};
// One record per line: small enough to ship to the browser, still diffable.
const J = JSON.stringify;
const body = Object.entries(out).map(([k, v]) =>
  Array.isArray(v) && typeof v[0] === "object" ? `${J(k)}: [\n  ${v.map((x) => J(x)).join(",\n  ")}\n]`
  : v && typeof v === "object" && !Array.isArray(v) ? `${J(k)}: {\n  ${Object.entries(v).map(([a, b]) => `${J(a)}: ${J(b)}`).join(",\n  ")}\n}`
  : `${J(k)}: ${J(v)}`);
fs.writeFileSync(OUT, `{\n${body.join(",\n")}\n}\n`);

/* ───────────── validation report ───────────── */

const say = (...a) => console.log(...a);
const hr = (t) => say(`\n── ${t} ${"─".repeat(Math.max(0, 60 - t.length))}`);
say(`Parsed ${path.relative(ROOT, PDF)} (${pages} pages) → ${path.relative(ROOT, OUT)}`);
say(`Semester: ${semName}`);

hr("Rows");
say(`found (lines with a class ID): ${stats.found}${declared ? `  (PDF says ${declared})` : ""}`);
say(`kept:                          ${stats.kept}`);
say(`skipped NIL room/slot:         ${stats.skipped.NIL}`);
say(`skipped law:                   ${stats.skipped.law}`);
say(`skipped other block:           ${stats.skipped.otherBlock}${otherBlocks.size ? "  (" + [...otherBlocks].map(([r, n]) => `${r}×${n}`).join(", ") + ")" : ""}`);
say(`failed to parse:               ${failed.length}`);
failed.forEach((l) => say(`  ✗ ${l}`));
const wrapped = rows.filter((r) => r.wrappedSlot);
say(`slot field wrapped onto next line (rejoined): ${wrapped.length}`);
wrapped.forEach((r) => say(`  ${r.classId} ${r.room} ${r.course}: ${r.slots.join("+")}`));

hr("Slot codes not on the slot chart");
const unk = new Map();
unplaced.forEach((u) => u.slots.forEach((s) => { const f = s.replace(/\d+$/, "#"); unk.set(f, (unk.get(f) || 0) + 1); }));
say(unplaced.length ? `${unplaced.length} classes have slots that can't be placed: ${[...unk].map(([f, n]) => `${f}×${n}`).join("  ")}` : "none");
say(`partial rooms (${rooms.filter((r) => r.partial).length}): ${rooms.filter((r) => r.partial).map((r) => r.id).join(" ")}`);
const usedSlots = new Set(bookings.flatMap((b) => b.slots));
say(`chart slots never used: ${[...ALL_SLOTS].filter((s) => !usedSlots.has(s)).sort(cmp).join(" ") || "none"}`);

hr("Rooms per block");
say("block   total  theory  lab  both  partial");
for (const b of KEEP_BLOCKS) {
  const rs = rooms.filter((r) => r.block === b);
  const n = (k, w) => String(rs.filter((r) => r.kind === k).length).padStart(w);
  say(`${b.padEnd(6)} ${String(rs.length).padStart(6)}  ${n("theory", 6)} ${n("lab", 4)} ${n("both", 5)}  ${String(rs.filter((r) => r.partial).length).padStart(7)}`);
}
say(`TOTAL  ${String(rooms.length).padStart(6)}`);
const onlyLaw = [...lawOnly].filter(([, t]) => t.law && !t.other).map(([r]) => r).sort(cmp);
say(`law-only rooms (excluded): ${onlyLaw.join(", ") || "none"}`);

hr("Room + slot clashes (different courses)");
const clash = new Map();
for (const b of bookings) for (const s of b.slots) { const k = `${b.room} ${s}`; clash.set(k, [...(clash.get(k) || []), b]); }
const real = [...clash].filter(([, v]) => new Set(v.map((b) => b.course)).size > 1).sort(([a], [b]) => cmp(a, b));
const shared = [...clash].filter(([, v]) => v.length > 1 && new Set(v.map((b) => b.course)).size === 1).length;
say(`${real.length} room+slot pairs with two different courses; ${shared} shared by the same course (e.g. labs with two faculty)`);
real.forEach(([k, v]) => say(`  ${k.padEnd(16)} ${v.map((b) => `${b.course}(${b.type}) ${b.faculty}`).join("  |  ")}`));

hr("Spot checks");
for (const id of ["AB1-208", "AB2-403", "AB1-102", "AB1-102L", "AB1-404A", "AB1-404B", "AB1-404P"]) {
  const bs = bookings.filter((b) => b.room === id);
  say(`${id}: ${bs.length} bookings${roomMap.get(id)?.partial ? " (partial)" : ""} — ${[...new Set(bs.flatMap((b) => b.slots))].sort(cmp).join(" ")}`);
}
