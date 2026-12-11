// =========================================================================
// RELATÓRIO POR REGIÃO (Atingidos, Pendentes e Pontos de Atenção)
// Compartilhado pela Lista de Polos e pela Consulta. Depende do polos-base.js.
// =========================================================================
function escaparHtml(texto) {
    return String(texto || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function obterDadosPolo(nomePolo) {
    const chave = sanitizarChavePolo(nomePolo);
    return cachePolosFirebase[chave] || JSON.parse(localStorage.getItem(`polo_data_${nomePolo}`) || 'null');
}

// Palavras/expressões (sem acento, minúsculas) que indicam um problema nos comentários
const TERMOS_DE_ATENCAO = [
    'reforma', 'falta', 'faltando', 'faltam', 'ausencia', 'ausente', 'nao possui', 'nao tem', 'nao ha',
    'nao existe', 'nao funciona', 'inexistente', 'quebrad', 'danificad', 'estragad', 'defeito', 'precisa',
    'necessita', 'necessario', 'inadequad', 'insuficiente', 'precari', 'improvis', 'problema', 'irregular',
    'pendente', 'pendencia', 'ruim', 'infiltra', 'goteira', 'mofo', 'umidade', 'sujo', 'sujeira',
    'apertad', 'pequen', 'adequar', 'adequacao', 'manutencao', 'desativad', 'interditad', 'em obra',
    'aguardando', 'nao atende', 'nao esta', 'sem acessibilidade', 'sem '
];

// Expressões que contêm um termo acima mas indicam que está tudo certo
const TERMOS_POSITIVOS = ['sem problema', 'nenhum problema', 'sem pendencia', 'nenhuma pendencia', 'nao precisa', 'nao ha problema'];

function normalizarTexto(texto) {
    return String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Separa as anotações em frases e devolve só as que mencionam algum problema
function extrairObservacoesDeAtencao(dados, nomesAmbientes) {
    const fontes = [{ local: 'Geral', texto: dados.anotacoes }];
    Object.keys(nomesAmbientes).forEach(amb => {
        if (dados[amb]) fontes.push({ local: nomesAmbientes[amb], texto: dados[`note_${amb}`] });
    });

    const observacoes = [];
    fontes.forEach(({ local, texto }) => {
        if (!texto || !texto.trim()) return;

        String(texto)
            .split(/\n+|(?<=[.!?;])\s+/)
            .map(frase => frase.replace(/^[\s\-•*/]+|[\s/]+$/g, '').trim())
            .filter(frase => frase.length > 2)
            .forEach(frase => {
                const fraseNormalizada = ` ${normalizarTexto(frase)} `;
                if (TERMOS_POSITIVOS.some(t => fraseNormalizada.includes(t))) return;
                if (TERMOS_DE_ATENCAO.some(t => fraseNormalizada.includes(t))) {
                    observacoes.push({ local, texto: frase });
                }
            });
    });
    return observacoes;
}

// =========================================================================
// NOVO MARCO REGULATÓRIO DA EaD — Decreto nº 12.456/2025, art. 29
// Cada polo visitado é classificado pelos ambientes registrados na visita:
//   Em conformidade       -> tem os 4 itens obrigatórios e nenhum problema relatado
//   Necessária adequação  -> tem 2 ou 3 itens obrigatórios, ou tem os 4 mas com problema relatado
//   Sem infraestrutura mínima -> tem 1 ou nenhum dos itens obrigatórios
// Polos ainda não visitados ficam como "Não avaliados".
// =========================================================================
const NOMES_AMBIENTES_RELATORIO = {
    recepcao: 'Recepção',
    coordenacao: 'Sala de Coordenação',
    estudos: 'Sala de Estudos',
    informatica: 'Laboratório de Informática',
    especializado: 'Laboratório Especializado',
    outros: 'Outros'
};

// Itens que o art. 29 exige de todo polo. O laboratório especializado (inciso IV)
// só é obrigatório "quando aplicável" aos cursos, por isso fica fora da conta.
const AMBIENTES_OBRIGATORIOS_MARCO = [
    { chave: 'recepcao', inciso: 'inciso I' },
    { chave: 'coordenacao', inciso: 'inciso II' },
    { chave: 'estudos', inciso: 'inciso III' },
    { chave: 'informatica', inciso: 'inciso V' }
];

const STATUS_MARCO = {
    conforme: { nome: 'Em conformidade', classe: 'conf', icone: 'fa-circle-check' },
    adequacao: { nome: 'Necessária adequação', classe: 'adeq', icone: 'fa-screwdriver-wrench' },
    semInfra: { nome: 'Sem infraestrutura mínima', classe: 'sem', icone: 'fa-circle-xmark' },
    naoAvaliado: { nome: 'Não avaliados', classe: 'na', icone: 'fa-regular fa-clock' }
};

// Temas do decreto procurados nas observações de problema das visitas
const TEMAS_DE_ATENCAO = [
    { nome: 'Acessibilidade', base: 'art. 29, § 7º', termos: ['acessib', 'rampa', 'elevador', 'cadeirante', 'pcd', 'adaptad', 'escada'] },
    { nome: 'Internet e equipamentos', base: 'art. 29, V', termos: ['internet', 'wifi', 'wi-fi', 'conexao', 'rede', 'computador', 'maquina', 'equipamento', 'lent'] },
    { nome: 'Espaço e capacidade', base: 'art. 29, III', termos: ['apertad', 'pequen', 'capacidade', 'lotad', 'espaco', 'cadeira', 'mesa'] },
    { nome: 'Conservação do imóvel', base: 'art. 29, § 2º', termos: ['reforma', 'infiltra', 'goteira', 'mofo', 'umidade', 'quebrad', 'danificad', 'estragad', 'sujo', 'sujeira', 'manutencao', 'pintura', 'obra', 'interditad'] },
    { nome: 'Identificação da IES', base: 'art. 29, § 4º', termos: ['fachada', 'placa', 'identificacao'] },
    { nome: 'Compartilhamento do espaço', base: 'art. 29, § 5º', termos: ['compartilh', 'divid', 'outra instituicao', 'outra faculdade', 'escola'] }
];

// O decreto foi publicado em 20/05/2025 e dá 2 anos para a adequação (art. 41)
const PRAZO_ADEQUACAO_MARCO = new Date(2027, 4, 20);

// Procura o termo no começo de uma palavra (evita achar "rede" dentro de "parede")
function contemTermo(textoNormalizado, termo) {
    return new RegExp('(^|[^a-z])' + termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(textoNormalizado);
}

function classificarPoloMarco(dados) {
    const faltando = AMBIENTES_OBRIGATORIOS_MARCO.filter(a => !dados[a.chave]);
    const presentes = AMBIENTES_OBRIGATORIOS_MARCO.length - faltando.length;
    const observacoes = extrairObservacoesDeAtencao(dados, NOMES_AMBIENTES_RELATORIO);
    const temas = TEMAS_DE_ATENCAO.filter(tema =>
        observacoes.some(o => tema.termos.some(termo => contemTermo(normalizarTexto(o.texto), termo))));

    let status = 'conforme';
    if (presentes <= 1) status = 'semInfra';
    else if (faltando.length || observacoes.length) status = 'adequacao';

    return { status, faltando, presentes, observacoes, temas, semEspecializado: !dados.especializado };
}

// Tipos de relatório oferecidos na tela de escolha
const TIPOS_RELATORIO = {
    geral: {
        titulo: 'Relatório Geral',
        descricao: 'Todos os polos visitados, classificados pelo novo marco',
        icone: 'fa-solid fa-file-lines', classe: 'geral',
        status: ['conforme', 'adequacao', 'semInfra'],
        h1: 'Adequação dos Polos ao Novo Marco Regulatório da EaD', arquivo: 'geral'
    },
    conforme: {
        titulo: 'Em conformidade',
        descricao: 'Têm os 4 itens obrigatórios e nenhum problema relatado',
        icone: 'fa-solid fa-circle-check', classe: 'conf',
        status: ['conforme'],
        h1: 'Polos em Conformidade com o Novo Marco Regulatório', arquivo: 'em-conformidade'
    },
    adequacao: {
        titulo: 'Necessária adequação',
        descricao: 'Boa estrutura, mas faltam itens obrigatórios ou há problemas',
        icone: 'fa-solid fa-screwdriver-wrench', classe: 'adeq',
        status: ['adequacao'],
        h1: 'Polos que Precisam de Adequação ao Novo Marco Regulatório', arquivo: 'necessaria-adequacao'
    },
    semInfra: {
        titulo: 'Sem infraestrutura mínima',
        descricao: 'Têm 1 ou nenhum dos itens obrigatórios do art. 29',
        icone: 'fa-solid fa-circle-xmark', classe: 'sem',
        status: ['semInfra'],
        h1: 'Polos sem Infraestrutura Mínima', arquivo: 'sem-infraestrutura-minima'
    },
    pendente: {
        titulo: 'Polos pendentes',
        descricao: 'Polos que ainda não receberam visita',
        icone: 'fa-regular fa-clock', classe: 'pend',
        status: ['pendente'],
        h1: 'Polos Pendentes de Visita', arquivo: 'pendentes'
    }
};

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Classifica os polos da região escolhida (ou de todas). Sem visita = 'pendente'.
function avaliarPolosParaRelatorio(regiaoFiltro) {
    const filtroRegiaoAtivo = !!regiaoFiltro && regiaoFiltro !== 'TODAS' && !regiaoFiltro.includes('Todas');
    const polosBase = filtroRegiaoAtivo ? database.filter(p => p.Regiao === regiaoFiltro) : database;

    const avaliados = polosBase.map(polo => {
        if (!isPoloConcluido(polo.Nome)) return { polo, status: 'pendente' };
        const av = classificarPoloMarco(obterDadosPolo(polo.Nome) || {});
        return { polo, status: av.status, av };
    });
    return { filtroRegiaoAtivo, avaliados };
}

// Agrupa por região, na ordem Norte → Sul, com os polos em ordem alfabética
function agruparPorRegiao(lista) {
    const grupos = {};
    lista.forEach(item => {
        if (!grupos[item.polo.Regiao]) grupos[item.polo.Regiao] = [];
        grupos[item.polo.Regiao].push(item);
    });
    return Object.keys(grupos)
        .sort((a, b) => {
            const ia = ORDEM_REGIOES.indexOf(a), ib = ORDEM_REGIOES.indexOf(b);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
        })
        .map(regiao => ({
            regiao,
            itens: grupos[regiao].slice().sort((a, b) => a.polo.Nome.localeCompare(b.polo.Nome))
        }));
}

// =========================================================================
// TELA DE ESCOLHA DO RELATÓRIO (abre ao clicar em "Gerar Relatório")
// regiaoFiltro: 'TODAS' (ou vazio) usa todas as regiões; um nome usa só aquela região
// =========================================================================
function gerarRelatorioPorRegiao(regiaoFiltro = 'TODAS') {
    if (database.length === 0) {
        Swal.fire('Aguarde', 'Os polos ainda estão sendo carregados da planilha.', 'info');
        return;
    }

    const { filtroRegiaoAtivo, avaliados } = avaliarPolosParaRelatorio(regiaoFiltro);
    const contar = tipo => avaliados.filter(a => TIPOS_RELATORIO[tipo].status.includes(a.status)).length;

    const opcoes = Object.keys(TIPOS_RELATORIO).map(tipo => {
        const cfg = TIPOS_RELATORIO[tipo];
        const quantidade = contar(tipo);
        return `
            <button type="button" class="opcao-relatorio op-${cfg.classe}" data-tipo="${tipo}" ${quantidade ? '' : 'disabled'}>
                <span class="opcao-icone"><i class="${cfg.icone}"></i></span>
                <span class="opcao-texto">
                    <strong>${cfg.titulo}</strong>
                    <small>${cfg.descricao}</small>
                </span>
                <span class="opcao-qtd">${quantidade ? plural(quantidade, 'polo', 'polos') : 'Nenhum polo'}</span>
            </button>`;
    }).join('');

    fecharPreviaRelatorio();
    const overlay = document.createElement('div');
    overlay.id = 'relatorio-overlay';
    overlay.className = 'relatorio-overlay';
    overlay.innerHTML = `
        <div class="relatorio-modal escolha-relatorio" role="dialog" aria-modal="true" aria-labelledby="escolha-relatorio-titulo">
            <div class="relatorio-toolbar">
                <div class="relatorio-toolbar-titulo">
                    <div class="relatorio-toolbar-icone"><i class="fa-solid fa-file-lines"></i></div>
                    <div>
                        <strong id="escolha-relatorio-titulo">Gerar Relatório</strong>
                        <span>Escolha o tipo de relatório${filtroRegiaoAtivo ? ` · Região: ${escaparHtml(regiaoFiltro)}` : ' · Todas as regiões'}</span>
                    </div>
                </div>
                <div class="relatorio-toolbar-acoes">
                    <button type="button" class="btn-fechar-previa" title="Fechar (Esc)">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>
            <div class="escolha-lista">${opcoes}</div>
        </div>
    `;

    document.body.appendChild(overlay);
    document.body.classList.add('previa-aberta');

    overlay.querySelectorAll('.opcao-relatorio').forEach(botao => {
        botao.addEventListener('click', () => montarRelatorio(regiaoFiltro, botao.dataset.tipo));
    });
    overlay.querySelector('.btn-fechar-previa').addEventListener('click', fecharPreviaRelatorio);
    overlay.addEventListener('mousedown', (event) => {
        if (event.target === overlay) fecharPreviaRelatorio();
    });
}

// Monta o relatório escolhido e abre a prévia (com botão para voltar à escolha)
function montarRelatorio(regiaoFiltro, tipo) {
    const cfg = TIPOS_RELATORIO[tipo];
    const { filtroRegiaoAtivo, avaliados } = avaliarPolosParaRelatorio(regiaoFiltro);
    const gruposTodos = agruparPorRegiao(avaliados);

    const corpo = tipo === 'pendente'
        ? corpoRelatorioPendentes(gruposTodos)
        : corpoRelatorioMarco(gruposTodos, tipo);

    const hoje = new Date();
    const dataArquivo = hoje.toLocaleDateString('pt-BR').split('/').reverse().join('-');
    const regiaoArquivo = normalizarTexto(filtroRegiaoAtivo ? regiaoFiltro : 'todas as regioes').replace(/[^a-z0-9]+/g, '-');
    const nomeArquivo = `relatorio-polos-${cfg.arquivo}-${regiaoArquivo}-${dataArquivo}.pdf`;

    abrirPreviaRelatorio(`
        <div class="rel-topo">
            <div class="rel-topo-texto">
                <div class="rel-marca">Visita Virtual · Polos UniFECAF</div>
                <h1>${cfg.h1}</h1>
                <div class="rel-sub">Decreto nº 12.456/2025 · Emitido em ${hoje.toLocaleString('pt-BR')}${filtroRegiaoAtivo ? ` · Região: ${escaparHtml(regiaoFiltro)}` : ''}</div>
            </div>
            <img src="logo-unifecaf.png.png" alt="Logo UniFECAF" class="rel-logo">
        </div>
        ${corpo}
    `, nomeArquivo, () => gerarRelatorioPorRegiao(regiaoFiltro));
}

const listaPolosRelatorio = lista => lista.length
    ? `<ul class="lista-polos">${lista.map(p => `<li>${escaparHtml(p.Nome)} <span>(${escaparHtml(p.Estado)})</span></li>`).join('')}</ul>`
    : '<p class="vazio">Nenhum polo.</p>';

function cartaoPoloMarco({ polo, av }) {
    return `
        <div class="atencao marco-${STATUS_MARCO[av.status].classe}">
            <div class="comentario-titulo">
                ${escaparHtml(polo.Nome)} <span>(${escaparHtml(polo.Estado)})</span>
                <em class="tag-prioridade">${av.presentes} de ${AMBIENTES_OBRIGATORIOS_MARCO.length} itens obrigatórios</em>
            </div>
            ${av.faltando.length ? `
                <div class="atencao-bloco">
                    <strong>Itens obrigatórios ausentes (art. 29):</strong>
                    ${av.faltando.map(a => `<span class="chip-ausente">${NOMES_AMBIENTES_RELATORIO[a.chave]} <small>${a.inciso}</small></span>`).join('')}
                </div>` : ''}
            ${av.temas.length ? `
                <div class="atencao-bloco">
                    <strong>Pontos de atenção do marco:</strong>
                    ${av.temas.map(t => `<span class="chip-tema">${t.nome} <small>${t.base}</small></span>`).join('')}
                </div>` : ''}
            ${av.observacoes.length ? `
                <div class="atencao-bloco">
                    <strong>Problemas relatados na visita:</strong>
                    <ul>${av.observacoes.map(o => `<li><b>${escaparHtml(o.local)}:</b> ${escaparHtml(o.texto)}</li>`).join('')}</ul>
                </div>` : ''}
        </div>`;
}

function textoPrazoMarco() {
    const hoje = new Date();
    if (hoje >= PRAZO_ADEQUACAO_MARCO) {
        return '<b>Prazo de adequação encerrado:</b> o prazo de 2 anos do art. 41 terminou em maio de 2027. Polos fora do padrão estão expostos na regulação e supervisão do MEC.';
    }
    const meses = Math.max(0, Math.round((PRAZO_ADEQUACAO_MARCO - hoje) / (1000 * 60 * 60 * 24 * 30.44)));
    return `<b>Prazo de adequação:</b> o decreto dá 2 anos, a partir de 20/05/2025, para as instituições atenderem integralmente às novas regras (art. 41), ou seja, até <b>maio de 2027</b> — restam cerca de <b>${plural(meses, 'mês', 'meses')}</b>.`;
}

const QUADRO_CRITERIOS_MARCO = `
    <div class="criterios">
        <strong>Critérios da avaliação</strong>
        <p>O art. 29 do Decreto nº 12.456/2025 exige que todo polo EaD tenha, no mínimo: <b>recepção</b> (I), <b>sala de coordenação</b> (II), <b>salas para estudos individuais e coletivos</b> (III) e <b>equipamentos com acesso à internet</b> (V) — aqui representados pelo laboratório de informática. Laboratórios especializados (IV) só são exigidos quando o curso precisa.</p>
        <ul>
            <li><span class="ponto conf"></span><b>Em conformidade:</b> tem os 4 itens obrigatórios e a visita não relatou problemas.</li>
            <li><span class="ponto adeq"></span><b>Necessária adequação:</b> tem boa parte da estrutura (2 ou 3 itens), ou tem os 4 mas com problemas relatados na visita.</li>
            <li><span class="ponto sem"></span><b>Sem infraestrutura mínima:</b> tem 1 ou nenhum dos itens obrigatórios.</li>
        </ul>
        <p>Apenas os polos que já receberam visita entram nesta avaliação.</p>
    </div>`;

// Relatório Geral, Em conformidade, Necessária adequação e Sem infraestrutura mínima
function corpoRelatorioMarco(gruposTodos, tipo) {
    const cfg = TIPOS_RELATORIO[tipo];
    const ehGeral = tipo === 'geral';
    const totais = { visitados: 0, selecionados: 0, conforme: 0, adequacao: 0, semInfra: 0, semEspecializado: 0 };
    const faltasPorAmbiente = {};
    const polosPorTema = {};
    let htmlResumo = '';
    let htmlRegioes = '';

    gruposTodos.forEach(({ regiao, itens }) => {
        const visitados = itens.filter(i => i.status !== 'pendente');
        const selecionados = visitados.filter(i => cfg.status.includes(i.status));
        if (!selecionados.length) return;

        const porStatus = { conforme: [], adequacao: [], semInfra: [] };
        selecionados.forEach(item => {
            porStatus[item.status].push(item);
            item.av.faltando.forEach(a => { faltasPorAmbiente[a.chave] = (faltasPorAmbiente[a.chave] || 0) + 1; });
            item.av.temas.forEach(t => { polosPorTema[t.nome] = (polosPorTema[t.nome] || 0) + 1; });
            if (item.av.semEspecializado) totais.semEspecializado++;
        });

        // Os casos mais graves primeiro: menos itens obrigatórios, depois mais problemas relatados
        const porGravidade = (a, b) => (a.av.presentes - b.av.presentes)
            || (b.av.observacoes.length - a.av.observacoes.length)
            || a.polo.Nome.localeCompare(b.polo.Nome);
        porStatus.semInfra.sort(porGravidade);
        porStatus.adequacao.sort(porGravidade);

        totais.visitados += visitados.length;
        totais.selecionados += selecionados.length;
        Object.keys(porStatus).forEach(s => { totais[s] += porStatus[s].length; });

        const pct = n => Math.round((n / visitados.length) * 100);

        htmlResumo += ehGeral ? `
            <tr>
                <td>${escaparHtml(regiao)}</td>
                <td>${visitados.length}</td>
                <td class="num-conf">${porStatus.conforme.length}</td>
                <td class="num-adeq">${porStatus.adequacao.length}</td>
                <td class="num-sem">${porStatus.semInfra.length}</td>
            </tr>` : `
            <tr>
                <td>${escaparHtml(regiao)}</td>
                <td>${visitados.length}</td>
                <td class="num-${cfg.classe}">${selecionados.length}</td>
                <td>${pct(selecionados.length)}%</td>
            </tr>`;

        const estados = new Set(selecionados.map(i => i.polo.Estado)).size;
        const kpis = ehGeral ? `
                <div class="kpi conf"><span>${porStatus.conforme.length}</span>Em conformidade</div>
                <div class="kpi adeq"><span>${porStatus.adequacao.length}</span>Necessária adequação</div>
                <div class="kpi sem"><span>${porStatus.semInfra.length}</span>Sem infraestrutura mínima</div>
                <div class="kpi"><span>${visitados.length}</span>Polos visitados</div>` : `
                <div class="kpi ${cfg.classe}"><span>${selecionados.length}</span>${cfg.titulo}</div>
                <div class="kpi"><span>${visitados.length}</span>Polos visitados</div>
                <div class="kpi"><span>${pct(selecionados.length)}%</span>Dos visitados</div>
                <div class="kpi"><span>${estados}</span>${estados === 1 ? 'Estado' : 'Estados'}</div>`;

        // Cada região (a partir da segunda) começa em uma nova página do PDF
        if (htmlRegioes) htmlRegioes += '<div class="html2pdf__page-break"></div>';

        // Os cartões ficam soltos dentro da seção para o PDF poder dividir regiões grandes
        htmlRegioes += `
            <section class="regiao">
                <h2>${escaparHtml(regiao)}</h2>
                <div class="kpis">${kpis}</div>
                <div class="barra-marco">
                    <div class="conf" style="width: ${(porStatus.conforme.length / visitados.length) * 100}%"></div>
                    <div class="adeq" style="width: ${(porStatus.adequacao.length / visitados.length) * 100}%"></div>
                    <div class="sem" style="width: ${(porStatus.semInfra.length / visitados.length) * 100}%"></div>
                </div>

                ${cfg.status.includes('semInfra') ? `
                    <h3 class="sem"><i class="fa-solid ${STATUS_MARCO.semInfra.icone}"></i> Sem infraestrutura mínima (${porStatus.semInfra.length})</h3>
                    ${porStatus.semInfra.length ? porStatus.semInfra.map(cartaoPoloMarco).join('') : '<p class="vazio">Nenhum polo nesta situação.</p>'}` : ''}

                ${cfg.status.includes('adequacao') ? `
                    <h3 class="adeq"><i class="fa-solid ${STATUS_MARCO.adequacao.icone}"></i> Necessária adequação (${porStatus.adequacao.length})</h3>
                    ${porStatus.adequacao.length ? porStatus.adequacao.map(cartaoPoloMarco).join('') : '<p class="vazio">Nenhum polo nesta situação.</p>'}` : ''}

                ${cfg.status.includes('conforme') ? `
                    <h3 class="conf"><i class="fa-solid ${STATUS_MARCO.conforme.icone}"></i> Em conformidade (${porStatus.conforme.length})</h3>
                    ${listaPolosRelatorio(porStatus.conforme.map(p => p.polo))}` : ''}
            </section>`;
    });

    // ---------- Pontos de atenção ----------
    const pontos = [textoPrazoMarco()];

    if (totais.semInfra) {
        pontos.push(`<b>${plural(totais.semInfra, 'polo está', 'polos estão')} sem infraestrutura mínima.</b> São a prioridade: sem os itens básicos do art. 29, o polo não pode funcionar como polo EaD.`);
    }
    if (totais.adequacao) {
        pontos.push(`<b>${plural(totais.adequacao, 'polo precisa', 'polos precisam')} de adequação</b> por falta de itens obrigatórios ou por problemas relatados na visita.`);
    }
    if (tipo === 'conforme' && totais.conforme) {
        pontos.push(`<b>${plural(totais.conforme, 'polo atende', 'polos atendem')} aos itens mínimos do art. 29</b> segundo a visita. Mantenha a estrutura e confira também os itens que a visita não registra (abaixo).`);
    }

    const faltasOrdenadas = Object.keys(faltasPorAmbiente).sort((a, b) => faltasPorAmbiente[b] - faltasPorAmbiente[a]);
    if (faltasOrdenadas.length) {
        pontos.push(`<b>Itens obrigatórios que mais faltam:</b> ${faltasOrdenadas.map(chave => `${NOMES_AMBIENTES_RELATORIO[chave]} (${plural(faltasPorAmbiente[chave], 'polo', 'polos')})`).join(', ')}.`);
    }

    const temasOrdenados = TEMAS_DE_ATENCAO.filter(t => polosPorTema[t.nome]).sort((a, b) => polosPorTema[b.nome] - polosPorTema[a.nome]);
    if (temasOrdenados.length) {
        pontos.push(`<b>Problemas relatados nas visitas, por tema do decreto:</b> ${temasOrdenados.map(t => `${t.nome} — ${t.base} (${plural(polosPorTema[t.nome], 'polo', 'polos')})`).join('; ')}.`);
    }

    if (totais.semEspecializado) {
        pontos.push(`<b>Laboratório especializado:</b> ${plural(totais.semEspecializado, 'polo deste relatório não tem', 'polos deste relatório não têm')} laboratório especializado. Ele só é obrigatório quando o curso exige (art. 29, IV), por isso não entrou na classificação — confira os cursos ofertados em cada um.`);
    }

    pontos.push('<b>Itens do decreto que a visita não registra</b> e precisam ser confirmados nos polos: responsável designado e capacitado pela IES (§ 3º), identificação pública e clara da UniFECAF (§ 4º), proibição de dividir o polo com outra instituição (§ 5º), acessibilidade (§ 7º) e internet estável e de alta velocidade, compatível com o número de usuários (inciso V).');
    pontos.push('<b>Regras complementares do MEC:</b> o decreto deixa para ato do Ministro da Educação os detalhes de criação e funcionamento dos polos (art. 33). Esta classificação considera apenas os itens mínimos do art. 29; acompanhe as portarias para requisitos de área, equipamentos e capacidade.');

    const cabecalhoResumo = ehGeral
        ? '<th>Região</th><th>Polos visitados</th><th>Em conformidade</th><th>Necessária adequação</th><th>Sem infra mínima</th>'
        : `<th>Região</th><th>Polos visitados</th><th>${cfg.titulo}</th><th>% dos visitados</th>`;
    const rodapeResumo = ehGeral
        ? `<td>Total</td><td>${totais.visitados}</td><td class="num-conf">${totais.conforme}</td><td class="num-adeq">${totais.adequacao}</td><td class="num-sem">${totais.semInfra}</td>`
        : `<td>Total</td><td>${totais.visitados}</td><td class="num-${cfg.classe}">${totais.selecionados}</td><td>${totais.visitados ? Math.round((totais.selecionados / totais.visitados) * 100) : 0}%</td>`;

    return `
        ${QUADRO_CRITERIOS_MARCO}

        <h2>Resumo Geral</h2>
        <table>
            <thead><tr>${cabecalhoResumo}</tr></thead>
            <tbody>${htmlResumo || '<tr><td colspan="5" class="vazio">Nenhum polo nesta situação.</td></tr>'}</tbody>
            <tfoot><tr>${rodapeResumo}</tr></tfoot>
        </table>

        <h2>Pontos de Atenção</h2>
        <ul class="pontos-gerais">${pontos.map(p => `<li>${p}</li>`).join('')}</ul>

        <div class="html2pdf__page-break"></div>
        ${htmlRegioes}`;
}

// Relatório dos polos que ainda não receberam visita, por região e estado
function corpoRelatorioPendentes(gruposTodos) {
    let totalPolos = 0, totalPendentes = 0;
    let htmlResumo = '';
    let htmlRegioes = '';
    const pendentesPorRegiao = [];

    gruposTodos.forEach(({ regiao, itens }) => {
        const pendentes = itens.filter(i => i.status === 'pendente').map(i => i.polo);
        totalPolos += itens.length;
        totalPendentes += pendentes.length;

        const visitados = itens.length - pendentes.length;
        const cobertura = Math.round((visitados / itens.length) * 100);

        // A tabela mostra todas as regiões, para o total bater com as linhas
        htmlResumo += `
            <tr>
                <td>${escaparHtml(regiao)}</td>
                <td>${itens.length}</td>
                <td class="num-conf">${visitados}</td>
                <td class="num-pend">${pendentes.length}</td>
                <td>${cobertura}%</td>
            </tr>`;

        if (!pendentes.length) return;
        pendentesPorRegiao.push({ regiao, quantidade: pendentes.length });

        // Pendentes separados por estado
        const porEstado = {};
        pendentes.forEach(p => {
            if (!porEstado[p.Estado]) porEstado[p.Estado] = [];
            porEstado[p.Estado].push(p);
        });
        const blocosEstado = Object.keys(porEstado).sort((a, b) => a.localeCompare(b)).map(estado => `
            <div class="estado-pendentes">
                <strong>${escaparHtml(estado)} <span>(${porEstado[estado].length})</span></strong>
                <ul class="lista-polos duas-colunas">${porEstado[estado].map(p => `<li>${escaparHtml(p.Nome)}</li>`).join('')}</ul>
            </div>`).join('');

        if (htmlRegioes) htmlRegioes += '<div class="html2pdf__page-break"></div>';

        htmlRegioes += `
            <section class="regiao">
                <h2>${escaparHtml(regiao)}</h2>
                <div class="kpis">
                    <div class="kpi"><span>${itens.length}</span>Total de polos</div>
                    <div class="kpi conf"><span>${visitados}</span>Visitados</div>
                    <div class="kpi pend"><span>${pendentes.length}</span>Pendentes</div>
                    <div class="kpi"><span>${cobertura}%</span>Cobertura</div>
                </div>
                <div class="barra"><div style="width: ${cobertura}%"></div></div>
                <h3 class="pend"><i class="fa-regular fa-clock"></i> Polos pendentes de visita (${pendentes.length})</h3>
                ${blocosEstado}
            </section>`;
    });

    const totalVisitados = totalPolos - totalPendentes;
    const coberturaGeral = totalPolos ? Math.round((totalVisitados / totalPolos) * 100) : 0;
    const pontos = [];

    if (totalPendentes) {
        pontos.push(`<b>${plural(totalPendentes, 'polo ainda não recebeu', 'polos ainda não receberam')} visita</b> (${100 - coberturaGeral}% do total). Sem a visita, não é possível saber se ${totalPendentes === 1 ? 'ele atende' : 'eles atendem'} aos itens mínimos do art. 29 do Decreto nº 12.456/2025.`);
    }
    const maisPendentes = pendentesPorRegiao.slice().sort((a, b) => b.quantidade - a.quantidade)[0];
    if (maisPendentes && pendentesPorRegiao.length > 1) {
        pontos.push(`<b>Região com mais pendências:</b> ${escaparHtml(maisPendentes.regiao)}, com ${plural(maisPendentes.quantidade, 'polo', 'polos')} sem visita.`);
    }
    pontos.push(textoPrazoMarco() + ' Priorize as visitas para ter tempo de corrigir o que faltar.');

    return `
        <h2>Resumo Geral</h2>
        <table>
            <thead><tr><th>Região</th><th>Total de polos</th><th>Visitados</th><th>Pendentes</th><th>Cobertura</th></tr></thead>
            <tbody>${htmlResumo || '<tr><td colspan="5" class="vazio">Nenhum polo pendente.</td></tr>'}</tbody>
            <tfoot><tr><td>Total</td><td>${totalPolos}</td><td class="num-conf">${totalVisitados}</td><td class="num-pend">${totalPendentes}</td><td>${coberturaGeral}%</td></tr></tfoot>
        </table>

        <h2>Pontos de Atenção</h2>
        <ul class="pontos-gerais">${pontos.map(p => `<li>${p}</li>`).join('')}</ul>

        <div class="html2pdf__page-break"></div>
        ${htmlRegioes}`;
}

// Mostra o relatório em uma janela dentro do próprio sistema, com o botão de baixar PDF
// aoVoltar (opcional): mostra um botão de voltar que chama essa função
function abrirPreviaRelatorio(htmlConteudo, nomeArquivo, aoVoltar) {
    fecharPreviaRelatorio();

    const overlay = document.createElement('div');
    overlay.id = 'relatorio-overlay';
    overlay.className = 'relatorio-overlay';
    overlay.innerHTML = `
        <div class="relatorio-modal" role="dialog" aria-modal="true" aria-labelledby="relatorio-modal-titulo">
            <div class="relatorio-toolbar">
                <div class="relatorio-toolbar-titulo">
                    ${aoVoltar ? `
                        <button type="button" class="btn-voltar-escolha" title="Voltar para a escolha do relatório">
                            <i class="fa-solid fa-arrow-left"></i>
                        </button>` : ''}
                    <div class="relatorio-toolbar-icone"><i class="fa-solid fa-file-lines"></i></div>
                    <div>
                        <strong id="relatorio-modal-titulo">Prévia do Relatório</strong>
                        <span>Confira o conteúdo e baixe em PDF</span>
                    </div>
                </div>
                <div class="relatorio-toolbar-acoes">
                    <button type="button" class="btn-baixar-pdf">
                        <i class="fa-solid fa-file-arrow-down"></i> <span>Baixar PDF</span>
                    </button>
                    <button type="button" class="btn-fechar-previa" title="Fechar (Esc)">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>
            <div class="relatorio-scroll">
                <div class="relatorio-doc">${htmlConteudo}</div>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);
    document.body.classList.add('previa-aberta');

    const btnBaixar = overlay.querySelector('.btn-baixar-pdf');
    btnBaixar.addEventListener('click', () => baixarRelatorioPdf(overlay.querySelector('.relatorio-doc'), nomeArquivo, btnBaixar));
    overlay.querySelector('.btn-fechar-previa').addEventListener('click', fecharPreviaRelatorio);
    if (aoVoltar) overlay.querySelector('.btn-voltar-escolha').addEventListener('click', aoVoltar);
    // Clicar no fundo escuro, fora da janela, também fecha
    overlay.addEventListener('mousedown', (event) => {
        if (event.target === overlay) fecharPreviaRelatorio();
    });
}

// Retorna true se havia uma prévia aberta (usado pelo ESC)
function fecharPreviaRelatorio() {
    const overlay = document.getElementById('relatorio-overlay');
    if (!overlay) return false;
    overlay.remove();
    document.body.classList.remove('previa-aberta');
    return true;
}

// O navegador não consegue desenhar uma imagem muito alta (o relatório inteiro passa
// de 30 páginas) e devolve tudo em branco. Por isso o PDF é montado em blocos:
// o resumo, e depois cada região — dividida em partes se for grande.
const ALTURA_MAXIMA_BLOCO_PDF = 8000; // em px da tela; com scale 2 fica bem abaixo do limite

function montarBlocosDoPdf(documento) {
    const blocos = [];
    let atual = [];
    const fecharBloco = () => {
        if (atual.length) blocos.push(atual);
        atual = [];
    };

    const embrulharRegiao = partes => {
        const secao = document.createElement('section');
        secao.className = 'regiao';
        partes.forEach(parte => secao.appendChild(parte.cloneNode(true)));
        return secao;
    };

    Array.from(documento.children).forEach(filho => {
        if (filho.classList.contains('html2pdf__page-break')) return;

        if (!filho.matches('section.regiao')) {
            atual.push(filho.cloneNode(true));
            return;
        }

        fecharBloco();
        let partes = [];
        let alturaPartes = 0;
        Array.from(filho.children).forEach(parte => {
            const altura = parte.offsetHeight;
            if (partes.length && alturaPartes + altura > ALTURA_MAXIMA_BLOCO_PDF) {
                blocos.push([embrulharRegiao(partes)]);
                partes = [];
                alturaPartes = 0;
            }
            partes.push(parte);
            alturaPartes += altura;
        });
        if (partes.length) blocos.push([embrulharRegiao(partes)]);
    });
    fecharBloco();

    // Cada bloco recebe a mesma "folha" da prévia, para manter o visual
    return blocos.map(elementos => {
        const folha = document.createElement('div');
        folha.className = 'relatorio-doc gerando-pdf';
        elementos.forEach(el => folha.appendChild(el));
        return folha;
    });
}

// Gera o arquivo PDF a partir da prévia e baixa direto, sem passar pela impressora
async function baixarRelatorioPdf(elemento, nomeArquivo, botao) {
    if (typeof html2pdf === 'undefined') {
        Swal.fire('Não foi possível gerar o PDF', 'O gerador de PDF não carregou. Verifique a internet e recarregue a página.', 'error');
        return;
    }

    const conteudoBotao = botao.innerHTML;
    botao.disabled = true;
    botao.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>Gerando PDF...</span>';
    elemento.classList.add('gerando-pdf');

    try {
        const blocos = montarBlocosDoPdf(elemento);

        // Cada bloco vira uma imagem separada e começa em uma página nova do mesmo PDF
        let gerador = html2pdf().set({
            margin: [10, 0, 12, 0],
            filename: nomeArquivo,
            image: { type: 'jpeg', quality: 0.95 },
            html2canvas: { scale: 2, backgroundColor: '#ffffff' },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            pagebreak: { mode: ['css'], avoid: ['.atencao', '.kpis', 'tr', 'li', 'h2', 'h3'] }
        }).from(blocos[0]).toPdf();

        blocos.slice(1).forEach(bloco => {
            gerador = gerador.get('pdf').then(pdf => pdf.addPage())
                .from(bloco).toContainer().toCanvas().toPdf();
        });

        await gerador.save();
    } catch (erro) {
        console.error('Erro ao gerar o PDF do relatório:', erro);
        Swal.fire('Não foi possível gerar o PDF', 'Tente novamente em alguns instantes.', 'error');
    } finally {
        elemento.classList.remove('gerando-pdf');
        botao.disabled = false;
        botao.innerHTML = conteudoBotao;
    }
}
