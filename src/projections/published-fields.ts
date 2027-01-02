import { canonicalIdentity } from "./identity.js";
import { resolveProductRelations } from "./product-relations.js";
import { createHash } from "node:crypto";
import type { DatasetFileInput } from "../domain/contracts.js";
import { canonicalProductPath } from "../publish/product-layout.js";

// 最后统一物品引用，避免改变采集阶段的原始键、文本和资源 URL。数组元素沿用所属字段。
const storePrefix = "/Lotus/StoreItems/";
const itemFields = new Set(["StoreItem", "storeItem", "initiationReward", "storeItemReward", "uniqueName",
  "type", "item__uniqueName", "rewardName", "itemType", "itemsToGiveWhenTriggered", "missionReward__items",
  "giftingBonus", "typeName"]);

type Row = Record<string, unknown>;
type Rule = readonly [duplicate: string, canonical: string];
const identity = ["recordKey", "uniqueName"] as const;
const english = ["nameEn", "name"] as const;
const description = ["descriptionEn", "description"] as const;
const market = [["recordKey", "slug"], ["url_name", "slug"], english] as const;

// 只声明已核对同义、同值的直接字段。部分资料的 name 是语言键，不能全局删 nameEn。
interface PublishedProduct {
  domain: string;
  title: string;
  purpose: string;
  merge?: readonly Rule[];
}

