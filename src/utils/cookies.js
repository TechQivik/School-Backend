// The website and the backend can be on different sites (e.g. two *.workers.dev subdomains –
// workers.dev is on the Public Suffix List). The session cookie must then be SameSite=None; Secure,
// or the browser never sends it back. On Hostinger (education. / educationapi.techqivik.com) it works the same way.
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
