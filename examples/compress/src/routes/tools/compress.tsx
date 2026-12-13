import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { toolHead } from '@/product/head';

import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  EmptyState,
  ErrorState,
  FileUploader,
  ParameterPanel,
  ProcessingState,
  ResultActions,
  ResultPanel,
  ToolField,
  ToolFrame,
  ToolNotice,
  ToolStats,
  ToolWorkspace,
} from '@/components/tools';
import { Button, buttonVariants } from '@/components/ui/button';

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

  function updateFile(next?: File) {
    compression.reset();
    setInvalid(!next);
    setFile(next);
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
      <ToolWorkspace
        layout="upload"
        upload={
          <FileUploader
            id="tool-compress-input"
            label={
              zh ? '选择图片或拖到这里' : 'Choose an image or drop it here'
            }
            description={
              zh
                ? 'JPEG、PNG 或 WebP · 最多 10 MiB、1200 万像素，最长边 4096 像素'
                : 'JPEG, PNG, or WebP · Up to 10 MiB, 12 megapixels, and 4,096 pixels per side'
            }
            file={file}
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            maxBytes={maxSize}
            disabled={compression.isPending}
            invalid={invalid}
            validate={(next) => !next.type || types.has(next.type)}
            onSelect={updateFile}
            onReject={() => updateFile()}
          />
        }
        result={
          <ResultPanel
            title={zh ? '压缩预览' : 'Compression preview'}
            busy={compression.isPending}
            actions={
              file &&
              result &&
              resultUrl && (
                <ResultActions>
                  <a
                    data-testid="tool-download"
                    download="compressed.webp"
                    href={resultUrl}
                    className={buttonVariants({
                      variant: 'outline',
                      className: 'min-h-10',
                    })}
                  >
                    {zh ? '下载 WebP' : 'Download WebP'}
                  </a>
                </ResultActions>
              )
            }
          >
            {(invalid || compression.isError) && (
              <ErrorState>
                {zh
                  ? '无法处理此图片，请检查格式、尺寸和浏览器的 WebP 支持。'
                  : 'Unable to compress this image. Check the format, dimensions, and WebP support.'}
              </ErrorState>
            )}
            {compression.isPending && (
              <ProcessingState
                title={zh ? '正在本地压缩图片…' : 'Compressing on this device…'}
              />
            )}
            {!originalUrl && !invalid && (
              <EmptyState
                title={
                  zh ? '选择图片后查看预览' : 'Choose an image to preview it'
                }
              />
            )}
            {originalUrl && !compression.isError && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
              </>
            )}
          </ResultPanel>
        }
      >
        <ParameterPanel title={zh ? '压缩设置' : 'Compression settings'}>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (file) compression.mutate({ file, quality });
            }}
          >
            <ToolField
              htmlFor="tool-compress-quality"
              label={zh ? `压缩质量 ${quality}%` : `Quality ${quality}%`}
            >
              <input
                id="tool-compress-quality"
                data-testid="tool-quality"
                className="accent-primary h-8 w-full"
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
              className="min-h-10"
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
        </ParameterPanel>
      </ToolWorkspace>
    </ToolFrame>
  );
}

export const Route = createFileRoute('/tools/compress')({
  head: () => toolHead('compress'),
  component: ToolPage,
});
