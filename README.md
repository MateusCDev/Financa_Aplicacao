# Casa em Dia

Aplicativo instalável de finanças familiares em português do Brasil. Ele reúne receitas, gastos, orçamentos por categoria e filtros por mês e pessoa.

## Usar no celular e no PC

Abra o endereço da publicação em um navegador. No Android, use **Instalar aplicativo** no menu do Chrome. No iPhone, use **Compartilhar → Adicionar à Tela de Início** no Safari.

Use **Dispositivos e backup → Ativar sincronização** em cada aparelho com a mesma conta. A sincronização depende da publicação privada com o armazenamento R2 configurado. Use **Baixar backup protegido** para transferir os dados. A senha do arquivo é necessária para restaurá-lo. A restauração também lê backups JSON das versões anteriores.

## Registrar valores

Use **Novo lançamento** para preencher um salário, uma compra no cartão, uma conta fixa ou uma reserva. Escolha a pessoa, a conta e a forma de pagamento. Ao parcelar, informe o valor total. Para recorrências, informe o valor mensal. Lançamentos futuros das séries são previstos e aparecem no planejamento até você marcá-los como realizados.

## Importar Excel

Em **Importações → Selecionar arquivo**, escolha a planilha Controle_De_Gastos. **Baixar Excel profissional** cria uma cópia com painel financeiro e mantém as abas de origem. **Importar lançamentos** adiciona ao aplicativo os totais de cartão por pessoa e os gastos de dinheiro e débito. O ano dos totais de cartão é opcional.

Outros arquivos XLSX ou CSV podem usar as colunas Data, Descrição e Valor. Tipo, Pessoa, Categoria e Conta são opcionais. Em arquivos sem a coluna Tipo, informe despesas como números negativos.

## Executar localmente

Requer Node.js 22 ou mais recente.

```sh
npm ci
npm run dev:local
```

Abra http://127.0.0.1:4173. Essa versão guarda os dados no navegador e aceita importação, exportação e lançamentos manuais. A sincronização na nuvem e a leitura bancária usam os serviços privados configurados na publicação.

```sh
npm run build
```

A compilação gera o Worker Cloudflare em `dist/server/index.js`. O servidor de produção usa a identidade injetada pelo Sites e a vinculação R2 `BUCKET`. GitHub Pages hospeda apenas conteúdo estático. Para usar sincronização e Open Finance, publique o Worker em um ambiente com autenticação e armazenamento.

## Usar o código fora do ChatGPT Sites

`npm run build:pages` gera a versão estática em `docs/`. Use essa pasta no GitHub Pages. Ela inclui lançamentos, orçamentos, importação do Excel e backups protegidos. Os dados ficam no navegador e podem ser transferidos pela opção **Restaurar backup**.

### Conferir compras e faturas do cartão

1. Importe a planilha em **Importações → Planilha Excel**. A aba **Cartões** do modelo `Controle_De_Gastos` é lida como totais mensais por cartão e pessoa.
2. Em **Extrato de cartão → Importar extrato**, selecione um Excel ou CSV com **Data**, **Descrição** e **Valor**. Identifique o cartão, a pessoa e o sinal usado nas compras. A coluna **Tipo** pode indicar `despesa`, `estorno` ou `transferência`. Em versões com Open Finance, você também pode buscar as compras do cartão pela Pluggy.
3. Em **Conciliar fatura**, selecione o resumo, o cartão no extrato e as datas do ciclo. Quando o total líquido de estornos bater, confirme **Contar apenas as compras**. O resumo permanece no histórico e a conciliação pode ser desfeita.

Ao importar compras detalhadas de outra fonte, o app guarda uma única cópia quando encontra uma correspondência única de data, valor, tipo, descrição, conta e pessoa. Compras com diferenças ou múltiplas correspondências continuam como lançamentos separados.

### Prévia no Google AI Studio

No Google AI Studio, importe o repositório do GitHub e use `npm run dev` para iniciar a prévia. O servidor escuta em `0.0.0.0` e usa `PORT`, com `3000` como padrão. A prévia aceita lançamentos manuais, importação e backups no navegador.

### Publicar uma versão privada no Google AI Studio

