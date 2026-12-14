# Icom Orlando

Página de aluguel de carros reproduzida a pedido do usuário, com autorização informada do proprietário da referência. Versão validada localmente e preparada para publicação no EasyPanel.

## Abrir localmente

Com Node.js 22 ou superior instalado, execute dentro desta pasta. Em um clone novo, extraia primeiro as mídias:

```powershell
tar -xzf site-media.tar.gz -C public
node server.mjs
```

Abra http://localhost:4173. A página de avaliações está em /avaliacoes/.
Não há dependências a instalar nem etapa de build.

## Contatos e identidade

- Marca: Icom Orlando.
- Domínio planejado: https://icomorlando.com.
- WhatsApp: +1 (754) 349-3532.
- Instagram: https://www.instagram.com/icomorlando/.
- Azul principal: #0744AD; ciano: #00B9E9.
- Logo com fundo branco editado a partir da imagem fornecida, usando a ferramenta integrada de imagem. Instrução aplicada: preservar o desenho e a escrita; trocar o fundo azul por branco e as letras brancas pelo azul original.

## Funcionamento

Como na referência, o formulário valida datas e horários e abre uma mensagem no WhatsApp. Não confirma reserva, não cobra e não armazena os dados no banco. O visitante conclui o envio no WhatsApp.
Fotos e fontes são locais e estão versionadas no pacote `site-media.tar.gz`, extraído automaticamente pelo Dockerfile. As avaliações e seus nomes/textos originais foram preservados e identificados como avaliações da operação parceira na Turo. Rastreamento do proprietário do site de referência foi retirado.

## Publicação posterior à validação

A pasta foi preparada para entrar em `icom-orlando/` no repositório `icomkids/icomkids-icon-kids-programa-`, preservando os outros projetos.

No EasyPanel, definir `PORT=3000` em Environment e usar o serviço `icom/icom-orlando`, a pasta `/icom-orlando` como contexto de build e `Dockerfile`, porta interna 3000. Healthcheck: `/healthz`. O servidor configurado no EasyPanel é `72.62.140.186`. O DNS é administrado na Hostinger. Configurar `icomorlando.com` e `www.icomorlando.com` para esse serviço e habilitar HTTPS após conferir o apontamento DNS.

O projeto Supabase indicado no repositório é `swsfwthjxtqtkloexyjs`. A conexão disponível nesta sessão não tem permissão nele. A página estática funciona sem banco; eventual cadastro de leads depende de acesso e definição desse fluxo. Nenhuma tabela ou chave foi criada.

## Verificação

```powershell
node tests/site.test.mjs
```

Os testes cobrem a mensagem de WhatsApp, validação de datas e horários, arquivos referenciados, contatos e servidor HTTP. A imagem Docker precisa ser construída no ambiente de publicação, pois Docker não está disponível nesta máquina.

## Estado da publicação

Publicado em https://icomorlando.com e https://www.icomorlando.com, com HTTPS verificado. Registro A `@`: `72.62.140.186`, TTL 300; CNAME `www`: `icomorlando.com`. Domínio principal no EasyPanel: `icomorlando.com`. A página principal, avaliações, imagens e endpoint `/healthz` responderam HTTP 200.
