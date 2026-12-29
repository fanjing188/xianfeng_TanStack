import type {
  StorageConfigs,
  StorageDownloadUploadOptions,
  StorageProvider,
  StorageUploadOptions,
  StorageUploadResult,
} from '.';
import { PRIVATE_CACHE, projectPath, PUBLIC_CACHE } from './site';

/**
 * R2 storage provider configs
 * @docs https://developers.cloudflare.com/r2/
 */
export interface R2Configs extends StorageConfigs {
  accountId: string;
  scope?: { root: string; privateOnly: boolean };
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  uploadPath?: string;
  region?: string;
  endpoint?: string;
  publicDomain?: string;
}

/**
 * R2 storage provider implementation
 * @website https://www.cloudflare.com/products/r2/
 */
export class R2Provider implements StorageProvider {
  readonly name: string = 'r2';
  configs: R2Configs;

  constructor(configs: R2Configs) {
    this.configs = configs;
  }

  protected getUploadPath(key: string, bucket: string) {
    if (this.configs.scope) {
      const endpoint = new URL(this.getEndpoint());
      if (
        bucket !== this.configs.bucket ||
        this.configs.publicDomain ||
        endpoint.protocol !== 'https:' ||
        endpoint.search ||
        endpoint.hash ||
        endpoint.username ||
        endpoint.password
      )
        throw Error('unsafe_project_storage');
      return projectPath(this.configs.scope, key);
    }
    if (this.name === 's3') return '';
    let uploadPath = this.configs.uploadPath || 'uploads';
    if (uploadPath.startsWith('/')) {
      uploadPath = uploadPath.slice(1);
    }
    if (uploadPath.endsWith('/')) {
      uploadPath = uploadPath.slice(0, -1);
    }
    return uploadPath;
  }

  private getEndpoint() {
    return (
      this.configs.endpoint?.replace(/\/+$/, '') ||
      `https://${this.configs.accountId}.r2.cloudflarestorage.com`
    );
  }

  async readObject(key: string) {
    if (!this.configs.scope) throw Error('project_storage_required');
    const path = this.getUploadPath(key, this.configs.bucket);
    const { AwsClient } = await import('aws4fetch');
    const client = new AwsClient({
      accessKeyId: this.configs.accessKeyId,
      secretAccessKey: this.configs.secretAccessKey,
      region: this.configs.region || 'auto',
      service: 's3',
    });
    return client.fetch(
      new Request(
        `${this.getEndpoint()}/${this.configs.bucket}/${path}/${key}`,
        { redirect: 'error' }
      )
    );
  }

  async signReadUrl(key: string) {
    if (this.configs.scope) throw Error('project_signing_disabled');
    const { AwsClient } = await import('aws4fetch');
    const url = new URL(
      `${this.getEndpoint()}/${this.configs.bucket}/${this.getUploadPath(key, this.configs.bucket)}/${key}`
    );
    if (url.protocol !== 'https:') throw new Error('HTTPS required');
    url.searchParams.set('X-Amz-Expires', '300');
    const client = new AwsClient({
      accessKeyId: this.configs.accessKeyId,
      secretAccessKey: this.configs.secretAccessKey,
      region: this.configs.region || 'auto',
      service: 's3',
    });
    return (await client.sign(url.toString(), { aws: { signQuery: true } }))
      .url;
  }

  getPublicUrl = (options: { key: string; bucket?: string }) => {
    const uploadBucket = options.bucket || this.configs.bucket;
    const uploadPath = this.getUploadPath(options.key, uploadBucket);
    const url = `${this.getEndpoint()}/${uploadBucket}/${uploadPath ? uploadPath + '/' : ''}${options.key}`;
    if (this.configs.scope?.privateOnly) throw Error('private_object');
    if (this.configs.scope)
      return '/api/storage/public-image?key=' + options.key;
    return this.configs.publicDomain
      ? `${this.configs.publicDomain}/${uploadPath ? uploadPath + '/' : ''}${options.key}`
      : url;
  };

