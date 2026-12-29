import { productTasks } from '@/product/tasks';

export interface TaskType {
  key: string;
  name: string;
  names?: Readonly<Record<string, string>>;
  category: string;
  logCategory?: 'sync' | 'scheduled' | 'other';
  timeoutSeconds: number;
  parameterFields: readonly string[];
  stages: readonly string[];
}
export const taskCode = /^[a-z][a-z0-9_]{0,63}$/;
export const taskReferencePattern = /^#([a-zA-Z0-9_.:-]{1,8})$/;
export function validTaskRunId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z0-9_.:-]{1,191}$/.test(value) &&
    !['.', '..', 'rejections'].includes(value)
  );
}
export function validProviderTaskId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= 191 &&
    !/[\r\n?#]|:\/\//.test(value)
  );
}
export const sensitiveTaskField =
  /prompt|secret|password|token|authorization|cookie|key|header|url|uri|base64|email|phone|address|content|payload|request|response|stack|input|output|message|body/i;

export function defineTaskType(
  type: Pick<TaskType, 'key' | 'name' | 'category'> & Partial<TaskType>
): TaskType {
  const result = {
    timeoutSeconds: 1800,
    parameterFields: [],
    stages: [],
    ...type,
  };
  if (
    !taskCode.test(result.key) ||
    !taskCode.test(result.category) ||
    !result.name.trim() ||
    (result.logCategory !== undefined &&
      !['sync', 'scheduled', 'other'].includes(result.logCategory)) ||
    !Number.isInteger(result.timeoutSeconds) ||
    result.timeoutSeconds < 1 ||
    result.timeoutSeconds > 31536000 ||
    result.stages.some((s) => !taskCode.test(s)) ||
    result.parameterFields.length > 32 ||
    result.parameterFields.some(
      (k) => !/^\w{1,48}$/.test(k) || sensitiveTaskField.test(k)
    )
  )
    throw new Error('Invalid task type definition');
  return result;
}
export const taskTypes: readonly TaskType[] = [
  defineTaskType({
    key: 'traffic_google_sync',
    logCategory: 'sync',
    name: 'Google traffic sync',
    names: { zh: 'Google 流量同步' },
    category: 'analytics',
    timeoutSeconds: 600,
    parameterFields: ['mode'],
  }),
  defineTaskType({
    key: 'ai',
    name: 'Generation task',
    names: { zh: '生成任务' },
    category: 'ai',
    parameterFields: [
      'size',
      'quality',
      'width',
      'height',
      'format',
      'ratio',
      'aspectRatio',
      'count',
      'duration',
      'resolution',
    ],
  }),
  ...productTasks.map(defineTaskType),
];
if (new Set(taskTypes.map((type) => type.key)).size !== taskTypes.length)
  throw new Error('Duplicate task type definition');
export function getTaskType(key: string) {
  return taskTypes.find((t) => t.key === key);
}

export function userTaskTypes() {
  return taskTypes.filter((type) => !type.logCategory);
}
