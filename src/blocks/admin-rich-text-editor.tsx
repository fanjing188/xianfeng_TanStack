import type { ComponentProps } from 'react';

import { m } from '@/paraglide/messages.js';
import { RichTextEditor } from '@/components/rich-text-editor';

export function AdminRichTextEditor(
  props: ComponentProps<typeof RichTextEditor>
) {
  return (
    <RichTextEditor
      {...props}
      labels={{
        bold: m['admin.editor.bold'](),
        italic: m['admin.editor.italic'](),
        strikethrough: m['admin.editor.strikethrough'](),
        inline_code: m['admin.editor.inline_code'](),
        heading_2: m['admin.editor.heading_2'](),
        heading_3: m['admin.editor.heading_3'](),
        bullet_list: m['admin.editor.bullet_list'](),
        ordered_list: m['admin.editor.ordered_list'](),
        blockquote: m['admin.editor.blockquote'](),
        code_block: m['admin.editor.code_block'](),
        link: m['admin.editor.link'](),
        remove_link: m['admin.editor.remove_link'](),
        insert_image: m['admin.editor.insert_image'](),
        horizontal_rule: m['admin.editor.horizontal_rule'](),
        undo: m['admin.editor.undo'](),
        redo: m['admin.editor.redo'](),
        url: m['admin.editor.url'](),
        upload_failed: m['admin.editor.upload_failed'](),
      }}
    />
  );
}
