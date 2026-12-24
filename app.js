import { mediaGps, nivel, utmDe, fusoDe, latLonParaUtm, temMT, temBT, linhasEtiqueta, redeDoVao, vaos, listaTexto, gerarDxf, gerarZip, lerZip, lerItem, PREFIXO, sugerirOrigem, pendencias, textoTarja, gerarKml, copiaJson, lerCopia, ARQ_COPIA, deslocar, declinacao, mediaRumo, fechaCirculo, ligar, mudarLugar, voltarGps, andou, emMetros, comprimento, largDe, noMesmoLugar, proximoDe } from './core.js'

const $ = (s, r = document) => r.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const topo = $('#topo'), tela = $('#tela')
let tempoAviso
function avisar(t) { $('#aviso').textContent = t; clearTimeout(tempoAviso); tempoAviso = setTimeout(() => ($('#aviso').textContent = ''), 4500) }

// ---------- Banco no aparelho ----------
const banco = new Promise((ok, erro) => {
  const r = indexedDB.open('levantamento-postes', 1)
  r.onupgradeneeded = () => {
    r.result.createObjectStore('lev', { keyPath: 'id' })
    r.result.createObjectStore('pontos', { keyPath: 'id' }).createIndex('lev', 'lev')
    r.result.createObjectStore('fotos', { keyPath: 'id' }).createIndex('ponto', 'ponto')
  }
  r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error)
})
// Só responde depois que a gravação terminou de verdade (oncomplete).
async function bd(loja, modo, fn) {
  const t = (await banco).transaction(loja, modo), r = fn(t.objectStore(loja))
  return new Promise((ok, erro) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => erro(t.error) })
}
const ler = (l, id) => bd(l, 'readonly', (s) => s.get(id))
const todos = (l, ind, v) => bd(l, 'readonly', (s) => (ind ? s.index(ind).getAll(v) : s.getAll()))
const apagar = (l, id) => bd(l, 'readwrite', (s) => s.delete(id))
async function gravar(l, o) {
  try { await bd(l, 'readwrite', (s) => s.put(o)) } catch (e) { avisar('NÃO SALVOU. Confira o espaço livre do celular.'); throw e }
}
// muda só alguns campos do levantamento, lendo e gravando na mesma transação
const mudarLev = (id, campos) => bd('lev', 'readwrite', (s) => { const r = s.get(id); r.onsuccess = () => r.result && s.put({ ...r.result, ...campos }) })
const DA_OBRA = (lev) => `obra:${lev}`
const contarFotos = async (ps) => new Map(await Promise.all(ps.map(async (p) => [p.id, await bd('fotos', 'readonly', (s) => s.index('ponto').count(p.id))])))
const mudou = (lev, ps) => Math.max(lev.mexido ?? 0, ...ps.map((p) => p.mexido ?? p.criado)) > (lev.enviado ?? 0)
const pontosDe = async (lev) => (await todos('pontos', 'lev', lev)).sort((a, b) => a.criado - b.criado)

// ---------- GPS ----------
const gps = { id: null, ultima: null, erro: null, inicio: 0, leituras: null, ouvir: null }
let telaAcesa = null
function ligarGps() {
  if (gps.id !== null) return
  if (!navigator.geolocation) { gps.erro = 'Este navegador não tem GPS.'; return }
  gps.id = navigator.geolocation.watchPosition((p) => {
    const l = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: p.timestamp }
    gps.ultima = l; gps.erro = null
    if (gps.leituras && l.t >= gps.inicio && l.t !== gps.leituras.at(-1)?.t) gps.leituras.push(l)
    mostrarSinal(); gps.ouvir?.()
  }, (e) => {
    gps.erro = e.code === 1 ? 'Localização bloqueada. Toque no cadeado do endereço (ou nas configurações do app) e permita a Localização, no modo "Exata".' : 'Sem sinal de GPS. Ligue a Localização do celular e vá para um lugar aberto.'
    if (e.code === 1) { navigator.geolocation.clearWatch(gps.id); gps.id = null }
    mostrarSinal(); gps.ouvir?.()
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })
}
function desligarGps() { if (gps.id !== null) navigator.geolocation.clearWatch(gps.id); gps.id = null; gps.ultima = null }
function mostrarSinal() {
  const s = $('#sinal'); if (!s) return
  s.className = gps.ultima && !gps.erro ? nivel(gps.ultima.acc) : 'ruim'
  s.textContent = gps.erro ? 'Sem GPS' : gps.ultima ? `GPS ±${Math.ceil(gps.ultima.acc)} m` : 'Buscando GPS'
}
async function acender() { try { telaAcesa = await navigator.wakeLock?.request('screen') } catch { /* sem suporte: a tela pode apagar */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && gps.leituras) acender() })

// posição do celular para a foto da obra: a de agora, ou espera um pouco depois que a câmera fecha
async function posicaoAgora(espera = 8000, idade = 20000) {
  const fim = Date.now() + espera, boa = () => gps.ultima && Date.now() - gps.ultima.t < idade && gps.ultima.acc <= 50
  while (!boa() && Date.now() < fim && !gps.erro) await new Promise((ok) => setTimeout(ok, 250))
  return boa() ? { lat: gps.ultima.lat, lon: gps.ultima.lon, acc: gps.ultima.acc } : null
}
// bússola: celular deitado, topo apontado para o poste. Devolve o rumo magnético médio de 2 s, ou explica por que não deu.
async function lerBussola() {
  const E = window.DeviceOrientationEvent, ev = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', gs = []; let torto = false
  if (!E) return { erro: 'Este celular não tem bússola. Digite o rumo.' }
  // o navegador pode responder "negado" e mesmo assim mandar as leituras: só reclama se nada chegar
  let negou = false
  if (E.requestPermission) try { negou = (await E.requestPermission()) !== 'granted' } catch { negou = true }
  const f = (e) => {
    const g = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null); if (g === null) return
    if (Math.abs(e.beta ?? 0) > 40 || Math.abs(e.gamma ?? 0) > 40) torto = true; else gs.push(g)
  }
  addEventListener(ev, f); await new Promise((ok) => setTimeout(ok, 2000)); removeEventListener(ev, f)
  const r = mediaRumo(gs); if (r === null) return { erro: torto ? 'Deite o celular, com a tela para cima, e tente de novo.' : negou ? 'A bússola está bloqueada. Permita os sensores de movimento nas configurações do site, ou digite o rumo.' : 'Este celular não tem bússola. Digite o rumo.' }
  return gs.some((g) => Math.abs(((g - r + 540) % 360) - 180) > 20) ? { erro: 'A bússola está pulando. Mova o celular fazendo um 8 no ar e tente de novo.' } : { rumo: r }
}

// ---------- Janelas ----------
// abre um diálogo e devolve o data-v do botão tocado ('' se fechou)
function janela(html, montar) {
  const d = document.createElement('dialog'); d.innerHTML = html; document.body.append(d)
  return new Promise((ok) => {
    let v = ''; d.onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { v = b.dataset.v; d.close() } }
    d.onclose = () => { d.remove(); ok(v) }; montar?.(d, (x) => { v = x; d.close() }); d.showModal()
  })
}

// ---------- Navegação ----------
const cab = (titulo, volta, sinal) => {
  topo.className = ''
  topo.innerHTML = `${volta ? `<a href="${volta}" aria-label="Voltar">‹</a>` : ''}<h1>${esc(titulo)}</h1>${sinal ? '<span id="sinal"></span>' : ''}`
  if (sinal) mostrarSinal()
}
const ir = (h, trocar) => (trocar ? location.replace(h) : (location.hash = h))
let vez = 0
async function abrir() {
  const minha = ++vez
  document.querySelectorAll('dialog').forEach((d) => d.close())
  fecharMapa?.(); fecharMapa = null
  gps.leituras = null; gps.ouvir = null; telaAcesa?.release?.(); telaAcesa = null
  tela.onclick = tela.onchange = tela.oninput = null
  const [, r, id, extra] = location.hash.split('/')
  const usaGps = r === 'l' || r === 'm' || r === 'f'
  usaGps ? ligarGps() : desligarGps()
  const f = { l: telaLev, m: telaMedir, p: telaFicha, c: telaMapa, v: telaOrigem, f: telaFotos }[r] ?? telaInicio
  await f(() => minha === vez, id, extra)
  if (minha === vez) { window.scrollTo(0, 0); mostrarNova() }
}
addEventListener('hashchange', abrir)

