/**
 * Shared resolver plumbing: build the Caller from the trusted Forge context, and turn known
 * errors into messages the UI can show.
 */
import { AccessDeniedError } from '../access/accessLayer';
import { ValidationError } from '../domain/decision';
import type { Caller } from '../domain/types';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** The resolver context is set by Forge and can be trusted (unlike data from the browser). */
export function humanCaller(context: unknown): Caller {
  const accountId = (context as { accountId?: string }).accountId;
  if (!accountId) throw new AccessDeniedError('no-principal');
  return { kind: 'human', channel: 'ui', accountId };
}

/** Wraps a handler: known errors become a message for the UI, anything else is logged. */
export function handle<P, T>(fn: (payload: P, caller: Caller, context: Record<string, any>) => Promise<T>) {
  return async ({ payload, context }: { payload: unknown; context: unknown }): Promise<Result<T>> => {
    try {
      return { ok: true, data: await fn((payload ?? {}) as P, humanCaller(context), context as Record<string, any>) };
    } catch (err) {
      if (err instanceof ValidationError || err instanceof AccessDeniedError) return { ok: false, error: err.message };
      console.error('resolver error', err);
      return { ok: false, error: 'Something went wrong. Please try again.' };
    }
  };
}
