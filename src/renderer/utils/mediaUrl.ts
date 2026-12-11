export function toMediaUrl(filePath?: string | null): string {
  if (!filePath) return '';
  return `flowmedia://local?path=${encodeURIComponent(filePath)}`;
}
