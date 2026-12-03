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

// The welcome email sent when an admin adds someone.
export function welcomeEmail(person, origin) {
  return {
    subject: 'Welcome to Umpire Education',
    text: `Hi ${person.first_name},

You've been added to Umpire Education, the online training and accreditation portal for Australian baseball umpires.

To sign in, go to ${origin} and enter this email address. We'll email you a 6-digit code: there's no password to remember.

New to umpiring? Start with the Community modules under Learn. They take about 20 to 35 minutes each. When they're done, the Community online check unlocks, and if you pass you'll get your certificate straight away.

Already accredited? You'll find training sessions under Training, and your accreditation and training hours under My record.

Something not right, or a question? Reply to this email.

How we look after your details: ${origin}/#/privacy`,
  };
}

// Several emails at once through Resend's batch endpoint (up to 100 per call, one request).
// messages: [{ to, subject, text }]. Returns how many were handed to the mail service.
export async function sendBatch(env, messages) {
  const list = messages.filter((m) => m && m.to);
  if (!list.length) return 0;
  if (env.DEV_MODE === '1') {
    for (const m of list) { console.log(`[dev] email to ${m.to}: ${m.subject}`); (env.OUTBOX ||= []).push({ to: m.to, subject: m.subject, text: m.text }); }
    return list.length;
  }
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  let sent = 0;
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(chunk.map((m) => ({ from: env.MAIL_FROM, to: [m.to], subject: m.subject, text: m.text }))),
    });
    if (!res.ok) throw new Error(`Email send failed after ${sent}: ${res.status}`);
    sent += chunk.length;
  }
  return sent;
}
