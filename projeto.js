import { fusoDe, PREFIXO, fechaCirculo, latLonParaUtm } from './core.js'
// Lê o projeto pronto em KML (formato em TEXTO-PARA-O-OUTRO-CLAUDE.md). O arquivo vem de fora: confere tudo antes de deixar entrar.
// Erro no que é obrigatório = não abre, e diz o que corrigir. Campo opcional que não dá para entender = fica em branco e vira aviso.

const norma = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()
const filhos = (el, n) => [...el.children].filter((x) => x.localName === n)
const nomeDe = (el) => (filhos(el, 'name')[0]?.textContent ?? '').trim()
const dentro = (el, n) => [...el.getElementsByTagNameNS('*', n)]
const OPCOES = { material: ['concreto DT', 'concreto circular', 'de fibra', 'de madeira', 'metálico'], rede: ['BT', 'MT', 'MT+BT'], trafo: ['sim', 'nao'], trafoTipo: ['mono', 'tri'] }
const TEXTOS = { poste: 10, caboMT: 14, caboBT: 14, kva: 6 }, MAX = { postes: 2000, tracos: 500, pts: 5000 }

function lugar(t) {
  const [lon, lat] = t.split(',').map((x) => (x.trim() ? Number(x) : NaN)), no = (a, o) => a >= -34.5 && a <= 6 && o >= -74.5 && o <= -28
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return { erro: 'coordenada que não dá para ler' }
  if (!no(lat, lon)) return { erro: no(lon, lat) ? 'latitude e longitude trocadas' : 'coordenada fora do Brasil' }
  return { lat, lon }
}
const pontosDe = (el) => (el?.textContent ?? '').trim().split(/\s+/).filter(Boolean)

