import { reportSupplement } from "./supplement-audit.js";
import type { DatasetFileInput } from "../domain/contracts.js";
import { object, read } from "./identity.js";

type Obj = Record<string, unknown>;
const DETERMINED_DEMOLISHERS = "EntratiLabNearConduitVulnerabilityChallenge";
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const countRewards = (value: unknown): number => {
  const row = object(value);
  return array(row.rewards).length + array(row.groups).reduce<number>((n, child) => n + countRewards(child), 0);
};

/** 从当前游戏语言表补齐当期科维兽赏金仍引用的已确认挑战身份。 */
export function supplementBountyChallenges(files: DatasetFileInput[], languages: DatasetFileInput[]): DatasetFileInput[] {
  const catalog = files.find((file) => file.stage === "cleaned" && file.path === "plus/challenges.json");
  const english = languages.find((file) => file.path === "languages/en.json");
  const chinese = languages.find((file) => file.path === "languages/zh.json");
  if (!catalog || !english || !chinese) return files;

  const definitions = object(read(catalog));
  const challenge = `/Lotus/Types/Challenges/EntratiLab/${DETERMINED_DEMOLISHERS}`;
  if (Object.hasOwn(definitions, challenge)) return files;

  // 当前赏金仍使用原始路径，Plus 的 44.1.4.1 快照缺少对应挑战定义。
  const prefix = `/Lotus/Language/EntratiLab/EntratiGeneral/Challenge_${DETERMINED_DEMOLISHERS}`;
  const name = `${prefix}_Name`, description = `${prefix}_Desc`, flavour = `${prefix}_Flavor`;
  const locales = [object(read(english)), object(read(chinese))];
  const bilingual = (key: string) => locales.every((locale) => {
    const text = locale[key];
    return typeof text === "string" && text.trim().length > 0;
  });
  if (!bilingual(name) || !bilingual(description)) return files;

  reportSupplement(challenge, "languages/en+zh: " + prefix + "_Name/_Desc", "Plus supplies challenge");
  const supplemented = { ...definitions, [challenge]: { name, description, ...(bilingual(flavour) ? { flavour } : {}) } };
  return files.map((file) => file === catalog ? {
    ...file,
    content: `${JSON.stringify(supplemented, null, 2)}\n`,
    recordCount: Object.keys(supplemented).length,
    source: { ...file.source, derivedFrom: [...new Set([...(file.source.derivedFrom ?? []), english.path, chinese.path])] },
  } : file);
}

/** 赏金任务定义与分等级、轮次、阶段的掉落池归于同一业务文件，不据此推算当期任务。 */
export function consolidateBounties(files: DatasetFileInput[]): DatasetFileInput[] {
  const bountyFile = files.find((file) => file.path === "plus/bounties.json");
  const dropFile = files.find((file) => file.path === "drop/tables.json");
  if (!bountyFile || !dropFile) return files;
  const drops = object(read(dropFile));
  const rewardPools: Record<string, unknown[]> = {};
  const remaining: unknown[] = [];
  for (const value of array(drops.contexts)) {
    const row = object(value), category = String(row.category ?? "");
    if (category.endsWith("Bounty Rewards")) (rewardPools[category] ??= []).push(value);
    else remaining.push(value);
  }
  const definitions = object(read(bountyFile));
  const quality = { ...object(drops.quality), sourceContextCount: remaining.length,
    rewardCount: remaining.reduce<number>((n, context) => n + countRewards(context), 0) };
  const identity = { unique: 0, ambiguous: 0, unresolved: 0, categories: 0, rules: 0, currencies: 0 };
  const tally = (value: unknown): void => {
    const row = object(value);
    for (const reward of array(row.rewards)) {
      const resolution = object(object(reward).item).identityResolution;
      const key = ({ unique: "unique", ambiguous: "ambiguous", category: "categories", rule: "rules", currency: "currencies" } as const)[String(resolution) as "unique"] ?? "unresolved";
      identity[key] += 1;
    }
    array(row.groups).forEach(tally);
  };
  remaining.forEach(tally);
  return files.map((file) => file === bountyFile ? { ...file,
    content: `${JSON.stringify({ definitions, rewardPools }, null, 2)}\n`,
    recordCount: Object.keys(definitions).length + Object.values(rewardPools).reduce((n, pools) => n + pools.length, 0),
    source: { ...file.source, derivedFrom: [...new Set([...(file.source.derivedFrom ?? []), dropFile.path])] },
  } : file === dropFile ? { ...file,
    content: `${JSON.stringify({ ...drops, contexts: remaining, quality: { ...quality, itemIdentity: identity },
      bountyCatalog: "rewards/bounties.json" }, null, 2)}\n`, recordCount: quality.rewardCount,
  } : file);
}
