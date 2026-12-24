import { mediaGps, nivel, utmDe, fusoDe, latLonParaUtm, temMT, temBT, linhasEtiqueta, redeDoVao, vaos, listaTexto, gerarDxf, gerarZip } from './core.js'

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
  gps.leituras = null; gps.ouvir = null; telaAcesa?.release?.(); telaAcesa = null
  tela.onclick = tela.onchange = tela.oninput = null
  const [, r, id, extra] = location.hash.split('/')
  const usaGps = r === 'l' || r === 'm'
  usaGps ? ligarGps() : desligarGps()
  const f = { l: telaLev, m: telaMedir, p: telaFicha, c: telaCroqui }[r] ?? telaInicio
  await f(() => minha === vez, id, extra)
  if (minha === vez) window.scrollTo(0, 0)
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
      return `<li><a href="#/l/${l.id}"><b>${esc(l.nome)}</b><br><span class="dica">${esc(l.municipio)}${l.municipio ? ', ' : ''}${new Date(l.criado).toLocaleDateString('pt-BR')}, ${n} ${n === 1 ? 'poste' : 'postes'}</span></a></li>` }).join('')}</ul>` : ''}
    <p class="dica" style="margin-top:20px">Os dados ficam só neste celular. No fim do dia, toque em Compartilhar ZIP e mande para o escritório.</p>`
  $('#novo').onsubmit = async (e) => {
    e.preventDefault()
    const l = { id: crypto.randomUUID(), nome: $('#nome').value.trim(), municipio: $('#mun').value.trim(), criado: Date.now(), fuso: null }
    if (!l.nome) return
    await gravar('lev', l); navigator.storage?.persist?.(); ir(`#/l/${l.id}`)
  }
}

// ---------- Levantamento: lista ----------
const abas = (id, qual) => `<nav class="abas"><button data-ir="#/l/${id}" class="${qual === 'l' ? 'cheio' : ''}">Lista</button><button data-ir="#/c/${id}" class="${qual === 'c' ? 'cheio' : ''}">Croqui</button></nav>`
const EN = (u) => `<span class="coord"><span>E ${Math.round(u.e)}</span><span>N ${Math.round(u.n)}</span></span>`

