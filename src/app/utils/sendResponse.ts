import { Response } from "express";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface ResponsePayload<T> {
  statusCode?: number;
  message: string;
  data?: T;
  meta?: PaginationMeta;
}

/** Every successful API response uses the shape `{ success, message, data?, meta? }`. */
export const sendResponse = <T>(
  res: Response,
  { statusCode = 200, message, data, meta }: ResponsePayload<T>,
): void => {
  res.status(statusCode).json({
    success: true,
    message,
    ...(data !== undefined ? { data } : {}),
    ...(meta ? { meta } : {}),
  });
};
