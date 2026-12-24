import { DONO, INICIO, FIM } from './modelo.js'
// Cálculo puro: UTM, média do GPS, etiqueta, DXF e ZIP. Sem tela, para poder testar no Node.

// ---------- UTM (SIRGAS 2000 / GRS80), série de Krüger ----------
export const fusoDe = (lon) => Math.floor((lon + 180) / 6) + 1

export function latLonParaUtm(lat, lon, fuso = fusoDe(lon)) {
  const f = 1 / 298.257222101, n = f / (2 - f), k0 = 0.9996
  const A = (6378137 / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64)
  const alfa = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240]
  const fi = (lat * Math.PI) / 180, dl = ((lon - (fuso * 6 - 183)) * Math.PI) / 180
  const c = (2 * Math.sqrt(n)) / (1 + n)
  const t = Math.sinh(Math.atanh(Math.sin(fi)) - c * Math.atanh(c * Math.sin(fi)))
  const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t))
  let e = eta, y = xi
  alfa.forEach((a, i) => {
    const j = 2 * (i + 1)
    e += a * Math.cos(j * xi) * Math.sinh(j * eta)
    y += a * Math.sin(j * xi) * Math.cosh(j * eta)
  })
  return { e: 500000 + k0 * A * e, n: k0 * A * y + (lat < 0 ? 10000000 : 0), fuso }
}

// ---------- Média das leituras ----------
const mediana = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

// leituras: [{ lat, lon, acc }]. Fica com as de melhor precisão, tira as que pularam
// para longe das outras e faz a média dando mais peso às melhores.
export function mediaGps(leituras) {
  if (!leituras.length) return null
  const melhor = Math.min(...leituras.map((l) => l.acc))
  const boas = leituras.filter((l) => l.acc <= melhor * 1.5 + 0.5)
  const fuso = fusoDe(boas[0].lon)
  const pts = boas.map((l) => ({ ...l, ...latLonParaUtm(l.lat, l.lon, fuso) }))
  const me = mediana(pts.map((p) => p.e)), mn = mediana(pts.map((p) => p.n))
  const d = pts.map((p) => Math.hypot(p.e - me, p.n - mn))
  const corte = Math.max(1, 3 * mediana(d))
  const usados = pts.filter((_, i) => d[i] <= corte)
  let w = 0, lat = 0, lon = 0
  for (const p of usados) { const k = 1 / Math.max(p.acc, 0.5) ** 2; w += k; lat += k * p.lat; lon += k * p.lon }
  return { lat: lat / w, lon: lon / w, acc: mediana(usados.map((p) => p.acc)), usadas: usados.length, total: leituras.length }
}

export const nivel = (acc) => (acc <= 5 ? 'bom' : acc <= 10 ? 'medio' : 'ruim')

// ---------- Poste onde não dá para encostar ----------
// anda "dist" metros no rumo verdadeiro (0 = norte, 90 = leste), no elipsoide GRS80
export function deslocar(lat, lon, dist, rumo) {
  const r = Math.PI / 180, e2 = 0.00669438002290, w = 1 - e2 * Math.sin(lat * r) ** 2, M = (6378137 * (1 - e2)) / w ** 1.5, N = 6378137 / Math.sqrt(w)
  return { lat: lat + (dist * Math.cos(rumo * r)) / M / r, lon: lon + (dist * Math.sin(rumo * r)) / (N * Math.cos(lat * r)) / r }
}
// A bússola aponta para o norte magnético. Plano ajustado em 5 pontos do Ceará do modelo WMM2025 (serviço do BGS, 24/12/2026),
// erro menor que 0,1 grau; muda uns 0,1 grau por ano. Fora do Ceará devolve null: melhor não usar do que errar.
export function declinacao(lat, lon) {
  if (lat < -8.2 || lat > -2.4 || lon < -41.8 || lon > -36.8) return null
  return -20.7715 + 0.31718 * (lat + 5) + 0.16577 * (lon + 39.5)
}
export function mediaRumo(gs) {
  if (!gs.length) return null
  const r = Math.PI / 180
  return ((Math.atan2(gs.reduce((t, g) => t + Math.sin(g * r), 0), gs.reduce((t, g) => t + Math.cos(g * r), 0)) / r) + 360) % 360
}

// ---------- Etiqueta ----------
export const temMT = (p) => p.rede === 'MT' || p.rede === 'MT+BT'
export const temBT = (p) => p.rede === 'BT' || p.rede === 'MT+BT'
export const PREFIXO = { existente: '', novo: '(1)', realocar: '(2)', retirar: '(3)' }
export const utmDe = (p, fuso) => latLonParaUtm(p.lat, p.lon, fuso)
const sete = (v) => String(Math.round(v)).padStart(7, '0')
export const coordTexto = (u) => `(${sete(u.e)},${sete(u.n)})`
const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

// Situação por item. Estrutura guardada como 'S2N' segue a situação do poste; 'novo:S2N' tem a própria.
export const lerItem = (s) => { const m = /^(existente|novo|realocar|retirar):(.+)$/.exec(s); return m ? { sit: m[1], cod: m[2] } : { sit: '', cod: s } }
export const sitDe = (p, item) => p.sit?.[item] || p.situacao || 'existente'
const temItem = (p) => [p.trafo === 'sim' && 'trafo', temMT(p) && ['cf', 'cs', 'pr'].some((k) => Number(p[k]) > 0) && 'chaves', p.ater && 'ater', p.estai && 'estai'].filter(Boolean)
// tudo no poste é existente? Decide a camada da seta.
const soExistente = (p) => [p.situacao || 'existente', ...temItem(p).map((k) => sitDe(p, k)), ...[...(temMT(p) ? p.mt ?? [] : []), ...(temBT(p) ? p.bt ?? [] : [])].map((x) => lerItem(x).sit || p.situacao || 'existente')].every((x) => x === 'existente')
// junta as estruturas da mesma situação numa linha; primeiro as que seguem o poste
function linhasEstrutura(p, lista) {
  const g = new Map([[p.situacao || 'existente', []]])
  for (const x of lista ?? []) { const i = lerItem(x), k = i.sit || p.situacao || 'existente'; g.set(k, [...(g.get(k) ?? []), i.cod]) }
  return [...g].filter(([, c]) => c.length).map(([sit, c]) => ({ sit, t: c.join(' ') }))
}

