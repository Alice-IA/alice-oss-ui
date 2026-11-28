import { statSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { nativeImage } from "electron";
import type { ImageContent, SendMessage } from "@letta-ai/letta-agent-sdk";

/**
 * Image attachment intake for the composer (community-layer port of the
 * Angus attachments doctrine). Policy: 25MB source guard, longest-edge
 * downscale cap of 2000px (preserving aspect), re-encode to JPEG q80 at
 * INTAKE (a modern photo's base64 would bloat every turn's context),
 * batch cap of 4, images LEAD the wire content array.
 */

export const MAX_EDGE = 2000;
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
export const MAX_ATTACHMENTS = 4;
export const JPEG_QUALITY = 80;

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

export interface AttachmentView {
  id: string;
  name: string;
  data: string;
  mediaType: "image/jpeg";
  width: number;
  height: number;
}

export interface FileAttachment {
  id: string;
  name: string;
  path: string;
}

export interface PastedImageInput {
  name: string;
  bytes: Uint8Array;
  byteLength?: number;
}

export function isImageFile(filePath: string): boolean {
  return IMAGE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

function downscaleDimensions(width: number, height: number): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (longest <= MAX_EDGE) return null;
  const scale = MAX_EDGE / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function encodeNativeImage(source: Electron.NativeImage, name: string): AttachmentView {
  if (source.isEmpty()) throw new Error(`${name} could not be read as an image`);
  const { width, height } = source.getSize();
  // Animated formats (gif, webp) decode to their first frame.
  const target = downscaleDimensions(width, height);
  const encoded = target ? source.resize(target) : source;
  const data = encoded.toJPEG(JPEG_QUALITY).toString("base64");
  const sized = encoded.getSize();
  return {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    data,
    mediaType: "image/jpeg",
    width: sized.width,
    height: sized.height,
  };
}

export function intakeImage(path: string): AttachmentView {
  const name = basename(path);
  const size = statSync(path).size;
  if (size > MAX_SOURCE_BYTES) {
    throw new Error(`${name} is ${(size / 1024 / 1024).toFixed(0)}MB — over the 25MB limit`);
  }
  return encodeNativeImage(nativeImage.createFromPath(path), name);
}

export function intakeImageBuffer(
  bytes: Uint8Array,
  name = "pasted-image.png",
  byteLength?: number,
): AttachmentView {
  const size = byteLength ?? bytes.byteLength;
  if (size > MAX_SOURCE_BYTES) {
    throw new Error(`${name} is ${(size / 1024 / 1024).toFixed(0)}MB — over the 25MB limit`);
  }
  return encodeNativeImage(nativeImage.createFromBuffer(Buffer.from(bytes)), name);
}

export function intakeImageBuffers(
  items: readonly PastedImageInput[],
  existingCount = 0,
): {
  attachments: AttachmentView[];
  skipped: string[];
} {
  const attachments: AttachmentView[] = [];
  const skipped: string[] = [];
  if (existingCount + items.length > MAX_ATTACHMENTS) {
    const firstName = items[0]?.name || "pasted-image.png";
    skipped.push(`${firstName} — over the ${MAX_ATTACHMENTS}-image cap`);
    return { attachments, skipped };
  }
  for (const item of items) {
    const name = item.name || "pasted-image.png";
    try {
      attachments.push(intakeImageBuffer(item.bytes, name, item.byteLength));
    } catch (error) {
      skipped.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { attachments, skipped };
}

export function toImageContent(attachments: readonly AttachmentView[]): ImageContent[] {
  return attachments.map((a) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: a.mediaType, data: a.data },
  }));
}

/** Images LEAD the content array (context before instruction). */
export function wireContent(text: string, attachments: readonly AttachmentView[]): SendMessage {
  const images = toImageContent(attachments);
  return images.length
    ? [...images, { type: "text" as const, text }]
    : text;
}

export function intakeFiles(
  paths: readonly string[],
  existingCount = 0,
): {
  attachments: AttachmentView[];
  files: FileAttachment[];
  skipped: string[];
} {
  const attachments: AttachmentView[] = [];
  const files: FileAttachment[] = [];
  const skipped: string[] = [];
  for (const filePath of paths) {
    if (isImageFile(filePath)) {
      if (existingCount + attachments.length >= MAX_ATTACHMENTS) {
        skipped.push(`${basename(filePath)} — over the ${MAX_ATTACHMENTS}-image cap`);
        continue;
      }
      try {
        attachments.push(intakeImage(filePath));
      } catch (error) {
        skipped.push(error instanceof Error ? error.message : String(error));
      }
    } else {
      const absPath = resolve(filePath);
      files.push({
        id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: basename(absPath),
        path: absPath,
      });
    }
  }
  return { attachments, files, skipped };
}