/** 唯一发布清单。成品路径、业务边界和可合并的同义字段与下游逐文件对应。 */
export const products = new Map<string, PublishedProduct>([
  ["crafting/recipes.json", { domain: "RECIPE", title: "制作配方",
    purpose: "制造配方。蓝图业务键关联产物、材料、数量和制作耗时，供配方与材料反查使用。", merge: [english, identity, ["resultItem__uniqueName", "resultType"], ["resultItem__nameEn", "resultItem__name"]] }],
  ["crafting/dojo-recipes.json", { domain: "DOJO_RECIPE", title: "道场配方",
    purpose: "道场研究、制造、房间及装饰配方。按分组和完整配方键读取成本与产物，保留与普通铸造配方的区别。" }],
  ["equipment/abilities.json", { domain: "ABILITY", title: "技能",
    purpose: "技能定义。以技能身份读取双语名称、说明和图标，通过拥有者业务键关联装备。", merge: [english, identity] }],
  ["equipment/archwings.json", { domain: "ARCHWING", title: "Archwing",
    purpose: "曲翼装备定义。按装备身份查询基础属性、外观及技能，用于曲翼资料和物品引用。", merge: [english, description, identity] }],
  ["equipment/companions-animals.json", { domain: "ANIMAL", title: "动物同伴与保育生物",
    purpose: "动物同伴及保育生物定义。按完整对象路径读取生物名称、保育声望和奖励引用。" }],
  ["equipment/companions-sentinels.json", { domain: "SENTINELS", title: "机械同伴",
    purpose: "同伴装备定义。按完整装备路径查询属性与图标，保留守护和其他同伴的独立身份。", merge: [identity] }],
  ["equipment/gear.json", { domain: "GEAR", title: "消耗道具",
    purpose: "消耗品和装备栏道具定义。以道具完整路径读取名称、说明及图标，供奖励和商人展示使用。", merge: [english, description, identity] }],
  ["equipment/railjack-weapons.json", { domain: "RAILJACK_WEAPON", title: "九重天武器",
    purpose: "九重天武器定义。以装备身份读取伤害、射速、槽位等属性，保留与普通武器的区别。", merge: [english, identity] }],
  ["equipment/resource-drones.json", { domain: "DRONES", title: "资源无人机",
    purpose: "资源无人机定义。按无人机身份查询容量、采集、耐久和概率参数。", merge: [english, description, identity] }],
  ["equipment/ships.json", { domain: "SHIP", title: "飞船",
    purpose: "飞船与登陆艇定义。按飞船身份读取分类和外观资料，供装备或物品查询使用。", merge: [english, description, identity] }],
  ["equipment/warframes.json", { domain: "WARFRAME", title: "战甲",
    purpose: "战甲定义。按战甲身份查询属性、变体、被动和技能；同名外观由外观表保存。", merge: [english, identity] }],
  ["equipment/weapons.json", { domain: "WEAPON", title: "武器",
    purpose: "武器定义。按武器身份查询槽位、伤害、暴击等属性，并为奖励与交易物品提供名称和图标。", merge: [english, identity] }],
  ["items/ayatan-treasures.json", { domain: "AYATAN", title: "阿耶檀识珍宝",
    purpose: "阿耶檀识珍宝定义。按珍宝路径读取稀有度、插槽及展示资料，供奖品识别。", merge: [english, description, identity] }],
  ["items/boosters.json", { domain: "BOOSTER", title: "增幅器",
    purpose: "增幅器物品定义。按物品路径读取名称和类型；本轮全服增益的时间和倍率由动态快照提供。" }],
  ["items/bundles.json", { domain: "BUNDLE", title: "礼包",
    purpose: "礼包定义。以礼包路径读取组成物品及分类，用于商城和奖励中的礼包展示。" }],
  ["items/captura-scenes.json", { domain: "CAPTURA", title: "Captura 场景",
    purpose: "Captura 场景物品定义。按物品路径获取名称和图标；场景键与掉落地点分开解析。", merge: [english, identity] }],
  ["items/components.json", { domain: "COMPONENT", title: "制造部件",
    purpose: "制造部件定义。按部件身份补齐配方材料、遗物及奖励的名称和图标。", merge: [english, identity] }],
  ["items/credit-bundles.json", { domain: "CREDIT_BUNDLE", title: "现金礼包",
    purpose: "有独立类型路径的现金包定义。可按路径确认奖励类型及现金数量；动态字段中的现金数额以原值为准。" }],
  ["items/customizations.json", { domain: "CUSTOMS", title: "外观定制",
    purpose: "定制选项及基础资源关系。按定制身份读取说明和图片，保持与外观皮肤的来源归属。", merge: [identity] }],
  ["items/decorations.json", { domain: "DECORATION", title: "装饰",
    purpose: "装饰品定义。按装饰品身份查询图标、说明和容量消耗，供装饰及奖励展示。", merge: [english, identity] }],
  ["items/endo-bundles.json", { domain: "FUSION_BUNDLES", title: "内融核心包",
    purpose: "内融核心包定义。按包路径读取内融核心数量和图标，适用于带物品身份的奖励。", merge: [description, identity] }],
  ["items/internal-definitions.json", { domain: "INTERNAL_DEFINITION", title: "内部定义",
    purpose: "仅用于关联的内部定义。完整路径可定位父级及物品引用，该领域不加入普通物品名索引。" }],
  ["items/misc-items.json", { domain: "MISC", title: "杂项",
    purpose: "杂项物品定义。以具体对象路径查询名称、说明和图标，用于未归入专门类别的奖励与商品。", merge: [identity] }],
  ["items/resources.json", { domain: "RESOURCES", title: "资源",
    purpose: "资源物品定义。按路径查询材料、代币等资源名称与图标，供掉落、配方和兑换展示使用。", merge: [english, identity] }],
  ["items/reward-packs.json", { domain: "REWARD_PACK", title: "随机奖励包",
    purpose: "随机奖励包定义。按包键查询候选组件和抽取规则；具体获得物品取自实际结算。" }],
  ["items/skins.json", { domain: "SKIN", title: "外观",
    purpose: "皮肤和外观物品定义。使用外观自身路径解析名称和图片，保留与基础装备的关系。", merge: [identity] }],
  ["items/songs.json", { domain: "SONG", title: "歌曲",
    purpose: "歌曲物品定义。按物品身份查询名称、描述及购买属性，供音乐物品或商城资料展示。", merge: [english, identity] }],
  ["items/supply-drops.json", { domain: "SUPPLY_DROP", title: "补给",
    purpose: "补给类物品定义。按完整物品路径读取名称、说明和相关引用，供补给资料和奖品展示。", merge: [english, description, identity] }],
  ["market/trade-items.json", { domain: "MARKET_ITEM", title: "市场商品",
    purpose: "Warframe Market 商品身份映射。通过市场商品代码与游戏物品路径关联交易命令和物品资料；即时订单独立获取。", merge: [...market, ["gameItem__uniqueName", "gameRef"], ["gameItem__nameEn", "gameItem__name"]] }],
  ["progression/achievements.json", { domain: "ACHIEVEMENT", title: "成就",
    purpose: "成就定义。按成就键查询名称、目标和图标，用于成就资料和展示。" }],
  ["progression/challenges.json", { domain: "CHALLENGE", title: "挑战",
    purpose: "通用挑战及 1999 日历挑战定义。按挑战完整路径读取目标、计数和奖励引用，用于解释动态挑战。" }],
  ["progression/intrinsics.json", { domain: "INTRINSIC", title: "内源之力",
    purpose: "内源之力成长定义。按分支及等级读取技能说明和晋级资料，用于成长查询。" }],
  ["progression/nightwave.json", { domain: "NIGHTWAVE", title: "午夜电波静态定义",
    purpose: "午夜电波静态挑战及奖励定义。按挑战路径读取名称、计数和声望，当前发布的挑战及周次由动态快照提供。" }],
  ["reference/images.json", { domain: "IMAGE", title: "图片引用",
    purpose: "图标资产路径与内容哈希的索引。按原始图片路径定位可用图片资源，物品归属由对应定义确定。" }],
  ["reference/item-localizations.json", { domain: "ITEM_LOCALIZATION", title: "物品双语映射",
    purpose: "物品路径到双语名称、说明及图标的映射。为具有同一游戏身份的物品补展示信息。" }],
  ["reference/ability-owner-localizations.json", { domain: "ABILITY_OWNER_LOCALIZATION", title: "技能拥有者双语映射",
    purpose: "技能拥有者的双语展示映射。按战甲或装备路径取得其技能列表、说明和图标。" }],
  ["reference/upgrade-localizations.json", { domain: "UPGRADE_LOCALIZATION", title: "升级多行双语映射",
    purpose: "升级对象的双语名称、图标及多段描述。按升级完整路径为 MOD 或其他升级资料补正文。" }],
  ["reference/language-strings.json", { domain: "LANGUAGE_STRING", title: "双语语言字典",
    purpose: "游戏语言键到双语文本的字典。用完整语言键解析名称和说明；翻译文本本身不承担物品身份。" }],
  ["reference/text-icons.json", { domain: "TEXT_ICON", title: "文本图标",
    purpose: "文本图标标记在各平台的映射。以标记代码查询对应资源，供游戏文案显示。" }],
  ["rewards/bounties.json", { domain: "BOUNTY", title: "赏金定义与奖励池",
    purpose: "赏金定义与按地区、难度整理的静态候选奖池。定义按任务完整路径取标题和候选阶段，地区奖池使用自身分组键。" }],
  ["rewards/drop-tables.json", { domain: "DROP_TABLE", title: "掉落表",
    purpose: "按来源场景和地区组织的官方掉落资料。用于掉落来源反查与已核验的沉沦之地奖池映射，实际结算由游戏给出。" }],
  ["rewards/relics.json", { domain: "RELIC", title: "虚空遗物",
    purpose: "遗物与各精炼等级的奖励和来源。按遗物身份查询内容或反查部件，保留各稀有度的概率。", merge: [english, identity] }],
  ["rewards/reward-pools.json", { domain: "REWARD_POOL", title: "奖励池",
    purpose: "以游戏奖励池完整路径保存阶段、物品、数量和概率。动态赏金下发池路径时用它连接静态奖励。" }],
  ["upgrades/arcanes.json", { domain: "ARCANE", title: "赋能",
    purpose: "赋能定义。以赋能身份查询等级效果和稀有度，为掉落和物品引用补名称。", merge: [english, identity] }],
  ["upgrades/avionics.json", { domain: "AVIONIC", title: "航电",
    purpose: "九重天航电定义。按升级对象路径读取极性、容量消耗和等级效果。", merge: [english, identity] }],
  ["upgrades/focus-upgrades.json", { domain: "FOCUS", title: "专精",
    purpose: "专精能力升级定义。按升级对象路径查询专精消耗和等级效果，用于专精树说明。", merge: [english, identity] }],
  ["upgrades/mod-sets.json", { domain: "MOD_SET", title: "MOD 套装",
    purpose: "MOD 套装定义。按套装身份读取成员及套装效果，单张 MOD 的独立属性由 MOD 表提供。", merge: [identity] }],
  ["upgrades/mods.json", { domain: "UPGRADE", title: "MOD",
    purpose: "MOD 主定义。按升级身份读取名称、容量消耗、适配对象和等级效果，供 MOD 与奖励查询。", merge: [english, identity] }],
  ["upgrades/riven-attributes.json", { domain: "RIVEN_ATTRIBUTE", title: "裂罅属性",
    purpose: "裂罅属性与市场属性代码的映射。说明前后缀、单位和适用范围，用于归一词条及数值分析。", merge: [...market] }],
  ["upgrades/riven-definitions.json", { domain: "RIVEN_DEFINITION", title: "裂罅定义",
    purpose: "按类别归纳的裂罅静态定义。提供通用容量、极性与升级参数，用于裂罅结构解释。", merge: [english, identity] }],
  ["upgrades/riven-weapons.json", { domain: "RIVEN_WEAPON", title: "裂罅武器完整映射",
    purpose: "裂罅武器、适配类别、游戏身份及市场交易标识的映射。用于组合成交记录和读取武器倾向。", merge: [english] }],
  ["world/codex.json", { domain: "CODEX", title: "资料库",
    purpose: "资料库对象、碎片、歌曲等分类定义。按分类和完整身份查询资料页、名称或说明。" }],
  ["world/enemies.json", { domain: "ENEMY", title: "敌人",
    purpose: "敌人对象、行为层和关联掉落清单等定义。按分组及游戏对象路径定位敌人；同名代理和实体保留各自身份。" }],
  ["world/inbox-messages.json", { domain: "INBOX", title: "邮件",
    purpose: "收件箱消息模板与附件引用定义。以邮件物品路径取得发件人、正文和附件，玩家是否收到由运行时决定。" }],
  ["world/quest-keys.json", { domain: "KEYS", title: "任务钥匙",
    purpose: "任务钥匙与任务链定义。按钥匙路径读取任务身份、阶段和道具说明。", merge: [identity] }],
  ["world/star-chart.json", { domain: "REGION", title: "星图节点",
    purpose: "静态星图节点和所属星球或星系。以节点代码关联地域、基础任务类型和阵营，本轮裂缝等活动使用自身任务类型。" }],
  ["world/tilesets.json", { domain: "TILESET", title: "场景",
    purpose: "地图场景和其中可用任务的定义。以场景键查询基础阵营、关卡资料与任务定义。" }],
  ["world/vendors.json", { domain: "VENDOR", title: "商人目录",
    purpose: "静态商人商品目录。以商人清单路径查询商品、价格和图标；当前轮换按动态来源或受管顺序确认。" }],
  ["worldstate/activities.json", { domain: "ACTIVITY", title: "科研、沉沦之地和赏金友军",
    purpose: "科研、沉沦之地的静态规则及 1999 赏金友军身份。以活动族、分组和短码确认模式、条件及说明；每周任务由官方快照提供。" }],
  ["worldstate/bosses.json", { domain: "BOSS", title: "执刑官",
    purpose: "执刑官代码到首领名称和源力石候选定义的映射。动态猎杀给出本轮首领，阶段实际奖励需有相应动态证据。", merge: [english] }],
  ["worldstate/factions.json", { domain: "FACTION", title: "阵营",
    purpose: "阵营代码簿。通过官方阵营代码和可唯一确认的名称解析入侵双方、星图和活动阵营。", merge: [english] }],
  ["worldstate/fissure-modifiers.json", { domain: "FISSURE_MODIFIER", title: "裂缝",
    purpose: "裂缝等级代码簿。按等级代码解析遗物阶级和裂缝名称；节点、任务和时间来自动态活动。", merge: [english] }],
  ["worldstate/mission-types.json", { domain: "MISSION_TYPE", title: "任务类型",
    purpose: "官方任务类型代码簿。用稳定任务代码或唯一名称解释动态任务类型；补充源简称先核对受管映射。", merge: [english] }],
  ["worldstate/syndicates.json", { domain: "SYNDICATE", title: "集团",
    purpose: "集团定义。按集团代码取双语名称、图标和基础规则，用于集团任务及赏金；不同赛季可能共享展示名。", merge: [english] }],
  ["worldstate/upgrade-types.json", { domain: "UPGRADE_TYPE", title: "全局增益",
    purpose: "全局增益类型词典。用类型代码查询显示名；倍率、运算类型和有效时间来自官方动态快照。", merge: [english] }],
]);

