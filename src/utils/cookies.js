export function setSessionCookie(res, token) {
  res.cookie(process.env.COOKIE_NAME || 'schoolflow_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}
export function clearSessionCookie(res) {
  res.clearCookie(process.env.COOKIE_NAME || 'schoolflow_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}
