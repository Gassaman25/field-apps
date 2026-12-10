import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  STORAGE_KEY,
  CANOPY_PRESETS,
  DROP_CSV_HEADERS,
  buildCsv,
  buildFieldReport,
  combineCrop,
  computeBlockMetrics,
  computeSpacingStats,
  computeYieldMetrics,
  treeKg,
  treeMethod,
  loadStoredState,
  parseCanopyFraction,
} from "../public/macadamia-counter/model.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const snapshot = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/macadamia-v2-snapshot.json"), "utf8"));

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(
    actual != null && expected != null && Math.abs(actual - expected) <= tolerance,
    `${actual} is not within ${tolerance} of ${expected}`,
  );
}

function spacedBlock(overrides = {}) {
  return {
    name: "North",
    cultivar: "A203",
    areaHa: 8,
    calcMethod: "under_canopy",
    rowSpacingM: 8,
    treeSpacingM: 4,
    canopyWidthM: 4,
    quadratM2: 1,
    nutWeightG: 5,
    samples: [
      { count: 10, side: "Both", note: "", time: "08:00" },
      { count: 10, side: "Both", note: "", time: "08:05" },
    ],
    yieldTrees: [],
    ...overrides,
  };
}

test("8 m by 4 m spacing is 312.5 trees per hectare", () => {
  const spacing = computeSpacingStats(8, 4, 4);
  assert.equal(spacing.treesPerHa, 312.5);
  assert.equal(spacing.canopyCoverPct, 50);
  assert.equal(spacing.effectiveCanopyM2PerHa, 5000);
});

test("under-canopy drop loss is unchanged by the yield work", () => {
  const metrics = computeBlockMetrics(spacedBlock());
  assert.equal(metrics.nutsPerM2, 10);
  assert.equal(metrics.lossPerHaKg, 250);
  assert.equal(metrics.totalLossTonnes, 2);
});

test("on-tree yield is mean nuts per tree times trees per hectare times NIS weight", () => {
  const metrics = computeYieldMetrics(spacedBlock({
    yieldTrees: [
      { count: 100, fraction: 1, multiplier: 1 },
      { count: 120, fraction: 1, multiplier: 1 },
      { count: 80, fraction: 1, multiplier: 1 },
    ],
  }));
  assert.equal(metrics.n, 3);
  assert.equal(metrics.meanNutsPerTree, 100);
  close(metrics.sd, 0.1);
  close(metrics.se, 0.1 / Math.sqrt(3));
  assert.equal(metrics.treesPerHa, 312.5);
  assert.equal(metrics.kgPerTree, 0.5);
  assert.equal(metrics.kgPerHa, 156.25);
  assert.equal(metrics.tPerHa, 0.15625);
  assert.equal(metrics.blockTonnes, 1.25);
  close(metrics.tPerHaLow, Math.max(0, metrics.kgPerTree - 2 * metrics.se) * 312.5 / 1000);
  close(metrics.tPerHaHigh, (metrics.kgPerTree + 2 * metrics.se) * 312.5 / 1000);
  assert.equal(metrics.blockTonnesLow, metrics.tPerHaLow * 8);
});

test("a quarter of the canopy counted is multiplied by 4", () => {
  const quarter = CANOPY_PRESETS.find((preset) => preset.id === "1/4");
  assert.equal(quarter.multiplier, 4);
  const metrics = computeYieldMetrics(spacedBlock({
    yieldTrees: [
      { count: 40, fraction: 1, multiplier: 1 },
      { count: 10, fraction: quarter.fraction, multiplier: quarter.multiplier },
    ],
  }));
  assert.equal(metrics.meanNutsPerTree, 40);
  assert.equal(metrics.sd, 0);
  assert.equal(metrics.tPerHaLow, metrics.tPerHa);
  assert.equal(metrics.tPerHaHigh, metrics.tPerHa);
});

test("canopy width does not change the yield, and a single tree has no range yet", () => {
  const narrow = computeYieldMetrics(spacedBlock({
    canopyWidthM: 2,
    yieldTrees: [{ count: 100, fraction: 1, multiplier: 1 }],
  }));
  const wide = computeYieldMetrics(spacedBlock({
    canopyWidthM: 7,
    yieldTrees: [{ count: 100, fraction: 1, multiplier: 1 }],
  }));
  assert.equal(narrow.tPerHa, wide.tPerHa);
  assert.equal(narrow.n, 1);
  assert.equal(narrow.sd, null);
  assert.equal(narrow.se, null);
  assert.equal(narrow.tPerHaLow, null);
  assert.equal(computeYieldMetrics(spacedBlock({ treeSpacingM: 5, yieldTrees: [{ count: 100, multiplier: 1 }] })).treesPerHa, 250);
});