// 记录中的 WM 商品名可有独立检索别名，保留 nameEn。只合并与 slug 相同的冗余标识。
type NestedRule = readonly [parent: string, fields: readonly Rule[]];
const itemName = ["item__nameEn", "item__name"] as const;
const sourceName = ["source__nameEn", "source__name"] as const;
const nestedRules = new Map<string, readonly NestedRule[]>([
  ["RECIPE", [["ingredients", [itemName, ["item__uniqueName", "ItemType"]]]]],
  ["DROP_TABLE", [["*", [english]], ["contexts", [sourceName]], ["rewards", [itemName]], ["resources", [itemName]]]],
  ["BOUNTY", [["*", [sourceName]], ["rewards", [itemName]]]],
  ["RELIC", [["*", [english, description]], ["rewards", [itemName]], ["dropTableEntries", [itemName]], ["rotations", [itemName]]]],
  ["KEYS", [["rotations", [itemName]]]],
  ["REGION", [["*", [english, ["nodeKey", "uniqueName"], ["missionNameEn", "missionName"]]], ["rotations", [itemName]], ["resources", [itemName]]]],
  ["ENEMY", [["avatarTypes", [["reference__nameEn", "reference__name"]]]]],
  ["RIVEN_WEAPON", [["marketListings", [["recordKey", "slug"], ["url_name", "slug"]]]]],
  ["ARCHWING", [["abilities", [identity, english, description]]]],
  ["WARFRAME", [["abilities", [identity, english, description]]]],
]);

