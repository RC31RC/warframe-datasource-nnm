import { strict as assert } from "node:assert";
import test from "node:test";
import type { DatasetFileInput } from "../src/domain/contracts.js";
import { checkProductPaths, products, reducePublishedFields } from "../src/projections/published-fields.js";

function product(path: string, rows: unknown): DatasetFileInput {
  return { stage: "cleaned", path, content: JSON.stringify(rows), source: {
    project: "test", dataset: path, capturedAt: "2026-01-01", url: "https://example.org/",
  } };
}

test("发布路径必须与完整清单一一对应", () => {
  const paths = [...products.keys()];
  assert.equal(paths.length, 65);
  checkProductPaths(paths.map(path => path + ".gz"));
  assert.throws(() => checkProductPaths(paths.slice(1)), /Missing products/);
  assert.throws(() => checkProductPaths([...paths, "market/items.json"]), /duplicate/);
  assert.throws(() => checkProductPaths([...paths, "raw/misc.json"]), /Unexpected/);
});

test("WM 合并重复键和引用名称，保留平台 ID、数量、空值和解析结果", () => {
  const original = product("market/items.json", [{ id: "id", slug: "slug", recordKey: "slug", url_name: "slug",
    name: "Name", nameEn: "Name", maxRank: 0, enabled: false, zhName: null,
    trades: [{ itemReferences: [{ nameEn: "a", name: "a", resolution: "unique" }] }] }]);
  const reduced = reducePublishedFields(original);
  assert.deepEqual(JSON.parse(String(reduced.content)), [{ id: "id", slug: "slug", name: "Name", maxRank: 0,
    enabled: false, zhName: null, trades: [{ itemReferences: [{ name: "a", resolution: "unique" }] }] }]);
  assert.equal(reducePublishedFields(reduced), reduced);
  const raw = { ...original, stage: "raw" as const };
  assert.equal(reducePublishedFields(raw), raw);
});

test("保留原始语言键和独立描述，已声明同义的字段发生分歧则中止", () => {
  const animal = product("equipment/companions-animals.json", { a: { name: "/key", nameEn: "Name" } });
  assert.equal(reducePublishedFields(animal), animal);
  const weapon = product("equipment/weapons.json", [{ description: "/key", descriptionEn: "Text" }]);
  assert.equal(reducePublishedFields(weapon), weapon);
  for (const row of [{ name: "a", nameEn: "b" }, { nameEn: null }, { name: "", nameEn: null }]) {
    assert.throws(() => reducePublishedFields(product(weapon.path, [row])), /nameEn differs/);
  }
});

test("嵌套奖池去除等值字段，保留概率、轮次、未解析数据和独立的交易别名", () => {
  const original = product("rewards/relics.json", { relics: [{ states: { Intact: {
    rewards: [{ item__nameEn: "Item", item__name: "Item", probability: 0.25, dropChancePercent: 25,
      dropTableEntries: [{ item__name: "A", item__nameEn: "A", groups: ["A"] }] }],
    unresolvedDropRewards: [{ item__nameEn: "Unknown" }],
  } } }] });
  const state = JSON.parse(String(reducePublishedFields(original).content)).relics[0].states.Intact;
  assert.deepEqual(state.rewards, [{ item__name: "Item", probability: 0.25, dropChancePercent: 25,
    dropTableEntries: [{ item__name: "A", groups: ["A"] }] }]);
  assert.deepEqual(state.unresolvedDropRewards, [{ item__nameEn: "Unknown" }]);
  const weapon = product("upgrades/riven-weapons.json", { weapons: [{
    marketListings: [{ name: "Variant", nameEn: "Alias", slug: "gun", url_name: "gun", recordKey: "gun" }]
  }] });
  assert.deepEqual(JSON.parse(String(reducePublishedFields(weapon).content)).weapons[0].marketListings,
    [{ name: "Variant", nameEn: "Alias", slug: "gun" }]);
});

test("引用和材料的路径或名称出现分歧时停止，输出所在字段", () => {
  const recipes = product("crafting/recipes.json", { blueprint: { ingredients: [{
    item__uniqueName: "/Lotus/Other", ItemType: "/Lotus/Weapon",
  }] } });
  assert.throws(() => reducePublishedFields(recipes), /ingredients\[0\].*item__uniqueName differs/);
  const animal = product("equipment/companions-animals.json", { creature: {
    conservation__itemReferences: [{ name: "A", nameEn: "B" }]
  } });
  assert.throws(() => reducePublishedFields(animal), /conservation__itemReferences\[0\].*nameEn differs/);
});

test("只规范物品字段与数组，不改挑战占位符、原始数据和图片路径", () => {
  const store = "/Lotus/StoreItems/Types/Test";
  const item = "/Lotus/Types/Test";
  const row = { descriptionZh: "击杀 |COUNT| 名敌人", requiredCount: 5, descriptionEn: "|ALLY| × |COUNT|",
    icon: "/Lotus/Interface/Icons/StoreItems/Icon.png", note: store };
  const original = product("progression/challenges.json", { key: { ...row, countedRewards: [{ StoreItem: store }],
    missionReward__items: [store, item], itemReferences: [{ uniqueName: store }] } });
  const reduced = reducePublishedFields(original);
  assert.deepEqual(JSON.parse(String(reduced.content)).key, { ...row, countedRewards: [{ StoreItem: item }],
    missionReward__items: [item, item], itemReferences: [{ uniqueName: item }] });
  assert.equal(reducePublishedFields(reduced), reduced);
  assert.equal(reducePublishedFields({ ...original, stage: "raw" }).content, original.content);
});
