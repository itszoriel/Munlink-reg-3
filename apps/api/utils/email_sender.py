"""Email sending for verification and notification emails.

Production sends through Brevo's transactional email API over HTTPS
(BREVO_API_KEY). Render's free plan blocks SMTP ports, so there is no SMTP
path. When no key is set in debug or testing, the email is written to the log
instead of being sent, so local development never emails real people.
"""
import base64

import requests
from flask import current_app

BREVO_URL = 'https://api.brevo.com/v3/smtp/email'


def _mask(address: str) -> str:
    """Hide most of an email address in logs (j***@example.com)."""
    name, _, domain = (address or '').partition('@')
    return f"{name[:1]}***@{domain}" if domain else '***'


def _send_via_brevo(
    to_email: str,
    subject: str,
    body: str,
    attachment_data: bytes = None,
    attachment_name: str = None,
    html_content: str = None,
) -> None:
    """Send one email with Brevo's API, with optional HTML and PDF attachment."""
    app = current_app
    from_email = app.config.get('FROM_EMAIL')
    if not from_email:
        raise RuntimeError("FROM_EMAIL is not configured")

    payload = {
        "sender": {"email": from_email, "name": app.config.get('FROM_NAME') or app.config.get('APP_NAME', 'MunLink Zambales')},
        "to": [{"email": to_email}],
        "subject": subject,
    }
    if body or not html_content:
        payload["textContent"] = body or " "
    if html_content:
        payload["htmlContent"] = html_content
    if attachment_data and attachment_name:
        payload["attachment"] = [{
            "content": base64.b64encode(attachment_data).decode('ascii'),
            "name": attachment_name,
        }]

    headers = {
        "api-key": app.config['BREVO_API_KEY'],
        "accept": "application/json",
        "content-type": "application/json",
    }
    try:
        response = requests.post(BREVO_URL, headers=headers, json=payload, timeout=30)
    except requests.exceptions.RequestException as exc:
        raise RuntimeError(f"Brevo API request failed: {exc}") from exc
    if response.status_code not in (200, 201, 202):
        raise RuntimeError(f"Brevo API error: {response.status_code} - {response.text[:300]}")
    app.logger.info("Email sent to %s via Brevo", _mask(to_email))


def _send_email(
    to_email: str,
    subject: str,
    body: str,
    attachment_data: bytes = None,
    attachment_name: str = None,
    html_content: str = None,
) -> None:
    """Send an email through Brevo, or log it locally when no key is set."""
    app = current_app
    if app.config.get('BREVO_API_KEY'):
        _send_via_brevo(to_email, subject, body, attachment_data, attachment_name, html_content=html_content)
        return
    if app.debug or app.testing:
        app.logger.info(
            "BREVO_API_KEY not set; email not sent (local mode).\nTo: %s\nSubject: %s\n\n%s%s",
            to_email, subject, body or '(HTML only)',
            f"\n[attachment: {attachment_name}]" if attachment_name else '',
        )
        return
    raise RuntimeError("No email provider configured. Set BREVO_API_KEY and FROM_EMAIL.")


def send_email(
    to_email: str,
    subject: str,
    html_content: str = None,
    text_content: str = None,
    attachment_data: bytes = None,
    attachment_name: str = None,
) -> None:
    """Send an email with optional HTML + text content."""
    body = text_content or ""
    _send_email(
        to_email,
        subject,
        body,
        attachment_data,
        attachment_name,
        html_content=html_content,
    )


def send_verification_email(to_email: str, verify_link: str) -> None:
    """Send an email verification message with a verification link."""
    app = current_app
    app_name = app.config.get('APP_NAME', 'MunLink Zambales')

    subject = f"Verify your email for {app_name}"
    body = (
        f"Hello,\n\n"
        f"Please verify your email to complete your registration to {app_name}.\n\n"
        f"Click the link below (valid for 24 hours):\n"
        f"{verify_link}\n\n"
        f"If you did not sign up, you can ignore this email.\n\n"
        f"Thank you,\n{app_name} Team"
    )

    try:
        _send_email(to_email, subject, body)
    except Exception as exc:
        current_app.logger.exception("Failed to send verification email to %s: %s", to_email, exc)
        raise


def send_password_reset_email(to_email: str, reset_link: str, ttl_minutes: int = 30) -> None:
    """Send a password reset email with a single-use link."""
    app = current_app
    app_name = app.config.get('APP_NAME', 'MunLink Zambales')

    subject = f"Reset your password for {app_name}"
    body = (
        f"Hello,\n\n"
        f"We received a request to reset your password for {app_name}.\n\n"
        f"Click the link below to set a new password (valid for {ttl_minutes} minutes):\n"
        f"{reset_link}\n\n"
        f"If you did not request this, you can ignore this email.\n\n"
        f"Thank you,\n{app_name} Team"
    )

    try:
        _send_email(to_email, subject, body)
    except Exception as exc:
        current_app.logger.exception("Failed to send password reset email to %s: %s", to_email, exc)
        raise


def send_generic_email(to_email: str, subject: str, body: str) -> None:
    """Send a generic email, with fallback to logging if sending fails."""
    try:
        _send_email(to_email, subject, body)
    except Exception:
        try:
            current_app.logger.info("Email (fallback log): to=%s subject=%s body=%s", to_email, subject, body)
        except Exception:
            pass


