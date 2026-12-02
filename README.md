# Casa em Dia

Aplicativo instalável de finanças familiares em português do Brasil. Ele reúne receitas, gastos, orçamentos por categoria e filtros por mês e pessoa.

## Usar no celular e no PC

Abra o endereço da publicação em um navegador. No Android, use **Instalar aplicativo** no menu do Chrome. No iPhone, use **Compartilhar → Adicionar à Tela de Início** no Safari.

Use **Dispositivos e backup → Ativar sincronização** em cada aparelho com a mesma conta. A sincronização depende da publicação privada com o armazenamento R2 configurado. Também é possível transferir os dados por backup JSON.

## Importar Excel

Em **Importações → Selecionar arquivo**, escolha a planilha Controle_De_Gastos. **Baixar Excel profissional** cria uma cópia com painel financeiro e mantém as abas de origem. **Importar lançamentos** adiciona ao aplicativo os totais de cartão por pessoa e os gastos de dinheiro e débito. O ano dos totais de cartão é opcional.

Outros arquivos XLSX ou CSV podem usar as colunas Data, Descrição e Valor. Tipo, Pessoa, Categoria e Conta são opcionais. Em arquivos sem a coluna Tipo, informe despesas como números negativos.

## Executar localmente

Requer Node.js 22 ou mais recente.

```sh
npm ci
npm run dev
```

Abra http://127.0.0.1:4173. Essa versão guarda os dados no navegador e aceita importação, exportação e lançamentos manuais. A sincronização na nuvem e a leitura bancária usam os serviços privados configurados na publicação.

```sh
npm run build
```

A compilação gera o Worker Cloudflare em `dist/server/index.js`. O servidor de produção usa a identidade injetada pelo Sites e a vinculação R2 `BUCKET`. GitHub Pages hospeda apenas conteúdo estático. Para usar sincronização e Open Finance, publique o Worker em um ambiente com autenticação e armazenamento.

## Ativar o Open Finance

1. No [Meu Pluggy](https://meu.pluggy.ai/), conecte a conta com a autorização do titular.
2. No painel da Pluggy, vincule a conta a um aplicativo e copie o ID da conexão.
3. Configure os segredos do servidor `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEMS`. O último recebe uma lista JSON de objetos com `id` e `person`. Exemplo fictício: `[{"id":"00000000-0000-0000-0000-000000000000","person":"Casa"}]`.
4. No aplicativo, acesse **Importações → Open Finance**, escolha um período e busque os lançamentos.

A integração faz consultas de leitura na API da Pluggy. Autorizações e renovações são feitas no provedor e nos bancos. Consulte o [guia oficial do Meu Pluggy](https://docs.pluggy.ai/en/docs/guides/meu-pluggy-personal-use).

O código-fonte usa dados fictícios no modo de exemplo. Guarde planilhas, backups e segredos fora do repositório.

## GitHub Pages

`npm run build:pages` gera a versão estática em `docs/`. Em **Settings → Pages → Build and deployment**, selecione **Deploy from a branch** e a pasta `/docs` da branch de publicação.

No GitHub Pages, os dados ficam no navegador. O painel, os orçamentos e a importação do Excel funcionam localmente. Use o backup JSON para transferir os dados entre aparelhos. A versão privada usa um servidor para sincronizar lançamentos e consultar a Pluggy.

O site contém apenas dados fictícios de demonstração. Mantenha planilhas, backups e credenciais fora das pastas da aplicação.
