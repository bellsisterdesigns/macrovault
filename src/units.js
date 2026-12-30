const GRAMS_PER_OZ = 28.349523125;
const ML_PER_FL_OZ = 29.5735295625;
const ML_PER_CUP = 236.5882365;
const ML_PER_TBSP = 14.78676478125;
const ML_PER_TSP = 4.92892159375;

const US_UNIT_PATTERN =
  /\b(\d+(?:\.\d+)?|\d+\s*\/\s*\d+|½|¼|¾|⅓|⅔)\s*(fl\.?\s*oz|fluid ounces?|ounces?|oz|cups?|tablespoons?|tbsp|teaspoons?|tsp|slices?|pieces?|servings?|containers?|packages?|bars?|cans?|bottles?|bananas?|apples?|eggs?)\b/i;

function roundNice(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function gramsToOz(grams) {
  return grams / GRAMS_PER_OZ;
}

export function mlToFlOz(ml) {
  return ml / ML_PER_FL_OZ;
}

export function formatOz(oz) {
  if (!Number.isFinite(oz) || oz <= 0) return '1 serving';
  if (oz >= 10) return `${Math.round(oz)} oz`;
  const rounded = roundNice(oz, oz < 1 ? 2 : 1);
  return `${rounded} oz`;
}

export function formatFlOz(flOz) {
  if (!Number.isFinite(flOz) || flOz <= 0) return '1 serving';
  if (flOz >= 7.5 && flOz <= 8.5) return '1 cup';
  if (flOz >= 3.75 && flOz <= 4.25) return '½ cup';
  if (Math.abs(flOz - 1) < 0.08) return '1 fl oz';
  if (flOz >= 10) return `${Math.round(flOz)} fl oz`;
  return `${roundNice(flOz, flOz < 1 ? 2 : 1)} fl oz`;
}

function parseLeadingAmount(text) {
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)/);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const mixed = {
    '½': 0.5,
    '¼': 0.25,
    '¾': 0.75,
    '⅓': 1 / 3,
    '⅔': 2 / 3,
  };
  if (mixed[text[0]]) return mixed[text[0]];
  const numeric = text.match(/^(\d+(?:\.\d+)?)/);
  return numeric ? Number(numeric[1]) : 1;
}

function tidyHousehold(text) {
  return String(text || '')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .replace(/\bfl\.?\s*oz\b/gi, 'fl oz')
    .replace(/\bounces?\b/gi, 'oz')
    .replace(/\btablespoons?\b/gi, 'tbsp')
    .replace(/\bteaspoons?\b/gi, 'tsp')
    .trim();
}

function convertMetricSnippet(text) {
  const gramMatch = text.match(/(\d+(?:\.\d+)?)\s*(g|grams?)\b/i);
  if (gramMatch) return formatOz(gramsToOz(Number(gramMatch[1])));

  const mlMatch = text.match(/(\d+(?:\.\d+)?)\s*(ml|millilit(?:er|re)s?)\b/i);
  if (mlMatch) {
    const ml = Number(mlMatch[1]);
    if (ml >= ML_PER_CUP * 0.9) return formatFlOz(ml / ML_PER_FL_OZ);
    if (ml >= ML_PER_TBSP * 0.9 && ml < ML_PER_CUP * 0.9) {
      const tbsp = ml / ML_PER_TBSP;
      if (tbsp >= 0.9 && tbsp <= 4.2) return `${roundNice(tbsp, 1)} tbsp`;
    }
    if (ml >= ML_PER_TSP * 0.8 && ml < ML_PER_TBSP * 0.9) {
      return `${roundNice(ml / ML_PER_TSP, 1)} tsp`;
    }
    return formatFlOz(mlToFlOz(ml));
  }
  return null;
}

export function describeServing({
  servingSize,
  servingQuantity,
  household,
  quantityGrams,
  quantityMl,
} = {}) {
  const householdText = tidyHousehold(household || '');
  if (householdText && US_UNIT_PATTERN.test(householdText) && !/\b(g|grams?|ml)\b/i.test(householdText.replace(/\(.*?\)/g, ''))) {
    return householdText;
  }
  if (householdText && US_UNIT_PATTERN.test(householdText)) {
    const usPart = householdText.replace(/\(.*?\)/g, '').trim();
    if (US_UNIT_PATTERN.test(usPart)) return usPart;
  }

  const raw = tidyHousehold(servingSize || '');
  if (raw) {
    const withoutParens = raw.replace(/\(.*?\)/g, '').trim();
    const parenMetric = convertMetricSnippet(raw);
    if (/package|container|serving/i.test(withoutParens) && parenMetric) {
      const amount = parseLeadingAmount(withoutParens);
      if (amount > 0 && amount < 0.95) return parenMetric;
    }
    if (US_UNIT_PATTERN.test(withoutParens)) {
      return withoutParens.replace(/\bPACKAGE\b/g, 'package').replace(/\bCONTAINER\b/g, 'container');
    }
    if (US_UNIT_PATTERN.test(raw)) {
      const match = raw.match(US_UNIT_PATTERN);
      if (match) return tidyHousehold(match[0]);
    }
    const converted = convertMetricSnippet(raw);
    if (converted) {
      const amount = parseLeadingAmount(withoutParens || raw);
      if (/banana|apple|egg|slice|piece|serving|container|package/i.test(raw) && amount) {
        const noun = raw.match(/\b(bananas?|apples?|eggs?|slices?|pieces?|servings?|containers?|packages?)\b/i);
        if (noun) return `${amount === 1 ? '1' : roundNice(amount, 2)} ${noun[1].toLowerCase()}`;
      }
      return converted;
    }
  }

  if (Number.isFinite(quantityMl) && quantityMl > 0) {
    return formatFlOz(mlToFlOz(quantityMl));
  }
  if (Number.isFinite(quantityGrams) && quantityGrams > 0) {
    return formatOz(gramsToOz(quantityGrams));
  }
  if (Number.isFinite(servingQuantity) && servingQuantity > 0) {
    if (servingQuantity >= 15 && servingQuantity <= 800) {
      return formatOz(gramsToOz(servingQuantity));
    }
  }
  return '1 serving';
}

export function servingGramsFromText(text, fallbackGrams) {
  if (Number.isFinite(fallbackGrams) && fallbackGrams > 0) return fallbackGrams;
  const source = String(text || '').replace(/(\d),(\d)/g, '$1.$2');
  const grams = source.match(/(\d+(?:\.\d+)?)\s*(g|grams?)\b/i);
  if (grams) return Number(grams[1]);
  const oz = source.match(/(\d+(?:\.\d+)?)\s*oz\b/i);
  if (oz && !/fl/i.test(source)) return Number(oz[1]) * GRAMS_PER_OZ;
  return null;
}

export function caloriesForQuantity(baseCalories, quantity) {
  const qty = Number(quantity);
  const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
  return Math.round((Number(baseCalories) || 0) * safeQty);
}

export function formatCalories(value) {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}
