import type { FileUIPart } from "ai";
import type { DragEvent } from "react";
import { useDropzone } from "react-dropzone";

/** Kinds of file both providers take as they are. Any other file is sent as text, if it is text. */
const SENT_AS_IS = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Bytes as a data URL, in base64: a chunk at a time, as String.fromCharCode takes only so many arguments. */
function dataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mediaType};base64,${btoa(binary)}`;
}

export const textDataUrl = (text: string, mediaType: string) => dataUrl(new TextEncoder().encode(text), mediaType);

/**
 * A file as it's sent: a PDF or an image as it is, anything else as text, whatever its type says (code often has none, or a
 * wrong one: .ts is video). Null if it's none of these, or can't be read, as a folder can't.
 */
async function attachment(file: File): Promise<FileUIPart | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const asIs = SENT_AS_IS.has(file.type);
    if (!asIs && bytes.includes(0)) return null;
    if (!asIs) utf8.decode(bytes); // throws if it isn't text
    const mediaType = asIs || file.type.startsWith("text/") ? file.type : "text/plain";
    return { type: "file", mediaType, filename: file.name, url: dataUrl(bytes, mediaType) };
  } catch {
    return null;
  }
}

/** Files dropped anywhere on what's given `dropProps` are attached; `dragging` while files are over it. Those that can't be sent aren't, and `onError` says so, or clears. */
export function useFileDrop(onAttach: (files: FileUIPart[]) => void, onError: (message: string | null) => void) {
  const { getRootProps, isDragActive } = useDropzone({
    noClick: true,
    noKeyboard: true,
    noPaste: true,
    // The window never opens a dropped file anyway, and stopping drops elsewhere would stop text being dragged into the fields there too.
    preventDropOnDocument: false,
    // Only what was dropped: a folder stays one file, which can't be read, so its files aren't all read.
    getFilesFromEvent: async (event) => ("dataTransfer" in event && event.type === "drop" ? Array.from(event.dataTransfer?.files ?? []) : []),
    onDrop: (dropped) =>
      void Promise.all(dropped.map(attachment)).then((files) => {
        const attached = files.filter((file) => file !== null);
        if (attached.length > 0) onAttach(attached);
        onError(attached.length < files.length ? "Only text files, images and PDFs can be attached." : null);
      }),
  });
  // Text dragged into the reply box goes in as usual: only files are this zone's.
  const unlessFiles = (event: DragEvent) => {
    if (!Array.from(event.dataTransfer.items).some((item) => item.kind === "file")) event.stopPropagation();
  };
  return { dropProps: getRootProps({ onDragOver: unlessFiles, onDrop: unlessFiles }), dragging: isDragActive };
}
