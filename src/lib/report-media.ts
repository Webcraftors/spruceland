export const REPORT_MEDIA_LIMIT = 20 * 1024 * 1024;
export const REPORT_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "video/quicktime"];
export function validateReportMedia(file: { type: string; size: number }): string | null {
  if (!REPORT_MEDIA_TYPES.includes(file.type)) return "Choose a JPEG, PNG, WebP photo or MP4, WebM, MOV video.";
  if (file.size <= 0 || file.size > REPORT_MEDIA_LIMIT) return "Each attachment must be between 1 byte and 20 MB.";
  return null;
}