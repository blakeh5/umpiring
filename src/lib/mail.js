// Sends sign-in codes. Uses Resend's HTTP API (free tier) when RESEND_API_KEY is set.
// With DEV_MODE = "1" nothing is sent: the code is logged and returned to the caller for local testing.

export async function sendSignInCode(env, to, firstName, code) {
  if (env.DEV_MODE === '1') {
    console.log(`[dev] sign-in code for ${to}: ${code}`);
    return { dev: true };
  }
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  const text =
    `Hi ${firstName},\n\nYour sign-in code for Umpire Education is ${code}.\n` +
    `It works once and expires in 10 minutes.\n\n` +
    `If you didn't ask for this, you can ignore this email.`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject: `${code} is your Umpire Education sign-in code`,
      text,
    }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status}`);
  return { dev: false };
}

// Any other email (certificates, problem reports). DEV_MODE logs instead of sending.
export async function sendEmail(env, to, subject, text) {
  if (!to) return { skipped: true };
  if (env.DEV_MODE === '1') {
    console.log(`[dev] email to ${to}: ${subject}`);
    (env.OUTBOX ||= []).push({ to, subject, text });
    return { dev: true };
  }
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status}`);
  return { dev: false };
}
