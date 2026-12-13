import { useId, useRef, useState } from 'react';
import { Upload } from 'lucide-react';

import { cn } from '@/lib/utils';

type Rejection = 'count' | 'empty' | 'size' | 'type';

function matchesFileType(file: File, accept: string) {
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  const allowed = accept
    .toLowerCase()
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return (
    !allowed.length ||
    allowed.some((entry) => {
      if (entry.startsWith('.')) return name.endsWith(entry);
      if (entry.endsWith('/*')) return mime.startsWith(entry.slice(0, -1));
      return mime === entry;
    })
  );
}

export function FileUploader({
  id,
  label,
  description,
  file,
  accept,
  maxBytes,
  disabled = false,
  invalid = false,
  onSelect,
  onReject,
  validate,
}: {
  id?: string;
  label: string;
  description?: string;
  file?: File;
  accept?: string;
  maxBytes?: number;
  disabled?: boolean;
  invalid?: boolean;
  onSelect: (file: File) => void;
  onReject: (reason: Rejection) => void;
  validate?: (file: File) => boolean;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const labelId = `${inputId}-label`;
  const hintId = `${inputId}-hint`;
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  function select(files: FileList) {
    if (disabled || files.length === 0) return;
    if (files.length !== 1) return onReject('count');
    const next = files[0];
    if (!next.size) return onReject('empty');
    if (maxBytes !== undefined && next.size > maxBytes) return onReject('size');
    // Extensions allow the picker to offer files whose OS omits MIME metadata.
    // Products can further constrain files with a product-specific validator.
    if (
      (accept && !matchesFileType(next, accept)) ||
      (validate && !validate(next))
    ) {
      return onReject('type');
    }
    onSelect(next);
  }

  return (
    <div
      data-testid="tool-dropzone"
      className={cn(
        'bg-muted/30 focus-within:ring-ring/40 relative rounded-xl border border-dashed focus-within:ring-3',
        dragging && !disabled && 'border-primary bg-primary/5',
        disabled && 'opacity-60',
        invalid && 'border-destructive/50'
      )}
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepth.current++;
        if (!disabled) setDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        select(event.dataTransfer.files);
      }}
    >
      <input
        id={inputId}
        data-testid="tool-input"
        className="sr-only"
        type="file"
        accept={accept}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-labelledby={labelId}
        aria-describedby={file || description ? hintId : undefined}
        onChange={(event) => {
          if (event.currentTarget.files) select(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
      <label
        htmlFor={inputId}
        className={cn(
          'flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 px-4 py-5 text-center',
          disabled && 'cursor-default'
        )}
      >
        <Upload aria-hidden="true" className="text-primary size-5" />
        <span id={labelId} className="text-sm font-semibold">
          {label}
        </span>
        {(file || description) && (
          <span
            id={hintId}
            className="text-muted-foreground w-full text-sm break-words"
          >
            {file?.name ?? description}
          </span>
        )}
      </label>
    </div>
  );
}
