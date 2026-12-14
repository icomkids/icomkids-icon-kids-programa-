export function recoveryMailer(env = process.env) {
  const ready = Boolean(env.RESEND_API_KEY && env.MAIL_FROM && env.RECOVERY_EMAIL);
  return {
    ready,
    async send(code) {
      if (!ready) throw new Error('MAIL_NOT_CONFIGURED');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.MAIL_FROM, to: [env.RECOVERY_EMAIL], subject: 'Icom Orlando — código de recuperação', text: `Seu código de recuperação de senha é ${code}.\n\nEle expira em 10 minutos e só pode ser usado uma vez. Se você não solicitou, ignore este e-mail.` }),
      });
      if (!response.ok) throw new Error('MAIL_DELIVERY_FAILED');
      const body = await response.json();
      if (!body.id) throw new Error('MAIL_DELIVERY_FAILED');
    },
  };
}
