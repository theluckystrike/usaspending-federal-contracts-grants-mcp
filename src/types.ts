export interface FetchOpts {
  method?: 'GET' | 'POST';
  body?: string;
  cacheTtl?: number;
  timeoutMs?: number;
  accept?: string;
}

export type FetchText = (url: string, opts?: FetchOpts) => Promise<string>;
