/** Saves one in-memory blob through a temporary object URL. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  try {
    anchor.click();
  } finally {
    // Give the browser time to start loading the URL before releasing its bytes.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
