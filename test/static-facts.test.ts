import test from "node:test";
import assert from "node:assert/strict";
import { challengeDescriptions, hexAllies, levelSources, linkSubMods, marketPolarities,
  relicPercentages, rewardDecks, separateNameIcons } from "../src/projections/static-facts.js";

test("同档轮换与四阶段规则独立，隔离库不套用普通赏金分组", () => {
  const key = "/Lotus/Types/Game/MissionDecks/DeimosMissionRewards/TierATableBRewards";
  const vault = key.replace("TierA", "VaultBountyTierA");
  const stages = [[], [], [], []];
  const out = rewardDecks({ [key]: stages, [vault]: stages, "/other": [] });
  assert.deepEqual(out[key], { stages, rotationFamily: key.slice(0, -8), rotation: "B", bountyTier: "TierA" });
  assert.deepEqual(out[vault], { stages, rotationFamily: vault.slice(0, -8), rotation: "B" });
  assert.deepEqual(out["/other"], { stages: [] });
  assert.throws(() => rewardDecks({ [key]: [[]] }), /phase/);
});

test("等级分表只关联唯一译名，不覆盖已有翻译", () => {
  const base = { category: "Mod Drops by Source", source__name: "Enemy", source__nameZh: "测试敌人" };
  const row = { source__name: "Enemy (Level 0 - 100)" };
  const matched = { ...row }, conflict = { ...row }, original = { ...row, source__nameZh: "特殊" };
  levelSources([base, matched, original]);
  assert.deepEqual(matched, { ...row, minLevel: 0, maxLevel: 100, baseSource: "Enemy",
    baseSourceZh: "测试敌人", source__nameZh: "测试敌人（等级 0–100）" });
  assert.equal(original.source__nameZh, "特殊");
  levelSources([base, { ...base, source__nameZh: "不同" }, conflict]);
  assert.equal("baseSourceZh" in conflict, false);
});

test("挑战只展开已知数量。遗物双单位不同则拒绝发布", () => {
  const value = { descriptionZh: "|ALLY| × |COUNT|", descriptionEn: "|COUNT|" };
  const data = { one: { ...value, required: 15 }, two: { ...value } };
  challengeDescriptions(data, "required");
  assert.equal(data.one.descriptionZh, "|ALLY| × 15");
  assert.equal(data.one.descriptionEn, "15");
  assert.deepEqual(data.two, value);
  const relic = [{ probability: 0.125, dropChancePercent: 12.5, activationProbability: 0.5 }];
  relicPercentages(relic);
  assert.deepEqual(relic, [{ dropChancePercent: 12.5, activationProbability: 0.5 }]);
  assert.throws(() => relicPercentages({ probability: 0.1, dropChancePercent: 0.1 }));
});

test("WM 子模块引用保留原键，拒绝跨目录和名称不一致的关联", () => {
  const raw = "/Lotus/Upgrades/Mods/Melee/ModSPSubMod", path = raw.replace("SubMod", "Mod");
  const listing = { name: "Reflex", gameRef: raw, gameRefStatus: "unresolved_catalog_identity" };
  const mismatch = { ...listing, name: "Other" };
  linkSubMods([listing, mismatch], { [path]: { uniqueName: path, name: "Reflex", zhName: "反射" } });
  assert.equal(listing.gameRef, path);
  assert.equal(Reflect.get(listing, "marketGameRef"), raw);
  assert.equal(mismatch.gameRef, raw);
  assert.throws(() => hexAllies({}), /Recheck/);
  assert.throws(() => marketPolarities({}), /Missing/);
});

test("中英图标只保留一个名称标记，不清除未知控制符", () => {
  const row = { name: "<ARCHWING> Amesha", nameZh: "<ARCHWING>圣火", description: "<ARCHWING>" };
  separateNameIcons([row]);
  assert.deepEqual(row, { name: "Amesha", nameZh: "圣火", description: "<ARCHWING>", nameIcon: "ARCHWING" });
  assert.throws(() => separateNameIcons([{ name: "<SHARD_RED_SIMPLE>A", nameZh: "<SHARD_BLUE_SIMPLE>B" }]));
});
