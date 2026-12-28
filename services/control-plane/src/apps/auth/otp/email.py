from dataclasses import dataclass
from html import escape

from django.core.mail import EmailMultiAlternatives

from common import email as email_card


@dataclass(frozen=True)
class OtpEmailTemplate:
    subject: str
    badge_label: str
    badge_color: str
    badge_bg: str
    badge_border: str
    heading: str
    purpose_label: str
    summary: str
    ignore_note: str


_OTP_TEMPLATES: dict[str, OtpEmailTemplate] = {
    "registration": OtpEmailTemplate(
        subject="[MLOps PaaS] Account Registration Code",
        badge_label="ACCOUNT REGISTRATION",
        badge_color="#1d4ed8",
        badge_bg="#eff6ff",
        badge_border="#bfdbfe",
        heading="Verify your email to create your account",
        purpose_label="New Account Registration",
        summary=(
            "Use the one-time verification code below to confirm your email address "
            "and complete your MLOps PaaS registration."
        ),
        ignore_note=(
            "If you did not try to create an account on MLOps PaaS, "
            "you can safely ignore this email."
        ),
    ),
    "password_reset": OtpEmailTemplate(
        subject="[MLOps PaaS] Forgot Password Reset Code",
        badge_label="FORGOT PASSWORD",
        badge_color="#b45309",
        badge_bg="#fffbeb",
        badge_border="#fde68a",
        heading="Reset your forgotten password",
        purpose_label="Forgot Password Recovery",
        summary=(
            "We received a request to recover access to your MLOps PaaS account. "
            "Enter the verification code below to set a new password."
        ),
        ignore_note=(
            "If you did not request a password reset, no changes have been made to your account "
            "and you can safely ignore this email."
        ),
    ),
    "password_change": OtpEmailTemplate(
        subject="[MLOps PaaS] Password Change Verification Code",
        badge_label="PASSWORD CHANGE",
        badge_color="#b91c1c",
        badge_bg="#fef2f2",
        badge_border="#fecaca",
        heading="Confirm your account password change",
        purpose_label="Change Account Password (Profile Settings)",
        summary=(
            "You initiated a password change from your signed-in MLOps PaaS Profile Settings. "
            "Enter the verification code below to authorize this security update."
        ),
        ignore_note=(
            "If you did NOT request a password change while signed in, secure your account immediately "
            "by updating your password and revoking any unfamiliar API keys."
        ),
    ),
}


def _template_for_purpose(purpose: str) -> OtpEmailTemplate:
    if purpose in _OTP_TEMPLATES:
        return _OTP_TEMPLATES[purpose]
    label = purpose.replace("_", " ").strip() or "verification"
    return OtpEmailTemplate(
        subject=f"[MLOps PaaS] {label.title()} Code",
        badge_label=label.upper(),
        badge_color="#334155",
        badge_bg="#f1f5f9",
        badge_border="#cbd5e1",
        heading=f"Your {label} verification code",
        purpose_label=label.title(),
        summary="Enter the one-time verification code below to complete your request.",
        ignore_note="If you did not initiate this request, you can safely ignore this email.",
    )


def _render_plain_text(
    *,
    template: OtpEmailTemplate,
    code: str,
    recipient: str,
    ttl_minutes: int,
    max_attempts: int,
) -> str:
    return (
        f"[MLOps PaaS] {template.purpose_label}\n"
        f"{'=' * 48}\n\n"
        f"{template.heading}\n\n"
        f"{template.summary}\n\n"
        f"Verification Code: {code}\n"
        f"Action:            {template.purpose_label}\n"
        f"Account Email:     {recipient}\n"
        f"Expires In:        {ttl_minutes} minutes (single-use, max {max_attempts} attempts)\n\n"
        f"Security Notice:\n"
        f"- Never share this verification code with anyone.\n"
        f"- {template.ignore_note}\n"
    )


def _render_html(
    *,
    template: OtpEmailTemplate,
    code: str,
    recipient: str,
    ttl_minutes: int,
    max_attempts: int,
) -> str:
    panel = f"""
                    <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;margin-bottom:10px;">
                      One-Time Verification Code
                    </div>
                    <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:10px;color:#0f172a;padding-left:10px;">
                      {escape(code)}
                    </div>
                    <div style="margin-top:12px;font-size:12px;color:#64748b;">
                      Expires in <strong style="color:#0f172a;">{ttl_minutes} minutes</strong> &middot; Single-use &middot; Max {max_attempts} attempts
                    </div>
    """
    return email_card.render_card(
        subject=template.subject,
        preheader=f"[MLOps PaaS] {template.purpose_label} Code: {code} (expires in {ttl_minutes} minutes)",
        header="Security Verification",
        badge=template.badge_label,
        colors=(template.badge_color, template.badge_bg, template.badge_border),
        heading=template.heading,
        summary=template.summary,
        panel_html=panel,
        facts=[("Purpose", template.purpose_label), ("Account Email", recipient), ("Validity", f"{ttl_minutes} minutes")],
        footer_html='Automated security notification from <strong style="color:#334155;">MLOps PaaS</strong>. Please do not reply to this email.',
    )


def send_otp_email(
    *,
    email: str,
    purpose: str,
    code: str,
    ttl_seconds: int,
    max_attempts: int,
) -> None:
    """Send a purpose-specific HTML and plain-text OTP verification email."""
    recipient = email.strip()
    template = _template_for_purpose(purpose)
    ttl_minutes = max(1, ttl_seconds // 60)

    text_body = _render_plain_text(
        template=template,
        code=code,
        recipient=recipient,
        ttl_minutes=ttl_minutes,
        max_attempts=max_attempts,
    )
    html_body = _render_html(
        template=template,
        code=code,
        recipient=recipient,
        ttl_minutes=ttl_minutes,
        max_attempts=max_attempts,
    )

    message = EmailMultiAlternatives(
        subject=template.subject,
        body=text_body,
        from_email=email_card.sender_address(),
        to=[recipient],
    )
    message.attach_alternative(html_body, "text/html")
    message.send(fail_silently=False)
