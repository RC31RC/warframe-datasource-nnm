import type { DatasetFileInput } from "../domain/contracts.js";
import { PUBLISHED_WARFRAME_MEDIA, warframePages, pageMedia } from "../collectors/official-media.js";
import { object, read } from "./identity.js";

const asset = (value: unknown) => typeof value === "string" ? value.match(/^https:\/\/content\.warframe\.com\/PublicExport(\/Lotus\/[^!]+)!/u)?.[1] : undefined;
const iconAsset = (row: Record<string, unknown>) => row.icon ?? asset(row.abilityIconUrl) ?? asset(row.iconUrl);
const officialUrl = (value: unknown) => typeof value === "string" && value.startsWith("https://www-static.warframe.com/") ? value : undefined;

/** Attach marketing media to exact frame/ability assets; keep gameplay icons as separate fields. */
export function enrichOfficialMedia(files: DatasetFileInput[], inputs: DatasetFileInput[]): DatasetFileInput[] {
  const mediaInputs = new Map(inputs.filter((file) => file.stage === "raw" && file.path.startsWith("official-site/"))
    .map((file) => [file.path, file]));
  const index = mediaInputs.get("official-site/warframes.html");
  const backup = mediaInputs.get(PUBLISHED_WARFRAME_MEDIA);
  if (!index && !backup) return files;
  const pages = index ? warframePages(String(index.content)) : [];
  const byIcon = new Map(pages.map((page) => [page.iconAsset, page]));
  const previous = backup ? read(backup) : [];
  const byIdentity = new Map((Array.isArray(previous) ? previous : []).map(object).map((frame) => [frame.uniqueName, frame]));
  return files.map((file) => {
    if (file.path !== "catalog/equipment/warframes.json") return file;
    const root = read(file), isArray = Array.isArray(root);
    const rows = isArray ? Object.fromEntries(root.map((value, index) => [String(index), value])) : object(root);
    for (const [id, value] of Object.entries(rows)) {
      const frame = object(value), icon = iconAsset(frame), page = byIcon.get(String(icon ?? ""));
      const input = page ? mediaInputs.get(`official-site/warframes/${page.pageUrl.split("/").pop()}.html`) : undefined;
      if (!input) {
        const lastFrame = typeof frame.uniqueName === "string" ? byIdentity.get(frame.uniqueName) : undefined;
        if (lastFrame && icon && icon === iconAsset(lastFrame)) restoreMedia(frame, lastFrame);
        rows[id] = frame;
        continue;
      }
      const media = pageMedia(String(input.content));
      const { abilities, ...frameMedia } = media;
      if (Object.keys(frameMedia).length) frame.media = frameMedia;
      if (Array.isArray(frame.abilities)) frame.abilities = frame.abilities.map((raw) => {
        const ability = object(raw), image = abilities.find((entry) => entry.iconAsset === iconAsset(ability));
        return image ? { ...ability, media: { showcaseImageUrl: image.imageUrl, ...(image.videoUrl ? { showcaseVideoUrl: image.videoUrl } : {}) } } : ability;
      });
      rows[id] = frame;
    }
    return { ...file, content: `${JSON.stringify(isArray ? Object.values(rows) : rows, null, 2)}\n` };
  });
}

/** A missing page can only reuse URLs from the same published frame and the same ability assets. */
function restoreMedia(frame: Record<string, unknown>, previous: Record<string, unknown>): void {
  const splashImageUrl = officialUrl(previous.media__splashImageUrl);
  const dioramaVideoUrl = officialUrl(previous.media__dioramaVideoUrl);
  if (splashImageUrl || dioramaVideoUrl) frame.media = {
    ...(splashImageUrl ? { splashImageUrl } : {}), ...(dioramaVideoUrl ? { dioramaVideoUrl } : {}),
  };
  if (!Array.isArray(frame.abilities) || !Array.isArray(previous.abilities)) return;
  const oldAbilities = previous.abilities.map(object);
  frame.abilities = frame.abilities.map((raw) => {
    const ability = object(raw), key = ability.uniqueName ?? ability.abilityUniqueName, icon = iconAsset(ability);
    if (typeof key !== "string" || !icon) return ability;
    const lastAbility = oldAbilities.find((entry) => key === (entry.uniqueName ?? entry.abilityUniqueName) && icon === iconAsset(entry));
    const showcaseImageUrl = officialUrl(lastAbility?.media__showcaseImageUrl);
    const showcaseVideoUrl = officialUrl(lastAbility?.media__showcaseVideoUrl);
    return showcaseImageUrl ? {
      ...ability, media: { showcaseImageUrl, ...(showcaseVideoUrl ? { showcaseVideoUrl } : {}) },
    } : ability;
  });
}
