// Checks for the slot chart, the venue-list parser and data/allocation.json.
//
//   npm run test:allocation
//
// Part C re-reads the venue PDF with a second, independent row reader (token
// based, not the regex in lib/allocation-parser.mjs) and compares every class.
// The raw PDF is not committed: without data/raw/Winter_2026-27_Venues.pdf the
// PDF cross-checks are skipped and everything else still runs.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DAYS, PERIODS, GRID, ALL_SLOTS, cellSlots, slotsAt } from "../lib/timetable.mjs";
import { pdfLines, parseRow, venueRows, isLaw, TYPES } from "../lib/allocation-parser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDF = path.join(ROOT, "data/raw/Winter_2026-27_Venues.pdf");
const HAS_PDF = fs.existsSync(PDF);
const NEEDS_PDF = { skip: !HAS_PDF && `needs ${path.relative(ROOT, PDF)} (not committed; copy it there to run this check)` };
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, "data/allocation.json"), "utf8"));
const COLS = [...Array(12).keys()];
const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };

/* ───────────── A. Slot chart (FFCS Default Table = VTOP) ───────────── */

test("week runs Mon–Fri, in order", () => {
  assert.deepEqual(DAYS, ["Mon", "Tue", "Wed", "Thu", "Fri"]);
  assert.deepEqual(Object.keys(GRID), DAYS);
});

test("GRID matches the Default Table cell by cell", () => {
  // Second transcription of the Default Table, kept here so an accidental edit to GRID fails.
  const chart = {
    Mon: "A1 F1 D1 TB1 TG1 S11 A2 F2 D2 TB2 TG2 S3",
    Tue: "B1 G1 E1 TC1 TAA1 - B2 G2 E2 TC2 TAA2 S1",
    Wed: "C1 A1 F1 TD1 TBB1 - C2 A2 F2 TD2 TBB2 S4",
    Thu: "D1 B1 G1 TE1 TCC1 - D2 B2 G2 TE2 TCC2 S2",
    Fri: "E1 C1 TA1 TF1 TDD1 S15 E2 C2 TA2 TF2 TDD2 -",
  };
  const labStart = { Mon: [1, 31], Tue: [7, 37], Wed: [13, 43], Thu: [19, 49], Fri: [25, 55] };
  for (const d of DAYS) {
    assert.equal(GRID[d].theory.map((c) => c ?? "-").join(" "), chart[d], `${d} theory`);
    const [am, pm] = labStart[d];
    assert.deepEqual(GRID[d].lab, [...COLS.slice(0, 6).map((i) => `L${am + i}`), ...COLS.slice(0, 6).map((i) => `L${pm + i}`)], `${d} lab`);
  }
  assert.deepEqual(PERIODS.theory.map((p) => p.join("-")), ["08:00-08:50","08:55-09:45","09:50-10:40","10:45-11:35","11:40-12:30","12:35-13:25","14:00-14:50","14:55-15:45","15:50-16:40","16:45-17:35","17:40-18:30","18:35-19:25"]);
  assert.deepEqual(PERIODS.lab.map((p) => p.join("-")), ["08:00-08:50","08:50-09:40","09:50-10:40","10:40-11:30","11:40-12:30","12:30-13:20","14:00-14:50","14:50-15:40","15:50-16:40","16:40-17:30","17:40-18:30","18:30-19:20"]);
});

test("L1–L60 each appear exactly once in the week", () => {
  const labs = DAYS.flatMap((d) => GRID[d].lab).sort();
  assert.deepEqual(labs, Array.from({ length: 60 }, (_, i) => `L${i + 1}`).sort());
});

test("slot frequencies: A1–G2 twice a week, tutorial slots once", () => {
  const n = {};
  DAYS.forEach((d) => GRID[d].theory.flatMap(cellSlots).forEach((s) => (n[s] = (n[s] || 0) + 1)));
  for (const s of "A1 B1 C1 D1 E1 F1 G1 A2 B2 C2 D2 E2 F2 G2".split(" ")) assert.equal(n[s], 2, s);
  for (const s of "S1 S2 S3 S4 S11 S15".split(" ")) assert.equal(n[s], 1, s);
  for (const s of "TA1 TB1 TC1 TD1 TE1 TF1 TG1 TAA1 TBB1 TCC1 TDD1".split(" ")) {
    assert.equal(n[s], 1, s);
    assert.equal(n[s.replace(/1$/, "2")], 1, s.replace(/1$/, "2"));
  }
});

