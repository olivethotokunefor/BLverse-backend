function cleanEnv(val) {
  if (typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

function getClientBaseUrl() {
  const raw = cleanEnv(process.env.CLIENT_URL) || 'https://bl-verse.netlify.app';
  return raw.replace(/\/+$/, '');
}

async function sendEmail({ to, subject, html, text }) {
  const apiKey = cleanEnv(process.env.BREVO_API_KEY);
  const fromEmail = cleanEnv(process.env.EMAIL_FROM) || 'noreply@blverse.com';

  if (!apiKey) {
    throw new Error('BREVO_API_KEY is not set on the backend server.');
  }

  const payload = {
    sender: {
      email: fromEmail,
      name: 'BLverse',
    },
    to: [{ email: to }],
    subject,
    htmlContent: html,
    ...(text ? { textContent: text } : {}),
  };

  const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  });

  let data = null;
  try {
    data = await resp.json();
  } catch {}

  if (!resp.ok) {
    const brevoMsg = data?.message || data?.code || `HTTP ${resp.status}`;
    console.error('❌ Brevo API error:', resp.status, data || brevoMsg);
    if (resp.status === 401 && /ip/i.test(brevoMsg)) {
      throw new Error(
        `Brevo blocked server IP (${brevoMsg}). Disable Authorized IPs restriction in Brevo Security settings.`
      );
    }
    if (resp.status === 401) {
      throw new Error(`Brevo API key rejected (${brevoMsg}). Check BREVO_API_KEY in Render.`);
    }
    if (/sender/i.test(brevoMsg)) {
      throw new Error(
        `Brevo rejected sender "${fromEmail}" (${brevoMsg}). Set EMAIL_FROM to a verified sender in Brevo.`
      );
    }
    throw new Error(`Email service error (${resp.status}): ${brevoMsg}`);
  }

  console.log('✅ Email sent successfully to:', to, 'messageId:', data?.messageId || 'ok');
  return data;
}

// Send verification email
async function sendVerificationEmail(email, verificationToken) {
  const verificationLink = `${getClientBaseUrl()}/verify-email?token=${encodeURIComponent(
    verificationToken
  )}`;

  return sendEmail({
    to: email,
    subject: 'Verify Your BLverse Email',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Welcome to BLverse!</h2>
        <p>Please verify your email address by clicking the button below:</p>
        <a href="${verificationLink}" 
           style="display: inline-block; padding: 12px 24px; background-color: #C2255C; 
                  color: white; text-decoration: none; border-radius: 8px; margin: 20px 0; font-weight: 600;">
          Verify Email
        </a>
        <p>Or copy and paste this link:</p>
        <p style="color: #666; word-break: break-all;">${verificationLink}</p>
        <p style="color: #999; font-size: 12px; margin-top: 30px;">
          If you didn't create this account, you can safely ignore this email.
        </p>
      </div>
    `,
  });
}

// Send password reset email
async function sendPasswordResetEmail(email, resetToken) {
  const resetLink = `${getClientBaseUrl()}/reset-password?token=${encodeURIComponent(resetToken)}`;

  return sendEmail({
    to: email,
    subject: 'Reset Your BLverse Password',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Password Reset Request</h2>
        <p>You requested to reset your password. Click the button below to proceed:</p>
        <a href="${resetLink}" 
           style="display: inline-block; padding: 12px 24px; background-color: #C2255C; 
                  color: white; text-decoration: none; border-radius: 8px; margin: 20px 0; font-weight: 600;">
          Reset Password
        </a>
        <p>Or copy and paste this link:</p>
        <p style="color: #666; word-break: break-all;">${resetLink}</p>
        <p style="color: #999; font-size: 12px; margin-top: 30px;">
          This link will expire in 1 hour. If you didn't request this, please ignore this email.
        </p>
      </div>
    `,
  });
}

module.exports = {
  sendEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
};
