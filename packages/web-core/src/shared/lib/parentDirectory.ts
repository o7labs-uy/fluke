/**
 * Parent of an absolute POSIX or Windows path. Above a Windows drive (or
 * network share) it returns '/', which the backend answers with the drives.
 */
export function getParentDirectory(path: string): string {
  const root = /^([A-Za-z]:|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.exec(path)?.[0];
  if (root === undefined) {
    return path.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
  }

  const rest = path.slice(root.length).replace(/[\\/]+$/, '');
  if (!rest) return '/';
  return root + (rest.replace(/[\\/][^\\/]*$/, '') || '\\');
}
