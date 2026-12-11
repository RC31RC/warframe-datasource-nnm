import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { config } from "../core/config.js";
import { describeError, fetchBytes, fetchJson } from "../core/http.js";
import type { DatasetFileInput } from "../domain/contracts.js";

export const REQUIRED_EXPORTS = [
  "ExportWarframes",
  "ExportWeapons",
  "ExportUpgrades",
  "ExportRelicArcane",
  "ExportRegions",
  "ExportRecipes",
] as const;
export const REQUIRED_SHARED_EXPORTS = ["ExportManifest"] as const;

/** Only English and Simplified Chinese are acquired and published. */
export const LOCALES = ["en", "zh"] as const;
interface IndexEntry {
  fileName: string;
  upstreamRevision: string;
}

export async function collectPublicExport(now = new Date(), refreshIndexes = false): Promise<DatasetFileInput[]> {
  const files: DatasetFileInput[] = [];
  const capturedAt = now.toISOString();
  const downloadJobs: Array<{
    locale: (typeof LOCALES)[number] | "shared";
    entry: IndexEntry;
    exportName: string;
  }> = [];

  for (const locale of LOCALES) {
    const { compressed, indexUrl, entries } = await fetchPublicExportIndex(locale, refreshIndexes ? now.getTime() : undefined);
    const localizedEntries = [...entries.values()].filter((entry) =>
      entry.fileName.endsWith(`_${locale}.json`) && !entry.fileName.startsWith("ExportManifest_"),
    );
    const sharedEntries = locale === "en"
      ? [...entries.values()].filter((entry) => !/_([a-z]{2})\.json$/u.test(entry.fileName))
      : [];
    if (locale === "en") {
      for (const exportName of REQUIRED_SHARED_EXPORTS) {
        if (!entries.has(`${exportName}.json`)) throw new Error(`Public Export index is missing ${exportName}.json`);
      }
    }

    files.push({
      stage: "raw",
      path: `public-export/index/${locale}.json`,
      content: `${JSON.stringify({
        locale,
        indexSha256: createHash("sha256").update(compressed).digest("hex"),
        entries: [...entries.values()].map(({ fileName, upstreamRevision }) => ({ fileName, upstreamRevision })),
      }, null, 2)}\n`,
      recordCount: entries.size,
      source: {
        project: "Digital Extremes Public Export",
        dataset: `index/${locale}`,
        url: indexUrl,
        capturedAt,
        upstreamRevision: createHash("sha256").update(compressed).digest("hex"),
      },
    });
    for (const entry of localizedEntries) {
      downloadJobs.push({
        locale,
        entry,
        exportName: entry.fileName.slice(0, -`_${locale}.json`.length),
      });
    }
    for (const entry of sharedEntries) {
      downloadJobs.push({
        locale: "shared",
        entry,
        exportName: entry.fileName.slice(0, -".json".length),
      });
    }
  }

  const downloaded = await mapLimit(downloadJobs, 4, async ({ locale, entry, exportName }) => {
    const url = config.publicExportManifestUrl.replace("{file}", `${entry.fileName}!${entry.upstreamRevision}`);
    const response = await fetchJson(url, {
      timeoutMs: config.requestTimeoutMs,
      maxBytes: config.maxResponseBytes,
      retries: config.requestRetries,
    });
    if (REQUIRED_EXPORTS.includes(exportName as (typeof REQUIRED_EXPORTS)[number])) {
      assertRequiredExportPayload(response.value, exportName, url);
    }
    const recordCount = getRecordCount(response.value, exportName);
    return {
      stage: "raw",
      path: locale === "shared"
        ? `public-export/shared/${entry.fileName}`
        : `public-export/${locale}/${entry.fileName}`,
      content: response.bytes,
      ...(recordCount === undefined ? {} : { recordCount }),
      source: {
        project: "Digital Extremes Public Export",
        dataset: locale === "shared" ? exportName : `${exportName}/${locale}`,
        url,
        capturedAt,
        upstreamRevision: entry.upstreamRevision,
      },
    } satisfies DatasetFileInput;
  });
  files.push(...downloaded);
  return files;
}