async function telaLev(vale, id) {
  const lev = await ler('lev', id); if (!vale()) return
  if (!lev) return ir('#/', true)
  const ps = await pontosDe(id); if (!vale()) return
  cab(lev.nome, '#/', true)
  tela.innerHTML = `${abas(id, 'l')}
    ${ps.length ? `<button data-a="zip" class="larga" style="margin-top:12px">Compartilhar ZIP</button><p class="dica" style="margin-top:12px">UTM SIRGAS 2000, fuso ${lev.fuso}</p><ul class="lista">${ps.map((p) => `
      <li><a href="#/p/${p.id}"><span class="linha"><b>${esc(p.num)}</b><span class="dica ${nivel(p.acc)}">±${Math.ceil(p.acc)} m</span></span>
      ${EN(utmDe(p, lev.fuso))}<span class="dica">${esc(linhasEtiqueta(p, lev.fuso, true).slice(0, -2).join('  ')) || 'Falta preencher'}</span></a></li>`).join('')}</ul>
      <div class="acoes"><button data-a="dxf">Baixar só o DXF</button><button data-a="lista">Enviar lista de coordenadas</button><button data-a="del" class="perigo">Apagar levantamento</button></div>`
    : `<p style="margin:28px 0">Nenhum poste ainda. Fique ao lado do primeiro poste e toque em <b>Marcar poste</b>.</p><button data-a="del" class="perigo">Apagar levantamento</button>`}
    <div class="rodape"><a class="botao forte" href="#/m/${id}">Marcar poste</a></div>`
  const arq = lev.nome.normalize('NFD').replace(/[^\w-]+/g, '_').slice(0, 40)
  tela.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return
    if (b.dataset.ir) return ir(b.dataset.ir, true)
    if (b.dataset.a === 'dxf') baixar([gerarDxf(lev, ps)], `${arq}.dxf`, 'application/dxf')
    if (b.dataset.a === 'zip') {
      b.disabled = true; b.textContent = 'Preparando o ZIP...'
      try {
        const arqs = [{ nome: `${arq}.dxf`, bytes: gerarDxf(lev, ps) }, { nome: 'coordenadas.txt', bytes: new TextEncoder().encode('\ufeff' + listaTexto(lev, ps)) }]
        for (const p of ps) {
          const fs = await todos('fotos', 'ponto', p.id)
          for (const [i, f] of fs.entries()) arqs.push({ nome: `fotos/${p.num.replace(/[^\w-]/g, '_')}_${i + 1}_${f.id.slice(0, 4)}.jpg`, bytes: new Uint8Array(await f.blob.arrayBuffer()) })
        }
        const d = new Date(), dois = (n) => String(n).padStart(2, '0')
        await compartilharZip(gerarZip(arqs), `${arq}_${dois(d.getDate())}-${dois(d.getMonth() + 1)}_${dois(d.getHours())}h${dois(d.getMinutes())}.zip`, lev, ps.length)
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
      await apagar('lev', id); ir('#/', true)
    }
  }
}
// O Chrome só deixa um site mandar alguns tipos de arquivo, e ZIP costuma ficar de fora.
// Tenta mandar direto; se o celular recusar, salva em Downloads e abre o WhatsApp para anexar.
async function compartilharZip(partes, nome, lev, n) {
  const f = new File(partes, nome, { type: 'application/zip' })
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: lev.nome }); return } catch (e) { if (e.name === 'AbortError') return }
  }
  baixar([f], nome, 'application/zip')
  const texto = `Levantamento ${lev.nome}: ${n} ${n === 1 ? 'poste' : 'postes'}. O arquivo ${nome} vai em anexo.`
  const d = document.createElement('dialog')
  d.innerHTML = `<h2>ZIP salvo no celular</h2><ol><li>Toque em <b>Abrir WhatsApp</b> e escolha o contato.</li><li>Na conversa, toque no clipe e em <b>Documento</b>.</li><li>Escolha o primeiro da lista:<br><b style="overflow-wrap:anywhere">${esc(nome)}</b></li></ol>
    <a class="botao forte larga" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(texto)}">Abrir WhatsApp</a><button class="larga" style="margin-top:10px">Fechar</button>`
  document.body.append(d); d.querySelector('button').onclick = () => d.close(); d.onclose = () => d.remove(); d.showModal()
}
function baixar(partes, nome, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(partes, { type })); a.download = nome; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); avisar(`${nome} foi para a pasta Downloads.`)
}
async function apagarPonto(id) { for (const f of await todos('fotos', 'ponto', id)) await apagar('fotos', f.id); await apagar('pontos', id) }

