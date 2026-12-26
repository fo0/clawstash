import { useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { begin } from '../app/begin';

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/** Files dropped on the list begin a new stash. */
export function DropZone({ ref, children }: { ref: Ref<HTMLDivElement>; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      ref={ref}
      className="tb-main"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(false);
        const files = [...event.dataTransfer.files];
        if (files.length) begin({ files });
      }}
    >
      {children}
      {over && <p className="tb-drop">New stash from these files</p>}
    </div>
  );
}
