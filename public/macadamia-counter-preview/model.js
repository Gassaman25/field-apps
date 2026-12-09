// Pure field maths for the macadamia counter. Drop scaling is unchanged.
// Yield is an on-tree count before harvest: mean nuts/tree x trees/ha x NIS weight.

export const METHOD_LABELS = {
  under_canopy: 'Under-Canopy Quadrat',
  per_tree: 'Per-Tree Count',
  whole_floor: 'Whole-Floor Quadrat'
};

export const DROP_CSV_HEADER = [
  'Block', 'Cultivar', 'Method', 'Area_ha', 'Row_Spacing_m', 'Tree_Spacing_m',
  'Trees_per_ha', 'Canopy_Width_m', 'Quadrat_m2', 'Avg_Nut_Weight_g', 'Sample_Point',
  'Nuts_Counted', 'Side', 'Latitude', 'Longitude', 'GPS_Accuracy_m', 'Note', 'Time',
  'Block_Loss_kg_ha', 'Block_Total_Tonnes'
];

export const YIELD_CSV_HEADER = [
  'Block', 'Cultivar', 'Area_ha', 'Row_Spacing_m', 'Tree_Spacing_m', 'Trees_per_ha',
  'Avg_Nut_Weight_g', 'Sample_Tree', 'Nuts_Counted', 'Canopy_Fraction', 'Multiplier',
  'Nuts_per_Tree', 'Latitude', 'Longitude', 'GPS_Accuracy_m', 'Note', 'Time',
  'Mean_Nuts_per_Tree', 'SD_Nuts', 'SE_Nuts', 'Kg_per_Tree', 'Tonnes_per_ha',
  'Tonnes_per_ha_Low', 'Tonnes_per_ha_High', 'Block_Tonnes', 'Sample_Size'
];

export function normalizeBlock(b) {
  const block = b && typeof b === 'object' ? b : {};
  const normalized = {
    calcMethod: 'under_canopy',
    rowSpacingM: 8.0,
    treeSpacingM: 4.0,
    canopyWidthM: 4.0,
    quadratM2: 1.0,
    nutWeightG: 5.0,
    targetSpots: 15,
    pricePerKg: 0,
    samplingMode: 'Both',
    samples: [],
    yieldSamples: [],
    ...block
  };
  if (!Array.isArray(normalized.samples)) normalized.samples = [];
  if (!Array.isArray(normalized.yieldSamples)) normalized.yieldSamples = [];
  return normalized;
}

// Accept a saved v2 document that has no yield fields. Drop samples, GPS and
// block settings stay as they were; yield samples start empty.
export function migrateState(parsed) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.blocks) || parsed.blocks.length === 0) {
    return null;
  }
  return {
    ...parsed,
    blocks: parsed.blocks.map(normalizeBlock)
  };
}

export function computeSpacingStats(rowM, treeM, canopyW) {
  const r = Math.max(0.5, Number(rowM) || 8.0);
  const t = Math.max(0.5, Number(treeM) || 4.0);
  const c = Math.min(r, Math.max(0.5, Number(canopyW) || 4.0));
  const treesPerHa = 10000 / (r * t);
  const canopyAreaPerTreeM2 = c * t;
  const canopyCoverRatio = c / r;
  const effectiveCanopyM2PerHa = canopyAreaPerTreeM2 * treesPerHa;
  return {
    rowM: r,
    treeM: t,
    canopyW: c,
    treesPerHa,
    canopyAreaPerTreeM2,
    canopyCoverRatio,
    canopyCoverPct: canopyCoverRatio * 100,
    effectiveCanopyM2PerHa
  };
}