// ---------- Croqui ----------
let zoom = 1
async function telaCroqui(vale, id) {
  const lev = await ler('lev', id); if (!vale()) return
  if (!lev) return ir('#/', true)
  const ps = await pontosDe(id); if (!vale()) return
  cab(lev.nome, '#/')
  if (!ps.length) { tela.innerHTML = `${abas(id, 'c')}<p style="margin-top:28px">O croqui aparece depois do primeiro poste.</p>`; tela.onclick = (e) => e.target.dataset.ir && ir(e.target.dataset.ir, true); return }
  tela.innerHTML = `${abas(id, 'c')}<div class="croqui" id="quadro"></div>
    <div class="tres"><button data-z="0.7" aria-label="Diminuir">−</button><button data-z="0">Ver tudo</button><button data-z="1.45" aria-label="Aumentar">+</button></div>
    <p class="dica" style="margin-top:10px">Norte para cima. Linha vermelha: tem MT. Linha verde: só BT. Toque no poste para abrir a ficha.</p>
    <ul class="lista">${ps.map((p) => `<li><a href="#/p/${p.id}"><b>${esc(p.num)}</b>${EN(utmDe(p, lev.fuso))}</a></li>`).join('')}</ul>`
  zoom = 1
  const quadro = $('#quadro')
  const desenhar = () => { quadro.innerHTML = svgCroqui(lev, ps, quadro.clientWidth, quadro.clientHeight, zoom) }
  desenhar()
  tela.onclick = (e) => {
    const b = e.target.closest('button'); if (b?.dataset.ir) return ir(b.dataset.ir, true)
    if (b?.dataset.z) {
      const f = Number(b.dataset.z), antes = zoom, cx = quadro.scrollLeft + quadro.clientWidth / 2, cy = quadro.scrollTop + quadro.clientHeight / 2
      zoom = f ? Math.min(12, Math.max(1, zoom * f)) : 1; desenhar()
      quadro.scrollLeft = (cx * zoom) / antes - quadro.clientWidth / 2; quadro.scrollTop = (cy * zoom) / antes - quadro.clientHeight / 2
    }
    const g = e.target.closest('[data-p]'); if (g) ir(`#/p/${g.dataset.p}`)
  }
}
function svgCroqui(lev, ps, larg, alt, z) {
  const U = new Map(ps.map((p) => [p.id, utmDe(p, lev.fuso)])), u = [...U.values()]
  const e0 = Math.min(...u.map((a) => a.e)), e1 = Math.max(...u.map((a) => a.e)), n0 = Math.min(...u.map((a) => a.n)), n1 = Math.max(...u.map((a) => a.n))
  const W = larg * z, H = alt * z, me = 26, md = 118, mv = 44
  const k = Math.min((W - me - md) / Math.max(e1 - e0, 20), (H - 2 * mv) / Math.max(n1 - n0, 20))
  const X = (a) => me + (a.e - e0) * k, Y = (a) => H - mv - (a.n - n0) * k
  const passo = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((m) => m * k > 50) ?? 10000
  const halo = 'paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round"'
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui,Roboto,sans-serif" fill="#17181a" role="img" aria-label="Croqui com ${ps.length} postes">
    ${vaos(ps, lev.fuso).map((v) => `<line x1="${X(v.a)}" y1="${Y(v.a)}" x2="${X(v.b)}" y2="${Y(v.b)}" stroke="${redeDoVao(v).mt ? '#d23b2f' : '#3f8f2a'}" stroke-width="2.5"/><text x="${(X(v.a) + X(v.b)) / 2}" y="${(Y(v.a) + Y(v.b)) / 2 - 5}" font-size="13" text-anchor="middle" ${halo}>${v.trena ? `${String(v.trena).replace('.', ',')} m` : `~${v.gps.toFixed(0)} m`}</text>`).join('')}
    ${ps.map((p) => { const a = U.get(p.id), x = X(a), y = Y(a); return `<g data-p="${p.id}"><circle cx="${x}" cy="${y}" r="24" fill="transparent"/><rect x="${x - 7}" y="${y - 5}" width="14" height="10" fill="${p.situacao === 'novo' ? '#fff' : '#17181a'}" stroke="#17181a" stroke-width="2"/>
      <text x="${x + 13}" y="${y - 9}" font-size="16" font-weight="800" ${halo}>${esc(p.num)}</text><text x="${x + 13}" y="${y + 19}" font-size="12" ${halo}>E ${Math.round(a.e)}</text><text x="${x + 13}" y="${y + 33}" font-size="12" ${halo}>N ${Math.round(a.n)}</text></g>` }).join('')}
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
  gps.ouvir = pintar; acender(); comecar()
  const rel = setInterval(() => (vale() ? pintar() : clearInterval(rel)), 1000)
  $('#zerar').onclick = () => { ligarGps(); $('#erro').textContent = '...'; $('#erro').className = 'erro'; $('#coord').textContent = ''; comecar() }
  $('#salvar').onclick = async () => {
    const m = mediaGps(gps.leituras); if (!m || salvando) return
    salvando = true; $('#salvar').disabled = true
    try {
      if (!lev.fuso) { lev.fuso = fusoDe(m.lon); await gravar('lev', lev) }
      const pos = { lat: m.lat, lon: m.lon, acc: m.acc, leituras: m.usadas, medido: Date.now() }
      const p = antigo ? { ...antigo, ...pos } : { id: crypto.randomUUID(), lev: id, num, criado: Date.now(), situacao: 'existente', de: ps.at(-1)?.id ?? '', mt: [], bt: [], ...pos }
      await gravar('pontos', p); ir(`#/p/${p.id}`, true)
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

async function telaFicha(vale, id) {
  const p = await ler('pontos', id); if (!vale()) return
  if (!p) return ir('#/', true)
  const lev = await ler('lev', p.lev), ps = await pontosDe(p.lev); if (!vale()) return
  const outros = ps.filter((x) => x.id !== id), ant = outros.filter((x) => x.criado < p.criado).at(-1)
  const kvas = () => opt([['', 'Escolha'], ...(KVA[p.trafoTipo] ?? []).map((k) => [k, `${k} kVA`])], p.kva)
  cab(`Poste ${p.num}`, `#/l/${p.lev}`)
  tela.innerHTML = `<div class="linha">${EN(utmDe(p, lev.fuso))}<span class="dica ${nivel(p.acc)}">±${Math.ceil(p.acc)} m</span></div>
    <div class="dois" style="margin-top:10px"><a class="botao" href="#/m/${p.lev}/${id}">Medir de novo</a><a class="botao" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${p.lat.toFixed(7)},${p.lon.toFixed(7)}">Ver no mapa</a></div>
    ${ant ? `<button id="copiar" class="larga" style="margin-top:10px">Copiar ficha do ${esc(ant.num)}</button>` : ''}
    <form id="f" autocomplete="off">
    <label for="num">Número</label><input id="num" name="num" value="${esc(p.num)}" maxlength="6">
    ${campo('Situação do poste', radios('situacao', p.situacao, [['existente', 'Existente'], ['novo', 'Novo'], ['realocar', 'Realocar'], ['retirar', 'Retirar']]))}
    <label for="poste">Tipo do poste (esforço/altura)</label><input id="poste" name="poste" list="postes" value="${esc(p.poste)}" placeholder="Ex.: 600/12" maxlength="10"><datalist id="postes">${POSTES.map((x) => `<option value="${x}">`).join('')}</datalist>
    <div class="opcoes" style="margin-top:8px">${['150/8', '300/9', '300/10,5', '600/10,5', '300/12', '600/12'].map((x) => `<button type="button" data-poste="${x}">${x}</button>`).join('')}</div>
    ${campo('Material', radios('material', p.material, [['concreto DT', 'Concreto DT'], ['concreto circular', 'Concreto circular'], ['de fibra', 'Fibra'], ['de madeira', 'Madeira'], ['metálico', 'Metálico']]))}
    ${campo('Rede no poste', radios('rede', p.rede, [['BT', 'Só BT'], ['MT', 'Só MT'], ['MT+BT', 'MT e BT']]))}
    <section class="caixa" id="cx-mt"><h2>Estrutura de MT</h2>
      ${campo('Cruzeta', radios('_cruz', 'N', [['N', 'N normal'], ['M', 'M meio-beco'], ['B', 'B beco'], ['U', 'U monofásica'], ['D', 'D duplo']]))}
      <div id="bif">${campo('Fases', radios('_fase', '', [['', 'Trifásica'], ['B', 'Bifásica']]))}</div>
      ${campo('Tipo (toque para adicionar)', `<div class="opcoes">${['1', '2', '3', '3.1', '3.3', '4'].map((t) => `<button type="button" data-mt="${t}"></button>`).join('')}</div>`)}
      <label for="mtx">Outra estrutura de MT</label><div style="display:flex;gap:8px"><input id="mtx" maxlength="20"><button type="button" data-mtx>Pôr</button></div>
      <div class="escolhidas" id="esc-mt"></div>
      <div class="tres">${qtd('cf', p.cf, 'Ch. fusível')}${qtd('cs', p.cs, 'Ch. seccion.')}${qtd('pr', p.pr, 'Para-raios')}</div></section>
    <section class="caixa" id="cx-bt"><h2>Estrutura de BT</h2>
      ${campo('Toque para adicionar', `<div class="opcoes">${['S1N', 'S1A', 'S1B', 'S1C', 'S2N', 'S2A', 'S2B', 'S2C', 'S4N', 'S5A', 'S5B', 'S5C'].map((t) => `<button type="button" data-bt="${t}">${t}</button>`).join('')}</div>`)}
      <label for="btx">Outra estrutura de BT</label><div style="display:flex;gap:8px"><input id="btx" maxlength="20"><button type="button" data-btx>Pôr</button></div>
      <div class="escolhidas" id="esc-bt"></div></section>
    ${campo('Tem trafo?', radios('trafo', p.trafo, [['nao', 'Não'], ['sim', 'Sim']]))}
    <section class="caixa" id="cx-tr">${campo('Trafo', radios('trafoTipo', p.trafoTipo, [['mono', 'Monofásico'], ['tri', 'Trifásico']]))}
      <div class="dois"><div><label for="kva">Potência</label><select id="kva" name="kva">${kvas()}</select></div><div><label for="csi">CSI</label><input id="csi" name="csi" value="${esc(p.csi)}" maxlength="12" autocapitalize="characters"></div></div></section>
    ${campo('Também tem', `<div class="opcoes">${marca('ip', p.ip, 'IP (iluminação pública)')}${marca('ater', p.ater, 'Aterramento')}${marca('estai', p.estai, 'Estai')}</div>`)}
    ${campo('Quantos ramais de ligação?', `<div class="dois">${qtd('ramal_mono', p.ramal_mono, 'Monofásicos')}${qtd('ramal_tri', p.ramal_tri, 'Trifásicos')}</div>`)}
    <div class="dois"><div><label for="de">Rede vem do</label><select id="de" name="de">${opt([['', 'Nenhum'], ...outros.map((x) => [x.id, x.num])], p.de)}</select></div>
    <div><label for="vao">Vão na trena (m)</label><input id="vao" name="vao" inputmode="decimal" value="${esc(p.vao)}" maxlength="7"></div></div>
    <div class="dois"><div id="cx-cmt"><label for="caboMT">Cabo de MT</label><input id="caboMT" name="caboMT" list="lmt" value="${esc(p.caboMT)}" maxlength="14" placeholder="P3AN004" autocapitalize="characters"></div><div id="cx-cbt"><label for="caboBT">Cabo de BT</label><input id="caboBT" name="caboBT" list="lbt" value="${esc(p.caboBT)}" maxlength="14" placeholder="AM035T" autocapitalize="characters"></div></div>
    <datalist id="lmt">${CABO_MT.map((x) => `<option value="${x}">`).join('')}</datalist><datalist id="lbt">${CABO_BT.map((x) => `<option value="${x}">`).join('')}</datalist>
    <p class="dica" id="confere" style="margin-top:8px"></p>
    <label for="obs">Observação</label><textarea id="obs" name="obs" rows="3" maxlength="200">${esc(p.obs)}</textarea>
    </form>
    <label for="foto">Fotos</label><input type="file" id="foto" accept="image/*" capture="environment" hidden><button type="button" id="tirar" class="larga">Tirar foto</button><div class="fotos" id="fotos"></div>
    <div class="acoes"><button class="perigo" id="del">Apagar este poste</button></div>
    <div class="rodape"><a class="botao cheio" href="#/l/${p.lev}">Concluir</a></div>`
  const f = $('#f')
  const arrumar = () => {
    $('#cx-mt').hidden = !temMT(p); $('#cx-bt').hidden = !temBT(p); $('#cx-cmt').hidden = !temMT(p); $('#cx-cbt').hidden = !temBT(p); $('#cx-tr').hidden = p.trafo !== 'sim'
    const c = f._cruz.value; $('#bif').hidden = !'NMB'.includes(c)
    tela.querySelectorAll('[data-mt]').forEach((b) => (b.textContent = c + ('NMB'.includes(c) ? f._fase.value : '') + b.dataset.mt))
    for (const k of ['mt', 'bt']) $(`#esc-${k}`).innerHTML = p[k].map((s, i) => `<button type="button" data-tira="${k}" data-i="${i}" aria-label="Tirar ${esc(s)}">${esc(s)} ✕</button>`).join('')
    const v = vaos([...outros, p], lev.fuso).find((x) => x.ate.id === id), d = $('#confere')
    d.className = 'dica'; d.textContent = !v ? '' : `Pelo GPS dá ${v.gps.toFixed(0)} m do ${v.de.num}.`
    if (v?.trena && Math.abs(v.trena - v.gps) > 6) { d.className = 'dica ruim'; d.textContent += ` Diferença de ${Math.abs(v.trena - v.gps).toFixed(0)} m para a trena: confira o vão ou meça o poste de novo.` }
  }
  const guardar = () => gravar('pontos', p)
  // salva a cada letra: se o celular desligar, nada se perde
  f.oninput = (e) => {
    const { name, type, checked, value } = e.target
    if (name && !name.startsWith('_')) {
      if (name === 'num') { const n = value.trim().toUpperCase(); if (!n) return; p.num = n; $('h1', topo).textContent = `Poste ${n}` }
      else p[name] = type === 'checkbox' ? checked : value
      if (name === 'trafoTipo') { if (!KVA[value].includes(p.kva)) p.kva = ''; $('#kva').innerHTML = kvas() }
      guardar()
    }
    arrumar()
  }
  f.onsubmit = (e) => e.preventDefault()
  $('#num').onchange = (e) => { e.target.value = p.num; if (outros.some((x) => x.num === p.num)) avisar(`Já existe outro ${p.num}. Troque o número.`) }
  const por = (k, t) => { t = t.trim().toUpperCase().replace(/\s+/g, ''); if (t) { p[k].push(t); guardar(); arrumar() } }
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
  if (ant) $('#copiar').onclick = async () => {
    for (const k of ['situacao', 'poste', 'material', 'rede', 'caboMT', 'caboBT']) p[k] = ant[k]
    p.mt = [...ant.mt]; p.bt = [...ant.bt]
    await guardar(); await telaFicha(vale, id); avisar('Copiado: poste, material, rede, estruturas e cabos. Confira cada um.')
  }
  let urls = []
  const verFotos = async () => {
    const fs = await todos('fotos', 'ponto', id); if (!vale()) return
    urls.forEach(URL.revokeObjectURL); urls = fs.map((x) => URL.createObjectURL(x.blob))
    $('#fotos').innerHTML = fs.map((x, i) => `<figure><img src="${urls[i]}" alt="Foto ${i + 1}"><button type="button" data-foto="${x.id}">Apagar</button></figure>`).join('')
  }
  $('#fotos').onclick = async (e) => { const k = e.target.dataset.foto; if (k && confirm('Apagar esta foto?')) { await apagar('fotos', k); verFotos() } }
  $('#tirar').onclick = () => $('#foto').click()
  $('#foto').onchange = async (e) => {
    const a = e.target.files[0]; if (!a) return
    try { await gravar('fotos', { id: crypto.randomUUID(), ponto: id, blob: await reduzir(a) }); await verFotos() } catch { avisar('Não deu para guardar a foto. Tente de novo.') }
    e.target.value = ''
  }
  $('#del').onclick = async () => {
    if (!confirm(`Apagar o poste ${p.num} e as fotos dele? Não dá para desfazer.`)) return
    for (const x of outros.filter((x) => x.de === id)) await gravar('pontos', { ...x, de: p.de ?? '' , vao: '' })
    await apagarPonto(id); ir(`#/l/${p.lev}`, true)
  }
  arrumar(); await verFotos()
}
async function reduzir(arq) {
  const im = await createImageBitmap(arq), k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas')
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); im.close()
  return new Promise((ok, erro) => c.toBlob((b) => (b ? ok(b) : erro(new Error('foto'))), 'image/jpeg', 0.82))
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => avisar('O modo sem internet não ligou. Abra de novo com internet.'))
abrir()
