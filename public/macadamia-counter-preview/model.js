// Shared calculations for the macadamia field counter.
// Drop loss stays as it was. Yield is an on-tree count before harvest:
//   nuts on the tree = nuts counted × multiplier (whole tree ×1, 1/4 of the canopy ×4)
//   mean / sample SD / SE across those trees
//   trees/ha = 10,000 / (row spacing × tree spacing)   via computeSpacingStats
//   kg/tree = mean nuts/tree × NIS grams / 1,000
//   t/ha    = kg/tree × trees/ha / 1,000
//           = mean nuts/tree × NIS grams × trees/ha / 1,000,000
//   block tonnes = t/ha × hectares, when the block area is known
//   range = (mean ± 2 SE) put through the same t/ha conversion
// Canopy width is a drop (under-canopy) input. It is not part of the yield formula.

export const STORAGE_KEY = 'macadamia_field_tracker_v2_preview';
export const SCHEMA_VERSION = 3;

export const CULTIVAR_DEFAULTS = {
  A203: 5.0,
  '741': 6.0,
  Daddow: 4.75,
  MCT1: 5.5,
  '816': 5.2,
  A4: 6.3,
  '344': 5.5,
  '842': 5.5,
  Custom: 5.5,
};

export const METHOD_LABELS = {
  under_canopy: 'Under-Canopy Quadrat',
  per_tree: 'Per-Tree Count',
  whole_floor: 'Whole-Floor Quadrat',
};

export const METHOD_SHORT = {
  under_canopy: 'Under-Canopy',
  per_tree: 'Per-Tree',
  whole_floor: 'Whole-Floor',
};

export const CANOPY_PRESETS = [
  { id: '1', fraction: 1, multiplier: 1, label: 'Whole tree' },
  { id: '1/2', fraction: 1 / 2, multiplier: 2, label: '1/2' },
  { id: '1/3', fraction: 1 / 3, multiplier: 3, label: '1/3' },
  { id: '1/4', fraction: 1 / 4, multiplier: 4, label: '1/4' },
];

export const DROP_CSV_HEADERS = [
  'Block', 'Cultivar', 'Method', 'Area_ha', 'Row_Spacing_m', 'Tree_Spacing_m',
  'Trees_per_ha', 'Canopy_Width_m', 'Quadrat_m2', 'Avg_Nut_Weight_g', 'Sample_Point',
  'Nuts_Counted', 'Side', 'Latitude', 'Longitude', 'GPS_Accuracy_m', 'Note', 'Time',
  'Block_Loss_kg_ha', 'Block_Total_Tonnes',
];

export const YIELD_CSV_HEADERS = [
  'Block', 'Cultivar', 'Area_ha', 'Row_Spacing_m', 'Tree_Spacing_m', 'Trees_per_ha',
  'Avg_Nut_Weight_g', 'Sample_Tree', 'Nuts_Counted', 'Canopy_Fraction', 'Multiplier',
  'Nuts_per_Tree', 'Note', 'Time', 'Latitude', 'Longitude', 'GPS_Accuracy_m',
  'n', 'Mean_Nuts_per_Tree', 'SD', 'SE',
  'Kg_per_Tree', 'T_per_ha', 'T_per_ha_Low', 'T_per_ha_High', 'Block_Tonnes',
  'Method', 'Tree_Kg',
];

export const CROP_CSV_HEADERS = [
  'Block', 'On_tree_t_ha', 'Drop_t_ha', 'Total_t_ha', 'Drop_pct_of_total',
  'On_tree_tonnes', 'Drop_tonnes', 'Total_tonnes', 'n_yield_trees', 'n_drop_samples',
];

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
    effectiveCanopyM2PerHa,
  };
}

