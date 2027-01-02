import { challengeDescriptions, hexAllies, levelSources, linkSubMods, marketPolarities, relicPercentages, rewardDecks, separateNameIcons } from "./static-facts.js";
import { reportSupplement } from "./supplement-audit.js";
import { createHash } from "node:crypto";
import type { DatasetFileInput } from "../domain/contracts.js";
import { canonicalProductPath } from "../publish/product-layout.js";
import { object, read } from "./identity.js";

type Row = Record<string, unknown>;
const rows = (input: unknown) => (input as unknown[]).map(object);

// 官方掉落表分类与世界状态集团代码，禁止用本地化展示名做模糊匹配。
const syndicates = new Map([
  ["Albrecht's Laboratories Bounty Rewards", "EntratiLabSyndicate"],
  ["Cambion Drift Bounty Rewards", "EntratiSyndicate"],
  ["Cetus Bounty Rewards", "CetusSyndicate"],
  ["Hex Bounty Rewards", "HexSyndicate"],
  ["Orb Vallis Bounty Rewards", "SolarisSyndicate"],
  ["Tau Fornax Bounty Rewards", "TauFornaxSyndicate"],
  ["Zariman Bounty Rewards", "ZarimanSyndicate"],
]);

/** 这里是静态掉落表的区间，不能用于替代世界状态本轮任务等级。 */
export function identifyPool(pool: Row, languages: Row): void {
  const title = String(pool.source__name);
  const syndicate = syndicates.get(String(pool.category));
  if (syndicate) pool.syndicate = syndicate;
  const levels = /^Level\s+(\d{1,3})\s*-\s*(\d{1,3})\b/u.exec(title);
  if (!levels || Number(levels[1]) > Number(levels[2])) return;
  pool.minLevel = Number(levels[1]);
  pool.maxLevel = Number(levels[2]);
  if (syndicate !== "TauFornaxSyndicate") return;
  const site = /^ Tau Fornax (Casino|Docks|Junkyard) Bounty$/u.exec(title.slice(levels[0].length))?.[1];
  if (!site) return;
  pool.siteKey = "TauFornax" + site;
  const name = object(languages["/Lotus/Language/TauMafia/Hub" + site + "Name"]);
  if (name.text) pool.siteName = name.text;
  if (name.zhText) pool.siteNameZh = name.zhText;
}

/** 兼容 WM 两种输入拼写，显式 false 不等于缺失。 */
export function normalizeAttribute(row: Row): void {
  for (const [alias, key] of [["negative_only", "negativeOnly"], ["positive_is_negative", "positiveIsNegative"],
    ["search_only", "searchOnly"], ["units", "unit"]] as const) {
    if (!Object.hasOwn(row, alias)) continue;
    if (Object.hasOwn(row, key) && row[alias] !== row[key]) throw new Error("Conflicting WM field " + alias);
    row[key] = row[alias];
    delete row[alias];
  }
}

/** 保留交易分类。Bubonico 的卡面参数以游戏父类为证，父类变更时阻止错误归类。 */
export function statType(listing: Row, parents: Map<unknown, unknown>): unknown {
  if (listing.group === "archgun") return "archgun";
  if (listing.group === "secondary") return "pistol";
  if (listing.slug === "bubonico" && listing.rivenType === "rifle") {
    if (parents.get(listing.gameRef) !== "/Lotus/Weapons/Tenno/Shotgun/LotusShotgun")
      throw new Error("Recheck Bubonico weapon inheritance");
    reportSupplement("bubonico", "ExportWeapons: LotusShotgun parent", "WM corrects rivenType");
    return "shotgun";
  }
  return listing.rivenType;
}

/** 同批次完整路径唯一且遗物反向引用同一商品时，才采纳市场身份。 */
export function linkRelics(relics: Row[], listings: Row[]): void {
  const byPath = new Map<unknown, Row | undefined>();
  for (const relic of relics) {
    if (relic.uniqueName) byPath.set(relic.uniqueName, byPath.has(relic.uniqueName) ? undefined : relic);
  }
  for (const listing of listings) {
    if (listing.gameRefStatus !== "unresolved_catalog_identity") continue;
    const relic = byPath.get(listing.gameRef);
    if (relic && listing.slug && rows(relic.marketListings).some(item =>
      item.slug === listing.slug && item.gameRef === listing.gameRef)) {
      listing.gameRefStatus = "matched";
      listing.gameItem__resolution = "relic_match";
    }
  }
}

/** 在最后一轮双语展开后核验跨文件关系，不把上一次发布结果作为证据。 */
export function resolveProductRelations(files: DatasetFileInput[]): DatasetFileInput[] {
  const catalog = new Map(files.map(file => [canonicalProductPath(file.path), file]));
  const load = (path: string) => read(catalog.get(path)!);
  return files.map(file => {
    const path = canonicalProductPath(file.path);
    let product: unknown;
    switch (path) {
      case "reference/item-localizations.json":
      case "equipment/weapons.json":
      case "equipment/archwings.json":
      case "items/misc-items.json":
        product = read(file);
        separateNameIcons(Array.isArray(product) ? rows(product) : Object.values(object(product)).map(object));
        break;
      case "rewards/reward-pools.json":
        product = rewardDecks(object(read(file)));
        break;
      case "rewards/drop-tables.json":
        product = read(file);
        levelSources(rows(object(product).contexts));
        break;
      case "rewards/relics.json":
        product = read(file);
        relicPercentages(product);
        break;
      case "progression/challenges.json":
        product = read(file);
        challengeDescriptions(object(product), "requiredCount");
        break;
      case "progression/nightwave.json":
        product = read(file);
        challengeDescriptions(object(object(product).challenges), "required");
        break;
      case "reference/text-icons.json":
        product = read(file);
        marketPolarities(object(product));
        break;
      case "worldstate/activities.json":
        product = read(file);
        object(product).bounties__allies = hexAllies(object(load("reference/language-strings.json")));
        break;
      case "rewards/bounties.json": {
        const language = object(load("reference/language-strings.json"));
        product = read(file);
        for (const pools of Object.values(object(object(product).rewardPools)))
          for (const pool of rows(pools)) identifyPool(pool, language);
        break;
      }
      case "market/trade-items.json":
        product = read(file);
        linkSubMods(rows(product), object(load("reference/item-localizations.json")));
        separateNameIcons(rows(product));
        linkRelics(rows(object(load("rewards/relics.json")).relics), rows(product));
        break;
      case "upgrades/riven-weapons.json": {
        const parents = new Map(rows(load("equipment/weapons.json")).map(row => [row.uniqueName, row.parentName]));
        product = read(file);
        for (const weapon of rows(object(product).weapons))
          for (const listing of rows(weapon.marketListings)) listing.statType = statType(listing, parents);
        break;
      }
      case "upgrades/riven-attributes.json":
        product = read(file);
        for (const row of rows(product)) normalizeAttribute(row);
        break;
      default: return file;
    }
    const content = JSON.stringify(product, null, 2) + "\n";
    const recordCount = path === "worldstate/activities.json"
      ? (file.recordCount ?? 0) + Object.keys(object(object(product).bounties__allies)).length : file.recordCount;
    return { ...file, content, ...(recordCount === undefined ? {} : { recordCount }), source: { ...file.source,
      upstreamRevision: createHash("sha256").update(content).digest("hex"),
      transformer: "warframe-datasource-nnm/product-relations@2" } };
  });
}