test("the range does not go below zero, and nut weight is shared with drop", () => {
  const metrics = computeYieldMetrics(spacedBlock({
    yieldTrees: [
      { count: 0, multiplier: 1, fraction: 1 },
      { count: 30, multiplier: 1, fraction: 1 },
    ],
  }));
  assert.equal(metrics.tPerHaLow, 0);
  assert.ok(metrics.tPerHaHigh > metrics.tPerHa);

  const light = computeYieldMetrics(spacedBlock({ yieldTrees: [{ count: 100, multiplier: 1 }] }), 5);
  const heavy = computeYieldMetrics(spacedBlock({ yieldTrees: [{ count: 100, multiplier: 1 }] }), 10);
  assert.equal(heavy.tPerHa, light.tPerHa * 2);
  const dropLight = computeBlockMetrics(spacedBlock(), 5);
  const dropHeavy = computeBlockMetrics(spacedBlock(), 10);
  assert.equal(dropHeavy.lossPerHaKg, dropLight.lossPerHaKg * 2);
  assert.equal(light.nutWeightG, dropLight.nutWeightG);
});

test("missing area omits block tonnes, and an empty count is not a zero crop", () => {
  const metrics = computeYieldMetrics(spacedBlock({
    areaHa: null,
    yieldTrees: [{ count: 100, multiplier: 1, fraction: 1 }],
  }));
  assert.equal(metrics.tPerHa, 0.15625);
  assert.equal(metrics.blockTonnes, null);
  const empty = computeYieldMetrics(spacedBlock());
  assert.equal(empty.n, 0);
  assert.equal(empty.tPerHa, null);
  assert.equal(empty.blockTonnes, null);
  assert.equal(combineCrop(computeBlockMetrics(spacedBlock()), empty), null);
});

test("total crop adds on-tree yield to dropped nuts", () => {
  const block = spacedBlock({
    yieldTrees: [
      { count: 100, fraction: 1, multiplier: 1 },
      { count: 100, fraction: 1, multiplier: 1 },
    ],
  });
  const crop = combineCrop(computeBlockMetrics(block), computeYieldMetrics(block));
  assert.equal(crop.dropTHa, 0.25);
  assert.equal(crop.yieldTHa, 0.15625);
  assert.equal(crop.totalTHa, 0.40625);
  close(crop.dropPct, 61.53846153846154, 1e-9);
  assert.equal(crop.dropTonnes, 2);
  assert.equal(crop.yieldTonnes, 1.25);
  assert.equal(crop.totalTonnes, 3.25);
});

test("a tree with no method is a nut count, and an estimate uses its kilograms", () => {
  const counted = { count: 80, multiplier: 2, fraction: 0.5 };
  assert.equal(treeMethod(counted), "count");
  assert.equal(treeKg(counted, 5), 0.8);
  const legacy = { count: 100, multiplier: 1 };
  assert.equal(treeMethod(legacy), "count");
  assert.equal(treeKg(legacy, 5), 0.5);
  const estimate = { method: "estimate", kgPerTree: 2.5 };
  assert.equal(treeMethod(estimate), "estimate");
  assert.equal(treeKg(estimate, 9), 2.5);
});

test("estimate-only and mixed blocks average kilograms per tree", () => {
  const estimates = computeYieldMetrics(spacedBlock({
    yieldTrees: [
      { method: "estimate", kgPerTree: 1 },
      { method: "estimate", kgPerTree: 3 },
    ],
  }));
  assert.equal(estimates.hasEstimate, true);
  assert.equal(estimates.countedTrees, 0);
  assert.equal(estimates.meanNutsPerTree, null);
  assert.equal(estimates.kgPerTree, 2);
  assert.equal(estimates.kgPerHa, 625);
  assert.equal(estimates.tPerHa, 0.625);
  assert.equal(estimates.blockTonnes, 5);
  assert.equal(estimates.tPerHaLow, 0);
  close(estimates.tPerHaHigh, 1.25);

  const mixed = computeYieldMetrics(spacedBlock({
    yieldTrees: [
      { method: "count", count: 200, multiplier: 1, fraction: 1 },
      { method: "estimate", kgPerTree: 3 },
    ],
  }));
  assert.equal(mixed.hasEstimate, true);
  assert.equal(mixed.meanNutsPerTree, 200);
  assert.equal(mixed.kgPerTree, 2);
  assert.equal(mixed.kgPerHa, 625);
  assert.equal(mixed.tPerHa, 0.625);
  assert.equal(mixed.blockTonnes, 5);
  assert.equal(treeKg({ count: 200, multiplier: 1 }, 5), 1);
  const csv = buildCsv({ blocks: [spacedBlock({
    yieldTrees: [{ method: "estimate", kgPerTree: 2.5, note: "eye", time: "11:00" }],
  })] });
  assert.match(csv, /"Method","Tree_Kg"/);
  assert.match(csv, /"estimate","2\.500"/);
  assert.equal(csv.split("\n")[0], DROP_CSV_HEADERS.map((cell) => `"${cell}"`).join(","));
});

