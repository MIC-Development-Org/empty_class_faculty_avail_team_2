// VIT Chennai FFCS slot timetable (Mon–Fri): the FFCS "Default Table", which
// matches student VTOP timetables cell for cell. Shared by the page and the parser.
// Classes and rooms come from the Winter 2026-27 venue list.
//
// 12 columns per day; lunch sits between column 5 and 6. Theory and lab hours
// in the same column overlap but are not identical (e.g. 08:55 vs 08:50).
// A theory cell could hold two codes as "X/Y"; this grid has none.

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

export const PERIODS = {
  theory: [["08:00","08:50"],["08:55","09:45"],["09:50","10:40"],["10:45","11:35"],["11:40","12:30"],["12:35","13:25"],
           ["14:00","14:50"],["14:55","15:45"],["15:50","16:40"],["16:45","17:35"],["17:40","18:30"],["18:35","19:25"]],
  lab:    [["08:00","08:50"],["08:50","09:40"],["09:50","10:40"],["10:40","11:30"],["11:40","12:30"],["12:30","13:20"],
           ["14:00","14:50"],["14:50","15:40"],["15:50","16:40"],["16:40","17:30"],["17:40","18:30"],["18:30","19:20"]],
};

const L = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `L${a + i}`);
const T = (s) => s.split(" ").map((c) => (c === "-" ? null : c));

// Slot cell per column, per day. null = no theory slot in that column.
export const GRID = {
  Mon: { theory: T("A1 F1 D1 TB1 TG1 S11 A2 F2 D2 TB2 TG2 S3"),    lab: [...L(1, 6),   ...L(31, 36)] },
  Tue: { theory: T("B1 G1 E1 TC1 TAA1 - B2 G2 E2 TC2 TAA2 S1"),    lab: [...L(7, 12),  ...L(37, 42)] },
  Wed: { theory: T("C1 A1 F1 TD1 TBB1 - C2 A2 F2 TD2 TBB2 S4"),    lab: [...L(13, 18), ...L(43, 48)] },
  Thu: { theory: T("D1 B1 G1 TE1 TCC1 - D2 B2 G2 TE2 TCC2 S2"),    lab: [...L(19, 24), ...L(49, 54)] },
  Fri: { theory: T("E1 C1 TA1 TF1 TDD1 S15 E2 C2 TA2 TF2 TDD2 -"), lab: [...L(25, 30), ...L(55, 60)] },
};

// "X/Y" → ["X", "Y"]; null → []
export const cellSlots = (cell) => (cell ? cell.split("/") : []);

// Every slot code occupying column i on a day: theory cell + lab slot.
export const slotsAt = (day, i) => [...cellSlots(GRID[day].theory[i]), GRID[day].lab[i]];

// Every slot code that appears anywhere in the grid.
export const ALL_SLOTS = new Set(
  Object.values(GRID).flatMap((d) => [...d.theory.flatMap(cellSlots), ...d.lab])
);
