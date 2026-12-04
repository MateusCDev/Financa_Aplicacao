export function guidePageMarkup({ icon, action, hint }) {
  return '<div class="guide-layout">' +
    '<article class="panel guide-hero">' +
      '<div class="panel-head"><div><h2>Bem-vindo ao Casa em Dia</h2>' +
      hint('Um guia completo para organizar os gastos da família em um só lugar, sincronizado entre computador e celular.') +
      '</div><div class="actions">' +
        action('go-imports', 'Ir para Importações', 'bank', 'primary') +
        action('map-accounts', 'Contas por familiar', 'users') +
      '</div></div>' +
      '<div class="guide-steps">' +
        '<div class="guide-step"><span class="step-num">1</span><div><h3>Conecte sua conta Google</h3><p>Em <strong>Dispositivos e backup</strong>, entre com seu e-mail autorizado para ativar a sincronização automática no Cloud Firestore entre PC e celular.</p></div></div>' +
        '<div class="guide-step"><span class="step-num">2</span><div><h3>Cadastre os familiares</h3><p>Use <strong>Familiares</strong> para adicionar quem faz compras nos seus cartões e contas. Tudo continua protegido no seu único acesso.</p></div></div>' +
        '<div class="guide-step"><span class="step-num">3</span><div><h3>Traga seus lançamentos</h3><p>Em <strong>Importações</strong>, você pode importar a planilha <code>Controle_De_Gastos</code>, extratos de cartão (.xlsx/.csv) ou buscar direto dos bancos pelo <strong>Open Finance (Pluggy)</strong>.</p></div></div>' +
        '<div class="guide-step"><span class="step-num">4</span><div><h3>Ajuste as contas por familiar</h3><p>Clique em <strong>Contas por familiar</strong> para vincular cada cartão ou conta ao responsável certo — o app usa sua planilha para sugerir os donos e mantém a regra nas próximas importações.</p></div></div>' +
      '</div>' +
    '</article>' +

    '<div class="feature-grid">' +
      '<article class="panel guide-card"><div class="panel-head"><span class="card-ico">' + icon('grid') + '</span><h2>Visão geral</h2></div>' +
        '<ul class="guide-list">' +
          '<li><strong>Navegação rápida por mês:</strong> alterne entre meses com um clique ou veja <em>Todos os períodos</em>.</li>' +
          '<li><strong>Cards de resumo:</strong> Receitas, Despesas (já descontando estornos e cashback) e Saldo realizado.</li>' +
          '<li><strong>Resumo por familiar:</strong> mostra quanto cada pessoa gastou no período e em quais contas/cartões.</li>' +
          '<li><strong>Resumo separado por mês:</strong> tabela mensal no estilo da sua planilha com o total geral e o total de cada familiar — clique em qualquer mês para abrir os detalhes.</li>' +
          '<li><strong>Evolução e categorias:</strong> gráfico dos últimos 6 meses e ranking das 5 maiores categorias de gasto.</li>' +
        '</ul>' +
      '</article>' +

      '<article class="panel guide-card"><div class="panel-head"><span class="card-ico">' + icon('list') + '</span><h2>Lançamentos</h2></div>' +
        '<ul class="guide-list">' +
          '<li><strong>Separação por mês:</strong> ative ou desative o agrupamento mensal para enxergar cada mês com seu subtotal de receitas, despesas, saldo e divisão por familiar.</li>' +
          '<li><strong>Filtros combinados:</strong> filtre por Período, Pessoa, Cartão/Conta, Status (Realizado ou Previsto) e busca livre por texto.</li>' +
          '<li><strong>Atribuir familiar em lote:</strong> se um cartão é compartilhado entre familiares, filtre o mês ou busque a compra e clique em <em>Atribuir familiar aos filtrados</em> para ajustar tudo de uma vez.</li>' +
          '<li><strong>Parcelas e contas fixas:</strong> em <em>Novo lançamento</em>, escolha <em>Parcelar o valor total</em> ou <em>Repetir mensalmente</em> (até 60 meses). Lançamentos futuros ficam marcados como <strong>Previsto</strong> e não distorcem o saldo já realizado.</li>' +
        '</ul>' +
      '</article>' +

      '<article class="panel guide-card"><div class="panel-head"><span class="card-ico">' + icon('target') + '</span><h2>Orçamentos</h2></div>' +
        '<ul class="guide-list">' +
          '<li>Defina um teto mensal por categoria (ex.: Alimentação, Moradia, Lazer).</li>' +
          '<li>A barra de progresso acompanha automaticamente os gastos realizados naquele mês e muda para vermelho quando o limite é ultrapassado.</li>' +
          '<li>Você pode consultar ou editar limites de qualquer mês pelo seletor no topo da tela.</li>' +
        '</ul>' +
      '</article>' +

      '<article class="panel guide-card"><div class="panel-head"><span class="card-ico">' + icon('bank') + '</span><h2>Importações e Open Finance</h2></div>' +
        '<ul class="guide-list">' +
          '<li><strong>Planilha Excel:</strong> reconhece automaticamente a estrutura da <code>Controle_De_Gastos</code> (abas Cartões e Dinheiro/Débito) e também aceita qualquer planilha com colunas Data, Descrição e Valor.</li>' +
          '<li><strong>Extrato de cartão e Conciliação:</strong> ao importar um extrato detalhado do cartão, use <strong>Conciliar fatura</strong> para substituir o total fechado da planilha pelas compras individuais sem contar o mesmo valor duas vezes.</li>' +
          '<li><strong>Open Finance (Meu Pluggy):</strong> gratuito para uso pessoal (até 5 bancos). Você pode conectar pelo widget ou colando o <strong>Item ID</strong> da página Demo da Pluggy em <em>Vincular conta</em>.</li>' +
          '<li><strong>Suas edições são preservadas:</strong> quando você muda o familiar, a categoria ou a descrição de um lançamento vindo do banco, futuras importações da Pluggy mantêm suas escolhas intactas.</li>' +
        '</ul>' +
      '</article>' +
    '</div>' +

    '<article class="panel guide-card">' +
      '<div class="panel-head"><span class="card-ico">' + icon('cloud') + '</span><h2>Sincronização, Segurança e Perguntas frequentes</h2></div>' +
      '<div class="faq-list">' +
        '<details open><summary>Como funciona a divisão de cartões por familiar?</summary><p class="hint">Cada conta ou cartão importado pode ser associado a um familiar padrão em <strong>Contas por familiar</strong> (você pode escolher aplicar em todos os meses ou só no mês atual). Se um mesmo cartão for usado por duas pessoas, basta abrir <strong>Lançamentos</strong>, editar a compra individual ou usar o filtro + <strong>Atribuir familiar aos filtrados</strong>.</p></details>' +
        '<details><summary>O pagamento da fatura do cartão entra como despesa em dobro?</summary><p class="hint">Não. O Casa em Dia identifica pagamentos de fatura do cartão e os classifica automaticamente como <strong>Transferência</strong>, que fica fora do total de despesas para evitar contagem duplicada com as compras do cartão.</p></details>' +
        '<details><summary>Qual a diferença entre Realizado e Previsto?</summary><p class="hint"><strong>Realizado</strong> entra nos totais principais de Receitas, Despesas e Saldo. <strong>Previsto</strong> aparece no bloco <em>Planejamento</em> da Visão geral, ideal para parcelas futuras e contas fixas que ainda vão vencer.</p></details>' +
        '<details><summary>Meus dados ficam sincronizados entre celular e computador?</summary><p class="hint">Sim. Ao entrar com sua conta Google autorizada em <strong>Dispositivos e backup</strong>, todos os lançamentos, familiares, orçamentos e conexões bancárias sincronizam automaticamente no Cloud Firestore. Além disso, você pode baixar um <strong>backup criptografado com senha</strong> quando quiser.</p></details>' +
        '<details><summary>Como instalar no celular como aplicativo?</summary><p class="hint">No <strong>Android (Chrome)</strong>, toque no menu e em <em>Instalar aplicativo</em>. No <strong>iPhone (Safari)</strong>, toque em <em>Compartilhar</em> e depois em <em>Adicionar à Tela de Início</em>. No <strong>PC</strong>, clique no ícone de instalar na barra de endereços.</p></details>' +
      '</div>' +
    '</article>' +
  '</div>'
}
