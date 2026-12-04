export class ApiError extends Error {
  constructor(statusCode, message, code, details) {
    super(message);
    this.name = 'ApiError';

    if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
      throw new TypeError('ApiError status code must be between 400 and 599.');
    }

    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