/** 同步在离线维护目录中列出已合并的嵌套字段及对应的保留字段。 */
export function nestedMerges(domain: string): string[] {
  return (nestedRules.get(domain) ?? []).flatMap(([parent, fields]) =>
    fields.map(([from, to]) => (parent === "*" ? "" : parent + "[].") + from + " → " + to));
}

/** 每次收录前校验成品集合。缺件、多件或路径别名冲突时保留上一批次。 */
export function checkProductPaths(paths: readonly string[]): void {
  const remaining = new Set(products.keys());
  for (const input of paths) {
    const path = canonicalProductPath(input.replace(/\.json\.gz$/u, ".json"));
    if (!remaining.delete(path)) throw new Error(`Unexpected or duplicate product: ${path}`);
  }
  if (remaining.size) throw new Error(`Missing products: ${[...remaining].join(", ")}`);
}

export function prepareProducts(files: DatasetFileInput[]): DatasetFileInput[] {
  checkProductPaths(files.map(file => file.path));
  return resolveProductRelations(files).map(reducePublishedFields);
}

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 在最终成品边界合并等值副本。上游含义发生变化时阻止发布，避免静默丢失差异。 */
export function reducePublishedFields(file: DatasetFileInput): DatasetFileInput {
  if (file.stage !== "cleaned") return file;
  const path = canonicalProductPath(file.path);
  const rootRules = products.get(path)?.merge;
  const content = String(file.content);
  const domain = products.get(path)?.domain;
  if (!domain || (!rootRules && !nestedRules.has(domain) && !content.includes(storePrefix) && !content.includes('itemReferences"'))) return file;
  const document: unknown = JSON.parse(content);
  let changed = false;
  function merge(row: unknown, fields: readonly Rule[], location: string): void {
    if (!isRow(row)) return;
    for (const [duplicate, canonical] of fields) {
      if (!Object.hasOwn(row, duplicate)) continue;
      if (!Object.hasOwn(row, canonical) || row[duplicate] !== row[canonical]) {
        throw new Error(`${path} ${location}: ${duplicate} differs from ${canonical}`);
      }
      delete row[duplicate];
      changed = true;
    }
  }

  function normalizeItem(value: unknown, field: string): unknown {
    if (typeof value !== "string" || !value.startsWith(storePrefix) || !itemFields.has(field)) return value;
    if (value.length === storePrefix.length || value.includes(" ")) throw new Error(path + ": invalid store item " + field);
    changed = true;
    return canonicalIdentity(value);
  }

  // 只处理已核对的嵌套投影。保留未解析奖励、语言键、原始概率和有独立含义的翻译。
  const nested = nestedRules.get(domain);
  function visitReferences(value: unknown, parent: string, location: string): void {
    if (Array.isArray(value)) {
      value.forEach((child, index) => {
        if (typeof child === "string") value[index] = normalizeItem(child, parent);
        else visitReferences(child, parent, `${location}[${index}]`);
      });
    } else if (isRow(value)) {
      if (parent === "itemReferences" || parent.endsWith("__itemReferences")) merge(value, [english], location);
      if (nested) {
        for (const [key, fields] of nested) {
          if (key === parent || key === "*") merge(value, fields, location);
        }
      }
      for (const [key, child] of Object.entries(value)) {
        if (typeof child === "string") value[key] = normalizeItem(child, key);
        else if (child !== null && typeof child === "object") visitReferences(child, key, location + "/" + key);
      }
    }
  }
  if (rootRules && (Array.isArray(document) || isRow(document))) {
    const rows = isRow(document) && path === "rewards/relics.json" ? document.relics
      : isRow(document) && path === "upgrades/riven-weapons.json" ? document.weapons : document;
    if (!Array.isArray(rows) && !isRow(rows)) throw new Error(`${path}: expected a record collection`);
    for (const [key, row] of Object.entries(rows)) merge(row, rootRules, key);
  }
  visitReferences(document, "", "");
  if (!changed) return file;
  const encoded = JSON.stringify(document, null, 2) + "\n";
  return { ...file, content: encoded, source: { ...file.source,
    upstreamRevision: createHash("sha256").update(encoded).digest("hex"),
    transformer: "warframe-datasource-nnm/published-fields@2" } };
}
