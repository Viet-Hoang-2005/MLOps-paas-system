from html import escape

from django.conf import settings


def sender_address() -> str | None:
    host_user = getattr(settings, "EMAIL_HOST_USER", "")
    if host_user:
        return f"MLOps PaaS <{host_user}>"
    return None


def render_card(
    *, subject, preheader, header, badge, colors, heading, summary, panel_html, facts, footer_html,
    width=560, panel_padding="24px 16px", action_html="",
):
    """Only panel_html, action_html and footer_html take pre-escaped markup."""
    color, bg, border = colors
    outer, gutter = ("16px", "28px") if width == 560 else ("2%", "4%")
    rows = ""
    for index, (name, value) in enumerate(facts):
        line = "border-bottom:1px solid #e2e8f0;" if index < len(facts) - 1 else ""
        rows += (
            f'<tr><td style="padding:8px 0;{line}color:#64748b;width:130px;">{escape(name)}</td>'
            f'<td style="padding:8px 0;{line}font-weight:600;color:#0f172a;">{escape(value)}</td></tr>'
        )

    if rows:
        rows = (
            '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" '
            'style="margin-bottom:22px;border-collapse:collapse;font-size:13px;">'
            f"{rows}</table>"
        )

    if panel_html:
        panel_html = f"""
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:24px;background-color:#f8fafc;border:1px dashed #cbd5e1;border-radius:10px;">
                <tr>
                  <td align="center" style="padding:{panel_padding};">
                    {panel_html}
                  </td>
                </tr>
              </table>"""

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    {escape(preheader)}
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:32px {outer};">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:{width}px;background-color:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 4px 12px rgba(15,23,42,0.06);">
          <tr>
            <td style="background-color:#0f172a;padding:22px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#f8fafc;">
                    <span style="color:#38bdf8;">ML</span><span style="font-style:italic;color:#f8fafc;">life</span>
                  </td>
                  <td align="right" style="font-size:12px;font-weight:600;color:#94a3b8;text-transform:uppercase;letter-spacing:0.06em;">
                    {escape(header)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px {gutter};overflow-wrap:anywhere;">
              <div style="margin-bottom:16px;">
                <span style="display:inline-block;padding:5px 12px;border-radius:9999px;font-size:11px;font-weight:700;letter-spacing:0.06em;color:{color};background-color:{bg};border:1px solid {border};">
                  {escape(badge)}
                </span>
              </div>
              <h1 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;font-weight:700;color:#0f172a;">
                {escape(heading)}
              </h1>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#475569;">
                {escape(summary)}
              </p>

              {panel_html}
              {rows}
              {action_html}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:16px 28px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
              {footer_html}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
