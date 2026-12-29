import { R2Provider, type R2Configs } from './r2';

export interface S3Configs extends Omit<R2Configs, 'accountId'> {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

// Both providers use the same signed, path-style S3 transport. Legacy S3
// keys live directly in the bucket, whereas legacy R2 defaults to uploads/.
export class S3Provider extends R2Provider {
  override readonly name = 's3';
  constructor(configs: S3Configs) {
    super({ ...configs, accountId: '' });
  }
}

export function createS3Provider(configs: S3Configs): S3Provider {
  return new S3Provider(configs);
}
