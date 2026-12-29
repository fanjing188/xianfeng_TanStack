#!/usr/bin/env node
import { parseArgs } from 'node:util';

import {
  createSite,
  inspectSite,
  printJson,
  sourceRoot,
} from './site-create.mjs';

const usage = `用法
  node scripts/site.mjs create --name <slug> [--dir <绝对路径>]
    [--preset light|server|saas] [--example compress|text|ai|unit|all]
    [--brief <文件或文字>] [--dry-run] [--init-db] [--resume] [--no-start]
  node scripts/site.mjs doctor [--dir <绝对路径>] [--summary]
  node scripts/site.mjs info [--dir <绝对路径>] [--summary]

默认路径 ~/Desktop/Projects/Commercial/<slug>。预设由示例决定，可重复指定 --example。
续跑时按原设置继续，可仅提供 --dir。
产品简报保存到子站 .git/PRODUCT-BRIEF.md。仅显式 --init-db 在新 SaaS 站初始化空白 SQLite 与权限，拒绝覆盖已有数据库。`;

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      summary: { type: 'boolean' },
      name: { type: 'string' },
      dir: { type: 'string' },
      preset: { type: 'string' },
      example: { type: 'string', multiple: true },
      brief: { type: 'string' },
      'init-db': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      resume: { type: 'boolean' },
      'no-start': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command] = positionals;
  if (values.help || (!command && !Object.keys(values).length)) {
    console.log(usage);
  } else {
    if (positionals.length !== 1) throw new Error('只接受一个子命令');
    if (command === 'create') {
      if (values.summary) throw new Error('create 不接受 --summary');
      printJson(await createSite(sourceRoot, values));
    } else if (command === 'doctor' || command === 'info') {
      if (
        Object.keys(values).some((key) => key !== 'dir' && key !== 'summary')
      ) {
        throw new Error(`${command} 仅接受 --dir 和 --summary`);
      }
      const report = await inspectSite(
        sourceRoot,
        values.dir,
        command,
        values.summary
      );
      if (!values.summary) printJson(report);
      else {
        const enabled = Object.keys(report.capabilities ?? {}).filter(
          (key) => key !== 'legacy' && report.capabilities[key]
        );
        const baseline =
          typeof report.templateCommit === 'string' &&
          /^[a-f0-9]{7,64}$/i.test(report.templateCommit)
            ? report.templateCommit.slice(0, 7)
            : 'UNKNOWN';
        console.log('创建时模板版本  ' + baseline);
        console.log(
          '已启用能力  ' +
            (report.capabilities ? enabled.join(', ') || '无' : 'UNKNOWN')
        );
        if (report.checks) {
          const { checks } = report;
          console.log('本地检查  ' + (report.ready ? 'PASS' : 'ERROR'));
          console.log(
            '依赖  ' +
              (checks.dependencies ? '已安装' : '缺失') +
              '，工作 schema  ' +
              checks.workingSchema
          );
          if (!report.ready)
            console.log(
              '运行 pnpm site:doctor 查看完整检查项，保留本站 schema 定制。'
            );
        }
      }
      if (command === 'doctor' && !report.ready) process.exitCode = 1;
    } else {
      throw new Error(`未知子命令 ${command}`);
    }
  }
} catch (error) {
  console.error(`site: ${error.message}`);
  process.exitCode = 1;
}
