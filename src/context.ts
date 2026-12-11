import { resolveConfig } from './config.ts';
import type { UserConfig } from './types/config.ts';
import type { Context, Metadata } from './types.ts';

/**
 * Options for building a CLI execution context
 */
export type CreateContextOptions = {
  entryFile?: string;
};

/**
 * Build a CLI execution context
 */
export function createContext(
  meta: Metadata,
  config?: UserConfig,
  { entryFile }: CreateContextOptions = {}
): Context {
  return {
    config: resolveConfig(config),
    ...(entryFile !== undefined ? { entryFile } : {}),
    meta
  };
}
