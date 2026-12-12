export function toMediaUrl(filePath?: string | null): string {
  if (!filePath) return '';
  if (
    filePath.startsWith('./') ||
    filePath.startsWith('http://') ||
    filePath.startsWith('https://') ||
    filePath.startsWith('data:') ||
    filePath.startsWith('flowmedia://')
  ) {
    return filePath;
  }
  return `flowmedia://local?path=${encodeURIComponent(filePath)}`;
}
