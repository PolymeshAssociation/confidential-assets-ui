/** A file name for a key file: the key's name, made safe, `.dart.json`. */
export function keyFileName(alias: string): string {
  const base = alias.trim().replace(/[^\w.-]+/g, '_') || 'key';
  return `${base}.dart.json`;
}

/** Downloads a DART key file (JSON text) as `<name>.dart.json`. */
export function downloadKeyFile(json: string, alias: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = keyFileName(alias);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