// completo = lista em texto e tela (leva o material); sem ele = etiqueta do CAD, só com os códigos do padrão
export function linhasEtiqueta(p, fuso, completo = false) {
  const pre = PREFIXO[p.situacao] ?? '', L = []
  // como nos desenhos: "600/12 N1", depois "S2B", depois "(1)S2B"
  const est = [...(temMT(p) ? linhasEstrutura(p, p.mt) : []), ...(temBT(p) ? linhasEstrutura(p, p.bt) : [])]
  const poste = limpo(p.poste)
  if (poste) { const junto = est[0]?.sit === (p.situacao || 'existente') ? est.shift() : null; L.push(pre + [poste, junto?.t].filter(Boolean).join(' ')) }
  L.push(...est.map((e) => PREFIXO[e.sit] + e.t))
  const pi = (k) => PREFIXO[sitDe(p, k)] ?? ''
  if (p.trafo === 'sim') L.push(`${pi('trafo')}${p.trafoTipo === 'tri' ? 'TT' : p.trafoTipo === 'mono' ? 'TM' : 'TRAFO'}${p.kva ? `${p.kva}KVA` : ''}`)
  if (p.trafo === 'sim' && limpo(p.csi)) L.push(`CSI ${limpo(p.csi).toUpperCase()}`)
  for (const [campo, nome] of [['cf', 'CF'], ['cs', 'CS'], ['pr', 'PR']]) if (temMT(p) && Number(p[campo]) > 0) L.push(`${pi('chaves')}${p[campo]}x${nome}`)
  if (p.ater) L.push(`${pi('ater')}${temBT(p) && p.trafo !== 'sim' ? 'ATER-SP' : 'ATER'}`)
  if (p.estai) L.push(`${pi('estai')}ESTAI`)
  const serv = [p.ip && 'IP', Number(p.ramal_mono) > 0 && `${p.ramal_mono}RLM`, Number(p.ramal_tri) > 0 && `${p.ramal_tri}RLT`].filter(Boolean)
  if (serv.length) L.push(serv.join(' '))
  if (p.material && (completo || p.material === 'de fibra')) L.push(`POSTE ${p.material.toUpperCase()}`)
  if (limpo(p.obs)) L.push(`OBS: ${limpo(p.obs)}`)
  L.push(coordTexto(utmDe(p, fuso)), limpo(p.num))
  return L
}

// o que passa no vão é o que os dois postes têm; se um não foi preenchido, vale o poste de chegada
export function redeDoVao(v) {
  const mt = temMT(v.de) && temMT(v.ate), bt = temBT(v.de) && temBT(v.ate)
  if (mt || bt) return { mt, bt }
  return { mt: temMT(v.ate), bt: !temMT(v.ate) }
}

// cabo + metragem colada no fim, como no CAD: AM035T38, P3AN00438. Sem trena, diz que é do GPS.
export function cabosDoVao(v) {
  const m = v.trena ? String(Math.round(v.trena)) : ''
  const rd = redeDoVao(v), c = [rd.mt && limpo(v.ate.caboMT).toUpperCase(), rd.bt && limpo(v.ate.caboBT).toUpperCase()].filter(Boolean)
  if (!v.trena) return [...c, `${v.gps.toFixed(0)}m GPS`]
  return c.length ? c.map((x) => x + m) : [`${String(v.trena).replace('.', ',')}m`]
}

// vãos: liga cada ponto ao ponto de onde a rede vem
// troca de poste: o novo e o que sai ficam a menos de 1 m um do outro. O que sai vem por último.
export const noMesmoLugar = (ps, p) => ps.filter((q) => Math.hypot(q.lat - p.lat, (q.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180)) * 111320 < 1).sort((a, b) => (a.situacao === 'retirar') - (b.situacao === 'retirar'))
// tocar de novo no mesmo lugar passa para o outro poste
export const proximoDe = (grupo, atual) => grupo[(grupo.findIndex((q) => q.id === atual) + 1) % grupo.length]
export function vaos(pontos, fuso) {
  const por = new Map(pontos.map((p) => [p.id, p]))
  return pontos.filter((p) => p.de && por.has(p.de) && p.de !== p.id).map((p) => {
    const a = utmDe(por.get(p.de), fuso), b = utmDe(p, fuso)
    const trena = Number(String(p.vao ?? '').replace(',', '.')) || null
    return { de: por.get(p.de), ate: p, a, b, gps: Math.hypot(a.e - b.e, a.n - b.n), trena }
  })
}

// De onde a rede vem: o mais perto. Se o último marcado estiver quase tão perto, fica com ele (seguindo em linha).
export function sugerirOrigem(pontos, novo, fuso) {
  const u = utmDe(novo, fuso), l = pontos.map((p) => { const a = utmDe(p, fuso); return { p, m: Math.hypot(a.e - u.e, a.n - u.n) } }).sort((a, b) => a.m - b.m)
  const ult = l.reduce((x, y) => (!x || y.p.criado > x.p.criado ? y : x), null)
  return ult && ult.m <= l[0].m * 1.3 + 3 ? [ult, ...l.filter((x) => x !== ult)] : l
}

