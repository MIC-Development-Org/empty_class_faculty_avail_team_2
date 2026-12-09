// Parsing for the Winter 2026-27 venue list PDF ("VIT Chennai - Winter Semester
// 2026-27: Venues", from the final FFCS allocation). Used by
// scripts/parse-allocation.mjs and scripts/test-allocation.mjs.
//
// Row format:  ROOM CLASS_ID COURSE_CODE TITLE TYPE SLOT FACULTY SCHOOL
// e.g. "AB1-208 CH2026270501889 BCSE309P Cryptography and Network Security Lab LO L5+L6 RENUKA DEVI S SCOPE"
// Long titles wrap onto the next line, and occasionally so does the slot field.

import fs from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export const KEEP_BLOCKS = ["AB1", "AB2", "AB3", "AB4", "AB5", "ADB", "MAB3", "MAB4"];
export const TYPES = ["ETH", "ELA", "EPJ", "PJT", "EOP", "ESD", "TH", "LO", "SS", "OC"];
export const LAW_ROOMS = new Set(["001", "002", "003", "004", "005"]);

/* ───────────── PDF → text lines ───────────── */

export async function pdfLines(file) {
  const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const { items } = await (await doc.getPage(p)).getTextContent();
    const rows = new Map(); // y → items on that baseline
    for (const it of items) {
      if (!it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      rows.set(y, [...(rows.get(y) || []), { x: it.transform[4], s: it.str }]);
    }
    [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .forEach(([, row]) => lines.push(row.sort((a, b) => a.x - b.x).map((i) => i.s).join(" ").replace(/\s+/g, " ").trim()));
  }
  return { lines, pages: doc.numPages };
}

/* ───────────── rows ───────────── */

const ROW_RE = new RegExp(`^(\\S+(?: ?- ?\\S+)?) (CH\\d{13}) (\\S+) (.*) (${TYPES.join("|")}) ([A-Z0-9+]+) (.+) (\\S+)$`);
const isRow = (l) => /\bCH\d{13}\b/.test(l);
const isChrome = (l) => /^Room Class number/.test(l) || /^MIC Development Department/.test(l) || /^VIT Chennai - /.test(l) || /class entries across/.test(l);

// A slot field is cut off when it ends with "+" or with a code that has no digit
// while the others do ("M4+M5+M6+R4+R" → continued as "5+R6+U5+U6" on the next line).
const slotCut = (slot) => slot.endsWith("+") || (!/\d$/.test(slot) && /\d/.test(slot));

export function parseRow(line) {
  const m = line.match(ROW_RE);
  if (!m) return null;
  const [, rawRoom, classId, course, title, type, slot, faculty, school] = m;
  return { rawRoom, room: rawRoom.replace(/\s+/g, ""), classId, course, title: title.trim(), type, slotField: slot, faculty: faculty.trim(), school };
}

// Pair each row with the wrapped lines that follow it (title / slot continuations).
export function venueRows(lines) {
  const out = [], failed = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i])) continue;
    const row = parseRow(lines[i]);
    if (!row) { failed.push(lines[i]); continue; }
    const extra = [];
    for (let j = i + 1; j < lines.length && !isRow(lines[j]) && !isChrome(lines[j]); j++) extra.push(lines[j]);
    let slot = row.slotField, tok = null;
    if (slotCut(slot)) {
      tok = extra.flatMap((l) => l.split(" ")).find((t) => /^(\+|\d|[A-Z]+\d)[A-Z0-9+]*$/.test(t) && /\d/.test(t)) || null;
      if (tok) slot += tok.startsWith("+") && slot.endsWith("+") ? tok.slice(1) : tok;
      row.wrappedSlot = true;
    }
    // whatever else wrapped is the rest of the title
    const titleMore = extra.flatMap((l) => l.split(" ")).filter((t) => t !== tok).join(" ").trim();
    if (titleMore) row.title = `${row.title} ${titleMore}`;
    row.slots = slot === "NIL" ? ["NIL"] : slot.split("+").filter(Boolean);
    out.push(row);
  }
  return { rows: out, failed };
}

export const isLaw = (r) => r.course.startsWith("TLAW") || LAW_ROOMS.has(r.room) || r.slots.some((s) => s !== "NIL" && !/\d/.test(s));
