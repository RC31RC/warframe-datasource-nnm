import assert from "node:assert/strict";
import test from "node:test";
import { identifyPool, linkRelics, normalizeAttribute, statType } from "../src/projections/product-relations.js";
import { enrichRivenAttributes } from "../src/projections/riven-attributes.js";

test("遗物要求路径唯一、商品反向引用一致", () => {
  const relic = { uniqueName: "/A", marketListings: [{ slug: "a", gameRef: "/A" }] };
  for (const candidates of [[relic], [relic, relic]]) {
    const listings = ["a", "b"].map(slug => ({ slug, gameRef: "/A", gameRefStatus: "unresolved_catalog_identity" }));
    linkRelics(candidates, listings);
    assert.equal(listings[0]?.gameRefStatus, candidates.length === 1 ? "matched" : "unresolved_catalog_identity");
    assert.equal(listings[1]?.gameRefStatus, "unresolved_catalog_identity");
  }
});

test("静态等级、据点与官方语言键分开，未知据点不猜测", () => {
  const labels = { "/Lotus/Language/TauMafia/HubCasinoName": { zhText: "终绽休息室" } };
  for (const site of ["Casino", "Unknown"]) {
    const pool: Record<string, unknown> = { category: "Tau Fornax Bounty Rewards",
      source__name: "Level  55 - 60 Tau Fornax " + site + " Bounty" };
    identifyPool(pool, labels);
    assert.equal(pool.syndicate, "TauFornaxSyndicate");
    assert.deepEqual([pool.minLevel, pool.maxLevel], [55, 60]);
    assert.equal(pool.siteKey, site === "Casino" ? "TauFornaxCasino" : undefined);
    assert.equal(pool.siteNameZh, site === "Casino" ? "终绽休息室" : undefined);
  }
});

test("保留 false，拒绝冲突，评级与交易类别分开", () => {
  const row = { negative_only: false, units: "" };
  normalizeAttribute(row);
  assert.deepEqual(row, { negativeOnly: false, unit: "" });
  assert.throws(() => normalizeAttribute({ negativeOnly: true, negative_only: false }));
  const market = { slug: "bubonico", gameRef: "/A", rivenType: "rifle" };
  assert.equal(statType(market, new Map([["/A", "/Lotus/Weapons/Tenno/Shotgun/LotusShotgun"]])), "shotgun");
  assert.throws(() => statType(market, new Map()));
  assert.equal(market.rivenType, "rifle");
  assert.equal(statType({ group: "secondary", rivenType: "shotgun" }, new Map()), "pistol");
});

test("补全近战独立系数，拒绝歧义定义，模板原文不丢失", () => {
  const file = (path: string, data: unknown) => ({ stage: "cleaned" as const, path, content: JSON.stringify(data),
    source: { project: "test", dataset: path, url: "https://example.org", capturedAt: "2026-01-01" } });
  const locTagZh = "|STAT1|% 滑行攻击暴击几率";
  const entry = (tag: string) => ({ tag, upgradeValues: [{ locTagZh, value: 1 }] });
  const melee = entry("WeaponMeleeDamageMod");
  const primary = entry("WeaponDamageAmountMod");
  const [result] = enrichRivenAttributes([file("market/riven-attributes.json", [{ gameRef: primary.tag }])],
    [file("riven/definitions.json", [{ uniqueName: "gun", upgradeEntries: [primary] },
      { uniqueName: "melee", upgradeEntries: [melee] }, { uniqueName: "ambiguous", upgradeEntries: [melee, melee] }])]);
  const [attribute] = JSON.parse(String(result!.content));
  assert.equal(attribute.effectZh, "滑行攻击暴击几率");
  assert.deepEqual(attribute.templatesZh, [locTagZh]);
  assert.equal(attribute.officialEntries.length, 2);
});