export function computeBlockMetrics(block, overrideWeightG) {
  const method = block.calcMethod || 'under_canopy';
  const sampleCount = block.samples.length;
  const rawTotalNuts = block.samples.reduce((sum, s) => sum + (Number(s.count) || 0), 0);
  const quadratM2 = Math.max(0.01, Number(block.quadratM2) || 1.0);
  const areaHa = Math.max(0.01, Number(block.areaHa) || 1.0);
  const nutWeightG = overrideWeightG !== undefined ? overrideWeightG : Math.max(0.1, Number(block.nutWeightG) || 5.0);
  const pricePerKg = Math.max(0, Number(block.pricePerKg) || 0);
  const sp = computeSpacingStats(block.rowSpacingM, block.treeSpacingM, block.canopyWidthM);

  let totalSampledM2 = sampleCount * quadratM2;
  let nutsPerM2 = 0;
  let massPerM2G = 0;
  let avgNutsPerTree = 0;
  let lossPerTreeKg = 0;
  let lossPerHaKg = 0;
  let singleSideDoubledCount = 0;

  if (method === 'per_tree') {
    const effectivePerTreeCounts = block.samples.map(s => {
      const c = Number(s.count) || 0;
      if (s.side === 'Left' || s.side === 'Right') {
        singleSideDoubledCount++;
        return c * 2;
      }
      return c;
    });
    const sumTreeNuts = effectivePerTreeCounts.reduce((a, b) => a + b, 0);
    avgNutsPerTree = sampleCount > 0 ? sumTreeNuts / sampleCount : 0;
    lossPerTreeKg = (avgNutsPerTree * nutWeightG) / 1000;
    lossPerHaKg = lossPerTreeKg * sp.treesPerHa;
  } else if (method === 'under_canopy') {
    nutsPerM2 = totalSampledM2 > 0 ? rawTotalNuts / totalSampledM2 : 0;
    massPerM2G = nutsPerM2 * nutWeightG;
    avgNutsPerTree = nutsPerM2 * sp.canopyAreaPerTreeM2;
    lossPerTreeKg = (avgNutsPerTree * nutWeightG) / 1000;
    lossPerHaKg = (massPerM2G * sp.effectiveCanopyM2PerHa) / 1000;
  } else {
    nutsPerM2 = totalSampledM2 > 0 ? rawTotalNuts / totalSampledM2 : 0;
    massPerM2G = nutsPerM2 * nutWeightG;
    lossPerHaKg = (massPerM2G * 10000) / 1000;
  }

  const totalLossKg = lossPerHaKg * areaHa;
  const totalLossTonnes = totalLossKg / 1000;
  const estValueAud = totalLossKg * pricePerKg;

  const counts = block.samples.map(s => Number(s.count) || 0);
  const minCount = counts.length ? Math.min(...counts) : 0;
  const maxCount = counts.length ? Math.max(...counts) : 0;
  const meanCount = counts.length ? rawTotalNuts / counts.length : 0;
  let medianCount = 0;
  if (counts.length) {
    const sorted = [...counts].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianCount = sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  let stdDev = 0;
  if (counts.length > 1) {
    const variance = counts.reduce((acc, val) => acc + Math.pow(val - meanCount, 2), 0) / (counts.length - 1);
    stdDev = Math.sqrt(variance);
  }

  const leftSamples = block.samples.filter(s => s.side === 'Left');
  const rightSamples = block.samples.filter(s => s.side === 'Right');
  const leftAvg = leftSamples.length ? leftSamples.reduce((a, b) => a + b.count, 0) / leftSamples.length : null;
  const rightAvg = rightSamples.length ? rightSamples.reduce((a, b) => a + b.count, 0) / rightSamples.length : null;

  return {
    method,
    sampleCount,
    totalNuts: rawTotalNuts,
    quadratM2,
    areaHa,
    nutWeightG,
    pricePerKg,
    spacing: sp,
    totalSampledM2,
    nutsPerM2,
    massPerM2G,
    avgNutsPerTree,
    lossPerTreeKg,
    singleSideDoubledCount,
    lossPerHaKg,
    totalLossKg,
    totalLossTonnes,
    estValueAud,
    minCount,
    maxCount,
    meanCount,
    medianCount,
    stdDev,
    leftCount: leftSamples.length,
    rightCount: rightSamples.length,
    leftAvg,
    rightAvg
  };
}

export function yieldNutsPerTree(sample) {
  const count = Math.max(0, Number(sample && sample.count) || 0);
  const multiplier = Math.max(1, Number(sample && sample.multiplier) || 1);
  return count * multiplier;
}

function sampleSd(values) {
  const n = values.length;
  if (n < 2) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1);
  return Math.sqrt(variance);
}

