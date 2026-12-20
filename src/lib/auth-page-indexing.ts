export function setAuthPageRobotsHeader(url: URL, headers: Headers) {
  if (
    /^\/(?:zh\/)?(?:sign-in|sign-up|forgot-password|reset-password|verify-email)\/?$/i.test(
      url.pathname
    )
  ) {
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
}
