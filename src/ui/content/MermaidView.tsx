import { useMemo, useRef } from 'react';
import MermaidDiagram from '../../components/MermaidDiagram';
import { useDiagramTheme } from './ink';
import type { ContentFile } from './kind';

/** A Mermaid file as a diagram with zoom, in the colours of the theme. */
export function MermaidView({ file }: { file: ContentFile }) {
  const ref = useRef<HTMLDivElement>(null);
  const themeOf = useDiagramTheme(ref);
  const theme = useMemo(() => themeOf?.(file.content), [themeOf, file.content]);
  return (
    <div className="in-draw" ref={ref}>
      {theme && (
        <MermaidDiagram
          code={file.content}
          theme={theme}
          storageKey={file.stash_id ? `${file.stash_id}:${file.filename}` : undefined}
        />
      )}
    </div>
  );
}
