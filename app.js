// app.js — Painel de Leads da Rede Confia (lojas Help).
// Tela + conversa com o Firebase. As regras de negócio ficam em logic.js.
// IMPORTANTE: quem protege os dados é o arquivo firestore.rules; esta tela só esconde o que a pessoa não pode usar.

import { firebaseConfig } from './firebase-config.js?v=20261230b';
import * as L from './logic.js?v=20261230b';
import { lerXlsx } from './xlsx.js?v=20261230b';
import { iniciarRede } from './fundo.js?v=20261230b';
import { bmgApi } from './bmg-config.js?v=20261230b';
import { blocoBmg } from './bmg.js?v=20261230b';
import { nvApi } from './nv-config.js?v=20261230b';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  initializeAuth, browserSessionPersistence, inMemoryPersistence, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, signOut, onAuthStateChanged, updatePassword,
  reauthenticateWithCredential, EmailAuthProvider,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, onSnapshot, query, where, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const raiz = document.getElementById('app');
const DOMINIO_INTERNO = 'painel-help.invalid'; // e-mail fictício: ninguém recebe nada nele
const INATIVIDADE_MS = 30 * 60 * 1000;
const LINHAS_POR_PAGINA = 100;
const TAMANHO_LOTE_ESCRITA = 400;

const estado = {
  me: null, bootstrap: false,
  produtos: [], lojas: [], usuarios: [], lotes: [], plura: undefined,
  leadsMap: new Map(), leadsCache: null, leadsPronto: false,
  aba: 'leads',
  f: { ordem: '', status: '', produto: '', consultor: '', loja: '', busca: '', dataTipo: 'chegada', de: '', ate: '', limite: LINHAS_POR_PAGINA },
  dist: { modo: 'lojas', loja: '', lote: '', fonte: '', plano: {} },
  rel: { produto: '', lote: '' },
  rank: { produto: '', periodo: 'mes', modo: 'lojas' },
  painel: { mes: '', status: '', limite: 10 }, abriuPainel: false,
  cobranca: null, cobrancas: new Map(), nExpirados: 0,
  roteiros: [], rot: { id: null, pagina: 1, busca: '', paginas: null, chave: '', carregando: false, erro: false },
  desinscrever: [], modais: 0, renderPendente: false, timerInatividade: null,
};

let app; let auth; let db; let appSec; let authSec;

