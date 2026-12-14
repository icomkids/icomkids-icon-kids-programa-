# Icom Orlando

Site de aluguel de carros com painel administrativo em `/admin`, publicado no EasyPanel no serviço `icom/icom-orlando`.

## Recursos

- Acesso somente por senha, com mostrar/ocultar senha.
- Primeiro acesso e recuperação por código enviado ao e-mail fixado no servidor.
- Edição, inclusão, ordem e publicação dos carros; fotos JPG, PNG e WebP até 5 MB.
- WhatsApp atualizado em todas as páginas e no formulário de consulta.
- Visualizações, visitantes estimados por navegador e cliques, em períodos de 7, 30 e 90 dias.

## Armazenamento

SQLite, fotos enviadas, sessões e métricas ficam em `DATA_DIR`. No EasyPanel, o volume `icom-orlando-data` está montado em `/app/data`. Esse volume deve ser mantido em atualizações, restaurações e recriações do serviço. Não publique seu conteúdo no GitHub. As mídias originais continuam em `site-media.tar.gz` e são extraídas pelo Dockerfile.

## Ambiente de produção

Configure no EasyPanel, sem colocar chaves no repositório:

```
PORT=3000
NODE_ENV=production
APP_ORIGIN=https://icomorlando.com
DATA_DIR=/app/data
RESEND_API_KEY=<chave limitada ao envio>
MAIL_FROM=<nome e endereço de um domínio verificado no Resend>
RECOVERY_EMAIL=<e-mail do proprietário>
```

O e-mail de destino não é recebido do navegador e não pode ser alterado pelo formulário público. Códigos expiram em 10 minutos, têm limite de tentativas e só podem ser utilizados uma vez. Redefinir a senha invalida as sessões anteriores. Senhas são derivadas com scrypt; cookies de sessão são HttpOnly, Secure em produção e SameSite=Lax. Alterações administrativas exigem sessão e proteção CSRF.

## Desenvolvimento

Use Node.js 22.13 ou superior. Não há dependências a instalar.

```powershell
tar -xzf site-media.tar.gz -C public
node server.mjs
```

O site abre em http://localhost:4173. Para ativar o administrador, configure o Resend no ambiente ou, apenas no ambiente de desenvolvimento, defina um `ADMIN_SETUP_TOKEN` aleatório de pelo menos 32 caracteres e abra `/admin#activate=<token>`. Ele expira em 24 horas e deixa de servir depois que a primeira senha é definida. Nunca publique esse token.

## Verificação

```powershell
node tests/site.test.mjs
node tests/admin.test.mjs
```

Os testes cobrem reservas por WhatsApp, autenticação, CSRF, recuperação e expiração dos códigos, invalidação de sessões, fotos, escape de HTML, persistência após reiniciar e contagem de métricas. E-mails dos testes são simulados; nenhum teste automatizado envia mensagens reais.

Métricas guardam identificadores aleatórios de navegador, sem nome, e-mail ou IP bruto. Eventos são retidos por 90 dias. Não incluem acessos ao painel e começam a contar com a publicação deste recurso.
