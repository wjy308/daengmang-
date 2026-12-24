export const CRAFT_ITEMS = {
  crystal: { name: "생명의 결정", id: 6899001, bundle: 100 },
  accessory: { name: "장신구 마력핵", id: 66420001, bundle: 1 },
  relic: { name: "보구 마력핵", id: 66420003, bundle: 1 },
  fusion: { name: "루멘테르 융화 재료", id: 66420015, bundle: 1 },
  healing: { name: "정령의 회복약", id: 101063, bundle: 1 },
  atropine: { name: "아드로핀 물약", id: 101291, bundle: 1 },
  awakening: { name: "각성 물약", id: 101072, bundle: 1 },
  skewer: { name: "명인의 쫄깃한 꼬치구이", id: 6854009, bundle: 10 },
} as const;

export type ItemKey = keyof typeof CRAFT_ITEMS;
export const ITEM_KEYS = Object.keys(CRAFT_ITEMS) as ItemKey[];
export type Prices = Partial<Record<ItemKey, number>>;
export const VOLUME_DAYS = 7;
// 보유량 무관 모드에서 거래량을 비교할 때만 쓰는 고정 기준이다.
export const REFERENCE_CRYSTALS = 30_000;
export type TradeVolume = {
  today: number | null;
  yesterday: number | null;
  dailyAverage: number | null;
  daysCounted: number;
};
export type MarketSnapshot = {
  prices: Prices;
  volumes: Partial<Record<ItemKey, TradeVolume>>;
  checkedAt: number;
};

export function marketDate(now: number, daysAgo = 0) {
  return new Date(now + 9 * 3_600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

// 한국 시간 기준으로 끝난 날짜만 집계한다. 거래 0건은 평균에 포함하고 누락된 날은 제외한다.
export function summarizeVolume(stats: unknown[], now: number): TradeVolume {
  const counts = new Map<string, number>();
  for (const row of stats) {
    if (!row || typeof row !== "object" || !("Date" in row) || !("TradeCount" in row)) continue;
    const count = row.TradeCount;
    if (typeof row.Date === "string" && typeof count === "number" && Number.isSafeInteger(count) && count >= 0) {
      counts.set(row.Date, count);
    }
  }
  const countAt = (daysAgo: number) => counts.get(marketDate(now, daysAgo)) ?? null;
  let total = 0;
  let daysCounted = 0;
  for (let i = 1; i <= VOLUME_DAYS; i++) {
    const count = countAt(i);
    if (count === null) continue;
    total += count;
    daysCounted++;
  }
  return {
    today: countAt(0), yesterday: countAt(1), daysCounted,
    dailyAverage: daysCounted ? total / daysCounted : null,
  };
}

// 제작 1회당 결정 사용량, 기본 제작비, 완제품 수량.
export const RECIPES = [
  { key: "accessory", crystals: 300, cost: 600, output: 10 },
  { key: "relic", crystals: 900, cost: 1800, output: 10 },
  { key: "fusion", crystals: 200, cost: 520, output: 10 },
  { key: "healing", crystals: 25, cost: 30, output: 3 },
  { key: "atropine", crystals: 30, cost: 30, output: 3 },
  { key: "awakening", crystals: 25, cost: 30, output: 3 },
  { key: "skewer", crystals: 52, cost: 35, output: 10 },
] as const;

// null은 보유량을 쓰지 않고 결정 한 묶음(100개)당 수익을 환산하는 모드다.
export function estimateCrafting(amount: number | null, discount: number, saleFee: number, prices: Prices) {
  const crystal = prices.crystal;
  if (!crystal || (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) ||
      !(discount >= 0 && discount <= 100) || !(saleFee >= 0 && saleFee < 100)) return null;

  const bundle = CRAFT_ITEMS.crystal.bundle;
  const perHundred = amount === null;
  const netRate = (100 - saleFee) / 100;
  const afterFee = (sales: number) => perHundred ? sales * netRate : Math.round(sales * netRate);
  const bundles = perHundred ? 1 : Math.floor(amount / bundle);
  const directSales = bundles * crystal;
  const direct = { bundles, sales: directSales, net: afterFee(directSales), left: perHundred ? 0 : amount % bundle };

  const products = RECIPES.flatMap(recipe => {
    const price = prices[recipe.key];
    if (!price) return [];
    // 비교용 수익은 레시피별로 비례 환산한다. 1회에 결정 900개를 쓰는 제작도 비교할 수 있다.
    const runs = perHundred ? bundle / recipe.crystals : Math.floor(amount / recipe.crystals);
    const quantity = runs * recipe.output;
    const saleBundle = CRAFT_ITEMS[recipe.key].bundle;
    // 100개당 수익과 별개로, 같은 규모로 실제 제작 가능한 판매 묶음 수를 비교한다.
    const comparisonRuns = perHundred ? Math.floor(REFERENCE_CRYSTALS / recipe.crystals) : runs;
    const comparisonBundles = comparisonRuns * recipe.output / saleBundle;
    const used = perHundred ? bundle : runs * recipe.crystals;
    const craftCost = Math.round(recipe.cost * (100 - discount) / 100);
    // 물약처럼 한 묶음 미만을 쓰는 경우에도 실제 사용량만큼 환산한다.
    const materialCost = used * crystal / bundle;
    const sales = quantity / saleBundle * price;
    const net = afterFee(sales);
    const received = net - runs * craftCost;
    // 남은 결정을 팔았다고 가정하지 않고, 실제 사용량만 직판했을 때와 비교한다.
    const directNet = afterFee(materialCost);
    const extra = received - directNet;
    const extraPercent = directNet > 0 ? extra / directNet * 100 : null;
    const profit = received - materialCost;
    const perRun = craftCost + recipe.crystals * crystal / bundle;
    return [{
      ...recipe, price, runs, quantity, used, left: perHundred ? 0 : amount - used, sales, net, received,
      craftCost, materialCost, extra, extraPercent, profit, saleBundle, comparisonBundles,
      roi: runs ? profit / (runs * perRun) * 100 : 0,
      breakEven: Math.ceil(perRun / (recipe.output / saleBundle * netRate)),
    }];
  }).sort((a, b) => Number(b.runs > 0) - Number(a.runs > 0) || b.extra - a.extra);
  return { perHundred, direct, products, best: products.find(p => p.runs && p.extra > 0) };
}

type Product = NonNullable<ReturnType<typeof estimateCrafting>>["products"][number];

// 어제까지의 일평균 거래량에 대한 판매 묶음 수의 비율로 비교한다.
// 점수는 추천 순서에만 사용하며 실제 수익과 이득률을 바꾸지 않는다.
export function recommendCraft(products: Product[], volumes: MarketSnapshot["volumes"]) {
  let pick: { product: Product; share: number; score: number } | undefined;
  for (const product of products) {
    const daily = volumes[product.key]?.dailyAverage;
    if (!product.runs || product.extra <= 0 || !daily) continue;
    const share = product.comparisonBundles / daily;
    if (share > 1) continue;
    const score = product.extra / (1 + share);
    if (!pick || score > pick.score || (score === pick.score && share < pick.share)) {
      pick = { product, share, score };
    }
  }
  return pick;
}
