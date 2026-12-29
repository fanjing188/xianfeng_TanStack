import { publicTools, toolCopy } from '@/product/tools';

import { getTaskType } from '@/config/tasks';
import type { PublicTaskEntry } from '@/lib/task-entry';
import { m } from '@/paraglide/messages.js';
import { getLocale as getUiLocale } from '@/paraglide/runtime.js';

export function taskToolLabel(entry: PublicTaskEntry) {
  const tool = publicTools.find(({ id }) => id === entry.tool);
  return tool ? toolCopy(tool, getUiLocale()).title : entry.tool;
}

export function taskEntryLabel(entry: PublicTaskEntry) {
  const usage =
    entry.guest === 'trial'
      ? m['jobs.guest_trial']()
      : entry.guest === 'paid'
        ? m['jobs.guest_paid']()
        : undefined;
  return [taskToolLabel(entry), usage].filter(Boolean).join(' · ');
}

// Only the general generation type needs a more specific name. Registered
// product jobs keep their own titles, even when they also produce images.
export function taskTypeLabel(key: string, mediaType?: string | null) {
  if (key === 'ai') {
    switch (mediaType) {
      case 'image':
        return m['jobs.kind.image']();
      case 'video':
        return m['jobs.kind.video']();
      case 'text':
        return m['jobs.kind.text']();
      case 'music':
        return m['jobs.kind.music']();
      case 'speech':
        return m['jobs.kind.speech']();
      case 'audio':
        return m['jobs.kind.audio']();
    }
  }
  const type = getTaskType(key);
  return type?.names?.[getUiLocale()] ?? type?.name ?? key;
}

export function taskReference(id: string) {
  return '#' + id.slice(-8);
}

export function taskTitle(
  id: string,
  typeKey?: string,
  mediaType?: string | null
) {
  const name = typeKey
    ? taskTypeLabel(typeKey, mediaType)
    : m['jobs.details']();
  return name + ' · ' + taskReference(id);
}
