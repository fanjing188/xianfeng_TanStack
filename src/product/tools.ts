import { capabilities, type Capability } from './capabilities';
import site from './site.json';

export type FaqItem = { question: string; answer: string };
type Copy = { title: string; description: string; faq?: readonly FaqItem[] };
export type Tool = {
  id: string;
  path: string;
  category: string;
  execution: 'browser' | 'worker' | 'server' | 'task' | 'ai';
  requires: readonly Capability[];
  public: boolean;
  indexable: boolean;
  en: Copy;
  zh: Copy;
};
const starter = (
  id: string,
  category: string,
  execution: Tool['execution'],
  requires: Capability[],
  en: Copy,
  zh: Copy
): Tool => ({
  id,
  path: '/tools/' + id,
  category,
  execution,
  requires,
  en,
  zh,
  public: true,
  indexable: false,
});
const examples = [
  starter(
    'compress',
    'image',
    'browser',
    [],
    {
      title: 'Image compressor',
      description:
        'Reduce image size in your browser without uploading your file.',
    },
    {
      title: '图片压缩',
      description: '调整图片质量，在浏览器中压缩并下载，文件无需上传。',
    }
  ),
  starter(
    'unit',
    'conversion',
    'browser',
    [],
    {
      title: 'Unit converter',
      description: 'Convert a measurement and check the result instantly.',
      faq: [
        {
          question: 'Which units can I convert?',
          answer: 'Choose length or mass to see the supported units.',
        },
      ],
    },
    {
      title: '单位换算',
      description: '输入数值，选择单位，即时查看换算结果。',
      faq: [
        {
          question: '支持哪些单位？',
          answer: '选择长度或质量即可查看可用单位。',
        },
      ],
    }
  ),
  starter(
    'text',
    'text',
    'server',
    ['serverApi'],
    {
      title: 'Text analysis',
      description: 'Send text to this server for a breakdown of your writing.',
    },
    { title: '文本统计', description: '将文本发送到本站服务器，查看统计结果。' }
  ),
  starter(
    'ai',
    'image',
    'ai',
    ['ai', 'credits'],
    {
      title: 'Image generation demo',
      description: 'Try a simulated image task with a test account.',
    },
    {
      title: '图片生成演示',
      description: '使用测试账号体验模拟生成和积分结算。',
    }
  ),
];
export const productTools: Tool[] = [];
export function validateTools(tools: Tool[], flags = capabilities) {
  const ids = new Set<string>(),
    paths = new Set<string>();
  for (const tool of tools) {
    if (
      !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(tool.id) ||
      !/^\/tools\/[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(tool.path) ||
      ids.has(tool.id) ||
      paths.has(tool.path)
    )
      throw new Error('Invalid or duplicate tool: ' + tool.id);
    ids.add(tool.id);
    paths.add(tool.path);
    if (!tool.public && tool.indexable)
      throw new Error('Private tool cannot be indexed: ' + tool.id);
    for (const locale of [tool.en, tool.zh])
      if (!locale.title.trim() || !locale.description.trim())
        throw new Error('Missing tool copy: ' + tool.id);
    const required: Partial<Record<Tool['execution'], Capability[]>> = {
      server: ['serverApi'],
      ai: ['ai'],
      task: ['tasks', 'serverApi'],
    };
    for (const key of [...tool.requires, ...(required[tool.execution] ?? [])])
      if (!flags[key]) throw new Error(tool.id + ' requires ' + key);
  }
  return tools;
}
export const tools = validateTools([
  ...productTools,
  ...((site as { examples?: string[] }).examples ?? []).map((id: string) => {
    const tool = examples.find((t) => t.id === id);
    if (!tool) throw new Error('Unknown example: ' + id);
    return tool;
  }),
]);
export const publicTools = tools.filter((t) => t.public);
export const indexedTools = publicTools.filter((t) => t.indexable);
export const toolCopy = (tool: Tool, locale: string) =>
  locale === 'zh' ? tool.zh : tool.en;
