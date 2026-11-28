const IMAGE_MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

const KNOWN_BINARY_EXTENSIONS = new Set([
  "7z",
  "a",
  "aac",
  "avi",
  "bin",
  "bmp",
  "bz2",
  "class",
  "dat",
  "db",
  "dll",
  "doc",
  "docx",
  "dylib",
  "eot",
  "exe",
  "flac",
  "gz",
  "ico",
  "jar",
  "lib",
  "mov",
  "mp3",
  "mp4",
  "node",
  "o",
  "obj",
  "ogg",
  "otf",
  "pdf",
  "ppt",
  "pptx",
  "psd",
  "pyc",
  "rar",
  "so",
  "sqlite",
  "sqlite3",
  "tar",
  "tgz",
  "tif",
  "tiff",
  "ttf",
  "wasm",
  "wav",
  "webm",
  "woff",
  "woff2",
  "xls",
  "xlsx",
  "xz",
  "zip",
]);

/** Extract the lowercase file extension from a path's basename, or empty string if none. */
export function fileExtension(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** Return the image MIME type for supported previewable image extensions, or null otherwise. */
export function imageMimeType(path: string): string | null {
  const ext = fileExtension(path);
  return ext ? (IMAGE_MIME_TYPES[ext] ?? null) : null;
}

/** True when the path's extension is a supported image format (png/jpg/jpeg/gif/webp/svg). */
export function isImageFile(path: string): boolean {
  return imageMimeType(path) !== null;
}

/** True when the path's extension is a non-image binary format that should not be read as text. */
export function isKnownBinaryFile(path: string): boolean {
  const ext = fileExtension(path);
  return ext !== "" && KNOWN_BINARY_EXTENSIONS.has(ext);
}

export type FileReadMode = "image" | "binary" | "text";

/** Decide how a file should be fetched and previewed based on its path. */
export function classifyFilePath(path: string): FileReadMode {
  if (isImageFile(path)) return "image";
  if (isKnownBinaryFile(path)) return "binary";
  return "text";
}

/** True when a `readTextFile` failure or content indicates non-text binary data. */
export function isUtf8DecodeError(message: string): boolean {
  return /not valid for encoding utf-?8/i.test(message);
}

/** Join a parent directory path and child entry name using the parent's path separator. */
export function joinChildPath(parent: string, name: string): string {
  if (!parent) return name;
  if (name.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(name)) return name;
  const usesBackslash = parent.includes("\\") && !parent.includes("/");
  const sep = usesBackslash ? "\\" : "/";
  if (parent === "/" || parent === "\\") return `${parent}${name}`;
  if (/^[a-zA-Z]:\\$/.test(parent)) return `${parent}${name}`;
  const trimmed = parent.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}