export function computeBlockMetrics(block, overrideWeightG) {
  const method = block.calcMethod || 'under_canopy';
  const samples = Array.isArray(block.samples) ? block.samples : [];
  const sampleCount = samples.length;
  const rawTotalNuts = samples.reduce((sum, s) => sum + (Number(s.count) || 0), 0);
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
    const effectivePerTreeCounts = samples.map((s) => {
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

  const counts = samples.map((s) => Number(s.count) || 0);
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
    const variance = counts.reduce((acc, val) => acc + (val - meanCount) ** 2, 0) / (counts.length - 1);
    stdDev = Math.sqrt(variance);
  }

  const leftSamples = samples.filter((s) => s.side === 'Left');
  const rightSamples = samples.filter((s) => s.side === 'Right');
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
    rightAvg,
  };
}

export function sampleStats(values) {
  const nums = values.map((v) => Number(v) || 0);
  const n = nums.length;
  if (n === 0) return { n: 0, mean: 0, sd: null, se: null };
  const mean = nums.reduce((sum, value) => sum + value, 0) / n;
  if (n < 2) return { n, mean, sd: null, se: null };
  const variance = nums.reduce((acc, value) => acc + (value - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  return { n, mean, sd, se: sd / Math.sqrt(n) };
}

export function equivalentNuts(tree) {
  const count = Math.max(0, Number(tree?.count) || 0);
  let multiplier = Number(tree?.multiplier);
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    const fraction = Number(tree?.fraction);
    multiplier = Number.isFinite(fraction) && fraction > 0 && fraction <= 1 ? (1 / fraction) : 1;
  }
  return count * multiplier;
}

// Trees saved before estimate mode have no method. They are nut counts.
export function treeMethod(tree) {
  return tree?.method === 'estimate' ? 'estimate' : 'count';
}

// Counted kg/tree = nuts × canopy multiplier × NIS grams / 1,000.
// An estimate stores kilograms directly and does not use the nut weight.
export function treeKg(tree, nutWeightG) {
  if (treeMethod(tree) === 'estimate') {
    const kg = Number(tree?.kgPerTree);
    return Number.isFinite(kg) && kg > 0 ? kg : 0;
  }
  const grams = Math.max(0.1, Number(nutWeightG) || 5);
  return (equivalentNuts(tree) * grams) / 1000;
}

export function parseCanopyFraction(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const slash = text.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  let fraction;
  let multiplier;
  if (slash) {
    const numerator = Number(slash[1]);
    const denominator = Number(slash[2]);
    if (!(numerator > 0) || !(denominator > 0) || numerator > denominator) return null;
    fraction = numerator / denominator;
    multiplier = denominator / numerator;
  } else {
    fraction = Number(text);
    if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) return null;
    multiplier = 1 / fraction;
  }
  const nearest = Math.round(multiplier);
  if (Math.abs(multiplier - nearest) < 1e-8) multiplier = nearest;
  return { fraction, multiplier };
}

export function formatMultiplier(multiplier) {
  if (!Number.isFinite(multiplier) || multiplier <= 0) return '×—';
  const nearest = Math.round(multiplier);
  if (Math.abs(multiplier - nearest) < 1e-8) return `×${nearest}`;
  return `×${(Math.round(multiplier * 100) / 100).toFixed(2)}`;
}

