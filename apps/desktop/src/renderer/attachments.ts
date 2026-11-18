import type { FileUIPart } from "ai";
import type { DragEvent } from "react";
import { useDropzone } from "react-dropzone";

/** Kinds of file both providers take as they are. Any other file is sent as text, if it is text. */
const SENT_AS_IS = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** A file's contents as a data URL, as files go with a message. */
/** Text as a data URL (UTF-8, in base64), at once. */
export function textDataUrl(text: string, mediaType: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return `data:${mediaType};base64,${btoa(binary)}`;
}

export function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * A file as it's sent: a PDF or an image as it is, anything else as text, whatever its type says
 * (code often has none, or a wrong one: .ts is video). Null if it's none of these, or can't be
 * read, as a folder can't.
 */
async function attachment(file: File): Promise<FileUIPart | null> {
  try {
    let sent: Blob = file;
    if (!SENT_AS_IS.has(file.type)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.includes(0)) return null;
      utf8.decode(bytes); // throws if it isn't text
      sent = new Blob([bytes], { type: file.type.startsWith("text/") ? file.type : "text/plain" });
    }
    return { type: "file", mediaType: sent.type, filename: file.name, url: await dataUrl(sent) };
  } catch {
    return null;
  }
}

/**
 * Files dropped anywhere on the element given `dropProps` are attached (`onAttach`); `dragging`
 * while files are over it. Those that can't be sent aren't, and `onError` says so, or clears.
 */
export function useFileDrop(onAttach: (files: FileUIPart[]) => void, onError: (message: string | null) => void) {
  const { getRootProps, isDragActive } = useDropzone({
    noClick: true,
    noKeyboard: true,
    noPaste: true,
    // The window never opens a dropped file anyway, and stopping drops elsewhere would stop text
    // being dragged into the fields there too.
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
