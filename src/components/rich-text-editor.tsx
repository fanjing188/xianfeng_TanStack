import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

import type {
  RichTextEditorClient,
  RichTextEditorProps,
} from './rich-text-editor-client';

export function RichTextEditor(props: RichTextEditorProps) {
  const [Editor, setEditor] = useState<typeof RichTextEditorClient | null>(
    null
  );
  const [loadError, setLoadError] = useState<Error | null>(null);

  useEffect(() => {
    let active = true;
    void import('./rich-text-editor-client').then(
      ({ RichTextEditorClient }) => {
        if (active) setEditor(() => RichTextEditorClient);
      },
      (error: unknown) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error
              : new Error('Unable to load the rich text editor', {
                  cause: error,
                })
          );
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  if (loadError) throw loadError;
  if (Editor) return <Editor {...props} />;

  return (
    <div
      className={cn(
        'border-input min-h-[330px] rounded-md border bg-transparent',
        props.className
      )}
    />
  );
}