test("period times: increasing, no overlaps, lunch between column 5 and 6", () => {
  for (const kind of ["theory", "lab"]) {
    const ps = PERIODS[kind];
    ps.forEach(([s, e]) => assert.ok(toMin(s) < toMin(e), `${kind} ${s}-${e}`));
    for (let i = 1; i < ps.length; i++) assert.ok(toMin(ps[i - 1][1]) <= toMin(ps[i][0]), `${kind} ${ps[i - 1]} → ${ps[i]}`);
    assert.ok(toMin(ps[5][1]) <= toMin("14:00") && toMin(ps[6][0]) === toMin("14:00"), `${kind} lunch`);
  }
  COLS.forEach((i) => {
    const [ts, te] = PERIODS.theory[i].map(toMin), [ls, le] = PERIODS.lab[i].map(toMin);
    assert.ok(ts < le && ls < te, `column ${i}`);
  });
});

test("slotsAt joins the theory slot and the lab slot", () => {
  assert.deepEqual(slotsAt("Mon", 0), ["A1", "L1"]);
  assert.deepEqual(slotsAt("Tue", 5), ["L12"]); // "-" theory cell
  assert.deepEqual(slotsAt("Fri", 11), ["L60"]); // "-" theory cell
  assert.deepEqual(slotsAt("Mon", 11), ["S3", "L36"]);
});

/* ───────────── B. Parser units ───────────── */

test("parseRow reads every field", () => {
  const r = parseRow("AB1-208 CH2026270501889 BCSE309P Cryptography and Network Security Lab LO L5+L6 RENUKA DEVI S SCOPE");
  assert.deepEqual([r.room, r.classId, r.course, r.title, r.type, r.slotField, r.faculty, r.school],
    ["AB1-208", "CH2026270501889", "BCSE309P", "Cryptography and Network Security Lab", "LO", "L5+L6", "RENUKA DEVI S", "SCOPE"]);
  assert.equal(parseRow("NIL CH2026270503404 BACHY101 Environmental Sciences OC NIL KIRAN KUMAR TADI SAS").room, "NIL");
  assert.equal(parseRow("AB3 - 412 CH2026270500001 BXXX101 Title TH A1+TA1 SOME ONE SCOPE").room, "AB3-412"); // spaced room
  assert.equal(parseRow("AB3-512 CH2026270503418 UAMMA105 Graphic Design I ESD U1+U2 THOMAS SMILES K VSMART").type, "ESD");
});

test("venueRows rejoins wrapped titles and slot fields", () => {
  const { rows, failed } = venueRows([
    "ADB-801 CH2026270501811 UAFSD205 Design Studio II: Components Construction and Kids LO M4+M5+M6+R4+R JESICA ROSHIMA A VFIT",
    "Wear 5+R6+U5+U6",
    "ADB-801 CH2026270501823 FSD2003 Childrens wear and Womens wear LO I1+I2+I3+M1+M2+ RAJESH KUMAR K VFIT",
    "M3+N3+N4",
    "AB1-209 CH2026270501654 BACSE205 Fundamentals of Artificial Intelligence and Machine ELA L15+L16 RAJESH M SCOPE",
    "Learning",
    "MIC Development Department Page 7",
  ]);
  assert.equal(failed.length, 0);
  assert.deepEqual(rows[0].slots, ["M4", "M5", "M6", "R4", "R5", "R6", "U5", "U6"]);
  assert.equal(rows[0].title, "Design Studio II: Components Construction and Kids Wear");
  assert.deepEqual(rows[1].slots, ["I1", "I2", "I3", "M1", "M2", "M3", "N3", "N4"]);
  assert.equal(rows[2].title, "Fundamentals of Artificial Intelligence and Machine Learning");
  assert.deepEqual(rows[2].slots, ["L15", "L16"]);
});