function tonnesFromNuts(nutsPerTree, nutWeightG, treesPerHa) {
  const kgPerTree = (nutsPerTree * nutWeightG) / 1000;
  return (kgPerTree * treesPerHa) / 1000;
}

// On-tree yield for one block.
// mean nuts/tree (SD and SE, n) x trees/ha x NIS grams = kg/tree, t/ha, block tonnes.
// The range is mean ± 2 SE, run through the same conversion. Below 2 trees there is no SE.
export function computeYieldMetrics(block, overrideWeightG) {
  const samples = Array.isArray(block.yieldSamples) ? block.yieldSamples : [];
  const perTree = samples.map(yieldNutsPerTree);
  const n = perTree.length;
  const mean = n ? perTree.reduce((sum, value) => sum + value, 0) / n : 0;
  const sd = sampleSd(perTree);
  const se = sd == null ? null : sd / Math.sqrt(n);
  const nutWeightG = overrideWeightG !== undefined
    ? overrideWeightG
    : Math.max(0.1, Number(block.nutWeightG) || 5.0);
  const spacing = computeSpacingStats(block.rowSpacingM, block.treeSpacingM, block.canopyWidthM);
  const kgPerTree = (mean * nutWeightG) / 1000;
  const tonnesPerHa = tonnesFromNuts(mean, nutWeightG, spacing.treesPerHa);
  const margin = se == null ? null : 2 * se;
  const lowNuts = margin == null ? null : Math.max(0, mean - margin);
  const highNuts = margin == null ? null : mean + margin;
  const tonnesPerHaLow = lowNuts == null ? null : tonnesFromNuts(lowNuts, nutWeightG, spacing.treesPerHa);
  const tonnesPerHaHigh = highNuts == null ? null : tonnesFromNuts(highNuts, nutWeightG, spacing.treesPerHa);
  const area = Number(block.areaHa);
  const areaKnown = Number.isFinite(area) && area > 0;
  return {
    sampleCount: n,
    perTree,
    meanNutsPerTree: mean,
    sdNuts: sd,
    seNuts: se,
    nutWeightG,
    spacing,
    kgPerTree,
    tonnesPerHa,
    tonnesPerHaLow,
    tonnesPerHaHigh,
    areaKnown,
    areaHa: areaKnown ? area : null,
    blockTonnes: areaKnown ? tonnesPerHa * area : null,
    blockTonnesLow: areaKnown && tonnesPerHaLow != null ? tonnesPerHaLow * area : null,
    blockTonnesHigh: areaKnown && tonnesPerHaHigh != null ? tonnesPerHaHigh * area : null
  };
}