// ---------- Mapa: ligação e lugar ----------
// deOk false = ligação sugerida pelo app e ainda não confirmada. Obra antiga não tem o campo e vale como certa.
export function fechaCirculo(pontos, id, de) {
  const por = new Map(pontos.map((p) => [p.id, p.de])), vistos = new Set()
  for (let x = de; x && !vistos.has(x); x = por.get(x)) { if (x === id) return true; vistos.add(x) }
  return false
}
// a trena é do par de postes: trocou o par, a medida não vale mais
export const ligar = (p, de) => ({ ...p, de, deOk: true, vao: de === (p.de ?? '') ? p.vao ?? '' : '' })
// guarda a primeira medida do GPS, mesmo que o poste seja mudado várias vezes
export const mudarLugar = (p, { lat, lon }) => ({ ...p, lat, lon, ajuste: p.ajuste ?? { lat: p.lat, lon: p.lon, acc: p.acc } })
export const voltarGps = (p) => ({ ...p, ...p.ajuste, ajuste: undefined })
export function andou(p, fuso) {
  if (!p.ajuste) return 0
  const a = utmDe(p, fuso), b = utmDe(p.ajuste, fuso); return Math.hypot(a.e - b.e, a.n - b.n)
}
// altura do tipo "600/12" ou "300/10,5"; sem ficha, 9 m
export function alturaPoste(p) { const h = Number(/\/\s*(\d+(?:[.,]\d+)?)/.exec(p.poste ?? '')?.[1]?.replace(',', '.')); return h >= 5 && h <= 30 ? h : 9 }

// poste que veio do projeto pronto: conf 'nao' = falta conferir no local; 'aqui' = conferido sem medir. Medido, vira poste comum.
export const lugarTexto = (p, fuso) => (p.ajuste ? `ajustado no mapa, a ${andou(p, fuso).toFixed(0)} m do ${p.conf ? 'projeto' : 'GPS'}` : p.conf ? 'posição do projeto' : `erro ±${p.acc.toFixed(0)} m`) + (p.conf === 'nao' ? ', NÃO CONFERIDO no local' : p.conf ? ', conferido no local' : '')

// ---------- Estrada e cerca ----------
// guardadas na obra: { id, tipo: 'estrada' | 'cerca', pts: [[lon, lat]...], nome, piso: 'terra' | 'asfalto', largura }
// largura quando ninguém informou: nos desenhos, terra tem 3,6 a 3,7 m entre as margens e asfalto tem 6 m
export const LARGURA = { terra: 4, asfalto: 6 }
export const largDe = (t) => (Number(t.largura) > 0 ? Number(t.largura) : LARGURA[t.piso] ?? LARGURA.terra)
export const emMetros = (pts, fuso) => pts.map(([lon, lat]) => { const u = latLonParaUtm(lat, lon, fuso); return { x: u.e, y: u.n } })
export const comprimento = (P) => P.reduce((t, p, i) => t + (i ? Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y) : 0), 0)
// as duas margens de uma estrada a partir do eixo, em metros. Curva muito fechada não faz ponta comprida.
export function margens(eixo, larg) {
  const P = eixo.filter((p, i) => !i || Math.hypot(p.x - eixo[i - 1].x, p.y - eixo[i - 1].y) > 0.01); if (P.length < 2) return null
  const N = P.slice(1).map((p, i) => { const dx = p.x - P[i].x, dy = p.y - P[i].y, l = Math.hypot(dx, dy); return { x: -dy / l, y: dx / l } })
  const V = P.map((_, i) => { const a = N[i - 1] ?? N[0], b = N[i] ?? N.at(-1), x = a.x + b.x, y = a.y + b.y, l = Math.hypot(x, y); if (l < 1e-3) return a; const k = Math.min(2 / l, 2.5) / l; return { x: x * k, y: y * k } })
  return [1, -1].map((s) => P.map((p, i) => ({ x: p.x + V[i].x * s * larg / 2, y: p.y + V[i].y * s * larg / 2 })))
}

// ---------- Conferência antes de enviar ----------
export function pendencias(pontos, fuso, fotos) {
  const V = new Map(vaos(pontos, fuso).map((v) => [v.ate.id, v])), U = new Map(pontos.map((p) => [p.id, utmDe(p, fuso)]))
  return pontos.map((p) => {
    const f = [], v = V.get(p.id), igual = (a) => limpo(a).toUpperCase() === limpo(p.num).toUpperCase()
    if (pontos.some((x) => x.id !== p.id && igual(x.num))) f.push('número repetido')
    const colado = pontos.find((x) => x.id !== p.id && x.criado <= p.criado && Math.hypot(U.get(x.id).e - U.get(p.id).e, U.get(x.id).n - U.get(p.id).n) < 3)
    if (colado) f.push(`está em cima do ${colado.num}`)
    if (p.conf === 'nao') f.push('lugar do poste')
    if (p.acc > 10 && !p.ajuste) f.push(`GPS fraco (±${Math.ceil(p.acc)} m)`)
    if (v && p.deOk === false) f.push('confirmar de onde vem a rede')
    if (!limpo(p.poste)) f.push('tipo do poste')
    if (!p.rede) f.push('rede (MT ou BT)')
    if (temMT(p) && !p.mt?.length) f.push('estrutura de MT')
    if (temBT(p) && !p.bt?.length) f.push('estrutura de BT')
    if (p.trafo === 'sim' && !p.kva) f.push('potência do trafo')
    if (v && !v.trena) f.push('vão na trena')
    if (v?.trena && Math.abs(v.trena - v.gps) > 6) f.push(`vão: ${String(v.trena).replace('.', ',')} m na trena e ${v.gps.toFixed(0)} m no GPS`)
    if (v) { const r = redeDoVao(v); if (p.rede && r.mt && !limpo(p.caboMT)) f.push('cabo de MT'); if (p.rede && r.bt && !limpo(p.caboBT)) f.push('cabo de BT') }
    if (!fotos.get(p.id)) f.push('foto')
    return { id: p.id, num: p.num, falta: f }
  }).filter((x) => x.falta.length)
}