export function lerKml(texto, arquivo = '') {
  const d = new DOMParser().parseFromString(texto.replace(/^\ufeff/, ''), 'application/xml')
  if (d.getElementsByTagName('parsererror').length || d.documentElement.localName !== 'kml') throw new Error('Este arquivo não é um KML que o app consiga abrir.')
  const pastas = dentro(d, 'Folder'), itens = (n) => pastas.filter((f) => norma(nomeDe(f)) === n).flatMap((f) => dentro(f, 'Placemark'))
  const marcas = itens('POSTES'), erros = [], avisos = [], agora = Date.now(), dados = (m) => new Map(dentro(m, 'Data').map((x) => [x.getAttribute('name'), (filhos(x, 'value')[0]?.textContent ?? '').trim()]))
  if (!marcas.length) throw new Error('Este KML não tem a pasta POSTES. Ele precisa sair no formato combinado para o LS Levantamento.')
  if (marcas.length > MAX.postes) throw new Error(`Este projeto tem ${marcas.length} postes. O app abre até ${MAX.postes}.`)
  const lev = { id: crypto.randomUUID(), nome: (nomeDe(filhos(d.documentElement, 'Document')[0] ?? d.documentElement) || arquivo.replace(/\.\w+$/, '') || 'Projeto').slice(0, 60), municipio: '', criado: agora, fuso: null }

  const por = new Map()
  const lidos = marcas.map((m, i) => {
    const num = nomeDe(m).toUpperCase(), quem = num || `o ${i + 1}º poste`, D = dados(m), p = { id: crypto.randomUUID(), lev: lev.id, criado: agora + i, num, acc: 0, mt: [], bt: [], de: '', conf: 'nao' }
    if (!num) erros.push(`${quem}: sem número`); else if (num.length > 6) erros.push(`${num}: número com mais de 6 letras`); else if (por.has(num)) erros.push(`${num}: número repetido`); else por.set(num, p)
    const l = lugar(pontosDe(dentro(dentro(m, 'Point')[0] ?? m, 'coordinates')[0])[0] ?? ''); if (l.erro) erros.push(`${quem}: ${l.erro}`); else { Object.assign(p, l); p.projeto = l }
    p.situacao = norma(D.get('situacao')).toLowerCase(); if (!Object.hasOwn(PREFIXO, p.situacao)) erros.push(`${quem}: ${D.get('situacao') ? `situação "${D.get('situacao').slice(0, 20)}" não existe` : 'falta a situação'}`)
    for (const [k, l] of Object.entries(OPCOES)) if (D.get(k)) { const v = l.find((x) => norma(x) === norma(D.get(k))); if (v) p[k] = v; else avisos.push(`${quem}: ${k} "${D.get(k).slice(0, 20)}"`) }
    for (const [k, n] of Object.entries(TEXTOS)) if (D.get(k)) { if (D.get(k).length <= n) p[k] = k === 'poste' ? D.get(k) : D.get(k).toUpperCase(); else avisos.push(`${quem}: ${k} "${D.get(k).slice(0, 20)}"`) }
    // estrutura pode ter situação própria, como a ficha grava: novo:MB3.1 em poste existente
    for (const k of ['mt', 'bt']) {
      p[k] = (D.get(k) ?? '').split(';').map((x) => x.replace(/\s+/g, '')).filter(Boolean).flatMap((x) => {
        const i = x.indexOf(':'), sit = x.slice(0, Math.max(i, 0)).toLowerCase(), cod = x.slice(i + 1).toUpperCase().slice(0, 20)
        if (i < 0) return [cod]
        if (cod && Object.hasOwn(PREFIXO, sit)) return [`${sit}:${cod}`]
        avisos.push(`${quem}: ${k} "${x.slice(0, 20)}"`); return []
      }).slice(0, 30)
      const r = k.toUpperCase(); if (p[k].length && !(p.rede ?? '').split('+').includes(r)) avisos.push(`${quem}: tem estrutura de ${r} (${p[k].slice(0, 4).join(', ')}), mas ${p.rede ? `a rede é só ${p.rede}` : 'falta dizer a rede'}. Assim ela não sai no desenho`)
    }
    return { p, quem, de: (D.get('vem_de') ?? '').toUpperCase() }
  })
  for (const { p, quem, de } of lidos) if (de) { const o = por.get(de); if (!o) erros.push(`${quem}: vem do ${de.slice(0, 12)}, que não está no projeto`); else if (o === p) erros.push(`${quem}: vem dele mesmo`); else p.de = o.id }
  const pontos = lidos.map((x) => x.p), roda = pontos.filter((p) => p.de && fechaCirculo(pontos, p.id, p.de))
  if (roda.length) erros.push(`A rede fecha em círculo: ${roda.map((p) => p.num).slice(0, 8).join(', ')}`)

  const tracos = []
  for (const tipo of ['estrada', 'cerca']) for (const [i, m] of itens(tipo.toUpperCase() + 'S').entries()) {
    const D = dados(m), nome = nomeDe(m).slice(0, 40), quem = `${tipo === 'cerca' ? 'Cerca' : 'Estrada'} ${i + 1}${nome && norma(nome) !== norma(tipo) ? ` (${nome})` : ''}`, linhas = [...dentro(m, 'LineString'), ...dentro(m, 'LinearRing')]
    if (!linhas.length) erros.push(`${quem}: sem linha desenhada`)
    for (const l of linhas) {
      const ps = pontosDe(dentro(l, 'coordinates')[0]).map(lugar), ruim = ps.find((x) => x.erro)
      if (ruim || ps.length < 2 || ps.length > MAX.pts) { erros.push(`${quem}: ${ruim?.erro ?? (ps.length < 2 ? 'precisa de 2 pontos ou mais' : 'pontos demais')}`); continue }
      const t = { id: crypto.randomUUID(), tipo, pts: ps.map((x) => [x.lon, x.lat]) }; if (nome && norma(nome) !== norma(tipo)) t.nome = nome
      if (tipo === 'estrada') {
        const piso = norma(D.get('piso')).toLowerCase(), g = D.get('largura'), n = Number(String(g ?? '').replace(',', '.')); t.piso = piso === 'asfalto' ? 'asfalto' : 'terra'
        if (piso && !['terra', 'asfalto'].includes(piso)) avisos.push(`${quem}: piso "${piso.slice(0, 20)}"`)
        if (g) { if (n >= 1 && n <= 60) t.largura = n; else avisos.push(`${quem}: largura "${g.slice(0, 20)}"`) }
      }
      tracos.push(t)
    }
  }
  if (tracos.length > MAX.tracos) erros.push(`São ${tracos.length} estradas e cercas. O app abre até ${MAX.tracos}.`)
  if (erros.length) throw Object.assign(new Error('O projeto não foi aberto. Corrija no arquivo:'), { lista: erros })

  lev.fuso = fusoDe(pontos[0].lon); if (tracos.length) lev.tracos = tracos
  const U = new Map(pontos.map((p) => [p.id, latLonParaUtm(p.lat, p.lon, lev.fuso)]))
  for (const p of pontos) if (p.de) { const a = U.get(p.id), b = U.get(p.de), m = Math.hypot(a.e - b.e, a.n - b.n); if (m > 500) avisos.push(`${p.num}: a ${m > 2000 ? `${(m / 1000).toFixed(0)} km` : `${m.toFixed(0)} m`} do poste de onde vem`) }
  return { lev, pontos, avisos }
}
