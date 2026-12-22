import type { NextFunction, Request, Response } from 'express';
import { HttpError } from './util.js';

type Handler = (req: Request, res: Response) => Promise<unknown>;

/** Wraps an async route so thrown errors reach the error middleware. */
export const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

/** The signed-in sub-account. */
export const loc = (req: Request) => req.session!.locationId;
export const uid = (req: Request) => req.session!.userId;

export function idParam(req: Request, name = 'id') {
  const n = Number(req.params[name]);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found.');
  return n;
}

export function found<T>(row: T | undefined, what = 'That record'): T {
  if (!row) throw new HttpError(404, `${what} was not found.`);
  return row;
}
