/**
 * Utility functions for file operations
 */

/**
 * Triggers a browser download of `text` as is (e.g. a serialised settlement draft).
 * @param filename The filename to save as
 */
export function downloadTextFile(
  text: string,
  filename: string,
  type = 'application/json',
): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