export function computeYieldMetrics(block, overrideWeightG) {
  const sp = computeSpacingStats(block?.rowSpacingM, block?.treeSpacingM, block?.canopyWidthM);
  const nutWeightG = overrideWeightG !== undefined
    ? overrideWeightG
    : Math.max(0.1, Number(block?.nutWeightG) || 5);
  const trees = Array.isArray(block?.yieldTrees) ? block.yieldTrees : [];
  const kgValues = trees.map((tree) => treeKg(tree, nutWeightG));
  const stats = sampleStats(kgValues);
  const countedNuts = trees.filter((tree) => treeMethod(tree) === 'count').map(equivalentNuts);
  const nutStats = sampleStats(countedNuts);
  const hasEstimate = trees.some((tree) => treeMethod(tree) === 'estimate');
  const areaNumber = Number(block?.areaHa);
  const areaKnown = Number.isFinite(areaNumber) && areaNumber > 0;
  const areaHa = areaKnown ? areaNumber : null;
  const toTHaFromKg = (kg) => (kg * sp.treesPerHa) / 1000;

  const empty = {
    n: 0,
    nutsPerTree: countedNuts,
    meanNutsPerTree: null,
    countedTrees: 0,
    hasEstimate: false,
    sd: null,
    se: null,
    treesPerHa: sp.treesPerHa,
    spacing: sp,
    nutWeightG,
    kgPerTree: null,
    kgPerHa: null,
    kgValues,
    tPerHa: null,
    areaHa,
    blockTonnes: null,
    tPerHaLow: null,
    tPerHaHigh: null,
    blockTonnesLow: null,
    blockTonnesHigh: null,
  };
  if (stats.n === 0) return empty;

  const kgPerTree = stats.mean;
  const kgPerHa = kgPerTree * sp.treesPerHa;
  const tPerHa = toTHaFromKg(kgPerTree);
  const blockTonnes = areaKnown ? tPerHa * areaHa : null;
  let tPerHaLow = null;
  let tPerHaHigh = null;
  let blockTonnesLow = null;
  let blockTonnesHigh = null;
  if (stats.se != null) {
    tPerHaLow = toTHaFromKg(Math.max(0, kgPerTree - 2 * stats.se));
    tPerHaHigh = toTHaFromKg(kgPerTree + 2 * stats.se);
    if (areaKnown) {
      blockTonnesLow = tPerHaLow * areaHa;
      blockTonnesHigh = tPerHaHigh * areaHa;
    }
  }

  return {
    n: stats.n,
    nutsPerTree: countedNuts,
    meanNutsPerTree: nutStats.n ? nutStats.mean : null,
    countedTrees: nutStats.n,
    hasEstimate,
    sd: stats.sd,
    se: stats.se,
    treesPerHa: sp.treesPerHa,
    spacing: sp,
    nutWeightG,
    kgPerTree,
    kgPerHa,
    kgValues,
    tPerHa,
    areaHa,
    blockTonnes,
    tPerHaLow,
    tPerHaHigh,
    blockTonnesLow,
    blockTonnesHigh,
  };
}

export function combineCrop(drop, yieldMetrics) {
  if (!drop || !yieldMetrics) return null;
  if (!(drop.sampleCount > 0) || !(yieldMetrics.n > 0)) return null;
  const dropTHa = drop.lossPerHaKg / 1000;
  const yieldTHa = yieldMetrics.tPerHa;
  if (yieldTHa == null || !Number.isFinite(dropTHa)) return null;
  const totalTHa = dropTHa + yieldTHa;
  const dropPct = totalTHa > 0 ? (dropTHa / totalTHa) * 100 : null;
  const dropTonnes = Number.isFinite(drop.totalLossTonnes) ? drop.totalLossTonnes : null;
  const yieldTonnes = yieldMetrics.blockTonnes;
  const totalTonnes = dropTonnes != null && yieldTonnes != null ? dropTonnes + yieldTonnes : null;
  return {
    dropTHa,
    yieldTHa,
    totalTHa,
    dropPct,
    dropTonnes,
    yieldTonnes,
    totalTonnes,
    nYield: yieldMetrics.n,
    nDrop: drop.sampleCount,
  };
}

function cloneRecord(record) {
  if (!record || typeof record !== 'object') return record;
  const copy = { ...record };
  if (record.gps && typeof record.gps === 'object') copy.gps = { ...record.gps };
  return copy;
}

