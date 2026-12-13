const utility = {
  description: '青绿主色、浅灰绿色背景、小圆角，突出工具操作和数字结果。',
  radius: '0.5rem',
  light: {
    primary: '#115e59',
    'primary-foreground': '#ffffff',
    ring: '#0f766e',
    background: '#f4faf8',
    foreground: '#132d2a',
  },
  dark: {
    primary: '#5eead4',
    'primary-foreground': '#062a25',
    ring: '#5eead4',
    background: '#0b1c1b',
    foreground: '#e5f5f1',
  },
};

const editorial = {
  description: '琥珀主色、暖纸色背景、直线感较强的边框，突出编辑区和统计摘要。',
  radius: '0.375rem',
  light: {
    primary: '#92400e',
    'primary-foreground': '#ffffff',
    ring: '#a04b14',
    background: '#fdf8ef',
    foreground: '#352213',
  },
  dark: {
    primary: '#fbbf67',
    'primary-foreground': '#351b07',
    ring: '#fbbf67',
    background: '#211810',
    foreground: '#f9ede0',
  },
};

const studio = {
  description: '靛蓝主色、淡蓝灰背景、较宽圆角，突出处理过程与结果预览。',
  radius: '0.875rem',
  light: {
    primary: '#4338ca',
    'primary-foreground': '#ffffff',
    ring: '#5548d9',
    background: '#f5f7ff',
    foreground: '#212643',
  },
  dark: {
    primary: '#b4bdff',
    'primary-foreground': '#231e54',
    ring: '#b4bdff',
    background: '#15172b',
    foreground: '#edf0ff',
  },
};

const toolNames = {
  compress: '图片压缩',
  text: '文本统计',
  ai: 'AI 图片生成',
  unit: '单位换算',
};

function themeBlock(selector, palette, radius) {
  const tokens = { ...palette, radius };
  const declarations = Object.entries(tokens)
    .map(([key, value]) => `    --${key}: ${value};`)
    .join('\n');
  return `  ${selector} {\n${declarations}\n  }`;
}

export function createSiteDesign(name, examples) {
  const scheme = examples.includes('ai')
    ? studio
    : examples.includes('text')
      ? editorial
      : utility;
  const tools = examples.map((example) => toolNames[example]).join('、');
  const layout =
    examples.length > 1
      ? `首页展示${tools}的工具入口，工具工作区将输入、操作与结果分区。`
      : `首页直接呈现${tools || '首个工具'}的工作区，首屏包含输入及主操作。`;
  const interaction = examples.includes('ai')
    ? '明确显示提交、处理中、完成和失败状态，保留可用输入，提供结果预览和下载。'
    : examples.includes('text')
      ? '保留可编辑输入，用短标签标识统计结果，复制后给出反馈。'
      : '用文字说明空态、处理状态和错误，保留可恢复的输入，提供复制或下载等结果操作。';

  return {
    'DESIGN.md': `# ${name} 设计规范

## 品牌

站点使用「${name}」作为品牌名。${scheme.description} 沿用现有字体与组件，主色用于首要操作与键盘焦点。创建后，AI 优先参考产品参考图或品牌要求，结合实际工具流程确定一版并同步更新本文件与 \`src/product/design.css\`。

## 布局

${layout} 桌面有足够空间时并列输入与结果，手机按输入、操作、结果的顺序单列排列。

## 交互

${interaction} 键盘焦点清晰可见，文件拖放同时提供文件选择入口。

## 约束

产品布局与交互调整限于首页与工具工作区，其他页面使用现有组件。后台主题优先，支持浅色和深色；兼顾手机输入与减少动态效果的设置。设计文档仅记录公开的界面规范。
`,
    'src/product/design.css': `@layer base {
${themeBlock(':root:not([data-theme])', scheme.light, scheme.radius)}

${themeBlock('.dark:not([data-theme])', scheme.dark, scheme.radius)}
}
`,
  };
}
