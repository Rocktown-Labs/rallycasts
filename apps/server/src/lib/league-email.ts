/** Canonical web origin used for league notification deep links. */
export const RALLYCASTS_WEB_ORIGIN = "https://rallycasts.com";

/** Web settings page where players can turn league reminder emails off. */
export const LEAGUE_EMAIL_SETTINGS_URL = `${RALLYCASTS_WEB_ORIGIN}/settings/notifications`;

export const LEAGUE_UNSUBSCRIBE_HEADERS = {
  "List-Unsubscribe": `<${LEAGUE_EMAIL_SETTINGS_URL}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
} as const;

export interface LeagueEmailInput {
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  recipientName: string;
  title: string;
}

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

/**
 * Plain, flat dark league reminder email with a solid platform-green button.
 * No gradients and no neon lime anywhere in the markup.
 */
export const renderLeagueEmailHtml = (input: LeagueEmailInput): string => {
  const safeTitle = escapeHtml(input.title);
  const safeBody = escapeHtml(input.body);
  const safeName = escapeHtml(input.recipientName);
  const safeCta = escapeHtml(input.ctaLabel);
  const safeUrl = escapeHtml(input.ctaUrl);
  const safeSettings = escapeHtml(LEAGUE_EMAIL_SETTINGS_URL);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safeTitle}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#0b0d0c;color:#f4f6f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0b0d0c;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#151817;border:1px solid #2a2f2d;border-radius:12px;padding:28px;">
            <tr>
              <td style="padding-bottom:18px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#a8b0ad;">RallyCasts Leagues</td>
            </tr>
            <tr>
              <td style="padding-bottom:12px;font-size:22px;line-height:1.3;font-weight:700;color:#f4f6f5;">${safeTitle}</td>
            </tr>
            <tr>
              <td style="padding-bottom:16px;font-size:15px;line-height:1.55;color:#d7ddd9;">Hi ${safeName},</td>
            </tr>
            <tr>
              <td style="padding-bottom:24px;font-size:15px;line-height:1.55;color:#d7ddd9;">${safeBody}</td>
            </tr>
            <tr>
              <td style="padding-bottom:24px;">
                <a href="${safeUrl}" style="display:inline-block;background-color:#005c23;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:8px;">${safeCta}</a>
              </td>
            </tr>
            <tr>
              <td style="border-top:1px solid #2a2f2d;padding-top:16px;font-size:12px;line-height:1.5;color:#8d9691;">
                You're receiving this because you joined a RallyCasts league.
                <a href="${safeSettings}" style="color:#a8b0ad;text-decoration:underline;">Manage email notifications</a>.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

export const renderLeagueEmailText = (input: LeagueEmailInput): string =>
  [
    `Hi ${input.recipientName},`,
    "",
    input.title,
    "",
    input.body,
    "",
    `${input.ctaLabel}: ${input.ctaUrl}`,
    "",
    `Manage email notifications: ${LEAGUE_EMAIL_SETTINGS_URL}`,
  ].join("\n");