export function migrateBlock(block) {
  const source = block && typeof block === 'object' ? block : {};
  const next = {
    calcMethod: 'under_canopy',
    rowSpacingM: 8,
    treeSpacingM: 4,
    canopyWidthM: 4,
    quadratM2: 1,
    nutWeightG: 5,
    targetSpots: 15,
    pricePerKg: 0,
    samplingMode: 'Both',
    samples: [],
    yieldTrees: [],
    ...source,
  };
  next.samples = Array.isArray(source.samples) ? source.samples.map(cloneRecord) : [];
  next.yieldTrees = Array.isArray(source.yieldTrees) ? source.yieldTrees.map(cloneRecord) : [];
  return next;
}

export function migrateState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.blocks)) return null;
  return {
    ...raw,
    schemaVersion: SCHEMA_VERSION,
    blocks: raw.blocks.map(migrateBlock),
  };
}

export function loadStoredState(raw) {
  const migrated = migrateState(raw);
  if (!migrated || migrated.blocks.length === 0) return null;
  if (migrated.assessMode !== 'drop' && migrated.assessMode !== 'yield') migrated.assessMode = null;
  if (!Number.isFinite(Number(migrated.yieldCount)) || Number(migrated.yieldCount) < 0) migrated.yieldCount = 0;
  else migrated.yieldCount = Number(migrated.yieldCount);
  if (migrated.yieldPreset == null) migrated.yieldPreset = '1';
  if (!Number.isFinite(Number(migrated.yieldFraction)) || Number(migrated.yieldFraction) <= 0) migrated.yieldFraction = 1;
  else migrated.yieldFraction = Number(migrated.yieldFraction);
  if (!Number.isFinite(Number(migrated.yieldMultiplier)) || Number(migrated.yieldMultiplier) <= 0) migrated.yieldMultiplier = 1;
  else migrated.yieldMultiplier = Number(migrated.yieldMultiplier);
  if (migrated.currentCount == null) migrated.currentCount = 0;
  if (migrated.currentSide == null) migrated.currentSide = 'Both';
  return migrated;
}

