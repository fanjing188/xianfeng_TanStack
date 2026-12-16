export const imageModes = ['smart', 'professional'] as const;
export type ImageMode = (typeof imageModes)[number];
export interface ImageTool {
  key: string;
  id: string;
  modes: readonly ImageMode[];
  // Optional single parent. Otherwise inherit the site's shared model for this mode.
  inherit?: string;
}
const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]{0,127}$/;
export const validModel = (value: string) =>
  !value.trim() || modelPattern.test(value.trim());
export const modelKey = (key: string, mode: ImageMode) =>
  `studio_${key}_${mode}_model`;

export function createImageTools(
  tools: readonly ImageTool[],
  defaults: Partial<Record<ImageMode, string>>
) {
  const byKey = new Map<string, ImageTool>();
  const byId = new Map<string, ImageTool>();
  for (const tool of tools) {
    if (
      !/^[a-z][a-z0-9_]{0,62}$/.test(tool.key) ||
      tool.key === 'shared' ||
      byKey.has(tool.key) ||
      !/^[a-z][a-z0-9-]{0,95}$/.test(tool.id) ||
      byId.has(tool.id) ||
      !tool.modes.length ||
      new Set(tool.modes).size !== tool.modes.length
    )
      throw new Error('Invalid or duplicate image tool: ' + tool.key);
    byKey.set(tool.key, tool);
    byId.set(tool.id, tool);
  }
  const modes = imageModes.filter((mode) =>
    tools.some((tool) => tool.modes.includes(mode))
  );
  const settings: {
    name: string;
    title: string;
    type: 'text';
    tab: 'ai';
    group: 'image_tools';
  }[] = [];
  function add(key: string, mode: ImageMode) {
    settings.push({
      name: modelKey(key, mode),
      title: key + ' · ' + mode,
      type: 'text',
      tab: 'ai',
      group: 'image_tools',
    });
  }
  for (const mode of modes) add('shared', mode);
  for (const tool of tools) {
    for (const mode of tool.modes) {
      if (
        !imageModes.includes(mode) ||
        !modelPattern.test(defaults[mode] ?? '')
      )
        throw new Error('Missing image model for ' + tool.key);
      if (tool.inherit !== undefined) {
        const parent = byKey.get(tool.inherit);
        if (
          !parent ||
          parent.inherit !== undefined ||
          !parent.modes.includes(mode)
        )
          throw new Error('Invalid image model inheritance: ' + tool.key);
      }
      add(tool.key, mode);
    }
  }
  const names = new Set(settings.map((s) => s.name));
  function validate(name: string, value: string) {
    if (!tools.length || !/^studio_.*_model$/.test(name)) return;
    if (!names.has(name)) throw new Error('Unknown image model setting');
    if (!validModel(value))
      throw new Error('Use a valid image model ID or leave the setting blank.');
  }
  function resolve(
    configs: Record<string, string>,
    key: string,
    mode: ImageMode
  ) {
    const tool = byKey.get(key);
    if (!tool?.modes.includes(mode))
      throw new Error('Unsupported image tool or mode');
    const setting = modelKey(key, mode);
    const shared = modelKey('shared', mode);
    const parent = tool.inherit ? modelKey(tool.inherit, mode) : undefined;
    const from = configs[setting]?.trim()
      ? setting
      : parent && configs[parent]?.trim()
        ? parent
        : shared;
    const model = configs[from]?.trim() || defaults[mode]!;
    if (!modelPattern.test(model)) throw new Error('Invalid image model');
    return { setting, from, model };
  }
  return { tools, modes, settings, byKey, byId, defaults, resolve, validate };
}
