export function notFound(req, _res, next) {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
}
export function errorHandler(error, _req, res, _next) {
  if (error?.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0] || 'value';
    return res.status(409).json({ success: false, message: `${field} already exists.` });
  }
  if (error?.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: error.message });
  }
  if (error?.name === 'CastError') {
    return res.status(400).json({ success: false, message: 'Invalid identifier.' });
  }
  const status = error.statusCode || 500;
  if (status >= 500) console.error(error);
  // For server errors, include only the error type (e.g. MongoServerSelectionError) so problems can be diagnosed without exposing details.
  res.status(status).json({ success: false, message: status >= 500 ? 'Something went wrong.' : error.message, ...(status >= 500 ? { errorType: error?.name || 'Error' } : {}) });
}
