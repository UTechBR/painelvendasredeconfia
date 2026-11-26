// bmg.js — bloco "Simular no BMG" da ficha do lead CLT.
// Fala só com o servidor-ponte (Cloudflare); a senha do BMG nunca passa pelo painel.

const reais = (n) => (Number.isFinite(n) ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ') : '—');
const pct = (n) => (Number.isFinite(n) ? `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : '—');
const soDigitos = (s) => String(s || '').replace(/\D/g, '');

export function textoOferta(o) {
  const linhas = [
    'Simulação BMG – Consignado CLT',
    `Valor liberado: ${reais(o.valorLiberado)}`,
    `${o.parcelas}x de ${reais(o.valorParcela)} (total ${reais(o.valorTotal)})`,
    `Juros: ${pct(o.taxaMes)} ao mês · CET: ${pct(o.cetMes)} ao mês`,
  ];
  if (o.comSeguro) linhas.push(`Com seguro: ${reais(o.valorSeguro)} (cobertura ${reais(o.totalSegurado)})`);
  return linhas.join('\n');
}

// h = criador de elementos do painel; pegarToken() = login atual; avisar(msg, tipo) = aviso na tela.
export function blocoBmg({ h, api, lead, pegarToken, avisar }) {
  if (!api) return null;
  const base = api.replace(/\/+$/, '');
  const est = { verificationToken: null, sessionToken: null, ocupado: false };

  const celular = h('input', { type: 'tel', maxlength: '16', inputmode: 'tel', value: lead.telefone || '', 'aria-label': 'Celular do cliente (com DDD)' });
  const seguro = h('input', { type: 'checkbox', id: `seg${lead.id}`, style: 'width:auto;flex:none;margin:0' });
  const codigo = h('input', { type: 'text', inputmode: 'numeric', maxlength: '8', autocomplete: 'one-time-code', 'aria-label': 'Código recebido por SMS' });
  const msg = h('p', { class: 'dica', 'aria-live': 'polite' });
  const erro = h('div', { class: 'erro', role: 'alert', hidden: true });
  const resultado = h('div', {});
  const btnEnviar = h('button', { type: 'button', class: 'btn sec', text: 'Enviar código por SMS' });
  const btnValidar = h('button', { type: 'button', class: 'btn', text: 'Validar e ver ofertas' });
  const passoCodigo = h('div', { hidden: true },
    h('label', { text: 'Código que o cliente recebeu por SMS (vale 5 minutos)' }), codigo,
    h('div', { class: 'acoes', style: 'margin-top:8px' }, btnValidar));

  function falha(texto) { erro.textContent = texto; erro.hidden = false; }
  function limparErro() { erro.hidden = true; erro.textContent = ''; }

  async function chamar(rota, corpo) {
    const r = await fetch(`${base}/${rota}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await pegarToken()}` },
      body: JSON.stringify({ leadId: lead.id, ...corpo }),
    });
    let j = null;
    try { j = await r.json(); } catch { /* resposta sem corpo */ }
    if (!r.ok) throw new Error(j?.erro || 'Não consegui falar com o servidor do BMG.');
    return j;
  }

  async function rodar(botao, fn) {
    if (est.ocupado) return;
    est.ocupado = true; botao.disabled = true; limparErro();
    try { await fn(); } catch (e) { falha(e.message || 'Algo deu errado.'); } finally { est.ocupado = false; botao.disabled = false; }
  }

  btnEnviar.addEventListener('click', () => rodar(btnEnviar, async () => {
    const cel = soDigitos(celular.value).replace(/^55(?=\d{10,11}$)/, '');
    if (!/^\d{10,11}$/.test(cel)) throw new Error('Digite o celular do cliente com DDD.');
    const j = await chamar('otp', { celular: cel });
    est.verificationToken = j.verificationToken; est.sessionToken = null; est.celular = cel;
    limpar(resultado);
    passoCodigo.hidden = false; codigo.value = ''; codigo.focus();
    btnEnviar.textContent = 'Reenviar código';
    msg.textContent = 'Código enviado. Peça ao cliente o número que chegou por SMS.';
  }));

  btnValidar.addEventListener('click', () => rodar(btnValidar, async () => {
    if (!est.verificationToken) throw new Error('Envie o código por SMS primeiro.');
    const cod = soDigitos(codigo.value);
    if (cod.length < 4) throw new Error('Digite o código recebido.');
    msg.textContent = 'Consultando o BMG…';
    const v = await chamar('validar', { celular: est.celular, codigo: cod, verificationToken: est.verificationToken });
    est.sessionToken = v.sessionToken;
    const s = await chamar('simular', { sessionToken: est.sessionToken, seguro: seguro.checked });
    mostrar(s);
  }));

  function limpar(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  function mostrar(s) {
    limpar(resultado); msg.textContent = '';
    if (!s.elegivel || !s.ofertas.length) {
      resultado.append(h('p', { class: 'dica', text: s.mensagem || 'O BMG não tem oferta para esse cliente agora.' }));
      return;
    }
    s.ofertas.forEach((o) => {
      const copiar = h('button', { type: 'button', class: 'btn sec', text: 'Copiar para o cliente' });
      copiar.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(textoOferta(o)); avisar('Oferta copiada.'); } catch { avisar('Não consegui copiar. Selecione e copie à mão.', 'erro'); }
      });
      resultado.append(h('div', { class: 'cartao', style: 'margin-top:8px' },
        h('strong', { text: o.comSeguro ? 'Com seguro' : 'Sem seguro' }),
        h('p', { text: `Valor liberado: ${reais(o.valorLiberado)}` }),
        h('p', { text: `${o.parcelas}x de ${reais(o.valorParcela)} · total ${reais(o.valorTotal)}` }),
        h('p', { class: 'dica', text: `Juros ${pct(o.taxaMes)} ao mês · CET ${pct(o.cetMes)} ao mês${o.empregador ? ` · ${o.empregador}` : ''}` }),
        o.comSeguro ? h('p', { class: 'dica', text: `Seguro ${reais(o.valorSeguro)} · cobertura ${reais(o.totalSegurado)}` }) : null,
        copiar));
    });
    resultado.append(h('p', { class: 'dica', text: 'Simulação só para apresentar ao cliente. A proposta ainda não é gravada pelo painel.' }));
  }

  return h('details', { class: 'bloco-bmg' },
    h('summary', { text: 'Simular no BMG (consignado privado CLT)' }),
    h('label', { text: 'Celular do cliente (DDD + número)' }), celular,
    h('p', { class: 'dica', style: 'display:flex;align-items:center;gap:8px' }, seguro, h('label', { for: seguro.id, style: 'margin:0', text: 'Incluir oferta com seguro' })),
    h('div', { class: 'acoes', style: 'margin:8px 0' }, btnEnviar),
    passoCodigo, msg, erro, resultado);
}