// ---------- Início ----------
async function telaInicio(vale) {
  const ls = (await todos('lev')).sort((a, b) => b.criado - a.criado), ps = await todos('pontos')
  if (!vale()) return
  topo.className = 'capa'; topo.innerHTML = '<img src="logo.svg" alt=""><h1>LS LEVANTAMENTO</h1><p>Postes e coordenadas em campo</p>'
  tela.innerHTML = `
    <form id="novo"><h2>Novo levantamento</h2><label for="nome">Nome ou número da obra</label><input id="nome" required maxlength="60" autocomplete="off">
    <label for="mun">Município</label><input id="mun" maxlength="60" autocomplete="off">
    <button class="forte larga" style="margin-top:18px">Começar levantamento</button></form>
    ${ls.length ? `<h2 style="margin-top:28px;font-size:19px">Levantamentos neste celular</h2><ul class="lista">${ls.map((l) => {
      const n = ps.filter((p) => p.lev === l.id).length
      return `<li><a href="#/l/${l.id}"><b>${esc(l.nome)}</b><br><span class="dica">${esc(l.municipio)}${l.municipio ? ', ' : ''}${new Date(l.criado).toLocaleDateString('pt-BR')}, ${n} ${n === 1 ? 'poste' : 'postes'}</span>${n && mudou(l, ps.filter((p) => p.lev === l.id)) ? '<br><span class="dica medio">Falta enviar</span>' : ''}</a></li>` }).join('')}</ul>` : ''}
    <h2 style="margin-top:28px;font-size:19px">Projeto pronto</h2><p class="dica" style="margin:4px 0 10px">Abra um KML com os postes, a rede, as estradas e as cercas já lançados. No local, é só conferir.</p>
    <input type="file" id="kml" hidden><button type="button" id="abrirkml" class="larga">Abrir projeto pronto</button>
    <h2 style="margin-top:28px;font-size:19px">Continuar de outro celular</h2><p class="dica" style="margin:4px 0 10px">Abra aqui um ZIP feito pelo app. Voltam os postes, as fichas e as fotos.</p>
    <input type="file" id="zip" accept=".zip,application/zip,application/x-zip-compressed" hidden><button type="button" id="abrirzip" class="larga">Abrir um ZIP do app</button>
    <p class="dica" style="margin-top:20px">Os dados ficam só neste celular. No fim do dia, toque em Compartilhar ZIP e mande para o escritório.</p>`
  $('#abrirzip').onclick = () => $('#zip').click()
  $('#zip').onchange = async (e) => {
    const a = e.target.files[0], b = $('#abrirzip'); if (!a) return
    e.target.value = ''; b.disabled = true; b.textContent = 'Abrindo...'
    try { const c = await importar(a); avisar(`${c.lev.nome}: ${c.pontos.length} ${c.pontos.length === 1 ? 'poste' : 'postes'} e ${c.nFotos} ${c.nFotos === 1 ? 'foto' : 'fotos'} de volta.${c.sumiram ? ` ${c.sumiram} foto(s) não estavam no ZIP.` : ''}`); if (vale()) ir(`#/l/${c.lev.id}`) }
    catch (x) { avisar(x.message || 'Não deu para abrir este ZIP.') }
    if (vale()) { b.disabled = false; b.textContent = 'Abrir um ZIP do app' }
  }
  $('#abrirkml').onclick = () => $('#kml').click()
  $('#kml').onchange = async (e) => {
    const a = e.target.files[0], b = $('#abrirkml'); if (!a) return
    e.target.value = ''; b.disabled = true; b.textContent = 'Abrindo...'
    try {
      const c = await abrirProjeto(a), n = (t) => (c.lev.tracos ?? []).filter((x) => x.tipo === t).length, q = (k, s) => `${k} ${s}${k === 1 ? '' : 's'}`
      await janela(`<h2>${esc(c.lev.nome)}</h2><p style="margin:8px 0 14px">${q(c.pontos.length, 'poste')}, ${q(n('estrada'), 'estrada')} e ${q(n('cerca'), 'cerca')}. Os postes ficam em amarelo no mapa até você conferir cada um no local.</p>${c.avisos.length ? `<p class="dica medio">Confira também, porque o app não entendeu ou estranhou:</p><ul class="pend">${c.avisos.slice(0, 60).map((x) => `<li style="padding:10px 0">${esc(x)}</li>`).join('')}</ul>` : ''}<button data-v="" class="forte larga">Ver no mapa</button>`)
      if (vale()) return ir(`#/c/${c.lev.id}`)
    } catch (x) {
      if (x.lista) janela(`<h2>Projeto não aberto</h2><p class="dica" style="margin-top:6px">Nada foi gravado. Corrija no arquivo e abra de novo:</p><ul class="pend">${x.lista.slice(0, 60).map((t) => `<li style="padding:10px 0">${esc(t)}</li>`).join('')}${x.lista.length > 60 ? `<li style="padding:10px 0">e mais ${x.lista.length - 60}</li>` : ''}</ul><button data-v="" class="cheio larga">Fechar</button>`)
      else avisar(x.message || 'Não deu para abrir este arquivo.')
    }
    if (vale()) { b.disabled = false; b.textContent = 'Abrir projeto pronto' }
  }
  $('#novo').onsubmit = async (e) => {
    e.preventDefault()
    const l = { id: crypto.randomUUID(), nome: $('#nome').value.trim(), municipio: $('#mun').value.trim(), criado: Date.now(), fuso: null }
    if (!l.nome) return
    await gravar('lev', l); navigator.storage?.persist?.(); ir(`#/l/${l.id}`)
  }
}

// KML no formato combinado; o Google Earth costuma salvar em KMZ, que é o mesmo KML dentro de um ZIP
async function abrirProjeto(arq) {
  if (arq.size > 3e7) throw new Error('Este arquivo é grande demais para ser um projeto.')
  let b = new Uint8Array(await arq.arrayBuffer())
  if (b[0] === 0x50 && b[1] === 0x4b) { const z = await lerZip(b), k = [...z.keys()].find((n) => /\.kml$/i.test(n)); if (z.has(ARQ_COPIA)) throw new Error('Este é um ZIP do app. Use o botão Abrir um ZIP do app.'); if (!k) throw new Error('Este arquivo não é um KML nem um KMZ.'); b = await z.get(k)() }
  const { lerKml } = await import('./projeto.js'), c = lerKml(new TextDecoder().decode(b), arq.name)
  await gravarObra(c.lev, c.pontos, []); return c
}
// tudo numa transação só: ou entra inteiro, ou não entra nada
async function gravarObra(lev, pontos, fotos) {
  const t = (await banco).transaction(['lev', 'pontos', 'fotos'], 'readwrite')
  t.objectStore('lev').put(lev); for (const p of pontos) t.objectStore('pontos').put(p); for (const f of fotos) t.objectStore('fotos').put(f)
  await new Promise((ok, erro) => { t.oncomplete = ok; t.onerror = t.onabort = () => erro(new Error('NÃO ABRIU. Confira o espaço livre do celular.')) })
  navigator.storage?.persist?.()
}

async function importar(arq) {
  const z = await lerZip(new Uint8Array(await arq.arrayBuffer()))
  if (!z.has(ARQ_COPIA)) throw new Error('Este ZIP não tem a cópia do app. Só os feitos na versão nova podem voltar.')
  const tem = new Set([...await todos('lev'), ...await todos('pontos')].map((x) => x.id)), c = lerCopia(new TextDecoder().decode(await z.get(ARQ_COPIA)()), (id) => tem.has(id)), fs = []
  for (const { arq: nome, ...f } of c.fotos) if (z.has(nome)) fs.push({ id: crypto.randomUUID(), ...f, carimbada: true, blob: new Blob([await z.get(nome)()], { type: 'image/jpeg' }) })
  await gravarObra({ ...c.lev, enviado: Date.now() }, c.pontos, fs)
  return { ...c, nFotos: fs.length, sumiram: c.fotos.length - fs.length }
}

// ---------- Levantamento: lista ----------
const abas = (id, qual) => `<nav class="abas"><button data-ir="#/l/${id}" class="${qual === 'l' ? 'cheio' : ''}">Lista</button><button data-ir="#/c/${id}" class="${qual === 'c' ? 'cheio' : ''}">Mapa</button><button data-ir="#/f/${id}" class="${qual === 'f' ? 'cheio' : ''}">Fotos</button></nav>`
const EN = (u) => `<span class="coord"><span>E ${Math.round(u.e)}</span><span>N ${Math.round(u.n)}</span></span>`

const selo = (p) => (p.conf === 'nao' ? '<span class="dica medio">Não conferido</span>' : p.ajuste ? '<span class="dica medio">Mudado no mapa</span>' : p.conf ? '<span class="dica bom">Conferido</span>' : `<span class="dica ${nivel(p.acc)}">±${Math.ceil(p.acc)} m</span>`)
const resumo = (f, n = 4) => f.slice(0, n).join(', ') + (f.length > n ? ` e mais ${f.length - n}` : '')