// On-tree yield plus nuts already on the ground. Drop % is the dropped share of that total.
export function computeCropTotal(dropMetrics, yieldMetrics) {
  const hasDrop = dropMetrics.sampleCount > 0;
  const hasYield = yieldMetrics.sampleCount > 0;
  if (!hasDrop || !hasYield || yieldMetrics.tonnesPerHa == null) {
    return { hasBoth: false };
  }
  const dropTonnesPerHa = dropMetrics.lossPerHaKg / 1000;
  const yieldTonnesPerHa = yieldMetrics.tonnesPerHa;
  const totalTonnesPerHa = dropTonnesPerHa + yieldTonnesPerHa;
  const dropTonnes = dropMetrics.totalLossTonnes;
  const yieldTonnes = yieldMetrics.blockTonnes;
  const totalTonnes = yieldTonnes == null ? null : dropTonnes + yieldTonnes;
  const dropPercent = totalTonnes != null && totalTonnes > 0
    ? (dropTonnes / totalTonnes) * 100
    : (totalTonnesPerHa > 0 ? (dropTonnesPerHa / totalTonnesPerHa) * 100 : 0);
  return {
    hasBoth: true,
    dropTonnesPerHa,
    yieldTonnesPerHa,
    totalTonnesPerHa,
    dropTonnes,
    yieldTonnes,
    totalTonnes,
    dropPercent
  };
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function toCsv(rows) {
  return rows.map(row => row.map(csvCell).join(',')).join('\n');
}

function gpsCells(gps) {
  if (!gps) return ['', '', ''];
  return [
    Number(gps.lat).toFixed(6),
    Number(gps.lng).toFixed(6),
    gps.accuracyM ? Math.round(gps.accuracyM) : ''
  ];
}

function fixedOrBlank(value, digits) {
  return value == null || !Number.isFinite(Number(value)) ? '' : Number(value).toFixed(digits);
}

export function buildFieldCsv(blocks) {
  const rows = [DROP_CSV_HEADER];
  blocks.forEach(b => {
    const m = computeBlockMetrics(b);
    const sp = m.spacing;
    if (b.samples.length === 0) {
      rows.push([
        b.name, b.cultivar, METHOD_LABELS[m.method], b.areaHa, sp.rowM, sp.treeM,
        sp.treesPerHa.toFixed(1), sp.canopyW, b.quadratM2, b.nutWeightG, 0, 0, '',
        '', '', '', 'No samples logged', '', 0, 0
      ]);
    } else {
      b.samples.forEach((s, i) => {
        rows.push([
          b.name,
          b.cultivar,
          METHOD_LABELS[m.method],
          b.areaHa,
          sp.rowM,
          sp.treeM,
          sp.treesPerHa.toFixed(1),
          sp.canopyW,
          b.quadratM2,
          b.nutWeightG,
          i + 1,
          s.count,
          s.side,
          ...gpsCells(s.gps),
          s.note || '',
          s.time || '',
          m.lossPerHaKg.toFixed(1),
          m.totalLossTonnes.toFixed(3)
        ]);
      });
    }
  });

  const yieldRows = [YIELD_CSV_HEADER];
  blocks.forEach(b => {
    const samples = Array.isArray(b.yieldSamples) ? b.yieldSamples : [];
    if (samples.length === 0) return;
    const y = computeYieldMetrics(b);
    const sp = y.spacing;
    samples.forEach((s, i) => {
      yieldRows.push([
        b.name,
        b.cultivar,
        b.areaHa,
        sp.rowM,
        sp.treeM,
        sp.treesPerHa.toFixed(1),
        y.nutWeightG,
        i + 1,
        s.count,
        fixedOrBlank(s.fraction, 4),
        s.multiplier,
        yieldNutsPerTree(s),
        ...gpsCells(s.gps),
        s.note || '',
        s.time || '',
        y.meanNutsPerTree.toFixed(2),
        fixedOrBlank(y.sdNuts, 3),
        fixedOrBlank(y.seNuts, 3),
        y.kgPerTree.toFixed(3),
        y.tonnesPerHa.toFixed(4),
        fixedOrBlank(y.tonnesPerHaLow, 4),
        fixedOrBlank(y.tonnesPerHaHigh, 4),
        fixedOrBlank(y.blockTonnes, 3),
        y.sampleCount
      ]);
    });
  });

  const dropCsv = toCsv(rows);
  if (yieldRows.length === 1) return dropCsv;
  return `${dropCsv}\n\n${toCsv([['SECTION', 'On-tree yield before harvest'], YIELD_CSV_HEADER, ...yieldRows.slice(1)])}`;
}