test("a typed canopy fraction becomes a multiplier", () => {
  assert.deepEqual(parseCanopyFraction("1/4"), { fraction: 0.25, multiplier: 4 });
  assert.deepEqual(parseCanopyFraction("1/3"), { fraction: 1 / 3, multiplier: 3 });
  assert.equal(parseCanopyFraction("0.2").multiplier, 5);
  assert.equal(parseCanopyFraction("2/5").multiplier, 2.5);
  assert.equal(parseCanopyFraction("5/4"), null);
  assert.equal(parseCanopyFraction("0"), null);
  assert.equal(parseCanopyFraction(""), null);
});

test("a v2 snapshot without yield fields keeps every drop value", () => {
  const before = structuredClone(snapshot);
  const loaded = loadStoredState(snapshot);
  assert.deepEqual(snapshot, before);
  assert.equal(STORAGE_KEY, "macadamia_field_tracker_v2");
  assert.equal(loaded.schemaVersion, 3);
  assert.equal(loaded.assessMode, null);
  assert.deepEqual(loaded.yieldTrees, undefined);
  for (const key of Object.keys(before)) {
    if (key === "blocks") continue;
    assert.deepEqual(loaded[key], before[key], key);
  }
  assert.equal(loaded.blocks.length, before.blocks.length);
  before.blocks.forEach((block, index) => {
    const next = loaded.blocks[index];
    for (const key of Object.keys(block)) {
      assert.deepEqual(next[key], block[key], key);
    }
    assert.equal(JSON.stringify(next.samples), JSON.stringify(block.samples));
    assert.deepEqual(next.yieldTrees, []);
  });
  assert.equal(loaded.blocks[1].scoutNote, "keep me");
  assert.equal(loaded.deviceLabel, "keep-me-too");
  assert.equal(loaded.currentCount, 4);
  assert.deepEqual(loaded.currentGps, before.currentGps);

  const originalMetrics = computeBlockMetrics(before.blocks[0]);
  const migratedMetrics = computeBlockMetrics(loaded.blocks[0]);
  assert.equal(migratedMetrics.sampleCount, 2);
  assert.equal(migratedMetrics.totalNuts, 23);
  assert.equal(migratedMetrics.avgNutsPerTree, originalMetrics.avgNutsPerTree);
  assert.equal(migratedMetrics.lossPerHaKg, originalMetrics.lossPerHaKg);
  assert.equal(migratedMetrics.totalLossTonnes, originalMetrics.totalLossTonnes);
  assert.equal(computeYieldMetrics(loaded.blocks[0]).n, 0);
});

test("loading the migrated state again still keeps the drop samples and any yield trees", () => {
  const once = loadStoredState(snapshot);
  once.assessMode = "yield";
  once.blocks[0].yieldTrees = [{
    id: "y1",
    count: 10,
    fraction: 1,
    multiplier: 1,
    note: "row 2",
    time: "09:00",
    gps: { lat: -24.87, lng: 152.35, accuracyM: 6 },
  }];
  const again = loadStoredState(JSON.parse(JSON.stringify(once)));
  assert.equal(again.assessMode, "yield");
  assert.equal(again.blocks[0].yieldTrees[0].note, "row 2");
  assert.deepEqual(again.blocks[0].yieldTrees[0].gps, { lat: -24.87, lng: 152.35, accuracyM: 6 });
  assert.equal(again.blocks[0].samples[0].id, "s-100");
  assert.equal(again.blocks[0].samples[0].count, 14);
  assert.equal(again.blocks[0].samples[0].gps.lat, -24.86611);
  assert.equal(again.blocks[1].samples.length, 0);
  assert.equal(again.blocks[1].scoutNote, "keep me");
  assert.equal(again.deviceLabel, "keep-me-too");
});