async function telaLev(vale, id) {
  const lev = await ler('lev', id); if (!vale()) return
  if (!lev) return ir('#/', true)
  const ps = await pontosDe(id); if (!vale()) return
  const nf = await contarFotos(ps), pend = ps.length ? pendencias(ps, lev.fuso, nf) : [], falta = new Map(pend.map((x) => [x.id, x.falta])); if (!vale()) return
  const quando = lev.enviado ? new Date(lev.enviado).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
  cab(lev.nome, '#/', true)
  tela.innerHTML = `${abas(id, 'l')}
    ${ps.length ? `<button data-a="zip" class="larga" style="margin-top:12px">Compartilhar ZIP</button><p class="dica ${mudou(lev, ps) ? 'medio' : 'bom'}" style="margin-top:8px">${!lev.enviado ? 'Ainda não foi enviado.' : mudou(lev, ps) ? `Mudou depois do último ZIP (${quando}). Envie de novo.` : `Último ZIP em ${quando}. Nada mudou depois.`}</p><p class="dica" style="margin-top:8px">${pend.length ? `${pend.length} de ${ps.length} com algo faltando. ` : 'Todos completos. '}UTM SIRGAS 2000, fuso ${lev.fuso}</p><ul class="lista">${ps.map((p) => `
      <li><a href="#/p/${p.id}"><span class="linha"><b>${esc(p.num)}</b>${selo(p)}</span>
      ${EN(utmDe(p, lev.fuso))}<span class="dica">${esc(linhasEtiqueta(p, lev.fuso, true).slice(0, -2).join('  ')) }</span>${falta.has(p.id) ? `<span class="dica medio falta">Falta conferir: ${esc(resumo(falta.get(p.id)))}</span>` : ''}</a></li>`).join('')}</ul>
      <div class="acoes"><button data-a="dxf">Baixar só o DXF</button><button data-a="lista">Enviar lista de coordenadas</button><button data-a="editar">Mudar nome ou município</button><button data-a="del" class="perigo">Apagar levantamento</button></div>`
    : `<p style="margin:28px 0">Nenhum poste ainda. Fique ao lado do primeiro poste e toque em <b>Marcar poste</b>.</p><button data-a="editar" class="larga" style="margin-bottom:10px">Mudar nome ou município</button><button data-a="del" class="perigo">Apagar levantamento</button>`}
    <div class="rodape"><a class="botao forte" href="#/m/${id}">Marcar poste</a></div>`
  const arq = lev.nome.normalize('NFD').replace(/[^\w-]+/g, '_').slice(0, 40)
  tela.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return
    if (b.dataset.ir) return ir(b.dataset.ir, true)
    if (b.dataset.a === 'dxf') baixar([gerarDxf(lev, ps)], `${arq}.dxf`, 'application/dxf')
    if (b.dataset.a === 'editar') {
      const v = await janela(`<h2>Dados do levantamento</h2><form method="dialog"><label for="enome">Nome ou número da obra</label><input id="enome" required maxlength="60" value="${esc(lev.nome)}"><label for="emun">Município</label><input id="emun" maxlength="60" value="${esc(lev.municipio)}"><p class="dica" style="margin:10px 0 16px">Saem na tarja das fotos.</p><button class="forte larga">Salvar</button></form><button data-v="" class="larga" style="margin-top:10px">Cancelar</button>`,
        (d, fim) => { $('form', d).onsubmit = async (x) => { x.preventDefault(); const nome = $('#enome', d).value.trim(); if (!nome) return; await mudarLev(id, { nome, municipio: $('#emun', d).value.trim(), mexido: Date.now() }); fim('ok') } })
      if (v && vale()) abrir()
      return
    }
    if (b.dataset.a === 'zip') {
      if (pend.length && (await janela(`<h2>Antes de enviar</h2><p class="dica" style="margin-top:6px">${pend.length === 1 ? '1 poste tem' : `${pend.length} postes têm`} algo para conferir:</p><ul class="pend">${pend.map((x) => `<li><a href="#/p/${x.id}"><b>${esc(x.num)}</b> ${esc(x.falta.join(', '))}</a></li>`).join('')}</ul>
        <button data-v="" class="cheio larga">Voltar e corrigir</button><button data-v="vai" class="larga" style="margin-top:10px">Enviar assim mesmo</button>`)) !== 'vai') return
      b.disabled = true; b.textContent = 'Preparando o ZIP...'
      const inicio = Date.now()
      try {
        const d = new Date(), dois = (n) => String(n).padStart(2, '0'), foi = await compartilharZip(gerarZip(await arquivosDoZip(lev, ps, arq, (i, n) => { b.textContent = `Preparando foto ${i} de ${n}...` })), `${arq}_${dois(d.getDate())}-${dois(d.getMonth() + 1)}_${dois(d.getHours())}h${dois(d.getMinutes())}.zip`, lev, ps.length)
        if (foi) { await mudarLev(id, { enviado: inicio }); if (vale() && !$('dialog')) return abrir() }
      } catch { avisar('Não deu para montar o ZIP. Tente de novo.') }
      b.disabled = false; b.textContent = 'Compartilhar ZIP'
    }
    if (b.dataset.a === 'lista') {
      const text = listaTexto(lev, ps)
      try { if (navigator.share) await navigator.share({ title: lev.nome, text }); else { await navigator.clipboard.writeText(text); avisar('Lista copiada. Cole no WhatsApp.') } }
      catch (x) { if (x.name !== 'AbortError') avisar('Não deu para enviar. Use Compartilhar ZIP.') }
    }
    if (b.dataset.a === 'del' && confirm(`Apagar "${lev.nome}" com ${ps.length} poste(s) e as fotos? Não dá para desfazer.`)) {
      for (const p of ps) await apagarPonto(p.id)
      await apagarPonto(DA_OBRA(id))
      await apagar('lev', id); ir('#/', true)
    }
  }
}
// DXF, coordenadas, KML, fotos com tarja e a cópia que volta para o app
async function arquivosDoZip(lev, ps, arq, andou) {
  const enc = new TextEncoder(), fotos = [], arqs = [{ nome: `${arq}.dxf`, bytes: gerarDxf(lev, ps) }, { nome: 'coordenadas.txt', bytes: enc.encode('\ufeff' + listaTexto(lev, ps)) }, { nome: 'google-earth.kml', bytes: enc.encode(gerarKml(lev, ps)) }]
  const grupos = []; for (const p of [...ps, null]) for (const [i, f] of (await todos('fotos', 'ponto', p?.id ?? DA_OBRA(lev.id))).sort((a, b) => (a.quando ?? 0) - (b.quando ?? 0)).entries()) grupos.push([p, f, i])
  const limpa = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_')
  for (const [n, [p, f, i]] of grupos.entries()) {
    andou(n + 1, grupos.length)
    const nome = `fotos/${limpa(p?.num ?? 'obra')}_${i + 1}${f.tipo ? `_${limpa(f.tipo).toLowerCase()}` : ''}_${f.id.slice(0, 4)}.jpg`
    arqs.push({ nome, bytes: new Uint8Array(await (await comTarja(f, lev, p)).arrayBuffer()) }); fotos.push({ ponto: f.ponto, arq: nome, tipo: f.tipo, quando: f.quando, pos: f.pos })
  }
  arqs.push({ nome: ARQ_COPIA, bytes: enc.encode(copiaJson(lev, ps, fotos)) })
  return arqs
}
// O Chrome só deixa um site mandar alguns tipos de arquivo, e ZIP costuma ficar de fora.
// Tenta mandar direto; se o celular recusar, salva em Downloads e abre o WhatsApp para anexar.
async function compartilharZip(partes, nome, lev, n) {
  const f = new File(partes, nome, { type: 'application/zip' })
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: lev.nome }); return true } catch (e) { if (e.name === 'AbortError') return false }
  }
  baixar([f], nome, 'application/zip')
  const texto = `Levantamento ${lev.nome}: ${n} ${n === 1 ? 'poste' : 'postes'}. O arquivo ${nome} vai em anexo.`
  janela(`<h2>ZIP salvo no celular</h2><ol><li>Toque em <b>Abrir WhatsApp</b> e escolha o contato.</li><li>Na conversa, toque no clipe e em <b>Documento</b>.</li><li>Escolha o primeiro da lista:<br><b style="overflow-wrap:anywhere">${esc(nome)}</b></li></ol>
    <a class="botao forte larga" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(texto)}">Abrir WhatsApp</a><button data-v="" class="larga" style="margin-top:10px">Fechar</button>`).then(() => { if (location.hash === `#/l/${lev.id}`) abrir() })
  return true
}
function baixar(partes, nome, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(partes, { type })); a.download = nome; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); avisar(`${nome} foi para a pasta Downloads.`)
}
async function apagarPonto(id) { for (const f of await todos('fotos', 'ponto', id)) await apagar('fotos', f.id); await apagar('pontos', id) }

// ---------- Desenho (SVG): pergunta de onde vem a rede, e o mapa em celular sem 3D ----------
const naoFecha = (x, p) => `O ${x.num} já recebe a rede do ${p.num}. Toque em outro.`
// desenho com zoom; devolve a função que desenha de novo
function quadroSvg(quadro, lev, op = {}) {
  let zoom = 1, ps = [], marcado
  const desenhar = () => { quadro.innerHTML = ps.length ? svgCroqui(lev, ps, quadro.clientWidth, quadro.clientHeight, zoom, marcado, op.limpo) : '' }
  return {
    dados(novos, id) { ps = novos; marcado = id; desenhar() },
    zoom(f) {
      const antes = zoom, cx = quadro.scrollLeft + quadro.clientWidth / 2, cy = quadro.scrollTop + quadro.clientHeight / 2
      zoom = f ? Math.min(12, Math.max(1, zoom * f)) : 1; desenhar()
      quadro.scrollLeft = (cx * zoom) / antes - quadro.clientWidth / 2; quadro.scrollTop = (cy * zoom) / antes - quadro.clientHeight / 2
    },
  }
}
const botoesZoom = '<div class="tres"><button data-z="0.7" aria-label="Diminuir">−</button><button data-z="0">Ver tudo</button><button data-z="1.45" aria-label="Aumentar">+</button></div>'

// ---------- De onde vem a rede ----------
async function telaOrigem(vale, id, ponto) {
  const lev = await ler('lev', id), ps = lev ? await pontosDe(id) : []; if (!vale()) return
  const p = ps.find((x) => x.id === ponto); if (!p) return ir(`#/l/${id}`, true)
  const outros = ps.filter((x) => x.id !== ponto), livres = outros.filter((x) => !fechaCirculo(ps, ponto, x.id)), num = (x) => ps.find((y) => y.id === x)?.num
  if (!livres.length) return ir(`#/p/${ponto}`, true)
  // mostra os 8 mais perto, para o desenho não ficar miúdo em obra grande
  const perto = sugerirOrigem(outros, p, lev.fuso).sort((a, b) => a.m - b.m).map((x) => x.p)
  let escolha = num(p.de) ? p.de : p.deOk ? '' : sugerirOrigem(livres, p, lev.fuso)[0].p.id, todosVer = outros.length <= 8
  cab(`Rede do ${p.num}`, `#/p/${ponto}`)
  tela.innerHTML = `<h2 id="pergunta" aria-live="polite"></h2><p class="dica" style="margin-top:4px">Errado? Toque no poste certo. A linha tracejada é a que você está escolhendo.</p>
    <div class="croqui baixo" id="quadro"></div>${botoesZoom}
    <div class="acoes" style="margin-top:12px">${todosVer ? '' : '<button data-a="todos">Mostrar todos os postes</button>'}<button data-a="nenhum">Não liga em nenhum poste</button></div>
    <div class="rodape"><button class="forte" data-a="certo"></button></div>`
  const q = quadroSvg($('#quadro'), lev, { limpo: true })
  const pintar = () => {
    const vistos = new Set([ponto, escolha, ...(todosVer ? outros : perto.slice(0, 8)).map((x) => x.id)])
    q.dados(ps.filter((x) => vistos.has(x.id)).map((x) => (x.id === ponto ? { ...x, de: escolha, vao: escolha === p.de ? x.vao : '', deOk: false } : x)), ponto)
    $('#pergunta').textContent = escolha ? `A rede do ${p.num} vem do ${num(escolha)}?` : `O ${p.num} não liga em nenhum poste.`
    $('[data-a=certo]').textContent = escolha ? `Vem do ${num(escolha)}, certo` : 'Certo'
  }
  pintar()
  tela.onclick = async (e) => {
    const b = e.target.closest('button'), g = e.target.closest('[data-p]')
    if (b?.dataset.z) return q.zoom(Number(b.dataset.z))
    if (b?.dataset.a === 'todos') { todosVer = true; b.remove(); return pintar() }
    if (b?.dataset.a) {
      const de = b.dataset.a === 'nenhum' ? '' : escolha
      if (p.vao && de !== (p.de ?? '')) avisar('A medida da trena era do outro vão e foi apagada. Meça de novo.')
      await gravar('pontos', { ...ligar(p, de), mexido: Date.now() }); return ir(`#/p/${ponto}`, true)
    }
    if (!g) return
    let x = ps.find((y) => y.id === g.dataset.p); const ali = noMesmoLugar(ps, x), aqui = ali.includes(p), juntos = ali.filter((y) => livres.includes(y) && !(aqui && y.situacao === 'retirar')); if (juntos.length) x = proximoDe(juntos, escolha); else if (aqui) x = p
    if (x.id === ponto) return avisar(`Este é o próprio ${p.num}. Toque em outro.`)
    if (!livres.includes(x)) return avisar(naoFecha(x, p))
    escolha = x.id; pintar()
  }
}

