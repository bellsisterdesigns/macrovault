import { describeServing, servingGramsFromText } from './units.js';

const SEARCH_TIMEOUT_MS = 9000;

function withTimeout(promise, ms = SEARCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    controller,
    run: promise(controller.signal).finally(() => clearTimeout(timer)),
  };
}

async function fetchJson(url, signal) {
  const response = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  });
  const contentType = response.headers.get('content-type') || '';
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  if (!contentType.includes('json') && !text.trim().startsWith('{') && !text.trim().startsWith('[')) {
    throw new Error('Non-JSON response');
  }
  return JSON.parse(text);
}

function firstBrand(brands) {
  if (Array.isArray(brands)) return String(brands[0] || '').replace(/^xx:/, '');
  return String(brands || '')
    .split(',')[0]
    .replace(/^xx:/, '')
    .trim();
}

function kcalFromNutriments(nutriments = {}, servingGrams) {
  const serving = Number(nutriments['energy-kcal_serving'] ?? nutriments['energy-kcal_serving_value']);
  if (Number.isFinite(serving) && serving > 0) return Math.round(serving);

  const per100 = Number(nutriments['energy-kcal_100g'] ?? nutriments['energy-kcal']);
  if (Number.isFinite(per100) && per100 > 0) {
    if (Number.isFinite(servingGrams) && servingGrams > 0) {
      return Math.round((per100 * servingGrams) / 100);
    }
    return Math.round(per100);
  }

  const kjServing = Number(nutriments['energy-kj_serving'] ?? nutriments['energy_serving']);
  if (Number.isFinite(kjServing) && kjServing > 0) return Math.round(kjServing / 4.184);

  const kj100 = Number(nutriments['energy-kj_100g'] ?? nutriments['energy_100g'] ?? nutriments.energy);
  if (Number.isFinite(kj100) && kj100 > 0) {
    const kcal100 = kj100 > 50 ? kj100 / 4.184 : kj100;
    if (Number.isFinite(servingGrams) && servingGrams > 0) {
      return Math.round((kcal100 * servingGrams) / 100);
    }
    return Math.round(kcal100);
  }
  return null;
}

export function normalizeOffProduct(product, barcode) {
  if (!product) return null;
  const name = product.product_name || product.product_name_en || product.generic_name;
  if (!name) return null;

  const nutriments = product.nutriments || {};
  const servingSize = String(product.serving_size || '').replace(/(\d),(\d)/g, '$1.$2');
  let servingGrams = servingGramsFromText(
    servingSize,
    Number(product.serving_quantity) || null,
  );
  const servingMlMatch = servingSize.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  const servingMl = servingMlMatch ? Number(servingMlMatch[1]) : null;
  if (servingMl) servingGrams = servingGramsFromText(servingSize, null);
  if (!servingGrams && !servingMl) servingGrams = 100;

  const calories = kcalFromNutriments(nutriments, servingGrams || servingMl);
  if (!calories) return null;

  const servingLabel = describeServing({
    servingSize: servingSize || (servingGrams === 100 ? '100 g' : ''),
    servingQuantity: Number(product.serving_quantity) || servingGrams,
    quantityGrams: servingGrams,
    quantityMl: servingMl,
  });

  const code = barcode || product.code || product._id || product.id;
  return {
    id: `off-${code || name}`,
    name: String(name).trim(),
    brand: firstBrand(product.brands),
    calories,
    servingLabel,
    source: 'openfoodfacts',
    barcode: code || null,
  };
}

function usdaEnergy(food) {
  const nutrients = food.foodNutrients || [];
  const match = nutrients.find((item) => {
    const name = String(item.nutrientName || item.name || '');
    const number = String(item.nutrientNumber || item.number || '');
    const unit = String(item.unitName || item.unit || '').toUpperCase();
    return number === '208' || (/energy/i.test(name) && (unit === 'KCAL' || unit === 'kcal' || !unit));
  });
  const value = Number(match?.value ?? match?.amount);
  return Number.isFinite(value) ? value : null;
}