  exists = async (options: { key: string; bucket?: string }) => {
    try {
      const uploadBucket = options.bucket || this.configs.bucket;
      if (!uploadBucket) return false;
      const uploadPath = this.getUploadPath(options.key, uploadBucket);
      const url = `${this.getEndpoint()}/${uploadBucket}/${uploadPath ? uploadPath + '/' : ''}${options.key}`;

      const { AwsClient } = await import('aws4fetch');
      const client = new AwsClient({
        accessKeyId: this.configs.accessKeyId,
        secretAccessKey: this.configs.secretAccessKey,
        service: 's3',
        region: this.configs.region || 'auto',
      });

      const response = await client.fetch(
        new Request(url, {
          method: 'HEAD',
          redirect: 'error',
        })
      );

      return response.ok;
    } catch {
      return false;
    }
  };

  async uploadFile(
    options: StorageUploadOptions
  ): Promise<StorageUploadResult> {
    try {
      const uploadBucket = options.bucket || this.configs.bucket;
      if (!uploadBucket) {
        return {
          success: false,
          error: 'Bucket is required',
          provider: this.name,
        };
      }

      const bodyArray = options.body;

      const uploadPath = this.getUploadPath(options.key, uploadBucket);

      // R2 endpoint format: https://<accountId>.r2.cloudflarestorage.com
      // Use custom endpoint if provided, otherwise use default
      const url = `${this.getEndpoint()}/${uploadBucket}/${uploadPath ? uploadPath + '/' : ''}${options.key}`;

      const { AwsClient } = await import('aws4fetch');

      // R2 uses "auto" as region for S3 API compatibility
      const client = new AwsClient({
        accessKeyId: this.configs.accessKeyId,
        secretAccessKey: this.configs.secretAccessKey,
        service: 's3',
        region: this.configs.region || 'auto',
      });

      const headers: Record<string, string> = {
        'Content-Type': options.contentType || 'application/octet-stream',
        'Content-Disposition': options.disposition || 'inline',
        'Cache-Control': this.configs.scope?.privateOnly
          ? PRIVATE_CACHE
          : PUBLIC_CACHE,
        'Content-Length': bodyArray.length.toString(),
      };

      const request = new Request(url, {
        method: 'PUT',
        redirect: 'error',
        headers,
        body: new Uint8Array(bodyArray),
      });

      const response = await client.fetch(request);

      if (!response.ok) {
        return {
          success: false,
          error: `Upload failed: ${response.statusText}`,
          provider: this.name,
        };
      }

      if (this.configs.scope?.privateOnly)
        return { success: true, key: options.key, provider: this.name };
      const publicUrl =
        this.getPublicUrl({ key: options.key, bucket: uploadBucket }) || url;

      return {
        success: true,
        location: url,
        bucket: uploadBucket,
        uploadPath: uploadPath,
        key: options.key,
        filename: options.key.split('/').pop(),
        url: publicUrl,
        provider: this.name,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        provider: this.name,
      };
    }
  }

  async downloadAndUpload(
    options: StorageDownloadUploadOptions
  ): Promise<StorageUploadResult> {
    try {
      const response = await fetch(options.url);
      if (!response.ok) {
        return {
          success: false,
          error: `HTTP error! status: ${response.status}`,
          provider: this.name,
        };
      }

      if (!response.body) {
        return {
          success: false,
          error: 'No body in response',
          provider: this.name,
        };
      }

      const arrayBuffer = await response.arrayBuffer();
      const body = new Uint8Array(arrayBuffer);

      return this.uploadFile({
        body,
        key: options.key,
        bucket: options.bucket,
        contentType: options.contentType,
        disposition: options.disposition,
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        provider: this.name,
      };
    }
  }
}

/**
 * Create R2 provider with configs
 */
export function createR2Provider(configs: R2Configs): R2Provider {
  return new R2Provider(configs);
}