// ---------- Mapa ----------
let fecharMapa = null
async function telaMapa(vale, id, abrirNo) {
  const lev = await ler('lev', id); if (!vale()) return
  if (!lev) return ir('#/', true)
  let ps = await pontosDe(id); if (!vale()) return
  cab(lev.nome, '#/')
  tela.onclick = (e) => { const b = e.target.closest('[data-ir]'); if (b) ir(b.dataset.ir, true) }
  if (!ps.length) { tela.innerHTML = `${abas(id, 'c')}<p style="margin-top:28px">O mapa aparece depois do primeiro poste.</p>`; return }
  tela.innerHTML = `${abas(id, 'c')}<div id="botoes" style="margin-top:10px;min-height:48px"></div><div class="moldura"><div class="mapa" id="quadro"></div><button data-a="desfazer" class="desfaz" hidden></button></div><p class="dica" id="fundo" aria-live="polite">Abrindo o mapa...</p>
    <p class="dica" style="margin-top:10px">Toque no poste para conferir ou corrigir. Linha vermelha: tem MT. Linha verde: só BT. Tracejada: falta confirmar de onde vem.${ps.some((p) => p.conf === 'nao') ? ' Poste amarelo: veio do projeto e falta conferir no local.' : ''}</p>
    <div class="dois" id="riscar" style="margin-top:12px" hidden><button data-a="nova" data-t="estrada">Desenhar estrada</button><button data-a="nova" data-t="cerca">Desenhar cerca</button></div>
    <p class="dica" id="credito" style="margin-top:10px"></p><ul class="lista" id="coords"></ul><div class="cartao" id="cartao" hidden></div>`
  const quadro = $('#quadro'), cartao = $('#cartao'), fundo = $('#fundo'), achar = (x) => ps.find((p) => p.id === x)
  // modo: '' vendo, 'ligar' escolhendo o poste de origem, 'mover' arrastando, 'riscar' desenhando estrada ou cerca, 'mexer' nos pontos dela
  let sel = achar(abrirNo) ? abrirNo : null, modo = '', lugar = null, ultimo = null, mapa
  // estradas e cercas da obra; selT = a escolhida; risco = cópia em desenho; antesT = como estava, para cancelar e desfazer; vx = ponto na mão
  let tracos = lev.tracos ?? [], selT = null, risco = null, antesT = null, vx = -1, pisoAntes = 'terra'
  const tocou = async (x, dedo = {}) => {
    if (modo === 'mover') return
    if (modo === 'riscar') return porPonto(dedo.lugar)
    if (modo === 'mexer') return pegarPonto(dedo)
    if (modo !== 'ligar') { const g = x ? noMesmoLugar(ps, achar(x)) : []; if (g.some((q) => q.id === sel)) x = proximoDe(g, sel).id; sel = x; selT = x ? null : dedo.traco ?? null; return pintar() }
    const p = achar(sel); let de = achar(x); if (!de) return
    if (p.situacao !== 'retirar') de = noMesmoLugar(ps, de).find((q) => q === p || q.situacao !== 'retirar') ?? de // onde há troca, a rede liga no poste que fica
    if (de === p) return avisar(`Este é o próprio ${p.num}. Toque em outro.`)
    if (fechaCirculo(ps, p.id, de.id)) return avisar(naoFecha(de, p))
    await mudar(ligar(p, de.id), ['de', 'deOk', 'vao'], `Ligação do ${p.num}`)
  }
  let foto = null
  const aoSatelite = (sim) => { if (!vale() || foto === sim) return; foto = sim; fundo.textContent = sim ? 'Gire e incline com dois dedos. A foto de satélite pode estar alguns metros fora do lugar.' : 'Sem internet para a foto de satélite. Os postes e a rede continuam certos.' }
  try { const M = await import('./mapa.js'); $('#credito').textContent = M.CREDITO; mapa = await M.criarMapa(quadro, { pontos: ps, fuso: lev.fuso, aoTocar: tocou, aoSatelite }) }
  catch (e) {
    if (!vale()) return
    console.info('Mapa simples:', e.message); $('#credito').remove(); quadro.className = 'croqui'; quadro.innerHTML = ''; mapa = { ...quadroSvg(quadro, lev), mostrar() {}, soltar() {}, fechar() {} }
    fundo.textContent = 'Este celular não abre o mapa com satélite. Este é o desenho dos postes.'
  }
  if (!vale()) return mapa.fechar()
  fecharMapa = mapa.fechar
  $('#botoes').innerHTML = mapa.verTudo ? '<div class="tres"><button data-a="tudo">Ver tudo</button><button data-a="eu">Onde estou</button><button data-a="3d" aria-pressed="false">3D</button></div>' : botoesZoom
  $('#riscar').hidden = !mapa.tracos
  if (mapa.verTudo && foto === null) fundo.textContent = navigator.onLine ? 'Carregando a foto de satélite...' : ''
  if (!navigator.onLine && mapa.verTudo) aoSatelite(false)

  // ---------- estrada e cerca ----------
  const nomeT = (t) => t.nome || (t.tipo === 'cerca' ? 'Cerca' : 'Estrada'), metrosT = (t) => `${comprimento(emMetros(t.pts, lev.fuso)).toFixed(0)} m`, virg = (n) => String(n).replace('.', ',')
  const gravarTracos = async (l) => { tracos = lev.tracos = l; await mudarLev(id, { tracos: l, mexido: Date.now() }) }
  const comRisco = () => [...antesT.filter((t) => t.id !== risco.id), ...(risco.pts.length > 1 ? [risco] : [])]
  const pisos = (t) => (t.tipo === 'estrada' ? radios('piso', t.piso, [['terra', 'Terra'], ['asfalto', 'Asfalto']]) : '')
  // cada ponto já fica gravado: se o celular desligar no meio da cerca, o que foi feito não se perde
  async function porPonto(l) { if (!l) return; risco = { ...risco, pts: [...risco.pts, [l.lon, l.lat]] }; pintar(); if (risco.pts.length > 1) await gravarTracos(comRisco()) }
  function pegarPonto(d) {
    if (d.v !== undefined) vx = d.v
    else if (d.traco === risco.id) { vx = d.seg + 1; risco = { ...risco, pts: [...risco.pts.slice(0, vx), [d.lugar.lon, d.lugar.lat], ...risco.pts.slice(vx)] } }
    else return avisar('Toque num ponto branco ou em cima da linha.')
    segurar()
  }
  const segurar = () => {
    mapa.soltar(); pintar(); if (vx < 0) return
    mapa.arrastar({ lon: risco.pts[vx][0], lat: risco.pts[vx][1] }, (l) => { if (!vale() || modo !== 'mexer') return; risco = { ...risco, pts: risco.pts.map((q, i) => (i === vx ? [l.lon, l.lat] : q)) }; mostrarTracos() }, true)
  }
  const mostrarTracos = () => mapa.tracos?.(risco ? [...antesT.filter((t) => t.id !== risco.id), risco] : tracos, risco?.id ?? selT, risco?.pts)
  function cartaoTraco() {
    const t = risco ?? tracos.find((x) => x.id === selT); cartao.hidden = !t; if (!t) return
    window.scrollTo(0, 0)
    const e = t.tipo === 'estrada', q = t.pts.length
    cartao.innerHTML = modo === 'riscar' ? `<h2>${e ? 'Nova estrada' : 'Nova cerca'}${q ? `: ${q} ${q === 1 ? 'ponto' : 'pontos'}${q > 1 ? `, ${metrosT(t)}` : ''}` : ''}</h2><p class="dica">${q ? 'Continue tocando. No fim, toque em Concluir.' : `Toque no mapa, ponto por ponto, ${e ? 'pelo meio da estrada' : 'seguindo a cerca'}.`}</p>${pisos(t)}
        <div class="dois"><button data-a="aquiT">Ponto onde estou</button><button data-a="tirar" ${q ? '' : 'disabled'}>Tirar o último</button><button data-a="cancelaT">Cancelar</button><button class="forte" data-a="concluiT" ${q > 1 ? '' : 'disabled'}>Concluir</button></div>`
      : modo === 'mexer' ? `<h2>Mexer na ${e ? 'estrada' : 'cerca'}</h2><p class="dica">${vx < 0 ? 'Toque num ponto branco para arrastar. Toque na linha para criar um ponto novo.' : 'Arraste pela bolinha laranja, ou toque em outro ponto.'}</p><div class="tres"><button data-a="tiraV" ${vx >= 0 && q > 2 ? '' : 'disabled'}>Tirar ponto</button><button data-a="cancelaT">Cancelar</button><button class="forte" data-a="salvaT">Salvar</button></div>`
      : `<div class="linha"><h2>${esc(nomeT(t))}, ${metrosT(t)}</h2><button data-a="fechar" class="xis" aria-label="Fechar">✕</button></div>
        ${e ? `<div class="piso">${pisos(t)}<label for="larg">Largura</label><input id="larg" aria-label="Largura em metros" inputmode="decimal" maxlength="4" autocomplete="off" value="${virg(largDe(t))}"></div>` : ''}
        <div class="dois"><button data-a="mexerT">Mover pontos</button><button class="perigo" data-a="apagaT">Apagar</button></div>`
  }
  tela.onchange = async (e) => {
    const { name, id: qual, value } = e.target
    if (name === 'piso' && risco) { risco = { ...risco, piso: value }; pisoAntes = value; pintar(); if (risco.pts.length > 1) await gravarTracos(comRisco()); return }
    const t = tracos.find((x) => x.id === selT); if (!t || (name !== 'piso' && qual !== 'larg')) return
    const n = Math.round(Number(value.replace(',', '.')) * 10) / 10; if (qual === 'larg' && !(n >= 1 && n <= 60)) { e.target.value = virg(largDe(t)); return avisar('Ponha a largura em metros, de 1 a 60.') }
    ultimo = { nome: `Mudança na ${t.tipo}`, tracos }; await gravarTracos(tracos.map((x) => (x === t ? { ...t, ...(name === 'piso' ? { piso: value } : { largura: n }) } : x))); if (vale()) pintar()
  }
  async function cliqueTraco(a, b) {
    if (a === 'nova') { if (modo) return; if ($('[data-a="3d"]').getAttribute('aria-pressed') === 'true') ver3d(false); sel = selT = null; antesT = tracos; risco = { id: crypto.randomUUID(), tipo: b.dataset.t, pts: [], ...(b.dataset.t === 'estrada' && { piso: pisoAntes }) }; modo = 'riscar' }
    if (a === 'aquiT') {
      b.disabled = true; b.textContent = 'Buscando o GPS...'; ligarGps(); const g = await posicaoAgora(12000, 5000); if (!vale() || modo !== 'riscar') return
      if (!g) avisar(gps.erro ?? 'O GPS não respondeu. Vá para um lugar aberto e tente de novo.'); else { mapa.ir(g); await porPonto(g); avisar(`Ponto no seu lugar (±${Math.ceil(g.acc)} m).`) }
    }
    if (a === 'tirar') { risco = { ...risco, pts: risco.pts.slice(0, -1) }; await gravarTracos(comRisco()) }
    if (a === 'cancelaT') { if (modo === 'riscar') await gravarTracos(antesT); sair() }
    if (a === 'concluiT' || a === 'salvaT') { await gravarTracos(comRisco()); ultimo = { nome: a === 'salvaT' ? `Mudança na ${risco.tipo}` : `Nova ${risco.tipo}`, tracos: antesT }; selT = risco.id; sair() }
    if (a === 'mexerT') { if ($('[data-a="3d"]').getAttribute('aria-pressed') === 'true') ver3d(false); antesT = tracos; risco = tracos.find((x) => x.id === selT); vx = -1; modo = 'mexer' }
    if (a === 'tiraV') { risco = { ...risco, pts: risco.pts.filter((_, i) => i !== vx) }; vx = -1; mapa.soltar() }
    if (a === 'apagaT') { const t = tracos.find((x) => x.id === selT); ultimo = { nome: `Apagar ${t.tipo}`, tracos }; selT = null; await gravarTracos(tracos.filter((x) => x !== t)); avisar(`${nomeT(t)} apagada. Para voltar, toque em Desfazer.`) }
    if (vale()) pintar()
  }

  function pintarCartao() {
    if (risco || selT) return cartaoTraco()
    const p = achar(sel); cartao.hidden = !p; if (!p) return
    window.scrollTo(0, 0) // o mapa inteiro à vista enquanto o cartão está aberto
    const v = vaos(ps, lev.fuso).find((x) => x.ate.id === sel), juntos = noMesmoLugar(ps, p).filter((q) => q !== p).map((q) => esc(q.num)).join(', '), metros = v && (v.trena ? `${String(v.trena).replace('.', ',')} m na trena` : `${v.gps.toFixed(0)} m`), m = andou(lugar ? { ...mudarLugar(p, lugar) } : p, lev.fuso)
    cartao.innerHTML = modo === 'ligar' ? `<h2>De onde vem a rede do ${esc(p.num)}?</h2><p class="dica">Toque no poste certo no mapa.</p><div class="dois"><button data-a="solto">Não liga em nenhum</button><button data-a="cancelar">Cancelar</button></div>`
      : modo === 'mover' ? `<h2>Arraste o ${esc(p.num)} pela bolinha laranja</h2><p class="dica" id="andou">${m ? `A ${m.toFixed(0)} m ${deOnde(p)}.` : p.conf ? 'Se puder, prefira medir no local.' : 'Na dúvida, deixe como o GPS mediu.'}</p><div class="dois"><button data-a="cancelar">Cancelar</button><button class="forte" data-a="aqui" ${lugar ? '' : 'disabled'}>Salvar aqui</button></div>`
      : `<div class="linha"><h2>${esc(p.num)}${p.poste ? `, ${esc(p.poste)}` : ''}</h2><button data-a="fechar" class="xis" aria-label="Fechar">✕</button></div>
        <p>${v ? `Vem do <b>${esc(v.de.num)}</b>, ${metros}` : 'Não vem de nenhum poste'}${p.ajuste ? `. Mudado no mapa, a ${m.toFixed(0)} m ${p.conf ? 'do lugar do projeto' : 'do GPS'}` : ''}${p.projeto && !p.conf ? `. Medido a ${andou({ ...p, ajuste: p.projeto }, lev.fuso).toFixed(0)} m do lugar do projeto` : ''}</p>
        ${juntos ? `<p class="dica">No mesmo lugar: ${juntos}. Toque de novo no poste para passar para o outro.</p>` : ''}
        ${p.conf === 'nao' ? `<p class="dica medio">Veio do projeto. Está no lugar certo?</p><div class="dois"><button class="forte" data-a="conferi">Está certo aqui</button><a class="botao" href="#/m/${id}/${p.id}">Medir no local</a></div>` : ''}
        ${v && p.deOk === false ? `<button class="forte larga" data-a="confirma">Vem do ${esc(v.de.num)}, certo</button>` : ''}
        <div class="dois">${ps.length > 1 ? '<button data-a="ligar">Trocar ligação</button>' : ''}${mapa.arrastar ? '<button data-a="mover">Mudar de lugar</button>' : ''}<a class="botao" href="#/p/${p.id}">Abrir ficha</a>${p.ajuste ? `<button data-a="gps">${p.conf ? 'Voltar ao projeto' : 'Voltar ao GPS'}</button>` : `<a class="botao" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${p.lat.toFixed(7)},${p.lon.toFixed(7)}">Google Maps</a>`}</div>`
    mapa.mostrar(p, Math.max(0, quadro.getBoundingClientRect().bottom - cartao.getBoundingClientRect().top))
  }
  const deOnde = (p) => (p.conf ? 'do lugar do projeto' : 'da medida do GPS')
  function pintar() {
    mapa.dados(ps, sel); mostrarTracos(); pintarCartao()
    mapa.desenho?.(!!risco || (!!sel && noMesmoLugar(ps, achar(sel)).length > 1))
    const d = $('[data-a=desfazer]'); d.hidden = !ultimo || !!risco; if (ultimo) d.textContent = `Desfazer: ${ultimo.nome}`
    $('#coords').innerHTML = ps.map((p) => `<li><a href="#/p/${p.id}"><span class="linha"><b>${esc(p.num)}</b>${selo(p)}</span>${EN(utmDe(p, lev.fuso))}</a></li>`).join('')
  }
  const sair = () => { modo = ''; lugar = risco = antesT = null; vx = -1; mapa.soltar() }
  const ver3d = (l) => { const b = $('[data-a="3d"]'); b.setAttribute('aria-pressed', l); b.textContent = l ? 'De cima' : '3D'; mapa.tresD(l) }
  async function mudar(novo, campos, nome) {
    const antes = achar(novo.id), trena = antes.vao && !novo.vao; novo = { ...novo, mexido: Date.now() }
    await gravar('pontos', novo); if (!vale()) return
    ultimo = { id: novo.id, nome, campos: Object.fromEntries(campos.map((k) => [k, antes[k]])) }
    ps = ps.map((p) => (p.id === novo.id ? novo : p)); sair(); pintar()
    if (trena) avisar('A medida da trena era do outro vão e foi apagada. Meça de novo.')
  }
  tela.onclick = async (e) => {
    const g = e.target.closest('[data-p]'); if (g) return tocou(g.dataset.p)
    const b = e.target.closest('button'); if (!b) return
    if (b.dataset.ir) return ir(b.dataset.ir, true)
    if (b.dataset.z) return mapa.zoom(Number(b.dataset.z))
    const a = b.dataset.a, p = achar(sel)
    if (a === 'tudo') mapa.verTudo()
    if (a === '3d') { if (risco) return avisar('Termine o desenho antes de ver em 3D.'); ver3d(b.getAttribute('aria-pressed') !== 'true') }
    if (['nova', 'aquiT', 'tirar', 'cancelaT', 'concluiT', 'salvaT', 'mexerT', 'tiraV', 'apagaT'].includes(a)) return cliqueTraco(a, b)
    if (a === 'eu') {
      let foi = false; ligarGps(); if (!gps.ultima && !gps.erro) avisar('Buscando o GPS...')
      gps.ouvir = () => { if (!vale()) return; if (gps.erro) return avisar(gps.erro); mapa.euAqui(gps.ultima, !foi); if (!foi) avisar(`Você é a bolinha azul (±${Math.ceil(gps.ultima.acc)} m).`); foi = true }
      if (gps.ultima || gps.erro) gps.ouvir()
    }
    if (a === 'desfazer' && ultimo.tracos) { const u = ultimo; ultimo = null; await gravarTracos(u.tracos); if (!vale()) return; if (!tracos.some((t) => t.id === selT)) selT = null; pintar(); return avisar('Desfeito.') }
    if (a === 'desfazer') { const u = ultimo, x = achar(u.id); ultimo = null; const novo = { ...x, ...u.campos, mexido: Date.now() }; await gravar('pontos', novo); if (!vale()) return; ps = ps.map((y) => (y.id === x.id ? novo : y)); sair(); pintar(); return avisar('Desfeito.') }
    if (a === 'fechar') { sel = selT = null; return pintar() }
    if (!p) return
    if (a === 'conferi') await mudar({ ...p, conf: 'aqui' }, ['conf'], `Conferência do ${p.num}`)
    if (a === 'cancelar') { sair(); pintar() }
    if (a === 'ligar') { modo = 'ligar'; pintarCartao() }
    if (a === 'mover') {
      modo = 'mover'; pintarCartao()
      mapa.arrastar(p, (l) => { if (!vale() || modo !== 'mover') return; lugar = l; const n = mudarLugar(p, l); mapa.dados(ps.map((x) => (x.id === p.id ? n : x)), sel); $('#andou').textContent = `A ${andou(n, lev.fuso).toFixed(0)} m ${deOnde(p)}.`; $('[data-a=aqui]').disabled = false })
    }
    if (a === 'aqui' && lugar) await mudar(mudarLugar(p, lugar), ['lat', 'lon', 'ajuste'], `Lugar do ${p.num}`)
    if (a === 'gps') await mudar(voltarGps(p), ['lat', 'lon', 'ajuste'], `Volta do ${p.num} ao ${p.conf ? 'projeto' : 'GPS'}`)
    if (a === 'confirma') await mudar(ligar(p, p.de), ['de', 'deOk', 'vao'], `Confirmação do ${p.num}`)
    if (a === 'solto') await mudar(ligar(p, ''), ['de', 'deOk', 'vao'], `Ligação do ${p.num}`)
  }
  pintar()
}
function svgCroqui(lev, ps, larg, alt, z, marcado, limpo) {
  const U = new Map(ps.map((p) => [p.id, utmDe(p, lev.fuso)])), u = [...U.values()]
  const e0 = Math.min(...u.map((a) => a.e)), e1 = Math.max(...u.map((a) => a.e)), n0 = Math.min(...u.map((a) => a.n)), n1 = Math.max(...u.map((a) => a.n))
  const W = larg * z, H = alt * z, me = limpo ? 40 : 26, md = limpo ? 40 : 118, mv = limpo ? 48 : 62
  const k = Math.min((W - me - md) / Math.max(e1 - e0, 20), (H - 2 * mv) / Math.max(n1 - n0, 20))
  const sx = (W - me - md - (e1 - e0) * k) / 2, sy = (H - 2 * mv - (n1 - n0) * k) / 2, X = (a) => me + sx + (a.e - e0) * k, Y = (a) => H - mv - sy - (a.n - n0) * k
  const passo = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((m) => m * k > 50) ?? 10000
  const empe = (v) => limpo && Math.abs(v.a.e - v.b.e) < Math.abs(v.a.n - v.b.n) // vão em pé: metragem ao lado
  const halo = 'paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round"'
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui,Roboto,sans-serif" fill="#17181a" role="img" aria-label="Croqui com ${ps.length} postes">
    ${vaos(ps, lev.fuso).map((v) => `<line x1="${X(v.a)}" y1="${Y(v.a)}" x2="${X(v.b)}" y2="${Y(v.b)}" stroke="${redeDoVao(v).mt ? '#d23b2f' : '#3f8f2a'}" stroke-width="2.5"${v.ate.deOk === false ? ' stroke-dasharray="7 6"' : ''}/><text x="${(X(v.a) + X(v.b)) / 2 + (empe(v) ? 9 : 0)}" y="${(Y(v.a) + Y(v.b)) / 2 + (empe(v) ? 4 : limpo ? 18 : -5)}" font-size="13" text-anchor="${empe(v) ? 'start' : 'middle'}" ${halo}>${v.trena ? `${String(v.trena).replace('.', ',')} m` : `~${v.gps.toFixed(0)} m`}</text>`).join('')}
    ${ps.map((p) => { const a = U.get(p.id), x = X(a), y = Y(a), i = noMesmoLugar(ps, p).indexOf(p); return `<g data-p="${p.id}"><circle cx="${x}" cy="${y}" r="24" fill="${p.id === marcado ? '#f6d9c2' : 'transparent'}"/><rect x="${x - 7}" y="${y - 5}" width="14" height="10" fill="${p.situacao === 'novo' ? '#fff' : '#17181a'}" stroke="#17181a" stroke-width="2"/>
      <text x="${limpo ? x : x + 13}" y="${(limpo ? y - 12 : y - 9) - 17 * i}" text-anchor="${limpo ? 'middle' : 'start'}" font-size="16" font-weight="800" ${halo}>${esc(p.num)}</text>${limpo || i ? '' : `<text x="${x + 13}" y="${y + 19}" font-size="12" ${halo}>E ${Math.round(a.e)}</text><text x="${x + 13}" y="${y + 33}" font-size="12" ${halo}>N ${Math.round(a.n)}</text>`}</g>` }).join('')}
    <path d="M${W - 24} 38V14m-6 9 6-10 6 10" fill="none" stroke="#17181a" stroke-width="2"/><text x="${W - 24}" y="54" font-size="14" font-weight="700" text-anchor="middle">N</text>
    <path d="M14 ${H - 16}v5h${passo * k}v-5" fill="none" stroke="#17181a" stroke-width="2"/><text x="${18 + passo * k}" y="${H - 10}" font-size="12">${passo} m</text></svg>`
}

// ---------- Medir ----------
const META = 30
async function telaMedir(vale, id, refazer) {
  const lev = await ler('lev', id); if (!vale()) return
  if (!lev) return ir('#/', true)
  const ps = await pontosDe(id); if (!vale()) return
  const antigo = refazer && ps.find((p) => p.id === refazer)
  const usados = ps.map((p) => Number(/^P(\d+)/i.exec(p.num)?.[1] ?? 0))
  const num = antigo ? antigo.num : `P${Math.max(0, ...usados) + 1}`
  cab(`Medindo ${num}`, antigo ? `#/p/${refazer}` : `#/l/${id}`, true)
  tela.innerHTML = `<p>Encoste no poste e fique parado, com o celular na altura do peito e a tela para cima.</p>
    <div class="medidor"><div class="erro" id="erro">...</div><p id="fala" class="dica" aria-live="polite">Buscando o GPS</p>
    <div class="coord" id="coord"></div><progress id="barra" max="${META}" value="0" aria-label="Leituras"></progress><p class="dica" id="conta"></p></div>
    <button id="zerar" class="larga">Recomeçar a medição</button>
    <details id="longe"><summary>Não consigo encostar no poste</summary>
      <p class="dica">Meça de onde você está. Deite o celular com o topo apontado para o poste e toque em Ler a bússola.</p>
      <div class="dois"><div><label for="dist">Distância até o poste (m)</label><input id="dist" inputmode="decimal" maxlength="5" autocomplete="off"></div><div><label for="rumo">Rumo (graus do norte)</label><input id="rumo" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="0 a 359"></div></div>
      <button type="button" id="bussola" class="larga" style="margin-top:10px">Ler a bússola</button><p class="dica" id="falalonge" style="margin-top:8px">Fique longe do carro e de ferro: eles desviam a bússola. Confira o ponto no mapa depois.</p></details>
    <div class="rodape"><button class="forte" id="salvar" disabled>Aguarde...</button></div>`
  let comecou, avisou, salvando = false
  const comecar = () => { gps.inicio = comecou = Date.now(); gps.leituras = []; avisou = false; pintar() }
  const pintar = () => {
    if (!vale() || !gps.leituras) return
    const m = mediaGps(gps.leituras), seg = (Date.now() - comecou) / 1000, q = gps.leituras.length
    const pode = q >= 10 || (q >= 3 && seg >= 15), pronto = q >= META || (pode && seg >= 45)
    $('#barra').value = pronto ? META : q
    $('#conta').textContent = m ? `${q} leituras, ${m.usadas} aproveitadas` : ''
    $('#salvar').disabled = !pode || salvando
    $('#salvar').textContent = !pode ? 'Aguarde...' : pronto ? `Salvar ${num}` : `Salvar ${num} já (melhor esperar)`
    const fala = $('#fala'); let t
    if (gps.erro) { t = gps.erro; fala.className = 'dica ruim' }
    else if (!m) { t = 'Buscando o GPS'; fala.className = 'dica' }
    else {
      const nv = nivel(m.acc); fala.className = `dica ${nv}`
      $('#erro').textContent = `±${Math.ceil(m.acc)} m`; $('#erro').className = `erro ${nv}`
      const u = latLonParaUtm(m.lat, m.lon, lev.fuso ?? fusoDe(m.lon)); $('#coord').innerHTML = `<span>E ${Math.round(u.e)}</span><span>N ${Math.round(u.n)}</span>`
      t = m.acc > 100 ? 'Localização aproximada. Nas permissões do app, ligue a localização Exata.' : pronto ? (nv === 'bom' ? 'Pronto, sinal bom. Pode salvar.' : 'Sinal fraco. Se puder, afaste-se de árvore e parede e recomece.') : nv === 'bom' ? 'Sinal bom. Continue parado.' : nv === 'medio' ? 'Sinal médio. Espere mais um pouco.' : 'Sinal ruim. Procure céu aberto.'
    }
    if (fala.textContent !== t) fala.textContent = t
    if (pronto && !avisou) { avisou = true; navigator.vibrate?.(250) }
  }
  // null = medindo no próprio poste; texto = falta algo; objeto = distância e rumo
  const longe = () => {
    const a = $('#dist').value.trim(), b = $('#rumo').value.trim(); if (!$('#longe').open || (!a && !b)) return null
    const dist = Number(a.replace(',', '.')), rumo = Number(b)
    return !a || !(dist > 0) ? 'Ponha a distância até o poste.' : dist > 50 ? 'Chegue mais perto: no máximo 50 m.' : !b || !(rumo >= 0 && rumo < 360) ? 'Ponha o rumo (0 a 359) ou leia a bússola.' : { dist, rumo }
  }
  $('#bussola').onclick = async (e) => {
    const b = e.target, l = gps.ultima, d = l && declinacao(l.lat, l.lon), fl = $('#falalonge')
    if (!l) return (fl.textContent = 'Espere o GPS aparecer primeiro.')
    if (d === null) return (fl.textContent = 'A correção da bússola só vale no Ceará. Aqui, digite o rumo verdadeiro.')
    b.disabled = true; b.textContent = 'Lendo, não mexa...'
    const r = await lerBussola(); if (!vale()) return
    b.disabled = false; b.textContent = 'Ler a bússola de novo'
    if (r.erro) fl.textContent = r.erro
    else { $('#rumo').value = Math.round((r.rumo + d + 360) % 360) % 360; fl.textContent = `Rumo lido, já corrigido para o norte do mapa (${Math.abs(d).toFixed(0)} graus). Confira o ponto no mapa depois.` }
  }
  gps.ouvir = pintar; acender(); comecar()
  const rel = setInterval(() => (vale() ? pintar() : clearInterval(rel)), 1000)
  $('#zerar').onclick = () => { ligarGps(); $('#erro').textContent = '...'; $('#erro').className = 'erro'; $('#coord').textContent = ''; comecar() }
  $('#salvar').onclick = async () => {
    const m = mediaGps(gps.leituras), lg = longe(); if (!m || salvando) return
    if (typeof lg === 'string') return avisar(lg)
    salvando = true; $('#salvar').disabled = true
    try {
      if (!lev.fuso) { lev.fuso = fusoDe(m.lon); await mudarLev(id, { fuso: lev.fuso }) }
      const agora = Date.now(), pos = { lat: m.lat, lon: m.lon, acc: m.acc, leituras: m.usadas, medido: agora, mexido: agora, desvio: undefined, ajuste: undefined, conf: undefined }
      // 10 graus de erro na bússola dão uns 18% da distância
      if (lg) Object.assign(pos, deslocar(m.lat, m.lon, lg.dist, lg.rumo), { acc: Math.hypot(m.acc, lg.dist * 0.18), desvio: { ...lg, lat: m.lat, lon: m.lon } })
      const sug = antigo ? '' : sugerirOrigem(ps, pos, lev.fuso)[0]?.p.id ?? ''
      const p = antigo ? { ...antigo, ...pos } : { id: crypto.randomUUID(), lev: id, num, criado: Date.now(), situacao: 'existente', de: sug, ...(sug && { deOk: false }), mt: [], bt: [], ...pos }
      await gravar('pontos', p); ir(sug ? `#/v/${id}/${p.id}` : `#/p/${p.id}`, true)
    } finally { salvando = false }
  }
}

