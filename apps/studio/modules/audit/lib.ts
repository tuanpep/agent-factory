/** A timestamped file name for the downloaded audit JSON. */
export function exportFilename(generatedAt: string): string {
  const stamp =
    generatedAt.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
    "export";
  return `toolbox-audit-${stamp}.json`;
}
