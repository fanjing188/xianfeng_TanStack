import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { toolHead } from '@/product/head';

import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  ToolField,
  ToolFrame,
  ToolNotice,
  ToolStats,
} from '@/components/tools/tool-frame';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const types = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxSize = 10 * 1024 * 1024;

function useObjectUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const generated = URL.createObjectURL(blob);
    setUrl(generated);
    return () => URL.revokeObjectURL(generated);
  }, [blob]);
  return url;
}

async function compressLocally(file: File, quality: number) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const { width, height } = bitmap;
    if (width * height > 12_000_000 || Math.max(width, height) > 4096)
      throw new Error('dimensions');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas');
    context.drawImage(bitmap, 0, 0);
    const result = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/webp', quality / 100);
    });
    if (result?.type !== 'image/webp') throw new Error('encoding');
    return result;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

export function ToolPage() {
  const zh = useCurrentLocale() === 'zh';
  const [file, setFile] = useState<File>();
  const [quality, setQuality] = useState(75);
  const [dragging, setDragging] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const compression = useMutation({
    mutationFn: ({ file, quality }: { file: File; quality: number }) =>
      compressLocally(file, quality),
    networkMode: 'always',
    // A completed blob has no use after its preview has unmounted.
    gcTime: 0,
  });
  const result = compression.data;
  const originalUrl = useObjectUrl(file);
  const resultUrl = useObjectUrl(result);
  const number = new Intl.NumberFormat(zh ? 'zh-CN' : 'en');

  function selectFiles(files: FileList | null) {
    const next = files?.[0];
    const valid = Boolean(
      files?.length === 1 &&
      next &&
      next.size > 0 &&
      next.size <= maxSize &&
      (types.has(next.type) ||
        (!next.type && /\.(jpe?g|png|webp)$/i.test(next.name)))
    );
    compression.reset();
    setInvalid(!valid);
    setFile(valid ? next : undefined);
  }

  return (
    <ToolFrame
      id="compress"
      title={zh ? '图片压缩' : 'Image compression'}
      description={
        zh
          ? '将 JPEG、PNG 或 WebP 压缩为 WebP。图片始终留在本机。'
          : 'Compress a JPEG, PNG, or WebP to WebP. Your image stays on this device.'
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (file) compression.mutate({ file, quality });
        }}
      >
        <div
          data-testid="tool-dropzone"
          className={`space-y-2 rounded-lg border border-dashed p-4 ${dragging ? 'border-primary bg-muted' : 'border-input'}`}
          onDragOver={(event) => {
            event.preventDefault();
            if (!compression.isPending) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (!compression.isPending) selectFiles(event.dataTransfer.files);
          }}
        >
          <ToolField
            htmlFor="tool-compress-input"
            label={
              zh ? '选择图片或拖到这里' : 'Choose an image or drop it here'
            }
          >
            <Input
              id="tool-compress-input"
              data-testid="tool-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="h-10 py-1.5"
              disabled={compression.isPending}
              onChange={(event) => {
                selectFiles(event.target.files);
                event.target.value = '';
              }}
            />
          </ToolField>
          <p className="text-muted-foreground text-sm break-words">
            {file?.name ??
              (zh
                ? '单张最多 10 MiB、1200 万像素，最长边不超过 4096。'
                : 'One image up to 10 MiB, 12 million pixels, and 4,096 pixels per side.')}
          </p>
        </div>

        <ToolField
          htmlFor="tool-compress-quality"
          label={zh ? `压缩质量 ${quality}%` : `Quality ${quality}%`}
        >
          <input
            id="tool-compress-quality"
            data-testid="tool-quality"
            className="accent-primary w-full"
            type="range"
            min={10}
            max={100}
            value={quality}
            disabled={compression.isPending}
            onChange={(event) => {
              setQuality(Number(event.target.value));
              compression.reset();
            }}
          />
        </ToolField>
        <Button
          type="submit"
          data-testid="tool-submit"
          disabled={!file || compression.isPending}
        >
          {compression.isPending
            ? zh
              ? '压缩中…'
              : 'Compressing…'
            : zh
              ? '压缩图片'
              : 'Compress image'}
        </Button>
      </form>

      {(invalid || compression.isError) && (
        <ToolNotice error>
          {zh
            ? '无法处理此图片，请检查格式、尺寸和浏览器的 WebP 支持。'
            : 'Unable to compress this image. Check the format, dimensions, and WebP support.'}
        </ToolNotice>
      )}

      {originalUrl && !compression.isError && (
        <div className="grid gap-3 sm:grid-cols-2">
          <figure className="min-w-0 space-y-2">
            <figcaption className="text-sm font-medium">
              {zh ? '原图' : 'Original'}
            </figcaption>
            <img
              data-testid="tool-original-preview"
              className="bg-muted h-44 w-full rounded-lg border object-contain"
              src={originalUrl}
              alt={zh ? '原图预览' : 'Original image preview'}
            />
          </figure>
          {resultUrl && (
            <figure className="min-w-0 space-y-2">
              <figcaption className="text-sm font-medium">
                {zh ? '压缩结果' : 'Compressed'}
              </figcaption>
              <img
                data-testid="tool-preview"
                className="bg-muted h-44 w-full rounded-lg border object-contain"
                src={resultUrl}
                alt={zh ? '压缩预览' : 'Compressed image preview'}
              />
            </figure>
          )}
        </div>
      )}
      {file && result && resultUrl && (
        <>
          <ToolStats
            items={[
              {
                label: zh ? '原始大小（字节）' : 'Original size (bytes)',
                value: number.format(file.size),
              },
              {
                label: zh ? '结果大小（字节）' : 'Result size (bytes)',
                value: number.format(result.size),
              },
            ]}
          />
          {result.size >= file.size && (
            <ToolNotice>
              {zh
                ? '结果比原图大或大小相同。可以降低质量后再压缩。'
                : 'This result is as large as the original or larger. Try a lower quality.'}
            </ToolNotice>
          )}
          <a
            data-testid="tool-download"
            download="compressed.webp"
            href={resultUrl}
            className={buttonVariants({ variant: 'outline' })}
          >
            {zh ? '下载 WebP' : 'Download WebP'}
          </a>
        </>
      )}
    </ToolFrame>
  );
}

export const Route = createFileRoute('/tools/compress')({
  head: () => toolHead('compress'),
  component: ToolPage,
});