function csvCell(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function csvRow(values) {
  return values.map(csvCell).join(',');
}

function fixedOrBlank(value, digits) {
  if (value == null || !Number.isFinite(Number(value))) return '';
  return Number(value).toFixed(digits);
}

function fractionLabel(tree) {
  const multiplier = Number(tree.multiplier);
  const fraction = Number(tree.fraction);
  if (multiplier === 1) return '1';
  if (Number.isInteger(multiplier) && multiplier > 1 && Math.abs(fraction - (1 / multiplier)) < 1e-6) {
    return `1/${multiplier}`;
  }
  if (Number.isFinite(fraction)) return String(Math.round(fraction * 10000) / 10000);
  return '';
}

function dropRows(state) {
  const rows = [DROP_CSV_HEADERS];
  state.blocks.forEach((block) => {
    const metrics = computeBlockMetrics(block);
    const spacing = metrics.spacing;
    const samples = Array.isArray(block.samples) ? block.samples : [];
    if (samples.length === 0) {
      rows.push([
        block.name, block.cultivar, METHOD_LABELS[metrics.method], block.areaHa,
        spacing.rowM, spacing.treeM, spacing.treesPerHa.toFixed(1), spacing.canopyW,
        block.quadratM2, block.nutWeightG, 0, 0, '', '', '', '', 'No samples logged', '', 0, 0,
      ]);
      return;
    }
    samples.forEach((sample, index) => {
      rows.push([
        block.name,
        block.cultivar,
        METHOD_LABELS[metrics.method],
        block.areaHa,
        spacing.rowM,
        spacing.treeM,
        spacing.treesPerHa.toFixed(1),
        spacing.canopyW,
        block.quadratM2,
        block.nutWeightG,
        index + 1,
        sample.count,
        sample.side,
        sample.gps ? Number(sample.gps.lat).toFixed(6) : '',
        sample.gps ? Number(sample.gps.lng).toFixed(6) : '',
        sample.gps && sample.gps.accuracyM ? Math.round(sample.gps.accuracyM) : '',
        sample.note || '',
        sample.time || '',
        metrics.lossPerHaKg.toFixed(1),
        metrics.totalLossTonnes.toFixed(3),
      ]);
    });
  });
  return rows;
}

export function buildCsv(state) {
  const lines = dropRows(state).map(csvRow);
  const yieldRows = [];
  const cropRows = [];
  state.blocks.forEach((block) => {
    const yieldMetrics = computeYieldMetrics(block);
    const trees = Array.isArray(block.yieldTrees) ? block.yieldTrees : [];
    if (yieldMetrics.n > 0) {
      trees.forEach((tree, index) => {
        yieldRows.push([
          block.name,
          block.cultivar,
          block.areaHa,
          yieldMetrics.spacing.rowM,
          yieldMetrics.spacing.treeM,
          yieldMetrics.treesPerHa.toFixed(1),
          block.nutWeightG,
          index + 1,
          tree.count,
          fractionLabel(tree),
          tree.multiplier,
          equivalentNuts(tree),
          tree.note || '',
          tree.time || '',
          tree.gps ? Number(tree.gps.lat).toFixed(6) : '',
          tree.gps ? Number(tree.gps.lng).toFixed(6) : '',
          tree.gps && tree.gps.accuracyM ? Math.round(tree.gps.accuracyM) : '',
          yieldMetrics.n,
          fixedOrBlank(yieldMetrics.meanNutsPerTree, 2),
          fixedOrBlank(yieldMetrics.sd, 2),
          fixedOrBlank(yieldMetrics.se, 2),
          fixedOrBlank(yieldMetrics.kgPerTree, 3),
          fixedOrBlank(yieldMetrics.tPerHa, 3),
          fixedOrBlank(yieldMetrics.tPerHaLow, 3),
          fixedOrBlank(yieldMetrics.tPerHaHigh, 3),
          fixedOrBlank(yieldMetrics.blockTonnes, 3),
          treeMethod(tree),
          treeKg(tree, block.nutWeightG).toFixed(3),
        ]);
      });
    }
    const crop = combineCrop(computeBlockMetrics(block), yieldMetrics);
    if (crop) {
      cropRows.push([
        block.name,
        fixedOrBlank(crop.yieldTHa, 3),
        fixedOrBlank(crop.dropTHa, 3),
        fixedOrBlank(crop.totalTHa, 3),
        crop.dropPct == null ? '' : crop.dropPct.toFixed(1),
        fixedOrBlank(crop.yieldTonnes, 3),
        fixedOrBlank(crop.dropTonnes, 3),
        fixedOrBlank(crop.totalTonnes, 3),
        crop.nYield,
        crop.nDrop,
      ]);
    }
  });
  if (yieldRows.length) {
    lines.push('');
    lines.push(csvRow(['YIELD']));
    lines.push(csvRow(YIELD_CSV_HEADERS));
    yieldRows.forEach((row) => lines.push(csvRow(row)));
  }
  if (cropRows.length) {
    lines.push('');
    lines.push(csvRow(['TOTAL_CROP']));
    lines.push(csvRow(CROP_CSV_HEADERS));
    cropRows.forEach((row) => lines.push(csvRow(row)));
  }
  return lines.join('\n');
}

export function buildFieldReport(state, dateLabel) {
  const lines = ['MACADAMIA NUT DROP FIELD REPORT', `Date: ${dateLabel}`, ''];
  let totalT = 0;
  state.blocks.forEach((block) => {
    const metrics = computeBlockMetrics(block);
    const spacing = metrics.spacing;
    totalT += metrics.totalLossTonnes;
    lines.push(`${block.name} (${block.cultivar}, ${block.areaHa} ha — ${METHOD_LABELS[metrics.method]})`);
    if (metrics.method === 'per_tree') {
      lines.push(`  Spacing: ${spacing.rowM}×${spacing.treeM}m (${spacing.treesPerHa.toFixed(0)} trees/ha) | Samples: ${metrics.sampleCount} trees | Avg: ${metrics.avgNutsPerTree.toFixed(1)} nuts/tree`);
    } else if (metrics.method === 'under_canopy') {
      lines.push(`  Spacing: ${spacing.rowM}×${spacing.treeM}m (${spacing.treesPerHa.toFixed(0)} trees/ha, ${spacing.canopyCoverPct.toFixed(0)}% canopy) | Samples: ${metrics.sampleCount} (${block.quadratM2} m²) | Avg: ${metrics.nutsPerM2.toFixed(1)} nuts/m²`);
    } else {
      lines.push(`  Samples: ${metrics.sampleCount} (${block.quadratM2} m² whole-floor) | Nuts: ${metrics.totalNuts} | Avg: ${metrics.nutsPerM2.toFixed(1)} nuts/m²`);
    }
    lines.push(`  Assumed Weight: ${block.nutWeightG} g NIS -> ${metrics.lossPerHaKg.toFixed(0)} kg/ha | Total: ${metrics.totalLossTonnes.toFixed(2)} tonnes`);
    lines.push('');
  });
  lines.push(`COMBINED EST. LOSS: ${totalT.toFixed(2)} tonnes`);

  const yieldLines = [];
  const cropLines = [];
  state.blocks.forEach((block) => {
    const yieldMetrics = computeYieldMetrics(block);
    if (yieldMetrics.n > 0) {
      const spread = yieldMetrics.se == null
        ? 'one tree, no SD yet'
        : `SD ${yieldMetrics.sd.toFixed(2)} kg, SE ${yieldMetrics.se.toFixed(2)} kg`;
      const range = yieldMetrics.tPerHaLow == null
        ? 'range needs 2 or more trees'
        : `${yieldMetrics.tPerHaLow.toFixed(3)}–${yieldMetrics.tPerHaHigh.toFixed(3)} t/ha`;
      const blockTonnes = yieldMetrics.blockTonnes == null
        ? 'block area not set'
        : `${yieldMetrics.blockTonnes.toFixed(2)} t on ${yieldMetrics.areaHa} ha`;
      const nutsBit = yieldMetrics.meanNutsPerTree == null
        ? 'no nuts counted'
        : `mean ${yieldMetrics.meanNutsPerTree.toFixed(1)} nuts/tree`;
      const estimatedBit = yieldMetrics.hasEstimate ? 'estimated, ' : '';
      yieldLines.push(`${block.name}: n=${yieldMetrics.n}, ${estimatedBit}${nutsBit} (${spread}), ${yieldMetrics.treesPerHa.toFixed(1)} trees/ha, ${block.nutWeightG} g NIS`);
      yieldLines.push(`  ${yieldMetrics.kgPerTree.toFixed(2)} kg/tree | ${yieldMetrics.tPerHa.toFixed(3)} t/ha | ${yieldMetrics.kgPerHa.toFixed(1)} kg/ha (${range}) | ${blockTonnes}`);
    }
    const crop = combineCrop(computeBlockMetrics(block), yieldMetrics);
    if (crop && crop.totalTonnes != null && crop.dropPct != null) {
      cropLines.push(`${block.name}: on-tree ${crop.yieldTonnes.toFixed(2)} t + dropped ${crop.dropTonnes.toFixed(2)} t = ${crop.totalTonnes.toFixed(2)} t | drop is ${crop.dropPct.toFixed(1)}% of total crop`);
    }
  });
  if (yieldLines.length) {
    lines.push('');
    lines.push('ON-TREE YIELD (before harvest)');
    yieldLines.forEach((line) => lines.push(line));
  }
  if (cropLines.length) {
    lines.push('');
    lines.push('TOTAL CROP (on-tree + dropped)');
    cropLines.forEach((line) => lines.push(line));
  }
  return lines.join('\n');
}
