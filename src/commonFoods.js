export const COMMON_FOODS = [
  { id: 'common-banana', name: 'Banana', brand: 'Fresh fruit', calories: 105, servingLabel: '1 banana', source: 'common' },
  { id: 'common-apple', name: 'Apple', brand: 'Fresh fruit', calories: 95, servingLabel: '1 apple', source: 'common' },
  { id: 'common-egg', name: 'Egg', brand: 'Large', calories: 72, servingLabel: '1 egg', source: 'common' },
  { id: 'common-chicken', name: 'Chicken breast', brand: 'Cooked', calories: 187, servingLabel: '4 oz', source: 'common' },
  { id: 'common-rice', name: 'White rice', brand: 'Cooked', calories: 206, servingLabel: '1 cup', source: 'common' },
  { id: 'common-oats', name: 'Oatmeal', brand: 'Cooked', calories: 166, servingLabel: '1 cup', source: 'common' },
  { id: 'common-yogurt', name: 'Greek yogurt', brand: 'Plain, nonfat', calories: 133, servingLabel: '1 cup', source: 'common' },
  { id: 'common-pb', name: 'Peanut butter', brand: 'Creamy', calories: 191, servingLabel: '2 tbsp', source: 'common' },
  { id: 'common-milk', name: 'Whole milk', brand: 'Dairy', calories: 149, servingLabel: '1 cup', source: 'common' },
  { id: 'common-bread', name: 'Bread', brand: 'Whole wheat', calories: 81, servingLabel: '1 slice', source: 'common' },
  { id: 'common-avocado', name: 'Avocado', brand: 'Fresh', calories: 120, servingLabel: '½ avocado', source: 'common' },
  { id: 'common-salmon', name: 'Salmon', brand: 'Cooked', calories: 233, servingLabel: '4 oz', source: 'common' },
  { id: 'common-coffee', name: 'Coffee', brand: 'Black', calories: 2, servingLabel: '1 cup', source: 'common' },
  { id: 'common-almonds', name: 'Almonds', brand: 'Raw', calories: 164, servingLabel: '1 oz', source: 'common' },
];

export function searchCommonFoods(query) {
  const q = query.trim().toLowerCase();
  if (!q) return COMMON_FOODS.slice(0, 8);
  return COMMON_FOODS.filter((food) => `${food.name} ${food.brand}`.toLowerCase().includes(q));
}