// ---------- Tarja da foto ----------
export const faixaUtm = (lat) => 'CDEFGHJKLMNPQRSTUVWX'[Math.min(19, Math.max(0, Math.floor((lat + 80) / 8)))]
// foto do poste leva a coordenada medida do poste; foto da obra leva a do celular na hora
export function textoTarja(lev, foto, p) {
  const pos = p ?? foto.pos, L = [[p?.num, foto.tipo].filter(Boolean).join(' ')], dois = (n) => String(n).padStart(2, '0')
  if (foto.quando) { const d = new Date(foto.quando); L.push(`${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()} ${dois(d.getHours())}:${dois(d.getMinutes())}`) }
  if (pos) { const u = latLonParaUtm(pos.lat, pos.lon, lev.fuso ?? undefined); L.push(`${u.fuso}${faixaUtm(pos.lat)} ${Math.round(u.e)} ${Math.round(u.n)}`, `SIRGAS 2000, ${p?.ajuste ? 'ajustado no mapa' : p?.conf ? 'posição do projeto' : `±${Math.ceil(pos.acc)} m`}`) }
  L.push(limpo(lev.municipio), /^\d[\d./-]{3,}$/.test(limpo(lev.nome)) ? `OS ${limpo(lev.nome)}` : `Obra: ${limpo(lev.nome)}`)
  return L.filter(Boolean)
}

