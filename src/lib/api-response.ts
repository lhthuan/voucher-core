// Envelope chuẩn cho mọi API — theo quy ước CLAUDE.md:
// { success, data, error: { code, message } }
import { NextResponse } from "next/server";

export interface ApiError {
  code: string;
  message: string;
}

export interface ApiSuccessBody<T> {
  success: true;
  data: T;
  error: null;
}

export interface ApiErrorBody {
  success: false;
  data: null;
  error: ApiError;
}

export function apiSuccess<T>(data: T, status = 200) {
  const body: ApiSuccessBody<T> = { success: true, data, error: null };
  return NextResponse.json(body, { status });
}

export function apiError(code: string, message: string, status = 400) {
  const body: ApiErrorBody = { success: false, data: null, error: { code, message } };
  return NextResponse.json(body, { status });
}