test("law rule: TLAW courses, rooms 001–005, slots without digits", () => {
  const r = (course, room, slots) => ({ course, room, slots });
  assert.ok(isLaw(r("TLAW202L", "AB5-105", ["E", "TE", "TEE"])));
  assert.ok(isLaw(r("BXXX101", "003", ["L1", "L2"])));
  assert.ok(isLaw(r("TFRE101L", "AB5-105", ["TCCC", "TDDD"])));
  assert.ok(!isLaw(r("BCSE309P", "AB1-208", ["L5", "L6"])));
});

/* ───────────── C. Data vs PDF (independent read) ───────────── */

let ROWS; // classId → { room, course, slots }
before(async () => {
  if (!HAS_PDF) return;
  const { lines } = await pdfLines(PDF);
  ROWS = new Map();
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].split(" ");
    const k = t.findIndex((x) => /^CH\d{13}$/.test(x));
    if (k < 0) continue;
    const room = t.slice(0, k).join("");
    // type = last known type token that is followed by a slot-shaped token
    let ty = -1;
    for (let j = t.length - 2; j > k + 1; j--) if (TYPES.includes(t[j]) && /^(NIL|[A-Z0-9+]+)$/.test(t[j + 1]) && /\d|NIL|\+/.test(t[j + 1])) { ty = j; break; }
    if (ty < 0) for (let j = t.length - 2; j > k + 1; j--) if (TYPES.includes(t[j])) { ty = j; break; }
    let slot = t[ty + 1];
    if (/\+$/.test(slot) || (!/\d$/.test(slot) && /\d/.test(slot))) {
      const cont = (lines[i + 1] || "").split(" ").find((x) => /\d/.test(x) && /^[+\dA-Z][A-Z0-9+]*$/.test(x));
      slot += cont;
    }
    assert.ok(!ROWS.has(t[k]), `duplicate class ID ${t[k]}`);
    ROWS.set(t[k], { room, course: t[k + 1], slots: slot === "NIL" ? ["NIL"] : slot.split("+").filter(Boolean) });
  }
});

const kept = () => [...ROWS].filter(([, r]) => r.room !== "NIL" && !r.slots.includes("NIL") && !isLaw(r));

test("row counts add up: 3530 rows = kept + NIL + law", NEEDS_PDF, () => {
  assert.equal(ROWS.size, 3530);
  assert.equal(DATA.coverage.classes, 3530);
  const nil = [...ROWS.values()].filter((r) => r.room === "NIL" || r.slots.includes("NIL")).length;
  const law = [...ROWS.values()].filter((r) => r.room !== "NIL" && !r.slots.includes("NIL") && isLaw(r)).length;
  assert.equal(kept().length + nil + law, ROWS.size);
  assert.equal(DATA.coverage.kept, kept().length);
});

test("every kept class matches the PDF: room, course, and all slots (placed + unplaced)", NEEDS_PDF, () => {
  const placed = new Map(DATA.bookings.map((b) => [b.classId, b]));
  const unplaced = new Map(DATA.unplaced.map((u) => [u.classId, u]));
  for (const [id, r] of kept()) {
    const b = placed.get(id), u = unplaced.get(id);
    assert.ok(b || u, `missing ${id}`);
    assert.equal((b || u).room, r.room, `${id} room`);
    assert.equal((b || u).course, r.course, `${id} course`);
    assert.deepEqual([...(b?.slots || []), ...(u?.slots || [])].sort(), [...r.slots].sort(), `${id} slots`);
  }
  assert.equal(placed.size, DATA.bookings.length, "class IDs unique in bookings");
});

test("placed slots are all on the chart; unplaced ones never are", () => {
  DATA.bookings.forEach((b) => b.slots.forEach((s) => assert.ok(ALL_SLOTS.has(s), `${b.classId} ${s}`)));
  DATA.unplaced.forEach((u) => u.slots.forEach((s) => assert.ok(!ALL_SLOTS.has(s), `${u.classId} ${s}`)));
});

test("no law data and no NIL in the output", () => {
  for (const b of [...DATA.bookings, ...DATA.unplaced]) {
    assert.ok(!b.course.startsWith("TLAW"), b.classId);
    assert.ok(!/^00\d$/.test(b.room) && b.room !== "NIL", b.classId);
    assert.ok(!isLaw(b), b.classId);
  }
});

