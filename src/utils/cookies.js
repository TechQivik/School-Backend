// Frontend and backend live on different *.workers.dev subdomains. workers.dev is on
// the Public Suffix List, so the browser treats them as different sites: the session
// cookie must be SameSite=None; Secure or it is never sent back with API calls.
function cookieOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
  };
}

export function setSessionCookie(res, token) {
  res.cookie(process.env.COOKIE_NAME || 'schoolflow_session', token, {
    ...cookieOptions(),
    maxAge: 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(process.env.COOKIE_NAME || 'schoolflow_session', cookieOptions());
}