export function normalizeUsdaFood(food) {
  if (!food?.description) return null;
  const per100 = usdaEnergy(food);
  if (!Number.isFinite(per100) || per100 <= 0) return null;

  const servingSize = Number(food.servingSize);
  const unit = String(food.servingSizeUnit || '').toLowerCase();
  let grams = null;
  let ml = null;
  if (Number.isFinite(servingSize) && servingSize > 0) {
    if (unit === 'g' || unit === 'grm' || unit === 'gram') grams = servingSize;
    else if (unit === 'ml' || unit === 'mlt') ml = servingSize;
    else if (unit === 'oz') grams = servingSize * 28.349523125;
  }

  const household = food.householdServingFullText || '';
  const servingLabel = describeServing({
    servingSize: household || (grams ? `${grams} g` : ml ? `${ml} ml` : ''),
    household,
    quantityGrams: grams,
    quantityMl: ml,
  });

  let calories = per100;
  if (grams) calories = (per100 * grams) / 100;
  else if (ml) calories = (per100 * ml) / 100;
  else if (food.dataType === 'Branded' && Number.isFinite(servingSize)) calories = per100;

  return {
    id: `usda-${food.fdcId}`,
    name: food.description,
    brand: food.brandOwner || food.brandName || food.dataType || '',
    calories: Math.round(calories),
    servingLabel,
    source: 'usda',
    barcode: food.gtinUpc || null,
  };
}

function uniqueFoods(foods) {
  const seen = new Set();
  const result = [];
  for (const food of foods) {
    if (!food) continue;
    const key = `${food.name.toLowerCase()}|${(food.brand || '').toLowerCase()}|${food.servingLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(food);
  }
  return result;
}

function relevanceScore(food, query) {
  const q = query.trim().toLowerCase();
  const name = String(food.name || '').toLowerCase();
  const brand = String(food.brand || '').toLowerCase();
  let score = 0;
  if (food.source === 'common') score += 80;
  if (name === q) score += 120;
  else if (name.startsWith(q)) score += 70;
  else if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(name)) score += 40;
  else if (name.includes(q) || brand.includes(q)) score += 10;
  const extraWords = name.split(/\s+/).filter(Boolean).length;
  score -= Math.min(extraWords, 12);
  if (food.calories > 1200) score -= 15;
  return score;
}

export function rankFoods(foods, query) {
  return [...foods].sort((a, b) => relevanceScore(b, query) - relevanceScore(a, query));
}

async function searchOpenFoodFactsClassic(query) {
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=15`;
  const { run } = withTimeout((signal) => fetchJson(url, signal));
  const data = await run;
  const products = Array.isArray(data.products) ? data.products : [];
  return products.map((product) => normalizeOffProduct(product)).filter(Boolean);
}

async function searchOpenFoodFactsModern(query) {
  const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(query)}&page_size=15&fields=code,product_name,product_name_en,generic_name,brands,serving_size,serving_quantity,nutriments,quantity`;
  const { run } = withTimeout((signal) => fetchJson(url, signal));
  const data = await run;
  const hits = Array.isArray(data.hits) ? data.hits : [];
  return hits.map((product) => normalizeOffProduct(product, product.code)).filter(Boolean);
}

async function searchUsda(query) {
  const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&query=${encodeURIComponent(query)}&pageSize=15`;
  const { run } = withTimeout((signal) => fetchJson(url, signal));
  const data = await run;
  const foods = Array.isArray(data.foods) ? data.foods : [];
  return foods.map(normalizeUsdaFood).filter(Boolean);
}

export async function searchFoods(query) {
  const q = query.trim();
  if (!q) return { foods: [], sources: [], errors: [] };

  const errors = [];
  const sources = [];
  const collected = [];

  const attempts = [
    ['Open Food Facts', () => searchOpenFoodFactsClassic(q)],
    ['Open Food Facts Search', () => searchOpenFoodFactsModern(q)],
    ['USDA FoodData Central', () => searchUsda(q)],
  ];

  const settled = await Promise.allSettled(attempts.map(([, run]) => run()));
  settled.forEach((result, index) => {
    const label = attempts[index][0];
    if (result.status === 'fulfilled' && result.value.length) {
      sources.push(label);
      collected.push(...result.value);
    } else if (result.status === 'rejected') {
      errors.push(`${label}: ${result.reason?.message || 'unavailable'}`);
    }
  });

  return {
    foods: rankFoods(uniqueFoods(collected), q).slice(0, 20),
    sources,
    errors,
  };
}

export async function lookupBarcode(barcode) {
  const code = String(barcode || '').replace(/\D/g, '');
  if (!code) throw new Error('Enter a numeric barcode.');

  const urls = [
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`,
    `https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(code)}.json`,
  ];

  let lastError = null;
  for (const url of urls) {
    try {
      const { run } = withTimeout((signal) => fetchJson(url, signal));
      const data = await run;
      if (data.status === 1 && data.product) {
        const food = normalizeOffProduct(data.product, code);
        if (food) return food;
        throw new Error('Product found, but calorie data is missing.');
      }
      lastError = new Error('No product found for that barcode.');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Barcode lookup failed.');
}

export function extractBarcode(raw) {
  const text = String(raw || '').trim();
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 8 && digits.length <= 14) return digits;
  const fromUrl = text.match(/\/product\/(\d{8,14})/i);
  return fromUrl ? fromUrl[1] : '';
}