// ---------- Ficha ----------
const POSTES = ['150/8', '300/8', '150/9', '300/9', '600/9', '300/10,5', '600/10,5', '300/11', '600/11', '300/12', '600/12', '1000/12']
const CABO_BT = ['AM025M', 'AM035M', 'AM035T', 'AM050T', 'AM070T', 'AM095T', '2AN004', '3AN004', '4AN004', '5AN004'], CABO_MT = ['P3AN004', 'P3AN010', 'P3AN266', 'P2AN004', 'P1AZ007']
const KVA = { mono: ['5', '10', '15', '25'], tri: ['15', '30', '45', '75', '112,5', '150', '225', '300'] }
const radios = (nome, v, ops) => `<div class="opcoes">${ops.map(([k, t]) => `<label><input type="radio" name="${nome}" value="${k}" ${v === k ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`
const campo = (rot, dentro) => `<fieldset><legend>${rot}</legend>${dentro}</fieldset>`
const marca = (nome, v, t) => `<label><input type="checkbox" name="${nome}" ${v ? 'checked' : ''}><span>${t}</span></label>`
const qtd = (nome, v, t) => `<div><label for="${nome}">${t}</label><input id="${nome}" name="${nome}" type="number" inputmode="numeric" min="0" max="99" value="${esc(v)}" placeholder="0"></div>`
const opt = (ops, v) => ops.map(([k, t]) => `<option value="${esc(k)}" ${k === (v ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')

const SITS = [['', 'Igual ao poste'], ['existente', 'Existente'], ['novo', 'Novo'], ['realocar', 'Realocar'], ['retirar', 'Retirar']]
const sitItem = (k, p, t) => `<div id="cx-sit-${k}"><label for="sit_${k}">${t}</label><select id="sit_${k}" name="sit_${k}">${opt(SITS, p.sit?.[k])}</select></div>`
const nomeItem = (s) => { const i = lerItem(s); return i.sit ? `${PREFIXO[i.sit]}${i.cod}${i.sit === 'existente' ? ' existente' : ''}` : i.cod }

async function telaFicha(vale, id) {
  const p = await ler('pontos', id); if (!vale()) return
  if (!p) return ir('#/', true)
  const lev = await ler('lev', p.lev), ps = await pontosDe(p.lev); if (!vale()) return
  const outros = ps.filter((x) => x.id !== id), ant = outros.filter((x) => x.criado < p.criado).at(-1), perto = sugerirOrigem(outros, p, lev.fuso).sort((a, b) => a.m - b.m).filter((x) => !fechaCirculo(ps, id, x.p.id) || x.p.id === p.de)
  const kvas = () => opt([['', 'Escolha'], ...(KVA[p.trafoTipo] ?? []).map((k) => [k, `${k} kVA`])], p.kva)
  cab(`Poste ${p.num}`, `#/l/${p.lev}`)
  tela.innerHTML = `<div class="linha">${EN(utmDe(p, lev.fuso))}${selo(p)}</div>
    ${p.desvio ? `<p class="dica">Marcado de longe: ${String(p.desvio.dist).replace('.', ',')} m, rumo ${p.desvio.rumo} graus.</p>` : ''}
    ${p.conf === 'nao' ? '<p class="dica medio" style="margin-top:8px">Veio do projeto e falta conferir no local.</p><button id="conferi" class="forte larga" style="margin-top:8px">Está certo aqui</button>' : ''}
    <div class="dois" style="margin-top:10px"><a class="botao" href="#/m/${p.lev}/${id}">${p.conf ? 'Medir no local' : 'Medir de novo'}</a><a class="botao" href="#/c/${p.lev}/${id}">Ver no mapa</a></div>
    ${ant ? `<button id="copiar" class="larga" style="margin-top:10px">Copiar ficha do ${esc(ant.num)}</button>` : ''}
    <form id="f" autocomplete="off">
    <label for="num">Número</label><input id="num" name="num" value="${esc(p.num)}" maxlength="6">
    ${campo('Situação do poste', radios('situacao', p.situacao, [['existente', 'Existente'], ['novo', 'Novo'], ['realocar', 'Realocar'], ['retirar', 'Retirar']]))}
    <label for="poste">Tipo do poste (esforço/altura)</label><input id="poste" name="poste" list="postes" value="${esc(p.poste)}" placeholder="Ex.: 600/12" maxlength="10"><datalist id="postes">${POSTES.map((x) => `<option value="${x}">`).join('')}</datalist>
    <div class="opcoes" style="margin-top:8px">${['150/8', '300/9', '300/10,5', '600/10,5', '300/12', '600/12'].map((x) => `<button type="button" data-poste="${x}">${x}</button>`).join('')}</div>
    ${campo('Material', radios('material', p.material, [['concreto DT', 'Concreto DT'], ['concreto circular', 'Concreto circular'], ['de fibra', 'Fibra'], ['de madeira', 'Madeira'], ['metálico', 'Metálico']]))}
    ${campo('Rede no poste', radios('rede', p.rede, [['BT', 'Só BT'], ['MT', 'Só MT'], ['MT+BT', 'MT e BT']]))}
    <section class="caixa" id="cx-mt"><h2>Estrutura de MT</h2>
      ${campo('O que eu tocar abaixo é', radios('_sitmt', '', SITS))}
      ${campo('Cruzeta', radios('_cruz', 'N', [['N', 'N normal'], ['M', 'M meio-beco'], ['B', 'B beco'], ['U', 'U monofásica'], ['D', 'D duplo']]))}
      <div id="bif">${campo('Fases', radios('_fase', '', [['', 'Trifásica'], ['B', 'Bifásica']]))}</div>
      ${campo('Tipo (toque para adicionar)', `<div class="opcoes">${['1', '2', '3', '3.1', '3.3', '4'].map((t) => `<button type="button" data-mt="${t}"></button>`).join('')}</div>`)}
      <label for="mtx">Outra estrutura de MT</label><div style="display:flex;gap:8px"><input id="mtx" maxlength="20"><button type="button" data-mtx>Pôr</button></div>
      <div class="escolhidas" id="esc-mt"></div>
      <div class="tres">${qtd('cf', p.cf, 'Ch. fusível')}${qtd('cs', p.cs, 'Ch. seccion.')}${qtd('pr', p.pr, 'Para-raios')}</div>${sitItem('chaves', p, 'Chaves e para-raios são')}</section>
    <section class="caixa" id="cx-bt"><h2>Estrutura de BT</h2>
      ${campo('O que eu tocar abaixo é', radios('_sitbt', '', SITS))}
      ${campo('Toque para adicionar', `<div class="opcoes">${['S1N', 'S1A', 'S1B', 'S1C', 'S2N', 'S2A', 'S2B', 'S2C', 'S4N', 'S5A', 'S5B', 'S5C'].map((t) => `<button type="button" data-bt="${t}">${t}</button>`).join('')}</div>`)}
      <label for="btx">Outra estrutura de BT</label><div style="display:flex;gap:8px"><input id="btx" maxlength="20"><button type="button" data-btx>Pôr</button></div>
      <div class="escolhidas" id="esc-bt"></div></section>
    ${campo('Tem trafo?', radios('trafo', p.trafo, [['nao', 'Não'], ['sim', 'Sim']]))}
    <section class="caixa" id="cx-tr">${campo('Trafo', radios('trafoTipo', p.trafoTipo, [['mono', 'Monofásico'], ['tri', 'Trifásico']]))}
      <div class="dois"><div><label for="kva">Potência</label><select id="kva" name="kva">${kvas()}</select></div><div><label for="csi">CSI</label><input id="csi" name="csi" value="${esc(p.csi)}" maxlength="12" autocapitalize="characters"></div></div>${sitItem('trafo', p, 'O trafo é')}</section>
    ${campo('Também tem', `<div class="opcoes">${marca('ip', p.ip, 'IP (iluminação pública)')}${marca('ater', p.ater, 'Aterramento')}${marca('estai', p.estai, 'Estai')}</div>`)}
    <div class="dois">${sitItem('ater', p, 'O aterramento é')}${sitItem('estai', p, 'O estai é')}</div>
    ${campo('Quantos ramais de ligação?', `<div class="dois">${qtd('ramal_mono', p.ramal_mono, 'Monofásicos')}${qtd('ramal_tri', p.ramal_tri, 'Trifásicos')}</div>`)}
    <div class="dois"><div><label for="de">Rede vem do</label><select id="de" name="de">${opt([['', 'Nenhum'], ...perto.map((x) => [x.p.id, `${x.p.num} (${x.m.toFixed(0)} m)`])], p.de)}</select></div>
    <div><label for="vao">Vão na trena (m)</label><input id="vao" name="vao" inputmode="decimal" value="${esc(p.vao)}" maxlength="7"></div></div>
    ${outros.length ? `<a class="botao larga" style="margin-top:10px" href="#/v/${p.lev}/${id}">Escolher de onde vem no desenho</a>` : ''}
    <p class="dica medio" id="sug" style="margin-top:8px">O poste de onde vem é sugestão do app. Escolha na lista ou confirme no desenho.</p>
    <div class="dois"><div id="cx-cmt"><label for="caboMT">Cabo de MT</label><input id="caboMT" name="caboMT" list="lmt" value="${esc(p.caboMT)}" maxlength="14" placeholder="P3AN004" autocapitalize="characters"></div><div id="cx-cbt"><label for="caboBT">Cabo de BT</label><input id="caboBT" name="caboBT" list="lbt" value="${esc(p.caboBT)}" maxlength="14" placeholder="AM035T" autocapitalize="characters"></div></div>
    <datalist id="lmt">${CABO_MT.map((x) => `<option value="${x}">`).join('')}</datalist><datalist id="lbt">${CABO_BT.map((x) => `<option value="${x}">`).join('')}</datalist>
    <p class="dica" id="confere" style="margin-top:8px"></p>
    <label for="obs">Observação</label><textarea id="obs" name="obs" rows="3" maxlength="200">${esc(p.obs)}</textarea>
    </form>
    ${htmlFotos(['Geral', 'Estrutura', 'Trafo', 'Placa', 'Aterramento', 'Outra'])}
    <p class="dica" style="margin-top:10px">Foto de casa, padrão de entrada ou rua: use a aba Fotos do levantamento.</p>
    <div class="acoes"><button class="perigo" id="del">Apagar este poste</button></div>
    <div class="rodape"><a class="botao cheio" href="#/l/${p.lev}">Concluir</a></div>`
  const f = $('#f')
  const arrumar = () => {
    $('#cx-mt').hidden = !temMT(p); $('#cx-bt').hidden = !temBT(p); $('#cx-cmt').hidden = !temMT(p); $('#cx-cbt').hidden = !temBT(p); $('#cx-tr').hidden = p.trafo !== 'sim'; $('#cx-sit-ater').hidden = !p.ater; $('#cx-sit-estai').hidden = !p.estai; $('#cx-sit-chaves').hidden = !['cf', 'cs', 'pr'].some((k) => Number(p[k]) > 0)
    $('#sug').hidden = !(p.de && p.deOk === false)
    const c = f._cruz.value; $('#bif').hidden = !'NMB'.includes(c)
    tela.querySelectorAll('[data-mt]').forEach((b) => (b.textContent = c + ('NMB'.includes(c) ? f._fase.value : '') + b.dataset.mt))
    for (const k of ['mt', 'bt']) $(`#esc-${k}`).innerHTML = p[k].map((s, i) => `<button type="button" data-tira="${k}" data-i="${i}" aria-label="Tirar ${esc(nomeItem(s))}">${esc(nomeItem(s))} ✕</button>`).join('')
    const v = vaos([...outros, p], lev.fuso).find((x) => x.ate.id === id), d = $('#confere')
    d.className = 'dica'; d.textContent = !v ? '' : `Pelo GPS dá ${v.gps.toFixed(0)} m do ${v.de.num}.`
    if (v?.trena && Math.abs(v.trena - v.gps) > 6) { d.className = 'dica ruim'; d.textContent += ` Diferença de ${Math.abs(v.trena - v.gps).toFixed(0)} m para a trena: confira o vão ou meça o poste de novo.` }
  }
  const guardar = () => { p.mexido = Date.now(); return gravar('pontos', p) }
  // salva a cada letra: se o celular desligar, nada se perde
  f.oninput = (e) => {
    const { name, type, checked, value } = e.target
    if (name && !name.startsWith('_')) {
      if (name === 'num') { const n = value.trim().toUpperCase(); if (!n) return; p.num = n; $('h1', topo).textContent = `Poste ${n}` }
      else if (name.startsWith('sit_')) p.sit = { ...p.sit, [name.slice(4)]: value }
      else if (name === 'de') { if (p.vao && value !== (p.de ?? '')) avisar('A medida da trena era do outro vão e foi apagada. Meça de novo.'); Object.assign(p, ligar(p, value)); $('#vao').value = p.vao }
      else p[name] = type === 'checkbox' ? checked : value
      if (name === 'trafoTipo') { if (!KVA[value].includes(p.kva)) p.kva = ''; $('#kva').innerHTML = kvas() }
      guardar()
    }
    arrumar()
  }
  f.onsubmit = (e) => e.preventDefault()
  $('#num').onchange = (e) => { e.target.value = p.num; if (outros.some((x) => x.num === p.num)) avisar(`Já existe outro ${p.num}. Troque o número.`) }
  const por = (k, t) => { t = t.trim().toUpperCase().replace(/\s+/g, ''); if (t) { const st = f[`_sit${k}`].value; p[k].push(st ? `${st}:${t}` : t); guardar(); arrumar() } }
  f.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return
    const d = b.dataset
    if (d.poste) { p.poste = $('#poste').value = d.poste; guardar() }
    if (d.mt) por('mt', b.textContent)
    if (d.bt) por('bt', d.bt)
    if ('mtx' in d) { por('mt', $('#mtx').value); $('#mtx').value = '' }
    if ('btx' in d) { por('bt', $('#btx').value); $('#btx').value = '' }
    if (d.tira) { p[d.tira].splice(Number(d.i), 1); guardar(); arrumar() }
  }
  if (p.conf === 'nao') $('#conferi').onclick = async () => { p.conf = 'aqui'; await guardar(); await telaFicha(vale, id); avisar(`${p.num} conferido.`) }
  if (ant) $('#copiar').onclick = async () => {
    for (const k of ['situacao', 'poste', 'material', 'rede', 'caboMT', 'caboBT']) p[k] = ant[k]
    p.mt = [...ant.mt]; p.bt = [...ant.bt]
    await guardar(); await telaFicha(vale, id); avisar('Copiado: poste, material, rede, estruturas e cabos. Confira cada um.')
  }
  const verFotos = ligarFotos(vale, lev, id, p)
  $('#del').onclick = async () => {
    if (!confirm(`Apagar o poste ${p.num} e as fotos dele? Não dá para desfazer.`)) return
    for (const x of outros.filter((x) => x.de === id)) await gravar('pontos', { ...x, de: p.de ?? '', deOk: false, vao: '', mexido: Date.now() })
    await apagarPonto(id); await mudarLev(p.lev, { mexido: Date.now() }); ir(`#/l/${p.lev}`, true)
  }
  arrumar(); await verFotos()
}
// ---------- Fotos ----------
const htmlFotos = (tipos) => `${campo('Fotos', `<div id="tipos">${radios('_foto', tipos[0], tipos.map((t) => [t, t]))}</div>`)}
    <input type="file" id="foto" accept="image/*" capture="environment" hidden><button type="button" id="tirar" class="larga" style="margin-top:10px">Tirar foto</button><div class="fotos" id="fotos"></div>`
// p = poste dono das fotos; sem p, são fotos da obra e cada uma guarda a posição do celular
function ligarFotos(vale, lev, dono, p) {
  let urls = [], fs = []
  const ver = async () => {
    const l = (await todos('fotos', 'ponto', dono)).sort((a, b) => (a.quando ?? 0) - (b.quando ?? 0)); if (!vale()) return
    fs = l; urls.forEach(URL.revokeObjectURL); urls = fs.map((x) => URL.createObjectURL(x.blob))
    $('#fotos').innerHTML = fs.map((x, i) => `<figure><button type="button" class="ver" data-ver="${i}" aria-label="Ver foto ${i + 1}${x.tipo ? `, ${esc(x.tipo)}` : ''}"><img src="${urls[i]}" alt=""></button><figcaption>${esc(x.tipo || 'Foto')}</figcaption></figure>`).join('')
  }
  const mexeu = () => mudarLev(lev.id, { mexido: Date.now() })
  $('#fotos').onclick = async (e) => {
    const b = e.target.closest('[data-ver]'); if (!b) return
    const f = fs[b.dataset.ver], blob = await comTarja(f, lev, p); if (!vale()) return
    const u = URL.createObjectURL(blob), arq = new File([blob], `${(p?.num ?? 'obra').replace(/[^\w-]/g, '_')}_${f.id.slice(0, 4)}.jpg`, { type: 'image/jpeg' }), manda = navigator.canShare?.({ files: [arq] })
    const v = await janela(`<img class="grande" src="${u}" alt="Foto com a tarja"><div class="acoes" style="margin-top:14px"><button data-v="manda" class="forte">${manda ? 'Enviar esta foto' : 'Baixar esta foto'}</button><button data-v="">Fechar</button><button data-v="apaga" class="perigo">Apagar foto</button></div>`)
    URL.revokeObjectURL(u)
    if (v === 'manda') { if (manda) try { await navigator.share({ files: [arq] }) } catch (x) { if (x.name !== 'AbortError') baixar([blob], arq.name, 'image/jpeg') } else baixar([blob], arq.name, 'image/jpeg') }
    if (v === 'apaga' && confirm('Apagar esta foto?')) { await apagar('fotos', f.id); await mexeu(); if (vale()) await ver() }
  }
  $('#tirar').onclick = () => $('#foto').click()
  $('#foto').onchange = async (e) => {
    const a = e.target.files[0], quando = Date.now(), tipo = $('input[name=_foto]:checked')?.value ?? ''; if (!a) return
    const b = $('#tirar'); b.disabled = true; b.textContent = 'Guardando...'
    try {
      const f = { id: crypto.randomUUID(), ponto: dono, tipo, quando, blob: await reduzir(a) }
      await gravar('fotos', f) // guarda primeiro; a posição entra depois
      if (!p) { b.textContent = 'Pegando a posição...'; const pos = await posicaoAgora(); if (pos) await gravar('fotos', { ...f, pos }); else avisar('Foto guardada sem coordenada: o GPS não respondeu.') }
      await mexeu(); if (vale()) await ver()
    } catch { avisar('Não deu para guardar a foto. Tente de novo.') }
    if (vale()) { b.disabled = false; b.textContent = 'Tirar foto'; e.target.value = '' }
  }
  return ver
}
async function telaFotos(vale, id) {
  const lev = await ler('lev', id); if (!vale()) return
  if (!lev) return ir('#/', true)
  cab(lev.nome, '#/', true)
  tela.innerHTML = `${abas(id, 'f')}<p style="margin-top:16px">Fotos da obra que não são de um poste. A data, a coordenada de onde você está, o município e a OS saem escritos na foto.</p>
    ${htmlFotos(['Padrão de entrada', 'Fachada', 'Rua', 'Interferência', 'Outra'])}`
  tela.onclick = (e) => { const b = e.target.closest('[data-ir]'); if (b) ir(b.dataset.ir, true) }
  await ligarFotos(vale, lev, DA_OBRA(id))()
}
// a tarja é escrita na hora de ver ou enviar: se mudar o número do poste ou a OS, ela sai certa
async function comTarja(f, lev, p) {
  if (f.carimbada) return f.blob
  try {
    const im = await createImageBitmap(f.blob), c = document.createElement('canvas'), W = (c.width = im.width), H = (c.height = im.height), x = c.getContext('2d')
    x.drawImage(im, 0, 0); im.close()
    const L = textoTarja(lev, f, p), fonte = (i, t) => `${i ? 500 : 700} ${t}px Roboto,"Segoe UI",sans-serif`
    let t = Math.round(Math.min(W, H) * 0.036); const larg = () => Math.max(...L.map((l, i) => { x.font = fonte(i, t); return x.measureText(l).width }))
    while (t > 10 && larg() > W * 0.62) t--
    const m = Math.round(t * 0.6), e = Math.round(t * 1.28), w = Math.ceil(larg()) + 2 * m, h = e * L.length + 2 * m - Math.round(t * 0.2)
    x.fillStyle = '#000'; x.fillRect(W - w, H - h, w, h); x.fillStyle = '#e8792b'; x.fillRect(W - w, H - h, w, Math.max(3, Math.round(t * 0.14)))
    x.textAlign = 'right'; x.textBaseline = 'top'; x.fillStyle = '#fff'
    L.forEach((l, i) => { x.font = fonte(i, t); x.fillText(l, W - m, H - h + m + i * e) })
    return await new Promise((ok, erro) => c.toBlob((b) => (b ? ok(b) : erro(new Error('foto'))), 'image/jpeg', 0.86))
  } catch { return f.blob } // melhor a foto sem tarja do que perder a foto
}
async function reduzir(arq) {
  const im = await createImageBitmap(arq), k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas')
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); im.close()
  return new Promise((ok, erro) => c.toBlob((b) => (b ? ok(b) : erro(new Error('foto'))), 'image/jpeg', 0.82))
}

// ---------- Versão nova ----------
let temNova = false
function mostrarNova() { $('#nova').hidden = !temNova || location.hash.startsWith('#/m/') }
$('#nova').onclick = () => location.reload()
if ('serviceWorker' in navigator) {
  const tinha = Boolean(navigator.serviceWorker.controller)
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinha) { temNova = true; mostrarNova() } })
  navigator.serviceWorker.register('sw.js').then((r) => document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine) r.update().catch(() => {}) }))
    .catch(() => avisar('O modo sem internet não ligou. Abra de novo com internet.'))
}
abrir()
