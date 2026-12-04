import { ApiError } from '../utils/ApiError.js';

export function validateBody(schema, fieldMessages) {
  return (request, _response, next) => {
    const result = schema.safeParse(request.body);
    if (result.success) {
      request.body = result.data;
      return next();
    }

    const messages = new Map();
    for (const issue of result.error.issues) {
      const field = issue.path[0];
      if (issue.code === 'unrecognized_keys') {
        messages.set('body', 'Unexpected fields are not allowed');
      } else if (Object.hasOwn(fieldMessages, field)) {
        messages.set(field, fieldMessages[field]);
      } else {
        messages.set('body', 'Provide a JSON object with the required fields');
      }
    }

    const details = Array.from(messages, ([field, message]) => ({ field, message }));
    return next(new ApiError(400, 'Invalid request body', 'VALIDATION_ERROR', details));
  };
}
