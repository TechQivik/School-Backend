export default class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.expose = true; // written on purpose for the user, so it is safe to show even for 5xx errors
  }
}
