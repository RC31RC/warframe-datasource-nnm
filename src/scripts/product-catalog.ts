import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DatasetManifest } from "../domain/contracts.js";
import { checkProductPaths, nestedMerges, products } from "../projections/published-fields.js";
import { parseGzipJson } from "../publish/dataset-reader.js";

interface Field { path: string[]; types: string[]; children: Field[]; relation?: string }
interface Model { table: string; domain: string; fields: Field }
interface Contract { buildId: string; roots: Record<string, string>; models: Model[] }
const resources = resolve(process.argv[2] ?? "../NnmBot/nnm-warframe/src/main/resources/warframe");
const directory = resolve("data/latest");
const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(resources, path), "utf8")) as T;
const contract = readJson<Contract>("official-models.json");
const labels = readJson<Record<string, Record<string, string>>>("official-form-labels.json");
const tables = new Map(contract.models.map(m => [m.table, m]));
const manifest = parseGzipJson<DatasetManifest>(readFileSync(join(directory, "manifest.json.gz")));
checkProductPaths(manifest.files.map(file => file.path));
if (contract.buildId !== manifest.buildId) throw new Error("请先同步本批次的 Java 模型和表单标签");

const sections: Record<string, string> = {
  REGION: "systems[].nodes[] 按 uniqueName 定位，missionIndex 为官方任务编号，星系信息单独保留",
  RELIC: "relics[] 按 uniqueName 定位，另存未匹配行和质量统计",
  RIVEN_WEAPON: "weapons[] 按 uniqueName 定位，另存未关联的市场武器和统计",
  NIGHTWAVE: "challenges 按字典键，rewards 按 uniqueName 和数量去重，保留集团标识",
  DROP_TABLE: "contexts 按 poolId，regionResources 按 systemIndex，另存质量统计",
  BOUNTY: "definitions 和 rewardPools 分组加字典键，奖池按集团和据点展开，等级指静态区间",
  ACTIVITY: "conquests 与 descents 的玩法分组加字典键，任务变体含父分组",
};
type Document = Record<string, unknown[] & Record<string, unknown>>;
const grouped = ["ENEMY", "DOJO_RECIPE", "CODEX"];
function summary(domain: string, doc: Document) {
  const size = (name: string) => Object.keys(doc[name]!).length;
  const groupSize = (groups: object) => Object.values(groups).reduce<number>((n, g) => n + Object.keys(g).length, 0);
  switch (domain) {
    case "REGION": return groupSizeNodes(doc.systems!) + 1;
    case "RELIC": return size("relics") + 1;
    case "RIVEN_WEAPON": return size("weapons") + 1;
    case "NIGHTWAVE": return size("challenges") + 1 + new Set(doc.rewards!.map(value => {
      const row = value as { uniqueName: string; itemCount?: number };
      return JSON.stringify([row.uniqueName, row.itemCount]);
    })).size;
    case "DROP_TABLE": return size("contexts") + size("regionResources") + 1;
    case "BOUNTY": return size("definitions") + size("rewardPools") + 1;
    case "ACTIVITY": return Object.keys(doc).reduce((n, k) =>
      n + (k === "conquests__missionVariants" ? groupSize(doc[k]!) : size(k)), 0);
    default: return grouped.includes(domain) ? groupSize(doc) : Object.keys(doc).length;
  }
}
function groupSizeNodes(systems: unknown[]): number {
  return systems.reduce<number>((n, system) => n + (system as {nodes: unknown[]}).nodes.length, 0);
}
function category(key: string) {
  if (key.startsWith("quality__")) return "质量统计";
  if (/(?:^|__)itemReferences(?:\/|$)|(?:^|__)(?:resolution|iconStatus|gameRefStatus)$/u.test(key)) return "解析结果";
  if (/^(uniqueName|slug|key|id|poolKey|poolId|nodeKey|nameKey)$/u.test(key)) return "标识";
  if (/icon|image|media__/iu.test(key)) return "图像";
  if (/name|description|text|title/iu.test(key)) return "文本";
  return "业务";
}

const catalog = [...products].map(([path, product]) => {
  const { domain, title, purpose } = product;
  const file = path + ".gz";
  const content = parseGzipJson<Document>(readFileSync(join(directory, file)));
  const root = tables.get(contract.roots[domain]!)!;
  if (root.domain !== domain) throw new Error(domain);
  const fields: string[][] = [];
  function visit(model: Model, container: Field, prefix: string): void {
    for (const child of container.children) {
      const key = prefix + child.path.at(-1);
      const label = labels[domain]?.[key];
      if (!label) throw new Error(domain + "/" + key);
      const target = child.relation ? tables.get(child.relation)! : model;
      fields.push([category(key), key, label, child.types.join(" / "), target.table]);
      visit(model, child, key + "/");
    }
    if (container.relation) {
      const next = tables.get(container.relation)!;
      visit(next, next.fields, prefix + (container.types.includes("array") ? "*/" : "{key}/"));
    }
  }
  visit(root, root.fields, "");
  if (fields.length !== Object.keys(labels[domain]!).length) throw new Error(domain + ": 字段清单不完整");
  const key = sections[domain] ?? (grouped.includes(domain) ? "业务分组和字典键" :
    Array.isArray(content) ? (["MARKET_ITEM", "RIVEN_ATTRIBUTE"].includes(domain) ? "slug" : "uniqueName") : "顶层字典键");
  const merges = (product.merge ?? []).map(([from, to]) => from + " → " + to);
  merges.push(...nestedMerges(domain));
  if (fields.some(([, path]) => path?.includes("itemReferences/*/name"))) {
    merges.push("itemReferences[].nameEn → name");
  }
  return { file, title, domain, purpose, key, merges, count: summary(domain, content), table: root.table, fields };
});
const totals = { files: catalog.length, records: catalog.reduce((n, item) => n + item.count, 0),
  fields: catalog.reduce((n, item) => n + item.fields.length, 0) };
const template = readFileSync(new URL("./product-catalog.html", import.meta.url), "utf8");
const payload = JSON.stringify({ build: manifest.buildId, totals, catalog }).replaceAll("<", "\\u003c");
mkdirSync("docs", { recursive: true });
writeFileSync("docs/NNM发布目录与字段.html", template.replace("/*CATALOG*/", () => payload));
console.log(manifest.buildId, totals);
