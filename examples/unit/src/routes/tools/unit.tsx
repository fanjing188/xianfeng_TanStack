import { useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { toolHead } from '@/product/head';

import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  EmptyState,
  ErrorState,
  ParameterPanel,
  ResultPanel,
  ToolField,
  ToolFrame,
  ToolWorkspace,
} from '@/components/tools';
import { Input } from '@/components/ui/input';

const groups = [
  {
    label: ['Length', '长度'],
    units: [
      { symbol: 'm', label: ['Meters', '米'], scale: 1 },
      { symbol: 'km', label: ['Kilometers', '千米'], scale: 1_000 },
      { symbol: 'mi', label: ['Miles', '英里'], scale: 1_609.344 },
      { symbol: 'ft', label: ['Feet', '英尺'], scale: 0.3048 },
    ],
  },
  {
    label: ['Mass', '质量'],
    units: [
      { symbol: 'kg', label: ['Kilograms', '千克'], scale: 1 },
      { symbol: 'g', label: ['Grams', '克'], scale: 0.001 },
      { symbol: 'lb', label: ['Pounds', '磅'], scale: 0.45359237 },
      { symbol: 'oz', label: ['Ounces', '盎司'], scale: 0.028349523125 },
    ],
  },
];
const selectClass =
  'h-9 w-full rounded-lg border border-input bg-background px-2 text-base focus-visible:outline-2 focus-visible:outline-ring sm:text-sm';

export function ToolPage() {
  const zh = useCurrentLocale() === 'zh';
  const language = zh ? 1 : 0;
  const [groupIndex, setGroupIndex] = useState(0);
  const [input, setInput] = useState('1');
  const [fromIndex, setFromIndex] = useState(0);
  const [toIndex, setToIndex] = useState(1);
  const { units } = groups[groupIndex];
  const source = units[fromIndex];
  const target = units[toIndex];
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu.test(
    input.trim()
  )
    ? Number(input)
    : NaN;
  const result = numeric * (source.scale / target.scale);
  const formatted = new Intl.NumberFormat(zh ? 'zh-CN' : 'en', {
    maximumSignificantDigits: 12,
  });

  return (
    <ToolFrame
      id="unit"
      title={zh ? '单位转换' : 'Unit converter'}
      description={
        zh
          ? '即时转换常用的长度和质量单位。'
          : 'Convert between common units of length and mass.'
      }
    >
      <ToolWorkspace layout="single">
        <ParameterPanel>
          <div className="grid gap-4 sm:grid-cols-2">
            <ToolField
              htmlFor="tool-unit-group"
              label={zh ? '类别' : 'Category'}
            >
              <select
                id="tool-unit-group"
                className={selectClass}
                data-testid="tool-category"
                value={groupIndex}
                onChange={(event) => {
                  setGroupIndex(Number(event.target.value));
                  setFromIndex(0);
                  setToIndex(1);
                }}
              >
                {groups.map(({ label }, index) => (
                  <option key={label[0]} value={index}>
                    {label[language]}
                  </option>
                ))}
              </select>
            </ToolField>
            <ToolField htmlFor="tool-unit-input" label={zh ? '数值' : 'Value'}>
              <Input
                id="tool-unit-input"
                data-testid="tool-input"
                inputMode="decimal"
                maxLength={32}
                className="h-9"
                value={input}
                onChange={(event) => setInput(event.target.value)}
              />
            </ToolField>
            <ToolField htmlFor="tool-unit-from" label={zh ? '原单位' : 'From'}>
              <select
                id="tool-unit-from"
                className={selectClass}
                data-testid="tool-from"
                value={fromIndex}
                onChange={(event) => setFromIndex(Number(event.target.value))}
              >
                {units.map(({ symbol, label }, index) => (
                  <option key={symbol} value={index}>
                    {label[language]} ({symbol})
                  </option>
                ))}
              </select>
            </ToolField>
            <ToolField htmlFor="tool-unit-to" label={zh ? '目标单位' : 'To'}>
              <select
                id="tool-unit-to"
                className={selectClass}
                data-testid="tool-to"
                value={toIndex}
                onChange={(event) => setToIndex(Number(event.target.value))}
              >
                {units.map(({ symbol, label }, index) => (
                  <option key={symbol} value={index}>
                    {label[language]} ({symbol})
                  </option>
                ))}
              </select>
            </ToolField>
          </div>
        </ParameterPanel>
        <ResultPanel title={zh ? '换算结果' : 'Conversion result'}>
          {Number.isFinite(result) ? (
            <output
              data-testid="tool-result"
              htmlFor="tool-unit-input tool-unit-from tool-unit-to"
              aria-live="polite"
              className="bg-muted/40 block rounded-lg border px-4 py-3 text-2xl font-semibold break-words tabular-nums"
            >
              {formatted.format(result)} {target.symbol}
            </output>
          ) : input.trim() ? (
            <ErrorState>
              {zh ? '请输入有效的数字。' : 'Enter a valid number.'}
            </ErrorState>
          ) : (
            <EmptyState
              title={
                zh ? '输入数值以查看结果' : 'Enter a value to see the result'
              }
            />
          )}
        </ResultPanel>
      </ToolWorkspace>
    </ToolFrame>
  );
}

export const Route = createFileRoute('/tools/unit')({
  head: () => toolHead('unit'),
  component: ToolPage,
});