// ---------- KML (Google Earth) ----------
export function gerarKml(lev, pontos) {
  const x = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), c = (p) => `${p.lon.toFixed(7)},${p.lat.toFixed(7)}`
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${x(lev.nome)}</name>
<Style id="mt"><LineStyle><color>ff2f3bd2</color><width>3</width></LineStyle></Style><Style id="bt"><LineStyle><color>ff2a8f3f</color><width>3</width></LineStyle></Style><Style id="terra"><LineStyle><color>ff2f7fc8</color><width>5</width></LineStyle></Style><Style id="asfalto"><LineStyle><color>ff8a8078</color><width>5</width></LineStyle></Style><Style id="cerca"><LineStyle><color>ff505050</color><width>2</width></LineStyle></Style>
${pontos.map((p) => `<Placemark><name>${x(p.num)}</name><description>${x(linhasEtiqueta(p, lev.fuso, true).slice(0, -1).join('\n'))}</description><Point><coordinates>${c(p)}</coordinates></Point></Placemark>`).join('\n')}
${vaos(pontos, lev.fuso).map((v) => `<Placemark><name>${x(`${v.de.num}-${v.ate.num} ${cabosDoVao(v).join(' ')}`)}</name><styleUrl>#${redeDoVao(v).mt ? 'mt' : 'bt'}</styleUrl><LineString><coordinates>${c(v.de)} ${c(v.ate)}</coordinates></LineString></Placemark>`).join('\n')}
${(lev.tracos ?? []).map((t) => `<Placemark><name>${x(t.nome || (t.tipo === 'cerca' ? 'Cerca' : 'Estrada'))}</name><styleUrl>#${t.tipo === 'cerca' ? 'cerca' : t.piso ?? 'terra'}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${t.pts.map(([lon, lat]) => `${lon.toFixed(7)},${lat.toFixed(7)}`).join(' ')}</coordinates></LineString></Placemark>`).join('\n')}
</Document></kml>`
}

// ---------- Cópia de segurança (vai dentro do ZIP e volta para o app) ----------
export const ARQ_COPIA = 'copia-do-app.json'
export const copiaJson = (lev, pontos, fotos) => JSON.stringify({ app: 'ls-levantamento', versao: 1, lev, pontos, fotos })
// Confere tudo o que entra: o arquivo pode ter vindo de qualquer lugar. Se já existir no celular, entra como cópia, sem escrever por cima.
export function lerCopia(texto, existe) {
  let d; try { d = JSON.parse(texto) } catch { d = null }
  if (d?.app !== 'ls-levantamento' || !d.lev || !Array.isArray(d.pontos)) throw new Error('Este arquivo não é uma cópia do LS Levantamento.')
  if (d.versao !== 1) throw new Error('Esta cópia é de uma versão mais nova do app. Atualize o app e tente de novo.')
  const txt = (v, n) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : ''), um = (v, l, pad) => (l.includes(v) ? v : pad), num = (v) => typeof v === 'number' && Number.isFinite(v)
  const coord = (o) => o && num(o.lat) && num(o.lon) && Math.abs(o.lat) <= 80 && Math.abs(o.lon) <= 180, SIT = Object.keys(PREFIXO)
  const validos = d.pontos.filter(coord), conflito = existe(d.lev.id) || validos.some((p) => existe(p.id)), uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, vistos = new Set()
  const idDe = (v) => { const r = !conflito && typeof v === 'string' && uuid.test(v) && !vistos.has(v) ? v : crypto.randomUUID(); vistos.add(r); return r }
  const lev = { id: idDe(d.lev.id), nome: (txt(d.lev.nome, 60) || 'Sem nome') + (conflito ? ' (cópia)' : ''), municipio: txt(d.lev.municipio, 60), criado: num(d.lev.criado) ? d.lev.criado : Date.now(), fuso: Number.isInteger(d.lev.fuso) && d.lev.fuso >= 1 && d.lev.fuso <= 60 ? d.lev.fuso : validos.length ? fusoDe(validos[0].lon) : null }
  const ids = new Map(validos.map((p) => [p.id, idDe(p.id)])), CAMPOS = { num: 6, poste: 10, material: 20, kva: 6, csi: 12, cf: 3, cs: 3, pr: 3, ramal_mono: 3, ramal_tri: 3, vao: 7, caboMT: 14, caboBT: 14, obs: 200 }
  const pontos = validos.map((p, i) => {
    const o = { id: ids.get(p.id), lev: lev.id, criado: num(p.criado) ? p.criado : i, lat: p.lat, lon: p.lon, acc: num(p.acc) && p.acc >= 0 ? p.acc : 99, situacao: um(p.situacao, SIT, 'existente'), de: ids.get(p.de) ?? '' }
    for (const [k, n] of Object.entries(CAMPOS)) if (p[k] !== undefined) o[k] = txt(p[k], n)
    if (!o.num) o.num = `P${i + 1}`
    for (const k of ['leituras', 'medido']) if (num(p[k])) o[k] = p[k]
    for (const k of ['mt', 'bt']) o[k] = (Array.isArray(p[k]) ? p[k] : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, 32)).slice(0, 30)
    for (const [k, l] of [['rede', ['BT', 'MT', 'MT+BT']], ['trafo', ['nao', 'sim']], ['trafoTipo', ['mono', 'tri']]]) if (l.includes(p[k])) o[k] = p[k]
    for (const k of ['ip', 'ater', 'estai']) if (p[k] === true) o[k] = true
    if (p.sit && typeof p.sit === 'object') o.sit = Object.fromEntries(['trafo', 'chaves', 'ater', 'estai'].filter((k) => SIT.includes(p.sit[k])).map((k) => [k, p.sit[k]]))
    if (p.deOk === false) o.deOk = false
    if (coord(p.projeto)) { o.projeto = { lat: p.projeto.lat, lon: p.projeto.lon }; if (['nao', 'aqui'].includes(p.conf)) o.conf = p.conf }
    if (coord(p.ajuste)) o.ajuste = { lat: p.ajuste.lat, lon: p.ajuste.lon, acc: num(p.ajuste.acc) && p.ajuste.acc >= 0 ? p.ajuste.acc : 99 }
    if (coord(p.desvio) && num(p.desvio.dist) && num(p.desvio.rumo)) o.desvio = { dist: p.desvio.dist, rumo: p.desvio.rumo, lat: p.desvio.lat, lon: p.desvio.lon }
    return o
  })
  const tracos = (Array.isArray(d.lev.tracos) ? d.lev.tracos : []).slice(0, 500).filter((t) => t && ['estrada', 'cerca'].includes(t.tipo) && Array.isArray(t.pts)).map((t) => ({ id: crypto.randomUUID(), tipo: t.tipo, pts: t.pts.filter((q) => Array.isArray(q) && coord({ lon: q[0], lat: q[1] })).slice(0, 5000).map((q) => [q[0], q[1]]), ...(txt(t.nome, 40) && { nome: txt(t.nome, 40) }), ...(t.tipo === 'estrada' && { piso: um(t.piso, ['terra', 'asfalto'], 'terra'), ...(num(t.largura) && t.largura >= 1 && t.largura <= 60 && { largura: t.largura }) }) })).filter((t) => t.pts.length > 1)
  if (tracos.length) lev.tracos = tracos
  const fotos = (Array.isArray(d.fotos) ? d.fotos : []).filter((f) => f && typeof f.arq === 'string').map((f) => ({ arq: f.arq, ponto: f.ponto === `obra:${d.lev.id}` ? `obra:${lev.id}` : ids.get(f.ponto), tipo: txt(f.tipo, 40), ...(num(f.quando) && { quando: f.quando }), ...(coord(f.pos) && { pos: { lat: f.pos.lat, lon: f.pos.lon, acc: num(f.pos.acc) ? f.pos.acc : 99 } }) })).filter((f) => f.ponto)
  return { lev, pontos, fotos, conflito }
}

export function listaTexto(lev, pontos) {
  const L = [`LEVANTAMENTO: ${lev.nome}`, lev.municipio && `Município: ${lev.municipio}`, `UTM SIRGAS 2000, fuso ${lev.fuso}${pontos[0]?.lat >= 0 ? 'N' : 'S'}`, ''].filter((x) => x !== undefined && x !== '' || x === '')
  const v = new Map(vaos(pontos, lev.fuso).map((x) => [x.ate.id, x]))
  for (const p of pontos) {
    const u = utmDe(p, lev.fuso), x = v.get(p.id)
    L.push(`${p.num}   E ${Math.round(u.e)}   N ${Math.round(u.n)}   (${lugarTexto(p, lev.fuso)})`)
    L.push(...linhasEtiqueta(p, lev.fuso, true).slice(0, -2).map((l) => `   ${l}`))
    if (x) L.push(`   Vão ${x.de.num}-${p.num}: ${x.trena ? `${String(x.trena).replace('.', ',')} m na trena` : `${x.gps.toFixed(0)} m pelo GPS`}${x.trena && cabosDoVao(x)[0].endsWith('m') ? '' : `, cabo ${cabosDoVao(x).filter((c) => !c.endsWith('GPS')).join(' ') || 'não informado'}`}`)
    L.push('')
  }
  return L.filter((x) => x !== null && x !== false && x !== undefined).join('\r\n')
}

// ---------- Posição das etiquetas ----------
// Medidas dos desenhos: letra 1,7; linha 2,83; traço da seta com 26,48 embaixo da primeira linha.
const H = 1.7, PASSO = 2.83, TRACO = 26.48, LARG = 29.06, LETRA = 1.5
const area = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
// comprimento do trecho P-Q que passa por dentro da caixa (Liang-Barsky)
function dentro(p, q, c) {
  let t0 = 0, t1 = 1; const dx = q.x - p.x, dy = q.y - p.y
  for (const [d, r] of [[-dx, p.x - c.x0], [dx, c.x1 - p.x], [-dy, p.y - c.y0], [dy, c.y1 - p.y]]) {
    if (!d) { if (r < 0) return 0; continue }
    const t = r / d; if (d < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t)
  }
  return t1 > t0 ? (t1 - t0) * Math.hypot(dx, dy) : 0
}
// fracos = margens de estrada e cercas: a etiqueta evita, mas pode passar por cima se for o melhor lugar
export function posicionar(postes, trechos, textosVao, fracos = []) {
  const caixas = [...textosVao, ...postes.map((p) => ({ x0: p.x - 3, x1: p.x + 3, y0: p.y - 3.5, y1: p.y + 3.5 }))], setas = []
  return postes.map((p) => {
    const linhas = p.linhas.reduce((n, l) => n + Math.max(1, Math.ceil((l.length * LETRA) / LARG)), 0)
    let melhor = null
    // só conta o que está ao alcance das posições testadas; o resto daria zero, e numa obra grande travava o celular
    const Z = { x0: p.x - 80, x1: p.x + 80, y0: p.y - 48 - linhas * PASSO, y1: p.y + 50 }
    const cx = caixas.filter((o) => o.x1 >= Z.x0 && o.x0 <= Z.x1 && o.y1 >= Z.y0 && o.y0 <= Z.y1), alcance = ({ a, b }) => (a.x > b.x ? a.x : b.x) >= Z.x0 && (a.x < b.x ? a.x : b.x) <= Z.x1 && (a.y > b.y ? a.y : b.y) >= Z.y0 && (a.y < b.y ? a.y : b.y) <= Z.y1
    const tr = trechos.filter(alcance), se = setas.filter(alcance), fr = fracos.filter(alcance)
    for (const lado of [1, -1]) for (const dx of [10.6, 16, 24, 34, 46]) for (const dy of [0.3, 7, 14, 22, 32, 44, -7, -14, -22, -32, -44]) {
      const meio = { x: p.x + lado * dx, y: p.y + dy }, x0 = lado > 0 ? meio.x : meio.x - TRACO
      const c = { x0, x1: x0 + LARG, y1: meio.y + 2.72 + 0.4, y0: meio.y + 2.72 - linhas * PASSO }
      let nota = Math.hypot(dx, dy) * 0.6 + (lado < 0 ? 2 : 0)
      for (const o of cx) { nota += area(c, o) * 20; nota += dentro(p, meio, o) * (o.x0 < p.x && o.x1 > p.x && o.y0 < p.y && o.y1 > p.y ? 0 : 8) }
      for (const t of tr) nota += dentro(t.a, t.b, c) * 5
      for (const t of fr) nota += dentro(t.a, t.b, c)
      for (const t of se) nota += dentro(t.a, t.b, c) * 8
      if (!melhor || nota < melhor.nota) melhor = { nota, meio, c, fim: { x: meio.x + lado * TRACO, y: meio.y }, texto: { x: x0 + 1.27, y: meio.y + 2.72 } }
    }
    caixas.push(melhor.c); setas.push({ a: p, b: melhor.meio })
    return melhor
  })
}

// ---------- DXF 2000 no padrão dos desenhos ----------
const cor = (l) => (l.startsWith('(1)') ? 5 : l.startsWith('(3)') ? 6 : 0)
const mtexto = (t) => t.replace(/\\/g, '/').replace(/[{}]/g, '')
export function gerarDxf(lev, pontos) {
  const o = []; let mao = 0xa000
  const n3 = (v) => v.toFixed(3)
  const ent = (tipo, camada, sub, ...pares) => {
    o.push('0', tipo, '5', (mao++).toString(16).toUpperCase(), '330', DONO, '100', 'AcDbEntity', '8', camada)
    const g = pares.splice(0, pares.findIndex((x) => x === '|') + 1).slice(0, -1); o.push(...g.map(String), '100', sub, ...pares.map(String))
  }
  const U = pontos.map((p) => utmDe(p, lev.fuso)), V = vaos(pontos, lev.fuso)
  // Símbolo do poste: 1,5 x 3 m. Na MT ele fica atravessado e a linha sai do MEIO do lado comprido;
  // só com BT ele fica alinhado e a linha vai de PONTA a ponta. Com as duas, a BT corre ao lado, pela ponta.
  const poste = new Map(pontos.map((p, i) => [p.id, { x: U[i].e, y: U[i].n, mt: temMT(p), dirs: [] }]))
  for (const v of V) {
    const g = Math.atan2(v.b.n - v.a.n, v.b.e - v.a.e), mt = redeDoVao(v).mt
    if (mt) poste.get(v.de.id).mt = poste.get(v.ate.id).mt = true
    poste.get(v.de.id).dirs.push({ g, mt }); poste.get(v.ate.id).dirs.push({ g, mt })
  }
  for (const q of poste.values()) {
    const d = [...q.dirs].sort((a, b) => b.mt - a.mt).filter((x, _, l) => x.mt === l[0].mt).slice(0, 2)
    // média de direções sem sentido (0° e 180° são a mesma): dobra o ângulo, soma e divide
    q.rede = d.length ? Math.atan2(d.reduce((t, x) => t + Math.sin(2 * x.g), 0), d.reduce((t, x) => t + Math.cos(2 * x.g), 0)) / 2 : 0
    q.rot = !d.length || q.mt ? q.rede : q.rede - Math.PI / 2
    q.eu = { x: Math.cos(q.rot), y: Math.sin(q.rot) }; q.ev = { x: -q.eu.y, y: q.eu.x }
  }
  // ponto da borda do símbolo onde a linha encosta; lado = para que lado a BT corre quando há MT
  const encosta = (q, alvo, bt, lado) => {
    const d = { x: alvo.x - q.x, y: alvo.y - q.y }, pu = d.x * q.eu.x + d.y * q.eu.y, pv = d.x * q.ev.x + d.y * q.ev.y
    const pt = (u, w) => ({ x: q.x + q.eu.x * u + q.ev.x * w, y: q.y + q.eu.y * u + q.ev.y * w })
    if (Math.abs(pu) < Math.abs(pv)) return pt(0, Math.sign(pv) * 1.5)
    return pt(Math.sign(pu) * 0.75, bt && q.mt ? (q.ev.x * lado.x + q.ev.y * lado.y >= 0 ? 1.5 : -1.5) : 0)
  }
  const textosVao = [], trechos = []
  for (const v of V) {
    const A = poste.get(v.de.id), B = poste.get(v.ate.id), dx = B.x - A.x, dy = B.y - A.y, rd = redeDoVao(v)
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI
    if (ang > 90.01) ang -= 180; if (ang <= -89.99) ang += 180
    const r = (ang * Math.PI) / 180, nx = -Math.sin(r), ny = Math.cos(r), mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2
    for (const c of [rd.bt && 'LINHABT', rd.mt && 'LINHAMT'].filter(Boolean)) {
      const bt = c === 'LINHABT', a = encosta(A, B, bt, { x: -nx, y: -ny }), b = encosta(B, A, bt, { x: -nx, y: -ny })
      trechos.push({ a, b })
      ent('LINE', c, 'AcDbLine', ...(bt ? [] : [48, 8]), '|', 10, n3(a.x), 20, n3(a.y), 30, '0.0', 11, n3(b.x), 21, n3(b.y), 31, '0.0')
    }
    cabosDoVao(v).forEach((t, i) => {
      const f = i === 0 ? 1.9 : (rd.mt && rd.bt ? -3.4 : -1.9) - (i - 1) * PASSO, x = mx + nx * f, y = my + ny * f, w = (t.length * LETRA) / 2
      ent('MTEXT', 'CONDUTOR', 'AcDbMText', 62, cor(t) || 7, '|', 10, n3(x), 20, n3(y), 30, '0.0', 40, H, 41, '0.0', 71, 5, 72, 5, 1, mtexto(t), 7, 'ROMANS', 50, ang.toFixed(4))
      const cx = Math.abs(Math.cos(r)) * w + Math.abs(nx), cy = Math.abs(Math.sin(r)) * w + Math.abs(ny)
      textosVao.push({ x0: x - cx, x1: x + cx, y0: y - cy, y1: y + cy })
    })
  }
  // estrada: as duas margens na camada dela; cerca: uma linha com o tracejado ----x---- da camada, na escala dos desenhos
  const fracos = [], soltos = []
  for (const t of lev.tracos ?? []) {
    const eixo = emMetros(t.pts, lev.fuso), cerca = t.tipo === 'cerca', cam = cerca ? 'CERCA' : t.piso === 'asfalto' ? 'Rodoviária' : 'ESTRADA', linhas = cerca ? [eixo] : margens(eixo, largDe(t)); if (!linhas) continue
    for (const P of linhas) {
      ent('LWPOLYLINE', cam, 'AcDbPolyline', ...(cerca ? [48, 12] : []), '|', 90, P.length, 70, cerca ? 128 : 0, 43, '0.0', ...P.flatMap((p) => [10, n3(p.x), 20, n3(p.y)]))
      soltos.push(...P); for (let i = 1; i < P.length; i++) fracos.push({ a: P[i - 1], b: P[i] })
    }
    // o nome vai uma vez, no trecho mais perto da rede
    if (t.nome) {
      const m = eixo.slice(1).map((b, i) => ({ a: eixo[i], b, x: (eixo[i].x + b.x) / 2, y: (eixo[i].y + b.y) / 2 })).map((s) => ({ ...s, d: Math.min(...U.map((u) => Math.hypot(u.e - s.x, u.n - s.y))) })).sort((p, q) => p.d - q.d)[0]
      let g = (Math.atan2(m.b.y - m.a.y, m.b.x - m.a.x) * 180) / Math.PI; if (g > 90.01) g -= 180; if (g <= -89.99) g += 180
      const r = (g * Math.PI) / 180, f = cerca ? 1.9 : 0, x = m.x - Math.sin(r) * f, y = m.y + Math.cos(r) * f, w = (t.nome.length * LETRA) / 2, cx = Math.abs(Math.cos(r)) * w + 1, cy = Math.abs(Math.sin(r)) * w + 1
      ent('MTEXT', cam, 'AcDbMText', '|', 10, n3(x), 20, n3(y), 30, '0.0', 40, H, 41, '0.0', 71, 5, 72, 5, 1, mtexto(t.nome), 7, 'ROMANS', 50, g.toFixed(4)); textosVao.push({ x0: x - cx, x1: x + cx, y0: y - cy, y1: y + cy })
    }
  }
  const lugar = posicionar(U.map((u, i) => ({ x: u.e, y: u.n, linhas: linhasEtiqueta(pontos[i], lev.fuso) })), trechos, textosVao, fracos)
  const bloco = (nome, cam, u, ang = 0) => ent('INSERT', cam, 'AcDbBlockReference', '|', 2, nome, 10, n3(u.e), 20, n3(u.n), 30, '0.0', 50, ang.toFixed(4))
  pontos.forEach((p, i) => {
    const u = U[i], q = lugar[i], pst = poste.get(p.id), g = (pst.rede * 180) / Math.PI
    bloco({ novo: 'PI', retirar: 'PR' }[p.situacao] ?? 'POE', 'POSTE', u, (pst.rot * 180) / Math.PI)
    // símbolos do lado oposto ao da etiqueta
    const oposto = Math.sin((g * Math.PI) / 180) * -(q.meio.x - u.e) + Math.cos((g * Math.PI) / 180) * (q.meio.y - u.n) > 0 ? 180 : 0
    const borda = pst.mt || !pst.dirs.length ? 1.5 : 0.75
    const r = ((g + oposto + 90) * Math.PI) / 180, solta = { e: u.e + Math.cos(r) * borda, n: u.n + Math.sin(r) * borda }
    if (p.trafo === 'sim') bloco({ novo: 'TI', realocar: 'T2', retirar: 'T3' }[sitDe(p, 'trafo')] ?? 'TE', 'TRAFO', solta, g + oposto)
    if (p.ater) bloco('A', 'ATERRAMENTO', p.trafo === 'sim' ? { e: solta.e + Math.cos(r) * 2.2, n: solta.n + Math.sin(r) * 2.2 } : solta, g + oposto)
    const k = 1.2 / Math.hypot(q.meio.x - u.e, q.meio.y - u.n), ponta = { x: u.e + (q.meio.x - u.e) * k, y: u.n + (q.meio.y - u.n) * k }
    ent('LEADER', soExistente(p) ? 'DESCRIÇÃOEXISTENTE' : 'DESCRICAOPROJETADA', 'AcDbLeader', '|', 3, 'DISTANCIA', 71, 1, 72, 0, 73, 3, 74, 1, 75, 0, 40, H, 41, TRACO, 76, 3,
      ...[ponta, q.meio, q.fim].flatMap((a) => [10, n3(a.x), 20, n3(a.y), 30, '0.0']), 211, q.fim.x > q.meio.x ? '1.0' : '-1.0', 221, '0.0', 231, '0.0')
    const L = linhasEtiqueta(p, lev.fuso)
    const corpo = L.map((l, j) => (j === L.length - 1 ? `{\\fArial Black|b0|i0|c0|p34;\\C0;${mtexto(l)}}` : l.startsWith('CSI ') ? `{\\fArial Black|b0|i0|c0|p34;\\C1;${mtexto(l.slice(4))}}` : `{\\C${l.startsWith('POSTE ') ? 1 : cor(l)};${mtexto(l)}}`)).join('\\P')
    const partes = corpo.match(/[\s\S]{1,250}/g)
    ent('MTEXT', 'DESCRICAOPROJETADA', 'AcDbMText', '|', 10, n3(q.texto.x), 20, n3(q.texto.y), 30, '0.0', 40, H, 41, LARG, 71, 1, 72, 5, ...partes.flatMap((t, j) => [j === partes.length - 1 ? 1 : 3, t]), 7, 'ROMANS', 73, 1, 44, '1.0')
  })
  const xs = [...U.map((u) => u.e), ...lugar.flatMap((q) => [q.c.x0, q.c.x1])], ys = [...U.map((u) => u.n), ...lugar.flatMap((q) => [q.c.y0, q.c.y1])]
  const lim = { '@EXTMINX@': xs.length ? Math.min(...xs) - 10 : 0, '@EXTMINY@': ys.length ? Math.min(...ys) - 10 : 0, '@EXTMAXX@': xs.length ? Math.max(...xs) + 10 : 1, '@EXTMAXY@': ys.length ? Math.max(...ys) + 10 : 1 }
  // vista ao abrir no CAD: centro do desenho e altura que cabe tudo (1,34 = largura/altura gravada no VPORT)
  const vx = lim['@EXTMAXX@'] - lim['@EXTMINX@'], vy = lim['@EXTMAXY@'] - lim['@EXTMINY@']
  Object.assign(lim, { '@VISTAX@': lim['@EXTMINX@'] + vx / 2, '@VISTAY@': lim['@EXTMINY@'] + vy / 2, '@VISTAH@': xs.length ? Math.max(vy, vx / 1.34) : 100 })
  // a vista abre na rede; os limites do desenho contam também a estrada que segue adiante
  if (xs.length) for (const p of soltos) { lim['@EXTMINX@'] = Math.min(lim['@EXTMINX@'], p.x - 10); lim['@EXTMAXX@'] = Math.max(lim['@EXTMAXX@'], p.x + 10); lim['@EXTMINY@'] = Math.min(lim['@EXTMINY@'], p.y - 10); lim['@EXTMAXY@'] = Math.max(lim['@EXTMAXY@'], p.y + 10) }
  const inicio = INICIO.replace(/@(EXTM|VISTA)\w+@/g, (m) => n3(lim[m]))
  return latin1((inicio + (o.length ? o.join('\n') + '\n' : '') + FIM).replace(/\n/g, '\r\n'))
}

// DXF antigo usa a página de código do Windows, não UTF-8
function latin1(s) {
  const t = s.replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
  return Uint8Array.from(t, (c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63))
}

// ---------- ZIP sem compressão ----------
const TAB = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = TAB[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

export function gerarZip(arquivos, agora = new Date()) {
  const partes = [], central = []; let pos = 0, tamCentral = 0
  const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1)
  const dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate()
  const cab = (n, campos) => { const b = new Uint8Array(n), v = new DataView(b.buffer); let i = 0; for (const [t, x] of campos) { t === 4 ? v.setUint32(i, x, true) : v.setUint16(i, x, true); i += t } return b }
  for (const { nome, bytes } of arquivos) {
    const nm = new TextEncoder().encode(nome), crc = crc32(bytes), T = bytes.length
    const comum = [[2, 20], [2, 0x800], [2, 0], [2, hora], [2, dia], [4, crc], [4, T], [4, T], [2, nm.length], [2, 0]]
    partes.push(cab(30, [[4, 0x04034b50], ...comum]), nm, bytes)
    central.push(cab(46, [[4, 0x02014b50], [2, 20], ...comum, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]]), nm)
    pos += 30 + nm.length + T; tamCentral += 46 + nm.length
  }
  return [...partes, ...central, cab(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, arquivos.length], [2, arquivos.length], [4, tamCentral], [4, pos], [2, 0]])]
}

// lê um ZIP (o do app não tem compressão; se alguém refez o arquivo, abre também o comprimido). Devolve nome -> função que dá os bytes.
export async function lerZip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), erro = () => new Error('Este arquivo não é um ZIP que o app consiga abrir.')
  let f = b.length - 22; while (f >= 0 && v.getUint32(f, true) !== 0x06054b50) f--
  if (f < 0) throw erro()
  const m = new Map(); let p = v.getUint32(f + 16, true)
  for (let i = v.getUint16(f + 10, true); i > 0; i--) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw erro()
    const modo = v.getUint16(p + 10, true), tam = v.getUint32(p + 20, true), nn = v.getUint16(p + 28, true), loc = v.getUint32(p + 42, true)
    m.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + nn)), async () => {
      if (loc + 30 > b.length) throw erro()
      const ini = loc + 30 + v.getUint16(loc + 26, true) + v.getUint16(loc + 28, true), dados = b.subarray(ini, ini + tam)
      if (dados.length !== tam || (modo && modo !== 8)) throw erro()
      return modo ? new Uint8Array(await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : dados
    })
    p += 46 + nn + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
  }
  return m
}
