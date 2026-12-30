// logic.js — regras de negócio do Painel Rede Confia (sem acesso a tela nem a banco).
// Tudo aqui é função pura e tem teste em tests/logic.test.mjs.

export const PAPEIS = {
  admin: 'Administrador',
  diretor: 'Coordenador',
  supervisor: 'Supervisor',
  consultor: 'Consultor',
  integracao: 'Integração (robô Plura)',
};

export const STATUS = [
  { id: 'novo', nome: 'Não contatado', desc: 'Lead novo: ninguém tentou falar com o cliente ainda.' },
  { id: 'semcontato', nome: 'Não atendeu', desc: 'Você ligou ou mandou mensagem e o cliente não respondeu.' },
  { id: 'atendimento', nome: 'Em conversa', desc: 'Você já falou com o cliente e a negociação está andando.' },
  { id: 'retornar', nome: 'Retorno agendado', desc: 'O cliente pediu para conversar em outro dia ou horário (ligação ou WhatsApp). Marque o dia e a hora.' },
  { id: 'proposta', nome: 'Proposta enviada', desc: 'Você já mandou a simulação e espera a resposta do cliente.' },
  { id: 'aguardando', nome: 'Aguardando documentos', desc: 'O cliente aceitou e falta enviar documento, assinatura ou link.' },
  { id: 'venda', nome: 'Vendido', desc: 'Venda concluída. Exige a data da venda e as indicações (no CLT, as indicações são opcionais).' },
  { id: 'perdido', nome: 'Perdido', desc: 'O cliente não vai fechar. Informe o motivo.' },
];

export const TOTAL_INDICACOES = 3;
export const MAX_EXTRAS = 18;
export const MAX_TELEFONES = 8; // o principal + até 7 na ficha (Telefone 2 a 8)

// ---------- texto ----------
export function semAcento(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}
export function limparTexto(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}
export function slug(s) {
  return semAcento(limparTexto(s)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export function soDigitos(s) {
  return String(s ?? '').replace(/\D/g, '');
}

const PARTICULAS = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);
const CORRECOES_NOME = { uberlandia: 'Uberlândia', para: 'Pará', bh: 'BH' };

export function tituloNome(s) {
  return limparTexto(s)
    .toLowerCase()
    .split(' ')
    .map((p, i) => {
      const chave = semAcento(p);
      if (CORRECOES_NOME[chave] && p.length <= 12) return CORRECOES_NOME[chave];
      if (i > 0 && PARTICULAS.has(p)) return p;
      return p.charAt(0).toUpperCase() + p.slice(1);
    })
    .join(' ');
}

// ---------- CPF e telefone ----------
export function normalizarCpf(valor) {
  let d = soDigitos(valor);
  // o Excel come o zero à esquerda quando o CPF vira número
  // (CPF com poucos dígitos é CPF que começa com vários zeros; quem não fecha na conta do dígito verificador continua inválido)
  if (d.length >= 4 && d.length < 11) d = d.padStart(11, '0');
  return d;
}

export function cpfValido(cpf) {
  if (!/^\d{11}$/.test(cpf)) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;
  const digito = (base) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return digito(cpf.slice(0, 9)) === Number(cpf[9]) && digito(cpf.slice(0, 10)) === Number(cpf[10]);
}

export function normalizarTelefone(valor) {
  let d = soDigitos(valor);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d : '';
}

export function formatarCpf(c) {
  return /^\d{11}$/.test(c) ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : String(c ?? '');
}
export function mascararCpf(c) {
  return /^\d{11}$/.test(c) ? `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**` : '';
}
export function formatarTelefone(t) {
  if (!/^\d{10,11}$/.test(t)) return String(t ?? '');
  const ddd = t.slice(0, 2);
  const resto = t.slice(2);
  return `(${ddd}) ${resto.slice(0, resto.length - 4)}-${resto.slice(-4)}`;
}

// ---------- CSV ----------
export function parseCsv(texto) {
  const t = String(texto).replace(/^\uFEFF/, '');
  const primeira = t.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].map((s) => [s, primeira.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const linhas = [];
  let campo = '';
  let linha = [];
  let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(campo); campo = ''; linhas.push(linha); linha = [];
    } else campo += c;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((c) => String(c).trim() !== ''));
}