def send_user_status_email(to_email: str, approved: bool, reason: str | None = None) -> None:
    """Send user registration status email."""
    app = current_app
    app_name = app.config.get('APP_NAME', 'MunLink Zambales')
    if approved:
        subject = f"{app_name}: Registration Approved"
        body = (
            "Your registration has been approved.\n"
            "You can now log in to your account.\n"
        )
    else:
        subject = f"{app_name}: Registration Rejected"
        body = (
            "Your registration has been rejected.\n"
            f"Reason: {reason or 'Not specified.'}\n"
        )
    send_generic_email(to_email, subject, body)


def send_document_request_status_email(to_email: str, doc_name: str, requested_at: str, approved: bool, reason: str | None = None) -> None:
    """Send document request status email."""
    app = current_app
    app_name = app.config.get('APP_NAME', 'MunLink Zambales')
    if approved:
        subject = f"{app_name}: Document Request Approved"
        body = (
            f"Your document request has been approved.\n"
            f"Document: {doc_name}\n"
            f"Date of request: {requested_at}\n"
            "You can now log in to your account.\n"
        )
    else:
        subject = f"{app_name}: Document Request Rejected"
        body = (
            f"Your document request has been rejected.\n"
            f"Document: {doc_name}\n"
            f"Date of request: {requested_at}\n"
            f"Reason: {reason or 'Not specified.'}\n"
        )
    send_generic_email(to_email, subject, body)


def send_document_ready_email(to_email: str, resident_name: str, doc_name: str, request_number: str, pdf_data: bytes) -> None:
    """Send generated document PDF to resident's email.

    Args:
        to_email: Resident's email address
        resident_name: Resident's full name
        doc_name: Name of the document (e.g. "Barangay Clearance")
        request_number: The document request tracking number
        pdf_data: Raw PDF bytes to attach
    """
    app = current_app
    app_name = app.config.get('APP_NAME', 'MunLink Zambales')

    subject = f"{app_name}: Your {doc_name} is Ready"
    body = (
        f"Dear {resident_name},\n\n"
        f"Your requested document is now ready and attached to this email as a PDF.\n\n"
        f"Document: {doc_name}\n"
        f"Request Number: {request_number}\n\n"
        f"You may also download it from your MunLink account.\n\n"
        f"Thank you,\n{app_name} Team"
    )

    attachment_name = f"{request_number}.pdf"

    try:
        _send_email(to_email, subject, body, pdf_data, attachment_name)
        current_app.logger.info(f"Document ready email sent to {to_email} for request {request_number}")
    except Exception as e:
        current_app.logger.warning(f"Failed to send document ready email to {to_email}: {e}")
        raise


def send_admin_welcome_email(to_email: str, admin_name: str, role: str) -> None:
    """Send welcome email to newly created admin with terms and privacy policy PDF.

    Args:
        to_email: Admin's email address
        admin_name: Admin's full name
        role: Admin's role (municipal_admin, barangay_admin, etc.)
    """
    app = current_app
    app_name = app.config.get('APP_NAME', 'MunLink Zambales')

    # Generate PDF
    try:
        from apps.api.utils.pdf_generator import generate_admin_terms_pdf
        pdf_data = generate_admin_terms_pdf()
    except Exception as e:
        current_app.logger.error(f"Failed to generate admin terms PDF: {e}")
        # Send email without attachment if PDF generation fails
        pdf_data = None

    # Format role for display
    role_display = role.replace('_', ' ').title()

    subject = f"Welcome to {app_name} - Administrative Account Created"
    body = (
        f"Dear {admin_name},\n\n"
        f"Thank you for your interest in joining the {app_name} team!\n\n"
        f"Your administrative account has been successfully created with the role of {role_display}. "
        f"You can now log in to the admin portal using your credentials to begin serving the residents "
        f"of Zambales province.\n\n"
        f"IMPORTANT: Please review the attached Terms of Service and Privacy Policy document. "
        f"By using your administrative account, you agree to comply with all terms outlined in this document, "
        f"including the Data Privacy Act of 2012 (Republic Act No. 10173) and other applicable laws.\n\n"
        f"Your responsibilities include:\n"
        f"• Verifying resident information with care and accuracy\n"
        f"• Processing document requests promptly and fairly\n"
        f"• Managing announcements and communications professionally\n"
        f"• Moderating marketplace listings to ensure community safety\n"
        f"• Handling issue reports with diligence and respect\n"
        f"• Protecting resident privacy and data at all times\n\n"
        f"Please note that all your actions on the platform are logged for security and accountability purposes. "
        f"Violations of the terms may result in serious legal consequences, including criminal prosecution "
        f"under Philippine law.\n\n"
        f"If you have any questions or need assistance, please contact your supervisor or the system administrator.\n\n"
        f"We look forward to working with you to serve the people of Zambales!\n\n"
        f"Best regards,\n"
        f"{app_name} Team"
    )

    try:
        if pdf_data:
            _send_email(to_email, subject, body, pdf_data, "MunLink_Admin_Terms_and_Privacy.pdf")
        else:
            _send_email(to_email, subject, body)
        current_app.logger.info(f"Admin welcome email sent to {to_email}")
    except Exception as e:
        current_app.logger.error(f"Failed to send admin welcome email to {to_email}: {e}")
        raise
