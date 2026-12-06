import { useEffect, useState } from "react";
import { createFileBlob, createObjectUrl, decodePiece, type FileBlob, revokeObjectUrl, supportsMediaBlobs } from "./web";

export type { FileBlob } from "./web";

export class FileChangedError extends Error {}

export async function loadPieces({
  bytes,
  mimeType,
  readPiece,
  onProgress,
}: {
  bytes: number;
  mimeType: string;
  readPiece(offset: number): Promise<{ data: string; bytes: number }>;
  onProgress(loaded: number): void;
}): Promise<FileBlob | null> {
  if (!supportsMediaBlobs()) return null;
  const pieces: Uint8Array[] = [];
  let loaded = 0;
  while (loaded < bytes) {
    const piece = await readPiece(loaded);
    const decoded = decodePiece(piece.data);
    if (piece.bytes !== bytes || !decoded.length) throw new FileChangedError("the file changed while it was loading. Try again.");
    pieces.push(decoded);
    loaded += decoded.length;
    onProgress(loaded);
  }
  return createFileBlob(pieces, mimeType);
}

export function useObjectUrl(blob: FileBlob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const created = createObjectUrl(blob);
    setUrl(created);
    if (created) return () => revokeObjectUrl(created);
  }, [blob]);
  return url;
}
