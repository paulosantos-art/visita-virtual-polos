// ==========================================
// 1. CONFIGURAÇÕES E BANCO DE DADOS EM MEMÓRIA
// ==========================================

// Mesma planilha da Lista de Polos (script.js), para os números baterem entre as telas
const SPREADSHEET_ID = '1km9rpUas9U3V4zqRqCp4AxxR_srUphtlckBuGRF7lqQ';
const SHEET_CSV_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/export?format=csv`;

// Banco de dados em memória local para permitir filtros sem re-fazer fetch
let DADOS_PLANILHA_ORIGINAL = [];
let COLUNAS_INDICES = { nome: -1, regiao: -1, estado: -1 };
let mapaLeafletInstancia = null; // Guarda referência do Leaflet para re-uso/destruição correta

// Planilha "Relatórios": cada visita registrada com a Data/Hora em que foi feita
const RELATORIOS_SHEET_ID = '1_8l39f0R50RvmeFiSqd3_lXwWaVN_YipF-JHZe-hVEc';
const RELATORIOS_CSV_URL = `https://docs.google.com/spreadsheets/d/${RELATORIOS_SHEET_ID}/export?format=csv&gid=0`;
let DATAS_VISITAS_POR_NOME = {};   // nome do polo normalizado -> data da primeira visita
let DATAS_VISITAS_POR_CODIGO = {}; // código [1234] do polo -> data da primeira visita
let relatoriosCarregados = false;

// Visitas registradas na Lista de Polos (Firebase, nó "polos"), atualizadas em tempo real
let VISITAS_POLOS = {};
let visitasCarregadas = false;

// Coordenadas geográficas dos estados para plotagem no mapa Leaflet
const coordenadasEstados = {
    'AC': [-9.02, -70.81], 'AL': [-9.57, -36.78], 'AP': [1.41, -51.77],
    'AM': [-3.41, -65.85], 'BA': [-12.57, -41.70], 'CE': [-5.49, -39.32],
    'DF': [-15.79, -47.88], 'ES': [-19.18, -40.30], 'GO': [-15.82, -49.83],
    'MA': [-4.96, -45.27], 'MT': [-12.68, -56.92], 'MS': [-20.44, -54.64],
    'MG': [-18.51, -44.55], 'PA': [-3.70, -52.33], 'PB': [-7.23, -36.78],
    'PR': [-25.25, -52.02], 'PE': [-8.81, -36.95], 'PI': [-7.71, -42.72],
    'RJ': [-22.90, -43.20], 'RN': [-5.79, -36.56], 'RS': [-30.03, -51.21],
    'RO': [-11.50, -63.58], 'RR': [2.73, -62.07], 'SC': [-27.24, -50.21],
    'SP': [-23.55, -46.63], 'SE': [-10.52, -37.38], 'TO': [-10.17, -48.29],
    'Estrangeiro': [-22.00, -25.00]
};


// ==========================================
// 2. DISPARADORES INICIAIS DA PÁGINA (DOM)
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    carregarDadosDashboard();
    carregarRelatoriosVisitas();
    carregarVisitas();
    configurarOuvintesFiltros();
    
    // Configura o botão de logout
    document.getElementById('btn-sair')?.addEventListener('click', () => {
        if (confirm("Deseja realmente sair do painel?")) {
            sairDoSistema();
        }
    });
});


// ==========================================
// 3. REQUISIÇÃO E PROCESSAMENTO INICIAL DOS DADOS
// ==========================================
async function carregarDadosDashboard() {
    try {
        const resposta = await fetch(SHEET_CSV_URL);
        if (!resposta.ok) throw new Error(`Erro na requisição: ${resposta.status}`);
        
        const texto = await resposta.text();
        DADOS_PLANILHA_ORIGINAL = csvParaArray(texto);
        
        if (DADOS_PLANILHA_ORIGINAL.length === 0) return;

        // Identifica dinamicamente a posição exata das colunas fixas solicitadas
        const cabecalho = DADOS_PLANILHA_ORIGINAL[0];
        for (let i = 0; i < cabecalho.length; i++) {
            const nomeColuna = cabecalho[i].replace(/^"|"$/g, '').trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            
            // Mesma regra da Lista de Polos: vale a primeira coluna que combinar
            if (COLUNAS_INDICES.nome === -1 && (nomeColuna.includes('nome') || nomeColuna.includes('polo') || nomeColuna.includes('cidade'))) {
                COLUNAS_INDICES.nome = i;
            }
            if (COLUNAS_INDICES.regiao === -1 && nomeColuna.includes('regia')) {
                COLUNAS_INDICES.regiao = i;
            }
            if (COLUNAS_INDICES.estado === -1 && nomeColuna.includes('estado')) {
                COLUNAS_INDICES.estado = i;
            }
        }
        if (COLUNAS_INDICES.nome === -1) COLUNAS_INDICES.nome = 0;
        if (COLUNAS_INDICES.regiao === -1) COLUNAS_INDICES.regiao = 1;
        if (COLUNAS_INDICES.estado === -1) COLUNAS_INDICES.estado = 2;

        // Mantém só as linhas que a Lista de Polos também considera (com nome preenchido)
        DADOS_PLANILHA_ORIGINAL = [DADOS_PLANILHA_ORIGINAL[0], ...DADOS_PLANILHA_ORIGINAL.slice(1).filter(linha =>
            linha.length >= 2 && (linha[COLUNAS_INDICES.nome] || '').trim() !== ''
        )];

        // Popula inteligentemente os seletores com base na carga inicial de dados
        atualizarFiltroRegioes();
        atualizarFiltroEstados();
        processarEFiltarDados();

    } catch (erro) {
        console.error('Erro ao processar dados do dashboard unificado:', erro);
    }
}