// ---------- utilidades de tela ----------
function h(tag, props = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = Boolean(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}
function limpar(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function carregandoLogo(texto = 'Carregando…') {
  return h('div', { class: 'carregando', role: 'status' },
    h('div', { class: 'carregando-logo' }, h('img', { src: 'img/logo-rc.png', alt: 'Rede Confia' })),
    h('span', { text: texto }));
}
function hoje() { return new Date().toLocaleDateString('sv-SE'); }
function agoraBr() { return new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
function hex(n) { return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join(''); }
function bytesAleatorios(n) { return crypto.getRandomValues(new Uint8Array(n)); }

function aviso(msg, tipo = '') {
  const t = h('div', { class: `toast ${tipo}`, role: 'status', text: msg });
  document.getElementById('avisos').append(t);
  setTimeout(() => t.remove(), tipo === 'erro' ? 6000 : 3500);
}

function campo(rotulo, input, dica) {
  const id = `c${hex(4)}`;
  input.id = id;
  return h('div', {}, h('label', { for: id, text: rotulo }), input, dica ? h('p', { class: 'dica', text: dica }) : null);
}

function abrirModal(titulo, conteudo, { largo = false, fechavel = true } = {}) {
  estado.modais++;
  const fundo = h('div', { class: 'fundo-modal' });
  const caixa = h('div', { class: `modal${largo ? ' largo' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo });
  const fechar = () => {
    if (!fundo.isConnected) return;
    fundo.remove();
    document.removeEventListener('keydown', teclas);
    estado.modais--;
    if (estado.renderPendente) agendarRender();
  };
  const teclas = (e) => { if (e.key === 'Escape' && fechavel) fechar(); };
  document.addEventListener('keydown', teclas);
  caixa.append(h('header', {}, h('h2', { text: titulo }), fechavel ? h('button', { class: 'btn sec peq', 'aria-label': 'Fechar', onclick: fechar, text: 'Fechar' }) : null), conteudo);
  fundo.append(caixa);
  document.body.append(fundo);
  caixa.querySelector('input,select,textarea,button.btn')?.focus();
  return { fechar, caixa };
}

function confirmar(titulo, texto, rotulo = 'Confirmar', perigo = false) {
  return new Promise((resolve) => {
    let m;
    const fim = (v) => { m.fechar(); resolve(v); };
    m = abrirModal(titulo, h('div', {},
      h('p', { text: texto }),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: () => fim(false), text: 'Cancelar' }),
        h('button', { class: `btn${perigo ? ' perigo' : ''}`, onclick: () => fim(true), text: rotulo }))));
  });
}

function confirmarDigitando(titulo, texto, palavra) {
  return new Promise((resolve) => {
    let m;
    const fim = (v) => { m.fechar(); resolve(v); };
    const entrada = h('input', { type: 'text', autocomplete: 'off', 'aria-label': `Digite ${palavra} para confirmar` });
    const ok = h('button', { class: 'btn perigo', disabled: true, onclick: () => fim(true), text: 'Excluir' });
    entrada.addEventListener('input', () => { ok.disabled = entrada.value.trim() !== palavra; });
    m = abrirModal(titulo, h('div', {},
      h('p', { text: texto }),
      campo(`Digite ${palavra} para confirmar`, entrada),
      h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: () => fim(false), text: 'Cancelar' }), ok)));
  });
}

function mostrarSenha(titulo, itens) {
  const linhas = itens.map((i) => `${i.nome};${i.usuario};${i.senha}`);
  const corpo = h('div', {},
    h('p', { text: 'Entregue cada senha provisória pessoalmente. Ela aparece só agora e precisa ser trocada no primeiro acesso.' }),
    h('div', { class: 'tabela-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', { text: 'Nome' }), h('th', { text: 'Usuário' }), h('th', { text: 'Senha provisória' }))),
      h('tbody', {}, itens.map((i) => h('tr', {}, h('td', { text: i.nome }), h('td', { text: i.usuario }), h('td', {}, h('span', { class: 'senha', text: i.senha }))))))),
    h('div', { class: 'acoes' },
      h('button', {
        class: 'btn sec',
        onclick: () => baixarCsv('acessos.csv', ['Nome;Usuário;Senha provisória', ...linhas.map((l) => L.linhaCsv(l.split(';')))]),
        text: 'Baixar lista (CSV)',
      }),
      h('button', {
        class: 'btn', text: 'Copiar',
        onclick: async () => { try { await navigator.clipboard.writeText(['Nome\tUsuário\tSenha provisória', ...itens.map((i) => `${i.nome}\t${i.usuario}\t${i.senha}`)].join('\n')); aviso('Copiado.'); } catch { aviso('Não consegui copiar. Selecione e copie à mão.', 'erro'); } },
      })));
  abrirModal(titulo, corpo, { largo: itens.length > 1 });
}

function baixarCsv(nome, linhas) {
  const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: nome });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function lerArquivoTabela(arquivo) {
  if (!arquivo) throw new Error('Escolha um arquivo.');
  if (arquivo.size > 25 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo 25 MB).');
  const nome = arquivo.name.toLowerCase();
  if (nome.endsWith('.xlsx')) return lerXlsx(await arquivo.arrayBuffer());
  if (nome.endsWith('.csv') || nome.endsWith('.txt')) {
    const buf = await arquivo.arrayBuffer();
    let texto = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(buf);
    return L.parseCsv(texto);
  }
  throw new Error('Use um arquivo .xlsx ou .csv (se for .xls, abra no Excel e salve como .xlsx).');
}

// ---------- dados derivados ----------
const leadsLista = () => (estado.leadsCache ??= L.aplicarExpiracao([...estado.leadsMap.values()], estado.produtos));
const nomeProduto = (id) => estado.produtos.find((p) => p.id === id)?.nome || id;
const nomeLoja = (id) => estado.lojas.find((l) => l.id === id)?.nome || (id ? id : '—');
const usuarioPorId = (id) => estado.usuarios.find((u) => u.id === id);
const nomeUsuario = (id) => usuarioPorId(id)?.nome || (id ? id : '—');
const supervisorDaLoja = (lojaId) => estado.usuarios.find((u) => u.role === 'supervisor' && u.lojaId === lojaId && u.ativo);
const produtosAtivos = () => estado.produtos.filter((p) => p.ativo !== false);
const lojasAtivas = () => estado.lojas.filter((l) => l.ativo !== false);
// quem pode receber leads na loja: os consultores e o próprio supervisor (que também vende)
const consultoresDaLoja = (lojaId) => estado.usuarios.filter((u) => (u.role === 'consultor' || u.role === 'supervisor') && u.lojaId === lojaId && u.ativo);
const nomeVendedor = (u) => (u.role === 'supervisor' ? `${u.nome} (supervisor)` : u.nome);
// consultores ativos + supervisores que têm leads próprios (para filtros, ranking e relatório)
function vendedoresAtivos(filtro = () => true) {
  const comLeads = new Set(leadsLista().map((l) => l.consultorId).filter(Boolean));
  return estado.usuarios.filter((u) => u.ativo && filtro(u) && (u.role === 'consultor' || (u.role === 'supervisor' && comLeads.has(u.id))));
}
const ehAdmin = () => estado.me?.role === 'admin';
const ehDiretor = () => estado.me?.role === 'diretor';
const ehSupervisor = () => estado.me?.role === 'supervisor';
const ehConsultor = () => estado.me?.role === 'consultor';
const verTudo = () => ehAdmin() || ehDiretor();
const rotuloStatus = (id) => L.STATUS.find((s) => s.id === id)?.nome || id;
const descStatus = (id) => L.STATUS.find((s) => s.id === id)?.desc || '';
const dataBr = (iso) => (iso || '').split('-').reverse().join('/');
// Retorno agendado: data e hora combinadas com o cliente
const retornoMs = (l) => (l.status === 'retornar' && l.retornarEm ? new Date(`${l.retornarEm}T${l.retornarHora || '00:00'}:00`).getTime() : null);
function rotuloLead(l) {
  if (l.status === 'perdido' && l.motivo === L.MOTIVO_EXPIRADO) return `${rotuloStatus('perdido')} · ${L.MOTIVO_EXPIRADO}`;
  const t = retornoMs(l);
  if (t === null) return rotuloStatus(l.status);
  const agora = Date.now();
  const aviso = t <= agora ? ' · atrasado' : l.retornarEm === hoje() ? ' · hoje' : '';
  return `Retorno agendado · ${dataBr(l.retornarEm)}${l.retornarHora ? ` ${l.retornarHora}` : ''}${aviso}`;
}

// ---------- inicialização ----------
function configurado() {
  return Boolean(firebaseConfig?.apiKey) && !String(firebaseConfig.apiKey).startsWith('COLE');
}

function telaSemConfig() {
  limpar(raiz);
  raiz.append(h('div', { class: 'centro' }, h('div', { class: 'cartao' },
    h('h2', { text: 'Falta ligar o painel ao Firebase' }),
    h('p', { text: 'Abra o arquivo firebase-config.js, cole os dados do seu projeto Firebase e publique de novo. O passo a passo está no LEIA-ME.' }))));
}

async function iniciar() {
  if (!configurado()) { telaSemConfig(); return; }
  app = initializeApp(firebaseConfig);
  auth = initializeAuth(app, { persistence: browserSessionPersistence });
  db = getFirestore(app);
  appSec = initializeApp(firebaseConfig, 'secundario');
  authSec = initializeAuth(appSec, { persistence: inMemoryPersistence });

  onAuthStateChanged(auth, async (user) => {
    if (estado.bootstrap) return;
    if (!user) { encerrarDados(); await telaEntrada(); return; }
    await iniciarSessao(user);
  });
}

async function telaEntrada(mensagem = '') {
  let setupFeito = true;
  try {
    setupFeito = (await getDoc(doc(db, 'config', 'setup'))).exists();
  } catch {
    mensagem = mensagem || 'Não consegui falar com o Firebase. Confira a configuração e se as regras foram publicadas.';
  }
  if (!setupFeito) telaPrimeiroAcesso(); else telaLogin(mensagem);
}

function telaLogin(mensagem = '') {
  limpar(raiz);
  const erro = h('div', { class: 'erro', role: 'alert', hidden: !mensagem, text: mensagem });
  const usuario = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const senha = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const botao = h('button', { class: 'btn', type: 'submit', text: 'Entrar' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      botao.disabled = true;
      erro.hidden = true;
      try {
        await entrar(usuario.value, senha.value);
      } catch (err) {
        erro.textContent = err.mensagem || 'Usuário ou senha incorretos.';
        erro.hidden = false;
        botao.disabled = false;
      }
    },
  },
  campo('Usuário', usuario), campo('Senha', senha), erro, h('div', { style: 'margin-top:16px' }, botao),
  h('p', { class: 'dica', text: 'Esqueceu a senha? Peça para o seu supervisor redefinir.' }));
  montarEntrada(h('div', { class: 'cartao' }, form));
  usuario.focus();
}

// Tela de entrada: à esquerda a rede animada da Rede Confia; à direita o cartão (login ou primeiro acesso).
function montarEntrada(cartao) {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const hero = h('section', { class: 'hero', 'aria-label': 'Rede Confia' },
    canvas,
    h('img', { class: 'hero-logo', src: 'img/logo-rc.png', alt: 'Rede Confia' }),
    h('p', { class: 'hero-dica', text: 'Toque na tela e envie leads para as lojas' }));
  raiz.append(h('div', { class: 'entrada' }, hero,
    h('div', { class: 'entrada-form' }, h('div', { class: 'centro' },
      h('div', { class: 'logo' }, h('img', { src: 'logo.png', alt: 'Help – Loja de Crédito' })), cartao))));
  iniciarRede(canvas, { marca: 'img/marca-rc.png?v=2' });
}

async function entrar(usuarioBruto, senha) {
  const usuario = String(usuarioBruto).trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,40}$/.test(usuario) || !senha) throw new Error('invalido');
  const login = await getDoc(doc(db, 'logins', usuario));
  if (!login.exists()) throw new Error('invalido');
  try {
    await signInWithEmailAndPassword(auth, login.data().email, senha);
  } catch (e) {
    if (String(e.code).includes('too-many-requests')) throw Object.assign(new Error('x'), { mensagem: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
    if (String(e.code).includes('network')) throw Object.assign(new Error('x'), { mensagem: 'Sem conexão. Tente de novo.' });
    throw new Error('invalido');
  }
}

function telaPrimeiroAcesso() {
  limpar(raiz);
  const erro = h('div', { class: 'erro', role: 'alert', hidden: true });
  const nome = h('input', { type: 'text', required: true, autocomplete: 'name' });
  const usuario = h('input', { type: 'text', required: true, autocapitalize: 'none', value: 'admin' });
  const senha = h('input', { type: 'password', required: true, autocomplete: 'new-password' });
  const senha2 = h('input', { type: 'password', required: true, autocomplete: 'new-password' });
  const botao = h('button', { class: 'btn', type: 'submit', text: 'Criar administrador' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      erro.hidden = true;
      const u = usuario.value.trim().toLowerCase();
      if (L.limparTexto(nome.value).length < 2) return falha('Informe o seu nome.');
      if (!/^[a-z0-9._-]{2,40}$/.test(u)) return falha('Usuário: use só letras minúsculas, números, ponto ou traço.');
      if (!L.senhaForte(senha.value)) return falha('A senha precisa ter 8 ou mais caracteres, com letras e números.');
      if (senha.value !== senha2.value) return falha('As senhas não conferem.');
      botao.disabled = true;
      estado.bootstrap = true;
      try {
        const email = `${u}.${hex(4)}@${DOMINIO_INTERNO}`;
        const cred = await createUserWithEmailAndPassword(auth, email, senha.value);
        const uid = cred.user.uid;
        const b = writeBatch(db);
        b.set(doc(db, 'usuarios', uid), { id: u, nome: L.limparTexto(nome.value), usuario: u, role: 'admin', lojaId: null, ativo: true, mustChange: false, criadoEm: serverTimestamp() });
        b.set(doc(db, 'config', 'setup'), { feito: true, em: serverTimestamp() });
        b.set(doc(db, 'logins', u), { email, uid });
        await b.commit();
        estado.bootstrap = false;
        await iniciarSessao(cred.user);
      } catch (err) {
        console.error('primeiro acesso', err?.code || err);
        estado.bootstrap = false;
        try { await signOut(auth); } catch { /* sem sessão para encerrar */ }
        falha('Não consegui criar. Confira se as regras do Firestore foram publicadas e tente de novo.');
        botao.disabled = false;
      }
      return undefined;
    },
  },
  campo('Seu nome', nome), campo('Usuário', usuario), campo('Senha', senha, 'Mínimo de 8 caracteres, com letras e números.'), campo('Repita a senha', senha2), erro,
  h('div', { style: 'margin-top:16px' }, botao));
  function falha(msg) { erro.textContent = msg; erro.hidden = false; }
  montarEntrada(h('div', { class: 'cartao' }, h('h2', { text: 'Primeiro acesso' }), h('p', { class: 'dica', text: 'Crie agora o administrador do painel. Esta tela só aparece uma vez.' }), form));
}

async function iniciarSessao(user) {
  try {
    const snap = await getDoc(doc(db, 'usuarios', user.uid));
    if (!snap.exists() || snap.data().ativo !== true) {
      await signOut(auth);
      telaLogin('Seu acesso não está liberado. Fale com o seu supervisor.');
      return;
    }
    estado.me = { ...snap.data(), uid: user.uid };
    if (estado.me.mustChange) await trocarSenhaObrigatoria();
    const msAcesso = typeof snap.data().ultimoAcesso?.toMillis === 'function' ? snap.data().ultimoAcesso.toMillis() : null;
    // no máximo 1 gravação por dia: só registra se o último registro não for de hoje
    if (estado.me.role !== 'integracao' && (msAcesso === null || L.diaLocal(msAcesso) !== hoje())) updateDoc(doc(db, 'usuarios', user.uid), { ultimoAcesso: serverTimestamp() }).catch((e) => console.error('ultimoAcesso', e?.code || e));
    estado.aba = abasDoPerfil()[0];
    iniciarDados();
    telaApp();
    reiniciarInatividade();
  } catch (e) {
    console.error('sessão', e?.code || e);
    try { await signOut(auth); } catch { /* ignora */ }
    telaLogin('Não consegui abrir o seu acesso. Tente de novo.');
  }
}

function reiniciarInatividade() {
  clearTimeout(estado.timerInatividade);
  if (!estado.me) return;
  estado.timerInatividade = setTimeout(() => sair('Sessão encerrada por inatividade.'), INATIVIDADE_MS);
}
['click', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (estado.me) reiniciarInatividade(); }, { passive: true }));

async function sair(msg = '') {
  clearTimeout(estado.timerInatividade);
  encerrarDados();
  estado.me = null;
  try { await signOut(auth); } catch { /* ignora */ }
  if (msg) telaLogin(msg);
}

function encerrarDados() {
  clearInterval(estado.timerLembretes); estado.timerLembretes = null;
  document.querySelectorAll('#avisos .lembrete, #avisos .toast').forEach((e) => e.remove());
  estado.cobranca = null; estado.cobrancas = new Map(); estado.abriuPainel = false;
  estado.desinscrever.forEach((f) => f());
  estado.desinscrever = [];
  estado.leadsMap = new Map();
  estado.leadsCache = null;
  estado.leadsPronto = false;
  estado.produtos = []; estado.lojas = []; estado.usuarios = []; estado.lotes = []; estado.roteiros = []; estado.plura = undefined;
  estado.rot = { id: null, pagina: 1, busca: '', paginas: null, chave: '', carregando: false, erro: false };
}

// ---------- troca de senha ----------
function trocarSenhaObrigatoria() {
  return new Promise((resolve) => {
    const erro = h('div', { class: 'erro', hidden: true, role: 'alert' });
    const nova = h('input', { type: 'password', autocomplete: 'new-password', required: true });
    const rep = h('input', { type: 'password', autocomplete: 'new-password', required: true });
    const botao = h('button', { class: 'btn', type: 'submit', text: 'Salvar nova senha' });
    let m;
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        erro.hidden = true;
        if (!L.senhaForte(nova.value)) { erro.textContent = 'A senha precisa ter 8 ou mais caracteres, com letras e números.'; erro.hidden = false; return; }
        if (nova.value !== rep.value) { erro.textContent = 'As senhas não conferem.'; erro.hidden = false; return; }
        botao.disabled = true;
        try {
          await updatePassword(auth.currentUser, nova.value);
          await updateDoc(doc(db, 'usuarios', estado.me.uid), { mustChange: false });
          estado.me.mustChange = false;
          m.fechar();
          resolve();
        } catch (err) {
          console.error('troca de senha', err?.code || err);
          erro.textContent = 'Não consegui trocar a senha. Saia e entre de novo.';
          erro.hidden = false;
          botao.disabled = false;
        }
      },
    }, h('p', { text: `Olá, ${estado.me.nome}. Antes de continuar, crie a sua senha pessoal.` }),
    campo('Nova senha', nova, 'Mínimo de 8 caracteres, com letras e números.'), campo('Repita a nova senha', rep), erro, h('div', { class: 'acoes' }, botao));
    m = abrirModal('Crie a sua senha', form, { fechavel: false });
  });
}

function abrirAlterarSenha() {
  const erro = h('div', { class: 'erro', hidden: true, role: 'alert' });
  const atual = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const nova = h('input', { type: 'password', autocomplete: 'new-password', required: true });
  const rep = h('input', { type: 'password', autocomplete: 'new-password', required: true });
  const botao = h('button', { class: 'btn', type: 'submit', text: 'Salvar' });
  let m;
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      erro.hidden = true;
      if (!L.senhaForte(nova.value)) { erro.textContent = 'A nova senha precisa ter 8 ou mais caracteres, com letras e números.'; erro.hidden = false; return; }
      if (nova.value !== rep.value) { erro.textContent = 'As senhas não conferem.'; erro.hidden = false; return; }
      botao.disabled = true;
      try {
        await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, atual.value));
        await updatePassword(auth.currentUser, nova.value);
        m.fechar();
        aviso('Senha alterada.');
      } catch (err) {
        erro.textContent = String(err.code).includes('wrong-password') || String(err.code).includes('invalid-credential') ? 'A senha atual está incorreta.' : 'Não consegui trocar a senha. Tente de novo.';
        erro.hidden = false;
        botao.disabled = false;
      }
    },
  }, campo('Senha atual', atual), campo('Nova senha', nova), campo('Repita a nova senha', rep), erro, h('div', { class: 'acoes' }, botao));
  m = abrirModal('Alterar minha senha', form);
}

// ---------- dados em tempo real ----------
function ouvir(consulta, aoReceber, silencioso = false) {
  const cancelar = onSnapshot(consulta, aoReceber, (err) => {
    console.error('leitura', err?.code || err);
    if (!silencioso) aviso('Sem permissão ou sem conexão para carregar alguns dados.', 'erro');
  });
  estado.desinscrever.push(cancelar);
}
const docsComId = (snap) => snap.docs.map((d) => ({ _uid: d.id, id: d.id, ...d.data() }));

// ---------- limpeza de lead antigo + memória de CPFs apagados ----------
// Só o administrador apaga. O CPF apagado fica em cpfsAntigos por L.DIAS_BLOQUEIO dias (regra de duplicado e "não cobrar de novo").
const msDe30Dias = L.DIAS_BLOQUEIO * 86400000;
let memoriaCache = { em: 0, mapa: new Map() };
async function carregarMemoriaCpfs() {
  if (!ehAdmin()) return new Map();
  if (Date.now() - memoriaCache.em < 60000) return memoriaCache.mapa;
  const mapa = new Map();
  try {
    const s = await getDocs(query(collection(db, 'cpfsAntigos'), where('entrouEm', '>=', Date.now() - msDe30Dias)));
    s.forEach((d) => { const v = d.data(); if (Number.isFinite(v.entrouEm)) mapa.set(d.id, v); });
    memoriaCache = { em: Date.now(), mapa };
  } catch (e) { console.error('memória de CPFs', e?.code || e); }
  return mapa;
}
// junta a memória no "quando cada CPF entrou por último"; devolve os CPFs que só existem na memória (sem lead para atualizar)
function mesclarMemoria(ultimaEntrada, memoria) {
  const semDocumento = new Set();
  const comLead = new Set();
  for (const l of leadsLista()) { comLead.add(l.id); if (l.produtoId && l.cpf) comLead.add(L.idLead(l.produtoId, l.cpf)); }
  for (const [k, v] of memoria) {
    if (!(ultimaEntrada.get(k) >= v.entrouEm)) ultimaEntrada.set(k, v.entrouEm);
    if (!comLead.has(k)) semDocumento.add(k);
  }
  return semDocumento;
}
async function limparLeadsAntigos() {
  if (!ehAdmin() || estado.limpezaFeita) return;
  estado.limpezaFeita = true;
  try {
    const alvo = L.leadsParaLimpar([...estado.leadsMap.values()], estado.produtos);
    let apagados = 0;
    if (alvo.length) {
      const POR_LOTE = 150; // cada lead gasta 2 escritas (apaga o lead + guarda o CPF)
      for (let i = 0; i < alvo.length; i += POR_LOTE) {
        const parte = alvo.slice(i, i + POR_LOTE);
        const lote = writeBatch(db);
        const regs = L.memoriaDosApagados(parte);
        for (const [id, reg] of regs) lote.set(doc(db, 'cpfsAntigos', id), { ...reg, apagadoEm: serverTimestamp() });
        for (const l of parte) lote.delete(doc(db, 'leads', l.id));
        await lote.commit();
        apagados += parte.length;
      }
    }
    // limpa da memória o que passou de 30 dias
    const velhos = await getDocs(query(collection(db, 'cpfsAntigos'), where('entrouEm', '<', Date.now() - msDe30Dias)));
    const docsVelhos = velhos.docs;
    for (let i = 0; i < docsVelhos.length; i += 400) {
      const lote = writeBatch(db);
      docsVelhos.slice(i, i + 400).forEach((d) => lote.delete(d.ref));
      await lote.commit();
    }
    memoriaCache = { em: 0, mapa: new Map() };
    if (apagados) aviso(`Limpei ${apagados} lead(s) parados há mais de ${L.LIMPEZA_DIAS} dias (vendas e retornos agendados ficam).`);
  } catch (e) {
    console.error('limpeza', e?.code || e); // tenta de novo na próxima vez que o admin abrir o painel
  }
}

function iniciarDados() {
  const me = estado.me;
  ouvir(collection(db, 'produtos'), (s) => {
    estado.produtos = docsComId(s).sort((a, b) => (a.ordem ?? 99) - (b.ordem ?? 99));
    estado.leadsCache = null; // o limite de expiração vem do produto
    if (ehAdmin() && s.empty) semearProdutos();
    agendarRender();
  });
  ouvir(collection(db, 'lojas'), (s) => { estado.lojas = docsComId(s).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')); agendarRender(); });
  const usuariosConsulta = verTudo() ? collection(db, 'usuarios') : ehSupervisor() ? query(collection(db, 'usuarios'), where('lojaId', '==', me.lojaId)) : null;
  if (usuariosConsulta) {
    ouvir(usuariosConsulta, (s) => {
      // em usuários, "id" é o nome de usuário (estável); o id do documento fica em _uid
      estado.usuarios = s.docs.map((d) => ({ ...d.data(), _uid: d.id })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      agendarRender();
    });
  }
  ouvir(collection(db, 'roteiros'), (s) => { estado.roteiros = docsComId(s).sort((x, y) => x.titulo.localeCompare(y.titulo, 'pt-BR')); agendarRender(); });
  // cobranças de distribuição (silencioso: se as regras ainda não foram publicadas, o painel segue normal)
  if (verTudo()) {
    ouvir(collection(db, 'cobrancas'), (s) => { estado.cobrancas = new Map(docsComId(s).map((c) => [c.lojaId, c])); agendarRender(); }, true);
  } else if (ehSupervisor() && me.lojaId) {
    ouvir(query(collection(db, 'cobrancas'), where('lojaId', '==', me.lojaId)), (s) => { estado.cobranca = docsComId(s)[0] || null; atualizarCobranca(); }, true);
  }
  // andamento da busca automática na Plura (silencioso: antes de ligar o robô o documento nem existe)
  if (ehAdmin()) ouvir(doc(db, 'config', 'plura'), (s) => { estado.plura = s.exists() ? s.data() : null; agendarRender(); }, true);
  if (verTudo()) ouvir(collection(db, 'lotes'), (s) => { estado.lotes = docsComId(s).sort((a, b) => (a.id < b.id ? 1 : -1)); agendarRender(); });
  const leadsConsulta = verTudo() ? collection(db, 'leads')
    : ehSupervisor() ? query(collection(db, 'leads'), where('lojaId', '==', me.lojaId))
      : query(collection(db, 'leads'), where('consultorId', '==', me.id));
  ouvir(leadsConsulta, (s) => {
    for (const ch of s.docChanges()) {
      if (ch.type === 'removed') estado.leadsMap.delete(ch.doc.id);
      else estado.leadsMap.set(ch.doc.id, { id: ch.doc.id, ...ch.doc.data() });
    }
    estado.leadsCache = null;
    estado.leadsPronto = true;
    iniciarLembretes();
    agendarRender();
    if (ehAdmin() && !estado.limpezaFeita && !s.metadata?.fromCache) limparLeadsAntigos();
  });
}

// ---------- lembretes de "Retorno agendado" ----------
function pedirPermissaoAvisos() {
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch { /* sem suporte */ }
}
const chaveAviso = (l) => `${l.id}|${l.retornarEm}|${l.retornarHora || ''}`;
function jaAvisado(l) { try { return (JSON.parse(localStorage.getItem('avisadosRetorno') || '[]')).includes(chaveAviso(l)); } catch { return false; } }
function marcarAvisado(l) {
  try { const v = JSON.parse(localStorage.getItem('avisadosRetorno') || '[]'); v.push(chaveAviso(l)); localStorage.setItem('avisadosRetorno', JSON.stringify(v.slice(-300))); } catch { /* sem armazenamento: avisa de novo no próximo ciclo */ }
}
function apito() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)();
    const o = c.createOscillator(); const g = c.createGain();
    o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = 0.08;
    o.start(); setTimeout(() => { o.stop(); c.close(); }, 350);
  } catch { /* o navegador pode bloquear som sem clique prévio */ }
}
function meuRetorno(l) {
  const me = estado.me;
  if (!me || l.status !== 'retornar') return false;
  if (me.role === 'consultor') return l.consultorId === me.id;
  if (me.role === 'supervisor') return l.lojaId === me.lojaId && (!l.consultorId || l.consultorId === me.id);
  return false;
}
function verificarRetornos() {
  if (!estado.me || !estado.leadsPronto) return;
  const vencidos = leadsLista().filter((l) => meuRetorno(l) && retornoMs(l) !== null && retornoMs(l) <= Date.now() && !jaAvisado(l))
    .sort((x, y) => retornoMs(x) - retornoMs(y));
  vencidos.slice(0, 5).forEach((l) => {
    marcarAvisado(l);
    const titulo = 'Hora do retorno';
    const texto = `${l.nome}${l.telefone ? ` · ${L.formatarTelefone(l.telefone)}` : ''} (marcado para ${dataBr(l.retornarEm)} ${l.retornarHora || ''})`.trim();
    const cartao = h('div', { class: 'lembrete', role: 'alert' },
      h('strong', { text: titulo }), h('span', { text: texto }),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn peq', text: 'Abrir ficha', onclick: () => { cartao.remove(); abrirFicha(l.id); } }),
        h('button', { class: 'btn sec peq', text: 'Dispensar', onclick: () => cartao.remove() })));
    document.getElementById('avisos').append(cartao);
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(titulo, { body: texto, tag: chaveAviso(l) }); } catch { /* sem suporte */ }
  });
  if (vencidos.length > 5) aviso(`Mais ${vencidos.length - 5} retornos esperando. Veja em Leads ("Retorno agendado").`);
  if (vencidos.length) apito();
}
function tiquePainel() {
  verificarRetornos(); atualizarFaixa(); atualizarCobranca();
  // com o painel aberto, lead que acabou de passar do prazo de contato vira Perdido (Expirado) sem precisar recarregar
  estado.leadsCache = null;
  const n = leadsLista().reduce((t, l) => t + (l.expirado ? 1 : 0), 0);
  if (n !== estado.nExpirados) { estado.nExpirados = n; agendarRender(); }
}
function iniciarLembretes() {
  if (estado.timerLembretes) { tiquePainel(); return; }
  estado.timerLembretes = setInterval(tiquePainel, 20000);
  tiquePainel();
}

// ---------- distribuição pendente: faixa do supervisor, aviso de cobrança e quadro do coordenador ----------
function minhaPendencia() {
  if (!ehSupervisor() || !estado.leadsPronto || !estado.me.lojaId) return null;
  return L.pendenciasDistribuicao(leadsLista()).find((p) => p.lojaId === estado.me.lojaId) || null;
}

// Faixa fixa no topo (supervisor): fica até os leads da loja terem consultor.
function atualizarFaixa() {
  const el = document.getElementById('faixa-pend');
  if (!el) return;
  const p = estado.aba === 'distribuir' ? null : minhaPendencia();
  if (!p) { el.className = ''; el.hidden = true; limpar(el); return; }
  const chave = `${p.qtd}|${p.dias}`;
  if (el.dataset.chave === chave && !el.hidden) return;
  el.dataset.chave = chave;
  el.hidden = false;
  el.className = `faixa-pend ${p.nivel}`;
  limpar(el);
  el.append(h('span', { text: `Você tem ${L.textoPendencia(p.qtd, p.dias)}.` }),
    h('button', { class: 'btn peq', text: 'Distribuir agora', onclick: () => { estado.aba = 'distribuir'; telaApp(); } }));
}

// Aviso de cobrança (supervisor): fica na tela, com som, até ele confirmar que viu.
function atualizarCobranca() {
  const cont = document.getElementById('avisos');
  if (!cont) return;
  const velho = document.getElementById('aviso-cobranca');
  const c = estado.cobranca;
  const p = minhaPendencia();
  if (!(c && p && c.ultima > (c.visto || 0))) { velho?.remove(); return; }
  const texto = `${c.porNome} pediu que você distribua os leads da sua loja (${L.textoPendencia(p.qtd, p.dias)}).`;
  if (velho && velho.dataset.ultima === String(c.ultima)) { velho.querySelector('span').textContent = texto; return; }
  velho?.remove();
  const cartao = h('div', { class: 'lembrete cobranca', id: 'aviso-cobranca', role: 'alert', 'data-ultima': String(c.ultima) },
    h('strong', { text: 'Cobrança de distribuição' }), h('span', { text: texto }),
    h('div', { class: 'acoes' },
      h('button', { class: 'btn peq', text: 'Vou distribuir agora', onclick: async () => {
        cartao.remove();
        try { await updateDoc(doc(db, 'cobrancas', c.lojaId), { visto: c.ultima }); } catch (e) { console.error('cobranca ciente', e?.code || e); }
        estado.aba = 'distribuir'; telaApp();
      } })));
  cont.append(cartao);
  apito(); setTimeout(apito, 450);
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification('Cobrança de distribuição', { body: texto, tag: 'cobranca' }); } catch { /* sem suporte */ }
}

async function cobrarLoja(p, supervisor) {
  const ant = estado.cobrancas.get(p.lojaId);
  try {
    await setDoc(doc(db, 'cobrancas', p.lojaId), {
      lojaId: p.lojaId, vezes: (ant?.vezes || 0) + 1, ultima: Math.max(Date.now(), (ant?.ultima || 0) + 1),
      porNome: estado.me.nome, visto: ant?.visto || 0,
    });
    aviso(`Cobrança enviada para ${supervisor.nome}.`);
  } catch (e) {
    console.error('cobrar', e?.code || e);
    aviso('Não consegui enviar a cobrança. Tente de novo.', 'erro');
  }
}

// Quadro do Admin: lotes que o Coordenador ainda não enviou (total ou em parte) às lojas.
function quadroGerente() {
  if (!estado.leadsPronto) return null;
  const lista = L.pendenciasGerente(leadsLista());
  const titulo = h('h2', { text: 'Aguardando o Coordenador' });
  if (!lista.length) return h('div', { class: 'cartao' }, titulo, h('p', { class: 'ok-pend', text: 'Coordenador já enviou tudo às lojas ✓' }));
  const nomeLote = (id) => estado.lotes.find((x) => x.id === id)?.nome || id;
  return h('div', { class: 'cartao' }, titulo, h('div', { class: 'tabela-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { text: 'Lote' }), h('th', { text: 'Produto' }), h('th', { class: 'num', text: 'Sem loja' }), h('th', { class: 'num', text: 'Total' }), h('th', { text: 'Parados há' }))),
    h('tbody', {}, lista.map((g) => h('tr', {},
      h('td', { text: nomeLote(g.loteId) }),
      h('td', { text: nomeProduto(g.produtoId) }),
      h('td', { class: 'num', text: String(g.semLoja) }),
      h('td', { class: 'num', text: String(g.total) }),
      h('td', {}, h('span', { class: `atraso ${g.nivel}`, text: g.dias === 0 ? 'hoje' : L.plural(g.dias, 'dia', 'dias') }))))))));
}

// Quadro do Coordenador / Admin: lojas com leads parados, as mais atrasadas primeiro.
function quadroPendencias() {
  if (!estado.leadsPronto) return null;
  const lista = L.pendenciasDistribuicao(leadsLista());
  const quando = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const titulo = h('h2', { text: 'Distribuição pendente nas lojas' });
  if (!lista.length) return h('div', { class: 'cartao' }, titulo, h('p', { class: 'ok-pend', text: 'Tudo distribuído ✓' }));
  return h('div', { class: 'cartao' }, titulo, h('div', { class: 'tabela-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { text: 'Loja' }), h('th', { class: 'num', text: 'Sem consultor' }), h('th', { text: 'Parados há' }), h('th', { text: 'Cobranças' }), h('th'))),
    h('tbody', {}, lista.map((p) => {
      const sup = supervisorDaLoja(p.lojaId);
      const c = estado.cobrancas.get(p.lojaId);
      const situacao = !c ? '—' : `${c.vezes}× · ${quando(c.ultima)} · ${c.ultima > (c.visto || 0) ? 'ainda não visto' : 'visto'}`;
      return h('tr', {},
        h('td', {}, nomeLoja(p.lojaId), h('div', { class: 'dica', text: sup ? `Supervisor: ${sup.nome}` : 'sem supervisor' })),
        h('td', { class: 'num', text: String(p.qtd) }),
        h('td', {}, h('span', { class: `atraso ${p.nivel}`, text: p.dias === 0 ? 'hoje' : L.plural(p.dias, 'dia', 'dias') })),
        h('td', { text: situacao }),
        h('td', {}, h('button', { class: 'btn peq', text: 'Cobrar', disabled: !sup, title: sup ? '' : 'A loja não tem supervisor cadastrado', 'aria-label': `Cobrar ${nomeLoja(p.lojaId)}`, onclick: (e) => { e.target.disabled = true; cobrarLoja(p, sup).then(() => { e.target.disabled = !sup; }); } })));
    })))));
}

async function semearProdutos() {
  if (estado.semeando) return;
  estado.semeando = true;
  try {
    const b = writeBatch(db);
    [['saque-complementar', 'Saque complementar'], ['cnc', 'CNC'], ['clt', 'CLT']].forEach(([id, nome], i) => {
      b.set(doc(db, 'produtos', id), { nome, ativo: true, ordem: i });
    });
    await b.commit();
  } catch (e) { console.error('produtos iniciais', e?.code || e); } finally { estado.semeando = false; }
}

function agendarRender() {
  if (!estado.me || !document.getElementById('conteudo')) return;
  const foco = document.activeElement;
  const digitando = foco && /^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName) && document.getElementById('conteudo')?.contains(foco);
  // a tela de importação guarda o arquivo e a prévia em memória: nunca é refeita enquanto estiver em uso
  if (estado.aba === 'importar' && estado.importarEmUso) { estado.atualizarImportar?.(); return; }
  if (estado.modais > 0 || digitando) { estado.renderPendente = true; return; }
  estado.renderPendente = false;
  if (!estado.renderAgendado) {
    estado.renderAgendado = true;
    requestAnimationFrame(() => { estado.renderAgendado = false; renderConteudo(); });
  }
}
document.addEventListener('focusout', () => { if (estado.renderPendente) setTimeout(agendarRender, 150); });

// ---------- esqueleto da tela ----------
const ABAS = {
  painel: 'Meu painel', leads: 'Leads', distribuir: 'Distribuir', relatorio: 'Relatório', ranking: 'Ranking', roteiro: 'Roteiro', importar: 'Importar', equipe: 'Equipe', cadastros: 'Cadastros',
};
function abasDoPerfil() {
  if (ehAdmin()) return ['leads', 'distribuir', 'relatorio', 'ranking', 'roteiro', 'importar', 'equipe', 'cadastros'];
  if (ehDiretor()) return ['distribuir', 'relatorio', 'ranking', 'leads', 'roteiro', 'equipe'];
  if (ehSupervisor()) return ['leads', 'painel', 'distribuir', 'ranking', 'relatorio', 'roteiro', 'equipe'];
  return ['painel', 'leads', 'roteiro'];
}

function textoQuem() {
  const me = estado.me;
  return ` · ${L.PAPEIS[me.role]}${me.lojaId ? ` · ${nomeLoja(me.lojaId)}` : ''}`;
}

function telaApp() {
  limpar(raiz);
  const abas = abasDoPerfil();
  if (ehConsultor() && !estado.abriuPainel) { estado.abriuPainel = true; estado.aba = 'painel'; }
  if (!abas.includes(estado.aba)) estado.aba = abas[0];
  raiz.append(h('div', { class: 'topo' }, h('img', { class: 'topo-rc', src: 'img/logo-rc.png', alt: 'Rede Confia' }), h('img', { class: 'topo-help', src: 'logo.png', alt: 'Help – Loja de Crédito' }),
    h('div', { class: 'quem' },
      h('span', {}, h('b', { text: estado.me.nome }), h('span', { id: 'quem-cargo', text: textoQuem() })),
      h('button', { class: 'btn sec peq', onclick: abrirAlterarSenha, text: 'Alterar senha' }),
      h('button', { class: 'btn sec peq', onclick: () => sair(), text: 'Sair' }))));
  if (abas.length > 1) {
    raiz.append(h('nav', { class: 'abas', id: 'abas', 'aria-label': 'Seções' }, abas.map((a) => h('button', {
      'aria-current': String(a === estado.aba), 'data-aba': a,
      onclick: () => { estado.aba = a; telaApp(); }, text: ABAS[a],
    }))));
  }
  raiz.append(h('div', { id: 'faixa-pend', hidden: true }));
  raiz.append(h('main', { id: 'conteudo' }));
  renderConteudo();
}

// No celular, tabelas marcadas como "empilha" viram uma lista de cartões; cada célula leva o nome da coluna.
function rotularTabelas(raiz) {
  raiz.querySelectorAll('table.empilha').forEach((t) => {
    if (!t.tHead?.rows[0]) return;
    const nomes = [...t.tHead.rows[0].cells].map((c) => c.textContent.trim());
    t.querySelectorAll('tbody tr').forEach((tr) => [...tr.cells].forEach((td, i) => { if (nomes[i]) td.dataset.rotulo = nomes[i]; }));
  });
}

function renderConteudo() {
  const c = document.getElementById('conteudo');
  if (!c || !estado.me) return;
  const y = window.scrollY;
  const quem = document.getElementById('quem-cargo');
  if (quem) quem.textContent = textoQuem();
  limpar(c);
  const views = { painel: viewPainel, leads: viewLeads, distribuir: viewDistribuir, relatorio: viewRelatorio, ranking: viewRanking, roteiro: viewRoteiro, importar: viewImportar, equipe: viewEquipe, cadastros: viewCadastros };
  c.append(views[estado.aba]());
  rotularTabelas(c);
  window.scrollTo(0, y);
  atualizarFaixa();
  atualizarCobranca();
}

// ---------- MEU PAINEL (cada vendedor vê só os próprios números) ----------
const mesDe = (iso) => String(iso || '').slice(0, 7);
function mesAnterior(mes) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function nomeMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  const t = new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
const dinheiroBr = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
const diaLocalDe = (iso) => new Date(iso).toLocaleDateString('sv-SE');
function ultimoMovimentoMs(l) {
  const ult = (l.hist || []).at(-1);
  if (ult?.em) return Date.parse(ult.em) || 0;
  return l.atualizadoEm?.toMillis?.() ?? l.enviadoEm?.toMillis?.() ?? 0;
}

function viewPainel() {
  if (!estado.leadsPronto) return h('div', {}, carregandoLogo('Carregando seus leads…'));
  const p = estado.painel;
  const meus = leadsLista().filter((l) => l.consultorId === estado.me.id);
  const mes = hoje().slice(0, 7);
  const ant = mesAnterior(mes);
  if (!p.mes) p.mes = mes;

  const vendas = meus.filter((l) => l.status === 'venda');
  const vendasDe = (m) => vendas.filter((l) => mesDe(l.vendaEm) === m);
  const valorDe = (lista) => lista.reduce((s, l) => s + (Number(l.valorVenda) || 0), 0);
  const trabalhadosEm = (m) => meus.filter((l) => (l.hist || []).some((e) => e.em && mesDe(diaLocalDe(e.em)) === m)).length;
  const vMes = vendasDe(mes); const vAnt = vendasDe(ant);
  const tMes = trabalhadosEm(mes); const tAnt = trabalhadosEm(ant);
  const paraTrabalhar = meus.filter((l) => ['novo', 'semcontato'].includes(l.status)).length;
  const comValor = valorDe(vMes) > 0 || valorDe(vAnt) > 0;

  const card = (rotulo, valor, sub) => h('div', { class: 'card' }, h('small', { text: rotulo }), h('strong', { text: valor }), sub ? h('span', { class: 'sub', text: sub }) : null);
  const cards = h('div', { class: 'cards' },
    card(`Vendas em ${nomeMes(mes)}`, String(vMes.length), `Mês passado: ${vAnt.length}`),
    comValor ? card('Valor vendido no mês', dinheiroBr(valorDe(vMes)), `Mês passado: ${dinheiroBr(valorDe(vAnt))}`) : null,
    card('Leads trabalhados no mês', String(tMes), `Mês passado: ${tAnt}`),
    card('Para trabalhar', String(paraTrabalhar), 'novos e que não atenderam'));

  // ---- hoje ----
  const hojeIso = hoje();
  const retornos = meus.filter((l) => l.status === 'retornar' && l.retornarEm && l.retornarEm <= hojeIso).sort((a, b) => retornoMs(a) - retornoMs(b));
  const hojeBloco = h('div', { class: 'cartao' }, h('h2', { text: 'Hoje' }),
    retornos.length
      ? h('ul', { class: 'lista-hoje' }, retornos.map((l) => h('li', {},
        h('span', { class: 'tag alerta', text: l.retornarEm < hojeIso ? `atrasado · ${dataBr(l.retornarEm)} ${l.retornarHora || ''}` : retornoMs(l) <= Date.now() ? `chegou a hora · ${l.retornarHora || ''}` : `hoje às ${l.retornarHora || '—'}` }),
        h('b', { text: L.tituloNome(l.nome) }), h('span', { class: 'tag prod', text: nomeProduto(l.produtoId) }),
        h('button', { class: 'btn sec peq', onclick: () => abrirFicha(l.id), text: 'Abrir' }))))
      : h('p', { class: 'dica', text: 'Nenhum retorno marcado para hoje.' }),
    h('div', { style: 'margin-top:12px' }, botaoProximo(), paraTrabalhar ? h('span', { class: 'dica', text: `  ${paraTrabalhar} cliente(s) esperando contato` }) : null));

  // ---- histórico de vendas ----
  const meses = [...new Set(vendas.map((l) => mesDe(l.vendaEm)).filter(Boolean))].sort().reverse();
  if (!meses.includes(mes)) meses.unshift(mes);
  const vendasLista = vendas.filter((l) => !p.mes || p.mes === '*' || mesDe(l.vendaEm) === p.mes).sort((a, b) => (a.vendaEm < b.vendaEm ? 1 : -1));
  const totalValor = valorDe(vendasLista);
  const vendasBloco = h('div', { class: 'cartao' }, h('h2', { text: 'Minhas vendas' }),
    h('div', { class: 'linha' }, h('div', {}, h('label', { text: 'Mês' }), h('select', { onchange: (e) => { p.mes = e.target.value; renderConteudo(); } },
      h('option', { value: '*', text: 'Todos os meses', selected: p.mes === '*' }), meses.map((m) => h('option', { value: m, text: nomeMes(m), selected: p.mes === m }))))),
    vendasLista.length
      ? h('div', { class: 'tabela-wrap' }, h('table', { class: 'empilha' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Cliente' }), h('th', { text: 'Data' }), h('th', { text: 'Produto' }), h('th', { class: 'num', text: 'Valor' }))),
        h('tbody', {}, vendasLista.map((l) => h('tr', { class: 'clic', tabindex: '0', onclick: () => abrirFicha(l.id), onkeydown: (e) => { if (e.key === 'Enter') abrirFicha(l.id); } },
          h('td', { text: L.tituloNome(l.nome) }), h('td', { text: dataBr(l.vendaEm) || '—' }), h('td', {}, h('span', { class: 'tag prod', text: nomeProduto(l.produtoId) })),
          h('td', { class: 'num', text: l.valorVenda != null ? dinheiroBr(Number(l.valorVenda)) : '—' })))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: '3', text: `${vendasLista.length} venda(s)` }), h('td', { class: 'num', text: totalValor ? dinheiroBr(totalValor) : '' })))))
      : h('p', { class: 'vazio', text: 'Nenhuma venda nesse período.' }));

  // ---- histórico de leads ----
  const todos = meus.filter((l) => !p.status || l.status === p.status).sort((a, b) => ultimoMovimentoMs(b) - ultimoMovimentoMs(a));
  const mostrar = todos.slice(0, p.limite);
  const leadsBloco = h('div', { class: 'cartao' }, h('h2', { text: 'Meus leads' }),
    h('div', { class: 'linha' }, h('div', {}, h('label', { text: 'Situação' }), h('select', { onchange: (e) => { p.status = e.target.value; p.limite = 10; renderConteudo(); } },
      h('option', { value: '', text: `Todas (${meus.length})` }), L.STATUS.map((s) => h('option', { value: s.id, text: `${s.nome} (${meus.filter((l) => l.status === s.id).length})`, selected: p.status === s.id }))))),
    todos.length
      ? h('div', { class: 'tabela-wrap' }, h('table', { class: 'empilha' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Cliente' }), h('th', { text: 'Produto' }), h('th', { text: 'Situação' }), h('th', { text: 'Último movimento' }), h('th', { text: 'Observação' }))),
        h('tbody', {}, mostrar.map((l) => {
          const ms = ultimoMovimentoMs(l);
          return h('tr', { class: 'clic', tabindex: '0', onclick: () => abrirFicha(l.id), onkeydown: (e) => { if (e.key === 'Enter') abrirFicha(l.id); } },
            h('td', { text: L.tituloNome(l.nome) }),
            h('td', {}, h('span', { class: 'tag prod', text: nomeProduto(l.produtoId) })), h('td', {}, h('span', { class: `tag ${l.status}`, text: rotuloLead(l) })),
            h('td', { text: ms ? new Date(ms).toLocaleDateString('pt-BR') : '—' }),
            h('td', { class: 'obs-curta', text: l.obs || '' }));
        }))))
      : h('p', { class: 'vazio', text: 'Nenhum lead nessa situação.' }),
    todos.length > mostrar.length ? h('p', {}, h('button', { class: 'btn sec', onclick: () => { p.limite += 25; renderConteudo(); }, text: `Mostrar mais (${todos.length - mostrar.length} restantes)` })) : null);

  return h('div', {}, cards, hojeBloco, vendasBloco, leadsBloco);
}

// ---------- LEADS ----------
function ordemStatus(l) {
  const t = retornoMs(l);
  if (t !== null && t <= Date.now()) return -1; // retorno que já chegou na hora (ou passou) vai para o topo
  return { novo: 0, semcontato: 1, retornar: 2, atendimento: 3, aguardando: 4, proposta: 5, perdido: 6, venda: 7 }[l.status] ?? 9;
}

function leadsFiltrados(ignorarStatus = false) {
  const f = estado.f;
  const busca = L.semAcento(f.busca).toLowerCase().trim();
  const buscaNum = L.soDigitos(f.busca);
  return L.filtrarPorData(leadsLista(), { tipo: f.dataTipo, de: f.de, ate: f.ate, papel: estado.me.role }).filter((l) => {
    if (f.produto && l.produtoId !== f.produto) return false;
    if (f.loja && (f.loja === '_sem' ? l.lojaId : l.lojaId !== f.loja)) return false;
    if (f.consultor && (f.consultor === '_sem' ? l.consultorId : l.consultorId !== f.consultor)) return false;
    if (!ignorarStatus && f.status && l.status !== f.status) return false;
    if (busca) {
      const achouNome = L.semAcento(l.nome).toLowerCase().includes(busca);
      const achouCpf = buscaNum.length >= 3 && l.cpf.includes(buscaNum);
      const achouFone = buscaNum.length >= 4 && [l.telefone, ...Object.entries(l.extras || {}).filter(([k]) => /^Telefone \d+$/.test(k)).map(([, v]) => L.soDigitos(v))].some((t) => t && t.includes(buscaNum));
      if (!achouNome && !achouCpf && !achouFone) return false;
    }
    return true;
  });
}

// Admin: quantos leads foram importados em cada dia (soma dos lotes; não muda quando a limpeza apaga leads antigos).
function cartaoImportadosPorDia() {
  const f = estado.f;
  const dias = new Map();
  estado.lotes.forEach((lt) => {
    const ms = typeof lt.criadoEm?.toMillis === 'function' ? lt.criadoEm.toMillis() : Date.now();
    const dia = L.diaLocal(ms);
    const d = dias.get(dia) || { total: 0, origens: new Map() };
    const n = Number(lt.total) || 0;
    d.total += n;
    const o = lt.origem || 'Sem origem';
    d.origens.set(o, (d.origens.get(o) || 0) + n);
    dias.set(dia, d);
  });
  const hojeIso = hoje();
  const ontemIso = L.diaLocal(Date.now() - 86400000);
  const vazio = () => ({ total: 0, origens: new Map() });
  const linhas = [[hojeIso, dias.get(hojeIso) || vazio()], [ontemIso, dias.get(ontemIso) || vazio()]];
  const ver = (dia) => { f.dataTipo = 'chegada'; f.de = dia; f.ate = dia; f.limite = LINHAS_POR_PAGINA; renderConteudo(); };
  if (linhas.every(([, d]) => !d.total)) return h('p', { class: 'dica', style: 'margin:0 0 12px', text: 'Nenhum lead importado hoje nem ontem.' });
  return h('div', { class: 'cartao' }, h('h3', { text: 'Importados hoje e ontem' }),
    h('div', { class: 'tabela-wrap' }, h('table', { class: 'empilha' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Dia' }), h('th', { class: 'num', text: 'Importados' }), h('th', { text: 'Origem' }), h('th', {}))),
      h('tbody', {}, linhas.map(([dia, d]) => h('tr', {},
        h('td', {}, dia === hojeIso ? h('strong', { text: `Hoje · ${dataBr(dia)}` }) : `Ontem · ${dataBr(dia)}`),
        h('td', { class: 'num' }, dia === hojeIso ? h('strong', { text: String(d.total) }) : String(d.total)),
        h('td', { text: [...d.origens.entries()].sort((a, b) => b[1] - a[1]).map(([o, n]) => `${o} ${n}`).join(' · ') || '—' }),
        h('td', { class: 'num' }, d.total ? h('button', { class: 'btn sec peq', text: 'Ver leads', onclick: () => ver(dia) }) : null)))))));
}

function viewLeads() {
  const f = estado.f;
  const base = leadsFiltrados(true);
  const contagem = L.contarStatus(base);
  const emAberto = (l) => !['venda', 'perdido'].includes(l.status);
  const porPrioridade = f.ordem === 'prioridade';
  const lista = base.filter((l) => !f.status || l.status === f.status)
    .sort((a, b) => (porPrioridade ? (emAberto(b) - emAberto(a)) || (L.prioridadeLead(b) - L.prioridadeLead(a)) : 0)
      || ordemStatus(a) - ordemStatus(b) || (L.diaRedistribuido(a) < L.diaRedistribuido(b) ? 1 : L.diaRedistribuido(a) > L.diaRedistribuido(b) ? -1 : 0) || (a.loteId < b.loteId ? 1 : a.loteId > b.loteId ? -1 : 0) || (a.ord ?? 0) - (b.ord ?? 0));
  const distribuidos = base.filter((l) => !l.indicacao && l.lojaId);

  const cards = h('div', { class: 'cards' },
    L.STATUS.map((s) => h('button', {
      class: 'card dica-card', 'aria-pressed': String(f.status === s.id), 'data-desc': s.desc,
      onclick: () => { f.status = f.status === s.id ? '' : s.id; f.limite = LINHAS_POR_PAGINA; renderConteudo(); },
    }, h('small', { text: s.nome }), h('strong', { text: contagem[s.id] }))));

  const selProduto = h('select', { onchange: (e) => { f.produto = e.target.value; f.limite = LINHAS_POR_PAGINA; renderConteudo(); } },
    h('option', { value: '', text: 'Todos os produtos' }), estado.produtos.map((p) => h('option', { value: p.id, text: p.nome, selected: f.produto === p.id })));
  const filtros = [
    h('div', { class: 'busca-grande' }, h('label', { text: 'Buscar por nome, CPF ou telefone' }), h('input', {
      type: 'search', value: f.busca, placeholder: 'Digite…',
      oninput: (e) => { f.busca = e.target.value; f.limite = LINHAS_POR_PAGINA; clearTimeout(estado.tBusca); estado.tBusca = setTimeout(() => { renderConteudo(); const i = document.querySelector('#conteudo input[type=search]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 300); },
    })),
    h('div', {}, h('label', { text: 'Produto' }), selProduto),
    h('div', {}, h('label', { text: 'Ordenar por' }), h('select', { onchange: (e) => { f.ordem = e.target.value; f.limite = LINHAS_POR_PAGINA; renderConteudo(); } },
      h('option', { value: '', text: 'Situação (padrão)', selected: !f.ordem }),
      h('option', { value: 'prioridade', text: 'Prioridade: quem tem mais chance de pagar', selected: f.ordem === 'prioridade' }))),
  ];
  if (verTudo()) {
    filtros.push(h('div', {}, h('label', { text: 'Loja' }), h('select', { onchange: (e) => { f.loja = e.target.value; f.consultor = ''; renderConteudo(); } },
      h('option', { value: '', text: 'Todas as lojas' }), h('option', { value: '_sem', text: 'Sem loja (a distribuir)', selected: f.loja === '_sem' }),
      lojasAtivas().map((l) => h('option', { value: l.id, text: l.nome, selected: f.loja === l.id })))));
  }
  if (!ehConsultor()) {
    const consultores = vendedoresAtivos((u) => !f.loja || f.loja === '_sem' || u.lojaId === f.loja);
    filtros.push(h('div', {}, h('label', { text: 'Consultor' }), h('select', { onchange: (e) => { f.consultor = e.target.value; renderConteudo(); } },
      h('option', { value: '', text: 'Todos' }), h('option', { value: '_sem', text: 'Sem consultor', selected: f.consultor === '_sem' }),
      consultores.map((u) => h('option', { value: u.id, text: nomeVendedor(u), selected: f.consultor === u.id })))));
  }
  const mudarData = (campo, valor) => { f[campo] = valor; f.limite = LINHAS_POR_PAGINA; renderConteudo(); };
  const periodo = (de, ate) => { f.de = de; f.ate = ate; f.limite = LINHAS_POR_PAGINA; renderConteudo(); };
  const hojeIso = hoje();
  const dataFiltros = [
    h('div', {}, h('label', { text: 'Data' }), h('select', { 'aria-label': 'Filtrar data por', onchange: (e) => mudarData('dataTipo', e.target.value) },
      L.TIPOS_DATA.map((t) => h('option', { value: t.id, text: t.nome, selected: f.dataTipo === t.id })))),
    h('div', {}, h('label', { text: 'De' }), h('input', { type: 'date', 'aria-label': 'Data inicial', value: f.de, max: f.ate || null, onchange: (e) => mudarData('de', e.target.value) })),
    h('div', {}, h('label', { text: 'Até' }), h('input', { type: 'date', 'aria-label': 'Data final', value: f.ate, min: f.de || null, onchange: (e) => mudarData('ate', e.target.value) })),
    h('div', { class: 'atalhos-data' },
      h('button', { class: 'btn sec peq', type: 'button', text: 'Hoje', onclick: () => periodo(hojeIso, hojeIso) }),
      h('button', { class: 'btn sec peq', type: 'button', text: '7 dias', onclick: () => periodo(L.diaLocal(Date.now() - 6 * 86400000), hojeIso) }),
      h('button', { class: 'btn sec peq', type: 'button', text: 'Este mês', onclick: () => periodo(`${hojeIso.slice(0, 8)}01`, hojeIso) }),
      f.de || f.ate ? h('button', { class: 'btn sec peq', type: 'button', text: 'Limpar datas', onclick: () => periodo('', '') }) : null),
  ];
  const comData = Boolean(f.de || f.ate);
  const nomeData = L.TIPOS_DATA.find((t) => t.id === f.dataTipo)?.nome || 'Data';
  const duplicados = (!ehConsultor()) ? chavesDuplicadas() : new Set();
  const mostrar = lista.slice(0, f.limite);
  const mostrarLoja = verTudo();
  const mostrarConsultor = !ehConsultor();
  const mostrarRapido = !verTudo();
  const mostrarSaque = mostrar.some((l) => L.valorSaque(l.extras));

  const tabela = lista.length ? h('div', { class: 'tabela-wrap' }, h('table', { class: 'empilha' },
    h('thead', {}, h('tr', {},
      h('th', { text: 'Nome' }), h('th', { text: 'CPF' }), h('th', { text: 'Produto' }), h('th', { text: 'Origem' }), mostrarSaque ? h('th', { text: 'Disponível p/ saque' }) : null,
      mostrarLoja ? h('th', { text: 'Loja' }) : null, mostrarConsultor ? h('th', { text: 'Consultor' }) : null, comData ? h('th', { text: nomeData }) : null, h('th', { text: 'Situação' }), mostrarRapido ? h('th', { text: 'Contato rápido' }) : null)),
    h('tbody', {}, mostrar.map((l) => h('tr', { class: 'clic', tabindex: '0', onclick: () => abrirFicha(l.id), onkeydown: (e) => { if (e.key === 'Enter') abrirFicha(l.id); } },
      h('td', {}, l.nome, duplicados.has(`${l.produtoId}_${l.cpf}`) ? [' ', h('span', { class: 'tag alerta', text: 'CPF repetido' })] : null),
      h('td', { text: L.mascararCpf(l.cpf) }),
      h('td', {}, h('span', { class: 'tag prod', text: nomeProduto(l.produtoId) })),
      h('td', { text: l.origem || '' }),
      mostrarSaque ? h('td', { class: 'valor-saque', text: L.valorSaque(l.extras) || '—' }) : null,
      mostrarLoja ? h('td', { text: l.lojaId ? nomeLoja(l.lojaId) : 'A distribuir' }) : null,
      mostrarConsultor ? h('td', { text: l.consultorId ? nomeUsuario(l.consultorId) : '—' }) : null,
      comData ? h('td', { text: dataBr(L.diaDoLead(l, f.dataTipo, estado.me.role)) }) : null,
      h('td', {}, h('span', { class: `tag ${l.status}`, text: rotuloLead(l) })),
      mostrarRapido ? h('td', { class: 'rapido', onclick: (e) => e.stopPropagation() }, contatoRapido(l)) : null)))))
    : (estado.leadsPronto ? h('p', { class: 'vazio', text: 'Nenhum lead por aqui.' }) : carregandoLogo('Carregando leads…'));

  return h('div', {}, (ehConsultor() || ehSupervisor()) ? h('div', { style: 'margin-bottom:12px' }, botaoProximo()) : null, cards,
    ehAdmin() ? cartaoImportadosPorDia() : null,
    h('div', { class: 'cartao' }, h('div', { class: 'linha' }, filtros),
      h('details', { class: 'filtro-data', open: comData }, h('summary', { text: comData ? 'Filtro de data ligado' : 'Filtrar por data' }), h('div', { class: 'linha', style: 'margin-top:10px' }, dataFiltros)),
      ehAdmin() ? h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn sec peq', onclick: () => exportarLeads(lista), text: `Exportar ${lista.length} leads (CSV)` })) : null),
    h('div', { class: 'cartao' }, tabela,
      lista.length > mostrar.length ? h('p', {}, h('button', { class: 'btn sec', onclick: () => { f.limite += LINHAS_POR_PAGINA; renderConteudo(); }, text: `Mostrar mais (${lista.length - mostrar.length} restantes)` })) : null));
}

// WhatsApp (com a mensagem pronta do produto) e "Não atendeu" em um toque, sem abrir a ficha.
function contatoRapido(l) {
  const itens = [];
  if (l.telefone && L.podeEditarLead(estado.me, l)) {
    itens.push(h('a', { class: 'btn zap peq', href: `https://wa.me/55${l.telefone}?text=${encodeURIComponent(mensagemWhats(l))}`, target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp' }));
  }
  if (l.status === 'novo' && L.podeEditarLead(estado.me, l)) {
    const b = h('button', { type: 'button', class: 'btn sec peq', text: 'Não atendeu' });
    b.addEventListener('click', () => marcarNaoAtendeu(l, b));
    itens.push(b);
  }
  return h('div', { class: 'rapido-acoes' }, itens);
}

async function marcarNaoAtendeu(l, botao) {
  botao.disabled = true;
  const entrada = { em: new Date().toISOString(), por: estado.me.nome, st: 'semcontato' };
  try {
    await updateDoc(doc(db, 'leads', l.id), { status: 'semcontato', retornarEm: '', retornarHora: '', atualizadoEm: serverTimestamp(), hist: [...(l.hist || []), entrada].slice(-30) });
    aviso(`${L.tituloNome(l.nome).split(' ')[0]}: marcado como "Não atendeu".`);
  } catch (e) {
    console.error('rapido', e?.code || e);
    aviso('Não consegui salvar. Tente de novo.', 'erro');
    botao.disabled = false;
  }
}

// Fila de atendimento: primeiro os retornos que já chegaram, depois os novos (mais promissores antes) e, por último,
// quem não atendeu há mais de 2 horas.
function proximoCliente(excluirId) {
  const agora = Date.now();
  const editaveis = leadsLista().filter((l) => l.id !== excluirId && L.podeEditarLead(estado.me, l) && (!ehSupervisor() || l.consultorId === estado.me.id) && !['venda', 'perdido'].includes(l.status));
  const vencido = editaveis.filter((l) => retornoMs(l) !== null && retornoMs(l) <= agora).sort((a, b) => retornoMs(a) - retornoMs(b))[0];
  const novos = editaveis.filter((l) => l.status === 'novo');
  const repetir = editaveis.filter((l) => l.status === 'semcontato' && agora - (l.atualizadoEm?.toMillis?.() ?? 0) > 2 * 3600000);
  const ordenar = (lista) => lista.sort((a, b) => L.prioridadeLead(b) - L.prioridadeLead(a) || (a.ord ?? 0) - (b.ord ?? 0));
  const prox = vencido || ordenar(novos)[0] || ordenar(repetir)[0];
  if (!prox) { aviso('Não há mais clientes na fila por agora. 🎉'); return; }
  abrirFicha(prox.id, { fila: true });
}
const botaoProximo = () => h('button', { class: 'btn', onclick: () => proximoCliente(), text: 'Próximo cliente ▶' });

function chavesDuplicadas() {
  const vistos = new Map();
  for (const l of leadsLista()) { if (l.copiaGrupo) continue; const k = `${l.produtoId}_${l.cpf}`; vistos.set(k, (vistos.get(k) || 0) + 1); }
  return new Set([...vistos].filter(([, n]) => n > 1).map(([k]) => k));
}

function exportarLeads(lista) {
  const cab = ['Nome', 'CPF', 'Telefone', 'Produto', 'Origem', 'Chegada', 'Loja', 'Consultor', 'Situação', 'Motivo', 'Observação'];
  const linhas = lista.map((l) => L.linhaCsv([l.nome, l.cpf, l.telefone, nomeProduto(l.produtoId), l.origem, dataBr(L.diaDoLead(l, 'chegada', estado.me.role)), l.lojaId ? nomeLoja(l.lojaId) : '', l.consultorId ? nomeUsuario(l.consultorId) : '', rotuloStatus(l.status), l.motivo, l.obs]));
  baixarCsv(`leads-${hoje()}.csv`, [L.linhaCsv(cab), ...linhas]);
}

// ---------- FICHA DO LEAD ----------
function copiar(texto, o_que) {
  const ok = () => aviso(`${o_que} copiado.`);
  const falhou = () => aviso('Não consegui copiar. Selecione e copie na mão.', 'erro');
  if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(texto).then(ok, falhou); return; }
  const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = texto;
  document.body.append(t); t.select();
  try { document.execCommand('copy') ? ok() : falhou(); } catch { falhou(); }
  t.remove();
}

// Mensagem de WhatsApp do produto (o admin edita em Cadastros → Produtos), com o nome do cliente já preenchido.
function mensagemWhats(lead) {
  const prod = estado.produtos.find((p) => p.id === lead.produtoId);
  const nome = L.tituloNome(lead.nome).split(' ')[0];
  return L.montarMensagem(prod?.mensagem || '', {
    nome, vendedor: (estado.me?.nome || '').split(' ')[0], loja: nomeLoja(estado.me?.lojaId || lead.lojaId), produto: nomeProduto(lead.produtoId),
  });
}

function blocoTelefone(lead, tel, { rotulo, procon, whats }) {
  const etiquetas = [];
  if (whats === 'Sim') etiquetas.push(h('span', { class: 'tag ok', text: 'Tem WhatsApp' }));
  if (whats === 'Não') etiquetas.push(h('span', { class: 'tag', text: 'Sem WhatsApp' }));
  if (procon === 'Sim') etiquetas.push(h('span', { class: 'tag alerta', text: '⚠ Telefone no Procon' }));
  const bonito = L.formatarTelefone(tel);
  return h('div', { class: 'fone' },
    h('div', { class: 'fone-num' }, h('small', { text: rotulo }), h('strong', { text: bonito })),
    h('div', { class: 'fone-acoes' },
      h('a', { class: `btn zap${whats === 'Não' ? ' apagado' : ''}`, href: `https://wa.me/55${tel}?text=${encodeURIComponent(mensagemWhats(lead))}`, target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp' }),
      h('a', { class: 'btn sec', href: `tel:+55${tel}`, text: 'Ligar' }),
      h('button', { type: 'button', class: 'btn sec', onclick: () => copiar(bonito, 'Telefone'), text: 'Copiar' })),
    etiquetas.length ? h('div', { class: 'fone-tags' }, etiquetas) : null);
}

// Lado esquerdo da ficha: quem é o cliente, como falar com ele e tudo o que veio na planilha.
function fichaDados(lead) {
  const mascarar = ehDiretor();
  const ex = lead.extras || {};
  const nome = L.tituloNome(lead.nome);
  const iniciais = nome.split(' ').filter((x) => x.length > 2).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || nome.slice(0, 1).toUpperCase();
  const cpfTxt = mascarar ? L.mascararCpf(lead.cpf) : L.formatarCpf(lead.cpf);
  const meta = [['Origem', lead.origem || '—']];
  if (lead.indicacao) meta.push(['Indicado por', lead.indicadoPor || '—']);
  if (verTudo()) meta.push(['Loja', lead.lojaId ? nomeLoja(lead.lojaId) : 'A distribuir']);
  if (!ehConsultor()) meta.push(['Consultor', lead.consultorId ? nomeUsuario(lead.consultorId) : '—']);

  const cab = h('div', { class: 'ficha-cab' },
    h('div', { class: 'ficha-avatar', 'aria-hidden': 'true', text: iniciais }),
    h('div', { class: 'ficha-id' },
      h('h3', { text: nome }),
      h('div', { class: 'ficha-sub' }, `CPF ${cpfTxt}`, ex.Idade ? ` · ${ex.Idade} anos` : '',
        mascarar ? null : h('button', { type: 'button', class: 'btn-link', onclick: () => copiar(lead.cpf, 'CPF'), text: 'copiar CPF' })),
      h('div', { class: 'ficha-tags' }, h('span', { class: 'tag prod', text: nomeProduto(lead.produtoId) }), h('span', { class: `tag ${lead.status}`, text: rotuloLead(lead) }))));

  const tel = lead.telefone;
  const contato = h('section', { class: 'ficha-contato' });
  if (!tel) contato.append(h('p', { class: 'dica', text: 'Este lead não tem telefone que dê para discar.' }));
  else if (mascarar) contato.append(h('p', {}, `(${tel.slice(0, 2)}) *****-${tel.slice(-4)}`));
  else contato.append(blocoTelefone(lead, tel, { rotulo: 'Telefone', procon: ex['Procon (telefone 1)'], whats: ex['WhatsApp (telefone 1)'] }));

  const valorEmp = ex['Valor do empréstimo'];
  const destaque = valorEmp ? h('section', { class: 'ficha-valor' }, h('small', { text: ex.Prazo ? `Valor do empréstimo · ${ex.Prazo}` : 'Valor do empréstimo' }), h('strong', { text: valorEmp })) : null;
  const saque = L.valorSaque(ex);
  const destaqueSaque = saque ? h('section', { class: 'ficha-valor' }, h('small', { text: 'Disponível para saque' }), h('strong', { text: saque })) : null;

  const raiz = h('div', {}, cab, contato, destaqueSaque, destaque,
    h('p', { class: 'ficha-meta' }, meta.map(([k, v], i) => [i ? ' · ' : '', h('b', { text: `${k}: ` }), v])));

  const escondeDoCoordenador = ['Contato', 'Endereço', 'Vínculo'];
  for (const g of L.agruparExtras(ex)) {
    if (mascarar && escondeDoCoordenador.includes(g.titulo)) continue;
    const linhas = [];
    for (const [k, v] of g.itens) {
      if (mascarar && k === 'Nome da mãe') continue;
      if (/^Telefone \d+$/.test(k) && !mascarar) {
        const t2 = L.normalizarTelefone(v);
        if (t2) { linhas.push(h('div', { class: 'ficha-fone2' }, blocoTelefone(lead, t2, { rotulo: k, procon: k === 'Telefone 2' ? ex['Procon (telefone 2)'] : undefined }))); continue; }
      }
      linhas.push([h('dt', { text: k }), h('dd', { text: v })]);
    }
    if (!linhas.length) continue;
    const fones = linhas.filter((x) => x instanceof Node);
    const resto = linhas.filter((x) => !(x instanceof Node));
    raiz.append(h('section', { class: 'ficha-grupo' }, h('h4', { text: g.titulo }), fones, resto.length ? h('dl', { class: 'dados' }, resto) : null));
  }
  return raiz;
}

function abrirFicha(leadId, opcoes = {}) {
  const bruto = estado.leadsMap.get(leadId);
  if (!bruto) return;
  const lead = L.aplicarExpiracao([bruto], estado.produtos)[0];
  const podeEditar = L.podeEditarLead(estado.me, lead);

  const dadosFicha = fichaDados(lead);
  const lateral = h('div', { class: 'ficha-atend' });
  const corpo = h('div', { class: 'ficha' }, h('div', { class: 'ficha-dados' }, dadosFicha), lateral);
  if (lead.expirado) lateral.append(h('p', { class: 'dica', text: `Expirou sozinho: ficou ${L.horasExpiracao(estado.produtos.find((p) => p.id === lead.produtoId))} horas sem contato. Para retomar, escolha uma nova situação abaixo.` }));
  const histLista = (lead.hist || []).slice(-6).reverse();
  let m;

  if (!podeEditar) {
    if (lead.status) lateral.append(h('p', {}, 'Situação: ', h('span', { class: `tag ${lead.status}`, text: rotuloLead(lead) })));
    if (lead.obs) lateral.append(h('p', { text: `Observação: ${lead.obs}` }));
    if (lead.motivo) lateral.append(h('p', { text: `Motivo: ${lead.motivo}` }));
    if (lead.valorVenda != null) lateral.append(h('p', { text: `Valor da venda: ${L.formatarExtra(String(lead.valorVenda).replace('.', ','), 'dinheiro')}` }));
    if (histLista.length) lateral.append(blocoHistorico(histLista));
    m = abrirModal('Ficha do cliente', corpo, { largo: true });
    return;
  }

  const sel = { status: lead.status };
  const botoesStatus = L.STATUS.map((s) => h('button', {
    type: 'button', 'aria-pressed': String(sel.status === s.id), 'data-status': s.id, 'data-desc': s.desc, class: 'dica-card',
    onclick: () => { sel.status = s.id; botoesStatus.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.status === s.id))); atualizarCampos(); },
    text: s.nome,
  }));
  const obs = h('textarea', { maxlength: '500', value: lead.obs || '' });
  const motivo = h('input', { type: 'text', maxlength: '120', value: lead.motivo || '' });
  const dataVenda = h('input', { type: 'date', value: lead.vendaEm || hoje() });
  const blocoMotivo = h('div', {}, campo('Motivo (obrigatório)', motivo));
  const dataRetorno = h('input', { type: 'date', value: lead.retornarEm || '', min: hoje() });
  const horaRetorno = h('input', { type: 'time', value: lead.retornarHora || '09:00' });
  const blocoRetorno = h('div', {}, h('div', { class: 'linha' }, campo('Dia (obrigatório)', dataRetorno), campo('Hora (obrigatório)', horaRetorno)),
    h('p', { class: 'dica', text: 'Na hora marcada o painel mostra um aviso (com o painel aberto no navegador, mesmo em outra aba).' }));
  const textoStatus = h('p', { class: 'dica', 'aria-live': 'polite' });
  const obrigIndic = L.obrigatoriasIndicacao(lead.produtoId);
  const cpfOpc = L.indicacaoOpcional(lead.produtoId); // CLT e CNC: indicação opcional e CPF da indicação opcional
  const itensInd = Array.from({ length: L.TOTAL_INDICACOES }, (_, i) => {
    const ex = (lead.indicacoes || [])[i] || {};
    return {
      nome: h('input', { type: 'text', maxlength: '120', placeholder: 'Nome', 'aria-label': `Indicação ${i + 1}: nome`, value: ex.nome || '' }),
      cpf: h('input', { type: 'text', inputmode: 'numeric', maxlength: '14', placeholder: cpfOpc ? 'CPF (opcional)' : 'CPF', 'aria-label': `Indicação ${i + 1}: CPF`, value: ex.cpf ? L.formatarCpf(ex.cpf) : '' }),
      tel: h('input', { type: 'tel', maxlength: '16', placeholder: 'Telefone (opcional)', 'aria-label': `Indicação ${i + 1}: telefone`, value: ex.telefone ? L.formatarTelefone(ex.telefone) : '' }),
      erro: h('small', { hidden: true }),
    };
  });
  const valorVenda = h('input', { type: 'text', inputmode: 'decimal', maxlength: '14', placeholder: '0,00', value: lead.valorVenda != null ? String(lead.valorVenda).replace('.', ',') : '' });
  const blocoVenda = h('div', {},
    h('div', { class: 'linha' }, campo('Data da venda', dataVenda), campo('Valor da venda em R$ (opcional)', valorVenda)),
    h('div', { class: 'indic' }, h('b', { text: obrigIndic === L.TOTAL_INDICACOES ? `Quem mais esse cliente indica? Informe ${L.TOTAL_INDICACOES} pessoas (nome e CPF).` : (obrigIndic === 0 ? `Quem mais esse cliente indica? Opcional: pode preencher até ${L.TOTAL_INDICACOES} pessoas (nome é o único campo obrigatório; CPF e telefone, se tiver).` : `Quem mais esse cliente indica? Informe pelo menos ${obrigIndic} pessoa (nome e CPF). Pode preencher até ${L.TOTAL_INDICACOES}.`) }),
      h('p', { class: 'dica', text: 'Elas viram novos leads para você trabalhar.' }),
      itensInd.map((it) => h('div', { class: 'item' }, it.nome, it.cpf, it.tel, it.erro))));
  const erroGeral = h('div', { class: 'erro', hidden: true, role: 'alert' });

  function atualizarCampos() {
    blocoMotivo.hidden = sel.status !== 'perdido';
    blocoRetorno.hidden = sel.status !== 'retornar';
    textoStatus.textContent = descStatus(sel.status);
    blocoVenda.hidden = sel.status !== 'venda';
  }
  atualizarCampos();

  const botaoSalvar = h('button', { class: 'btn', text: 'Salvar' });
  botaoSalvar.addEventListener('click', async () => {
    erroGeral.hidden = true;
    itensInd.forEach((it) => { it.erro.hidden = true; });
    const upd = { status: sel.status, obs: L.limparTexto(obs.value).slice(0, 500), motivo: '', vendaEm: '', retornarEm: '', retornarHora: '', atualizadoEm: serverTimestamp() };
    if (sel.status === 'retornar') {
      if (!dataRetorno.value || !horaRetorno.value) { erroGeral.textContent = 'Informe o dia e a hora do retorno.'; erroGeral.hidden = false; return; }
      if (new Date(`${dataRetorno.value}T${horaRetorno.value}:00`).getTime() < Date.now() - 60000) { erroGeral.textContent = 'Escolha um dia e hora que ainda não passaram.'; erroGeral.hidden = false; return; }
      upd.retornarEm = dataRetorno.value;
      upd.retornarHora = horaRetorno.value;
      pedirPermissaoAvisos();
    }
    let indicacoesNovas = null;
    if (sel.status === 'perdido') {
      upd.motivo = L.limparTexto(motivo.value).slice(0, 120);
      if (upd.motivo.length < 3) { erroGeral.textContent = 'Informe o motivo (mínimo 3 letras).'; erroGeral.hidden = false; return; }
    }
    if (sel.status === 'venda') {
      if (!dataVenda.value) { erroGeral.textContent = 'Informe a data da venda.'; erroGeral.hidden = false; return; }
      upd.vendaEm = dataVenda.value;
      const vv = L.lerValor(valorVenda.value);
      if (!vv.ok) { erroGeral.textContent = 'Valor da venda inválido. Use números, como 1.500,00.'; erroGeral.hidden = false; return; }
      // só envia o valor quando há o que gravar (evita falha se as regras novas do Firebase ainda não foram publicadas)
      if (vv.valor !== null || lead.valorVenda != null) upd.valorVenda = vv.valor;
      const v = L.validarIndicacoes(itensInd.map((it) => ({ nome: it.nome.value, cpf: it.cpf.value, telefone: it.tel.value })), lead.cpf, obrigIndic, cpfOpc);
      if (!v.ok) {
        v.erros.forEach((e, i) => { if (e) { itensInd[i].erro.textContent = e; itensInd[i].erro.hidden = false; } });
        erroGeral.textContent = obrigIndic === L.TOTAL_INDICACOES ? `Para fechar a venda, preencha as ${L.TOTAL_INDICACOES} indicações corretamente.` : (obrigIndic === 0 ? 'Há indicação preenchida de forma incompleta ou inválida: corrija ou apague os campos.' : `Para fechar a venda, preencha pelo menos ${obrigIndic} indicação (nome e CPF) corretamente.`);
        erroGeral.hidden = false;
        return;
      }
      upd.indicacoes = v.itens;
      // só viram lead as indicações preenchidas que ainda não estavam na venda
      // sem CPF só vira lead se tiver telefone (id fixo pela posição, para não duplicar ao editar a venda)
      const jaTinha = (it) => (lead.indicacoes || []).some((x) => (it.cpf ? x.cpf === it.cpf : (!x.cpf && x.nome === it.nome && (x.telefone || '') === (it.telefone || ''))));
      const novas = v.itens.map((it, pos) => ({ ...it, pos })).filter((it) => (it.cpf || it.telefone) && !jaTinha(it));
      if (novas.length) indicacoesNovas = novas;
    }
    const entrada = { em: new Date().toISOString(), por: estado.me.nome, st: sel.status };
    if (upd.obs) entrada.obs = upd.obs.slice(0, 120);
    upd.hist = [...(lead.hist || []), entrada].slice(-30);
    botaoSalvar.disabled = true;
    try {
      await updateDoc(doc(db, 'leads', lead.id), upd);
      let criadas = 0;
      let jaExistiam = 0;
      // Cada indicação usa o mesmo id de um lead importado (produto + CPF): se o CPF já está na base, não duplica.
      for (const [i, it] of (indicacoesNovas || []).entries()) {
        const idNovo = it.cpf ? L.idLead(lead.produtoId, it.cpf) : L.idIndicacao(lead.id, it.pos);
        if (estado.leadsMap.has(idNovo)) { jaExistiam++; continue; }
        try {
          await setDoc(doc(db, 'leads', idNovo), {
            nome: it.nome, cpf: it.cpf, telefone: it.telefone, produtoId: lead.produtoId, loteId: 'indicacoes',
            origem: `Indicação de ${lead.nome}`, extras: {}, ord: i, lojaId: lead.lojaId || null, consultorId: lead.consultorId || null,
            status: 'novo', motivo: '', obs: '', vendaEm: '', indicacoes: [], indicacao: true, indicadoPor: lead.nome, indicadoDe: lead.id,
            criadoEm: serverTimestamp(), hist: [],
          });
          criadas++;
        } catch (e) {
          // o consultor não enxerga leads de outras pessoas: negado aqui significa que o CPF já existe na base
          console.error('indicacao', e?.code || e);
          jaExistiam++;
        }
      }
      // mesmo cliente em outras lojas: quem vendeu tira o cliente das outras (elas ficam como "Perdido · Vendido em outra loja")
      if (sel.status === 'venda' && lead.status !== 'venda') {
        L.idsDasOutrasCopias(lead).forEach((idIrmao) => {
          updateDoc(doc(db, 'leads', idIrmao), { status: 'perdido', motivo: L.MOTIVO_VENDA_OUTRA_LOJA, atualizadoEm: serverTimestamp() })
            .catch((e) => console.warn('cópia em outra loja', idIrmao, e?.code || e)); // cópia que não existe mais ou que já foi vendida/perdida: ignora
        });
      }
      m.fechar();
      if (opcoes.fila) setTimeout(() => proximoCliente(lead.id), 300);
      if (sel.status === 'venda' && lead.status !== 'venda') celebrarVenda(); // só na virada para Vendido, não ao editar uma venda que já estava fechada
      if (!indicacoesNovas) aviso('Lead atualizado.');
      else if (!jaExistiam) aviso(`Venda registrada. ${indicacoesNovas.length === 1 ? 'A indicação virou novo lead' : `As ${indicacoesNovas.length} indicações viraram novos leads`}.`);
      else aviso(`Venda registrada. ${criadas} indicação(ões) viraram leads; ${jaExistiam} já estava(m) na base e não foi(ram) duplicada(s).`);
    } catch (e) {
      console.error('salvar lead', e?.code || e);
      erroGeral.textContent = 'Não consegui salvar. Confira a conexão e tente de novo.';
      erroGeral.hidden = false;
      botaoSalvar.disabled = false;
    }
  });

  // CLT: simulação no BMG (só aparece se o servidor-ponte estiver configurado em bmg-config.js)
  if (lead.produtoId === 'clt' && !ehDiretor()) {
    const bmg = blocoBmg({ h, api: bmgApi, lead: { id: leadId, telefone: lead.telefone }, pegarToken: () => auth.currentUser.getIdToken(), avisar: aviso });
    if (bmg) lateral.append(bmg);
  }
  lateral.append(
    h('h4', { class: 'ficha-titulo', text: 'Atendimento' }),
    h('label', { text: 'Situação' }), h('div', { class: 'status-opcoes' }, botoesStatus), textoStatus,
    blocoRetorno, blocoMotivo, blocoVenda, campo('Observação', obs), erroGeral);

  if (ehSupervisor() || ehAdmin()) lateral.append(blocoReatribuir(lead, () => m.fechar()));
  if (histLista.length) lateral.append(blocoHistorico(histLista));
  lateral.append(h('div', { class: 'acoes ficha-rodape' }, h('button', { class: 'btn sec', onclick: () => m.fechar(), text: 'Cancelar' }), botaoSalvar));
  m = abrirModal('Ficha do cliente', corpo, { largo: true });
}

// ---------- comemoração de venda fechada: foguete, fogos e confete (não bloqueia a tela) ----------
function celebrarVenda() {
  if (document.getElementById('celebra')) return;
  const reduz = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const nome = (estado.me?.nome || '').split(' ')[0];
  const cv = h('canvas', { 'aria-hidden': 'true' });
  const card = h('div', { class: 'cel-card', role: 'status' },
    h('div', { class: 'c1', text: '🚀 Decolou!' }), h('div', { class: 'c2', text: 'VENDA FECHADA!' }),
    h('div', { class: 'c4', text: `${nome ? `Parabéns, ${nome}! ` : 'Parabéns! '}Mais um cliente atendido 👏` }));
  const ov = h('div', { id: 'celebra' }, cv, card);
  document.body.append(ov);
  const fim = () => { ov.classList.add('sai'); setTimeout(() => ov.remove(), 700); };
  requestAnimationFrame(() => card.classList.add('on'));
  if (reduz) { setTimeout(fim, 2600); return; } // quem pediu menos movimento vê só o cartão

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = innerWidth; const H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const cx = cv.getContext('2d'); cx.scale(dpr, dpr);
  const CORES = ['#f59e0b', '#ef4444', '#3b82f6', '#10b981', '#a855f7', '#ec4899', '#facc15', '#22d3ee'];
  const R = (a, b) => a + Math.random() * (b - a);
  const P = [];
  const cor = () => CORES[(Math.random() * CORES.length) | 0];
  const confete = (x, y, vx, vy) => P.push({ t: 'c', x, y, vx, vy, r: R(0, 6.28), vr: R(-0.3, 0.3), w: R(6, 11), h: R(4, 7), c: cor(), vida: R(2200, 3600), nasc: performance.now() });
  const fagulha = (x, y, c) => { const a = R(0, 6.28); const v = R(2, 7.5); P.push({ t: 's', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, c, vida: R(700, 1300), nasc: performance.now() }); };
  const fogo = (x, y) => {
    const c1 = cor(); const c2 = cor();
    for (let i = 0; i < 70; i++) fagulha(x, y, i % 3 ? c1 : c2);
    for (let i = 0; i < 40; i++) { const a = R(0, 6.28); const v = R(2, 9); confete(x, y, Math.cos(a) * v, Math.sin(a) * v - 2); }
  };
  const canhao = (x, dir) => { for (let i = 0; i < 55; i++) { const a = -Math.PI / 2 + dir * R(0.15, 0.9); const v = R(9, 19); confete(x, H + 10, Math.cos(a) * v, Math.sin(a) * v); } };
  const rx = W / 2; const ry0 = H + 30; const ry1 = H * 0.26;
  let canhoes = false; let explodiu = false; const extra = [false, false];
  const ini = performance.now();
  const quadro = () => {
    const agora = performance.now(); const e = agora - ini;
    cx.clearRect(0, 0, W, H);
    if (!canhoes) { canhoes = true; canhao(0, 1); canhao(W, -1); }
    if (e < 1000) { // foguete sobe com rastro de fogo
      const k = e / 1000; const y = ry0 + (ry1 - ry0) * k * k; const x = rx + Math.sin(e / 60) * 4;
      for (let i = 0; i < 4; i++) P.push({ t: 'f', x: x + R(-5, 5), y: y + 22, vx: R(-1, 1), vy: R(2, 5), c: i % 2 ? '#f59e0b' : '#fde047', vida: R(300, 600), nasc: agora });
      cx.save(); cx.translate(x, y); cx.rotate(-Math.PI / 4); cx.font = '46px serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText('🚀', 0, 0); cx.restore();
    } else if (!explodiu) { explodiu = true; fogo(rx, ry1); }
    if (e > 1250 && !extra[0]) { extra[0] = true; fogo(W * 0.25, H * 0.3); }
    if (e > 1500 && !extra[1]) { extra[1] = true; fogo(W * 0.75, H * 0.34); }
    if (e > 1100 && e < 2600 && Math.random() < 0.7) confete(R(0, W), -12, R(-1.5, 1.5), R(1, 3));
    for (let i = P.length - 1; i >= 0; i--) {
      const q = P[i]; const idade = agora - q.nasc;
      if (idade > q.vida) { P.splice(i, 1); continue; }
      const f = 1 - idade / q.vida;
      if (q.t === 'c') {
        q.vx *= 0.985; q.vy = q.vy * 0.985 + 0.28; q.x += q.vx; q.y += q.vy; q.r += q.vr;
        cx.save(); cx.globalAlpha = Math.min(1, f * 2); cx.translate(q.x, q.y); cx.rotate(q.r); cx.scale(1, Math.cos(q.r * 1.7)); cx.fillStyle = q.c; cx.fillRect(-q.w / 2, -q.h / 2, q.w, q.h); cx.restore();
      } else {
        q.vx *= 0.96; q.vy = q.vy * 0.96 + (q.t === 's' ? 0.12 : -0.02); q.x += q.vx; q.y += q.vy;
        cx.globalAlpha = f; cx.fillStyle = q.c; cx.beginPath(); cx.arc(q.x, q.y, q.t === 's' ? 2.4 : 3 * f + 1, 0, 6.28); cx.fill(); cx.globalAlpha = 1;
      }
    }
    if (e > 4600) P.length = 0;
    if ((e < 4200 || P.length > 0) && ov.isConnected && !ov.classList.contains('sai')) requestAnimationFrame(quadro);
  };
  requestAnimationFrame(quadro);
  setTimeout(fim, 4000);
}

function blocoHistorico(itens) {
  return h('ul', { class: 'hist' }, itens.map((e) => h('li', { text: `${new Date(e.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · ${e.por} · ${rotuloStatus(e.st)}${e.obs ? ` · ${e.obs}` : ''}` })));
}

function blocoReatribuir(lead, fechar) {
  const lojaId = lead.lojaId;
  const opcoes = lojaId ? consultoresDaLoja(lojaId) : [];
  const sel = h('select', {},
    h('option', { value: '', text: 'Sem consultor (volta para a loja)' }),
    opcoes.map((u) => h('option', { value: u.id, text: nomeVendedor(u), selected: lead.consultorId === u.id })));
  const salvar = h('button', {
    class: 'btn sec peq', text: 'Mover',
    onclick: async () => {
      salvar.disabled = true;
      try {
        await updateDoc(doc(db, 'leads', lead.id), { consultorId: sel.value || null, atribuidoEm: serverTimestamp() });
        aviso('Responsável atualizado.');
        fechar();
      } catch (e) { console.error('mover', e?.code || e); aviso('Não consegui mover o lead.', 'erro'); salvar.disabled = false; }
    },
  });
  if (!lojaId) return h('p', { class: 'dica', text: 'Este lead ainda não foi enviado para uma loja.' });
  return h('div', { style: 'margin-top:14px' }, h('label', { text: 'Responsável' }), h('div', { class: 'linha' }, sel, h('div', { class: 'fixo' }, salvar)));
}

// ---------- DISTRIBUIR ----------
async function gravarEmLotes(operacoes) {
  for (let i = 0; i < operacoes.length; i += TAMANHO_LOTE_ESCRITA) {
    const b = writeBatch(db);
    operacoes.slice(i, i + TAMANHO_LOTE_ESCRITA).forEach(([ref, dados, tipo]) => { if (tipo === 'set') b.set(ref, dados); else b.update(ref, dados); });
    await b.commit();
  }
}

function viewDistribuir() {
  const d = estado.dist;
  const me = estado.me;
  const modo = ehDiretor() ? 'lojas' : ehSupervisor() ? 'consultores' : d.modo;
  const lojaAlvo = ehSupervisor() ? me.lojaId : (d.loja || lojasAtivas()[0]?.id || '');
  const reais = leadsLista().filter((l) => !l.indicacao);
  // admin também pode redistribuir a fila de uma loja (leads de qualquer origem que ainda esperam consultor) para as outras lojas
  const fonte = ehAdmin() && modo === 'lojas' && estado.lojas.some((l) => l.id === d.fonte) ? d.fonte : '';
  const pool = modo === 'lojas'
    ? (fonte ? reais.filter((l) => l.lojaId === fonte && !l.consultorId && l.status === 'novo') : reais.filter((l) => !l.lojaId && (!d.lote || l.loteId === d.lote)))
    : reais.filter((l) => l.lojaId === lojaAlvo && !l.consultorId);
  const disp = {};
  pool.forEach((l) => { disp[l.produtoId] = (disp[l.produtoId] || 0) + 1; });
  const colunas = estado.produtos.filter((p) => disp[p.id]);
  const alvos = modo === 'lojas'
    ? lojasAtivas().filter((l) => l.id !== fonte).map((l) => ({ id: l.id, nome: l.nome, sub: supervisorDaLoja(l.id)?.nome || 'sem supervisor', loja: l }))
    : consultoresDaLoja(lojaAlvo).map((u) => ({ id: u.id, nome: nomeVendedor(u), sub: '' }));

  const quadro = verTudo() ? h('div', {}, ehAdmin() ? quadroGerente() : null, quadroPendencias()) : null;
  const topo = h('div', { class: 'cartao' });
  const controles = [];
  if (ehAdmin()) {
    controles.push(h('div', {}, h('label', { text: 'Distribuir para' }), h('select', { onchange: (e) => { d.modo = e.target.value; d.plano = {}; renderConteudo(); } },
      h('option', { value: 'lojas', text: 'Lojas (da base geral)', selected: modo === 'lojas' }), h('option', { value: 'consultores', text: 'Consultores de uma loja', selected: modo === 'consultores' }))));
  }
  if (modo === 'consultores' && ehAdmin()) {
    controles.push(h('div', {}, h('label', { text: 'Loja' }), h('select', { onchange: (e) => { d.loja = e.target.value; d.plano = {}; renderConteudo(); } },
      lojasAtivas().map((l) => h('option', { value: l.id, text: l.nome, selected: l.id === lojaAlvo })))));
  }
  if (modo === 'lojas' && ehAdmin()) {
    controles.push(h('div', {}, h('label', { text: 'De onde vêm os leads' }), h('select', { onchange: (e) => { d.fonte = e.target.value; d.plano = {}; renderConteudo(); } },
      h('option', { value: '', text: 'Base geral (ainda sem loja)', selected: !fonte }),
      estado.lojas.map((l) => h('option', { value: l.id, text: `Fila da loja ${l.nome} (aguardando consultor)`, selected: l.id === fonte })))));
  }
  if (modo === 'lojas' && !fonte) {
    controles.push(h('div', {}, h('label', { text: 'Lote (opcional)' }), h('select', { onchange: (e) => { d.lote = e.target.value; d.plano = {}; renderConteudo(); } },
      h('option', { value: '', text: 'Todos os lotes' }), estado.lotes.map((l) => h('option', { value: l.id, text: l.nome, selected: d.lote === l.id })))));
  }
  topo.append(h('h2', { text: modo === 'lojas' ? 'Enviar leads para as lojas' : 'Passar leads para os consultores' }),
    ...(controles.length ? [h('div', { class: 'linha' }, controles)] : []));

  if (!estado.leadsPronto) return h('div', {}, topo, carregandoLogo());
  if (!colunas.length) return h('div', {}, quadro, topo, h('div', { class: 'cartao' }, h('p', { class: 'vazio', text: modo === 'lojas' ? 'Nenhum lead esperando distribuição.' : 'Nenhum lead da loja esperando por consultor.' })));
  if (!alvos.length) return h('div', {}, quadro, topo, h('div', { class: 'cartao' }, h('p', { class: 'vazio', text: 'Não há destinatários ativos cadastrados.' })));

  const plano = d.plano;
  const valorCelula = (alvoId, prod) => plano[alvoId]?.[prod] ?? 0;
  const celulas = new Map();
  const totaisRodape = new Map();
  const sobraRodape = new Map();
  const totaisLinha = new Map();
  const botaoEnviar = h('button', { class: 'btn', text: 'Enviar' });

  function recalcular() {
    const soma = {};
    colunas.forEach((p) => { soma[p.id] = 0; });
    alvos.forEach((a) => colunas.forEach((p) => { soma[p.id] += valorCelula(a.id, p.id); }));
    let total = 0; let erro = false;
    colunas.forEach((p) => {
      total += soma[p.id];
      totaisRodape.get(p.id).textContent = soma[p.id];
      const sobra = disp[p.id] - soma[p.id];
      sobraRodape.get(p.id).textContent = sobra;
      if (sobra < 0) erro = true;
      alvos.forEach((a) => celulas.get(`${a.id}|${p.id}`)?.classList.toggle('acima', sobra < 0));
    });
    alvos.forEach((a) => { totaisLinha.get(a.id).textContent = colunas.reduce((s, p) => s + valorCelula(a.id, p.id), 0); });
    botaoEnviar.disabled = erro || total === 0;
    botaoEnviar.textContent = total ? `Enviar ${total} leads` : 'Enviar';
  }

  const tabela = h('div', { class: 'tabela-wrap' }, h('table', { class: 'dist' },
    h('thead', {}, h('tr', {}, h('th', { text: modo === 'lojas' ? 'Loja' : 'Consultor' }),
      colunas.map((p) => h('th', { class: 'num' }, p.nome, h('br'), h('small', { text: `${disp[p.id]} disponíveis` }))), h('th', { class: 'num', text: 'Total' }))),
    h('tbody', {}, alvos.map((a) => h('tr', {},
      h('td', {}, a.nome, a.sub ? h('div', { class: 'dica', text: `Supervisor: ${a.sub}` }) : null),
      colunas.map((p) => {
        // loja que só recebe alguns produtos (ex.: só CNC) não recebe os outros
        if (a.loja && !L.lojaAceita(a.loja, p.id)) return h('td', { class: 'num', title: 'Essa loja não recebe esse produto' }, h('span', { class: 'dica', text: '—' }));
        const inp = h('input', {
          type: 'number', min: '0', max: String(disp[p.id]), step: '1', value: valorCelula(a.id, p.id) || '', inputmode: 'numeric',
          'aria-label': `${a.nome}: ${p.nome}`,
          oninput: (e) => { const n = Math.max(0, Math.floor(Number(e.target.value) || 0)); (plano[a.id] ??= {})[p.id] = n; recalcular(); },
        });
        celulas.set(`${a.id}|${p.id}`, inp);
        return h('td', { class: 'num' }, inp);
      }),
      (() => { const td = h('td', { class: 'num', text: '0' }); totaisLinha.set(a.id, td); return td; })())),
    h('tr', { class: 'rodape-dist' }, h('td', { text: 'Distribuindo' }), colunas.map((p) => { const td = h('td', { class: 'num', text: '0' }); totaisRodape.set(p.id, td); return td; }), h('td')),
    h('tr', { class: 'rodape-dist' }, h('td', { text: 'Sobra' }), colunas.map((p) => { const td = h('td', { class: 'num', text: String(disp[p.id]) }); sobraRodape.set(p.id, td); return td; }), h('td')))));

  const dividir = h('button', {
    class: 'btn sec', text: 'Dividir tudo igualmente',
    onclick: () => {
      d.plano = {};
      colunas.forEach((p) => dividirPara(p));
      renderConteudo();
    },
  });
  function dividirPara(p) {
    const quem = alvos.filter((a) => !a.loja || L.lojaAceita(a.loja, p.id));
    if (!quem.length) return;
    L.dividirIgual(disp[p.id], quem.length).forEach((q, i) => { (d.plano[quem[i].id] ??= {})[p.id] = q; });
  }
  const zerar = h('button', { class: 'btn sec', text: 'Zerar', onclick: () => { d.plano = {}; renderConteudo(); } });

  botaoEnviar.addEventListener('click', async () => {
    const v = L.validarPlano(plano, disp);
    if (!v.ok) { aviso(v.erro, 'erro'); return; }
    const porProduto = {};
    colunas.forEach((p) => { porProduto[p.id] = pool.filter((l) => l.produtoId === p.id).sort((a, b) => (a.loteId < b.loteId ? -1 : a.loteId > b.loteId ? 1 : 0) || (a.ord ?? 0) - (b.ord ?? 0)); });
    const lista = L.fatiarDistribuicao(porProduto, plano, alvos.map((a) => a.id));
    const destino = modo === 'lojas' ? 'lojas' : 'consultores';
    if (!(await confirmar('Confirmar envio', `Enviar ${lista.length} leads para ${destino}?`, 'Enviar'))) return;
    botaoEnviar.disabled = true;
    try {
      const ops = lista.map((x) => [doc(db, 'leads', x.leadId), modo === 'lojas' ? { lojaId: x.alvoId, enviadoEm: serverTimestamp(), ...(fonte ? { lojasPassadas: [] } : {}) } : { consultorId: x.alvoId, atribuidoEm: serverTimestamp() }, 'update']);
      await gravarEmLotes(ops);
      d.plano = {};
      aviso(`${lista.length} leads enviados.`);
    } catch (e) {
      console.error('distribuir', e?.code || e);
      aviso('A distribuição foi interrompida. Confira o que já foi enviado e repita o restante.', 'erro');
    }
    renderConteudo();
  });

  setTimeout(recalcular, 0);
  return h('div', {}, quadro, topo, h('div', { class: 'cartao' }, tabela,
    h('div', { class: 'acoes', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:14px' }, dividir, zerar, h('span', { style: 'flex:1' }), botaoEnviar)));
}

// ---------- RELATÓRIO ----------
function viewRelatorio() {
  const r = estado.rel;
  const rel = L.montarRelatorio(leadsLista(), { produtoId: r.produto, loteId: r.lote });
  const semLoja = verTudo() ? leadsLista().filter((l) => !l.indicacao && !l.lojaId && (!r.produto || l.produtoId === r.produto) && (!r.lote || l.loteId === r.lote)).length : 0;

  const filtros = h('div', { class: 'cartao' }, h('div', { class: 'linha' },
    h('div', {}, h('label', { text: 'Produto' }), h('select', { onchange: (e) => { r.produto = e.target.value; renderConteudo(); } },
      h('option', { value: '', text: 'Todos os produtos' }), estado.produtos.map((p) => h('option', { value: p.id, text: p.nome, selected: r.produto === p.id })))),
    verTudo() ? h('div', {}, h('label', { text: 'Lote' }), h('select', { onchange: (e) => { r.lote = e.target.value; renderConteudo(); } },
      h('option', { value: '', text: 'Todos os lotes' }), estado.lotes.map((l) => h('option', { value: l.id, text: l.nome, selected: r.lote === l.id })))) : null,
    h('div', { class: 'fixo' }, h('button', { class: 'btn sec', onclick: () => exportarRelatorio(), text: 'Exportar relatório (CSV)' }))));
  const exportarRelatorio = () => {
    const pct = (v) => L.formatarPct(v);
    const loteNome = r.lote ? (estado.lotes.find((l) => l.id === r.lote)?.nome || '') : 'Todos os lotes';
    const saida = [L.linhaCsv(['Relatório de leads · Rede Confia']), L.linhaCsv(['Produto', r.produto ? nomeProduto(r.produto) : 'Todos os produtos']),
      ...(verTudo() ? [L.linhaCsv(['Lote', loteNome])] : []), L.linhaCsv(['Gerado em', agoraBr()]), '',
      L.linhaCsv(['Leads enviados', 'Vendas', 'Conversão']), L.linhaCsv([rel.geral.leads, rel.geral.vendas, pct(rel.geral.conv)]), ''];
    if (!r.produto && rel.produtos.length) {
      saida.push(L.linhaCsv(['Produto', 'Leads', 'Vendas', 'Conversão']), ...rel.produtos.map((p) => L.linhaCsv([nomeProduto(p.id), p.leads, p.vendas, pct(p.conv)])), '');
    }
    if (dadosLojas) {
      saida.push(L.linhaCsv(['Loja', 'Supervisor', 'Leads', 'Vendas', 'Conversão', ...dadosLojas.colunas.map((p) => `${p.nome} (vendas/leads)`), 'Indicações geradas', 'Vendas das indicações']),
        ...dadosLojas.linhas.map((l) => L.linhaCsv([nomeLoja(l.id), supervisorDaLoja(l.id)?.nome || '', l.leads, l.vendas, pct(l.conv),
          ...dadosLojas.colunas.map((p) => (l.porProduto[p.id]?.leads ? `${l.porProduto[p.id].vendas}/${l.porProduto[p.id].leads}` : '')), l.indic.leads, l.indic.vendas])), '');
    }
    saida.push(L.linhaCsv(['Consultor', ...(verTudo() ? ['Loja'] : []), 'Leads', 'Vendas', 'Conversão', 'Indicações geradas', 'Vendas das indicações']),
      ...dadosConsultores.map((c) => L.linhaCsv([c.u.nome, ...(verTudo() ? [nomeLoja(c.u.lojaId)] : []), c.leads, c.vendas, pct(c.conv), c.indic.leads, c.indic.vendas])));
    baixarCsv(`relatorio-${hoje()}.csv`, saida);
  };
  let dadosLojas = null;
  let dadosConsultores = [];

  const cards = h('div', { class: 'cards' },
    h('div', { class: 'card' }, h('small', { text: 'Leads enviados' }), h('strong', { text: rel.geral.leads })),
    h('div', { class: 'card' }, h('small', { text: 'Vendas' }), h('strong', { text: rel.geral.vendas })),
    semLoja ? h('div', { class: 'card' }, h('small', { text: 'A distribuir' }), h('strong', { text: semLoja })) : null);

  const celulaConv = (t) => (t && t.leads ? `${L.formatarPct(t.conv)} (${t.vendas}/${t.leads})` : '–');
  const barra = (conv) => h('span', { class: 'barra', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round((conv || 0) * 100)}%` }));
  const indicTxt = (i) => (i && i.leads ? `${i.leads} / ${i.vendas}` : '–');

  const secoes = [filtros, cards];

  // por produto
  if (!r.produto && rel.produtos.length) {
    const melhor = rel.produtos[0];
    secoes.push(h('div', { class: 'cartao' }, h('h3', { text: melhor.conv ? `${nomeProduto(melhor.id)} converte melhor: ${L.formatarPct(melhor.conv)}` : 'Conversão por produto' }),
      h('div', { class: 'tabela-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'Produto' }), h('th', { class: 'num', text: 'Leads' }), h('th', { class: 'num', text: 'Vendas' }), h('th', { class: 'num', text: 'Conversão' }))),
        h('tbody', {}, rel.produtos.map((p) => h('tr', {}, h('td', { text: nomeProduto(p.id) }), h('td', { class: 'num', text: p.leads }), h('td', { class: 'num', text: p.vendas }), h('td', { class: 'num' }, L.formatarPct(p.conv), barra(p.conv)))))))));
  }

  // por loja (coordenador / admin) — loja e supervisor são a mesma linha
  if (verTudo()) {
    const porId = new Map(rel.lojas.map((l) => [l.id, l]));
    const linhas = lojasAtivas().map((l) => porId.get(l.id) || { id: l.id, leads: 0, vendas: 0, conv: null, porProduto: {}, indic: { leads: 0, vendas: 0 } })
      .sort((a, b) => (b.conv ?? -1) - (a.conv ?? -1) || b.leads - a.leads);
    const colunasProd = (r.produto ? estado.produtos.filter((p) => p.id === r.produto) : produtosAtivos());
    const melhorPorProduto = {};
    colunasProd.forEach((p) => {
      const max = Math.max(0, ...linhas.map((l) => l.porProduto[p.id]?.conv ?? 0));
      melhorPorProduto[p.id] = max;
    });
    dadosLojas = { linhas, colunas: colunasProd };
    const melhorLoja = linhas.find((l) => l.leads > 0);
    secoes.push(h('div', { class: 'cartao' },
      h('h3', { text: melhorLoja && melhorLoja.conv ? `${nomeLoja(melhorLoja.id)} converte melhor: ${L.formatarPct(melhorLoja.conv)}` : 'Conversão por loja' }),
      h('p', { class: 'dica', text: 'Em verde, a melhor loja em cada produto. Indicações: leads gerados / vendas deles (não entram na conversão).' }),
      h('div', { class: 'tabela-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'Loja (supervisor)' }), h('th', { class: 'num', text: 'Leads' }), h('th', { class: 'num', text: 'Vendas' }), h('th', { class: 'num', text: 'Conversão' }),
          colunasProd.map((p) => h('th', { class: 'num', text: p.nome })), h('th', { class: 'num', text: 'Indicações' }))),
        h('tbody', {}, linhas.map((l) => h('tr', {},
          h('td', {}, nomeLoja(l.id), h('div', { class: 'dica', text: supervisorDaLoja(l.id)?.nome || '' })),
          h('td', { class: 'num', text: l.leads }), h('td', { class: 'num', text: l.vendas }),
          h('td', { class: 'num' }, L.formatarPct(l.conv), barra(l.conv)),
          colunasProd.map((p) => {
            const t = l.porProduto[p.id];
            const eMelhor = t && t.leads > 0 && melhorPorProduto[p.id] > 0 && t.conv === melhorPorProduto[p.id];
            return h('td', { class: `num${eMelhor ? ' melhor' : ''}`, text: celulaConv(t) });
          }),
          h('td', { class: 'num', text: indicTxt(l.indic) }))))))));
  }

  // por consultor
  const consultores = vendedoresAtivos((u) => verTudo() || u.lojaId === estado.me.lojaId);
  const mapaC = new Map(rel.consultores.map((c) => [c.id, c]));
  const linhasC = consultores.map((u) => ({ u, ...(mapaC.get(u.id) || { leads: 0, vendas: 0, conv: null, indic: { leads: 0, vendas: 0 } }) }))
    .sort((a, b) => (b.conv ?? -1) - (a.conv ?? -1) || b.leads - a.leads);
  dadosConsultores = linhasC;
  if (!verTudo() && rel.lojas[0]) {
    secoes.push(h('div', { class: 'cartao' }, h('h3', { text: `Conversão da loja: ${L.formatarPct(rel.lojas[0].conv)}` })));
  }
  secoes.push(h('div', { class: 'cartao' }, h('h3', { text: 'Conversão por consultor' }),
    linhasC.length ? h('div', { class: 'tabela-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', { text: 'Consultor' }), verTudo() ? h('th', { text: 'Loja' }) : null, h('th', { class: 'num', text: 'Leads' }), h('th', { class: 'num', text: 'Vendas' }), h('th', { class: 'num', text: 'Conversão' }), h('th', { class: 'num', text: 'Indicações' }))),
      h('tbody', {}, linhasC.map((c) => h('tr', {}, h('td', { text: nomeVendedor(c.u) }), verTudo() ? h('td', { text: nomeLoja(c.u.lojaId) }) : null,
        h('td', { class: 'num', text: c.leads }), h('td', { class: 'num', text: c.vendas }), h('td', { class: 'num' }, L.formatarPct(c.conv), barra(c.conv)), h('td', { class: 'num', text: indicTxt(c.indic) })))))) : h('p', { class: 'vazio', text: 'Nenhum consultor cadastrado.' })));
  return h('div', {}, secoes);
}

// ---------- RANKING ----------
function viewRanking() {
  const k = estado.rank;
  const modo = ehAdmin() ? k.modo : verTudo() ? 'lojas' : 'consultores';
  const desde = k.periodo === 'hoje' ? hoje() : k.periodo === 'mes' ? `${hoje().slice(0, 8)}01` : '';
  const consultores = vendedoresAtivos((u) => verTudo() || u.lojaId === estado.me.lojaId);
  const itens = modo === 'lojas' ? lojasAtivas().map((l) => l.id) : consultores.map((u) => u.id);
  const lista = L.montarRanking(leadsLista(), { chave: modo === 'lojas' ? 'lojaId' : 'consultorId', itens, produtoId: k.produto, desde });
  const nome = (id) => (modo === 'lojas' ? nomeLoja(id) : nomeUsuario(id));
  const sub = (id) => (modo === 'lojas' ? (supervisorDaLoja(id)?.nome || '') : (verTudo() ? nomeLoja(estado.usuarios.find((u) => u.id === id)?.lojaId) : ''));
  const periodoTxt = { hoje: 'hoje', mes: 'neste mês', tudo: 'no total' }[k.periodo];

  const filtros = h('div', { class: 'cartao' }, h('div', { class: 'linha' },
    ehAdmin() ? campo('Ranking de', h('select', { onchange: (e) => { k.modo = e.target.value; renderConteudo(); } },
      h('option', { value: 'lojas', text: 'Lojas', selected: k.modo === 'lojas' }), h('option', { value: 'consultores', text: 'Consultores', selected: k.modo === 'consultores' }))) : null,
    campo('Período', h('select', { onchange: (e) => { k.periodo = e.target.value; renderConteudo(); } },
      h('option', { value: 'hoje', text: 'Hoje', selected: k.periodo === 'hoje' }), h('option', { value: 'mes', text: 'Este mês', selected: k.periodo === 'mes' }), h('option', { value: 'tudo', text: 'Tudo', selected: k.periodo === 'tudo' }))),
    campo('Produto', h('select', { onchange: (e) => { k.produto = e.target.value; renderConteudo(); } },
      h('option', { value: '', text: 'Todos os produtos' }), estado.produtos.map((p) => h('option', { value: p.id, text: p.nome, selected: k.produto === p.id }))))));

  const titulo = h('h2', { text: modo === 'lojas' ? 'Ranking das lojas' : `Ranking dos consultores${verTudo() ? '' : ` · ${nomeLoja(estado.me.lojaId)}`}` });
  if (!lista.length) return h('div', {}, filtros, h('div', { class: 'cartao' }, titulo, h('p', { class: 'vazio', text: modo === 'lojas' ? 'Nenhuma loja cadastrada.' : 'Nenhum consultor cadastrado.' })));

  const medalha = (p) => `${p}º`;
  const comVendas = lista[0].vendas > 0;
  const topo = lista.filter((x) => x.posicao <= 3).slice(0, 3);
  // pódio: 2º à esquerda, 1º no meio, 3º à direita
  const ordemPodio = comVendas ? [topo.find((x) => x.posicao === 2), topo.find((x) => x.posicao === 1), topo.find((x) => x.posicao === 3)].filter(Boolean) : [];
  const podio = comVendas ? h('div', { class: 'podio', role: 'list' }, ordemPodio.map((x) => h('div', { class: `podio-item p${x.posicao}`, role: 'listitem' },
    h('div', { class: 'podio-nome' }, h('b', { text: nome(x.id) }), h('small', { text: sub(x.id) })),
    h('div', { class: 'podio-bloco' }, h('span', { class: 'podio-pos', text: medalha(x.posicao) }), h('strong', { text: x.vendas }), h('small', { text: x.vendas === 1 ? 'venda' : 'vendas' }))))) : null;
  const noPodio = new Set(ordemPodio.map((x) => x.id));
  const resto = comVendas ? lista.filter((x) => !noPodio.has(x.id)) : lista;
  const tabela = resto.length ? h('div', { class: 'tabela-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { text: '#' }), h('th', { text: modo === 'lojas' ? 'Loja' : 'Consultor' }), h('th', { class: 'num', text: 'Vendas' }), h('th', { class: 'num', text: 'Leads' }), h('th', { class: 'num', text: 'Conversão' }))),
    h('tbody', {}, resto.map((x) => h('tr', {},
      h('td', { text: medalha(x.posicao) }),
      h('td', {}, nome(x.id), sub(x.id) ? h('div', { class: 'dica', text: sub(x.id) }) : null),
      h('td', { class: 'num', text: x.vendas }), h('td', { class: 'num', text: x.leads }), h('td', { class: 'num', text: L.formatarPct(x.conv) }))))) ) : null;
  return h('div', {}, filtros, h('div', { class: 'cartao' }, titulo,
    h('p', { class: 'dica', text: `Vendas ${periodoTxt}. Empate: maior conversão (vendas ÷ leads recebidos).` }),
    comVendas ? null : h('p', { class: 'vazio', text: `Ainda não há vendas ${periodoTxt}.` }), podio, tabela));
}

// ---------- ROTEIRO (material de consulta, todos os perfis; só o Admin publica) ----------
function idbAbrir() {
  return new Promise((ok, falha) => {
    const r = indexedDB.open('painel-roteiros', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('r');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => falha(r.error);
  });
}
async function idbLer(k) {
  try {
    const d = await idbAbrir();
    return await new Promise((ok) => { const q = d.transaction('r').objectStore('r').get(k); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); });
  } catch { return null; }
}
async function idbGravar(k, v) {
  try {
    const d = await idbAbrir();
    await new Promise((ok) => { const t = d.transaction('r', 'readwrite'); t.objectStore('r').put(v, k); t.oncomplete = ok; t.onerror = ok; });
  } catch { /* sem cache: busca de novo na próxima vez */ }
}

async function carregarRoteiro(meta) {
  const r = estado.rot;
  const chave = `${meta.id}:${meta.versao}`;
  if (r.chave === chave && r.paginas) return;
  if (r.carregando === chave) return;
  r.carregando = chave; r.erro = false;
  try {
    let paginas = await idbLer(chave);
    if (!paginas) {
      const s = await getDocs(query(collection(db, 'roteiro_paginas'), where('roteiroId', '==', meta.id), where('v', '==', meta.versao)));
      paginas = s.docs.map((d) => d.data()).sort((x, y) => x.n - y.n).map((p) => ({ n: p.n, img: p.img, texto: p.texto || '' }));
      if (paginas.length) await idbGravar(chave, paginas);
    }
    if (!paginas.length) throw new Error('vazio');
    r.paginas = paginas; r.chave = chave; r.pagina = 1; r.busca = '';
  } catch (e) {
    console.error('roteiro', e?.code || e);
    r.erro = true;
  }
  r.carregando = false;
  agendarRender();
}

function viewRoteiro() {
  const r = estado.rot;
  const ad = ehAdmin();
  const botoesAdmin = (meta) => (ad ? h('div', { class: 'linha', style: 'margin-bottom:12px' },
    h('button', { class: 'btn sec peq', onclick: () => abrirPublicarRoteiro(null), text: 'Novo roteiro (PDF)' }),
    meta ? [h('button', { class: 'btn sec peq', onclick: () => abrirPublicarRoteiro(meta), text: 'Atualizar este roteiro (PDF)' }),
      h('button', { class: 'btn sec peq', onclick: () => excluirRoteiro(meta), text: 'Excluir' })] : null) : null);

  if (!estado.roteiros.length) {
    return h('div', { class: 'cartao' }, h('h2', { text: 'Roteiro' }), botoesAdmin(null),
      h('p', { class: 'vazio', text: ad ? 'Nenhum roteiro publicado ainda. Use "Novo roteiro (PDF)".' : 'Nenhum roteiro publicado ainda.' }));
  }
  if (!estado.roteiros.some((x) => x.id === r.id)) { r.id = estado.roteiros[0].id; r.paginas = null; r.chave = ''; }
  const meta = estado.roteiros.find((x) => x.id === r.id);
  const seletor = estado.roteiros.length > 1 ? h('div', { class: 'abas-roteiro' }, estado.roteiros.map((x) => h('button', {
    'aria-pressed': String(x.id === r.id), text: x.titulo,
    onclick: () => { r.id = x.id; r.paginas = null; r.chave = ''; r.pagina = 1; r.busca = ''; renderConteudo(); },
  }))) : null;
  const atualizado = meta.atualizadoEm?.toDate ? meta.atualizadoEm.toDate().toLocaleDateString('pt-BR') : '';
  const cab = h('div', { class: 'cartao' }, h('h2', { text: meta.titulo }),
    atualizado ? h('p', { class: 'dica', text: `Atualizado em ${atualizado}${meta.atualizadoPor ? ` por ${meta.atualizadoPor}` : ''}` }) : null,
    seletor, botoesAdmin(meta));

  if (r.chave !== `${meta.id}:${meta.versao}`) {
    r.paginas = null;
    if (!r.erro) carregarRoteiro(meta);
    return h('div', {}, cab, r.erro
      ? h('div', { class: 'cartao' }, h('p', { class: 'erro', role: 'alert', text: 'Não consegui abrir o roteiro. Recarregue a página e tente de novo.' }))
      : carregandoLogo('Abrindo o roteiro…'));
  }
  const paginas = r.paginas;
  const total = paginas.length;
  r.pagina = Math.min(Math.max(1, r.pagina), total);
  const ir = (n) => { r.pagina = Math.min(Math.max(1, n), total); renderConteudo(); window.scrollTo(0, 0); };
  const atual = paginas[r.pagina - 1];

  const busca = h('input', {
    type: 'search', value: r.busca, placeholder: 'Buscar no roteiro (ex.: margem, token, prazo)…', 'aria-label': 'Buscar no roteiro',
    oninput: (e) => { r.busca = e.target.value; clearTimeout(estado.tBusca); estado.tBusca = setTimeout(() => { renderConteudo(); const i = document.querySelector('#conteudo input[type=search]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); },
  });
  const termo = L.semAcento(r.busca).toLowerCase().trim();
  let resultados = null;
  if (termo.length >= 2) {
    resultados = paginas.map((p) => {
      const t = L.semAcento(p.texto).toLowerCase();
      const i = t.indexOf(termo);
      return i < 0 ? null : { n: p.n, trecho: `${i > 40 ? '…' : ''}${p.texto.slice(Math.max(0, i - 40), i + 90).trim()}…` };
    }).filter(Boolean);
  }
  const blocoBusca = h('div', { class: 'cartao' }, busca,
    resultados ? (resultados.length
      ? h('ul', { class: 'res-roteiro' }, resultados.slice(0, 30).map((x) => h('li', {}, h('button', { class: 'link', onclick: () => { r.busca = ''; ir(x.n); }, text: `Página ${x.n}` }), h('span', { text: ` · ${x.trecho}` }))))
      : h('p', { class: 'dica', text: 'Não achei esse termo no roteiro.' })) : null);

  const nav = (extra) => h('div', { class: 'nav-roteiro' + (extra ? ` ${extra}` : '') },
    h('button', { class: 'btn sec', disabled: r.pagina <= 1, onclick: () => ir(r.pagina - 1), text: '← Anterior' }),
    h('select', { 'aria-label': 'Ir para a página', onchange: (e) => ir(Number(e.target.value)) },
      paginas.map((p) => h('option', { value: p.n, text: `Página ${p.n} de ${total}`, selected: p.n === r.pagina }))),
    h('button', { class: 'btn sec', disabled: r.pagina >= total, onclick: () => ir(r.pagina + 1), text: 'Próxima →' }));
  const imagem = h('img', { class: 'slide', src: atual.img, alt: `Roteiro, página ${r.pagina} de ${total}`, title: 'Toque para ampliar',
    onclick: () => { const m = abrirModal(`Página ${r.pagina} de ${total}`, h('img', { class: 'slide', src: atual.img, alt: `Roteiro, página ${r.pagina}` }), { largo: true }); return m; } });
  return h('div', {}, cab, blocoBusca, h('div', { class: 'cartao' }, nav(), imagem, nav('baixo')));
}

document.addEventListener('keydown', (e) => {
  if (estado.aba !== 'roteiro' || !estado.me || !estado.rot.paginas) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName) || document.querySelector('.modal')) return;
  const r = estado.rot;
  if (e.key === 'ArrowRight' && r.pagina < r.paginas.length) { r.pagina++; renderConteudo(); } else if (e.key === 'ArrowLeft' && r.pagina > 1) { r.pagina--; renderConteudo(); }
});

async function lerPdfEmPaginas(arquivo, aoAvancar) {
  const pdfjs = await import(new URL('./vendor/pdfjs/pdf.min.js', document.baseURI).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.js', document.baseURI).href;
  const doc = await pdfjs.getDocument({ data: await arquivo.arrayBuffer(), isEvalSupported: false }).promise;
  const paginas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    aoAvancar(n, doc.numPages);
    const pg = await doc.getPage(n);
    const v0 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: Math.min(2, 1280 / v0.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    let img = '';
    for (const q of [0.75, 0.6, 0.45]) { img = canvas.toDataURL('image/jpeg', q); if (img.length < 700000) break; }
    if (img.length >= 900000) throw new Error(`A página ${n} ficou pesada demais.`);
    const tc = await pg.getTextContent();
    const texto = L.limparTexto(tc.items.map((i) => i.str).join(' ')).slice(0, 4000);
    paginas.push({ n, img, texto });
    pg.cleanup();
  }
  await doc.destroy();
  return paginas;
}

function abrirPublicarRoteiro(meta) {
  const titulo = h('input', { type: 'text', maxlength: '80', value: meta ? meta.titulo : '', placeholder: 'Ex.: BMG – Consignado Privado Trabalhador' });
  const arquivo = h('input', { type: 'file', accept: '.pdf,application/pdf' });
  const erro = h('div', { class: 'erro', hidden: true, role: 'alert' });
  const andamento = h('p', { class: 'dica', 'aria-live': 'polite' });
  const botao = h('button', { class: 'btn', text: meta ? 'Atualizar roteiro' : 'Publicar roteiro' });
  let m;
  botao.addEventListener('click', async () => {
    erro.hidden = true;
    const t = L.limparTexto(titulo.value);
    const f = arquivo.files[0];
    const id = meta ? meta.id : L.slug(t);
    if (t.length < 3 || !id) { erro.textContent = 'Informe o título do roteiro.'; erro.hidden = false; return; }
    if (!meta && estado.roteiros.some((x) => x.id === id)) { erro.textContent = 'Já existe um roteiro com esse título. Use "Atualizar este roteiro".'; erro.hidden = false; return; }
    if (!f) { erro.textContent = 'Escolha o arquivo PDF.'; erro.hidden = false; return; }
    if (f.size > 40 * 1024 * 1024) { erro.textContent = 'O PDF é grande demais (máximo 40 MB).'; erro.hidden = false; return; }
    botao.disabled = true; arquivo.disabled = true; titulo.disabled = true;
    try {
      const paginas = await lerPdfEmPaginas(f, (n, tot) => { andamento.textContent = `Preparando a página ${n} de ${tot}…`; });
      if (!paginas.length) throw new Error('PDF sem páginas');
      const versao = Date.now();
      let lote = []; let bytes = 0; let feitas = 0;
      const gravar = async () => {
        if (!lote.length) return;
        const b = writeBatch(db);
        lote.forEach((p) => b.set(doc(db, 'roteiro_paginas', `${id}_${versao}_${String(p.n).padStart(3, '0')}`), { roteiroId: id, v: versao, n: p.n, img: p.img, texto: p.texto }));
        await b.commit();
        feitas += lote.length; lote = []; bytes = 0;
        andamento.textContent = `Enviando… ${feitas} de ${paginas.length} páginas`;
      };
      for (const p of paginas) {
        if (bytes + p.img.length > 6000000 || lote.length >= 20) await gravar();
        lote.push(p); bytes += p.img.length;
      }
      await gravar();
      await setDoc(doc(db, 'roteiros', id), { titulo: t, paginas: paginas.length, versao, arquivo: f.name.slice(0, 120), atualizadoEm: serverTimestamp(), atualizadoPor: estado.me.nome });
      // versões antigas saem depois que a nova já está no ar
      try {
        const velhas = await getDocs(query(collection(db, 'roteiro_paginas'), where('roteiroId', '==', id)));
        const apagar = velhas.docs.filter((d) => d.data().v !== versao).map((d) => d.id);
        for (let i = 0; i < apagar.length; i += TAMANHO_LOTE_ESCRITA) {
          const b = writeBatch(db);
          apagar.slice(i, i + TAMANHO_LOTE_ESCRITA).forEach((pid) => b.delete(doc(db, 'roteiro_paginas', pid)));
          await b.commit();
        }
      } catch (e) { console.error('limpeza roteiro', e?.code || e); }
      estado.rot.id = id; estado.rot.paginas = null; estado.rot.chave = ''; estado.rot.erro = false;
      m.fechar();
      aviso('Roteiro publicado. Já aparece para todos.');
    } catch (e) {
      console.error('publicar roteiro', e?.code || e?.message || e);
      erro.textContent = String(e?.code).includes('permission') ? 'Sem permissão para publicar. Confira se as regras novas do Firebase foram publicadas.' : (e?.message?.includes('pesada') ? e.message : 'Não consegui ler ou enviar o PDF. Tente de novo.');
      erro.hidden = false; andamento.textContent = '';
      botao.disabled = false; arquivo.disabled = false; titulo.disabled = !!meta ? true : false;
    }
  });
  if (meta) titulo.disabled = true;
  m = abrirModal(meta ? 'Atualizar roteiro' : 'Novo roteiro', h('div', {},
    campo('Título', titulo, meta ? 'O título continua o mesmo. Só o conteúdo é trocado.' : ''), campo('Arquivo PDF', arquivo, 'Cada página vira uma imagem pesquisável. Pode levar alguns minutos para PDFs grandes.'),
    andamento, erro, h('div', { class: 'acoes' }, botao)));
}

async function excluirRoteiro(meta) {
  if (!(await confirmar('Excluir roteiro', `Apagar "${meta.titulo}" para todos? Não dá para desfazer.`, 'Excluir', true))) return;
  try {
    const s = await getDocs(query(collection(db, 'roteiro_paginas'), where('roteiroId', '==', meta.id)));
    const ids = s.docs.map((d) => d.id);
    for (let i = 0; i < ids.length; i += TAMANHO_LOTE_ESCRITA) {
      const b = writeBatch(db);
      ids.slice(i, i + TAMANHO_LOTE_ESCRITA).forEach((pid) => b.delete(doc(db, 'roteiro_paginas', pid)));
      await b.commit();
    }
    await deleteDoc(doc(db, 'roteiros', meta.id));
    estado.rot.id = null; estado.rot.paginas = null; estado.rot.chave = '';
    aviso('Roteiro excluído.');
  } catch (e) { console.error('excluir roteiro', e?.code || e); aviso('Não consegui excluir.', 'erro'); }
}


// ---------- Nova Vida (higienização por API, só CPF) ----------
const CUSTO_NV = 0.03; // R$ por CPF consultado
const cacheNv = new Map(); // cpf -> resultado já pago nesta sessão (não paga de novo se der erro no meio)
const LOTE_NV = 40;

async function consultarNovaVida(cpfs, progresso) {
  const pendentes = [...new Set(cpfs)].filter((c) => !cacheNv.has(c));
  let parou = null;
  const erros = [];
  for (let i = 0; i < pendentes.length; i += LOTE_NV) {
    progresso(i, pendentes.length);
    const r = await fetch(`${nvApi.replace(/\/+$/, '')}/higienizar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
      body: JSON.stringify({ cpfs: pendentes.slice(i, i + LOTE_NV) }),
    });
    let j = null;
    try { j = await r.json(); } catch { /* sem corpo */ }
    if (!r.ok) throw new Error(j?.erro || 'Não consegui falar com o servidor do Nova Vida.');
    for (const x of j.resultados || []) {
      if (x.status === 'retorno' || x.status === 'sem_retorno') cacheNv.set(x.cpf, x);
      else if (x.status === 'erro') erros.push(x.cpf);
    }
    if (j.parou) { parou = j.parou; break; }
  }
  progresso(pendentes.length, pendentes.length);
  return { parou, erros };
}

// ---------- IMPORTAR (admin) ----------
// Situação da busca automática na Plura (o robô roda sozinho a cada 15 minutos).
function cartaoPlura() {
  const p = estado.plura;
  if (p === undefined) return null;
  if (p === null) return h('div', { class: 'cartao' }, h('h3', { text: 'Plura (busca automática)' }), h('p', { class: 'dica', text: 'Ainda não rodou. Quando o robô for ligado, a situação aparece aqui.' }));
  const ms = p.ultimaExecucaoEm?.toMillis?.();
  const min = ms ? Math.max(0, Math.round((Date.now() - ms) / 60000)) : null;
  const quando = min === null ? '—' : min < 1 ? 'agora há pouco' : min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.floor(min / 60)} h` : `há ${Math.floor(min / 1440)} dia(s)`;
  const parado = min !== null && min > 45;
  return h('div', { class: 'cartao' }, h('h3', { text: 'Plura (busca automática)' }),
    h('p', {}, `Última busca: ${quando}. ${p.ultimoResultado || ''}`),
    p.ultimoErro ? h('div', { class: 'erro', role: 'alert', text: p.ultimoErro }) : null,
    parado ? h('div', { class: 'erro', role: 'alert', text: 'O robô não busca há mais de 45 minutos. Confira o Worker painel-plura na Cloudflare.' }) : null,
    h('p', { class: 'dica', text: `${p.importadosTotal || 0} leads trazidos da Plura até agora. Eles entram como CLT, origem "Plura".` }));
}

// Limpa a fila de uma loja: o que é da Plura passa para outra loja, o resto é apagado (só admin).
function cartaoLimparFila() {
  if (!ehAdmin()) return null;
  const achar = (re) => estado.lojas.find((l) => re.test(L.slug(l.nome)))?.id || '';
  const sel = (rotulo, valor) => {
    const s = h('select', {}, h('option', { value: '', text: 'Escolha…' }), estado.lojas.map((l) => h('option', { value: l.id, text: l.nome, selected: l.id === valor })));
    return { s, c: campo(rotulo, s) };
  };
  const de = sel('Loja que será esvaziada', achar(/para-de-minas/));
  const para = sel('Leads da Plura vão para', achar(/araguari/));
  const resumo = h('p', {});
  const botao = h('button', { class: 'btn perigo', text: 'Limpar fila' });
  const fila = () => leadsLista().filter((l) => !l.indicacao && l.lojaId === de.s.value && !l.consultorId);
  const atualizar = () => {
    const f = fila();
    const plura = f.filter((l) => l.origem === 'Plura').length;
    resumo.textContent = de.s.value ? `Aguardando distribuição nessa loja: ${f.length}. Da Plura (passam para a outra loja): ${plura}. Outros (serão apagados): ${f.length - plura}.` : '';
    botao.disabled = !de.s.value || !para.s.value || de.s.value === para.s.value || !f.length;
  };
  de.s.addEventListener('change', atualizar);
  para.s.addEventListener('change', atualizar);
  botao.addEventListener('click', async () => {
    const f = fila();
    const mover = f.filter((l) => l.origem === 'Plura');
    const apagar = f.filter((l) => l.origem !== 'Plura');
    const nomeDe = estado.lojas.find((l) => l.id === de.s.value)?.nome;
    const nomePara = estado.lojas.find((l) => l.id === para.s.value)?.nome;
    const texto = `Em ${nomeDe}: ${mover.length} leads da Plura passam para ${nomePara} e ${apagar.length} leads de outras origens serão apagados. Quem já está com consultor não é mexido. Apagar não pode ser desfeito.`;
    const ok = apagar.length ? await confirmarDigitando('Limpar fila da loja', texto, 'EXCLUIR') : await confirmar('Limpar fila da loja', texto, 'Passar leads');
    if (!ok) return;
    botao.disabled = true;
    try {
      await gravarEmLotes(mover.map((l) => [doc(db, 'leads', l.id), { lojaId: para.s.value, enviadoEm: serverTimestamp() }, 'update']));
      const refs = apagar.map((l) => doc(db, 'leads', l.id));
      for (let i = 0; i < refs.length; i += TAMANHO_LOTE_ESCRITA) {
        const b = writeBatch(db);
        refs.slice(i, i + TAMANHO_LOTE_ESCRITA).forEach((r) => b.delete(r));
        await b.commit();
      }
      aviso(`Pronto: ${mover.length} passaram para ${nomePara} e ${apagar.length} foram apagados.`);
    } catch (e) {
      console.error('limpar fila', e?.code || e);
      aviso('Parou no meio. Tente de novo: o que já foi feito continua feito.', 'erro');
    }
    atualizar();
  });
  atualizar();
  return h('div', { class: 'cartao' }, h('h3', { text: 'Limpar fila de uma loja' }),
    h('p', { class: 'dica', text: 'Só mexe em lead que está aguardando distribuição na loja (sem consultor). Leads da Plura passam para a loja escolhida; os de outras origens são apagados.' }),
    h('div', { class: 'linha' }, de.c, para.c), resumo, h('div', { class: 'acoes' }, botao));
}

// Tira de uma loja os leads de produto que ela não recebe (ex.: Pará de Minas só CNC) e divide entre as outras lojas que recebem o produto (só admin).
function cartaoForaDaLoja() {
  if (!ehAdmin()) return null;
  const restritas = estado.lojas.filter((l) => l.ativo !== false && Array.isArray(l.produtos) && l.produtos.length);
  if (!restritas.length) return h('div', { class: 'cartao' }, h('h3', { text: 'Leads de produto que a loja não recebe' }),
    h('p', { class: 'dica', text: 'Nenhuma loja está limitada a alguns produtos. Em Cadastros > Lojas > Editar, marque os produtos que a loja recebe; depois volte aqui para tirar os leads que já estão nela.' }));
  const achar = estado.lojas.find((l) => /para-de-minas/.test(L.slug(l.nome)) && restritas.includes(l));
  const sel = h('select', {}, restritas.map((l) => h('option', { value: l.id, text: l.nome, selected: achar ? l.id === achar.id : false })));
  const resumo = h('div', {});
  const botao = h('button', { class: 'btn', text: 'Passar para as outras lojas' });
  const calcular = () => {
    const loja = estado.lojas.find((l) => l.id === sel.value);
    const fora = loja ? L.leadsForaDaLoja(leadsLista(), loja) : [];
    const { destinos, semDestino } = loja ? L.redistribuirLeads(fora, lojasAtivas(), loja.id) : { destinos: [], semDestino: [] };
    return { loja, fora, destinos, semDestino };
  };
  const atualizar = () => {
    limpar(resumo);
    if (!estado.leadsPronto) { resumo.append(h('p', { class: 'dica', text: 'Carregando os leads…' })); botao.disabled = true; return; }
    const { loja, fora, destinos, semDestino } = calcular();
    const comCons = fora.filter((l) => l.consultorId).length;
    const porProd = {};
    fora.forEach((l) => { porProd[nomeProduto(l.produtoId)] = (porProd[nomeProduto(l.produtoId)] || 0) + 1; });
    resumo.append(...[h('p', {}, `${loja?.nome || ''} recebe só: ${(loja?.produtos || []).map((id) => nomeProduto(id)).join(', ')}.`),
      h('p', {}, fora.length ? `Aguardando contato (Não contatado) de outros produtos: ${fora.length} (${Object.entries(porProd).map(([k, v]) => `${k}: ${v}`).join(', ')}). ${comCons ? `${comCons} ${comCons === 1 ? 'já está' : 'já estão'} com consultor e ${comCons === 1 ? 'volta' : 'voltam'} para a fila da loja nova.` : ''}` : 'Nenhum lead de outro produto aguardando contato nessa loja.'),
      semDestino.length ? h('div', { class: 'erro', role: 'alert', text: `${semDestino.length} lead(s) não têm nenhuma outra loja que receba o produto e ficam onde estão.` }) : null,
      h('p', { class: 'dica', text: 'Quem já está em conversa, com proposta, vendido ou perdido não é mexido, nem os leads de indicação.' })].filter(Boolean));
    botao.disabled = !destinos.length;
  };
  sel.addEventListener('change', atualizar);
  botao.addEventListener('click', async () => {
    const { loja, destinos } = calcular();
    if (!loja || !destinos.length) return;
    const porLoja = {};
    destinos.forEach((x) => { porLoja[nomeLoja(x.lojaId)] = (porLoja[nomeLoja(x.lojaId)] || 0) + 1; });
    const texto = `Passar ${destinos.length} leads de ${loja.nome} para: ${Object.entries(porLoja).map(([k, v]) => `${k} (${v})`).join(', ')}. Eles voltam como "Não contatado", sem consultor, na fila da loja nova.`;
    if (!(await confirmar('Passar leads para as outras lojas', texto, 'Passar leads'))) return;
    botao.disabled = true;
    try {
      await gravarEmLotes(destinos.map((x) => [doc(db, 'leads', x.id), { lojaId: x.lojaId, enviadoEm: serverTimestamp(), consultorId: null, lojasPassadas: [] }, 'update']));
      aviso(`Pronto: ${destinos.length} leads passaram para as outras lojas.`);
    } catch (e) {
      console.error('fora da loja', e?.code || e);
      aviso('Parou no meio. Abra de novo e repita: o que já foi passado continua passado.', 'erro');
    }
    atualizar();
  });
  atualizar();
  return h('div', { class: 'cartao' }, h('h3', { text: 'Leads de produto que a loja não recebe' }),
    h('p', { class: 'dica', text: 'Para lojas limitadas a alguns produtos: passa os leads de outros produtos que estão aguardando contato para as outras lojas que recebem aquele produto, dividindo igual.' }),
    campo('Loja', sel), resumo, h('div', { class: 'acoes' }, botao));
}

// Cadastro manual de leads (só admin): digita CPF, nome e telefone e escolhe a loja que recebe.
function cartaoLeadsManuais() {
  if (!ehAdmin()) return null;
  const produto = h('select', {}, produtosAtivos().map((p) => h('option', { value: p.id, text: p.nome, selected: p.nome.toLowerCase() === 'clt' })));
  const origem = h('input', { type: 'text', maxlength: '60', value: 'Manual' });
  const loja = h('select', {}, h('option', { value: '', text: 'Sem loja (fica na base geral)' }), lojasAtivas().map((l) => h('option', { value: l.id, text: l.nome })));
  const texto = h('textarea', { rows: '5', placeholder: 'Um lead por linha: CPF; Nome; Telefone\nEx.: 123.456.789-09; Maria da Silva; (31) 99999-0000' });
  const saida = h('div', {});
  const botao = h('button', { class: 'btn', text: 'Cadastrar leads' });
  [produto, origem, loja, texto].forEach((el) => el.addEventListener(el === texto || el === origem ? 'input' : 'change', () => { estado.importarEmUso = true; }));
  botao.addEventListener('click', async () => {
    limpar(saida);
    if (!estado.leadsPronto) { aviso('Aguarde: carregando os leads existentes.', 'erro'); return; }
    const org = L.limparTexto(origem.value).slice(0, 60);
    if (!org) { aviso('Informe a origem dos leads.', 'erro'); return; }
    const existentes = new Set(leadsLista().filter((l) => !l.indicacao).map((l) => L.idLead(l.produtoId, l.cpf)));
    const problemas = [];
    const novos = [];
    const vistos = new Set();
    texto.value.split(/\r?\n/).forEach((linha, i) => {
      if (!linha.trim()) return;
      const [cpfBruto, nomeBruto, telBruto = ''] = linha.split(/[;\t]/).map((x) => x.trim());
      const cpf = L.normalizarCpf(cpfBruto);
      const nome = L.limparTexto(nomeBruto || '').slice(0, 120);
      const rot = `Linha ${i + 1}`;
      if (!L.cpfValido(cpf)) { problemas.push(`${rot}: CPF inválido`); return; }
      if (nome.length < 2) { problemas.push(`${rot}: falta o nome`); return; }
      const id = L.idLead(produto.value, cpf);
      if (vistos.has(id)) { problemas.push(`${rot}: CPF repetido na lista`); return; }
      if (existentes.has(id)) { problemas.push(`${rot}: esse CPF já está na base nesse produto`); return; }
      vistos.add(id);
      const telefone = L.normalizarTelefone(telBruto);
      const extras = {};
      if (telBruto && !telefone) extras['Telefone (sem DDD)'] = telBruto.slice(0, 20);
      novos.push({ id, cpf, nome, telefone, extras });
    });
    if (problemas.length) saida.append(h('div', { class: 'erro', role: 'alert' }, h('div', { text: 'Corrija e tente de novo (nada foi cadastrado):' }), h('ul', {}, problemas.slice(0, 20).map((x) => h('li', { text: x })))));
    if (problemas.length || !novos.length) { if (!novos.length && !problemas.length) aviso('Digite pelo menos um lead.', 'erro'); return; }
    const nomeLoja = loja.value ? estado.lojas.find((l) => l.id === loja.value)?.nome : '';
    if (loja.value && !L.lojaAceita(estado.lojas.find((l) => l.id === loja.value), produto.value)) { aviso('Essa loja não recebe esse produto. Escolha outra loja.', 'erro'); return; }
    if (!(await confirmar('Cadastrar leads', `Cadastrar ${novos.length} lead(s) ${nomeLoja ? `direto na loja ${nomeLoja}` : 'na base geral, sem loja'}?`, 'Cadastrar'))) return;
    botao.disabled = true;
    try {
      const loteId = `m${Date.now().toString(36)}`;
      const ops = [[doc(db, 'lotes', loteId), { nome: `${nomeProduto(produto.value)} · ${org} · ${agoraBr()}`, produtoId: produto.value, origem: org, total: novos.length, criadoEm: serverTimestamp(), criadoPor: estado.me.nome }, 'set']];
      novos.forEach((l, i) => ops.push([doc(db, 'leads', l.id), {
        nome: l.nome, cpf: l.cpf, telefone: l.telefone, produtoId: produto.value, loteId, origem: org, extras: l.extras, ord: i,
        lojaId: loja.value || null, ...(loja.value ? { enviadoEm: serverTimestamp() } : {}), consultorId: null, status: 'novo', motivo: '', obs: '', vendaEm: '', indicacoes: [], indicacao: false, indicadoPor: '', indicadoDe: '',
        criadoEm: serverTimestamp(), hist: [],
      }, 'set']));
      await gravarEmLotes(ops);
      texto.value = '';
      estado.importarEmUso = false;
      aviso(`${novos.length} lead(s) cadastrado(s)${nomeLoja ? ` na loja ${nomeLoja}` : ''}.`);
    } catch (e) {
      console.error('lead manual', e?.code || e);
      aviso('Não consegui cadastrar. Confira a conexão e tente de novo.', 'erro');
    }
    botao.disabled = false;
  });
  return h('div', { class: 'cartao' }, h('h3', { text: 'Cadastrar leads manualmente' }),
    h('p', { class: 'dica', text: 'Para quando o lead não vem de planilha. Funciona também para trazer de volta um cliente que fechou venda e foi apagado pela limpeza.' }),
    h('div', { class: 'linha' }, campo('Produto', produto), campo('Origem', origem), campo('Enviar para a loja', loja)),
    campo('Leads (CPF; Nome; Telefone)', texto, 'Um por linha. O telefone é opcional.'),
    saida, h('div', { class: 'acoes' }, botao));
}

// Tela "Relacionar colunas": a pessoa diz qual coluna é o nome, o CPF, os telefones e a margem; o resto vai para a ficha com o nome original.
function cartaoRelacionarColunas(cab, sug, escolha, aoMudar) {
  const rotulo = (i) => L.limparTexto(cab[i]) || `Coluna ${i + 1}`;
  const colunas = cab.map((_, i) => i).filter((i) => L.limparTexto(cab[i]));
  const seletor = (valor, vazio) => h('select', {},
    vazio ? h('option', { value: '-1', text: vazio, selected: valor < 0 }) : null,
    colunas.map((i) => h('option', { value: String(i), text: rotulo(i), selected: i === valor })));
  const aplicar = (extra) => aoMudar({ ...escolha, ...extra });
  const semLargura = 'width:auto;flex:none;margin:0';
  const usar = h('input', { type: 'checkbox', id: 'relacionar-colunas', checked: !!escolha.usar, style: semLargura });
  usar.addEventListener('change', () => aplicar({ usar: usar.checked }));
  const topo = h('label', { for: 'relacionar-colunas', style: 'display:flex;gap:8px;align-items:center;justify-content:flex-start;font-weight:600;margin:0 0 8px' }, usar, 'Relacionar as colunas eu mesmo');
  if (!escolha.usar) {
    return h('div', { class: 'cartao' }, topo,
      h('p', { class: 'dica', text: sug.conhecido ? 'Esta planilha tem um formato que o painel já conhece e lê sozinho.' : 'Marque para escolher quais colunas são o nome, o CPF, os telefones e a margem. Todas as outras vão para a ficha do cliente com o nome da coluna.' }));
  }
  const nome = seletor(escolha.nome, escolha.nome < 0 ? 'Escolha…' : null);
  const cpf = seletor(escolha.cpf, escolha.cpf < 0 ? 'Escolha…' : null);
  const margem = seletor(escolha.margem, '— sem margem —');
  nome.addEventListener('change', () => aplicar({ nome: Number(nome.value) }));
  cpf.addEventListener('change', () => aplicar({ cpf: Number(cpf.value) }));
  margem.addEventListener('change', () => aplicar({ margem: Number(margem.value) }));
  const marcados = new Set(escolha.tels || []);
  const ordemTel = [...colunas.filter((i) => marcados.has(i)), ...colunas.filter((i) => !marcados.has(i))]; // as marcadas primeiro
  const caixas = ordemTel.map((i) => {
    const c = h('input', { type: 'checkbox', checked: marcados.has(i), style: semLargura });
    c.addEventListener('change', () => {
      const novo = new Set(escolha.tels || []);
      if (c.checked) novo.add(i); else novo.delete(i);
      aplicar({ tels: colunas.filter((x) => novo.has(x)) }); // ordem da planilha: o primeiro que dá para discar é o principal
    });
    return h('label', { style: 'display:flex;gap:6px;align-items:center;justify-content:flex-start;padding:2px 0;margin:0;font-weight:400' }, c, rotulo(i));
  });
  return h('div', { class: 'cartao' }, topo,
    h('div', { class: 'linha' }, campo('Nome do cliente', nome), campo('CPF', cpf), campo('Margem disponível', margem)),
    h('label', { text: 'Telefones (marque todas as colunas que têm telefone)' }),
    h('div', { style: 'max-height:190px;overflow:auto;border:1px solid var(--borda,#ddd);border-radius:8px;padding:6px 10px;margin-bottom:6px' }, caixas),
    h('p', { class: 'dica', text: 'O primeiro telefone que dá para discar é o principal; os outros ficam como Telefone 2, 3… Todas as demais colunas vão para a ficha com o nome que têm na planilha. A escolha fica guardada para planilhas com as mesmas colunas.' }));
}

function viewImportar() {
  const produto = h('select', { required: true });
  const origem = h('input', { type: 'text', maxlength: '60', placeholder: 'Ex.: Base Saque Outubro, Campanha Instagram' });
  const arquivo = h('input', { type: 'file', accept: '.xlsx,.csv,.txt' });
  const atualizarExist = h('input', { type: 'checkbox', id: 'atualizar-existentes' });
  const liberarApagados = h('input', { type: 'checkbox', id: 'liberar-apagados' });
  const higienizarNv = h('input', { type: 'checkbox', id: 'higienizar-nv' });
  const arquivoNv = h('input', { type: 'file', accept: '.xlsx,.csv,.txt' });
  const destino = h('select', {});
  // As listas de produtos e lojas podem chegar depois de a tela abrir; esta função as refaz sem perder o que a pessoa já escolheu.
  let assinaturaOpcoes = '';
  const montarOpcoes = () => {
    const prods = produtosAtivos();
    const lojasA = lojasAtivas();
    const ass = `${prods.map((x) => `${x.id}:${x.nome}`).join(',')}|${lojasA.map((x) => `${x.id}:${x.nome}`).join(',')}`;
    if (ass === assinaturaOpcoes) return false;
    assinaturaOpcoes = ass;
    const [pAtual, dAtual] = [produto.value, destino.value];
    limpar(produto); limpar(destino);
    produto.append(h('option', { value: '', text: prods.length ? 'Escolha…' : 'Carregando produtos…' }), ...prods.map((x) => h('option', { value: x.id, text: x.nome })));
    destino.append(
      h('option', { value: '', text: 'O Coordenador divide entre as lojas (padrão)' }),
      h('option', { value: '*', text: 'Direto para os supervisores, dividido igual entre as lojas' }),
      h('option', { value: '@', text: 'Todos os supervisores ao mesmo tempo (cada loja recebe todos os clientes)' }),
      h('option', { value: '#', text: 'Direto para os consultores que eu marcar (dividido igual)' }),
      ...lojasA.map((l) => h('option', { value: l.id, text: `Direto para o supervisor da loja ${l.nome}` })));
    produto.value = pAtual; destino.value = dAtual;
    return true;
  };
  montarOpcoes();
  let destinoMexido = false; // se a pessoa escolheu, o painel para de sugerir
  destino.addEventListener('change', () => { destinoMexido = true; });
  // lista para marcar os consultores (destino '#'); quem é de loja que não recebe o produto fica desligado
  const marcados = new Set();
  const listaConsultores = h('div', { class: 'cartao-interno', hidden: true });
  const consultoresMarcados = () => estado.usuarios.filter((u) => u.role === 'consultor' && u.ativo && marcados.has(u.id));
  const desenharConsultores = () => {
    limpar(listaConsultores);
    const lojasDe = [...new Set(estado.usuarios.filter((u) => u.role === 'consultor' && u.ativo).map((u) => u.lojaId))].sort((a, b) => nomeLoja(a).localeCompare(nomeLoja(b), 'pt-BR'));
    const caixas = [];
    const grupos = lojasDe.map((lojaId) => {
      const aceita = !produto.value || L.lojaAceita(estado.lojas.find((x) => x.id === lojaId), produto.value);
      const pessoas = estado.usuarios.filter((u) => u.role === 'consultor' && u.ativo && u.lojaId === lojaId);
      if (!aceita) pessoas.forEach((u) => marcados.delete(u.id));
      return h('div', { class: 'grupo-consultores' }, h('h4', { text: aceita ? nomeLoja(lojaId) : `${nomeLoja(lojaId)} · não recebe esse produto` }),
        pessoas.map((u) => {
          const c = h('input', { type: 'checkbox', checked: marcados.has(u.id), disabled: !aceita, style: 'width:auto;flex:none;margin:0' });
          c.addEventListener('change', () => { if (c.checked) marcados.add(u.id); else marcados.delete(u.id); estado.importarEmUso = true; atualizarContagem(); analisar(); });
          caixas.push([u, c]);
          return h('label', { style: 'display:flex;gap:8px;align-items:center;justify-content:flex-start;padding:3px 0;margin:0;font-weight:400' }, c, u.nome);
        }));
    });
    const contagem = h('strong', {});
    const atualizarContagem = () => { contagem.textContent = marcados.size ? `${marcados.size} ${marcados.size === 1 ? 'consultor marcado' : 'consultores marcados'}` : 'Nenhum consultor marcado'; };
    const marcarTodos = (v) => { caixas.forEach(([u, c]) => { if (c.disabled) return; c.checked = v; if (v) marcados.add(u.id); else marcados.delete(u.id); }); estado.importarEmUso = true; atualizarContagem(); analisar(); };
    atualizarContagem();
    listaConsultores.append(h('div', { class: 'acoes-lista' }, contagem,
      h('button', { type: 'button', class: 'btn sec peq', text: 'Marcar todos', onclick: () => marcarTodos(true) }),
      h('button', { type: 'button', class: 'btn sec peq', text: 'Desmarcar todos', onclick: () => marcarTodos(false) })),
      h('div', { class: 'lista-consultores' }, grupos));
  };
  const mostrarConsultores = () => { listaConsultores.hidden = destino.value !== '#'; if (!listaConsultores.hidden) desenharConsultores(); };
  // chamado quando chegam dados novos enquanto a tela está em uso (não refaz a tela inteira: guarda o arquivo e a prévia)
  let nUsuarios = estado.usuarios.length;
  estado.atualizarImportar = () => {
    const mudou = montarOpcoes() || estado.usuarios.length !== nUsuarios;
    nUsuarios = estado.usuarios.length;
    if (mudou && destino.value === '#') desenharConsultores();
  };
  destino.addEventListener('change', mostrarConsultores);
  produto.addEventListener('change', () => { if (destino.value === '#') desenharConsultores(); });
  const sugerirDestino = () => {
    if (destinoMexido) return;
    destino.value = produto.value === 'cnc' ? '@' : L.envioDiretoPadrao(produto.value ? nomeProduto(produto.value) : '', origem.value) ? '*' : '';
    mostrarConsultores();
  };
  produto.addEventListener('change', sugerirDestino);
  origem.addEventListener('input', sugerirDestino);
  const saida = h('div', {});
  let preparado = null;
  let escolhaMapa = null; // relacionar colunas: { usar, nome, cpf, margem, tels:[idx] } da planilha que está aberta
  let chaveMapa = '';
  const guardadoMapa = (chave) => { try { return JSON.parse(localStorage.getItem(`painel-mapa:${chave}`) || 'null'); } catch { return null; } };
  const guardarMapa = (chave, e) => { try { localStorage.setItem(`painel-mapa:${chave}`, JSON.stringify(e)); } catch { /* sem armazenamento: só vale nesta tela */ } };

  // Destino "consultores marcados": os leads novos do arquivo e os que já estão na base como "Não contatado" vão em rodízio para os marcados.
  function planoConsultores(p) {
    if (destino.value !== '#') return null;
    const base = new Map(leadsLista().map((x) => [x.id, x]));
    const naBase = (p.jaNaBase || []).map((x) => base.get(x.id)).filter(Boolean);
    const mover = naBase.filter((l) => !l.indicacao && !l.copiaGrupo && l.status === 'novo');
    const cons = consultoresMarcados();
    // quem já é de um consultor marcado continua com ele (só ganha a data de hoje); o resto é dividido em rodízio
    const doMarcado = (l) => cons.find((u) => u.id === l.consultorId);
    const resto = L.rodizio(p.leads.length + mover.filter((l) => !doMarcado(l)).length, cons);
    let k = p.leads.length;
    const donosMovidos = mover.map((l) => doMarcado(l) || resto[k++]);
    return { cons, mover, ficam: naBase.length - mover.length, donosNovos: resto.slice(0, p.leads.length), donosMovidos };
  }

  let ultimaAssinatura = '';
  async function analisar() {
    const arq = arquivo.files[0];
    const org = L.limparTexto(origem.value).slice(0, 60);
    if (!produto.value || org.length < 2 || !arq) { limpar(saida); preparado = null; ultimaAssinatura = ''; return; }
    // evita refazer a leitura (e apagar o botão) quando nada mudou, p.ex. ao sair de um campo
    const arqNv = arquivoNv.files[0];
    const assinatura = `${produto.value}|${org}|${arq.name}|${arq.size}|${arq.lastModified}|${arqNv ? `${arqNv.name}|${arqNv.size}|${arqNv.lastModified}` : ''}|${atualizarExist.checked}|${liberarApagados.checked}|${destino.value === '#' ? [...marcados].sort().join(',') : ''}`;
    if (assinatura === ultimaAssinatura) return;
    ultimaAssinatura = assinatura;
    if (!estado.leadsPronto) { limpar(saida); saida.append(carregandoLogo('Aguarde: carregando os leads existentes…')); ultimaAssinatura = ''; return; }
    const novoConteudo = [];
    let novoPreparado = null;
    let cartaoMapa = null; // tela de relacionar colunas (aparece também quando a leitura dá erro, para a pessoa corrigir)
    try {
      let linhas = await lerArquivoTabela(arq);
      let uniao = null;
      if (arqNv) {
        uniao = L.unirComRetornoNv(linhas, await lerArquivoTabela(arqNv));
        linhas = uniao.linhas;
      }
      if (assinatura !== ultimaAssinatura) return; // outra análise começou depois desta
      // relacionar colunas (não vale quando junta com o retorno do Nova Vida, que tem leitura própria)
      let sugMapa = null;
      let mapa = null;
      if (!uniao) {
        sugMapa = L.sugerirMapa(linhas, produto.value);
        const chave = `${sugMapa.cabChave.length}:${sugMapa.cabChave.split('').reduce((a, c) => ((a * 31) + c.charCodeAt(0)) | 0, 7)}`;
        if (chave !== chaveMapa || !escolhaMapa) {
          chaveMapa = chave;
          const salvo = guardadoMapa(chave);
          const n = linhas[0].length;
          const valido = salvo && [salvo.nome, salvo.cpf].every((i) => Number.isInteger(i) && i >= 0 && i < n);
          escolhaMapa = valido ? salvo : { usar: !sugMapa.conhecido, nome: sugMapa.nome, cpf: sugMapa.cpf, margem: sugMapa.margem, tels: sugMapa.tels };
        }
        if (escolhaMapa.usar) mapa = L.montarMapa(escolhaMapa, sugMapa.pares);
        cartaoMapa = () => cartaoRelacionarColunas(linhas[0], sugMapa, escolhaMapa, (nova) => { escolhaMapa = nova; guardarMapa(chaveMapa, nova); ultimaAssinatura = ''; analisar(); });
      }
      const existentes = new Set(leadsLista().map((l) => l.id));
      // quando cada CPF entrou por último, por produto (sem data confiável = conta como "agora")
      const ultimaEntrada = new Map();
      for (const l of leadsLista()) {
        if (!l.produtoId || !l.cpf) continue;
        const ms = typeof l.criadoEm?.toMillis === 'function' ? l.criadoEm.toMillis() : Date.now();
        const k = L.idLead(l.produtoId, l.cpf);
        if (!(ultimaEntrada.get(k) >= ms)) ultimaEntrada.set(k, ms);
      }
      // com "liberar apagados" o bloqueio de 30 dias da memória de CPFs apagados não vale (só vale quem ainda tem lead na base)
      const semDocumento = liberarApagados.checked ? new Set() : mesclarMemoria(ultimaEntrada, await carregarMemoriaCpfs());
      const loteId = `l${Date.now().toString(36)}`;
      // lead mais recente de cada CPF nesse produto (é ele que recebe a atualização)
      const ultimoIdPorBase = new Map();
      const msDe = (l) => (typeof l.criadoEm?.toMillis === 'function' ? l.criadoEm.toMillis() : Date.now());
      for (const l of leadsLista()) {
        if (!l.produtoId || !l.cpf || l.indicacao) continue;
        const k = L.idLead(l.produtoId, l.cpf);
        const atual = ultimoIdPorBase.get(k);
        if (!atual || msDe(l) >= atual.ms) ultimoIdPorBase.set(k, { id: l.id, ms: msDe(l) });
      }
      const mapaIds = new Map([...ultimoIdPorBase].map(([k, v]) => [k, v.id]));
      const opcoes = { produtoId: produto.value, loteId, origem: org, existentes, ultimaEntrada, atualizar: atualizarExist.checked, ultimoIdPorBase: mapaIds, semDocumento, mapa };
      const r = L.prepararLeads(linhas, opcoes);
      novoPreparado = { ...r, loteId, origem: org, produtoId: produto.value, refazer: (retornoApi) => L.prepararLeads(linhas, { ...opcoes, retornoApi }) };
      const rs = r.resumo;
      const plano = planoConsultores(novoPreparado);
      const nLojasCopia = L.lojasQueAceitam(lojasAtivas(), produto.value).length;
      const moverN = plano ? plano.mover.length : 0;
      novoConteudo.push(
        h('div', { class: 'cartao' },
          h('h3', { text: rs.validas || !(rs.atualizar || moverN) ? `${rs.validas} leads prontos para importar` : rs.atualizar ? `${rs.atualizar} leads para atualizar` : `${moverN} leads para passar` }),
          h('p', { class: 'dica', text: `Colunas usadas: nome = "${r.colunas.nome}", CPF = "${r.colunas.cpf}", telefone = ${r.colunas.tel ? `"${r.colunas.tel}"` : 'não encontrado'}; ${r.colunas.extras} coluna(s) extra(s) guardadas na ficha.` }),
          h('ul', {},
            uniao ? h('li', { text: `${uniao.resumo.comRetorno} com retorno do Nova Vida, ${uniao.resumo.semRetorno} sem retorno (entram só com os dados do fornecedor)${uniao.resumo.soNoRetorno ? `; ${uniao.resumo.soNoRetorno} CPF(s) do Nova Vida não estão na planilha do fornecedor (ignorados)` : ''}` }) : null,
            rs.cpfInvalido ? h('li', { text: `${rs.cpfInvalido} com CPF inválido (ignorados)` }) : null,
            rs.semTelefone ? h('li', { text: `${rs.semTelefone} sem nenhum telefone (não sobem)` }) : null,
            rs.semNome ? h('li', { text: `${rs.semNome} sem nome (ignorados)` }) : null,
            rs.duplicadasNoArquivo ? h('li', { text: `${rs.duplicadasNoArquivo} CPF repetido no arquivo (ignorados)` }) : null,
            rs.ofertasUnidas ? h('li', { text: `${rs.ofertasUnidas} linha(s) com CPF repetido: as ofertas foram unidas no mesmo lead` }) : null,
            rs.atualizar ? h('li', { text: plano ? `${rs.atualizar} já estão na base: os dados serão atualizados` : `${rs.atualizar} já estão na base: só os dados serão atualizados (status, observação e consultor ficam como estão)` }) : null,
            plano ? h('li', { text: plano.cons.length ? `${moverN} ${moverN === 1 ? 'já está' : 'já estão'} na base como "Não contatado" e ${moverN === 1 ? 'passa' : 'passam'} para os consultores marcados${plano.ficam ? `; ${plano.ficam} ${plano.ficam === 1 ? 'já está' : 'já estão'} em atendimento, vendido ou perdido e ${plano.ficam === 1 ? 'fica' : 'ficam'} como está` : ''}` : 'Marque os consultores que vão receber os leads.' }) : null,
            destino.value === '@' && rs.validas ? h('li', { text: `Cada cliente sobe para ${nLojasCopia} lojas ao mesmo tempo: ${rs.validas} clientes = ${rs.validas * nLojasCopia} leads gravados (${nLojasCopia} supervisores recebem todos)` }) : null,
            rs.jaExistem && !plano ? h('li', { text: `${rs.jaExistem} já entraram nesse produto há menos de ${L.DIAS_BLOQUEIO} dias (ignorados)` }) : null,
            rs.reentradas ? h('li', { text: `${rs.reentradas} já estavam na base há mais de ${L.DIAS_BLOQUEIO} dias e entram de novo como lead novo` }) : null),
          r.ignorados.length ? h('details', {}, h('summary', { text: 'Ver linhas ignoradas' }), h('ul', {}, r.ignorados.slice(0, 50).map((i) => h('li', { text: `Linha ${i.linha}: ${i.motivo}` })), r.ignorados.length > 50 ? h('li', { text: `… e mais ${r.ignorados.length - 50}` }) : null)) : null,
          h('div', { style: 'display:flex;justify-content:flex-end;margin-top:12px' },
            h('button', { class: 'btn', disabled: (!rs.validas && !rs.atualizar && !moverN) || (plano && !plano.cons.length), text: [rs.validas ? (destino.value === '@' ? `Importar ${rs.validas} clientes em ${nLojasCopia} lojas` : `Importar ${rs.validas} leads`) : '', rs.atualizar ? `Atualizar ${rs.atualizar}` : '', moverN ? `Passar ${moverN} já na base` : ''].filter(Boolean).join(' e '), onclick: (e) => importar(e.target) }))));
      if (cartaoMapa) novoConteudo.push(cartaoMapa()); // o resumo vem primeiro; relacionar colunas é só para conferir ou corrigir
    } catch (err) {
      const dica = /NOME e CPF/.test(err.message || '') ? ' Se a planilha tem só CPF, use primeiro o passo 1 (higienizar no Nova Vida).' : '';
      novoConteudo.push(h('div', { class: 'erro', role: 'alert', text: (err.message || 'Não consegui ler o arquivo.') + dica }));
      if (cartaoMapa) novoConteudo.push(cartaoMapa());
      ultimaAssinatura = '';
    }
    preparado = novoPreparado;
    limpar(saida);
    saida.append(...novoConteudo);
  }

  async function importar(botao) {
    if (!preparado) return;
    botao.disabled = true;
    let p = preparado;
    const textoBotao = botao.textContent;
    const nvStatus = new Map(); // cpf -> 'retorno' | 'sem_retorno'
    try {
      if (higienizarNv.checked && nvApi) {
        const recente = (x) => { const t = x?.higienizadoEm; const ms = typeof t?.toMillis === 'function' ? t.toMillis() : 0; return ms && Date.now() - ms < L.DIAS_BLOQUEIO * 86400000; };
        const atual = new Map(leadsLista().map((x) => [x.id, x]));
        const cpfs = [...p.leads.map((x) => x.cpf), ...(p.atualizacoes || []).filter((u) => !recente(atual.get(u.id))).map((u) => u.cpf)];
        const novos = [...new Set(cpfs)].filter((c) => !cacheNv.has(c));
        if (novos.length) {
          const custo = (novos.length * CUSTO_NV).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
          const ok = await confirmar('Higienizar no Nova Vida', `Vou consultar ${novos.length} CPFs no Nova Vida (cada consulta é cobrada). Custo estimado: ${custo}. Quem já foi higienizado há menos de ${L.DIAS_BLOQUEIO} dias não entra na conta.`, 'Consultar e importar');
          if (!ok) { botao.disabled = false; return; }
          let res;
          try {
            res = await consultarNovaVida(novos, (feitos, total) => { botao.textContent = `Higienizando ${feitos} de ${total}…`; });
          } catch (e) {
            aviso(`${e.message || 'Não consegui falar com o Nova Vida.'} O que já foi consultado não é cobrado de novo se você tentar outra vez.`, 'erro');
            botao.disabled = false; botao.textContent = textoBotao; return;
          }
          const { parou, erros } = res;
          if (parou || erros.length) {
            const motivo = parou ? `${parou} ` : '';
            const sigo = await confirmar('Nem tudo foi higienizado', `${motivo}${erros.length ? `${erros.length} CPF(s) deram erro. ` : ''}Importo mesmo assim, com o que já voltou? Quem ficou sem retorno entra só com os dados do fornecedor (dá para atualizar depois).`, 'Importar mesmo assim');
            if (!sigo) { botao.disabled = false; botao.textContent = textoBotao; return; }
          }
        }
        const retornoApi = new Map();
        for (const c of cpfs) { const x = cacheNv.get(c); if (x) { nvStatus.set(c, x.status); if (x.status === 'retorno') retornoApi.set(c, x.dados); } }
        p = { ...p, ...p.refazer(retornoApi) };
        botao.textContent = textoBotao;
      }
      const nomeLote = `${nomeProduto(p.produtoId)} · ${p.origem} · ${agoraBr()}`;
      const lojaIds = L.lojasQueAceitam(lojasAtivas(), p.produtoId).map((x) => x.id);
      if ((destino.value === '*' || destino.value === '@') && !lojaIds.length) { aviso('Não há loja ativa que receba esse produto.', 'erro'); botao.disabled = false; return; }
      const plano = planoConsultores(p);
      if (plano && !plano.cons.length) { aviso('Marque pelo menos um consultor.', 'erro'); botao.disabled = false; return; }
      if (plano && plano.cons.some((u) => !u.lojaId || !L.lojaAceita(estado.lojas.find((x) => x.id === u.lojaId), p.produtoId))) { aviso('Tem consultor marcado de uma loja que não recebe esse produto.', 'erro'); botao.disabled = false; return; }
      if (destino.value && destino.value !== '*' && destino.value !== '@' && destino.value !== '#' && !L.lojaAceita(estado.lojas.find((x) => x.id === destino.value), p.produtoId)) { aviso('Essa loja não recebe esse produto. Escolha outra loja ou divida entre as lojas.', 'erro'); botao.disabled = false; return; }
      const emCopias = destino.value === '@' && !plano;
      if (emCopias && p.leads.length) {
        const total = p.leads.length * lojaIds.length;
        if (!(await confirmar('Mesmo cliente em todas as lojas', `${p.leads.length} clientes vão para ${lojaIds.length} lojas: serão gravados ${total} leads (cada loja recebe todos). Confirmar?`, 'Importar'))) { botao.disabled = false; return; }
      }
      const lojaDe = plano ? plano.donosNovos.map((u) => u.lojaId) : emCopias ? [] : L.destinoDosLeads(p.leads.length, destino.value, lojaIds);
      const aGravar = emCopias ? L.copiasPorLoja(p.leads, lojaIds) : p.leads.map((l, i) => ({ ...l, lojaId: lojaDe[i] }));
      const direto = Boolean(destino.value);
      const ops = [[doc(db, 'lotes', p.loteId), { nome: nomeLote, produtoId: p.produtoId, origem: p.origem, total: p.leads.length, criadoEm: serverTimestamp(), criadoPor: estado.me.nome }, 'set']];
      aGravar.forEach((l, i) => ops.push([doc(db, 'leads', l.id), {
        nome: l.nome, cpf: l.cpf, telefone: l.telefone, produtoId: l.produtoId, loteId: l.loteId, origem: l.origem, extras: l.extras, ord: l.ord,
        ...(l.copiaGrupo ? { copiaGrupo: l.copiaGrupo, copiasLojas: l.copiasLojas } : {}),
        lojaId: l.lojaId, ...(direto ? { enviadoEm: serverTimestamp() } : {}), ...(plano ? { atribuidoEm: serverTimestamp() } : {}), consultorId: plano ? plano.donosNovos[i].id : null, status: 'novo', motivo: '', obs: '', vendaEm: '', indicacoes: [], indicacao: false, indicadoPor: '', indicadoDe: '',
        criadoEm: serverTimestamp(), hist: [],
        ...(nvStatus.has(l.cpf) ? { higienizadoEm: serverTimestamp(), nvStatus: nvStatus.get(l.cpf) } : {}),
      }, 'set']));
      const atual = new Map(leadsLista().map((x) => [x.id, x]));
      // quem já está na base como "Não contatado" muda de consultor (e de loja); o relógio recomeça com o novo consultor
      const mudancaDe = new Map((plano?.mover || []).map((l, k) => [l.id, { consultorId: plano.donosMovidos[k].id, lojaId: plano.donosMovidos[k].lojaId, atribuidoEm: serverTimestamp(), enviadoEm: serverTimestamp(), redistribuidoEm: serverTimestamp(), lojasPassadas: [] }]));
      for (const u of (p.atualizacoes || [])) {
        const primeiro = atual.get(u.id);
        if (!primeiro) continue;
        // mesmo cliente em várias lojas: os dados novos vão para todas as cópias
        const alvos = primeiro.copiaGrupo ? leadsLista().filter((x) => x.copiaGrupo === primeiro.copiaGrupo) : [primeiro];
        for (const velho of alvos) {
          const extrasNovos = { ...(u.mapeado ? L.limparChavesDeImportacao(velho.extras) : L.limparRotulosAntigos(velho.extras || {}, u.extras)), ...u.extras }; // troca o nome cru da planilha (EMPRESTIMO, NASC…) pelo nome bonito
          const dados = { extras: extrasNovos, dadosAtualizadosEm: serverTimestamp() };
          if (nvStatus.has(u.cpf)) { dados.higienizadoEm = serverTimestamp(); dados.nvStatus = nvStatus.get(u.cpf); }
          if (u.telefone) dados.telefone = u.telefone;
          if (mudancaDe.has(velho.id)) { Object.assign(dados, mudancaDe.get(velho.id)); mudancaDe.delete(velho.id); }
          ops.push([doc(db, 'leads', velho.id), dados, 'update']);
        }
      }
      for (const [id, mudanca] of mudancaDe) ops.push([doc(db, 'leads', id), mudanca, 'update']);
      const passados = plano ? plano.mover.length : 0;
      if (!p.leads.length) ops.shift(); // sem lead novo, não cria lote vazio
      await gravarEmLotes(ops);
      aviso(plano ? `${[p.leads.length ? `${p.leads.length} leads importados` : '', passados ? `${passados} leads passados` : ''].filter(Boolean).join(' e ')}: dividido entre ${plano.cons.length} ${plano.cons.length === 1 ? 'consultor' : 'consultores'}.`
        : p.atualizacoes?.length && !p.leads.length ? `${p.atualizacoes.length} leads atualizados.` : emCopias ? `${p.leads.length} clientes enviados para ${lojaIds.length} lojas (${aGravar.length} leads).` : direto ? `${p.leads.length} leads importados e enviados direto aos supervisores.` : `${p.leads.length} leads importados.`);
      estado.importarEmUso = false;
      estado.aba = plano ? 'leads' : 'distribuir';
      telaApp();
    } catch (e) {
      console.error('importar', e?.code || e);
      aviso(String(e?.code).includes('permission-denied')
        ? 'Alguns CPFs acabaram de ser importados por outra pessoa. Recarregue a página e importe de novo: o que já entrou é ignorado.'
        : 'A importação falhou no meio. Importe o mesmo arquivo de novo: o que já entrou é ignorado.', 'erro');
      botao.disabled = false;
    }
  }

  async function excluirLote(lote) {
    const ligados = leadsLista().filter((l) => l.loteId === lote.id);
    const ids = new Set(ligados.map((l) => l.id));
    const indic = leadsLista().filter((l) => l.indicacao && ids.has(l.indicadoDe));
    const total = ligados.length + indic.length;
    const texto = `Excluir o lote "${lote.nome}"? Serão apagados ${ligados.length} leads e ${indic.length} indicações geradas por eles. Isso não pode ser desfeito.`;
    if (!(await confirmarDigitando('Excluir lote', texto, 'EXCLUIR'))) return;
    try {
      const refs = [...ligados, ...indic].map((l) => doc(db, 'leads', l.id));
      for (let i = 0; i < refs.length; i += TAMANHO_LOTE_ESCRITA) {
        const b = writeBatch(db);
        refs.slice(i, i + TAMANHO_LOTE_ESCRITA).forEach((r) => b.delete(r));
        await b.commit();
      }
      await deleteDoc(doc(db, 'lotes', lote.id));
      aviso(`Lote excluído (${total} leads apagados).`);
    } catch (e) {
      console.error('excluir lote', e?.code || e);
      aviso('A exclusão falhou no meio. Tente de novo: o que já foi apagado continua apagado.', 'erro');
    }
  }

  const contagemLote = new Map();
  leadsLista().forEach((l) => contagemLote.set(l.loteId, (contagemLote.get(l.loteId) || 0) + 1));
  const listaLotes = estado.lotes.length ? h('div', { class: 'cartao' }, h('h3', { text: 'Lotes importados' }),
    h('div', { class: 'tabela-wrap' }, h('table', { class: 'empilha' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Lote' }), h('th', { class: 'num', text: 'Leads' }), h('th', {}))),
      h('tbody', {}, estado.lotes.map((lt) => h('tr', {},
        h('td', { text: lt.nome }),
        h('td', { class: 'num', text: String(contagemLote.get(lt.id) || 0) }),
        h('td', { class: 'num' }, h('button', { class: 'btn sec peq', text: 'Excluir', onclick: () => excluirLote(lt) })))))))) : null;

  // Passo 1: lista só de CPFs -> CPFs novos para mandar ao Nova Vida (não paga duas vezes pelo mesmo CPF)
  const arqCpfs = h('input', { type: 'file', accept: '.xlsx,.csv,.txt' });
  const saidaCpfs = h('div', {});
  async function analisarCpfs() {
    limpar(saidaCpfs);
    const arq = arqCpfs.files[0];
    if (!arq) return;
    if (!produto.value) { saidaCpfs.append(h('p', { class: 'dica', text: 'Escolha o produto no passo 2 para eu conferir quem já está na base.' })); return; }
    if (!estado.leadsPronto) { saidaCpfs.append(carregandoLogo('Aguarde: carregando os leads existentes…')); return; }
    try {
      const linhas = await lerArquivoTabela(arq);
      const existentes = new Set(leadsLista().map((l) => l.id));
      const ultimaEntrada = new Map();
      for (const l of leadsLista()) {
        if (!l.produtoId || !l.cpf) continue;
        const ms = typeof l.criadoEm?.toMillis === 'function' ? l.criadoEm.toMillis() : Date.now();
        const k = L.idLead(l.produtoId, l.cpf);
        if (!(ultimaEntrada.get(k) >= ms)) ultimaEntrada.set(k, ms);
      }
      mesclarMemoria(ultimaEntrada, await carregarMemoriaCpfs());
      const { cpfs, resumo: rs } = L.cpfsParaHigienizar(linhas, { produtoId: produto.value, existentes, ultimaEntrada });
      saidaCpfs.append(
        h('h3', { text: `${rs.validos} CPFs para higienizar` }),
        h('ul', {},
          rs.invalidos ? h('li', { text: `${rs.invalidos} CPF inválido (fora da lista)` }) : null,
          rs.repetidos ? h('li', { text: `${rs.repetidos} CPF repetido (fora da lista)` }) : null,
          rs.jaNaBase ? h('li', { text: `${rs.jaNaBase} já entraram nesse produto há menos de ${L.DIAS_BLOQUEIO} dias (fora da lista, não paga de novo)` }) : null),
        h('button', { class: 'btn', disabled: !cpfs.length, text: `Baixar ${cpfs.length} CPFs para o Nova Vida`, onclick: () => baixarCsv(`cpfs-nova-vida-${hoje()}.csv`, ['CPF', ...cpfs]) }),
        h('p', { class: 'dica', text: 'Rode essa lista no Nova Vida e suba o retorno no passo 2, junto com a planilha do fornecedor: o painel junta tudo pelo CPF.' }));
    } catch (err) {
      saidaCpfs.append(h('div', { class: 'erro', role: 'alert', text: err.message || 'Não consegui ler o arquivo.' }));
    }
  }
  arqCpfs.addEventListener('change', analisarCpfs);
  produto.addEventListener('change', analisarCpfs);

  estado.importarEmUso = false;
  [produto, origem, arquivo, arquivoNv, destino, atualizarExist, liberarApagados].forEach((el) => el.addEventListener('change', () => { estado.importarEmUso = true; analisar(); }));
  const cartaoImportar = h('div', { class: 'cartao' }, h('h2', { text: 'Importar planilha de leads' }),
    h('p', { class: 'dica', text: 'A planilha precisa ter as colunas NOME e CPF. Telefone é opcional; as outras colunas ficam guardadas na ficha do lead.' }),
    h('div', { class: 'linha', style: 'align-items:flex-start' }, campo('1. Produto', produto), campo('2. De onde vieram esses leads?', origem, 'Obrigatório. Aparece em cada lead.')),
    h('div', { class: 'linha' }, campo('3. Planilha (.xlsx ou .csv)', arquivo)),
    h('div', { class: 'linha' }, campo('4. Para onde vão esses leads?', destino, 'CNC sobe para todas as lojas ao mesmo tempo. CLT do Vende Aí (simulação BMG aprovada) vai direto para o supervisor distribuir aos consultores.')),
    listaConsultores,
    h('details', { class: 'avancado' }, h('summary', { text: 'Opções avançadas' }),
      h('div', { class: 'linha' }, campo('Retorno do Nova Vida (opcional)', arquivoNv, 'Junto, os dados do Nova Vida entram na ficha e o valor do empréstimo continua o do fornecedor.')),
      nvApi ? h('div', { class: 'linha' }, h('label', { class: 'check' }, higienizarNv, ` Higienizar no Nova Vida ao importar (R$ ${CUSTO_NV.toFixed(2).replace('.', ',')} por CPF; pergunta antes de cobrar)`)) : null,
      h('div', { class: 'linha' }, h('label', { class: 'check' }, atualizarExist, ' Atualizar os dados de quem já está na base (mantém status, observação e consultor)')),
      ehAdmin() ? h('div', { class: 'linha' }, h('label', { class: 'check' }, liberarApagados, ' Reimportar CPFs que foram apagados pela limpeza (ignora o bloqueio de 30 dias). O lead volta como novo e é apagado de novo depois de 10 dias parado se não virar venda.')) : null));
  const cartaoHigienizar = h('div', { class: 'cartao' }, h('h2', { text: 'Higienizar CPFs no Nova Vida' }),
    h('p', { class: 'dica', text: 'Para quando você só tem uma lista de CPFs. Suba a planilha do fornecedor (ou só os CPFs): eu tiro os inválidos, os repetidos e quem já está na base, e te dou a lista de CPFs para o Nova Vida. Depois é só importar o resultado na aba "Importar planilha".' }),
    campo('Planilha do fornecedor ou lista de CPFs (.xlsx ou .csv)', arqCpfs), saidaCpfs);
  const vazio = (t) => h('div', { class: 'cartao' }, h('p', { class: 'dica', text: t }));
  const paineis = {
    planilha: h('div', {}, cartaoImportar, saida),
    manual: h('div', {}, cartaoLeadsManuais()),
    higienizar: cartaoHigienizar,
    lotes: listaLotes || vazio('Nenhuma importação feita ainda.'),
    filas: h('div', {}, cartaoLimparFila(), cartaoForaDaLoja()),
    plura: cartaoPlura() || vazio('A busca automática da Plura ainda não foi ligada.'),
  };
  const SUBS = [['planilha', 'Importar planilha'], ['manual', 'Cadastrar um lead'], ['higienizar', 'Higienizar CPFs'], ['lotes', 'Lotes importados'], ['filas', 'Filas das lojas'], ['plura', 'Plura']];
  const botoesSub = new Map();
  const mostrarSub = (id) => {
    estado.subImportar = id;
    for (const [k, el] of Object.entries(paineis)) el.hidden = k !== id;
    for (const [k, b] of botoesSub) b.setAttribute('aria-current', String(k === id));
  };
  const barraSub = h('nav', { class: 'subabas', 'aria-label': 'Importar' }, SUBS.map(([id, nome]) => {
    const b = h('button', { type: 'button', text: nome, onclick: () => mostrarSub(id) });
    botoesSub.set(id, b);
    return b;
  }));
  mostrarSub(paineis[estado.subImportar] ? estado.subImportar : 'planilha');
  return h('div', {}, barraSub, ...Object.values(paineis));
}

// ---------- EQUIPE ----------
async function criarConta({ nome, role, lojaId, usuario, senha, resetDe }) {
  const email = `${usuario}.${hex(4)}@${DOMINIO_INTERNO}`;
  const cred = await createUserWithEmailAndPassword(authSec, email, senha);
  const uid = cred.user.uid;
  try { await signOut(authSec); } catch { /* sessão secundária só serve para criar a conta */ }
  const b = writeBatch(db);
  const novo = { id: usuario, nome, usuario, role, lojaId: lojaId || null, ativo: true, mustChange: true, criadoEm: serverTimestamp() };
  if (resetDe) novo.resetOf = resetDe;
  b.set(doc(db, 'usuarios', uid), novo);
  if (resetDe) b.delete(doc(db, 'usuarios', resetDe));
  b.set(doc(db, 'logins', usuario), { email, uid });
  await b.commit();
}

async function redefinirSenha(alvo) {
  if (!(await confirmar('Redefinir senha', `Gerar uma senha provisória para ${alvo.nome}? A senha atual deixa de valer.`, 'Redefinir'))) return;
  const senha = L.gerarSenhaTemporaria(bytesAleatorios);
  try {
    await criarConta({ nome: alvo.nome, role: alvo.role, lojaId: alvo.lojaId, usuario: alvo.usuario, senha, resetDe: alvo._uid });
    mostrarSenha('Senha redefinida', [{ nome: alvo.nome, usuario: alvo.usuario, senha }]);
  } catch (e) {
    console.error('reset', e?.code || e);
    aviso('Não consegui redefinir a senha. Tente de novo.', 'erro');
  }
}

// "hoje 14:32", "ontem 09:10" ou "18/12 16:05"; vazio se a pessoa nunca entrou depois dessa novidade.
function textoUltimoAcesso(u) {
  const ms = typeof u.ultimoAcesso?.toMillis === 'function' ? u.ultimoAcesso.toMillis() : null;
  if (ms === null) return u.role === 'integracao' ? '—' : 'sem registro';
  const d = new Date(ms);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dia = L.diaLocal(ms);
  if (dia === hoje()) return `hoje ${hora}`;
  if (dia === L.diaLocal(Date.now() - 86400000)) return `ontem ${hora}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`;
}

function viewEquipe() {
  const me = estado.me;
  const lista = estado.usuarios.filter((u) => u.id !== me.id);
  const cab = ehAdmin() ? h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px' },
    h('button', { class: 'btn', onclick: abrirNovoUsuario, text: 'Novo usuário' }),
    h('button', { class: 'btn sec', onclick: abrirImportarEstrutura, text: 'Carregar estrutura (planilha)' })) : null;
  const linhas = lista.map((u) => h('tr', {},
    h('td', { text: u.nome }), h('td', { text: u.usuario }), h('td', { text: L.PAPEIS[u.role] }),
    h('td', { text: u.lojaId ? nomeLoja(u.lojaId) : '—' }),
    h('td', {}, h('span', { class: `tag ${u.ativo ? 'venda' : 'perdido'}`, text: u.ativo ? 'Ativo' : 'Inativo' }), u.mustChange ? [' ', h('span', { class: 'tag alerta', text: 'Não entrou ainda' })] : null),
    h('td', { text: textoUltimoAcesso(u) }),
    h('td', {}, L.podeGerenciar({ ...me, ativo: true }, u) ? h('button', { class: 'btn sec peq', onclick: () => redefinirSenha(u), text: 'Redefinir senha' }) : null,
      ehAdmin() ? [' ', h('button', { class: 'btn sec peq', onclick: () => abrirEditarUsuario(u), text: 'Editar' })] : null,
      L.podeGerenciar({ ...me, ativo: true }, u) ? [' ', h('button', { class: 'btn sec peq', onclick: () => alternarAtivo(u), text: u.ativo ? 'Desativar' : 'Ativar' })] : null)));
  return h('div', {}, h('div', { class: 'cartao' }, h('h2', { text: 'Equipe' }), cab,
    linhas.length ? h('div', { class: 'tabela-wrap' }, h('table', { class: 'empilha' },
      h('thead', {}, h('tr', {}, ['Nome', 'Usuário', 'Cargo', 'Loja', 'Situação', 'Último acesso', ''].map((t) => h('th', { text: t })))), h('tbody', {}, linhas))) : h('p', { class: 'vazio', text: 'Ninguém cadastrado ainda.' })));
}

async function alternarAtivo(u) {
  const novo = !u.ativo;
  if (!(await confirmar(novo ? 'Ativar usuário' : 'Desativar usuário', `${novo ? 'Liberar' : 'Bloquear'} o acesso de ${u.nome}?`, novo ? 'Ativar' : 'Desativar', !novo))) return;
  try { await updateDoc(doc(db, 'usuarios', u._uid), { ativo: novo }); aviso(novo ? 'Usuário ativado.' : 'Usuário desativado.'); } catch (e) { console.error('ativo', e?.code || e); aviso('Não consegui alterar.', 'erro'); }
}

function abrirEditarUsuario(u) {
  const nome = h('input', { type: 'text', required: true, maxlength: '80', value: u.nome });
  const role = h('select', {}, (u.role === 'integracao' ? ['integracao'] : ['consultor', 'supervisor', 'diretor']).map((r) => h('option', { value: r, text: L.PAPEIS[r], selected: u.role === r })));
  const loja = h('select', {}, lojasAtivas().map((l) => h('option', { value: l.id, text: l.nome, selected: u.lojaId === l.id })));
  const erro = h('div', { class: 'erro', hidden: true, role: 'alert' });
  const blocoLoja = h('div', {}, campo('Loja', loja));
  blocoLoja.hidden = role.value === 'diretor' || role.value === 'integracao';
  role.addEventListener('change', () => { blocoLoja.hidden = role.value === 'diretor'; });
  const botao = h('button', { class: 'btn', text: 'Salvar' });
  let m;
  botao.addEventListener('click', async () => {
    erro.hidden = true;
    const n = L.tituloNome(nome.value);
    if (n.length < 2) { erro.textContent = 'Informe o nome.'; erro.hidden = false; return; }
    const novoRole = role.value;
    const novaLoja = novoRole === 'diretor' || novoRole === 'integracao' ? null : loja.value;
    if (novoRole !== 'diretor' && novoRole !== 'integracao' && !novaLoja) { erro.textContent = 'Escolha a loja.'; erro.hidden = false; return; }
    const mudancas = {};
    if (n !== u.nome) mudancas.nome = n;
    if (novoRole !== u.role) mudancas.role = novoRole;
    if ((novaLoja || null) !== (u.lojaId || null)) mudancas.lojaId = novaLoja;
    if (!Object.keys(mudancas).length) { m.fechar(); return; }
    const outroSup = estado.usuarios.find((x) => x.role === 'supervisor' && x.lojaId === novaLoja && x.ativo && x._uid !== u._uid);
    if (novoRole === 'supervisor' && outroSup && !(await confirmar('Loja já tem supervisor', `${nomeLoja(novaLoja)} já tem ${outroSup.nome}. Salvar mesmo assim?`, 'Salvar'))) return;
    // consultor que muda de loja leva os leads dele junto (senão ficariam presos na loja antiga)
    const meusLeads = u.role === 'consultor' && 'lojaId' in mudancas && novoRole === 'consultor' ? leadsLista().filter((l) => l.consultorId === u.id) : [];
    if (('role' in mudancas) && u.role === 'consultor' && leadsLista().some((l) => l.consultorId === u.id)) {
      if (!(await confirmar('Mudar de cargo', `${u.nome} tem leads no nome dele. Eles continuam com ele depois da mudança. Salvar?`, 'Salvar'))) return;
    }
    if (meusLeads.length && !(await confirmar('Mudar de loja', `Os ${meusLeads.length} leads de ${u.nome} vão junto para ${nomeLoja(novaLoja)}. Salvar?`, 'Salvar'))) return;
    botao.disabled = true;
    try {
      await gravarEmLotes([[doc(db, 'usuarios', u._uid), mudancas, 'update'], ...meusLeads.map((l) => [doc(db, 'leads', l.id), { lojaId: novaLoja }, 'update'])]);
      m.fechar();
      aviso('Usuário atualizado.');
    } catch (e) {
      console.error('editar usuário', e?.code || e);
      erro.textContent = 'Não consegui salvar. Tente de novo.';
      erro.hidden = false;
      botao.disabled = false;
    }
  });
  m = abrirModal('Editar usuário', h('div', {},
    campo('Nome completo', nome), campo('Cargo', role), blocoLoja,
    campo('Usuário (para entrar)', h('input', { type: 'text', value: u.usuario, disabled: true }), 'O usuário não muda, porque os leads ficam ligados a ele. Para trocar, cadastre uma pessoa nova.'),
    erro, h('div', { class: 'acoes' }, botao)));
}

function abrirNovoUsuario() {
  const nome = h('input', { type: 'text', required: true, maxlength: '80' });
  const role = h('select', {}, ['consultor', 'supervisor', 'diretor', 'integracao'].map((r) => h('option', { value: r, text: L.PAPEIS[r] })));
  const loja = h('select', {}, lojasAtivas().map((l) => h('option', { value: l.id, text: l.nome })));
  const usuario = h('input', { type: 'text', maxlength: '40', autocapitalize: 'none' });
  const erro = h('div', { class: 'erro', hidden: true, role: 'alert' });
  const blocoLoja = h('div', {}, campo('Loja', loja));
  const semLoja = () => role.value === 'diretor' || role.value === 'integracao';
  role.addEventListener('change', () => { blocoLoja.hidden = semLoja(); });
  nome.addEventListener('input', () => { if (!usuario.dataset.manual) usuario.value = L.gerarUsuario(nome.value, new Set(estado.usuarios.map((u) => u.usuario))); });
  usuario.addEventListener('input', () => { usuario.dataset.manual = '1'; });
  const botao = h('button', { class: 'btn', text: 'Cadastrar' });
  let m;
  botao.addEventListener('click', async () => {
    erro.hidden = true;
    const u = usuario.value.trim().toLowerCase();
    const n = L.tituloNome(nome.value);
    if (n.length < 2 || !/^[a-z0-9._-]{2,40}$/.test(u)) { erro.textContent = 'Informe o nome e um usuário válido (letras minúsculas, números, ponto ou traço).'; erro.hidden = false; return; }
    if (estado.usuarios.some((x) => x.usuario === u)) { erro.textContent = 'Já existe alguém com esse usuário.'; erro.hidden = false; return; }
    if (role.value === 'supervisor' && supervisorDaLoja(loja.value) && !(await confirmar('Loja já tem supervisor', `${nomeLoja(loja.value)} já tem ${supervisorDaLoja(loja.value).nome}. Cadastrar outro mesmo assim?`, 'Cadastrar'))) return;
    botao.disabled = true;
    const senha = L.gerarSenhaTemporaria(bytesAleatorios);
    try {
      await criarConta({ nome: n, role: role.value, lojaId: semLoja() ? null : loja.value, usuario: u, senha });
      m.fechar();
      mostrarSenha('Usuário cadastrado', [{ nome: n, usuario: u, senha }]);
    } catch (e) {
      console.error('novo usuário', e?.code || e);
      erro.textContent = 'Não consegui cadastrar. Tente de novo.';
      erro.hidden = false;
      botao.disabled = false;
    }
  });
  m = abrirModal('Novo usuário', h('div', {}, campo('Nome completo', nome), campo('Cargo', role), blocoLoja, campo('Usuário (para entrar)', usuario, 'Sugerido pelo nome. Pode mudar.'), erro, h('div', { class: 'acoes' }, botao)));
}

function abrirImportarEstrutura() {
  const arquivo = h('input', { type: 'file', accept: '.xlsx,.csv' });
  const saida = h('div', {});
  let plano = null;
  let m;
  arquivo.addEventListener('change', async () => {
    limpar(saida); plano = null;
    try {
      const linhas = await lerArquivoTabela(arquivo.files[0]);
      const { pessoas, avisos } = L.lerFuncionarios(linhas);
      const usados = new Set(estado.usuarios.map((u) => u.usuario));
      const existentes = new Set(estado.usuarios.map((u) => `${L.slug(u.nome)}|${u.lojaId}`));
      const itens = [];
      for (const p of pessoas) {
        const ja = existentes.has(`${L.slug(p.nome)}|${p.lojaId}`);
        const usuario = ja ? '' : L.gerarUsuario(p.nome, usados);
        if (!ja) usados.add(usuario);
        itens.push({ ...p, usuario, ja });
      }
      plano = itens.filter((i) => !i.ja);
      saida.append(
        avisos.length ? h('div', { class: 'erro', text: avisos.join(' ') }) : null,
        h('p', { text: `${plano.length} pessoa(s) para cadastrar; ${itens.length - plano.length} já cadastrada(s).` }),
        h('div', { class: 'tabela-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Nome', 'Cargo', 'Loja', 'Usuário'].map((t) => h('th', { text: t })))),
          h('tbody', {}, itens.map((i) => h('tr', {}, h('td', { text: i.nome }), h('td', { text: L.PAPEIS[i.papel] }), h('td', { text: i.lojaNome }), h('td', { text: i.ja ? 'já cadastrada' : i.usuario })))))),
        h('div', { class: 'acoes' }, h('button', { class: 'btn', disabled: !plano.length, text: 'Cadastrar todos', onclick: (e) => executar(e.target) })));
    } catch (e) { saida.append(h('div', { class: 'erro', role: 'alert', text: e.message })); }
  });

  async function executar(botao) {
    botao.disabled = true;
    const entregues = [];
    const falhas = [];
    try {
      const lojas = new Map(plano.map((p) => [p.lojaId, p.lojaNome]));
      const novas = [...lojas].filter(([id]) => !estado.lojas.some((l) => l.id === id));
      if (novas.length) {
        const b = writeBatch(db);
        novas.forEach(([id, nome]) => b.set(doc(db, 'lojas', id), { nome, ativo: true }));
        await b.commit();
      }
      for (const p of plano) {
        botao.textContent = `Cadastrando ${entregues.length + falhas.length + 1} de ${plano.length}…`;
        const senha = L.gerarSenhaTemporaria(bytesAleatorios);
        try {
          await criarConta({ nome: p.nome, role: p.papel, lojaId: p.lojaId, usuario: p.usuario, senha });
          entregues.push({ nome: p.nome, usuario: p.usuario, senha });
        } catch (e) { console.error('estrutura', p.usuario, e?.code || e); falhas.push(p.nome); }
      }
    } catch (e) { console.error('estrutura', e?.code || e); aviso('Não consegui criar as lojas.', 'erro'); }
    m.fechar();
    if (entregues.length) mostrarSenha('Acessos criados', entregues);
    if (falhas.length) aviso(`Não cadastrei: ${falhas.join(', ')}. Rode de novo para tentar só esses.`, 'erro');
  }
  m = abrirModal('Carregar estrutura (planilha)', h('div', {}, h('p', { class: 'dica', text: 'Planilha com as colunas Nomes, Loja e Cargo (supervisor ou consultor).' }), campo('Arquivo', arquivo), saida), { largo: true });
}

// ---------- CADASTROS (admin) ----------
function viewCadastros() {
  const nomeProd = h('input', { type: 'text', maxlength: '40', placeholder: 'Ex.: Cartão consignado' });
  const nomeLojaNova = h('input', { type: 'text', maxlength: '60', placeholder: 'Ex.: Help Centro' });
  const addProd = async () => {
    const n = L.limparTexto(nomeProd.value);
    const id = L.slug(n);
    if (n.length < 2 || !id) return aviso('Informe o nome do produto.', 'erro');
    if (estado.produtos.some((p) => p.id === id)) return aviso('Esse produto já existe.', 'erro');
    try { await setDoc(doc(db, 'produtos', id), { nome: n, ativo: true, ordem: estado.produtos.length }); nomeProd.value = ''; aviso('Produto cadastrado.'); } catch (e) { console.error('produto', e?.code || e); aviso('Não consegui cadastrar.', 'erro'); }
    return undefined;
  };
  const addLoja = async () => {
    const n = L.limparTexto(nomeLojaNova.value);
    const id = L.slug(n);
    if (n.length < 2 || !id) return aviso('Informe o nome da loja.', 'erro');
    if (estado.lojas.some((l) => l.id === id)) return aviso('Essa loja já existe.', 'erro');
    try { await setDoc(doc(db, 'lojas', id), { nome: n, ativo: true }); nomeLojaNova.value = ''; aviso('Loja cadastrada.'); } catch (e) { console.error('loja', e?.code || e); aviso('Não consegui cadastrar.', 'erro'); }
    return undefined;
  };
  const alternar = async (colecao, item) => {
    try { await updateDoc(doc(db, colecao, item.id), { ativo: item.ativo === false }); } catch (e) { console.error('alternar', e?.code || e); aviso('Não consegui alterar.', 'erro'); }
  };
  const editar = (colecao, item, rotulo) => {
    const nome = h('input', { type: 'text', maxlength: colecao === 'produtos' ? '40' : '60', value: item.nome });
    const horasAtuais = L.horasExpiracao(item);
    const horas = h('input', { type: 'number', min: '0', max: '720', step: '1', inputmode: 'numeric', value: String(horasAtuais) });
    const mensagem = h('textarea', { maxlength: '500', rows: '4', placeholder: L.MENSAGEM_PADRAO, value: item.mensagem || '' });
    // loja: quais produtos ela recebe (nenhum marcado = recebe todos)
    const marcados = new Set(Array.isArray(item.produtos) ? item.produtos : []);
    const caixasProd = estado.produtos.map((pr) => ({ pr, cx: h('input', { type: 'checkbox', checked: marcados.has(pr.id), style: 'width:auto;flex:none;margin:0' }) }));
    const listaProd = h('div', { style: 'display:grid;gap:6px' }, caixasProd.map(({ pr, cx }) => h('label', { style: 'display:flex;gap:8px;align-items:center;font-weight:normal' }, cx, pr.nome)));
    const erro = h('div', { class: 'erro', hidden: true, role: 'alert' });
    const salvar = h('button', { class: 'btn', text: 'Salvar' });
    let m;
    salvar.addEventListener('click', async () => {
      erro.hidden = true;
      const n = L.limparTexto(nome.value);
      const outros = colecao === 'produtos' ? estado.produtos : estado.lojas;
      if (n.length < 2) { erro.textContent = `Informe o nome ${rotulo === 'produto' ? 'do produto' : 'da loja'}.`; erro.hidden = false; return; }
      if (outros.some((o) => o.id !== item.id && L.slug(o.nome) === L.slug(n))) { erro.textContent = `Já existe ${rotulo === 'produto' ? 'um produto' : 'uma loja'} com esse nome.`; erro.hidden = false; return; }
      const h2 = Number(horas.value);
      if (colecao === 'produtos' && (horas.value === '' || !Number.isInteger(h2) || h2 < 0 || h2 > 720)) { erro.textContent = 'Informe as horas com um número de 0 a 720 (0 = não expira).'; erro.hidden = false; return; }
      const msgNova = String(mensagem.value).trim().slice(0, 500);
      const prodsNovos = caixasProd.filter(({ cx }) => cx.checked).map(({ pr }) => pr.id);
      const prodsIguais = JSON.stringify([...prodsNovos].sort()) === JSON.stringify([...(Array.isArray(item.produtos) ? item.produtos : [])].sort());
      if (n === item.nome && (colecao !== 'produtos' || (h2 === horasAtuais && msgNova === (item.mensagem || ''))) && (colecao !== 'lojas' || prodsIguais)) { m.fechar(); return; }
      salvar.disabled = true;
      try { await updateDoc(doc(db, colecao, item.id), colecao === 'produtos' ? { nome: n, expiraHoras: h2, mensagem: msgNova } : colecao === 'lojas' ? { nome: n, produtos: prodsNovos } : { nome: n }); m.fechar(); aviso(colecao === 'produtos' ? 'Produto atualizado.' : colecao === 'lojas' ? 'Loja atualizada.' : 'Nome atualizado.'); } catch (e) {
        console.error('editar', e?.code || e); erro.textContent = 'Não consegui salvar. Tente de novo.'; erro.hidden = false; salvar.disabled = false;
      }
    });
    m = abrirModal(`Editar ${rotulo}`, h('div', {}, campo('Nome', nome, 'Só muda o nome que aparece na tela. Os leads e o histórico continuam ligados.'),
      colecao === 'produtos' ? campo('Expira sem contato (horas)', horas, 'Lead com consultor que ficar "Não contatado" por mais que isso vai para Perdido (Expirado). 0 = não expira.') : null,
      colecao === 'lojas' ? campo('Produtos que a loja recebe', listaProd, 'Marque só os produtos que essa loja recebe nas distribuições. Nenhum marcado = recebe todos. Para tirar os leads que já estão nela, use o cartão "Leads de produto que a loja não recebe" na tela Importar.') : null,
      colecao === 'produtos' ? campo('Mensagem pronta de WhatsApp', mensagem, 'É o texto que abre no WhatsApp quando o vendedor clica em WhatsApp na ficha. Use {nome}, {vendedor}, {loja} e {produto}. Vazio = mensagem padrão.') : null,
      erro, h('div', { class: 'acoes' }, salvar)));
  };
  const lista = (colecao, itens, rotulo) => h('ul', { style: 'list-style:none;padding:0;margin:12px 0 0' }, itens.map((i) => h('li', { style: 'display:flex;gap:10px;align-items:center;padding:6px 0;border-bottom:1px solid var(--linha)' },
    h('span', { style: 'flex:1' }, i.nome, colecao === 'produtos' && L.horasExpiracao(i) ? h('small', { class: 'dica', text: ` · expira sem contato em ${L.horasExpiracao(i)} h` }) : null, colecao === 'lojas' && Array.isArray(i.produtos) && i.produtos.length ? h('small', { class: 'dica', text: ` · recebe só: ${i.produtos.map((id) => nomeProduto(id)).join(', ')}` }) : null), h('span', { class: `tag ${i.ativo === false ? 'perdido' : 'venda'}`, text: i.ativo === false ? 'Inativo' : 'Ativo' }),
    h('button', { class: 'btn sec peq', onclick: () => editar(colecao, i, rotulo), text: 'Editar' }),
    h('button', { class: 'btn sec peq', onclick: () => alternar(colecao, i), text: i.ativo === false ? 'Ativar' : 'Desativar' }))));
  return h('div', {},
    h('div', { class: 'cartao' }, h('h2', { text: 'Produtos' }), h('div', { class: 'linha' }, nomeProd, h('div', { class: 'fixo' }, h('button', { class: 'btn', onclick: addProd, text: 'Adicionar' }))), lista('produtos', estado.produtos, 'produto')),
    h('div', { class: 'cartao' }, h('h2', { text: 'Lojas' }), h('div', { class: 'linha' }, nomeLojaNova, h('div', { class: 'fixo' }, h('button', { class: 'btn', onclick: addLoja, text: 'Adicionar' }))), lista('lojas', estado.lojas, 'loja')));
}

iniciar();