test("drop CSV columns stay put, and yield is a separate section", () => {
  const block = spacedBlock({
    samples: [{
      count: 14,
      side: "Left",
      note: 'Row 4, "wind"',
      time: "07:41",
      gps: { lat: -24.86611, lng: 152.34892, accuracyM: 4.6 },
    }],
    calcMethod: "per_tree",
    cultivar: "741",
    areaHa: 6.5,
    nutWeightG: 6,
  });
  const dropOnly = buildCsv({ blocks: [{ ...block, yieldTrees: [] }] });
  assert.equal(dropOnly.split("\n")[0], DROP_CSV_HEADERS.map((cell) => `"${cell}"`).join(","));
  assert.equal(dropOnly.includes("\n\"YIELD\""), false);
  const parsed = parseCsv(dropOnly);
  assert.equal(parsed[0].length, 20);
  assert.deepEqual(parsed[1], [
    "North", "741", "Per-Tree Count", "6.5", "8", "4", "312.5", "4", "1", "6",
    "1", "14", "Left", "-24.866110", "152.348920", "5", 'Row 4, "wind"', "07:41", "52.5", "0.341",
  ]);

  const withYield = buildCsv({
    blocks: [{
      ...block,
      yieldTrees: [{ count: 25, fraction: 0.25, multiplier: 4, note: "marked quarter", time: "10:00" }],
    }],
  });
  assert.equal(withYield.slice(0, dropOnly.length), dropOnly);
  assert.match(withYield, /\n"YIELD"\n/);
  assert.match(withYield, /"1\/4"/);
  assert.match(withYield, /"100"/);
  assert.match(withYield, /\n"TOTAL_CROP"\n/);
  const crop = parseCsv(withYield.slice(withYield.indexOf('"TOTAL_CROP"'))).find((row) => row[0] === "North");
  assert.equal(crop[4].endsWith("%") ? crop[4] : crop[4], crop[4]);
  assert.ok(Number(crop[4]) > 0);
});

test("the field report keeps the drop wording and adds the yield-loss share", () => {
  const block = spacedBlock({
    yieldTrees: [
      { count: 100, fraction: 1, multiplier: 1 },
      { count: 100, fraction: 1, multiplier: 1 },
    ],
  });
  const date = "9 Dec 2026";
  const dropOnly = buildFieldReport({ blocks: [{ ...block, yieldTrees: [] }] }, date);
  const both = buildFieldReport({ blocks: [block] }, date);
  assert.equal(both.split("\n").slice(0, dropOnly.split("\n").length).join("\n"), dropOnly);
  assert.match(dropOnly, /Assumed Weight: 5 g NIS -> 250 kg\/ha \| Total: 2\.00 tonnes/);
  assert.match(dropOnly, /COMBINED EST\. LOSS: 2\.00 tonnes/);
  assert.doesNotMatch(dropOnly, /ON-TREE YIELD/);
  assert.match(both, /ON-TREE YIELD \(before harvest\)/);
  assert.match(both, /0\.50 kg\/tree \| 0\.156 t\/ha/);
  assert.match(both, /1\.25 t on 8 ha/);
  assert.match(both, /on-tree 1\.25 t \+ dropped 2\.00 t = 3\.25 t \| drop is 61\.5% of total crop/);
});

test("the counter page keeps the storage key and offers both assessments", () => {
  const html = fs.readFileSync(path.join(root, "public/macadamia-counter/index.html"), "utf8");
  const model = fs.readFileSync(path.join(root, "public/macadamia-counter/model.js"), "utf8");
  assert.match(html, /Assess drop/);
  assert.match(html, /Assess yield/);
  assert.match(model, /macadamia_field_tracker_v2/);
  assert.equal(STORAGE_KEY, "macadamia_field_tracker_v2");
  assert.match(html, /from '\.\/model\.js'/);
  assert.match(html, /data-preset="1\/4"/);
});

function parseCsv(text) {
  const rows = [];
  let row = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(current);
      current = "";
    } else if (char === "\n") {
      row.push(current);
      rows.push(row);
      row = [];
      current = "";
    } else {
      current += char;
    }
  }
  if (current.length || row.length) {
    row.push(current);
    rows.push(row);
  }
  return rows.filter((cells) => cells.length > 1 || cells[0] !== "");
}
