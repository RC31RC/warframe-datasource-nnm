import { object } from "./identity.js";
import { reportSupplement } from "./supplement-audit.js";

type Row = Record<string, unknown>;

/** 档位、轮换、阶段语义分别发布。相似命名的隔离库不适用普通赏金四组规则。 */
export function rewardDecks(catalog: Row): Row {
  const standard = /^\/Lotus\/Types\/Game\/MissionDecks\/(?:EidolonJobMissionRewards|VenusJobMissionRewards|DeimosMissionRewards)\/((?:Venus)?Tier[A-Z]|Narmer)Table[A-Z]Rewards$/iu;
  return Object.fromEntries(Object.entries(catalog).map(([key, stages]) => {
    if (!Array.isArray(stages) || !stages.every(Array.isArray)) throw new Error("Invalid reward stages: " + key);
    const deck: Row = { stages };
    const match = /^(\/.+\/[^/]+Table)([A-Z])Rewards$/iu.exec(key);
    if (match) {
      deck.rotationFamily = match[1];
      deck.rotation = match[2]!.toUpperCase();
      const tier = standard.exec(key)?.[1];
      if (tier) {
        if (stages.length !== 4) throw new Error("Recheck bounty phase model: " + key);
        deck.bountyTier = tier;
      }
    }
    return [key, deck];
  }));
}

/** 按同名来源交叉核验。等级分表保留原始身份，不能用基础名称合并概率或消解重名。 */
export function levelSources(pools: Row[]): void {
  const translated = new Map<string, Set<string>>();
  for (const pool of pools) {
    const name = pool.source__name, zh = pool.source__nameZh;
    if (!String(pool.category).endsWith(" Drops by Source") || typeof name !== "string" ||
        typeof zh !== "string" || !zh.trim() || name === zh) continue;
    const values = translated.get(name) ?? new Set<string>();
    values.add(zh);
    translated.set(name, values);
  }
  for (const pool of pools) {
    const levels = /^(.+) \(Level (\d+)\s*-\s*(\d+)\)$/u.exec(String(pool.source__name));
    if (!levels || Number(levels[2]) > Number(levels[3])) continue;
    const base = levels[1]!;
    pool.baseSource = base;
    pool.minLevel = Number(levels[2]);
    pool.maxLevel = Number(levels[3]);
    const names = translated.get(base);
    if (names?.size !== 1) continue;
    const [zh] = names;
    pool.baseSourceZh = zh;
    if (!pool.source__nameZh || pool.source__nameZh === pool.source__name)
      pool.source__nameZh = zh + "（等级 " + levels[2] + "–" + levels[3] + "）";
  }
}

/** 已确认的 1999 友军与官方通讯录关系。展示名随同批语言包更新。 */
export function hexAllies(language: Row): Row {
  const allies: Row = {};
  for (const agent of ["Amir", "Arthur", "Eleanor", "Aoi", "Lettie", "Quincy"]) {
    const nameKey = "/Lotus/Language/1999/Messenger" + (agent === "Amir" ? "Jabir" : agent) + "Name";
    const { text, zhText } = object(language[nameKey]);
    if (text !== agent || !zhText) throw new Error("Recheck Hex ally " + nameKey);
    const path = "/Lotus/Types/Gameplay/1999Wf/ProtoframeAllies/" + agent + "AllyAgent";
    reportSupplement(path, "1999 ally protocol + " + nameKey, "Export supplies agent name key");
    allies[path] = { nameKey, nameEn: text, nameZh: zhText };
  }
  return allies;
}

/** WM 极性代码对应游戏极性图标，不能用同名专精图标替换。 */
export function marketPolarities(icons: Row): void {
  const symbols = { naramon: "TACTIC", madurai: "ATTACK", vazarin: "DEFENSE",
    zenurik: "POWER", unairu: "WARD", umbra: "UMBRA" };
  for (const [code, suffix] of Object.entries(symbols)) {
    const key = "POLARITY_" + suffix;
    if (!icons[key]) throw new Error("Missing polarity icon " + key);
    object(icons[key]).marketPolarity = code;
    reportSupplement(code, "WM polarity + ExportTextIcons " + key, "WM supplies official icon token");
  }
}

/** 只收录精确的同目录 MOD 身份，保留 WM 实际返回的子模块路径。 */
export function linkSubMods(listings: Row[], catalog: Row): void {
  for (const listing of listings) {
    const raw = listing.gameRef;
    if (listing.gameRefStatus !== "unresolved_catalog_identity" || typeof raw !== "string"
        || !raw.startsWith("/Lotus/Upgrades/Mods/") || !raw.endsWith("SPSubMod") || catalog[raw]) continue;
    const path = raw.slice(0, -"SubMod".length) + "Mod";
    const item = object(catalog[path]);
    if (!listing.name || item.name !== listing.name || item.uniqueName !== path || !item.zhName) continue;
    reportSupplement(raw, path + " + identical English name", "WM supplies the primary MOD reference");
    listing.marketGameRef = raw;
    listing.gameRef = path;
    listing.gameItem__uniqueName = path;
    listing.gameRefStatus = "matched";
    listing.gameItem__resolution = "submod_parent";
    listing.gameItem__nameZh = item.zhName;
    listing.zhName = item.zhName;
    if (item.iconUrl) listing.gameItem__iconUrl = item.iconUrl;
  }
}

/** 静态计数在双语展开后写入，原始语言键保留，动态友军、颜色标记留给对应场景。 */
export function challengeDescriptions(challenges: Row, countField: string): void {
  for (const value of Object.values(challenges)) {
    const row = object(value);
    const count = row[countField];
    if (typeof count !== "number" || !Number.isFinite(count)) continue;
    for (const key of ["descriptionEn", "descriptionZh"]) {
      const text = row[key];
      if (typeof text === "string") row[key] = text.replaceAll("|COUNT|", String(count));
    }
  }
}

/** 遗物仅保留百分比。不同作用域的触发率和无法确认的原文继续独立保留。 */
export function relicPercentages(value: unknown): void {
  if (Array.isArray(value)) return value.forEach(relicPercentages);
  if (!value || typeof value !== "object") return;
  const row = object(value);
  if (Object.hasOwn(row, "probability")) {
    const { probability, dropChancePercent } = row;
    if (typeof probability !== "number" || typeof dropChancePercent !== "number" || probability < 0 ||
        probability > 1 || Math.abs(probability * 100 - dropChancePercent) > 1e-10)
      throw new Error("Inconsistent relic drop percentage");
    delete row.probability;
  }
  Object.values(row).forEach(relicPercentages);
}

/** 同一物品的工具提示图标独立保留，名称可直接做双语索引。只识别成对出现的已知前缀。 */
export function separateNameIcons(records: Row[]): void {
  const marker = /^<(SHARD_[A-Z]+_SIMPLE|ARCHWING)>\s*/u;
  for (const row of records) {
    const names = ["name", "nameEn", "nameZh", "zhName", "gameItem__name", "gameItem__nameEn", "gameItem__nameZh"];
    const symbols = new Set<string>();
    for (const key of names) {
      const label = row[key];
      if (typeof label !== "string") continue;
      const token = marker.exec(label)?.[1];
      if (!token) continue;
      symbols.add(token);
      row[key] = label.replace(marker, "");
    }
    if (symbols.size > 1) throw new Error("Conflicting item name icons");
    if (symbols.size) row.nameIcon = [...symbols][0];
  }
}