/** Accept an official host only after its response has decompressed and passed index validation. */
export async function fetchPublicExportIndex(locale: (typeof LOCALES)[number], refreshAt?: number): Promise<{
  compressed: Buffer; indexUrl: string; entries: Map<string, IndexEntry>;
}> {
  const primary = config.publicExportIndexUrl.replace("{language}", locale);
  const fallback = config.publicExportIndexFallbackUrl.replace("{language}", locale);
  const options = {
    timeoutMs: config.requestTimeoutMs,
    maxBytes: 16 * 1024 * 1024,
    retries: config.requestRetries,
    headers: { accept: "application/x-lzma", "accept-encoding": "identity",
      ...(refreshAt === undefined ? {} : { "cache-control": "no-cache" }) },
  };
  const errors: Error[] = [];
  for (const baseUrl of new Set([primary, fallback])) {
    const url = new URL(baseUrl);
    // CDN 可对两个未带版本的索引保留不同缓存代际。只刷新这些小索引，数据文件继续使用官方修订号。
    if (refreshAt !== undefined) url.searchParams.set("refresh", String(refreshAt));
    const indexUrl = url.href;
    let compressed: Buffer | undefined;
    try {
      compressed = await fetchBytes(indexUrl, options);
      const entries = parsePublicExportIndex(await decompressIndex(compressed));
      for (const name of REQUIRED_EXPORTS) {
        if (!entries.has(`${name}_${locale}.json`)) throw new Error(`Missing ${name}_${locale}.json`);
      }
      if (locale === "en" && !entries.has("ExportManifest.json")) throw new Error("Missing ExportManifest.json");
      console.log(`[public-export] ${locale}: ${indexUrl} (${compressed.length} bytes, ${entries.size} entries)`);
      return { compressed, indexUrl, entries };
    } catch (error) {
      const details = compressed ? `; bytes=${compressed.length}; header=${compressed.subarray(0, 13).toString("hex")}` : "";
      const failure = new Error(`Public Export index ${locale}: ${indexUrl}: ${describeError(error)}${details}`, { cause: error });
      errors.push(failure);
      console.warn(failure.message);
    }
  }
  throw new AggregateError(errors, `Public Export index ${locale} failed on all official hosts`);
}

export function parsePublicExportIndex(text: string): Map<string, IndexEntry> {
  const entries = new Map<string, IndexEntry>();
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const separator = line.indexOf("!");
    if (separator <= 0 || separator === line.length - 1) continue;
    const fileName = line.slice(0, separator).trim();
    const upstreamRevision = line.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9_-]+(?:_[a-z]{2})?\.json$/u.test(fileName)) continue;
    if (!/^[A-Za-z0-9:+._=-]+$/u.test(upstreamRevision)) continue;
    if (entries.has(fileName)) throw new Error(`Duplicate Public Export index entry: ${fileName}`);
    entries.set(fileName, { fileName, upstreamRevision });
  }
  if (entries.size === 0) throw new Error("Public Export index contains no valid file entries");
  return entries;
}

export async function decompressIndex(compressed: Buffer): Promise<string> {
  if (compressed.length < 13) throw new Error("Public Export index is too short to be compressed data");
  const xz = compressed.subarray(0, 6).equals(Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]));
  const properties = compressed[0] ?? 0xff;
  const dictionarySize = compressed.readUInt32LE(1);
  const legacyLzma = properties <= 224 && dictionarySize >= 4096 && dictionarySize <= 128 * 1024 * 1024;
  if (!xz && !legacyLzma) throw new Error("Public Export index has an unsupported compression header");
  const limit = 16 * 1024 * 1024;
  const declaredSize = legacyLzma && !xz ? compressed.readBigUInt64LE(5) : 0xffffffffffffffffn;
  const knownSize = declaredSize !== 0xffffffffffffffffn;
  if (knownSize && declaredSize > BigInt(limit)) throw new Error("Public Export index exceeds decompressed size limit");
  let bytes: Buffer;
  if (knownSize) {
    // DE's LZMA-alone indices have both a known size and an end marker. Some
    // liblzma versions reject that combination. Decode using the end marker,
    // then independently check the original size. Never mutate frozen bytes.
    const normalized = Buffer.from(compressed);
    normalized.fill(0xff, 5, 13);
    try {
      bytes = await decodeIndexBytes(normalized, limit);
    } catch {
      // Valid known-size streams can omit the end marker; retain that format.
      bytes = await decodeIndexBytes(compressed, limit);
    }
    if (BigInt(bytes.length) !== declaredSize) throw new Error(`Public Export index size mismatch: expected ${declaredSize}, got ${bytes.length}`);
  } else bytes = await decodeIndexBytes(compressed, limit);
  if (bytes.length === 0) throw new Error("Public Export index decompressed to empty content");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\u0000")) throw new Error("Public Export index did not decode as UTF-8 text");
  return text;
}

async function decodeIndexBytes(compressed: Buffer, limit: number): Promise<Buffer> {
  const { default: native } = await import("lzma-native");
  const decoder = native.createDecompressor({ memlimit: 128 * 1024 * 1024 });
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of Readable.from([compressed]).pipe(decoder)) {
    const bytes = Buffer.from(chunk);
    total += bytes.length;
    if (total > limit) {
      decoder.destroy(new Error("Public Export index exceeds decompressed size limit"));
      throw new Error("Public Export index exceeds decompressed size limit");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, total);
}

function assertRequiredExportPayload(value: unknown, exportName: string, url: string): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Unexpected Public Export payload for ${exportName}: ${url}`);
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record[exportName])) {
    throw new Error(`Public Export payload lacks ${exportName} array: ${url}`);
  }
}

function getRecordCount(value: unknown, exportName: string): number | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const records = (value as Record<string, unknown>)[exportName];
  return Array.isArray(records) ? records.length : undefined;
}

async function mapLimit<T, R>(items: T[], limit: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const result = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) throw new Error("Concurrent collection index out of range");
      result[index] = await mapper(item);
    }
  });
  await Promise.all(workers);
  return result;
}
