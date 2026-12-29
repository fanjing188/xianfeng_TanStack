interface VerifyEmailOptions {
  appName?: string;
  logoUrl?: string;
  url: string;
}

const htmlEntities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

function safeWebUrl(value?: string): string | undefined {
  if (!value || !/^https?:\/\//i.test(value) || /[\t\n\r]/.test(value)) {
    return undefined;
  }
  try {
    const { protocol } = new URL(value);
    if (protocol === 'http:' || protocol === 'https:') return value;
  } catch {
    return undefined;
  }
}

export function renderVerifyEmailHtml({
  appName = 'our app',
  logoUrl,
  url,
}: VerifyEmailOptions): string {
  const brand = escapeHtml(appName);
  const logo = safeWebUrl(logoUrl);
  const verificationUrl = safeWebUrl(url);
  const link = verificationUrl ? escapeHtml(verificationUrl) : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Verify your email</title>
</head>
<body style="margin:0;padding:0;background-color:#f6f9fc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Inter,Helvetica,Arial,sans-serif">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">Verify your email for ${brand}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f6f9fc">
    <tr>
      <td align="center" style="padding:32px 16px 40px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px">
          <tr>
            <td align="left" style="padding:28px 24px;background-color:#ffffff;border:1px solid rgba(15,23,42,0.08);border-radius:16px;box-shadow:0 20px 50px rgba(2,6,23,0.10),0 2px 8px rgba(2,6,23,0.05)">
              <div style="height:6px;line-height:6px;font-size:0;border-radius:999px;margin-bottom:18px;background-color:#6366f1;background-image:linear-gradient(90deg,#6366f1 0%,#ec4899 55%,#0ea5e9 100%)">&nbsp;</div>
              ${
                logo || brand
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px">
                <tr>
                  ${
                    logo
                      ? `<td style="padding-right:10px"><img src="${escapeHtml(logo)}" width="40" height="40" alt="${brand}" style="display:block;border-radius:10px;border:1px solid rgba(15,23,42,0.10);background-color:rgba(15,23,42,0.03)"></td>`
                      : ''
                  }
                  <td style="font-size:14px;line-height:18px;font-weight:600;letter-spacing:-0.01em;color:#0f172a">${brand}</td>
                </tr>
              </table>`
                  : ''
              }
              <h1 style="margin:0 0 10px;font-size:24px;line-height:30px;font-weight:700;letter-spacing:-0.01em">Verify your email</h1>
              ${
                link
                  ? `<p style="margin:0 0 18px;font-size:14px;line-height:22px;color:#334155">Click the button below to verify your email address and finish signing in to <strong>${brand}</strong>.</p>
              <p style="margin:18px 0 14px;text-align:center"><a href="${link}" style="display:inline-block;padding:12px 18px;background-color:#111827;border-radius:12px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">Verify email</a></p>
              <p style="margin:0 0 10px;font-size:12px;line-height:18px;color:#64748b;text-align:center">This link will expire in <strong>24 hours</strong>.</p>
              <hr style="margin:18px 0;border:0;border-top:1px solid rgba(15,23,42,0.08)">
              <p style="margin:0 0 6px;font-size:12px;line-height:18px;color:#64748b">If the button doesn&#39;t work, copy and paste this link into your browser:</p>
              <a href="${link}" style="font-size:12px;line-height:18px;color:#2563eb;word-break:break-all">${link}</a>`
                  : '<p style="margin:0 0 18px;font-size:14px;line-height:22px;color:#334155">The verification link is unavailable. Please request a new verification email.</p>'
              }
              <p style="margin:18px 0 0;font-size:12px;line-height:18px;color:#94a3b8">If you didn&#39;t request this email, you can safely ignore it.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderVerifyEmailText({
  appName = 'our app',
  url,
}: VerifyEmailOptions): string {
  const link = safeWebUrl(url);
  const instructions = link
    ? `Open the link below to verify your email address and finish signing in to ${appName}.

${link}

This link will expire in 24 hours.`
    : 'The verification link is unavailable. Please request a new verification email.';

  return `Verify your email

${instructions}

If you didn't request this email, you can safely ignore it.`;
}