// Neutraliza células que o Excel interpretaria como fórmula.
export function neutralizarCsv(valor) {
  const s = String(valor ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}
export function linhaCsv(campos) {
  return campos
    .map((c) => {
      const s = neutralizarCsv(c);
      return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(';');
}

// ---------- importação de leads ----------
export function idLead(produtoId, cpf) {
  return `${produtoId}_${cpf}`;
}

const normCab = (c) => semAcento(limparTexto(c)).toLowerCase().replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();

export function detectarColunas(cabecalho) {
  const n = cabecalho.map(normCab);
  const usados = new Set();
  const achar = (...regexes) => {
    for (const re of regexes) {
      const i = n.findIndex((c, idx) => re.test(c) && !usados.has(idx));
      if (i >= 0) { usados.add(i); return i; }
    }
    return -1;
  };
  const cpf = achar(/^cpf$/, /\bcpf\b/, /cpf/);
  // "Nome Loja", "Nome da mãe" etc. não são o nome do cliente
  const nome = achar(/^(nome|nome completo|nome do cliente|nome cliente|cliente)$/, /^nome(?!.*(loja|mae|pai|empresa|entidade|usuario))/, /^(?!.*(cod|codigo|numero)).*cliente/);
  // telefone separado em DDD + número (ex.: DDDCEL1 + CEL1); o primeiro par que existir na planilha vale
  let ddd = -1;
  let tel = -1;
  for (const [reDdd, reTel] of [[/^ddd ?cel ?1$/, /^cel ?1$/], [/^ddd ?(cel|celular)$/, /^(cel|celular)$/], [/^ddd ?1$/, /^(fone|telefone) ?1$/], [/^ddd$/, /^(fone|telefone|celular)$/]]) {
    const a = n.findIndex((c) => reDdd.test(c));
    const b = n.findIndex((c) => reTel.test(c));
    if (a >= 0 && b >= 0) { ddd = a; tel = b; usados.add(a); usados.add(b); break; }
  }
  if (tel < 0) tel = achar(/^(telefone|celular|fone|fone ?1|whatsapp|telefone hot|telefone celular|contato)$/, /(telefone|fone|celular|whats)/);
  // segundo telefone (DDDCEL2 + CEL2), guardado na ficha como "Telefone 2"
  const ddd2 = achar(/^ddd ?cel ?2$/);
  const tel2 = achar(/^cel ?2$/);
  // demais telefones da planilha (FONE 2…9, TELEFONE 3, CEL 4, DDDCEL3 + CEL3…): todos vão para a ficha
  const fones = [];
  if (tel2 >= 0) fones.push({ ddd: ddd2, tel: tel2 });
  for (let k = 1; k <= MAX_TELEFONES + 1; k++) {
    if (k === 2 && tel2 >= 0) continue;
    const reDdd = new RegExp(`^ddd ?(cel ?)?${k}$`);
    const reCel = new RegExp(`^(cel|celular|fone|telefone|whatsapp|whats) ?${k}$`);
    const b = n.findIndex((c, idx) => reCel.test(c) && !usados.has(idx));
    if (b < 0) continue;
    const a = n.findIndex((c, idx) => reDdd.test(c) && !usados.has(idx));
    usados.add(b);
    if (a >= 0) usados.add(a);
    fones.push({ ddd: a, tel: b });
  }
  // "Telefone Cliente": número que já vem completo, com DDD (o repetido é descartado depois)
  const completo = n.findIndex((c, idx) => c === 'telefone cliente' && !usados.has(idx));
  if (completo >= 0) { usados.add(completo); fones.push({ ddd: -1, tel: completo }); }
  const extras = n.map((c, i) => i).filter((i) => !usados.has(i) && n[i] !== '');
  return { nome, cpf, tel, ddd, tel2, ddd2, fones, extras };
}

// ---------- layouts de cada produto ----------
// [coluna (sem acento, minúscula, "_" vira espaço), rótulo na ficha, formato]
// Planilhas sem perfil de produto: colunas comuns ganham nome bonito e formato (data do Excel, e-mail…), em vez do nome cru da planilha.
export const ROTULOS_GENERICOS = {
  nasc: ['Data de nascimento', 'data'], 'data nascimento': ['Data de nascimento', 'data'], 'data de nascimento': ['Data de nascimento', 'data'],
  email: ['E-mail', 'minusc'], endereco: ['Endereço', 'titulo'], bairro: ['Bairro', 'titulo'], cidade: ['Cidade', 'titulo'], cep: ['CEP', 'cep'],
  matricula: ['Matrícula', null], idade: ['Idade', null], autoarquia: ['Órgão', 'titulo'], zap: ['WhatsApp', 'simnao'],
  convenio: ['Convênio', null], 'produto consultado': ['Produto consultado', null], emprestimo: ['Margem', 'dinheiro'],
  'margem disponivel': ['Margem', 'dinheiro'], 'valor beneficio': ['Valor do benefício', 'dinheiro'], 'nome mae': ['Nome da mãe', 'titulo'],
  'vlr limite disponivel saque': ['Disponível para saque', 'dinheiro'], municipio: ['Cidade', 'titulo'], sexo: ['Sexo', 'sexo'], email1: ['E-mail', 'minusc'], email2: ['E-mail 2', 'minusc'], email3: ['E-mail 3', 'minusc'],
};
// Ao atualizar um lead antigo: tira as chaves com o nome cru da planilha quando a versão com nome bonito já veio junto.
export function limparRotulosAntigos(extras, novos) {
  const r = { ...extras };
  for (const k of Object.keys(r)) {
    const g = ROTULOS_GENERICOS[semAcento(limparTexto(k)).toLowerCase()];
    if (g && g[0] !== k && novos[g[0]] !== undefined) delete r[k];
  }
  if (novos.Margem !== undefined) delete r['Margem disponível']; // nome que eu usei por engano numa versão anterior
  return r;
}

export const PERFIS_PRODUTO = {
  clt: [
    ['data nascimento', 'Data de nascimento', 'data'], ['matricula', 'Matrícula'], ['prazo', 'Prazo (meses)'],
    ['parcela', 'Parcela', 'dinheiro'], ['valor liberado', 'Valor liberado', 'dinheiro'], ['valido ate', 'Válido até', 'datahora'],
    ['possui whatsapp', 'Possui WhatsApp'],
  ],
  cnc: [
    ['produto', 'Oferta'], ['matricula', 'Matrícula'], ['entidade nome', 'Entidade'], ['situacao funcional', 'Situação funcional'], ['uf beneficio', 'UF do benefício'],
    ['renda liquida', 'Renda líquida', 'dinheiro'], ['margem consignado', 'Margem consignado', 'dinheiro'], ['margem cartao', 'Margem cartão', 'dinheiro'],
    ['valor maximo', 'Valor máximo', 'dinheiro'], ['valor liquido', 'Valor líquido', 'dinheiro'], ['parcela', 'Prazo (parcelas)'],
    ['valor parcela', 'Valor da parcela', 'dinheiro'], ['taxa', 'Taxa'], ['primeiro vencimento', '1º vencimento', 'data'], ['zap', 'WhatsApp'],
  ],
  'saque-complementar': [
    ['logo', 'Convênio'], ['matricula', 'Matrícula'], ['especie beneficio', 'Espécie do benefício'], ['cidade', 'Cidade'], ['uf', 'UF'],
    ['status conta', 'Status da conta'], ['utilizacao conta', 'Utilização da conta'], ['saldo conta', 'Saldo da conta'], ['faixa limite', 'Faixa de limite'],
    ['apto conta', 'Apto'], ['vlr limite conta', 'Limite da conta', 'dinheiro'], ['vlr limite disponivel saque', 'Disponível para saque', 'dinheiro'],
    ['vlr limite disponivel total', 'Disponível total', 'dinheiro'], ['fone2', 'Telefone 2'], ['fone3', 'Telefone 3'],
  ],
};

// Arquivos que passaram por programas que erram a acentuação ("3Âº" em vez de "3º").
export function consertarTexto(s) {
  const t = String(s ?? '');
  if (!/[ÂÃ]/.test(t)) return t;
  try {
    const bytes = Uint8Array.from(t, (c) => { const k = c.charCodeAt(0); if (k > 255) throw new Error('fora'); return k; });
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { return t; }
}

function numeroBr(t) {
  const x = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

const dois = (n) => String(n).padStart(2, '0');

export function formatarExtra(valor, formato) {
  const t = consertarTexto(limparTexto(valor)).slice(0, 200);
  if (!t) return '';
  if (formato === 'dinheiro') {
    const n = numeroBr(t);
    return n === null ? t : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
  }
  if (formato === 'simnao') {
    const u = semAcento(t).toUpperCase();
    return ['1', 'S', 'SIM', 'TRUE'].includes(u) ? 'Sim' : ['0', 'N', 'NAO', 'FALSE'].includes(u) ? 'Não' : t;
  }
  if (formato === 'sexo') return { M: 'Masculino', F: 'Feminino' }[t.toUpperCase()] || '';
  if (formato === 'titulo') return tituloNome(t);
  if (formato === 'frase') { const m = t.toLowerCase(); return m.charAt(0).toUpperCase() + m.slice(1); }
  if (formato === 'minusc') return t.toLowerCase();
  if (formato === 'horario') return { MANHA: 'Manhã', TARDE: 'Tarde', NOITE: 'Noite' }[semAcento(t).toUpperCase()] || t;
  if (formato === 'faixa') return `R$ ${t.replace(/\s*at[eé]\s*/i, ' a ')}`;
  if (formato === 'cep') { const d = soDigitos(t).padStart(8, '0'); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : t; }
  if (formato === 'cnpj') { const d = soDigitos(t).padStart(14, '0'); return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : t; }
  if (formato === 'data' || formato === 'datahora') {
    const n = Number(t);
    if (Number.isFinite(n) && n > 20000 && n < 80000) { // data do Excel (dias desde 1899-12-30)
      const ms = Math.round((n - 25569) * 86400000);
      const d = new Date(ms);
      let txt = `${dois(d.getUTCDate())}/${dois(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
      if (formato === 'datahora' && n % 1 > 0.0007) txt += ` ${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}`;
      return txt;
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  }
  return t;
}

// CNC: o mesmo CPF pode vir em várias linhas, uma por oferta. Une tudo no mesmo lead.
function textoOferta(linha, cabNorm) {
  const v = (k) => linha[cabNorm.indexOf(k)];
  const produto = limparTexto(consertarTexto(v('produto'))).slice(0, 40);
  const partes = [];
  const max = formatarExtra(v('valor maximo'), 'dinheiro');
  if (max) partes.push(`máx ${max}`);
  const par = limparTexto(v('parcela'));
  const vp = formatarExtra(v('valor parcela'), 'dinheiro');
  if (par && vp) partes.push(`${par}x ${vp}`);
  return `${produto}${partes.length ? ` (${partes.join(', ')})` : ''}`;
}

// ---------- layout "NV" (base de leads com DDDCEL1/CEL1, score, endereço...) ----------
// [coluna normalizada, rótulo na ficha, formato]. Ficam de fora o que não ajuda no balcão
// e é sensível (Bolsa Família, óbito, latitude/longitude, área de risco).
const NV_CAMPOS = [
  ['nome mae', 'Nome da mãe', 'titulo'], ['nasc', 'Nascimento', 'data'], ['idade', 'Idade'], ['sexo', 'Sexo', 'sexo'],
  ['possivel profissao', 'Profissão provável', 'titulo'], ['fonte renda', 'Fonte de renda', 'titulo'], ['renda', 'Faixa de renda', 'faixa'],
  ['classeeconomica', 'Classe econômica'], ['flag de veiculo', 'Possui veículo', 'simnao'], ['flag de imovel', 'Possui imóvel', 'simnao'],
  ['besttimetocall', 'Melhor horário para ligar', 'horario'], ['proconcel1', 'Procon (telefone 1)', 'simnao'], ['flwhatsappcel1', 'WhatsApp (telefone 1)', 'simnao'],
  ['proconcel2', 'Procon (telefone 2)', 'simnao'],
  ['email1', 'E-mail', 'minusc'], ['email2', 'E-mail 2', 'minusc'], ['email3', 'E-mail 3', 'minusc'],
  ['score faixa', 'Faixa de score', 'frase'], ['score', 'Score'], ['score digital', 'Score digital'], ['personadecredito', 'Perfil de crédito', 'frase'],
  ['propensao pagamento', 'Propensão a pagar'], ['flag fgts', 'Possui FGTS', 'simnao'], ['valor presumido', 'Valor do empréstimo', 'dinheiro'],
  ['razao vinculo', 'Empresa (vínculo)', 'titulo'], ['cnpj vinculo', 'CNPJ do vínculo', 'cnpj'],
];
export const ehLayoutNv = (cabNorm) => cabNorm.includes('dddcel1') && cabNorm.includes('nome mae');

function extrasLayoutNv(l, cabNorm) {
  const v = (k) => l[cabNorm.indexOf(k)];
  const extras = {};
  for (const [chave, rotulo, formato] of NV_CAMPOS) {
    if (cabNorm.indexOf(chave) < 0) continue;
    let valor = formatarExtra(v(chave), formato);
    if (!valor) continue;
    if (/^Procon \(telefone 2\)$/.test(rotulo) && valor !== 'Sim') continue; // só avisa quando está no Procon
    extras[rotulo] = valor;
  }
  const rua = [formatarExtra(v('tipo'), 'titulo'), formatarExtra(v('logradouro'), 'titulo')].filter(Boolean).join(' ');
  const numero = limparTexto(v('numero'));
  const compl = formatarExtra(v('complemento'), 'titulo');
  const endereco = [rua && numero ? `${rua}, ${numero}` : rua || numero, compl].filter(Boolean).join(' - ');
  if (endereco) extras['Endereço'] = endereco;
  const bairro = formatarExtra(v('bairro'), 'titulo');
  if (bairro) extras['Bairro'] = bairro;
  const cidade = [formatarExtra(v('cidade'), 'titulo'), limparTexto(v('uf')).toUpperCase()].filter(Boolean).join(' - ');
  if (cidade) extras['Cidade'] = cidade;
  const cep = formatarExtra(v('cep'), 'cep');
  if (cep) extras['CEP'] = cep;
  return extras;
}


// ---------- layout "fornecedor" (planilha de leads com Valor liberado, Margem, Garantia, Telefone 1..3) ----------
export const ehLayoutFornecedor = (cabNorm) => cabNorm.includes('valor liberado') && cabNorm.includes('margem disponivel') && cabNorm.includes('inscricao do empregador');

// ---------- layout "transferências" (ofertas já aprovadas, com Contato, Empresa destino, Valor liberado, Taxa) ----------
export const ehLayoutTransferencia = (cabNorm) => cabNorm.includes('contato') && cabNorm.includes('empresa destino') && cabNorm.includes('valor liberado');

function extrasLayoutTransferencia(l, cabNorm) {
  const v = (k) => { const i = cabNorm.findIndex((c) => c === k || c.startsWith(`${k} (`)); return i < 0 ? '' : l[i]; };
  const e = {};
  const put = (rotulo, valor, formato) => { const x = formatarExtra(valor, formato); if (x) e[rotulo] = x; };
  put('Valor do empréstimo', v('valor liberado'), 'dinheiro');
  const prazo = limparTexto(v('prazo'));
  if (/^\d+$/.test(prazo)) e['Prazo'] = `${prazo} parcelas`;
  put('Parcela', v('valor da parcela'), 'dinheiro');
  const taxa = limparTexto(v('taxa'));
  if (taxa) e['Taxa'] = `${taxa}% a.m.`;
  put('Margem disponível', v('margem'), 'dinheiro');
  put('Banco da oferta', v('banco'));
  put('Simulação em', v('data'));
  return e;
}

function idadeDe(dataBr) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(dataBr || '');
  if (!m) return '';
  const hoje = new Date();
  let idade = hoje.getFullYear() - Number(m[3]);
  if (hoje.getMonth() + 1 < Number(m[2]) || (hoje.getMonth() + 1 === Number(m[2]) && hoje.getDate() < Number(m[1]))) idade--;
  return idade > 0 && idade < 120 ? String(idade) : '';
}

function enderecoForn(l, cabNorm, n) {
  const v = (k) => { const i = cabNorm.indexOf(`${k} ${n}`); return i < 0 ? '' : l[i]; };
  const rua = formatarExtra(v('logradouro'), 'titulo');
  const numero = limparTexto(v('numero')).replace(/^0$/, '');
  const compl = formatarExtra(v('complemento'), 'titulo');
  const bairro = formatarExtra(v('bairro'), 'titulo');
  const cidade = [formatarExtra(v('cidade'), 'titulo'), limparTexto(v('uf')).toUpperCase()].filter(Boolean).join(' - ');
  const cep = formatarExtra(v('cep'), 'cep');
  return { rua: [rua && numero ? `${rua}, ${numero}` : rua || numero, compl].filter(Boolean).join(' - '), bairro, cidade, cep };
}

function extrasLayoutFornecedor(l, cabNorm) {
  const v = (k) => { const i = cabNorm.indexOf(k); return i < 0 ? '' : l[i]; };
  const e = {};
  const put = (rotulo, valor, formato) => { const x = formatarExtra(valor, formato); if (x) e[rotulo] = x; };
  put('Valor do empréstimo', v('valor liberado'), 'dinheiro');
  const par = limparTexto(v('parcelas'));
  if (/^\d+$/.test(par)) e['Prazo'] = `${par} parcelas`;
  put('Margem disponível', v('margem disponivel'), 'dinheiro');
  put('Elegível', v('elegivel'), 'simnao');
  put('Garantia', v('garantia'));
  put('Alertas', v('alertas'), 'frase');
  put('Válido até', v('validade da solicitacao'));
  put('Matrícula', v('matricula'));
  put('Data de admissão', v('data de admissao'), 'data');
  put('Nascimento', v('data de nascimento'), 'data');
  const idade = idadeDe(e['Nascimento']);
  if (idade) e['Idade'] = idade;
  const pep = limparTexto(v('pessoa exposta politicamente'));
  if (pep) e['PEP'] = /nao exposta/i.test(semAcento(pep)) ? 'Não' : pep.slice(0, 80);
  put('Empregador', v('empregador'), 'titulo');
  const insc = soDigitos(v('inscricao do empregador'));
  if (insc) e['CNPJ do empregador'] = insc.length === 8 ? `${insc.slice(0, 2)}.${insc.slice(2, 5)}.${insc.slice(5)} (raiz)` : formatarExtra(insc, 'cnpj');
  const a1 = enderecoForn(l, cabNorm, 1);
  if (a1.rua) e['Endereço'] = a1.rua;
  if (a1.bairro) e['Bairro'] = a1.bairro;
  if (a1.cidade) e['Cidade'] = a1.cidade;
  if (a1.cep) e['CEP'] = a1.cep;
  const a2 = enderecoForn(l, cabNorm, 2);
  const outro = [a2.rua, a2.bairro, a2.cidade].filter(Boolean).join(' - ');
  if (outro) e['Outro endereço'] = outro;
  return e;
}


// ---------- retorno da API do Nova Vida (consulta 2414, só CPF) ----------
const nomeBanco = (k) => String(k).replace(/^BANCO_/, '').replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());

export function extrasDaApi(d) {
  const e = {};
  const put = (rotulo, valor, formato) => { const x = formatarExtra(valor, formato); if (x) e[rotulo] = x; };
  put('Sexo', d.sexo, 'sexo');
  put('Nascimento', d.nascimento, 'data');
  const idade = idadeDe(e['Nascimento']);
  if (idade) e['Idade'] = idade;
  put('Profissão provável', d.profissao, 'titulo');
  if (Number.isFinite(d.renda)) put('Renda estimada', String(d.renda), 'dinheiro');
  put('Classe econômica', d.classe);
  put('Melhor horário para ligar', d.melhorHorario, 'horario');
  put('E-mail', d.email, 'minusc');
  const cidade = [formatarExtra(d.cidade, 'titulo'), limparTexto(d.uf).toUpperCase()].filter(Boolean).join(' - ');
  if (cidade) e['Cidade'] = cidade;
  if (Number.isFinite(d.scoreCredito)) e['Score'] = String(d.scoreCredito);
  put('Perfil de crédito', d.persona, 'frase');
  put('Score digital', d.scoreDigital);
  if (Number.isFinite(d.propensao)) e['Propensão a pagar'] = String(d.propensao);
  put('Perfil CLT', d.scoreClt, 'frase');
  put('Tempo de emprego (médio)', d.tempoMedio, 'frase');
  put('Rotatividade', d.turnover, 'frase');
  put('Risco ocupacional', d.riscoOcupacional, 'frase');
  if (d.aprovadoBmg === true) e['Aprovado no BMG'] = 'Sim';
  else if (d.aprovadoBmg === false) e['Aprovado no BMG'] = 'Não';
  if (Array.isArray(d.bancosAprovados) && d.bancosAprovados.length) e['Aprovado em'] = d.bancosAprovados.map(nomeBanco).join(', ').slice(0, 200);
  return e;
}

// Junta a planilha do fornecedor com o retorno do Nova Vida pelo CPF.
// Sai uma tabela só: colunas do fornecedor + colunas do Nova Vida (quem não voltou fica com elas vazias).
export function unirComRetornoNv(linhasForn, linhasNv) {
  if (!linhasForn.length || !linhasNv.length) throw new Error('Uma das planilhas está vazia.');
  const cf = detectarColunas(linhasForn[0]);
  const cn = detectarColunas(linhasNv[0]);
  if (cf.cpf < 0) throw new Error('Não achei a coluna CPF na planilha do fornecedor.');
  if (cn.cpf < 0) throw new Error('Não achei a coluna CPF no retorno do Nova Vida.');
  const porCpf = new Map();
  for (const l of linhasNv.slice(1)) { const c = normalizarCpf(l[cn.cpf]); if (c) porCpf.set(c, l); }
  const normNv = linhasNv[0].map(normCab);
  const normF = linhasForn[0].map(normCab);
  // do retorno entram todas as colunas, menos CPF e NOME (já existem no fornecedor)
  const idxNv = normNv.map((c, i) => i).filter((i) => i !== cn.cpf && normNv[i] !== 'nome');
  // coluna do fornecedor com o mesmo nome de uma do Nova Vida (ex.: UF vazia) cede o lugar
  const nomesNv = new Set(idxNv.map((i) => normNv[i]));
  const idxF = normF.map((c, i) => i).filter((i) => i === cf.cpf || !nomesNv.has(normF[i]));
  const saida = [[...idxF.map((i) => linhasForn[0][i]), ...idxNv.map((i) => linhasNv[0][i])]];
  const resumo = { comRetorno: 0, semRetorno: 0, soNoRetorno: 0 };
  const usados = new Set();
  // sem telefone no Nova Vida (CPF que não voltou ou voltou sem celular): usa o telefone da planilha de origem,
  // senão o painel lê só DDDCEL1/CEL1 e o lead fica sem telefone
  const cabSaida = saida[0].map(normCab);
  const iDddSaida = cabSaida.indexOf('dddcel1');
  const iCelSaida = cabSaida.indexOf('cel1');
  const podePreencher = iDddSaida >= 0 && iCelSaida >= 0 && cf.tel >= 0;
  for (const l of linhasForn.slice(1)) {
    if (!l.some((x) => limparTexto(x))) continue;
    const c = normalizarCpf(l[cf.cpf]);
    const r = porCpf.get(c);
    if (r) { usados.add(c); resumo.comRetorno++; } else resumo.semRetorno++;
    const linha = [...idxF.map((i) => l[i] ?? ''), ...idxNv.map((i) => (r ? r[i] ?? '' : ''))];
    if (podePreencher && !soDigitos(linha[iCelSaida])) {
      const t = normalizarTelefone(numeroComDdd(l, cf.tel, cf.ddd));
      if (t) { linha[iDddSaida] = t.slice(0, 2); linha[iCelSaida] = t.slice(2); }
    }
    saida.push(linha);
  }
  resumo.soNoRetorno = [...porCpf.keys()].filter((c) => !usados.has(c)).length;
  return { linhas: saida, resumo };
}

// Como a ficha agrupa os campos guardados em lead.extras (o que não estiver aqui vai para "Outras informações").
export const GRUPOS_FICHA = [
  { titulo: 'Oferta', chaves: ['Parcela', 'Taxa', 'Banco da oferta', 'Simulação em', 'Margem', 'Margem disponível', 'Elegível', 'Garantia', 'Alertas', 'Válido até'] },
  { titulo: 'Cartão', chaves: ['Status da conta', 'Utilização da conta', 'Saldo da conta', 'Faixa de limite', 'Apto', 'Limite da conta', 'Disponível total'] },
  { titulo: 'Contato', chaves: ['Telefone 2', 'Telefone 3', 'Telefone 4', 'Telefone 5', 'Telefone 6', 'Telefone 7', 'Telefone 8', 'Telefone (sem DDD)', 'Melhor horário para ligar', 'E-mail', 'E-mail 2', 'E-mail 3'] },
  { titulo: 'Perfil', chaves: ['Nome da mãe', 'Nascimento', 'Data de nascimento', 'Sexo', 'Renda estimada', 'Profissão provável', 'Fonte de renda', 'Faixa de renda', 'Classe econômica', 'Possui veículo', 'Possui imóvel'] },
  { titulo: 'Endereço', chaves: ['Endereço', 'Bairro', 'Cidade', 'CEP', 'Outro endereço'] },
  { titulo: 'Crédito', chaves: ['Faixa de score', 'Score', 'Score digital', 'Perfil de crédito', 'Propensão a pagar', 'Possui FGTS', 'Perfil CLT', 'Tempo de emprego (médio)', 'Rotatividade', 'Risco ocupacional', 'Aprovado no BMG', 'Aprovado em', 'Valor do empréstimo'] },
  { titulo: 'Vínculo', chaves: ['Empresa (vínculo)', 'CNPJ do vínculo', 'Empregador', 'CNPJ do empregador', 'Matrícula', 'Data de admissão', 'PEP'] },
];
// Campos que a ficha mostra fora dos grupos (etiquetas ao lado do telefone, idade no cabeçalho), não como linha.
export const CHAVES_SO_ETIQUETA = ['Procon (telefone 1)', 'WhatsApp (telefone 1)', 'Procon (telefone 2)', 'Idade', 'Valor do empréstimo', 'Prazo', 'Disponível para saque', 'Vlr Limite Disponivel Saque'];
// Valor de saque disponível (base de saque complementar): vem com nome bonito ou, na importação com colunas relacionadas, com o nome da planilha.
export const valorSaque = (extras) => (extras?.['Disponível para saque'] || extras?.['Vlr Limite Disponivel Saque'] || '');

export function agruparExtras(extras) {
  const resto = { ...(extras || {}) };
  CHAVES_SO_ETIQUETA.forEach((k) => { delete resto[k]; });
  const grupos = [];
  for (const g of GRUPOS_FICHA) {
    const itens = g.chaves.filter((k) => resto[k] !== undefined && resto[k] !== '').map((k) => { const par = [k, resto[k]]; delete resto[k]; return par; });
    if (itens.length) grupos.push({ titulo: g.titulo, itens });
  }
  const sobra = Object.entries(resto).filter(([, val]) => val !== '' && val != null);
  if (sobra.length) grupos.push({ titulo: 'Outras informações', itens: sobra });
  return grupos;
}

// Quem ligar primeiro: propensão a pagar (0 a 1000) + bônus para quem tem FGTS.
export function prioridadeLead(lead) {
  const e = lead?.extras || {};
  const prop = Number(String(e['Propensão a pagar'] ?? '').replace(/\D/g, '')) || 0;
  return prop + (e['Possui FGTS'] === 'Sim' ? 150 : 0);
}

// ---------- valor da venda e mensagem de WhatsApp ----------
// Aceita "1.234,56", "1234,56", "1234.56" e "R$ 1.234,56". Vazio = sem valor (ok, é opcional).
export function lerValor(texto) {
  const t = limparTexto(texto).replace(/^R\$\s*/i, '');
  if (!t) return { ok: true, valor: null };
  const x = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(x)) return { ok: false, valor: null };
  const n = Number(x);
  return n >= 0 && n < 100000000 ? { ok: true, valor: n } : { ok: false, valor: null };
}

export const MENSAGEM_PADRAO = 'Olá, {nome}! Aqui é {vendedor}, da {loja}. Posso te ajudar com uma oferta de {produto}?';
// Troca {nome}, {vendedor}, {loja} e {produto} no texto. Chave desconhecida fica como está.
export function montarMensagem(modelo, dados) {
  const base = limparTexto(modelo) ? String(modelo) : MENSAGEM_PADRAO;
  return base.replace(/\{(\w+)\}/g, (m, k) => (dados[k] !== undefined && dados[k] !== '' ? dados[k] : m)).slice(0, 1000);
}

// Junta DDD + número quando a planilha traz os dois em colunas separadas.
// telefones que já estão em extras ("Telefone 2", "Telefone 3"…), só os dígitos, na ordem
function fonesDosExtras(extras) {
  return Object.keys(extras).filter((k) => /^Telefone \d+$/.test(k)).sort((a, b) => Number(a.slice(9)) - Number(b.slice(9))).map((k) => soDigitos(extras[k]));
}

function numeroComDdd(linha, iTel, iDdd) {
  if (iTel < 0) return '';
  const numero = soDigitos(linha[iTel]);
  if (iDdd < 0 || !numero || /^0+$/.test(numero)) return numero;
  const ddd = soDigitos(linha[iDdd]).replace(/^0+/, '');
  return ddd.length === 2 ? ddd + numero : numero;
}

export const DIAS_BLOQUEIO = 30;
const MS_DIA = 86400000;

// ultimaEntrada: Map(idBase -> momento (ms) em que o CPF entrou por último nesse produto).
// Dentro de DIAS_BLOQUEIO dias o CPF não entra de novo; depois disso entra como um lead novo
// (id com sufixo do lote), sem apagar nem sobrescrever o lead antigo.

// ---------- relacionar colunas (a pessoa escolhe nome, CPF, telefones e margem) ----------
const FORMATOS_NO_MAPA = new Set(['data', 'dinheiro', 'cep']); // no mapa o nome da coluna fica como veio; só valor de data/dinheiro é ajeitado
function extrasDoMapa(cab, cabNorm, col, mapa) {
  const usados = new Set([col.nome, col.cpf, mapa.margem, ...mapa.tels.flatMap((t) => [t.tel, t.ddd])]);
  const idxs = [];
  cab.forEach((c, i) => { if (!usados.has(i) && limparTexto(c)) idxs.push(i); });
  return idxs.slice(0, MAX_EXTRAS_MAPA).map((idx) => {
    const g = ROTULOS_GENERICOS[cabNorm[idx]];
    return { idx, rotulo: limparTexto(cab[idx]).slice(0, 40), formato: g && FORMATOS_NO_MAPA.has(g[1]) ? g[1] : null };
  });
}
export const MAX_EXTRAS_MAPA = 60;

// Sugestão de mapa para a tela: o que o painel achou sozinho e se o layout é um dos que ele já conhece bem.
export function sugerirMapa(linhas, produtoId) {
  const cab = linhas[0] || [];
  const cabNorm = cab.map(normCab);
  const col = detectarColunas(cab);
  const pares = [];
  if (col.tel >= 0) pares.push({ tel: col.tel, ddd: col.ddd });
  (col.fones || []).forEach((f) => pares.push(f));
  const margem = Math.max(cabNorm.indexOf('emprestimo'), cabNorm.indexOf('margem disponivel'), cabNorm.indexOf('margem'));
  const perfil = PERFIS_PRODUTO[produtoId];
  const casadas = perfil ? perfil.filter(([chave]) => cabNorm.includes(chave)).length : 0;
  const conhecido = ehLayoutFornecedor(cabNorm) || ehLayoutTransferencia(cabNorm) || ehLayoutNv(cabNorm) || casadas >= 4;
  return { nome: col.nome, cpf: col.cpf, margem, pares, tels: pares.map((p) => p.tel), conhecido, cabChave: cabNorm.join('|') };
}

// Escolha da tela (índices de coluna) -> mapa que o prepararLeads usa. Junta o DDD de uma coluna de telefone quando o painel achou o par.
export function montarMapa(escolha, pares = []) {
  return { nome: escolha.nome, cpf: escolha.cpf, margem: escolha.margem ?? -1, tels: (escolha.tels || []).map((t) => pares.find((p) => p.tel === t) || { tel: t, ddd: -1 }) };
}

// Ao atualizar um lead que já existe com um mapa: tira o que uma importação anterior pôs com nome "bonito", para não ficar duplicado.
export function limparChavesDeImportacao(extras) {
  const bonitos = new Set(Object.values(ROTULOS_GENERICOS).map((g) => g[0]).concat(['Margem', 'Margem disponível']));
  const r = {};
  for (const [k, v] of Object.entries(extras || {})) if (!bonitos.has(k) && !/^Telefone \d+$/.test(k)) r[k] = v;
  return r;
}

export function prepararLeads(linhas, { produtoId, loteId, origem, existentes = new Set(), ultimaEntrada = new Map(), agora = Date.now(), atualizar = false, ultimoIdPorBase = new Map(), retornoApi = new Map(), semDocumento = new Set(), mapa = null }) {
  if (!linhas.length) throw new Error('A planilha está vazia.');
  const cab = linhas[0];
  let col = detectarColunas(cab);
  // mapa = a pessoa escolheu quais colunas são nome, CPF, telefone(s) e margem; todo o resto vai para a ficha com o nome da coluna
  if (mapa) col = { ...col, nome: mapa.nome, cpf: mapa.cpf, tel: mapa.tels[0]?.tel ?? -1, ddd: mapa.tels[0]?.ddd ?? -1, tel2: -1, ddd2: -1, fones: mapa.tels.slice(1) };
  if (col.nome < 0 || col.cpf < 0) {
    throw new Error('Não encontrei as colunas NOME e CPF na primeira linha da planilha.');
  }
  const perfil = PERFIS_PRODUTO[produtoId];
  const cabNorm = cab.map(normCab);
  // produto conhecido: guarda só as colunas úteis dele, com nome e formato amigáveis
  const colunasPerfil = perfil ? perfil.map(([chave, rotulo, formato]) => ({ idx: cabNorm.indexOf(chave), rotulo, formato })).filter((c) => c.idx >= 0 && c.idx !== col.nome && c.idx !== col.cpf && c.idx !== col.tel && c.idx !== col.ddd) : [];
  const layoutForn = !mapa && ehLayoutFornecedor(cabNorm);
  const layoutTransf = !mapa && !layoutForn && ehLayoutTransferencia(cabNorm);
  const layoutNv = !mapa && (layoutForn || !colunasPerfil.length) && ehLayoutNv(cabNorm);
  const extrasUsados = mapa ? extrasDoMapa(cab, cabNorm, col, mapa) : layoutForn || layoutTransf ? [] : colunasPerfil.length ? colunasPerfil : layoutNv ? [] : [...col.extras].sort((a, b) => (ROTULOS_GENERICOS[cabNorm[a]] ? 0 : 1) - (ROTULOS_GENERICOS[cabNorm[b]] ? 0 : 1)).slice(0, MAX_EXTRAS).map((idx) => { const g = ROTULOS_GENERICOS[cabNorm[idx]]; return { idx, rotulo: g ? g[0] : limparTexto(cab[idx]).slice(0, 40), formato: g ? g[1] : null }; });
  // coluna EMPRESTIMO ou Margem_Disponivel = valor da margem do cliente: vira "Margem" (R$) na ficha, em vez de um número solto
  const iMargem = mapa ? mapa.margem : layoutForn || layoutTransf ? -1 : Math.max(cabNorm.indexOf('emprestimo'), cabNorm.indexOf('margem disponivel'));
  if (iMargem >= 0) { const k = extrasUsados.findIndex((e) => e.idx === iMargem); if (k >= 0) extrasUsados.splice(k, 1); }
  const leads = [];
  const ignorados = [];
  const vistos = new Set();
  const resumo = { lidas: 0, validas: 0, cpfInvalido: 0, semNome: 0, semTelefone: 0, duplicadasNoArquivo: 0, jaExistem: 0, ofertasUnidas: 0, reentradas: 0, atualizar: 0 };
  const jaNaBase = []; // leads do arquivo que já estão na base ({ id, cpf }), com ou sem atualização dos dados
  const atualizacoes = []; // leads que já estão na base e só recebem dados novos (status, obs e consultor ficam)
  const porId = new Map();

  for (let i = 1; i < linhas.length; i++) {
    const l = linhas[i];
    const nome = limparTexto(l[col.nome]).slice(0, 120);
    const cpf = normalizarCpf(l[col.cpf]);
    if (!nome && !cpf) continue; // linha em branco (ou rodapé) no fim da planilha
    resumo.lidas++;
    if (nome.length < 2) { resumo.semNome++; ignorados.push({ linha: i + 1, motivo: 'sem nome' }); continue; }
    if (!cpfValido(cpf)) { resumo.cpfInvalido++; ignorados.push({ linha: i + 1, motivo: 'CPF inválido' }); continue; }
    const idBase = idLead(produtoId, cpf);
    const id = idBase;
    if (vistos.has(id) && produtoId === 'cnc' && porId.has(id) && col.nome >= 0 && cabNorm.includes('produto')) {
      const base = porId.get(id);
      const outras = [base.extras['Outras ofertas'], textoOferta(l, cabNorm)].filter(Boolean).join(' | ');
      base.extras['Outras ofertas'] = outras.slice(0, 200);
      resumo.ofertasUnidas++;
      continue;
    }
    if (vistos.has(id)) { resumo.duplicadasNoArquivo++; ignorados.push({ linha: i + 1, motivo: 'CPF repetido no arquivo' }); continue; }
    vistos.add(id);
    let idFinal = idBase;
    let paraAtualizar = false;
    // semDocumento: CPF que só existe na memória de leads apagados (não há lead para atualizar; segue bloqueado por 30 dias)
    if (atualizar && !semDocumento.has(idBase) && (existentes.has(idBase) || ultimaEntrada.has(idBase))) {
      paraAtualizar = true;
    } else if (existentes.has(idBase) || ultimaEntrada.has(idBase)) {
      const quando = ultimaEntrada.get(idBase);
      if (!Number.isFinite(quando) || agora - quando < DIAS_BLOQUEIO * MS_DIA) {
        jaNaBase.push({ id: ultimoIdPorBase.get(idBase) || idBase, cpf });
        resumo.jaExistem++; ignorados.push({ linha: i + 1, motivo: `já entrou nesse produto há menos de ${DIAS_BLOQUEIO} dias` }); continue;
      }
      idFinal = `${idBase}_${loteId}`;
      resumo.reentradas++;
    }
    const extras = {};
    for (const { idx, rotulo, formato } of extrasUsados) {
      const v = formatarExtra(l[idx], formato);
      if (!v) continue;
      if (/^Telefone \d$/.test(rotulo) && /^0*$/.test(soDigitos(v))) continue; // "0" = sem telefone
      if (rotulo === 'Espécie do benefício' && /^0*$/.test(soDigitos(v))) continue; // "0" = sem espécie
      extras[rotulo] = v;
    }
    if (iMargem >= 0) { const mt = limparTexto(l[iMargem]); if (mt && numeroBr(mt) !== null) extras.Margem = formatarExtra(mt, 'dinheiro'); }
    if (layoutForn) {
      // fornecedor + (se veio junto) Nova Vida; o valor do empréstimo é o do fornecedor
      const f = extrasLayoutFornecedor(l, cabNorm);
      Object.assign(extras, f, layoutNv ? extrasLayoutNv(l, cabNorm) : {});
      if (f['Valor do empréstimo']) extras['Valor do empréstimo'] = f['Valor do empréstimo'];
    } else if (layoutTransf) Object.assign(extras, extrasLayoutTransferencia(l, cabNorm), layoutNv ? extrasLayoutNv(l, cabNorm) : {});
    else if (layoutNv) Object.assign(extras, extrasLayoutNv(l, cabNorm));
    let telefone = '';
    if (layoutForn) {
      // o do Nova Vida (higienizado) vem primeiro; depois os telefones do fornecedor, sem repetir
      const brutos = [numeroComDdd(l, col.tel, col.ddd)];
      for (const f of col.fones || []) brutos.push(numeroComDdd(l, f.tel, f.ddd));
      for (let k = 1; k <= MAX_TELEFONES; k++) { const i = cabNorm.indexOf(`telefone ${k}`); if (i >= 0 && i !== col.tel) brutos.push(l[i]); }
      const fones = [...new Set(brutos.map(normalizarTelefone).filter(Boolean))].slice(0, MAX_TELEFONES);
      telefone = fones[0] || '';
      fones.slice(1).forEach((f, i) => { extras[`Telefone ${i + 2}`] = formatarTelefone(f); });
    } else {
      // telefone que não dá para discar (sem DDD, por exemplo) fica visível na ficha
      const telBruto = numeroComDdd(l, col.tel, col.ddd);
      const principal = col.tel >= 0 ? normalizarTelefone(telBruto) : '';
      if (telBruto && !/^0+$/.test(telBruto) && !principal) extras['Telefone (sem DDD)'] = telBruto;
      // todos os telefones da planilha: o primeiro que dá para discar é o principal, os outros vão como Telefone 2, 3…
      const outros = (col.fones || []).map((f) => normalizarTelefone(numeroComDdd(l, f.tel, f.ddd)));
      const fones = [...new Set([principal, ...outros].filter(Boolean))].slice(0, MAX_TELEFONES);
      telefone = fones[0] || '';
      for (const k of Object.keys(extras)) if (/^Telefone \d+$/.test(k)) delete extras[k];
      fones.slice(1).forEach((f, i) => { extras[`Telefone ${i + 2}`] = formatarTelefone(f); });
    }
    const api = retornoApi.get(cpf);
    if (api) {
      // Nova Vida (API): completa a ficha sem sobrescrever o que já veio; telefone com WhatsApp passa na frente
      for (const [k, v] of Object.entries(extrasDaApi(api))) if (extras[k] === undefined) extras[k] = v;
      const fonesApi = [...(api.telefones || [])].sort((a, b) => Number(b.whatsapp) - Number(a.whatsapp)).map((t) => ({ n: normalizarTelefone(t.numero), wa: t.whatsapp })).filter((t) => t.n);
      const atuais = [telefone, ...fonesDosExtras(extras)].map(normalizarTelefone).filter(Boolean);
      const todos = [...new Set([...fonesApi.map((t) => t.n), ...atuais])];
      telefone = todos[0] || telefone;
      for (const k of Object.keys(extras)) if (/^Telefone \d+$/.test(k)) delete extras[k];
      todos.slice(1, MAX_TELEFONES).forEach((f, i) => { extras[`Telefone ${i + 2}`] = formatarTelefone(f); });
      if (fonesApi.some((t) => t.wa && t.n === telefone)) extras['WhatsApp (telefone 1)'] = 'Sim'; else delete extras['WhatsApp (telefone 1)'];
    }
    // linha sem nenhum telefone não sobe como lead novo (quem já está na base só recebe os dados novos)
    if (!paraAtualizar && !telefone && !extras['Telefone (sem DDD)']) {
      vistos.delete(id);
      resumo.semTelefone++; ignorados.push({ linha: i + 1, motivo: 'sem telefone' });
      continue;
    }
    if (paraAtualizar) {
      jaNaBase.push({ id: ultimoIdPorBase.get(idBase) || idBase, cpf });
      atualizacoes.push({ id: ultimoIdPorBase.get(idBase) || idBase, cpf, nome, telefone, extras, mapeado: !!mapa });
      resumo.atualizar++;
      continue;
    }
    const lead = {
      id: idFinal, nome, cpf,
      telefone,
      produtoId, loteId, origem, extras,
      ord: leads.length,
    };
    leads.push(lead);
    porId.set(id, lead);
    resumo.validas++;
  }
  return { mapeado: !!mapa, atualizacoes, jaNaBase, colunas: { nome: cab[col.nome], cpf: cab[col.cpf], tel: col.tel >= 0 ? (col.ddd >= 0 ? `${cab[col.ddd]} + ${cab[col.tel]}` : cab[col.tel]) : null, extras: layoutForn || layoutTransf || layoutNv ? Object.keys(leads[0]?.extras || {}).length : extrasUsados.length }, leads, ignorados, resumo };
}

// ---------- estrutura (planilha de funcionários) ----------
export function lerFuncionarios(linhas) {
  if (!linhas.length) throw new Error('A planilha está vazia.');
  const cab = linhas[0].map((c) => semAcento(limparTexto(c)).toLowerCase());
  const iNome = cab.findIndex((c) => /^nome/.test(c));
  const iLoja = cab.findIndex((c) => /loja|unidade|franquia/.test(c));
  const iCargo = cab.findIndex((c) => /cargo|funcao|perfil/.test(c));
  if (iNome < 0 || iLoja < 0 || iCargo < 0) {
    throw new Error('A planilha precisa ter as colunas Nomes, Loja e Cargo.');
  }
  const pessoas = [];
  const avisos = [];
  const porLoja = new Map();
  for (let i = 1; i < linhas.length; i++) {
    const nome = tituloNome(linhas[i][iNome]);
    const lojaNome = tituloNome(linhas[i][iLoja]);
    const cargo = semAcento(limparTexto(linhas[i][iCargo])).toLowerCase();
    if (!nome && !lojaNome) continue;
    const papel = /supervis/.test(cargo) ? 'supervisor' : /consult/.test(cargo) ? 'consultor' : null;
    if (!nome || !lojaNome || !papel) { avisos.push(`Linha ${i + 1} ignorada (nome, loja ou cargo não reconhecido).`); continue; }
    const lojaId = slug(lojaNome);
    pessoas.push({ nome, lojaNome, lojaId, papel });
    const g = porLoja.get(lojaId) || { nome: lojaNome, supervisores: 0 };
    if (papel === 'supervisor') g.supervisores++;
    porLoja.set(lojaId, g);
  }
  for (const g of porLoja.values()) {
    if (g.supervisores !== 1) avisos.push(`${g.nome}: ${g.supervisores} supervisores (o esperado é 1).`);
  }
  return { pessoas, avisos };
}

export function gerarUsuario(nome, usados = new Set()) {
  const partes = slug(nome).split('-').filter(Boolean);
  const uteis = partes.filter((p) => !PARTICULAS.has(p));
  const primeiro = uteis[0] || partes[0] || 'usuario';
  const ultimo = uteis.length > 1 ? uteis[uteis.length - 1] : '';
  const base = ultimo ? `${primeiro}.${ultimo}` : primeiro;
  let candidato = base;
  let n = 2;
  while (usados.has(candidato)) candidato = `${base}${n++}`;
  return candidato;
}

const ALFABETO_SENHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function gerarSenhaTemporaria(bytesAleatorios, tamanho = 10) {
  const limite = 256 - (256 % ALFABETO_SENHA.length);
  let senha = '';
  while (senha.length < tamanho) {
    for (const b of bytesAleatorios(tamanho * 2)) {
      if (b < limite && senha.length < tamanho) senha += ALFABETO_SENHA[b % ALFABETO_SENHA.length];
    }
  }
  return senha;
}

export function senhaForte(s) {
  return typeof s === 'string' && s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s);
}

// ---------- hierarquia ----------
export function podeGerenciar(ator, alvo) {
  if (!ator || !alvo || ator.ativo === false || ator.id === alvo.id) return false;
  if (ator.role === 'admin') return true;
  if (ator.role === 'diretor') return alvo.role === 'supervisor';
  if (ator.role === 'supervisor') return alvo.role === 'consultor' && !!ator.lojaId && alvo.lojaId === ator.lojaId;
  return false;
}

export function podeEditarLead(ator, lead) {
  if (!ator || ator.ativo === false) return false;
  if (ator.role === 'admin') return true;
  if (ator.role === 'supervisor') return !!ator.lojaId && lead.lojaId === ator.lojaId;
  if (ator.role === 'consultor') return lead.consultorId === ator.id && lead.status !== 'venda';
  return false;
}

// ---------- distribuição ----------
// Lead que vem do Vende Aí com simulação BMG aprovada (CLT) não passa pelo Coordenador:
// cai direto para o supervisor da loja distribuir. Aqui só decide o padrão da tela de importação.
export function envioDiretoPadrao(nomeProduto, origem) {
  const prod = semAcento(String(nomeProduto || '')).trim().toLowerCase();
  const org = semAcento(String(origem || '')).toLowerCase();
  return prod === 'clt' && /vende\s*ai/.test(org);
}

// Para onde cada lead importado vai. destino: '' = fica com o Coordenador; '*' = dividido igual
// entre as lojas (direto para os supervisores); id de loja = todos para essa loja.
// Dono de cada lead quando a importação vai direto para consultores: um de cada vez, em rodízio.
export const rodizio = (total, ids) => (ids.length ? Array.from({ length: total }, (_, i) => ids[i % ids.length]) : []);

export function destinoDosLeads(total, destino, lojaIds) {
  if (!destino) return Array(total).fill(null);
  if (destino !== '*') return Array(total).fill(destino);
  const quant = dividirIgual(total, lojaIds.length);
  return quant.flatMap((q, i) => Array(q).fill(lojaIds[i]));
}

// Mesmo cliente em várias lojas (ex.: CNC): cada loja recebe a sua cópia do lead, para todas tentarem o mesmo cliente.
// A cópia tem id `<id do cliente>_<loja>`; `copiaGrupo` liga as cópias e `copiasLojas` diz em quais lojas elas foram criadas.
export const MOTIVO_VENDA_OUTRA_LOJA = 'Vendido em outra loja';
export function copiasPorLoja(leads, lojaIds) {
  return leads.flatMap((l) => lojaIds.map((lojaId) => ({ ...l, id: `${l.id}_${lojaId}`, copiaGrupo: l.id, copiasLojas: lojaIds, lojaId })));
}
// ids das cópias do mesmo cliente nas OUTRAS lojas (só as que foram criadas de verdade)
export function idsDasOutrasCopias(lead) {
  if (!lead?.copiaGrupo || !Array.isArray(lead.copiasLojas)) return [];
  return lead.copiasLojas.filter((lj) => lj !== lead.lojaId).map((lj) => `${lead.copiaGrupo}_${lj}`);
}

// Loja que só recebe alguns produtos (ex.: só CNC): loja.produtos = ['cnc']. Vazio ou ausente = recebe todos.
export const lojaAceita = (loja, produtoId) => { const p = loja?.produtos; return !Array.isArray(p) || p.length === 0 || p.includes(produtoId); };
export const lojasQueAceitam = (lojas, produtoId) => lojas.filter((l) => lojaAceita(l, produtoId));

// Leads de uma loja que ela não recebe mais (produto fora da lista) e que ainda esperam contato: saem para as outras lojas.
// Indicação não sai (pertence à venda da loja). Divide igual, por produto, entre as lojas ativas que recebem o produto.
export function leadsForaDaLoja(leads, loja) {
  return leads.filter((l) => !l.indicacao && !l.copiaGrupo && l.lojaId === loja.id && l.status === 'novo' && !lojaAceita(loja, l.produtoId));
}
export function redistribuirLeads(leads, lojasAtivasLista, deLojaId) {
  const porProduto = new Map();
  for (const l of leads) { if (!porProduto.has(l.produtoId)) porProduto.set(l.produtoId, []); porProduto.get(l.produtoId).push(l); }
  const destinos = [];
  const semDestino = [];
  let giro = 0; // o rodízio continua de um produto para o outro
  for (const [produtoId, lista] of porProduto) {
    const alvos = lojasAtivasLista.filter((x) => x.id !== deLojaId && x.ativo !== false && lojaAceita(x, produtoId));
    if (!alvos.length) { semDestino.push(...lista); continue; }
    lista.forEach((l) => { destinos.push({ id: l.id, lojaId: alvos[giro++ % alvos.length].id, produtoId }); });
  }
  return { destinos, semDestino };
}

export function dividirIgual(total, partes) {
  if (partes <= 0) return [];
  const base = Math.floor(total / partes);
  const sobra = total % partes;
  return Array.from({ length: partes }, (_, i) => base + (i < sobra ? 1 : 0));
}

export function validarPlano(plano, disponiveis) {
  const soma = {};
  for (const alvo of Object.values(plano)) {
    for (const [prod, q] of Object.entries(alvo)) {
      if (!Number.isInteger(q) || q < 0) return { ok: false, erro: 'Use só números inteiros, sem negativos.' };
      soma[prod] = (soma[prod] || 0) + q;
    }
  }
  for (const [prod, q] of Object.entries(soma)) {
    if (q > (disponiveis[prod] || 0)) return { ok: false, erro: 'Tem produto com mais leads do que o disponível.', produto: prod };
  }
  const total = Object.values(soma).reduce((a, b) => a + b, 0);
  return { ok: total > 0, erro: total > 0 ? null : 'Informe pelo menos 1 lead.', total, soma };
}

export function fatiarDistribuicao(leadsPorProduto, plano, ordemAlvos) {
  const saida = [];
  for (const [prod, lista] of Object.entries(leadsPorProduto)) {
    let pos = 0;
    for (const alvo of ordemAlvos) {
      const q = plano[alvo]?.[prod] || 0;
      for (let i = 0; i < q && pos < lista.length; i++) saida.push({ leadId: lista[pos++].id, alvoId: alvo });
    }
  }
  return saida;
}

// ---------- indicações ----------
// obrigatorias: quantas indicações precisam estar preenchidas (hoje nenhuma, em qualquer produto).
// As demais podem ficar totalmente em branco; se começar a preencher uma, ela precisa estar completa.
export const INDICACOES_OBRIGATORIAS_CLT = 0;
// Indicação opcional para fechar a venda em todos os produtos (se o produto voltar a exigir, é só mudar aqui e nas regras).
export const indicacaoOpcional = (_produtoId) => true;
export const obrigatoriasIndicacao = (produtoId) => (indicacaoOpcional(produtoId) ? INDICACOES_OBRIGATORIAS_CLT : TOTAL_INDICACOES);
// cpfOpcional (hoje em todos os produtos): a indicação pode ir só com o nome; se o CPF for preenchido, precisa ser válido.
export function validarIndicacoes(lista, cpfCliente, obrigatorias = TOTAL_INDICACOES, cpfOpcional = false) {
  const erros = [];
  const itens = [];
  const cpfs = new Set([cpfCliente]);
  for (let i = 0; i < TOTAL_INDICACOES; i++) {
    const it = lista[i] || {};
    const nome = limparTexto(it.nome).slice(0, 120);
    const cpf = normalizarCpf(it.cpf);
    const telBruto = soDigitos(it.telefone);
    const telefone = normalizarTelefone(it.telefone);
    if (i >= obrigatorias && !nome && !soDigitos(it.cpf) && !telBruto) { erros.push(null); itens.push({ nome: '', cpf: '', telefone: '' }); continue; }
    let erro = null;
    if (nome.length < 2) erro = 'Informe o nome.';
    else if (cpfOpcional && !soDigitos(it.cpf)) erro = null;
    else if (!cpfValido(cpf)) erro = 'CPF inválido.';
    else if (cpfs.has(cpf)) erro = cpf === cpfCliente ? 'É o CPF do próprio cliente.' : 'CPF repetido nas indicações.';
    if (!erro && telBruto && !telefone) erro = 'Telefone inválido (use DDD + número).';
    erros.push(erro);
    if (!erro && soDigitos(it.cpf)) cpfs.add(cpf);
    itens.push({ nome, cpf: soDigitos(it.cpf) ? cpf : '', telefone });
  }
  return { ok: erros.every((e) => !e), erros, itens };
}

export function idIndicacao(leadId, n) {
  return `ind_${leadId}_${n}`;
}

// ---------- relatório ----------
export function conversao(vendas, leads) {
  return leads > 0 ? vendas / leads : null;
}
export function formatarPct(v) {
  if (v === null || v === undefined) return '–';
  return `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

const novoTotal = () => ({ leads: 0, vendas: 0 });
function somar(t, lead) {
  t.leads++;
  if (lead.status === 'venda') t.vendas++;
}
const comConv = (t) => ({ ...t, conv: conversao(t.vendas, t.leads) });
const porConv = (a, b) => (b.conv ?? -1) - (a.conv ?? -1) || b.leads - a.leads;

// Base do relatório = leads que o Coordenador distribuiu (indicações ficam de fora
// da conversão para não inflar o resultado; aparecem numa coluna à parte).
export function montarRelatorio(leads, { produtoId = '', loteId = '' } = {}) {
  const passa = (l) => (!produtoId || l.produtoId === produtoId) && (!loteId || l.loteId === loteId);
  const base = leads.filter((l) => !l.indicacao && l.lojaId && passa(l));
  const indic = leads.filter((l) => l.indicacao && l.lojaId && passa(l));

  const geral = novoTotal();
  const produtos = {};
  const lojas = {};
  const consultores = {};
  for (const l of base) {
    somar(geral, l);
    somar((produtos[l.produtoId] ??= novoTotal()), l);
    const lj = (lojas[l.lojaId] ??= { total: novoTotal(), porProduto: {}, indic: novoTotal() });
    somar(lj.total, l);
    somar((lj.porProduto[l.produtoId] ??= novoTotal()), l);
    if (l.consultorId) {
      const c = (consultores[l.consultorId] ??= { lojaId: l.lojaId, total: novoTotal(), indic: novoTotal() });
      somar(c.total, l);
    }
  }
  for (const l of indic) {
    const lj = (lojas[l.lojaId] ??= { total: novoTotal(), porProduto: {}, indic: novoTotal() });
    somar(lj.indic, l);
    if (l.consultorId) {
      const c = (consultores[l.consultorId] ??= { lojaId: l.lojaId, total: novoTotal(), indic: novoTotal() });
      somar(c.indic, l);
    }
  }

  return {
    geral: comConv(geral),
    produtos: Object.entries(produtos).map(([id, t]) => ({ id, ...comConv(t) })).sort(porConv),
    lojas: Object.entries(lojas)
      .map(([id, l]) => ({
        id,
        ...comConv(l.total),
        indic: l.indic,
        porProduto: Object.fromEntries(Object.entries(l.porProduto).map(([p, t]) => [p, comConv(t)])),
      }))
      .sort(porConv),
    consultores: Object.entries(consultores)
      .map(([id, c]) => ({ id, lojaId: c.lojaId, ...comConv(c.total), indic: c.indic }))
      .sort(porConv),
  };
}

// ---------- ranking ----------
// chave: 'lojaId' (ranking de lojas) ou 'consultorId' (ranking de consultores).
// itens: ids que entram no ranking (mesmo sem vendas). desde: 'AAAA-MM-DD' (só conta vendas dessa data em diante) ou ''.
// Ordem: mais vendas; empate -> maior conversão; empate -> mais leads. Quem empata em tudo divide a posição.
export function montarRanking(leads, { chave, itens, produtoId = '', desde = '' }) {
  const mapa = new Map(itens.map((id) => [id, { id, leads: 0, vendas: 0 }]));
  for (const l of leads) {
    if (l.indicacao || !l.lojaId || !l[chave]) continue;
    if (produtoId && l.produtoId !== produtoId) continue;
    const t = mapa.get(l[chave]);
    if (!t) continue;
    t.leads++;
    if (l.status === 'venda' && (!desde || (l.vendaEm || '') >= desde)) t.vendas++;
  }
  const lista = [...mapa.values()].map((t) => ({ ...t, conv: conversao(t.vendas, t.leads) }))
    .sort((a, b) => b.vendas - a.vendas || (b.conv ?? -1) - (a.conv ?? -1) || b.leads - a.leads);
  let pos = 0;
  return lista.map((t, i) => {
    const ant = lista[i - 1];
    if (!ant || ant.vendas !== t.vendas || (ant.conv ?? -1) !== (t.conv ?? -1) || ant.leads !== t.leads) pos = i + 1;
    return { ...t, posicao: pos };
  });
}

export function contarStatus(leads) {
  const r = Object.fromEntries(STATUS.map((s) => [s.id, 0]));
  for (const l of leads) if (l.status in r) r[l.status]++;
  return r;
}

// ---------- distribuição pendente (leads da loja ainda sem consultor) ----------
export const DIAS_ALERTA_VERMELHO = 2;
const msDe = (t) => (typeof t === 'number' ? t : typeof t?.toMillis === 'function' ? t.toMillis() : null);

export function plural(n, singular, pluralTexto) { return `${n} ${n === 1 ? singular : pluralTexto}`; }

// Para cada loja, quantos leads já chegaram mas ainda não foram passados a um consultor,
// e há quantos dias o mais antigo está esperando. Mais atrasadas primeiro.
// "Desde" = quando o Coordenador enviou o lead à loja; se faltar, a data de criação.
export function pendenciasDistribuicao(leads, { agora = Date.now() } = {}) {
  const porLoja = new Map();
  for (const l of leads) {
    if (l.indicacao || !l.lojaId || l.consultorId) continue;
    // enviadoEm existe mas ainda é nulo = gravação acabando de sair daqui: conta como "agora"
    const ms = l.enviadoEm === undefined ? (msDe(l.criadoEm) ?? agora) : (msDe(l.enviadoEm) ?? agora);
    const p = porLoja.get(l.lojaId);
    if (!p) porLoja.set(l.lojaId, { lojaId: l.lojaId, qtd: 1, desde: ms });
    else { p.qtd += 1; if (ms < p.desde) p.desde = ms; }
  }
  return [...porLoja.values()].map((p) => {
    const dias = Math.max(0, Math.floor((agora - p.desde) / MS_DIA));
    return { ...p, dias, nivel: dias >= DIAS_ALERTA_VERMELHO ? 'vermelho' : 'amarelo' };
  }).sort((a, b) => a.desde - b.desde || b.qtd - a.qtd);
}

export function textoPendencia(qtd, dias) {
  const leads = `${plural(qtd, 'lead', 'leads')} sem consultor`;
  if (dias <= 0) return `${leads}, ${qtd === 1 ? 'chegou' : 'chegaram'} hoje`;
  return `${leads}, ${qtd === 1 ? 'parado' : 'parados'} há ${plural(dias, 'dia', 'dias')}`;
}

// ---------- leads que o Coordenador ainda não enviou às lojas (visão do Admin) ----------
// Agrupa por lote os leads sem loja. "Desde" = quando o lote foi importado (criadoEm do lead mais antigo).
export function pendenciasGerente(leads, { agora = Date.now() } = {}) {
  const porLote = new Map();
  for (const l of leads) {
    if (l.indicacao || !l.loteId) continue;
    const g = porLote.get(l.loteId) || { loteId: l.loteId, produtoId: l.produtoId, total: 0, semLoja: 0, desde: Infinity };
    g.total += 1;
    if (!l.lojaId) {
      g.semLoja += 1;
      const ms = msDe(l.criadoEm) ?? agora;
      if (ms < g.desde) g.desde = ms;
    }
    porLote.set(l.loteId, g);
  }
  return [...porLote.values()].filter((g) => g.semLoja > 0).map((g) => {
    const dias = Math.max(0, Math.floor((agora - g.desde) / MS_DIA));
    return { ...g, dias, nivel: dias >= DIAS_ALERTA_VERMELHO ? 'vermelho' : 'amarelo' };
  }).sort((a, b) => a.desde - b.desde || b.semLoja - a.semLoja);
}

// ---------- filtro de data da lista de leads ----------
export const TIPOS_DATA = [
  { id: 'chegada', nome: 'Chegada' },
  { id: 'atualizacao', nome: 'Última atualização' },
  { id: 'venda', nome: 'Venda' },
  { id: 'retorno', nome: 'Retorno agendado' },
];

export const diaLocal = (ms) => new Date(ms).toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso do aparelho

// Dia (AAAA-MM-DD) do lead para o tipo escolhido. "Chegada" é quando o lead chegou para quem está olhando:
// consultor = passado a ele; supervisor = enviado à loja; admin e coordenador = importado.
export function diaDoLead(l, tipo, papel = '') {
  const doTempo = (v) => { const ms = msDe(v); return ms === null ? null : diaLocal(ms); };
  const doTexto = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  if (tipo === 'atualizacao') return doTempo(l.atualizadoEm);
  if (tipo === 'venda') return doTexto(l.vendaEm);
  if (tipo === 'retorno') return doTexto(l.retornarEm);
  const ordem = papel === 'consultor' ? [l.atribuidoEm, l.enviadoEm, l.criadoEm] : papel === 'supervisor' ? [l.enviadoEm, l.criadoEm] : [l.criadoEm];
  // lead passado de um consultor para outro na importação: volta a contar como "chegou hoje" para todos (admin e coordenador também)
  const redistribuido = doTempo(l.redistribuidoEm);
  for (const v of ordem) { const d = doTempo(v); if (d) return redistribuido && redistribuido > d ? redistribuido : d; }
  return redistribuido;
}
// Dia (AAAA-MM-DD) em que o lead foi passado para outro consultor; vazio se nunca foi. Serve para mostrar esses leads primeiro.
export const diaRedistribuido = (l) => { const ms = msDe(l.redistribuidoEm); return ms === null ? '' : diaLocal(ms); };

// de / ate são AAAA-MM-DD (inclusivos); vazio = sem limite. Lead sem a data pedida fica de fora.
export function filtrarPorData(leads, { tipo = 'chegada', de = '', ate = '', papel = '' } = {}) {
  if (!de && !ate) return leads;
  const [ini, fim] = de && ate && de > ate ? [ate, de] : [de, ate];
  return leads.filter((l) => { const d = diaDoLead(l, tipo, papel); return d && (!ini || d >= ini) && (!fim || d <= fim); });
}

// ---------- expiração de lead sem contato ----------
// Lead que continua "Não contatado" por mais tempo que o limite do produto passa a valer como Perdido (Expirado).
// É calculado na hora de mostrar (não grava nada): vale para todos os perfis, sem depender de quem está com o painel aberto.
export const MOTIVO_EXPIRADO = 'Expirado';
export const EXPIRA_CLT_HORAS = 24;

// Limite do produto em horas (0 = não expira). Sem valor cadastrado, o CLT usa 24 h.
export function horasExpiracao(produto) {
  if (!produto) return 0;
  if (Number.isFinite(produto.expiraHoras)) return Math.max(0, Math.floor(produto.expiraHoras));
  return semAcento(String(produto.nome || '')).trim().toLowerCase() === 'clt' ? EXPIRA_CLT_HORAS : 0;
}

// Quando o lead expirou (ms), ou null se não expirou. O relógio começa quando ele chegou ao consultor
// (passado a ele; sem isso, envio à loja; sem isso, importação). Só expira lead intocado e já com consultor.
export function expiradoEm(l, horas, agora = Date.now()) {
  if (!horas || l.status !== 'novo' || !l.consultorId) return null;
  if (l.atualizadoEm || (l.hist && l.hist.length)) return null;
  let ms = null;
  for (const campo of ['atribuidoEm', 'enviadoEm', 'criadoEm']) {
    if (l[campo] === undefined) continue;
    ms = msDe(l[campo]) ?? agora; // nulo = gravação acabando de sair daqui: conta como agora
    break;
  }
  if (ms === null) return null;
  const limite = ms + horas * 3600000;
  return agora >= limite ? limite : null;
}

export function aplicarExpiracao(leads, produtos, agora = Date.now()) {
  const horas = new Map(produtos.map((p) => [p.id, horasExpiracao(p)]));
  return leads.map((l) => {
    const limite = expiradoEm(l, horas.get(l.produtoId), agora);
    return limite === null ? l : { ...l, status: 'perdido', motivo: MOTIVO_EXPIRADO, expirado: true, expiradoEm: limite };
  });
}

// Lista de CPFs para mandar ao Nova Vida (higienização): só CPF válido, sem repetir,
// sem quem já entrou nesse produto há menos de DIAS_BLOQUEIO dias (não paga duas vezes).
export function cpfsParaHigienizar(linhas, { produtoId, existentes = new Set(), ultimaEntrada = new Map(), agora = Date.now() }) {
  if (!linhas.length) throw new Error('A planilha está vazia.');
  const cab = linhas[0].map(normCab);
  let ic = cab.findIndex((c) => c === 'cpf' || c === 'cpf cnpj' || /^cpf( |$)/.test(c));
  let inicio = 1;
  if (ic < 0) { ic = 0; inicio = 0; } // arquivo só com CPFs, sem título
  const cpfs = [];
  const vistos = new Set();
  const resumo = { lidas: 0, invalidos: 0, repetidos: 0, jaNaBase: 0, validos: 0 };
  for (let i = inicio; i < linhas.length; i++) {
    const bruto = linhas[i][ic];
    if (limparTexto(bruto) === '') continue;
    resumo.lidas++;
    const cpf = normalizarCpf(bruto);
    if (!cpfValido(cpf)) { resumo.invalidos++; continue; }
    if (vistos.has(cpf)) { resumo.repetidos++; continue; }
    vistos.add(cpf);
    const id = idLead(produtoId, cpf);
    if (existentes.has(id) || ultimaEntrada.has(id)) {
      const quando = ultimaEntrada.get(id);
      if (!Number.isFinite(quando) || agora - quando < DIAS_BLOQUEIO * MS_DIA) { resumo.jaNaBase++; continue; }
    }
    cpfs.push(cpf);
  }
  resumo.validos = cpfs.length;
  return { cpfs, resumo };
}

// ---------- limpeza de lead antigo ----------
// Depois de LIMPEZA_DIAS dias parado (sem criação nem movimento nesse prazo) o lead de qualquer produto é apagado (menos que o painel carregue à toa).
// Ficam de fora: venda fechada e retorno agendado para o futuro. O CPF apagado vai para uma memória leve
// (cpfsAntigos) por DIAS_BLOQUEIO dias, para a regra de duplicado e o "não cobrar o Nova Vida de novo" continuarem valendo.
export const LIMPEZA_DIAS = 10;
const msDoCampo = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (Number.isFinite(t) ? t : null));

export function leadsParaLimpar(leads, produtos, agora = Date.now()) {
  const limite = agora - LIMPEZA_DIAS * MS_DIA;
  return leads.filter((l) => {
    if (l.status === 'venda') return false;
    const criado = msDoCampo(l.criadoEm);
    if (criado === null) return false;
    const mexido = Math.max(criado, msDoCampo(l.atualizadoEm) ?? 0, Date.parse((l.hist || []).at(-1)?.em) || 0);
    if (mexido >= limite) return false;
    if (l.status === 'retornar' && l.retornarEm) {
      const t = new Date(`${l.retornarEm}T${l.retornarHora || '00:00'}:00`).getTime();
      if (Number.isFinite(t) && t > agora) return false;
    }
    return true;
  });
}

// Registros de memória (um por CPF+produto, com a entrada mais recente) para os leads que serão apagados.
export function memoriaDosApagados(leads) {
  const mapa = new Map();
  for (const l of leads) {
    if (!l.produtoId || !l.cpf) continue;
    const id = idLead(l.produtoId, l.cpf);
    const entrou = msDoCampo(l.criadoEm);
    if (entrou === null) continue;
    const atual = mapa.get(id);
    if (atual && atual.entrouEm >= entrou) continue;
    const reg = { cpf: l.cpf, produtoId: l.produtoId, entrouEm: entrou };
    const hig = msDoCampo(l.higienizadoEm);
    if (hig !== null) { reg.higienizadoEm = hig; if (l.nvStatus) reg.nvStatus = String(l.nvStatus); }
    mapa.set(id, reg);
  }
  return mapa;
}