1. No projeto do AI Studio, puxe a branch `master` pela integração com GitHub. Ative Firebase Authentication com o provedor **Google** e crie o banco Cloud Firestore `(default)` em um projeto dedicado ao Casa em Dia. Se o AI Studio oferecer o cartão **Enable Firebase**, confira o projeto e a região antes de confirmar.
2. No Firebase Console, registre um app web em **Configurações do projeto → Seus apps** e copie `projectId`, `apiKey` e, opcionalmente, `appId`. Em **Firestore Database → Regras**, publique o conteúdo de `firestore.rules` no banco dedicado. O backend acessa o banco pela identidade de serviço. A regra bloqueia acessos diretos de clientes ao banco.
3. Em **Settings → Secrets** no Google AI Studio, configure `CASA_GOOGLE_PROJECT_ID`, `CASA_GOOGLE_API_KEY`, `CASA_GOOGLE_OWNER_EMAIL` e, se desejar, `CASA_GOOGLE_APP_ID`. Use o e-mail principal da sua conta Google em `CASA_GOOGLE_OWNER_EMAIL`. Ative `CASA_GOOGLE_DEPLOYMENT=true`. O comando `npm start` exige essa configuração de produção. A conta de serviço do Cloud Run precisa de `roles/datastore.user` no projeto Firebase. Use a identidade de serviço do Cloud Run para acessar o Firestore.
4. Publique pelo AI Studio. Abra a URL do app em uma aba normal e inclua seu domínio em **Firebase Authentication → Settings → Authorized domains**. No provedor Google, confira o e-mail de suporte. Teste a entrada com a conta autorizada e com outra conta. Crie um lançamento fictício e verifique se aparece em outro aparelho após a sincronização.
5. Em **Dispositivos e backup → Restaurar backup**, importe seu arquivo protegido na URL publicada. Digite a senha original no app. As conexões bancárias podem ser configuradas depois nos segredos do servidor e autorizadas no ambiente publicado.

O endereço publicado pode ser aberto em qualquer navegador. O acesso aos lançamentos e às APIs exige a conta Google autorizada. Os familiares são nomes usados no controle das compras. Em **Lançamentos → Familiares**, adicione ou edite esses nomes e use os campos **Pessoa** e **Conta ou cartão** nas compras.

Guias oficiais do [Firebase para AI Studio](https://firebase.google.com/docs/ai-assistance/ai-studio-integration) e da [publicação pelo AI Studio](https://aistudio.google.com/docs/aistudio-deploying).

## Ativar o Open Finance

1. Nas configurações da publicação privada, cadastre `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` como segredos de execução do servidor. Use as credenciais do seu aplicativo no painel da Pluggy.
2. No Casa em Dia, abra **Importações → Open Finance → Vincular conta** e conclua a autorização na janela da Pluggy. Para bancos já conectados no Meu Pluggy, selecione **MeuPluggy**.
3. Escolha um período e clique em **Buscar lançamentos**.

Se você já vinculou os bancos no Demo do painel da Pluggy, o segredo opcional `PLUGGY_ITEMS` permite reutilizar os IDs existentes. Ele recebe uma lista de objetos com `id` e `person`. Exemplo fictício: `[{"id":"00000000-0000-0000-0000-000000000000","person":"Casa"}]`.

A rota `POST /api/connect-token` usa a sessão do Site para emitir um token temporário. O servidor mantém o Client Secret e verifica se cada conexão foi criada para a conta que iniciou a autorização. A integração lê lançamentos de contas e cartões. [Guia do Meu Pluggy](https://docs.pluggy.ai/pt/docs/guides/meu-pluggy-personal-use)

## Webhook da Pluggy

A rota `POST /api/webhooks/pluggy` aceita `item/created`, `item/updated` e `item/error`. Ela verifica a assinatura do corpo original e a validade do horário da entrega. Registra a notificação, identifica entregas repetidas e deixa a consulta de lançamentos para o fluxo de importação. O painel de Open Finance exibe a última notificação recebida para as conexões vinculadas.

Gere um signing secret em **Applications → Configure → Webhooks** na Pluggy e salve-o no servidor como `PLUGGY_WEBHOOK_SECRET`. Configure na Pluggy uma URL HTTPS de entrada que aceite o POST assinado. Com o acesso do Site restrito à conta do proprietário, o encaminhamento externo exige um serviço de entrada autorizado ou outra hospedagem que exponha apenas a rota assinada. Use um destino específico para o webhook e mantenha a página de finanças autenticada. [Assinatura de webhooks da Pluggy](https://docs.pluggy.ai/en/docs/developer-tools/webhook-security)

O código-fonte usa dados fictícios no modo de exemplo. Guarde planilhas, backups e segredos fora do repositório.