test("law-only rooms are not listed", NEEDS_PDF, () => {
  const lawRooms = new Set([...ROWS.values()].filter(isLaw).map((r) => r.room));
  kept().forEach(([, r]) => lawRooms.delete(r.room));
  for (const r of DATA.rooms) assert.ok(!lawRooms.has(r.id), `law-only room listed: ${r.id}`);
});

test("room list: exactly the rooms kept classes use; valid IDs, kind and partial flag", () => {
  const used = new Set([...DATA.bookings, ...DATA.unplaced].map((b) => b.room));
  assert.deepEqual(new Set(DATA.rooms.map((r) => r.id)), used);
  assert.equal(DATA.rooms.length, used.size, "no duplicate rooms");
  const partial = new Set(DATA.unplaced.map((u) => u.room));
  for (const r of DATA.rooms) {
    assert.match(r.id, /^(AB[1-5]|ADB|MAB[34])-(\d{3}|G\d{2})[A-Z]?$/);
    assert.equal(r.block, r.id.split("-")[0]);
    assert.equal(!!r.partial, partial.has(r.id), `${r.id} partial`);
    const bs = DATA.bookings.filter((b) => b.room === r.id);
    const lab = bs.filter((b) => b.slots.some((s) => s.startsWith("L"))).length;
    assert.equal(r.kind, lab && lab === bs.length ? "lab" : lab ? "both" : "theory", r.id);
  }
});

test("busyBySlot equals bookings regrouped by slot", () => {
  const exp = {};
  DATA.bookings.forEach((b) => b.slots.forEach((s) => (exp[s] ||= new Set()).add(b.room)));
  assert.deepEqual(Object.keys(DATA.busyBySlot).sort(), Object.keys(exp).sort());
  for (const s in exp) assert.deepEqual(new Set(DATA.busyBySlot[s]), exp[s], s);
});

test("spot checks", () => {
  const of = (id) => DATA.bookings.filter((b) => b.room === id);
  assert.equal(of("AB1-102L").length, 26);
  assert.equal(of("AB1-404B").length, 20);
  assert.equal(of("AB2-403").length, 13);
  assert.ok(of("AB1-208").some((b) => b.course === "BCSE309P" && b.slots.join("+") === "L5+L6"));
  assert.ok(DATA.rooms.find((r) => r.id === "AB1-102")?.partial); // only I/M/N/R/U classes
  assert.ok(!DATA.blocks.includes("AB5")); // every AB5 room is law-only this semester
});

/* ───────────── D. What the page shows ───────────── */

test("the venue list fits the chart: no room hosts two different courses in the same hour", NEEDS_PDF, () => {
  for (const d of DAYS) for (const i of COLS) {
    const byRoom = new Map();
    for (const [, r] of kept()) if (r.slots.some((s) => slotsAt(d, i).includes(s)))
      byRoom.set(r.room, new Set([...(byRoom.get(r.room) || []), r.course]));
    for (const [room, courses] of byRoom) assert.equal(courses.size, 1, `${room} ${d} col ${i}: ${[...courses].join(", ")}`);
  }
});

test("free-room counts for every day × period agree with the PDF", NEEDS_PDF, () => {
  const BY_SLOT = new Map();
  DATA.bookings.forEach((b) => b.slots.forEach((s) => BY_SLOT.set(s, [...(BY_SLOT.get(s) || []), b])));
  const table = [];
  for (const d of DAYS) {
    const row = [];
    for (const i of COLS) {
      // same computation as FreeRooms in app/freeclasses/page.jsx
      const busy = new Set(slotsAt(d, i).flatMap((s) => (BY_SLOT.get(s) || []).map((a) => a.room)));
      const want = new Set(slotsAt(d, i));
      const pdfBusy = new Set(kept().filter(([, r]) => r.slots.some((s) => want.has(s))).map(([, r]) => r.room));
      assert.deepEqual(busy, pdfBusy, `${d} col ${i}`);
      row.push(DATA.rooms.filter((r) => !busy.has(r.id)).length);
    }
    table.push(`${d}  ${row.map((n) => String(n).padStart(6)).join("")}`);
  }
  console.log(`\nfree rooms (of ${DATA.rooms.length}) by day × period\n     ${COLS.map((i) => PERIODS.theory[i][0].padStart(6)).join("")}\n${table.join("\n")}`);
});
