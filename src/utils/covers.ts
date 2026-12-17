// real screenshots, never cropped. file name = project id, astro makes the smaller sizes at build.
import type { ImageMetadata } from "astro";

const files = import.meta.glob<{ default: ImageMetadata }>("../assets/shots/*.webp", { eager: true });

export const covers: Record<string, ImageMetadata> = Object.fromEntries(
  Object.entries(files).map(([path, file]) => [path.split("/").pop()!.replace(".webp", ""), file.default]),
);