// Escuta o banco: quando alguém salva uma visita na Lista de Polos, o Dashboard atualiza sozinho
function carregarVisitas() {
    if (!window.database) {
        console.error('Firebase Realtime Database não inicializado: o Dashboard não consegue ler as visitas.');
        return;
    }
    window.database.ref('polos').on('value', snapshot => {
        VISITAS_POLOS = snapshot.val() || {};
        visitasCarregadas = true;
        if (DADOS_PLANILHA_ORIGINAL.length) processarEFiltarDados();
    }, erro => console.error('Erro ao ler as visitas do Firebase:', erro));
}

// Mesma chave usada pela Lista de Polos para salvar cada polo no Firebase
function chavePoloFirebase(nomePolo) {
    return String(nomePolo || '').trim().replace(/[.#$\[\]\/]/g, '_').trim();
}

// Mesma regra da Lista de Polos: visitado = tem anotação ou algum ambiente marcado
function dadosDaVisita(nomePolo) {
    const dados = VISITAS_POLOS[chavePoloFirebase(nomePolo)];
    if (!dados) return null;
    const temTexto = dados.anotacoes && String(dados.anotacoes).trim() !== '';
    const temAmbiente = dados.recepcao || dados.coordenacao || dados.estudos || dados.informatica || dados.especializado || dados.outros;
    return (temTexto || temAmbiente) ? dados : null;
}

// Data salva pelo sistema (usada só se o polo não estiver na planilha de Relatórios)
function dataDaVisita(dados) {
    const texto = dados.visitadoEm || dados.atualizadoEm;
    const data = texto ? new Date(texto) : null;
    return data && !isNaN(data) ? data : null;
}

// Nome do polo sem acento, em minúsculas e sem espaços duplicados (as duas planilhas variam nisso)
function normalizarNomePolo(nome) {
    return String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

function codigoDoPolo(nome) {
    const encontrado = String(nome || '').match(/\[(\d+)\]/);
    return encontrado ? encontrado[1] : '';
}

// "29/07/2026, 10:44:42" -> Date
function lerDataHoraBR(texto) {
    const p = String(texto || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (!p) return null;
    const data = new Date(+p[3], +p[2] - 1, +p[1], +(p[4] || 0), +(p[5] || 0), +(p[6] || 0));
    return isNaN(data) ? null : data;
}

// Lê a planilha de Relatórios e guarda a data da PRIMEIRA visita de cada polo
async function carregarRelatoriosVisitas() {
    try {
        const resposta = await fetch(RELATORIOS_CSV_URL);
        if (!resposta.ok) throw new Error(`Erro na requisição: ${resposta.status}`);
        const linhas = csvParaArray(await resposta.text());

        // O cabeçalho não fica na primeira linha (acima dele há um link), então procura a linha com "Data" e "Polo"
        const normalizar = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
        const indiceCabecalho = linhas.findIndex(l => l.some(c => normalizar(c).startsWith('data')) && l.some(c => normalizar(c) === 'polo'));
        if (indiceCabecalho === -1) throw new Error('Cabeçalho (Data/Hora e Polo) não encontrado na planilha de Relatórios.');

        const cabecalho = linhas[indiceCabecalho].map(normalizar);
        const idxData = cabecalho.findIndex(c => c.startsWith('data'));
        const idxPolo = cabecalho.findIndex(c => c === 'polo');

        const porNome = {}, porCodigo = {};
        const guardarMaisAntiga = (mapa, chave, data) => {
            if (chave && (!mapa[chave] || data < mapa[chave])) mapa[chave] = data;
        };

        linhas.slice(indiceCabecalho + 1).forEach(linha => {
            const nome = linha[idxPolo];
            const data = lerDataHoraBR(linha[idxData]);
            if (!nome || !nome.trim() || !data) return;
            guardarMaisAntiga(porNome, normalizarNomePolo(nome), data);
            guardarMaisAntiga(porCodigo, codigoDoPolo(nome), data);
        });

        DATAS_VISITAS_POR_NOME = porNome;
        DATAS_VISITAS_POR_CODIGO = porCodigo;
    } catch (erro) {
        console.error('Erro ao carregar a planilha de Relatórios (datas das visitas):', erro);
    } finally {
        relatoriosCarregados = true;
        if (DADOS_PLANILHA_ORIGINAL.length) processarEFiltarDados();
    }
}

// Visita do polo: data vem da planilha de Relatórios; se o polo só foi salvo no sistema, usa a data do sistema.
// Retorna null se o polo não foi visitado.
function infoVisita(nomePolo) {
    const dataPlanilha = DATAS_VISITAS_POR_NOME[normalizarNomePolo(nomePolo)]
        || DATAS_VISITAS_POR_CODIGO[codigoDoPolo(nomePolo)];
    if (dataPlanilha) return { data: dataPlanilha };

    const dadosSistema = dadosDaVisita(nomePolo);
    return dadosSistema ? { data: dataDaVisita(dadosSistema) } : null;
}

// ==========================================
// PERÍODO DO GRÁFICO DE REGIÕES
// ==========================================
const DIA_MS = 24 * 60 * 60 * 1000;

function intervaloDoPeriodo() {
    const periodo = document.getElementById('filtroPeriodo')?.value || 'todos';
    const agora = new Date();
    const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    let inicio = null, fim = null;

    switch (periodo) {
        case '7d': inicio = new Date(hoje.getTime() - 6 * DIA_MS); break;
        case '30d': inicio = new Date(hoje.getTime() - 29 * DIA_MS); break;
        case 'mes': inicio = new Date(agora.getFullYear(), agora.getMonth(), 1); break;
        case 'mes-anterior':
            inicio = new Date(agora.getFullYear(), agora.getMonth() - 1, 1);
            fim = new Date(agora.getFullYear(), agora.getMonth(), 1);
            break;
        case '3m': inicio = new Date(agora.getFullYear(), agora.getMonth() - 3, agora.getDate()); break;
        case 'ano': inicio = new Date(agora.getFullYear(), 0, 1); break;
        case 'personalizado': {
            // Os campos ficam no formato brasileiro dd/mm/aaaa
            const de = lerDataHoraBR(document.getElementById('periodoDe')?.value);
            const ate = lerDataHoraBR(document.getElementById('periodoAte')?.value);
            if (de) inicio = new Date(de.getFullYear(), de.getMonth(), de.getDate());
            if (ate) fim = new Date(ate.getFullYear(), ate.getMonth(), ate.getDate() + 1);
            break;
        }
    }
    return { ativo: !!(inicio || fim), inicio, fim }; // fim é exclusivo
}

function dentroDoPeriodo(data, intervalo) {
    if (!intervalo.ativo) return true;
    if (!data) return false; // sem data não dá para saber se foi no período
    return (!intervalo.inicio || data >= intervalo.inicio) && (!intervalo.fim || data < intervalo.fim);
}

function textoDoPeriodo(intervalo) {
    const select = document.getElementById('filtroPeriodo');
    if (!intervalo.ativo) return 'em todo o período';
    if (select && select.value !== 'personalizado') return `— ${select.options[select.selectedIndex].text.toLowerCase()}`;
    const fmt = d => d.toLocaleDateString('pt-BR');
    if (intervalo.inicio && intervalo.fim) return `de ${fmt(intervalo.inicio)} a ${fmt(new Date(intervalo.fim.getTime() - DIA_MS))}`;
    if (intervalo.inicio) return `a partir de ${fmt(intervalo.inicio)}`;
    return `até ${fmt(new Date(intervalo.fim.getTime() - DIA_MS))}`;
}


// ==========================================
// 4. CONFIGURAÇÃO DE EVENTOS DE COMPORTAMENTO (OUVINTES COORDENADOS)
// ==========================================
function configurarOuvintesFiltros() {
    // Quando alterar a Região
    document.getElementById('filtroRegiao')?.addEventListener('change', () => {
        atualizarFiltroEstados();
        processarEFiltarDados();
    });

    // Quando alterar o Estado
    document.getElementById('filtroEstado')?.addEventListener('change', () => {
        atualizarFiltroRegioes();
        processarEFiltarDados();
    });

    // Período do gráfico de regiões ("Personalizado" mostra os campos De / Até)
    document.getElementById('filtroPeriodo')?.addEventListener('change', event => {
        const personalizado = document.getElementById('periodoPersonalizado');
        if (personalizado) personalizado.hidden = event.target.value !== 'personalizado';
        processarEFiltarDados();
    });
    ['periodoDe', 'periodoAte'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', processarEFiltarDados);
    });

    configurarCalendariosPeriodo();
}

// Calendários do período personalizado: em português, com o visual do site (flatpickr).
// "De" não passa do "Até" e vice-versa; nenhuma data depois de hoje.
let calendarioDe = null;
let calendarioAte = null;

function configurarCalendariosPeriodo() {
    if (typeof flatpickr === 'undefined') return; // sem a biblioteca, dá para digitar dd/mm/aaaa
    const opcoes = {
        locale: (flatpickr.l10ns && flatpickr.l10ns.pt) ? 'pt' : 'default',
        dateFormat: 'd/m/Y',
        allowInput: true,
        disableMobile: true, // usa este calendário também no celular, em vez do nativo
        maxDate: 'today',
        monthSelectorType: 'static',
        position: 'below'
    };

    calendarioDe = flatpickr('#periodoDe', {
        ...opcoes,
        onChange: ([data]) => {
            if (calendarioAte) calendarioAte.set('minDate', data || null);
            processarEFiltarDados();
        }
    });
    calendarioAte = flatpickr('#periodoAte', {
        ...opcoes,
        onChange: ([data]) => {
            if (calendarioDe) calendarioDe.set('maxDate', data || 'today');
            processarEFiltarDados();
        }
    });
}

function calendarioAberto() {
    return [calendarioDe, calendarioAte].some(c => c && c.isOpen);
}


// ==========================================
// 5. FILTRAGEM INTELIGENTE DINÂMICA DO SELETOR DE REGIÕES
// ==========================================
function atualizarFiltroRegioes() {
    const filtroRegiao = document.getElementById('filtroRegiao');
    const filtroEstado = document.getElementById('filtroEstado');

    if (!filtroRegiao || !filtroEstado) return;

    const estadoSelecionado = filtroEstado.value;
    const regiaoAtual = filtroRegiao.value;

    let regioesDisponiveis = [];

    for (let i = 1; i < DADOS_PLANILHA_ORIGINAL.length; i++) {
        const linha = DADOS_PLANILHA_ORIGINAL[i];
        if (!linha || linha.length === 0 || (linha.length === 1 && linha[0] === "")) continue;

        const valorRegiao = COLUNAS_INDICES.regiao !== -1 ? linha[COLUNAS_INDICES.regiao] || "" : "";
        const valorEstado = COLUNAS_INDICES.estado !== -1 ? linha[COLUNAS_INDICES.estado] || "" : "";

        const estadoFormatadoUF = mapearNomeEstado(valorEstado);
        const regiaoFormatada = mapearNomeRegiao(valorRegiao);

        const atendeEstado = estadoSelecionado === "" || estadoFormatadoUF === estadoSelecionado;

        if (atendeEstado && regiaoFormatada && regiaoFormatada !== 'Outros') {
            regioesDisponiveis.push(regiaoFormatada);
        }
    }

    regioesDisponiveis = [...new Set(regioesDisponiveis)].sort();

    filtroRegiao.innerHTML = '<option value="">Todas as Regiões</option>';
    regioesDisponiveis.forEach(regiao => {
        const option = document.createElement('option');
        option.value = regiao;
        option.textContent = regiao;
        filtroRegiao.appendChild(option);
    });

    if (regioesDisponiveis.includes(regiaoAtual)) {
        filtroRegiao.value = regiaoAtual;
    }
}


// ==========================================
// 6. FILTRAGEM INTELIGENTE DINÂMICA DO SELETOR DE ESTADOS
// ==========================================
function atualizarFiltroEstados() {
    const filtroRegiao = document.getElementById('filtroRegiao');
    const filtroEstado = document.getElementById('filtroEstado');

    if (!filtroRegiao || !filtroEstado) return;

    const regiaoSelecionada = filtroRegiao.value;
    const estadoAtual = filtroEstado.value;

    let estadosDisponiveis = [];

    for (let i = 1; i < DADOS_PLANILHA_ORIGINAL.length; i++) {
        const linha = DADOS_PLANILHA_ORIGINAL[i];
        if (!linha || linha.length === 0 || (linha.length === 1 && linha[0] === "")) continue;

        const valorRegiao = COLUNAS_INDICES.regiao !== -1 ? linha[COLUNAS_INDICES.regiao] || "" : "";
        const valorEstado = COLUNAS_INDICES.estado !== -1 ? linha[COLUNAS_INDICES.estado] || "" : "";

        const estadoFormatadoUF = mapearNomeEstado(valorEstado);
        const regiaoFormatada = mapearNomeRegiao(valorRegiao);

        const atendeRegiao = regiaoSelecionada === "" || regiaoFormatada === regiaoSelecionada;

        if (atendeRegiao && estadoFormatadoUF && estadoFormatadoUF !== 'Outros') {
            estadosDisponiveis.push(estadoFormatadoUF);
        }
    }

    estadosDisponiveis = [...new Set(estadosDisponiveis)].sort();

    filtroEstado.innerHTML = '<option value="">Todos os Estados</option>';
    estadosDisponiveis.forEach(uf => {
        const option = document.createElement('option');
        option.value = uf;
        option.textContent = uf;
        filtroEstado.appendChild(option);
    });

    if (estadosDisponiveis.includes(estadoAtual)) {
        filtroEstado.value = estadoAtual;
    }
}


// ==========================================
// 10. CÁLCULO DAS VISITAS E RENDERIZAÇÃO DO MAPA, DO GRÁFICO E DA TABELA
// Os três mostram os mesmos polos: visitados, dentro da região, do estado e do período escolhidos
// ==========================================
function processarEFiltarDados() {
    const valorFiltroRegiao = document.getElementById('filtroRegiao')?.value || "";
    const valorFiltroEstado = document.getElementById('filtroEstado')?.value || "";
    const intervalo = intervaloDoPeriodo();

    const zerado = chaves => chaves.reduce((acc, chave) => { acc[chave] = 0; return acc; }, {});
    const nomesRegioes = ['Norte', 'Nordeste', 'Centro-Oeste', 'Sudeste', 'Sul', 'Estrangeiro'];

    const visitadosPorEstado = zerado(Object.keys(coordenadasEstados));
    const totalPorEstado = zerado(Object.keys(coordenadasEstados));
    const visitadosPorRegiao = zerado(nomesRegioes);
    const totalPorRegiao = zerado(nomesRegioes);
    const polosDaTabela = [];
    let totalPolos = 0, visitadosNoPeriodo = 0;

    for (let i = 1; i < DADOS_PLANILHA_ORIGINAL.length; i++) {
        const linha = DADOS_PLANILHA_ORIGINAL[i];
        if (!linha || linha.length === 0 || (linha.length === 1 && linha[0] === "")) continue;

        const valorNome = COLUNAS_INDICES.nome !== -1 ? linha[COLUNAS_INDICES.nome] || "" : "";
        const valorRegiao = COLUNAS_INDICES.regiao !== -1 ? linha[COLUNAS_INDICES.regiao] || "" : "";
        const valorEstado = COLUNAS_INDICES.estado !== -1 ? linha[COLUNAS_INDICES.estado] || "" : "";

        const estadoFormatado = mapearNomeEstado(valorEstado);
        const regiaoFormatada = mapearNomeRegiao(valorRegiao);

        const atendeRegiao = valorFiltroRegiao === "" || regiaoFormatada === valorFiltroRegiao;
        const atendeEstado = valorFiltroEstado === "" || estadoFormatado === valorFiltroEstado;
        if (!atendeRegiao || !atendeEstado) continue;

        totalPolos++;
        if (totalPorEstado[estadoFormatado] !== undefined) totalPorEstado[estadoFormatado]++;
        if (totalPorRegiao[regiaoFormatada] !== undefined) totalPorRegiao[regiaoFormatada]++;

        const visita = infoVisita(valorNome);
        if (!visita || !dentroDoPeriodo(visita.data, intervalo)) continue;

        visitadosNoPeriodo++;
        if (visitadosPorEstado[estadoFormatado] !== undefined) visitadosPorEstado[estadoFormatado]++;
        if (visitadosPorRegiao[regiaoFormatada] !== undefined) visitadosPorRegiao[regiaoFormatada]++;
        polosDaTabela.push({
            nome: valorNome.replace(/\s+/g, ' ').trim(),
            regiao: regiaoFormatada,
            estado: estadoFormatado,
            data: visita.data
        });
    }

    const carregando = !relatoriosCarregados;
    const textoVisitados = `${visitadosNoPeriodo} ${visitadosNoPeriodo === 1 ? 'polo visitado' : 'polos visitados'}`;

    const resumoMapa = document.getElementById('resumoMapa');
    if (resumoMapa) {
        resumoMapa.textContent = carregando ? 'Carregando visitas...' : `${visitadosNoPeriodo} de ${totalPolos} polos visitados`;
    }

    const resumoPeriodo = document.getElementById('resumoPeriodo');
    if (resumoPeriodo) {
        resumoPeriodo.innerHTML = carregando
            ? 'Carregando visitas...'
            : `<strong>${visitadosNoPeriodo}</strong> ${visitadosNoPeriodo === 1 ? 'polo visitado' : 'polos visitados'} ${textoDoPeriodo(intervalo)}`;
    }

    const badgeTabela = document.getElementById('totalPolosBadge');
    if (badgeTabela) badgeTabela.textContent = carregando ? 'Carregando...' : textoVisitados;

    inicializarGrafico(visitadosPorRegiao, totalPorRegiao);
    inicializarMapa(visitadosPorEstado, totalPorEstado);
    renderizarTabelaPolos(polosDaTabela, carregando);
}

// Tabela "Polos Detalhados": os mesmos polos do mapa e do gráfico, da visita mais recente para a mais antiga
function renderizarTabelaPolos(polos, carregando) {
    const tbody = document.getElementById('corpoTabela');
    if (!tbody) return;

    if (carregando) {
        tbody.innerHTML = '<tr><td class="empty-state">Carregando visitas...</td></tr>';
        return;
    }
    if (!polos.length) {
        tbody.innerHTML = '<tr><td class="empty-state">Nenhum polo visitado para os filtros selecionados.</td></tr>';
        return;
    }

    polos.sort((a, b) => (b.data ? b.data.getTime() : 0) - (a.data ? a.data.getTime() : 0) || a.nome.localeCompare(b.nome));

    tbody.innerHTML = '';
    polos.forEach(polo => {
        const tr = document.createElement('tr');
        [polo.nome].forEach(texto => {
            const td = document.createElement('td');
            td.textContent = texto;
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
}


// ==========================================
// 11. TRATAMENTO INTELIGENTE E NORMALIZAÇÃO DE ESTADOS (NOME EXTENSO -> UF)
// ==========================================
function mapearNomeEstado(texto) {
    const t = texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const mapa = {
        'acre': 'AC', 'ac': 'AC', 'alagoas': 'AL', 'al': 'AL', 'amapa': 'AP', 'ap': 'AP',
        'amazonas': 'AM', 'am': 'AM', 'bahia': 'BA', 'ba': 'BA', 'ceara': 'CE', 'ce': 'CE',
        'distrito federal': 'DF', 'df': 'DF', 'espirito santo': 'ES', 'es': 'ES', 'goias': 'GO', 'go': 'GO',
        'maranhao': 'MA', 'ma': 'MA', 'mato grosso': 'MT', 'mt': 'MT', 'mato grosso do sul': 'MS', 'ms': 'MS',
        'minas gerais': 'MG', 'mg': 'MG', 'para': 'PA', 'pa': 'PA', 'paraiba': 'PB', 'pb': 'PB',
        'parana': 'PR', 'pr': 'PR', 'pernambuco': 'PE', 'pe': 'PE', 'piaui': 'PI', 'pi': 'PI',
        'rio de janeiro': 'RJ', 'rj': 'RJ', 'rio grande do norte': 'RN', 'rn': 'RN', 'rio grande do sul': 'RS', 'rs': 'RS',
        'rondonia': 'RO', 'ro': 'RO', 'roraima': 'RR', 'rr': 'RR', 'santa catarina': 'SC', 'sc': 'SC',
        'sao paulo': 'SP', 'sp': 'SP', 'sergipe': 'SE', 'se': 'SE', 'tocantins': 'TO', 'to': 'TO',
        'estrangeiro': 'Estrangeiro', 'exterior': 'Estrangeiro'
    };
    if (mapa[t]) return mapa[t];
    for (const [chave, valor] of Object.entries(mapa)) {
        if (chave.length > 2 && t.includes(chave)) return valor;
    }
    return 'Outros';
}


// ==========================================
// 12. TRATAMENTO INTELIGENTE E NORMALIZAÇÃO DE REGIÕES
// ==========================================
function mapearNomeRegiao(texto) {
    const t = texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (t.includes('sudeste')) return 'Sudeste';
    if (t.includes('nordeste')) return 'Nordeste';
    if (t.includes('centro-oeste') || t.includes('centro oeste')) return 'Centro-Oeste';
    if (t.includes('norte')) return 'Norte';
    if (t.includes('sul')) return 'Sul';
    if (t.includes('estrangeiro') || t.includes('exterior')) return 'Estrangeiro';
    return 'Outros';
}


// ==========================================
// 13. CONVERSOR PARSER DE STRING CSV PARA MATRIZ ARRAY
// ==========================================
function csvParaArray(textoCsv) {
    const resultado = []; let linha = []; let dentroDeAspas = false; let valorAtual = '';
    for (let i = 0; i < textoCsv.length; i++) {
        const char = textoCsv[i]; const proximoChar = textoCsv[i + 1];
        if (char === '"') {
            if (dentroDeAspas && proximoChar === '"') { valorAtual += '"'; i++; } else { dentroDeAspas = !dentroDeAspas; }
        } else if (char === ',' && !dentroDeAspas) {
            linha.push(valorAtual); valorAtual = '';
        } else if ((char === '\r' || char === '\n') && !dentroDeAspas) {
            if (char === '\r' && proximoChar === '\n') i++;
            linha.push(valorAtual); resultado.push(linha); linha = []; valorAtual = '';
        } else { valorAtual += char; }
    }
    if (valorAtual || linha.length > 0) { linha.push(valorAtual); resultado.push(linha); }
    return resultado;
}


// ==========================================
// 14. MONTAGEM E REDESENHO DO GRÁFICO (CHART.JS)
// ==========================================
// visitados: polos visitados no período, por região; totais: todos os polos da região
function inicializarGrafico(visitados, totais) {
    const canvasElement = document.getElementById('graficoRegioes');
    if (!canvasElement) return;

    const ctx = canvasElement.getContext('2d');
    // Mostra toda região que tem polos (mesmo com 0 visitas no período), da mais visitada para a menos
    const regioesOrdenadas = Object.keys(totais)
        .filter(regiao => totais[regiao] > 0)
        .sort((a, b) => visitados[b] - visitados[a] || totais[b] - totais[a]);

    const labels = regioesOrdenadas;
    const valores = regioesOrdenadas.map(regiao => visitados[regiao]);

    if (window.meuGrafico) window.meuGrafico.destroy();

    window.meuGrafico = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Polos visitados',
                data: valores,
                backgroundColor: '#2563eb',
                hoverBackgroundColor: '#1d4ed8',
                borderRadius: 8,
                barThickness: 34
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            // Clicar em uma barra filtra a região (clicar de novo na mesma barra limpa o filtro)
            onClick: (evento, elementos) => {
                const filtroRegiao = document.getElementById('filtroRegiao');
                if (!elementos.length || !filtroRegiao) return;
                const regiao = labels[elementos[0].index];
                filtroRegiao.value = filtroRegiao.value === regiao ? '' : regiao;
                atualizarFiltroEstados();
                atualizarFiltroRegioes();
                processarEFiltarDados();
            },
            onHover: (evento, elementos) => {
                if (evento.native && evento.native.target) evento.native.target.style.cursor = elementos.length ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#0f172a', padding: 10, cornerRadius: 8,
                    titleFont: { family: 'Inter' }, bodyFont: { family: 'Inter' },
                    callbacks: {
                        label: item => {
                            const total = totais[item.label] || 0;
                            const pct = total ? Math.round((item.raw / total) * 100) : 0;
                            return ` ${item.raw} ${item.raw === 1 ? 'polo visitado' : 'polos visitados'} de ${total} (${pct}%)`;
                        }
                    }
                }
            },
            scales: {
                y: { beginAtZero: true, border: { display: false }, grid: { color: '#eef1f6' }, ticks: { color: '#64748b', font: { family: 'Inter' }, precision: 0 } },
                x: { border: { display: false }, grid: { display: false }, ticks: { color: '#0f172a', font: { family: 'Inter', weight: '600' } } }
            }
        }
    });
}


// ==========================================
// 15. MAPA DO BRASIL POR ESTADO (LEAFLET + GEOJSON DOS ESTADOS)
// ==========================================
const GEOJSON_ESTADOS_URL = 'https://raw.githubusercontent.com/codeforamerica/click_that_hood/master/public/data/brazil-states.geojson';
const ESCALA_CORES_MAPA = ['#dbeafe', '#93c5fd', '#60a5fa', '#3b82f6', '#1d4ed8', '#1e3a8a'];
const COR_ESTADO_SEM_POLO = '#f1f5f9';
let geojsonEstadosCache = null;

// Baixa o contorno dos estados uma única vez (os filtros reaproveitam)
async function carregarGeojsonEstados() {
    if (!geojsonEstadosCache) {
        const resposta = await fetch(GEOJSON_ESTADOS_URL);
        if (!resposta.ok) throw new Error(`Erro ao carregar o mapa: ${resposta.status}`);
        geojsonEstadosCache = await resposta.json();
    }
    return geojsonEstadosCache;
}

// Faixa de cor do estado: divide de 1 até o maior total em partes iguais
function indiceFaixaCor(total, maximo) {
    return Math.min(ESCALA_CORES_MAPA.length - 1, Math.ceil((total * ESCALA_CORES_MAPA.length) / maximo) - 1);
}

function corPorQuantidade(total, maximo) {
    if (!total) return COR_ESTADO_SEM_POLO;
    return ESCALA_CORES_MAPA[indiceFaixaCor(total, maximo)];
}

function criarLegendaMapa(maximo) {
    const legenda = L.control({ position: 'bottomright' });

    legenda.onAdd = () => {
        const div = L.DomUtil.create('div', 'map-legend');
        let html = '<strong>Polos visitados</strong>';

        const n = ESCALA_CORES_MAPA.length;
        for (let i = 0; i < n; i++) {
            const de = Math.floor((maximo * i) / n) + 1;
            const ate = Math.floor((maximo * (i + 1)) / n);
            if (de > ate) continue; // faixa vazia quando há poucos polos
            const rotulo = de === ate ? `${de}` : `${de} – ${ate}`;
            html += `<div><i style="background:${ESCALA_CORES_MAPA[i]}"></i>${rotulo}</div>`;
        }
        html += `<div><i style="background:${COR_ESTADO_SEM_POLO}"></i>Sem visitas</div>`;

        div.innerHTML = html;
        return div;
    };

    return legenda;
}

// dados: polos visitados por estado; totais: todos os polos do estado
function inicializarMapa(dados, totais = {}) {
    const container = document.getElementById('mapaPolos');
    if (!container) return;

    // Destruição segura do mapa para evitar erros e sombras de sobreposição
    if (mapaLeafletInstancia !== null) {
        mapaLeafletInstancia.remove();
        mapaLeafletInstancia = null;
    }

    const mapa = L.map('mapaPolos', {
        zoomSnap: 0.25,
        scrollWheelZoom: false,
        // No celular/tablet o dedo rola a página em vez de arrastar o mapa
        dragging: !L.Browser.mobile,
        attributionControl: false
    }).setView([-14.235, -51.925], 4);
    mapaLeafletInstancia = mapa;

    const maximo = Math.max(1, ...Object.entries(dados)
        .filter(([uf]) => uf !== 'Estrangeiro')
        .map(([, total]) => total));

    carregarGeojsonEstados()
        .then(geojson => {
            // Se os filtros mudaram enquanto o mapa carregava, este mapa já foi descartado
            if (mapaLeafletInstancia !== mapa) return;

            const camadaEstados = L.geoJSON(geojson, {
                style: feature => ({
                    fillColor: corPorQuantidade(dados[feature.properties.sigla] || 0, maximo),
                    fillOpacity: 1,
                    color: '#ffffff',
                    weight: 1.2
                }),
                onEachFeature: (feature, layer) => {
                    const uf = feature.properties.sigla;
                    const total = dados[uf] || 0;
                    const polosNoEstado = totais[uf] || 0;

                    layer.bindTooltip(
                        `<strong>${feature.properties.name} (${uf})</strong><br>${total} ${total === 1 ? 'polo visitado' : 'polos visitados'} de ${polosNoEstado}`,
                        { sticky: true, className: 'map-tooltip' }
                    );

                    layer.on({
                        mouseover: e => {
                            e.target.setStyle({ weight: 2.5, color: '#0f172a' });
                            e.target.bringToFront();
                        },
                        mouseout: e => camadaEstados.resetStyle(e.target),
                        // Clicar em um estado com polos aplica o filtro de Estado
                        click: () => {
                            const filtroEstado = document.getElementById('filtroEstado');
                            if (!filtroEstado || !polosNoEstado) return;
                            filtroEstado.value = filtroEstado.value === uf ? '' : uf;
                            atualizarFiltroRegioes();
                            processarEFiltarDados();
                        }
                    });
                }
            }).addTo(mapa);

            mapa.fitBounds(camadaEstados.getBounds(), { padding: [10, 10] });
            criarLegendaMapa(maximo).addTo(mapa);
        })
        .catch(erro => {
            console.error('Erro ao carregar o mapa dos estados:', erro);
            container.innerHTML = '<div class="empty-state">Não foi possível carregar o mapa do Brasil. Verifique a conexão e recarregue a página.</div>';
        });
}


// ==========================================
// 16. COMPORTAMENTO DE ATALHOS GLOBAIS (RESET COM ESC)
// ==========================================
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape' || event.key === 'Esc') {
        // Com o calendário aberto, o ESC só fecha o calendário
        if (calendarioAberto()) {
            [calendarioDe, calendarioAte].forEach(c => c && c.close());
            return;
        }

        const filtroRegiao = document.getElementById('filtroRegiao');
        const filtroEstado = document.getElementById('filtroEstado');

        // Reseta todos os seletores para a opção nula padrão
        if (filtroRegiao) filtroRegiao.value = "";
        if (filtroEstado) filtroEstado.value = "";

        // O período volta para "Todo o período"
        const filtroPeriodo = document.getElementById('filtroPeriodo');
        if (filtroPeriodo) filtroPeriodo.value = 'todos';
        ['periodoDe', 'periodoAte'].forEach(id => { const campo = document.getElementById(id); if (campo) campo.value = ''; });
        if (calendarioDe) { calendarioDe.clear(false); calendarioDe.set('maxDate', 'today'); }
        if (calendarioAte) { calendarioAte.clear(false); calendarioAte.set('minDate', null); }
        const personalizado = document.getElementById('periodoPersonalizado');
        if (personalizado) personalizado.hidden = true;

        // Redescreve as listas completas e limpa os gráficos
        atualizarFiltroRegioes();
        atualizarFiltroEstados();
        processarEFiltarDados();
    }
});
