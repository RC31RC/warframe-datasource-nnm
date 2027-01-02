import type { DatasetFileInput } from "../domain/contracts.js";
import { object, read } from "./identity.js";

type Obj = Record<string, unknown>;
// Verified fixed parameters (Warframe patch notes). Preserve changed templates and the raw language dictionary.
const personalParameters = new Map<string, readonly [string, string, string]>([
  ["RangeDebuff", ["Ability range reduced by |val|%.", "技能范围减少 |val|%。", "50"]], // 44.0.0
  ["AoeDebuff", ["Blast radius of weapons with radial attacks is set to |val|m.", "具有范围攻击的武器爆炸半径固定为 |val| 米。", "3"]], // 44.0.0
  ["ShieldDelay", ["Shield recharge delay increased |val|%.", "护盾充能延迟增加 |val|%。", "500"]], // 38.5.0
  ["TimeDilation", ["Ability durations reduced by |val|%.", "技能持续时间减少 |val|%。", "50"]], // 36.0.0
] as const);

/** Exact client key families; ambiguous names stay in separate activity namespaces. */
export function projectActivityDefinitions(languages: DatasetFileInput[]): DatasetFileInput[] {
  const enFile = languages.find((file) => file.path === "languages/en.json"), zhFile = languages.find((file) => file.path === "languages/zh.json");
  if (!enFile || !zhFile) return [];
  const en = object(read(enFile)), zh = object(read(zhFile));
  const condition: Obj = {}, personalModifiers: Obj = {}, variants: Obj = {}, descentChallenges: Obj = {}, descentModes: Obj = {}, protoframes: Obj = {};
  const entry = (key: string): Obj => {
    const descriptionKey = [`${key}_Desc`, `${key}Desc`].find((key) => typeof en[key] === "string" || typeof zh[key] === "string");
    return { nameKey: key, nameEn: en[key] ?? "", nameZh: zh[key] ?? "", ...(descriptionKey ? { descriptionKey, descriptionEn: en[descriptionKey] ?? "", descriptionZh: zh[descriptionKey] ?? "" } : {}) };
  };
  for (const key of [...new Set([...Object.keys(en), ...Object.keys(zh)])].sort()) {
    if (/(?:_Desc|Desc)$/u.test(key)) continue;
    const con = /^\/Lotus\/Language\/Conquest\/Condition_([A-Za-z0-9]+)$/u.exec(key)?.[1];
    if (con) condition[con] = entry(key);
    const personal = /^\/Lotus\/Language\/Conquest\/PersonalMod_([A-Za-z0-9]+)$/u.exec(key)?.[1];
    if (personal) {
      const modifier = entry(key), parameter = personalParameters.get(personal);
      if (parameter && modifier.descriptionEn === parameter[0] && modifier.descriptionZh === parameter[1]) {
        modifier.descriptionEn = parameter[0].replace("|val|", parameter[2]);
        modifier.descriptionZh = parameter[1].replace("|val|", parameter[2]);
      }
      personalModifiers[personal] = modifier;
    }
    const variant = /^\/Lotus\/Language\/Conquest\/MissionVariant_(LabConquest|HexConquest)_([A-Za-z0-9]+)$/u.exec(key);
    if (variant) { const namespace = variants[variant[1]!] ?? {}; object(namespace)[variant[2]!] = entry(key); variants[variant[1]!] = namespace; }
    const challenge = /^\/Lotus\/Language\/CircleOfHell\/CoHChallenge([A-Za-z0-9]+)$/u.exec(key)?.[1];
    if (challenge) descentChallenges[challenge] = entry(key);
    const mode = /^\/Lotus\/Language\/CircleOfHell\/CoHGamemode([A-Za-z0-9]+)$/u.exec(key)?.[1];
    if (mode) descentModes[mode] = entry(key);
    const protoframe = /^\/Lotus\/Language\/CircleOfHell\/CoHProtoframe([A-Za-z0-9]+)$/u.exec(key)?.[1];
    if (protoframe) protoframes[protoframe] = entry(key);
  }
  const types: Obj = {};
  for (const [code, key] of [["CT_LAB", "/Lotus/Language/Conquest/SolarMapLabConquestNode"], ["CT_HEX", "/Lotus/Language/1999/ConquestSetup_Title"]] as const) {
    if (typeof en[key] === "string" || typeof zh[key] === "string") types[code] = entry(key);
  }
  const data = { conquests: { types, conditions: condition, personalModifiers, missionVariants: variants }, descents: { challenges: descentChallenges, gameModes: descentModes, protoframes } };
  const path = "worldstate/activities.json";
  return [{ stage: "cleaned", path, content: `${JSON.stringify(data, null, 2)}\n`, recordCount: Object.keys(types).length + Object.keys(personalModifiers).length + Object.keys(protoframes).length + Object.keys(condition).length + Object.values(variants).reduce<number>((n, values) => n + Object.keys(object(values)).length, 0) + Object.keys(descentChallenges).length + Object.keys(descentModes).length,
    source: { ...enFile.source, dataset: path, derivedFrom: [enFile.path, zhFile.path], transformer: "warframe-datasource-nnm/activity-definitions@1" } }];
}
