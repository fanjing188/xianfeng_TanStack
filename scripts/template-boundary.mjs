// Shared by read-only update previews and the existing staged checks.
// Product-specific routes, tools, copy and configuration remain site-owned.
const core =
  /^(?:src\/(?:core|modules|server|lib|components\/ui|config\/db|routes\/admin)\/|src\/routes\/api\/(?!tools\/)|src\/config\/(?:pricing|tasks|events|ai|ai-tools)\.ts$|src\/(?:router\.tsx|server\.ts|routes\/__root\.tsx)$|scripts\/|\.husky\/|\.site-template\.json$|AGENTS\.md$|vite\.config\.ts$)/;

export function isTemplateCore(path) {
  return core.test(path);
}

export function reportTemplateChanges(files) {
  const affected = files.filter(isTemplateCore);
  if (!affected.length) return;
  console.log(
    '引擎核心改动 (' +
      affected.length +
      ')，请核对改动范围。站点业务优先放在 src/product/ 和 tools 路由。'
  );
  for (const path of affected) console.log(JSON.stringify(path));
}
