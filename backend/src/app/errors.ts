/** Application error rendered as application/problem+json. Messages never include secrets or answer text. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', `${what} not found`)
export const forbidden = (msg = 'You do not have permission for this action') => new AppError(403, 'forbidden', msg)
export const conflict = (msg: string, extra: Record<string, unknown> = {}) => new AppError(409, 'conflict', msg, extra)
export const badRequest = (msg: string, extra: Record<string, unknown> = {}) => new AppError(400, 'bad_request', msg, extra)
export const unprocessable = (msg: string, extra: Record<string, unknown> = {}) => new AppError(422, 'unprocessable', msg, extra)
